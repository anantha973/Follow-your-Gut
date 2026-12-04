import * as THREE from 'three';
import type { AnchorStatus, CatheterPhysicsFeedback } from '../types/clinical';

/**
 * Dual-Balloon Sedivention Blizzard Physical Specifications (in mm)
 * - Distal Main Cryo-Balloon: 40 x 24 mm oblate ellipsoid
 *   (40 mm equatorial diameter perpendicular to catheter shaft; 24 mm axial height)
 * - Inter-Balloon Shaft Gap: 12 mm clear spacing between balloon poles
 * - Proximal Anchoring Balloon: 22 x 18 mm oval-oblate ellipsoid (less flat than main)
 *   seats against inner gastroesophageal junction (cardia entrance)
 * - Flexible Endoscopic Shaft: 5.2 mm OD (2.6 mm radius) sliding strictly inside esophagus
 */
export const CATHETER_SPECS = {
  cryoDeflatedRxMm: 3.8,
  cryoInflatedRxMm: 20.0, // 40 mm equatorial diameter perpendicular to shaft
  cryoDeflatedRyMm: 11.2,
  cryoInflatedRyMm: 12.0, // 24 mm axial height along shaft
  interBalloonGapMm: 12.0, // 12 mm clear gap between poles
  anchorDeflatedRxMm: 3.4,
  anchorInflatedRxMm: 11.0, // 22 mm equatorial diameter
  anchorDeflatedRyMm: 8.4,
  anchorInflatedRyMm: 9.0, // 18 mm axial height (less flat than main balloon)
  /** Local +Y offset of proximal anchoring balloon center relative to distal cryo-balloon center */
  anchorCenterOffsetYMm: 33.0, // 12 (cryo half) + 12 (gap) + 9 (anchor half)
  /** Local +Y offset where flexible endoscopic shaft meets proximal anchor collar */
  shaftCollarOffsetYMm: 44.0,
  /** Local -Y offset of atraumatic distal tip cap */
  distalTipOffsetYMm: -15.5,
  shaftRadiusMm: 2.6,
  esophagusInnerRadiusMm: 8.3,
  gejThroatRadiusMm: 9.0,
  elasticWallYieldMm: 2.4,
  shaftWallClearanceMm: 0.7,
} as const;

export const SHAFT_NODE_COUNT = 44;

export function getCryoSemiAxesMm(
  inflationPct: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const f = THREE.MathUtils.clamp(inflationPct / 100, 0, 1);
  const rx = THREE.MathUtils.lerp(
    CATHETER_SPECS.cryoDeflatedRxMm,
    CATHETER_SPECS.cryoInflatedRxMm,
    f,
  );
  const ry = THREE.MathUtils.lerp(
    CATHETER_SPECS.cryoDeflatedRyMm,
    CATHETER_SPECS.cryoInflatedRyMm,
    f,
  );
  return out.set(rx, ry, rx);
}

export function getAnchorSemiAxesMm(
  anchorInflationPct: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const f = THREE.MathUtils.clamp(anchorInflationPct / 100, 0, 1);
  const rx = THREE.MathUtils.lerp(
    CATHETER_SPECS.anchorDeflatedRxMm,
    CATHETER_SPECS.anchorInflatedRxMm,
    f,
  );
  const ry = THREE.MathUtils.lerp(
    CATHETER_SPECS.anchorDeflatedRyMm,
    CATHETER_SPECS.anchorInflatedRyMm,
    f,
  );
  return out.set(rx, ry, rx);
}

// ---------------------------------------------------------------------------
// 1. CONTINUOUS ESOPHAGUS -> GEJ -> CARDIA -> FUNDUS -> BODY CENTERLINE
//    Exact alignment with procedural esophagus & stomach in anatomyBuilder.ts
// ---------------------------------------------------------------------------

const BASE_ESOPHAGUS_POINTS: readonly [number, number, number][] = [
  [54, 212, 70],
  [58, 186, 76],
  [64, 166, 83],
  [73, 151, 89], // GEJ / Cardia entrance throat
];

const BASE_STOMACH_SPINE_POINTS: readonly [number, number, number][] = [
  [73, 150, 89],
  [97, 138, 94],
  [114, 114, 96],
  [96, 76, 108],
  [64, 62, 116],
  [34, 72, 106],
];

/**
 * Optimal anchored progress along the continuous insertion spline (0..1):
 * - 0.00..0.38: Deflated sliding down abdominal esophagus
 * - ~0.38: Distal cryo-balloon crosses GEJ into cardia
 * - ~0.64: Optimal cardia-anchored treatment seat (anchor rests on inner GEJ,
 *          distal 40x24 mm cryo-balloon equator lies on 4x4 cm oblique ablation line)
 * - 0.64..1.00: Deeper advancement toward lateral fundus / upper gastric body
 */
export const OPTIMAL_ANCHORED_PROGRESS = 0.64;

export interface EsophagealLumenModel {
  hiatalShiftMm: number;
  esophagusCurve: THREE.CatmullRomCurve3;
  esophagusSamples: THREE.Vector3[];
  esophagusArcLengths: number[];
  esophagusTotalLenMm: number;
  insertionCurve: THREE.CatmullRomCurve3;
  insertionTotalLenMm: number;
  gejPoint: THREE.Vector3;
  gejTangent: THREE.Vector3;
  stomachSpine: THREE.CatmullRomCurve3;
  stomachLobes: Array<{
    cx: number;
    cy: number;
    cz: number;
    rx: number;
    ry: number;
    rz: number;
  }>;
}

const lumenModelCache = new Map<number, EsophagealLumenModel>();

function stomachRadiusProfile(u: number): number {
  if (u < 0.14) return 9.6 + THREE.MathUtils.smoothstep(u, 0, 0.14) * 19.4;
  if (u < 0.44) return 29 + Math.sin(((u - 0.14) / 0.3) * Math.PI) * 10.5;
  if (u < 0.78) return 28 - ((u - 0.44) / 0.34) * 10.5;
  return 17.5 - THREE.MathUtils.smoothstep(u, 0.78, 1.0) * 9.5;
}

export function getEsophagealLumenModel(hiatalShiftMm = 0): EsophagealLumenModel {
  const key = Math.round(hiatalShiftMm * 10);
  const cached = lumenModelCache.get(key);
  if (cached) return cached;

  const esophShift = hiatalShiftMm * 0.75;
  const esophPts = BASE_ESOPHAGUS_POINTS.map(
    ([x, y, z], idx) =>
      new THREE.Vector3(
        x,
        y + (idx === BASE_ESOPHAGUS_POINTS.length - 1 ? hiatalShiftMm : esophShift),
        z,
      ),
  );
  const esophagusCurve = new THREE.CatmullRomCurve3(esophPts, false, 'centripetal');

  const esophSampleCount = 32;
  const esophagusSamples: THREE.Vector3[] = [];
  const esophagusArcLengths: number[] = [];
  let accum = 0;
  for (let i = 0; i <= esophSampleCount; i++) {
    const pt = esophagusCurve.getPointAt(i / esophSampleCount);
    if (i > 0) accum += pt.distanceTo(esophagusSamples[i - 1]);
    esophagusSamples.push(pt);
    esophagusArcLengths.push(accum);
  }
  const esophagusTotalLenMm = accum;

  const gejPoint = esophPts[esophPts.length - 1].clone();
  const gejTangent = esophagusCurve.getTangentAt(1).normalize();

  // Continuous insertion trajectory:
  // Upper esophagus -> Mid esophagus -> Distal esophagus -> GEJ ->
  // Inner Cardia -> Optimal 4x4 Ablation Seat -> Upper Gastric Body
  const insertionPts = [
    new THREE.Vector3(54.5, 204 + esophShift, 71.5), // u=0.00 upper abdominal esophagus
    new THREE.Vector3(58.0, 186 + esophShift, 76.0), // mid abdominal esophagus
    new THREE.Vector3(64.0, 166 + esophShift, 83.0), // distal esophagus
    new THREE.Vector3(73.0, 151 + hiatalShiftMm, 89.0), // GEJ throat
    new THREE.Vector3(82.5, 143.5 + hiatalShiftMm, 91.5), // inner cardia entrance (anchor seat)
    new THREE.Vector3(103.5, 125.0 + hiatalShiftMm, 97.5), // optimal 4x4 cm oblique ablation seat
    new THREE.Vector3(111.5, 111.5 + hiatalShiftMm, 98.5), // proximal gastric body
    new THREE.Vector3(98.0, 86.0 + hiatalShiftMm, 106.5), // mid gastric body
  ];
  const insertionCurve = new THREE.CatmullRomCurve3(insertionPts, false, 'centripetal');
  const insertionTotalLenMm = insertionCurve.getLength();

  const stomachSpinePts = BASE_STOMACH_SPINE_POINTS.map(
    ([x, y, z]) => new THREE.Vector3(x, y + hiatalShiftMm, z),
  );
  const stomachSpine = new THREE.CatmullRomCurve3(stomachSpinePts);

  // Sample dense inner-lumen ellipsoidal lobes directly from stomachSpine + fundus dome
  // (wall thickness ~2.0 mm inset from outer mesh surface)
  const stomachLobes: EsophagealLumenModel['stomachLobes'] = [];
  const lobeSamples = 18;
  const tmpPt = new THREE.Vector3();
  for (let i = 0; i <= lobeSamples; i++) {
    const u = i / lobeSamples;
    stomachSpine.getPointAt(u, tmpPt);
    const outerR = stomachRadiusProfile(u);
    const innerR = Math.max(outerR - 2.0, 7.2);
    const fundusFlare = Math.exp(-((u - 0.23) ** 2) / 0.015);
    const liftY = fundusFlare * 6.0;
    const liftX = fundusFlare * 2.5;
    stomachLobes.push({
      cx: tmpPt.x + liftX,
      cy: tmpPt.y + liftY,
      cz: tmpPt.z,
      rx: innerR + fundusFlare * 2.5,
      ry: innerR + fundusFlare * 6.0,
      rz: innerR * 0.84,
    });
  }

  const model: EsophagealLumenModel = {
    hiatalShiftMm,
    esophagusCurve,
    esophagusSamples,
    esophagusArcLengths,
    esophagusTotalLenMm,
    insertionCurve,
    insertionTotalLenMm,
    gejPoint,
    gejTangent,
    stomachSpine,
    stomachLobes,
  };
  lumenModelCache.set(key, model);
  return model;
}

// ---------------------------------------------------------------------------
// 2. 4 cm x 4 cm CARDIA-FUNDUS ANATOMICAL TARGET FRAME (Matching Reference Image)
// ---------------------------------------------------------------------------

export interface CardiaFundusTargetFrame {
  gejPoint: THREE.Vector3;
  /** 40 mm arc along superior fundus wall from angle of His laterally */
  fundusArcPoints: THREE.Vector3[];
  /** 40 mm arc along medial cardia / lesser curvature wall from GEJ inferiorly */
  cardiaArcPoints: THREE.Vector3[];
  /** Endpoints of the oblique vagal ablation line connecting the two 4 cm landmarks */
  ablationLineFundusEnd: THREE.Vector3;
  ablationLineCardiaEnd: THREE.Vector3;
  /** Center and axis normal of the oblique ablation plane (catheter shaft aligns with normal) */
  planeCenter: THREE.Vector3;
  planeNormal: THREE.Vector3;
  /** Closed anatomical loop around stomach wall on the 4x4 cm ablation plane */
  ablationBandPoints: THREE.Vector3[];
}

export function computeCardiaFundusTargetFrame(
  hiatalShiftMm = 0,
): CardiaFundusTargetFrame {
  const h = hiatalShiftMm;
  const gejPoint = new THREE.Vector3(73, 151 + h, 89);

  // 4 cm (40 mm) arc along the superior fundus wall moving laterally from Angle of His
  const fundusControl = [
    new THREE.Vector3(81, 155 + h, 93),
    new THREE.Vector3(96, 161 + h, 95),
    new THREE.Vector3(111, 156 + h, 96),
    new THREE.Vector3(119.5, 144 + h, 96.5),
  ];
  const fundusCurve = new THREE.CatmullRomCurve3(fundusControl);
  const fundusArcPoints: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    fundusArcPoints.push(fundusCurve.getPointAt(i / 16));
  }

  // 4 cm (40 mm) arc along the medial cardia / lesser curvature moving inferiorly from GEJ
  const cardiaControl = [
    new THREE.Vector3(67.5, 146 + h, 92),
    new THREE.Vector3(74.5, 132 + h, 95.5),
    new THREE.Vector3(82.5, 118 + h, 98),
    new THREE.Vector3(89.5, 108.5 + h, 99.5),
  ];
  const cardiaCurve = new THREE.CatmullRomCurve3(cardiaControl);
  const cardiaArcPoints: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    cardiaArcPoints.push(cardiaCurve.getPointAt(i / 16));
  }

  const ablationLineFundusEnd = fundusArcPoints[fundusArcPoints.length - 1].clone();
  const ablationLineCardiaEnd = cardiaArcPoints[cardiaArcPoints.length - 1].clone();

  const planeCenter = ablationLineFundusEnd
    .clone()
    .add(ablationLineCardiaEnd)
    .multiplyScalar(0.5); // ~(104.5, 126.25 + h, 98.0)

  // Tangent along the oblique white line (cardia -> fundus)
  const lineDir = ablationLineFundusEnd
    .clone()
    .sub(ablationLineCardiaEnd)
    .normalize();
  // Outward anterior axis
  const approxAnt = new THREE.Vector3(0, 0, 1);
  // Distal normal pointing perpendicular to the oblique line from GEJ into the stomach
  const planeNormal = new THREE.Vector3().crossVectors(lineDir, approxAnt).normalize();
  if (planeNormal.x < 0) planeNormal.negate();

  // Build closed 3D ablation ring lying on the oblique plane around the proximal stomach wall
  const e1 = lineDir.clone();
  const e2 = new THREE.Vector3().crossVectors(planeNormal, e1).normalize();
  const bandLoopCount = 12;
  const ablationBandPoints: THREE.Vector3[] = [];
  for (let i = 0; i < bandLoopCount; i++) {
    const theta = (i / bandLoopCount) * Math.PI * 2;
    const rx = 24.0; // along oblique cardia-fundus chord
    const rz = 21.5; // anteroposterior spanning anterior & posterior vagal trunks
    const pt = planeCenter
      .clone()
      .addScaledVector(e1, Math.cos(theta) * rx)
      .addScaledVector(e2, Math.sin(theta) * rz);
    ablationBandPoints.push(pt);
  }

  return {
    gejPoint,
    fundusArcPoints,
    cardiaArcPoints,
    ablationLineFundusEnd,
    ablationLineCardiaEnd,
    planeCenter,
    planeNormal,
    ablationBandPoints,
  };
}

// ---------------------------------------------------------------------------
// 3. ANALYTICAL INNER LUMEN SIGNED DISTANCE FIELD (ESOPHAGUS + STOMACH)
// ---------------------------------------------------------------------------

export interface LumenSdfResult {
  /** > 0 inside lumen (mm clearance to inner mucosal wall), < 0 outside lumen */
  signedDistMm: number;
  /** Inward-pointing unit normal pushing from wall toward lumen interior */
  inwardNormal: THREE.Vector3;
  /** Closest anatomical region */
  region: 'esophagus' | 'gej' | 'stomach';
  /** Local inner lumen radius in mm */
  localRadiusMm: number;
  /** Closest point on esophagus centerline (valid when near esophagus) */
  esophagusArcMm: number;
}

const _ab = new THREE.Vector3();
const _ap = new THREE.Vector3();
const _closestSeg = new THREE.Vector3();
const _diff = new THREE.Vector3();
const _normalEsoph = new THREE.Vector3();
const _normalStomach = new THREE.Vector3();

export function evalLumenSDF(
  pt: THREE.Vector3,
  model: EsophagealLumenModel,
  outNormal = new THREE.Vector3(),
): LumenSdfResult {
  // 1) Distance inside esophageal inner lumen tube
  const samples = model.esophagusSamples;
  let bestEsophDistSq = Infinity;
  let bestSegT = 0;
  let bestSegIdx = 0;
  let bestCenterX = samples[0].x;
  let bestCenterY = samples[0].y;
  let bestCenterZ = samples[0].z;

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    _ab.subVectors(b, a);
    _ap.subVectors(pt, a);
    const abLenSq = _ab.lengthSq();
    const t = abLenSq > 1e-6 ? THREE.MathUtils.clamp(_ap.dot(_ab) / abLenSq, 0, 1) : 0;
    _closestSeg.copy(a).addScaledVector(_ab, t);
    const dSq = pt.distanceToSquared(_closestSeg);
    if (dSq < bestEsophDistSq) {
      bestEsophDistSq = dSq;
      bestSegIdx = i;
      bestSegT = t;
      bestCenterX = _closestSeg.x;
      bestCenterY = _closestSeg.y;
      bestCenterZ = _closestSeg.z;
    }
  }

  const esophArcMm = THREE.MathUtils.lerp(
    model.esophagusArcLengths[bestSegIdx],
    model.esophagusArcLengths[bestSegIdx + 1],
    bestSegT,
  );
  const fracToGej = esophArcMm / Math.max(model.esophagusTotalLenMm, 1);
  // Subtle funnel flare in the last 8 mm approaching GEJ
  const localEsophRadius =
    CATHETER_SPECS.esophagusInnerRadiusMm +
    THREE.MathUtils.smoothstep(fracToGej, 0.86, 1.0) * 1.4;

  const radialDistEsoph = Math.sqrt(bestEsophDistSq);
  const signedEsoph = localEsophRadius - radialDistEsoph;
  _normalEsoph.set(bestCenterX - pt.x, bestCenterY - pt.y, bestCenterZ - pt.z);
  if (_normalEsoph.lengthSq() > 1e-6) _normalEsoph.normalize();
  else _normalEsoph.set(0, 0, 1);

  // Also prevent shooting past top opening of esophagus
  const topCapDist = samples[0].y + 4 - pt.y;
  const clampedSignedEsoph = Math.min(signedEsoph, topCapDist);

  // 2) Distance inside sculpted stomach inner lumen (union of dense spine ellipsoids)
  let bestStomachSigned = -Infinity;
  let bestStomachRadius = 26;
  _normalStomach.set(0, 0, 1);

  for (let i = 0; i < model.stomachLobes.length; i++) {
    const lobe = model.stomachLobes[i];
    const dx = (pt.x - lobe.cx) / lobe.rx;
    const dy = (pt.y - lobe.cy) / lobe.ry;
    const dz = (pt.z - lobe.cz) / lobe.rz;
    const rNorm = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const meanR = (lobe.rx + lobe.ry + lobe.rz) / 3;
    const signed = (1.0 - rNorm) * meanR;
    if (signed > bestStomachSigned) {
      bestStomachSigned = signed;
      bestStomachRadius = meanR;
      // Inward gradient of ellipsoid pointing toward lobe center
      _normalStomach.set(
        -(pt.x - lobe.cx) / (lobe.rx * lobe.rx),
        -(pt.y - lobe.cy) / (lobe.ry * lobe.ry),
        -(pt.z - lobe.cz) / (lobe.rz * lobe.rz),
      );
      if (_normalStomach.lengthSq() > 1e-8) _normalStomach.normalize();
      else _normalStomach.set(0, 1, 0);
    }
  }

  // Determine anatomical region relative to GEJ plane
  _diff.subVectors(pt, model.gejPoint);
  const pastGejMm = _diff.dot(model.gejTangent);

  if (clampedSignedEsoph >= bestStomachSigned && pastGejMm < 4.0) {
    outNormal.copy(_normalEsoph);
    return {
      signedDistMm: clampedSignedEsoph,
      inwardNormal: outNormal,
      region: pastGejMm > -6.0 ? 'gej' : 'esophagus',
      localRadiusMm: localEsophRadius,
      esophagusArcMm: esophArcMm,
    };
  }

  outNormal.copy(_normalStomach);
  return {
    signedDistMm: bestStomachSigned,
    inwardNormal: outNormal,
    region: pastGejMm < 6.0 ? 'gej' : 'stomach',
    localRadiusMm: bestStomachRadius,
    esophagusArcMm: model.esophagusTotalLenMm,
  };
}

// ---------------------------------------------------------------------------
// 4. SAMPLE CATHETER POSE ALONG CONTINUOUS ESOPHAGUS -> STOMACH TRAJECTORY
// ---------------------------------------------------------------------------

const _samplePos = new THREE.Vector3();
const _sampleTan = new THREE.Vector3();
const _sampleQuat = new THREE.Quaternion();
const _sampleEuler = new THREE.Euler();
const _downAxis = new THREE.Vector3(0, -1, 0);

export function sampleEndoscopicPose(
  progress: number,
  hiatalShiftMm = 0,
): {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
} {
  const model = getEsophagealLumenModel(hiatalShiftMm);
  const t = THREE.MathUtils.clamp(progress, 0, 1);

  model.insertionCurve.getPointAt(t, _samplePos);
  model.insertionCurve.getTangentAt(t, _sampleTan).normalize();

  // Near the optimal cardia-fundus seat (t ~ 0.64), blend smoothly toward the exact
  // normal of the 4 cm x 4 cm oblique ablation plane so the 40 mm equator aligns cleanly!
  const targetFrame = computeCardiaFundusTargetFrame(hiatalShiftMm);
  const seatBlend = Math.exp(-((t - OPTIMAL_ANCHORED_PROGRESS) ** 2) / 0.012);
  if (seatBlend > 0.01) {
    _sampleTan.lerp(targetFrame.planeNormal, seatBlend * 0.85).normalize();
  }

  _sampleQuat.setFromUnitVectors(_downAxis, _sampleTan);
  _sampleEuler.setFromQuaternion(_sampleQuat, 'XYZ');

  return {
    positionMm: [
      Math.round(_samplePos.x * 10) / 10,
      Math.round(_samplePos.y * 10) / 10,
      Math.round(_samplePos.z * 10) / 10,
    ],
    rotationDeg: [
      Math.round(THREE.MathUtils.radToDeg(_sampleEuler.x)),
      Math.round(THREE.MathUtils.radToDeg(_sampleEuler.y)),
      Math.round(THREE.MathUtils.radToDeg(_sampleEuler.z)),
    ],
  };
}

// ---------------------------------------------------------------------------
// 5. FULL DUAL-BALLOON LUMEN COLLISION, ELASTIC CONTACT & SHAFT SOLVER
// ---------------------------------------------------------------------------

export interface SolvedCatheterPhysics {
  cryoCenter: THREE.Vector3;
  quaternion: THREE.Quaternion;
  rotationDeg: [number, number, number];
  anchorCenter: THREE.Vector3;
  collarPoint: THREE.Vector3;
  cryoSemiAxes: THREE.Vector3;
  anchorSemiAxes: THREE.Vector3;
  /** Local-space elastic mucosal wall compression (direction * indentationMm) */
  cryoContactLocal: THREE.Vector3;
  anchorContactLocal: THREE.Vector3;
  /** Lumen-bounded 44-node flexible endoscopic shaft centerline points */
  shaftPoints: THREE.Vector3[];
  /** Total arc length of visible shaft (for sliding 10 mm endoscopic depth bands) */
  shaftArcLengthMm: number;
  feedback: CatheterPhysicsFeedback;
}

// 14 normalized probe directions on unit ellipsoid for fast surface-wall collision
const ELLIPSOID_PROBES: readonly [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0.707, 0, 0.707],
  [-0.707, 0, 0.707],
  [0.707, 0, -0.707],
  [-0.707, 0, -0.707],
  [0.6, 0.8, 0],
  [-0.6, 0.8, 0],
  [0.6, -0.8, 0],
  [-0.6, -0.8, 0],
];

const _tmpNormal = new THREE.Vector3();
const _tmpProbe = new THREE.Vector3();
const _tmpPush = new THREE.Vector3();
const _proxAxis = new THREE.Vector3();
const _invQuat = new THREE.Quaternion();
const _alignVec = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _m0 = new THREE.Vector3();
const _m1 = new THREE.Vector3();
const _smoothPrev = new THREE.Vector3();
const _smoothNext = new THREE.Vector3();

function hermitePoint(
  p0: THREE.Vector3,
  m0: THREE.Vector3,
  p1: THREE.Vector3,
  m1: THREE.Vector3,
  t: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return out
    .set(0, 0, 0)
    .addScaledVector(p0, h00)
    .addScaledVector(m0, h10)
    .addScaledVector(p1, h01)
    .addScaledVector(m1, h11);
}

export function solveCatheterPhysics(params: {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
  anchorInflationPct: number;
  inflationPct: number;
  hiatalShiftMm: number;
  enforceLumenCollision?: boolean;
  /** Optional reusable shaft points buffer (length SHAFT_NODE_COUNT) */
  outShaftPoints?: THREE.Vector3[];
}): SolvedCatheterPhysics {
  const {
    positionMm,
    rotationDeg,
    anchorInflationPct,
    inflationPct,
    hiatalShiftMm,
    enforceLumenCollision = true,
  } = params;

  const model = getEsophagealLumenModel(hiatalShiftMm);
  const targetFrame = computeCardiaFundusTargetFrame(hiatalShiftMm);

  const cryoCenter = new THREE.Vector3(positionMm[0], positionMm[1], positionMm[2]);
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(rotationDeg[0]),
    THREE.MathUtils.degToRad(rotationDeg[1]),
    THREE.MathUtils.degToRad(rotationDeg[2]),
    'XYZ',
  );
  const quaternion = new THREE.Quaternion().setFromEuler(euler);
  _proxAxis.set(0, 1, 0).applyQuaternion(quaternion).normalize();

  // Check region of distal cryo-balloon and proximal anchor balloon
  const cryoSdf0 = evalLumenSDF(cryoCenter, model, _tmpNormal);
  const cryoPastGejMm = cryoCenter.clone().sub(model.gejPoint).dot(model.gejTangent);

  // If cryo-balloon is inside the esophagus, gently align its axis with the esophageal centerline
  if (enforceLumenCollision && cryoPastGejMm < 6.0) {
    const uEsoph = THREE.MathUtils.clamp(
      cryoSdf0.esophagusArcMm / Math.max(model.esophagusTotalLenMm, 1),
      0.02,
      0.98,
    );
    const esophTan = model.esophagusCurve.getTangentAt(uEsoph).normalize();
    const alignStrength = THREE.MathUtils.smoothstep(6.0 - cryoPastGejMm, 0, 14);
    const targetQuat = new THREE.Quaternion().setFromUnitVectors(_downAxis, esophTan);
    quaternion.slerp(targetQuat, alignStrength);
    _proxAxis.set(0, 1, 0).applyQuaternion(quaternion).normalize();
  }

  // Compute physical esophageal inflation cap for both balloons
  let cryoEffectivePct = THREE.MathUtils.clamp(inflationPct, 0, 100);
  let cryoEsophagusCapped = false;
  if (cryoPastGejMm < 12.0) {
    // Inside or entering narrow esophagus: cap max radial expansion to inner esophageal wall
    const progressPastGej = THREE.MathUtils.clamp((cryoPastGejMm + 4) / 16, 0, 1);
    const maxAllowedRx = THREE.MathUtils.lerp(
      CATHETER_SPECS.esophagusInnerRadiusMm - 0.6,
      CATHETER_SPECS.cryoInflatedRxMm,
      progressPastGej * progressPastGej,
    );
    const maxPct =
      ((maxAllowedRx - CATHETER_SPECS.cryoDeflatedRxMm) /
        (CATHETER_SPECS.cryoInflatedRxMm - CATHETER_SPECS.cryoDeflatedRxMm)) *
      100;
    if (cryoEffectivePct > maxPct) {
      cryoEffectivePct = Math.max(0, maxPct);
      cryoEsophagusCapped = true;
    }
  }

  const anchorCenter = cryoCenter
    .clone()
    .addScaledVector(_proxAxis, CATHETER_SPECS.anchorCenterOffsetYMm);
  const anchorPastGejMm = anchorCenter.clone().sub(model.gejPoint).dot(model.gejTangent);

  let anchorEffectivePct = THREE.MathUtils.clamp(anchorInflationPct, 0, 100);
  let anchorEsophagusCapped = false;
  if (anchorPastGejMm < 5.0) {
    const progressPastGej = THREE.MathUtils.clamp((anchorPastGejMm + 6) / 11, 0, 1);
    const maxAllowedRx = THREE.MathUtils.lerp(
      CATHETER_SPECS.esophagusInnerRadiusMm - 0.8,
      CATHETER_SPECS.anchorInflatedRxMm,
      progressPastGej * progressPastGej,
    );
    const maxPct =
      ((maxAllowedRx - CATHETER_SPECS.anchorDeflatedRxMm) /
        (CATHETER_SPECS.anchorInflatedRxMm - CATHETER_SPECS.anchorDeflatedRxMm)) *
      100;
    if (anchorEffectivePct > maxPct) {
      anchorEffectivePct = Math.max(0, maxPct);
      anchorEsophagusCapped = true;
    }
  }

  const cryoSemiAxes = getCryoSemiAxesMm(cryoEffectivePct);
  const anchorSemiAxes = getAnchorSemiAxesMm(anchorEffectivePct);

  // Strict Lumen Wall Collision Relaxation (6 iterations, allowing elastic contact up to 2.4 mm)
  let maxWallContactMm = 0;
  const cryoContactWorld = new THREE.Vector3();
  const anchorContactWorld = new THREE.Vector3();

  if (enforceLumenCollision) {
    // First ensure the cryo-balloon center stays inside lumen
    for (let iter = 0; iter < 6; iter++) {
      _tmpPush.set(0, 0, 0);
      let worstPen = 0;

      const centerSdf = evalLumenSDF(cryoCenter, model, _tmpNormal);
      if (centerSdf.signedDistMm < 1.0) {
        const push = 1.0 - centerSdf.signedDistMm;
        _tmpPush.addScaledVector(_tmpNormal, push);
        worstPen = Math.max(worstPen, push);
      }

      const yieldMm =
        centerSdf.region === 'stomach' ? CATHETER_SPECS.elasticWallYieldMm : 0.4;

      for (let p = 0; p < ELLIPSOID_PROBES.length; p++) {
        const [ux, uy, uz] = ELLIPSOID_PROBES[p];
        _tmpProbe
          .set(ux * cryoSemiAxes.x, uy * cryoSemiAxes.y, uz * cryoSemiAxes.z)
          .applyQuaternion(quaternion)
          .add(cryoCenter);
        const probeSdf = evalLumenSDF(_tmpProbe, model, _tmpNormal);
        const pen = -probeSdf.signedDistMm;
        if (pen > 0) {
          // Record elastic wall contact on last iteration
          if (iter === 5) {
            const contact = Math.min(pen, yieldMm);
            if (contact > maxWallContactMm) {
              maxWallContactMm = contact;
              cryoContactWorld.copy(_tmpNormal).multiplyScalar(contact);
            }
          }
          // Strictly resolve any penetration exceeding compliant mucosal yield
          const hardPen = pen - yieldMm;
          if (hardPen > 0) {
            _tmpPush.addScaledVector(_tmpNormal, hardPen * 0.42);
            worstPen = Math.max(worstPen, hardPen);
          }
        }
      }

      if (worstPen > 0.05) {
        cryoCenter.add(_tmpPush);
      } else if (iter < 4) {
        break;
      }
    }

    // Recompute proximal anchor balloon position and keep it strictly inside cardia/esophagus
    anchorCenter
      .copy(cryoCenter)
      .addScaledVector(_proxAxis, CATHETER_SPECS.anchorCenterOffsetYMm);

    const anchorSdf = evalLumenSDF(anchorCenter, model, _tmpNormal);
    const minAnchorClear =
      anchorSdf.region === 'stomach'
        ? Math.max(anchorSemiAxes.x - CATHETER_SPECS.elasticWallYieldMm, 3.0)
        : Math.max(anchorSemiAxes.x + 0.3, 3.6);
    if (anchorSdf.signedDistMm < minAnchorClear) {
      const fixDist = minAnchorClear - anchorSdf.signedDistMm;
      // Gently pivot catheter orientation slightly rather than violently translating the distal tip
      const fixedAnchor = anchorCenter.clone().addScaledVector(_tmpNormal, fixDist);
      const newProx = fixedAnchor.sub(cryoCenter).normalize();
      const rotDelta = new THREE.Quaternion().setFromUnitVectors(_proxAxis, newProx);
      quaternion.premultiply(rotDelta).normalize();
      _proxAxis.set(0, 1, 0).applyQuaternion(quaternion).normalize();
      anchorCenter
        .copy(cryoCenter)
        .addScaledVector(_proxAxis, CATHETER_SPECS.anchorCenterOffsetYMm);

      const contact = Math.min(fixDist, CATHETER_SPECS.elasticWallYieldMm);
      anchorContactWorld.copy(_tmpNormal).multiplyScalar(contact);
      maxWallContactMm = Math.max(maxWallContactMm, contact);
    }
  }

  // Convert elastic wall contact vectors to local balloon space
  _invQuat.copy(quaternion).invert();
  const cryoContactLocal = cryoContactWorld.clone().applyQuaternion(_invQuat);
  const anchorContactLocal = anchorContactWorld.clone().applyQuaternion(_invQuat);

  const collarPoint = cryoCenter
    .clone()
    .addScaledVector(_proxAxis, CATHETER_SPECS.shaftCollarOffsetYMm);

  // Determine Cardia Anchoring Status
  const finalAnchorPastGejMm = anchorCenter
    .clone()
    .sub(model.gejPoint)
    .dot(model.gejTangent);
  const distAnchorToGej = anchorCenter.distanceTo(model.gejPoint);
  let anchorStatus: AnchorStatus = 'free_in_stomach';
  if (finalAnchorPastGejMm < 1.5) {
    anchorStatus = 'in_esophagus';
  } else if (anchorEffectivePct >= 45 && distAnchorToGej <= 18.5) {
    anchorStatus = 'anchored_at_cardia';
  }

  // -------------------------------------------------------------------------
  // CONSTRAINED FLEXIBLE ENDOSCOPIC SHAFT SOLVER (44 nodes, zero breakthrough)
  // -------------------------------------------------------------------------
  const shaftPoints =
    params.outShaftPoints && params.outShaftPoints.length === SHAFT_NODE_COUNT
      ? params.outShaftPoints
      : Array.from({ length: SHAFT_NODE_COUNT }, () => new THREE.Vector3());

  const collarPastGejMm = collarPoint
    .clone()
    .sub(model.gejPoint)
    .dot(model.gejTangent);
  const collarSdf = evalLumenSDF(collarPoint, model, _tmpNormal);

  if (collarPastGejMm <= 2.5) {
    // Collar is still inside the esophagus: shaft tracks esophagus centerline up to collar!
    const targetArc = THREE.MathUtils.clamp(
      collarSdf.esophagusArcMm,
      6.0,
      model.esophagusTotalLenMm,
    );
    const maxU = THREE.MathUtils.clamp(
      targetArc / Math.max(model.esophagusTotalLenMm, 1),
      0.06,
      1.0,
    );
    for (let i = 0; i < SHAFT_NODE_COUNT; i++) {
      const f = i / (SHAFT_NODE_COUNT - 1);
      model.esophagusCurve.getPointAt(f * maxU, shaftPoints[i]);
      // Blend smoothly into exact collar point over final 18% of shaft
      if (f > 0.82) {
        const blend = THREE.MathUtils.smoothstep(f, 0.82, 1.0);
        shaftPoints[i].lerp(collarPoint, blend);
      }
    }
    shaftPoints[SHAFT_NODE_COUNT - 1].copy(collarPoint);
  } else {
    // Collar is inside stomach: upper nodes strictly trace esophagus -> GEJ throat,
    // lower nodes form a smooth minimum-curvature Hermite curve inside the stomach to collar!
    const esophNodes = 26;
    const stomachNodes = SHAFT_NODE_COUNT - esophNodes; // 18 nodes from GEJ -> collar

    for (let i = 0; i < esophNodes; i++) {
      const u = i / (esophNodes - 1);
      model.esophagusCurve.getPointAt(u, shaftPoints[i]);
    }

    _p0.copy(model.gejPoint);
    _p1.copy(collarPoint);
    const chordLen = Math.max(_p0.distanceTo(_p1), 2.0);
    const tanScale = Math.min(chordLen * 0.42, 16.0);
    // Enter stomach along GEJ direction, arrive at collar collinear with catheter axis (-_proxAxis)
    _m0.copy(model.gejTangent).multiplyScalar(tanScale);
    _m1.copy(_proxAxis).multiplyScalar(-tanScale);

    for (let j = 1; j <= stomachNodes; j++) {
      const t = j / stomachNodes;
      hermitePoint(_p0, _m0, _p1, _m1, t, shaftPoints[esophNodes - 1 + j]);
    }
    shaftPoints[SHAFT_NODE_COUNT - 1].copy(collarPoint);
  }

  // Strict wall-containment projection + smoothing pass for every interior shaft node
  const minShaftClearance =
    CATHETER_SPECS.shaftRadiusMm + CATHETER_SPECS.shaftWallClearanceMm;
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < SHAFT_NODE_COUNT - 1; i++) {
      const node = shaftPoints[i];
      const sdf = evalLumenSDF(node, model, _tmpNormal);
      if (sdf.signedDistMm < minShaftClearance) {
        node.addScaledVector(_tmpNormal, minShaftClearance - sdf.signedDistMm);
      }
    }
    // Gentle Laplacian smoothing on intragastric/transition bend (keep endpoints fixed)
    if (pass < 2) {
      for (let i = 2; i < SHAFT_NODE_COUNT - 2; i++) {
        _smoothPrev.copy(shaftPoints[i - 1]);
        _smoothNext.copy(shaftPoints[i + 1]);
        shaftPoints[i]
          .multiplyScalar(0.65)
          .addScaledVector(_smoothPrev, 0.175)
          .addScaledVector(_smoothNext, 0.175);
      }
    }
  }
  // Final hard wall projection guarantee
  for (let i = 1; i < SHAFT_NODE_COUNT - 1; i++) {
    const node = shaftPoints[i];
    const sdf = evalLumenSDF(node, model, _tmpNormal);
    if (sdf.signedDistMm < minShaftClearance) {
      node.addScaledVector(_tmpNormal, minShaftClearance - sdf.signedDistMm);
    }
  }

  let shaftArcLengthMm = 0;
  for (let i = 1; i < SHAFT_NODE_COUNT; i++) {
    shaftArcLengthMm += shaftPoints[i].distanceTo(shaftPoints[i - 1]);
  }

  // Compute alignment score (%) of distal cryo-balloon equator with 4x4 cm oblique ablation plane
  const planeOffsetMm = Math.abs(
    _alignVec.subVectors(cryoCenter, targetFrame.planeCenter).dot(targetFrame.planeNormal),
  );
  const lateralOffsetMm = cryoCenter.distanceTo(targetFrame.planeCenter);
  const distalAxis = _proxAxis.clone().negate();
  const angleCos = Math.abs(distalAxis.dot(targetFrame.planeNormal));
  const posScore = THREE.MathUtils.clamp(1 - (planeOffsetMm * 0.7 + lateralOffsetMm * 0.35) / 28, 0, 1);
  const angScore = THREE.MathUtils.clamp((angleCos - 0.45) / 0.55, 0, 1);
  const ablationLineAlignmentPct = Math.round(posScore * angScore * 100);

  const outEuler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ');
  const clampedRotDeg: [number, number, number] = [
    Math.round(THREE.MathUtils.radToDeg(outEuler.x)),
    Math.round(THREE.MathUtils.radToDeg(outEuler.y)),
    Math.round(THREE.MathUtils.radToDeg(outEuler.z)),
  ];

  // Insertion depth measured from upper abdominal esophagus entry to distal balloon tip
  const insertionDepthMm = Math.round(
    (shaftArcLengthMm + CATHETER_SPECS.shaftCollarOffsetYMm + Math.abs(CATHETER_SPECS.distalTipOffsetYMm)) *
      10,
  ) / 10;

  return {
    cryoCenter,
    quaternion,
    rotationDeg: clampedRotDeg,
    anchorCenter,
    collarPoint,
    cryoSemiAxes,
    anchorSemiAxes,
    cryoContactLocal,
    anchorContactLocal,
    shaftPoints,
    shaftArcLengthMm,
    feedback: {
      anchorStatus,
      cryoEffectiveInflationPct: Math.round(cryoEffectivePct),
      anchorEffectiveInflationPct: Math.round(anchorEffectivePct),
      cryoEsophagusCapped,
      anchorEsophagusCapped,
      wallContactMm: Number(maxWallContactMm.toFixed(1)),
      insertionDepthMm,
      ablationLineAlignmentPct,
    },
  };
}
