import * as THREE from 'three';
import type { AnchorStatus, CatheterPhysicsFeedback } from '../types/clinical';

/**
 * Dual-Balloon Sedivention Blizzard Physical Specifications (in mm)
 * - Distal Main Cryo-Balloon: 40 x 24 mm oblate ellipsoid
 *   (40 mm equatorial diameter perpendicular to catheter shaft; 24 mm axial height)
 * - Inter-Balloon Shaft Gap: 12 mm clear spacing between balloon poles
 * - Proximal Anchoring Balloon: 22 x 18 mm oval-oblate ellipsoid (less flat than main)
 *   seats against inner gastroesophageal junction (cardia entrance)
 * - Single Continuous Flexible Endoscopic Shaft: 5.2 mm OD (2.6 mm radius)
 */
export const CATHETER_SPECS = {
  cryoDeflatedRxMm: 3.6,
  cryoInflatedRxMm: 20.0, // 40 mm equatorial diameter perpendicular to shaft
  cryoDeflatedRyMm: 11.2,
  cryoInflatedRyMm: 12.0, // 24 mm axial height along shaft
  interBalloonGapMm: 12.0, // 12 mm clear gap between poles
  anchorDeflatedRxMm: 3.2,
  anchorInflatedRxMm: 11.0, // 22 mm equatorial diameter
  anchorDeflatedRyMm: 8.4,
  anchorInflatedRyMm: 9.0, // 18 mm axial height (less flat than main balloon)
  /** Arc-length / axial spacing between distal cryo-balloon center and proximal anchor center */
  anchorCenterOffsetYMm: 33.0, // 12 (cryo half) + 12 (gap) + 9 (anchor half)
  /** Distal atraumatic tip offset past cryo-balloon center */
  distalTipOffsetYMm: -14.5,
  shaftRadiusMm: 2.6,
  esophagusInnerRadiusMm: 8.3,
  gejThroatRadiusMm: 9.2,
  elasticWallYieldMm: 2.4,
  shaftWallClearanceMm: 0.7,
} as const;

export const SHAFT_NODE_COUNT = 56;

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
// 1. CALIBRATED ESOPHAGUS & PROXIMAL STOMACH GEOMETRY (1 unit = 1 mm)
//    Shared identically by anatomyBuilder.ts (visual mesh), evalLumenSDF,
//    and computeCardiaFundusTargetFrame (4x4 cm wall brackets & diagonal line).
// ---------------------------------------------------------------------------

export const BASE_ESOPHAGUS_POINTS: readonly [number, number, number][] = [
  [54, 212, 70],
  [58, 186, 76],
  [64, 166, 83],
  [73, 151, 89], // GEJ / Cardia entrance throat
];

export const BASE_STOMACH_SPINE_POINTS: readonly [number, number, number][] = [
  [73, 150, 89],   // GEJ
  [97, 134, 94],   // Cardia-fundus 4x4 ablation center zone
  [112, 111, 97],  // Upper gastric body
  [96, 76, 108],   // Mid gastric body
  [64, 62, 116],   // Gastric antrum
  [34, 72, 106],   // Pylorus
];

/**
 * Outer gastric wall radius (mm) along stomachSpine parameter u in [0, 1].
 * Calibrated so the proximal 4x4 cm cardia-fundus vault has ~21.6 mm outer radius
 * (~19.8 mm inner lumen radius -> ~39.6 mm inner diameter), allowing the inflated
 * 40 x 24 mm oblate cryo-balloon to touch all walls circumferentially!
 */
export function stomachRadiusProfile(u: number): number {
  if (u < 0.08) {
    return 9.2 + THREE.MathUtils.smoothstep(u, 0, 0.08) * 3.0; // 9.2 -> 12.2 mm (GEJ anchor seat)
  }
  if (u < 0.28) {
    return 12.2 + THREE.MathUtils.smoothstep(u, 0.08, 0.28) * 6.8; // 12.2 -> 19.0 mm (4x4 ablation ring)
  }
  if (u < 0.56) {
    return 19.0 + Math.sin(((u - 0.28) / 0.28) * Math.PI) * 3.2; // 19.0 -> 22.2 -> 19.0 mm (upper body)
  }
  if (u < 0.82) {
    return 19.0 - ((u - 0.56) / 0.26) * 4.4; // 19.0 -> 14.6 mm (lower body)
  }
  return 14.6 - THREE.MathUtils.smoothstep(u, 0.82, 1.0) * 6.4; // 14.6 -> 8.2 mm (antrum -> pylorus)
}

/**
 * Evaluates a point on the procedural stomach outer serosal wall given spine parameter u
 * and local radial direction unit vector `radialDir` (perpendicular to spine tangent).
 */
export function applyStomachWallDeformation(
  u: number,
  radialDir: THREE.Vector3,
  spineCenter: THREE.Vector3,
  angle: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const rad = stomachRadiusProfile(u);
  const rugae =
    1 + 0.018 * Math.sin(angle * 7 + u * 18) + 0.008 * Math.cos(angle * 11 - u * 10);
  out.copy(radialDir).multiplyScalar(rad * rugae);

  // Mild physiological anteroposterior contour (~18.2 mm outer Z half-width at 4x4 plane)
  out.z *= 0.96;

  // Natural superior-lateral gastric fundus dome peaking near u = 0.20 (calibrated to 40 mm balloon)
  const fundusDome = Math.exp(-((u - 0.2) ** 2) / 0.009);
  if (out.y > 0) {
    out.y += fundusDome * (out.y / Math.max(rad, 1)) * 4.0;
  }
  if (out.x > 0) {
    out.x += fundusDome * (out.x / Math.max(rad, 1)) * 1.8;
  }

  return out.add(spineCenter);
}

/**
 * Optimal anchored progress along the continuous insertion spline (0..1):
 * - 0.00..0.40: Deflated single continuous tube sliding smoothly down esophagus
 * - ~0.40: Distal cryo-balloon crosses GEJ into cardia
 * - ~0.64: Optimal cardia-anchored seat (proximal 22x18 mm anchor sits at inner GEJ,
 *          distal 40x24 mm cryo-balloon equator lies on the 4x4 cm oblique ablation line
 *          touching medial, lateral, anterior, and posterior gastric walls)
 */
export const OPTIMAL_ANCHORED_PROGRESS = 0.64;

export interface EsophagealLumenModel {
  hiatalShiftMm: number;
  esophagusCurve: THREE.CatmullRomCurve3;
  esophagusSamples: THREE.Vector3[];
  esophagusArcLengths: number[];
  esophagusTotalLenMm: number;
  insertionCurve: THREE.CatmullRomCurve3;
  insertionSamples: THREE.Vector3[];
  insertionArcLengths: number[];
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

function getPositionAtArcLength(
  samples: THREE.Vector3[],
  arcLengths: number[],
  targetArcMm: number,
  outPos: THREE.Vector3,
  outTan?: THREE.Vector3,
): void {
  const n = samples.length;
  const maxArc = arcLengths[n - 1];
  const s = THREE.MathUtils.clamp(targetArcMm, 0, maxArc);

  let idx = 0;
  while (idx < n - 2 && arcLengths[idx + 1] < s) {
    idx++;
  }
  const segLen = Math.max(arcLengths[idx + 1] - arcLengths[idx], 1e-5);
  const f = THREE.MathUtils.clamp((s - arcLengths[idx]) / segLen, 0, 1);
  outPos.lerpVectors(samples[idx], samples[idx + 1], f);

  if (outTan) {
    outTan.subVectors(samples[idx + 1], samples[idx]);
    if (outTan.lengthSq() < 1e-8) outTan.set(0, -1, 0);
    else outTan.normalize();
  }
}

function findClosestArcLength(
  pt: THREE.Vector3,
  samples: THREE.Vector3[],
  arcLengths: number[],
): number {
  let bestDistSq = Infinity;
  let bestArc = 0;
  const ab = new THREE.Vector3();
  const ap = new THREE.Vector3();
  const proj = new THREE.Vector3();

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    ab.subVectors(b, a);
    ap.subVectors(pt, a);
    const lenSq = ab.lengthSq();
    const t = lenSq > 1e-6 ? THREE.MathUtils.clamp(ap.dot(ab) / lenSq, 0, 1) : 0;
    proj.copy(a).addScaledVector(ab, t);
    const dSq = pt.distanceToSquared(proj);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestArc = THREE.MathUtils.lerp(arcLengths[i], arcLengths[i + 1], t);
    }
  }
  return bestArc;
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

  const esophSampleCount = 40;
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

  const stomachSpinePts = BASE_STOMACH_SPINE_POINTS.map(
    ([x, y, z]) => new THREE.Vector3(x, y + hiatalShiftMm, z),
  );
  const stomachSpine = new THREE.CatmullRomCurve3(stomachSpinePts);

  // Sample dense inner-lumen ellipsoids directly matching applyStomachWallDeformation (~1.8 mm wall)
  const stomachLobes: EsophagealLumenModel['stomachLobes'] = [];
  const lobeSamples = 22;
  const tmpPt = new THREE.Vector3();
  for (let i = 0; i <= lobeSamples; i++) {
    const u = i / lobeSamples;
    stomachSpine.getPointAt(u, tmpPt);
    const outerR = stomachRadiusProfile(u);
    const innerR = Math.max(outerR - 1.8, 7.2);
    const fundusDome = Math.exp(-((u - 0.2) ** 2) / 0.009);
    stomachLobes.push({
      cx: tmpPt.x + fundusDome * 0.8,
      cy: tmpPt.y + fundusDome * 1.8,
      cz: tmpPt.z,
      rx: innerR + fundusDome * 0.9,
      ry: innerR + fundusDome * 2.1,
      rz: innerR * 0.96,
    });
  }

  // Compute exact 4x4 target plane center so optimal insertion seat aligns to it
  const targetFrame = computeCardiaFundusTargetFrameInternal(stomachSpine, hiatalShiftMm);

  // Continuous lumen-centered insertion trajectory from upper esophagus -> GEJ ->
  // inner cardia anchor seat -> 4x4 oblique ablation plane center -> upper/mid body
  const insertionPts = [
    new THREE.Vector3(54.5, 204 + esophShift, 71.5), // u=0.00 upper abdominal esophagus
    new THREE.Vector3(58.0, 186 + esophShift, 76.0), // mid abdominal esophagus
    new THREE.Vector3(64.0, 166 + esophShift, 83.0), // distal esophagus
    new THREE.Vector3(73.0, 151 + hiatalShiftMm, 89.0), // GEJ throat
    new THREE.Vector3(82.5, 143 + hiatalShiftMm, 91.8), // inner cardia entrance (anchor seat)
    targetFrame.planeCenter.clone(), // optimal 4x4 cm oblique ablation seat (~t=0.64)
    new THREE.Vector3(112.0, 106 + hiatalShiftMm, 98.5), // upper gastric body
    new THREE.Vector3(92.0, 74 + hiatalShiftMm, 108.5), // mid-lower gastric body
  ];
  const insertionCurve = new THREE.CatmullRomCurve3(insertionPts, false, 'centripetal');

  const insSampleCount = 96;
  const insertionSamples: THREE.Vector3[] = [];
  const insertionArcLengths: number[] = [];
  let insAccum = 0;
  for (let i = 0; i <= insSampleCount; i++) {
    const pt = insertionCurve.getPointAt(i / insSampleCount);
    if (i > 0) insAccum += pt.distanceTo(insertionSamples[i - 1]);
    insertionSamples.push(pt);
    insertionArcLengths.push(insAccum);
  }
  const insertionTotalLenMm = insAccum;

  const model: EsophagealLumenModel = {
    hiatalShiftMm,
    esophagusCurve,
    esophagusSamples,
    esophagusArcLengths,
    esophagusTotalLenMm,
    insertionCurve,
    insertionSamples,
    insertionArcLengths,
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
// 2. SURFACE-TRACED 4 cm x 4 cm CARDIA-FUNDUS TARGET FRAME
//    Traces exact 40 mm arcs directly on the sculpted stomach wall surface!
// ---------------------------------------------------------------------------

export interface CardiaFundusTargetFrame {
  gejPoint: THREE.Vector3;
  /** 40 mm arc along superior fundus wall from Angle of His laterally */
  fundusArcPoints: THREE.Vector3[];
  /** 40 mm arc along medial cardia / lesser curvature wall from GEJ inferiorly */
  cardiaArcPoints: THREE.Vector3[];
  /** Endpoints of the oblique vagal ablation line connecting the two 4 cm landmarks */
  ablationLineFundusEnd: THREE.Vector3;
  ablationLineCardiaEnd: THREE.Vector3;
  /** Center and axis normal of the oblique ablation plane */
  planeCenter: THREE.Vector3;
  planeNormal: THREE.Vector3;
  /** Closed anatomical loop hugging the outer stomach wall on the 4x4 cm ablation plane */
  ablationBandPoints: THREE.Vector3[];
}

function traceWallArc(
  stomachSpine: THREE.CatmullRomCurve3,
  uStart: number,
  uEnd: number,
  outwardWallDir: THREE.Vector3,
  targetArcMm: number,
  steps = 64,
): THREE.Vector3[] {
  const spinePt = new THREE.Vector3();
  const spineTan = new THREE.Vector3();
  const radialDir = new THREE.Vector3();
  const rawPts: THREE.Vector3[] = [];
  const cumLen: number[] = [0];

  for (let i = 0; i <= steps; i++) {
    const u = THREE.MathUtils.lerp(uStart, uEnd, i / steps);
    stomachSpine.getPointAt(u, spinePt);
    stomachSpine.getTangentAt(u, spineTan).normalize();

    // Project desired anatomical wall direction perpendicular to local spine tangent
    radialDir
      .copy(outwardWallDir)
      .addScaledVector(spineTan, -outwardWallDir.dot(spineTan));
    if (radialDir.lengthSq() < 1e-6) radialDir.set(0, 1, 0);
    else radialDir.normalize();

    const angle = Math.atan2(radialDir.z, radialDir.x);
    const p = applyStomachWallDeformation(
      u,
      radialDir,
      spinePt,
      angle,
      new THREE.Vector3(),
    );
    rawPts.push(p);
    if (i > 0) {
      cumLen.push(cumLen[i - 1] + p.distanceTo(rawPts[i - 1]));
    }
  }

  // Resample exact targetArcMm (40.0 mm) into 17 smooth points along the stomach wall
  const outCount = 16;
  const result: THREE.Vector3[] = [];
  const maxLen = Math.min(targetArcMm, cumLen[cumLen.length - 1]);
  for (let k = 0; k <= outCount; k++) {
    const s = (k / outCount) * maxLen;
    let idx = 0;
    while (idx < cumLen.length - 2 && cumLen[idx + 1] < s) idx++;
    const seg = Math.max(cumLen[idx + 1] - cumLen[idx], 1e-5);
    const f = THREE.MathUtils.clamp((s - cumLen[idx]) / seg, 0, 1);
    result.push(new THREE.Vector3().lerpVectors(rawPts[idx], rawPts[idx + 1], f));
  }
  return result;
}

function computeCardiaFundusTargetFrameInternal(
  stomachSpine: THREE.CatmullRomCurve3,
  hiatalShiftMm: number,
): CardiaFundusTargetFrame {
  const gejPoint = new THREE.Vector3(73, 151 + hiatalShiftMm, 89);

  // 4 cm (40 mm) arc along the superior fundus roof moving laterally from Angle of His
  const superiorFundusDir = new THREE.Vector3(0.45, 0.89, 0.04).normalize();
  const fundusArcPoints = traceWallArc(
    stomachSpine,
    0.04,
    0.42,
    superiorFundusDir,
    40.0,
  );

  // 4 cm (40 mm) arc along the medial lesser curvature moving inferiorly from GEJ
  const medialCardiaDir = new THREE.Vector3(-0.78, -0.62, 0.05).normalize();
  const cardiaArcPoints = traceWallArc(
    stomachSpine,
    0.03,
    0.48,
    medialCardiaDir,
    40.0,
  );

  const ablationLineFundusEnd = fundusArcPoints[fundusArcPoints.length - 1].clone();
  const ablationLineCardiaEnd = cardiaArcPoints[cardiaArcPoints.length - 1].clone();

  const planeCenter = ablationLineFundusEnd
    .clone()
    .add(ablationLineCardiaEnd)
    .multiplyScalar(0.5);

  // Diagonal line direction (medial cardia -> superior/lateral fundus)
  const lineDir = ablationLineFundusEnd
    .clone()
    .sub(ablationLineCardiaEnd)
    .normalize();
  const approxAnt = new THREE.Vector3(0, 0, 1);
  // Distal normal perpendicular to the diagonal line pointing from GEJ into distal stomach
  const planeNormal = new THREE.Vector3().crossVectors(lineDir, approxAnt).normalize();
  if (planeNormal.x < 0) planeNormal.negate();

  // Build closed 3D vagal ablation loop hugging the actual outer gastric wall around the 4x4 plane
  const e1 = lineDir.clone();
  const e2 = new THREE.Vector3().crossVectors(planeNormal, e1).normalize();
  const halfChord = ablationLineFundusEnd.distanceTo(ablationLineCardiaEnd) * 0.5;
  const rx = THREE.MathUtils.clamp(halfChord + 0.4, 18.8, 21.0);
  const rz = 18.4; // matches anterior/posterior serosal wall around planeCenter

  const bandLoopCount = 16;
  const ablationBandPoints: THREE.Vector3[] = [];
  for (let i = 0; i < bandLoopCount; i++) {
    const theta = (i / bandLoopCount) * Math.PI * 2;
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

export function computeCardiaFundusTargetFrame(
  hiatalShiftMm = 0,
): CardiaFundusTargetFrame {
  const stomachSpinePts = BASE_STOMACH_SPINE_POINTS.map(
    ([x, y, z]) => new THREE.Vector3(x, y + hiatalShiftMm, z),
  );
  const stomachSpine = new THREE.CatmullRomCurve3(stomachSpinePts);
  return computeCardiaFundusTargetFrameInternal(stomachSpine, hiatalShiftMm);
}

// ---------------------------------------------------------------------------
// 3. ANALYTICAL INNER LUMEN SIGNED DISTANCE FIELD (ESOPHAGUS + STOMACH)
// ---------------------------------------------------------------------------

export interface LumenSdfResult {
  signedDistMm: number;
  inwardNormal: THREE.Vector3;
  region: 'esophagus' | 'gej' | 'stomach';
  localRadiusMm: number;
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
  const localEsophRadius =
    CATHETER_SPECS.esophagusInnerRadiusMm +
    THREE.MathUtils.smoothstep(fracToGej, 0.86, 1.0) * 1.4;

  const radialDistEsoph = Math.sqrt(bestEsophDistSq);
  const signedEsoph = localEsophRadius - radialDistEsoph;
  _normalEsoph.set(bestCenterX - pt.x, bestCenterY - pt.y, bestCenterZ - pt.z);
  if (_normalEsoph.lengthSq() > 1e-6) _normalEsoph.normalize();
  else _normalEsoph.set(0, 0, 1);

  const topCapDist = samples[0].y + 4 - pt.y;
  const clampedSignedEsoph = Math.min(signedEsoph, topCapDist);

  let bestStomachSigned = -Infinity;
  let bestStomachRadius = 20;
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
      _normalStomach.set(
        -(pt.x - lobe.cx) / (lobe.rx * lobe.rx),
        -(pt.y - lobe.cy) / (lobe.ry * lobe.ry),
        -(pt.z - lobe.cz) / (lobe.rz * lobe.rz),
      );
      if (_normalStomach.lengthSq() > 1e-8) _normalStomach.normalize();
      else _normalStomach.set(0, 1, 0);
    }
  }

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

  // Near the optimal 4x4 ablation seat (t ~ 0.64), blend smoothly so the balloon's
  // 40 mm equatorial plane aligns directly with the diagonal 4x4 ablation line.
  const targetFrame = computeCardiaFundusTargetFrame(hiatalShiftMm);
  const seatBlend = Math.exp(-((t - OPTIMAL_ANCHORED_PROGRESS) ** 2) / 0.012);
  if (seatBlend > 0.01) {
    _sampleTan.lerp(targetFrame.planeNormal, seatBlend * 0.92).normalize();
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
// 5. CONTINUOUS SINGLE-TUBE DUAL-BALLOON PHYSICS & LUMEN COLLISION SOLVER
// ---------------------------------------------------------------------------

export interface SolvedCatheterPhysics {
  cryoCenter: THREE.Vector3;
  quaternion: THREE.Quaternion;
  rotationDeg: [number, number, number];
  anchorCenter: THREE.Vector3;
  anchorQuaternion: THREE.Quaternion;
  cryoSemiAxes: THREE.Vector3;
  anchorSemiAxes: THREE.Vector3;
  /** Local-space elastic mucosal wall compression (direction * indentationMm) */
  cryoContactLocal: THREE.Vector3;
  anchorContactLocal: THREE.Vector3;
  /** Single continuous 56-node lumen-bounded tube from upper esophagus through both balloons to distal tip */
  shaftPoints: THREE.Vector3[];
  shaftArcLengthMm: number;
  feedback: CatheterPhysicsFeedback;
}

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
const _invAnchorQuat = new THREE.Quaternion();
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

  const cryoSdf0 = evalLumenSDF(cryoCenter, model, _tmpNormal);
  const cryoPastGejMm = cryoCenter.clone().sub(model.gejPoint).dot(model.gejTangent);

  // Align distal cryo-balloon axis smoothly with esophageal centerline while inside esophagus
  if (enforceLumenCollision && cryoPastGejMm < 8.0) {
    const uEsoph = THREE.MathUtils.clamp(
      cryoSdf0.esophagusArcMm / Math.max(model.esophagusTotalLenMm, 1),
      0.02,
      0.98,
    );
    const esophTan = model.esophagusCurve.getTangentAt(uEsoph).normalize();
    const alignStrength = THREE.MathUtils.smoothstep(8.0 - cryoPastGejMm, 0, 14);
    const targetQuat = new THREE.Quaternion().setFromUnitVectors(_downAxis, esophTan);
    quaternion.slerp(targetQuat, alignStrength);
    _proxAxis.set(0, 1, 0).applyQuaternion(quaternion).normalize();
  }

  // Compute physical esophageal inflation cap for distal cryo-balloon
  let cryoEffectivePct = THREE.MathUtils.clamp(inflationPct, 0, 100);
  let cryoEsophagusCapped = false;
  if (cryoPastGejMm < 12.0) {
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

  const cryoSemiAxes = getCryoSemiAxesMm(cryoEffectivePct);

  // Strict Lumen Wall Collision Relaxation for distal cryo-balloon
  let maxWallContactMm = 0;
  const cryoContactWorld = new THREE.Vector3();
  const anchorContactWorld = new THREE.Vector3();

  if (enforceLumenCollision) {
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
          if (iter === 5) {
            const contact = Math.min(pen, yieldMm);
            if (contact > maxWallContactMm) {
              maxWallContactMm = contact;
              cryoContactWorld.copy(_tmpNormal).multiplyScalar(contact);
            }
          }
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
  }

  // -------------------------------------------------------------------------
  // SPLINE-COUPLED PROXIMAL ANCHOR BALLOON (follows continuous curved lumen
  // 33 mm behind cryoCenter — zero rigid stick swinging outside esophagus!)
  // -------------------------------------------------------------------------
  const cryoArcOnInsertion = findClosestArcLength(
    cryoCenter,
    model.insertionSamples,
    model.insertionArcLengths,
  );
  const anchorArcMm = Math.max(
    4.0,
    cryoArcOnInsertion - CATHETER_SPECS.anchorCenterOffsetYMm,
  );
  const anchorSplinePos = new THREE.Vector3();
  const anchorSplineTan = new THREE.Vector3();
  getPositionAtArcLength(
    model.insertionSamples,
    model.insertionArcLengths,
    anchorArcMm,
    anchorSplinePos,
    anchorSplineTan,
  );

  // When both balloons are well inside the stomach, blend smoothly toward coaxial alignment
  // with cryoCenter; when crossing the curved GEJ/esophagus, follow the smooth lumen spline!
  const postGejMm = cryoCenter.clone().sub(model.gejPoint).dot(model.gejTangent);
  const coaxialBlend = THREE.MathUtils.smoothstep(postGejMm, 26.0, 44.0);

  const coaxialAnchorPos = cryoCenter
    .clone()
    .addScaledVector(_proxAxis, CATHETER_SPECS.anchorCenterOffsetYMm);
  const anchorCenter = anchorSplinePos.clone().lerp(coaxialAnchorPos, coaxialBlend * 0.65);

  // Enforce anchor center strictly inside lumen SDF (never penetrates esophagus wall!)
  const anchorSdfPre = evalLumenSDF(anchorCenter, model, _tmpNormal);
  const minCenterWall = CATHETER_SPECS.shaftRadiusMm + 0.8;
  if (enforceLumenCollision && anchorSdfPre.signedDistMm < minCenterWall) {
    anchorCenter.addScaledVector(_tmpNormal, minCenterWall - anchorSdfPre.signedDistMm);
  }

  // Anchor orientation follows local continuous shaft tangent (anchor -> cryo direction blended with spline)
  const localAnchorFlow = cryoCenter.clone().sub(anchorCenter);
  if (localAnchorFlow.lengthSq() > 1e-4) localAnchorFlow.normalize();
  else localAnchorFlow.copy(anchorSplineTan);
  const anchorFlowDir = anchorSplineTan.clone().lerp(localAnchorFlow, 0.55).normalize();
  const anchorQuaternion = new THREE.Quaternion().setFromUnitVectors(
    _downAxis,
    anchorFlowDir,
  );

  // Anchor inflation cap inside esophagus
  const anchorPastGejMm = anchorCenter.clone().sub(model.gejPoint).dot(model.gejTangent);
  let anchorEffectivePct = THREE.MathUtils.clamp(anchorInflationPct, 0, 100);
  let anchorEsophagusCapped = false;
  if (anchorPastGejMm < 4.0) {
    const progressPastGej = THREE.MathUtils.clamp((anchorPastGejMm + 6) / 10, 0, 1);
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
  const anchorSemiAxes = getAnchorSemiAxesMm(anchorEffectivePct);

  // Final anchor balloon radial containment & elastic contact check
  if (enforceLumenCollision) {
    const aSdf = evalLumenSDF(anchorCenter, model, _tmpNormal);
    const reqClear =
      aSdf.region === 'stomach'
        ? Math.max(anchorSemiAxes.x - CATHETER_SPECS.elasticWallYieldMm, 3.2)
        : Math.max(anchorSemiAxes.x + 0.3, 3.6);
    if (aSdf.signedDistMm < reqClear) {
      const fixDist = reqClear - aSdf.signedDistMm;
      anchorCenter.addScaledVector(_tmpNormal, fixDist);
      const contact = Math.min(fixDist, CATHETER_SPECS.elasticWallYieldMm);
      anchorContactWorld.copy(_tmpNormal).multiplyScalar(contact);
      maxWallContactMm = Math.max(maxWallContactMm, contact);
    }
  }

  _invQuat.copy(quaternion).invert();
  const cryoContactLocal = cryoContactWorld.clone().applyQuaternion(_invQuat);
  _invAnchorQuat.copy(anchorQuaternion).invert();
  const anchorContactLocal = anchorContactWorld.clone().applyQuaternion(_invAnchorQuat);

  // Determine Cardia Anchoring Status
  const finalAnchorPastGejMm = anchorCenter
    .clone()
    .sub(model.gejPoint)
    .dot(model.gejTangent);
  const distAnchorToGej = anchorCenter.distanceTo(model.gejPoint);
  let anchorStatus: AnchorStatus = 'free_in_stomach';
  if (finalAnchorPastGejMm < 1.0) {
    anchorStatus = 'in_esophagus';
  } else if (anchorEffectivePct >= 45 && distAnchorToGej <= 18.5) {
    anchorStatus = 'anchored_at_cardia';
  }

  // -------------------------------------------------------------------------
  // ONE CONTINUOUS 56-NODE LUMEN-CONSTRAINED FLEXIBLE TUBE
  // Runs seamlessly from upper esophagus -> anchorCenter -> cryoCenter -> distal tip
  // -------------------------------------------------------------------------
  const shaftPoints =
    params.outShaftPoints && params.outShaftPoints.length === SHAFT_NODE_COUNT
      ? params.outShaftPoints
      : Array.from({ length: SHAFT_NODE_COUNT }, () => new THREE.Vector3());

  const distalEndPt = cryoCenter
    .clone()
    .addScaledVector(_proxAxis, CATHETER_SPECS.distalTipOffsetYMm + 1.5);

  const esophTopCount = 34; // upper esophagus -> anchorCenter (indices 0..33)
  const bridgeCount = 12;   // anchorCenter -> cryoCenter (indices 34..45)
  const tipCount = SHAFT_NODE_COUNT - (esophTopCount + bridgeCount); // cryoCenter -> distalEndPt (indices 46..55)

  // Segment 1: Upper esophagus -> anchorCenter (smooth Hermite along esophagus centerline)
  const anchorSdf = evalLumenSDF(anchorCenter, model, _tmpNormal);
  const maxEsophU = THREE.MathUtils.clamp(
    anchorSdf.esophagusArcMm / Math.max(model.esophagusTotalLenMm, 1),
    0.04,
    1.0,
  );
  const upperEndEsophPt = model.esophagusCurve.getPointAt(maxEsophU);
  const upperEndDistToAnchor = upperEndEsophPt.distanceTo(anchorCenter);

  if (anchorPastGejMm <= 2.5 && upperEndDistToAnchor < 6.0) {
    for (let i = 0; i < esophTopCount; i++) {
      const f = i / (esophTopCount - 1);
      model.esophagusCurve.getPointAt(f * maxEsophU, shaftPoints[i]);
      if (f > 0.72) {
        const blend = THREE.MathUtils.smoothstep(f, 0.72, 1.0);
        shaftPoints[i].lerp(anchorCenter, blend);
      }
    }
    shaftPoints[esophTopCount - 1].copy(anchorCenter);
  } else {
    // Anchor is past GEJ: trace esophagus -> GEJ, then smooth Hermite GEJ -> anchorCenter
    const pureEsophNodes = 24;
    for (let i = 0; i < pureEsophNodes; i++) {
      const u = i / (pureEsophNodes - 1);
      model.esophagusCurve.getPointAt(u, shaftPoints[i]);
    }
    _p0.copy(model.gejPoint);
    _p1.copy(anchorCenter);
    const chord = Math.max(_p0.distanceTo(_p1), 2.0);
    const tanScale = Math.min(chord * 0.45, 14.0);
    _m0.copy(model.gejTangent).multiplyScalar(tanScale);
    _m1.copy(anchorFlowDir).multiplyScalar(tanScale);
    const remNodes = esophTopCount - pureEsophNodes;
    for (let j = 1; j <= remNodes; j++) {
      hermitePoint(_p0, _m0, _p1, _m1, j / remNodes, shaftPoints[pureEsophNodes - 1 + j]);
    }
    shaftPoints[esophTopCount - 1].copy(anchorCenter);
  }

  // Segment 2: Smooth continuous Hermite bridge anchorCenter -> cryoCenter (zero joint/kink)
  const bridgeChord = Math.max(anchorCenter.distanceTo(cryoCenter), 4.0);
  const bridgeScale = bridgeChord * 0.38;
  _p0.copy(anchorCenter);
  _p1.copy(cryoCenter);
  _m0.copy(anchorFlowDir).multiplyScalar(bridgeScale);
  _m1.copy(_proxAxis).multiplyScalar(-bridgeScale);
  for (let k = 1; k <= bridgeCount; k++) {
    hermitePoint(_p0, _m0, _p1, _m1, k / bridgeCount, shaftPoints[esophTopCount - 1 + k]);
  }
  shaftPoints[esophTopCount + bridgeCount - 1].copy(cryoCenter);

  // Segment 3: Continuous core through cryoCenter -> distal tip
  for (let m = 1; m <= tipCount; m++) {
    const f = m / tipCount;
    shaftPoints[esophTopCount + bridgeCount - 1 + m].lerpVectors(
      cryoCenter,
      distalEndPt,
      f,
    );
  }

  // Strict wall-containment projection + smoothing over the ENTIRE continuous tube
  const minShaftClearance =
    CATHETER_SPECS.shaftRadiusMm + CATHETER_SPECS.shaftWallClearanceMm;
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < SHAFT_NODE_COUNT - tipCount - 1; i++) {
      const node = shaftPoints[i];
      const sdf = evalLumenSDF(node, model, _tmpNormal);
      if (sdf.signedDistMm < minShaftClearance) {
        node.addScaledVector(_tmpNormal, minShaftClearance - sdf.signedDistMm);
      }
    }
    if (pass < 2) {
      for (let i = 2; i < SHAFT_NODE_COUNT - tipCount - 2; i++) {
        _smoothPrev.copy(shaftPoints[i - 1]);
        _smoothNext.copy(shaftPoints[i + 1]);
        shaftPoints[i]
          .multiplyScalar(0.64)
          .addScaledVector(_smoothPrev, 0.18)
          .addScaledVector(_smoothNext, 0.18);
      }
    }
  }
  for (let i = 1; i < SHAFT_NODE_COUNT - tipCount - 1; i++) {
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

  // Alignment score (%) of distal cryo-balloon equator with 4x4 cm oblique ablation plane
  const planeOffsetMm = Math.abs(
    _alignVec.subVectors(cryoCenter, targetFrame.planeCenter).dot(targetFrame.planeNormal),
  );
  const lateralOffsetMm = cryoCenter.distanceTo(targetFrame.planeCenter);
  const distalAxis = _proxAxis.clone().negate();
  const angleCos = Math.abs(distalAxis.dot(targetFrame.planeNormal));
  const posScore = THREE.MathUtils.clamp(
    1 - (planeOffsetMm * 0.7 + lateralOffsetMm * 0.35) / 24,
    0,
    1,
  );
  const angScore = THREE.MathUtils.clamp((angleCos - 0.45) / 0.55, 0, 1);
  const ablationLineAlignmentPct = Math.round(posScore * angScore * 100);

  const outEuler = new THREE.Euler().setFromQuaternion(quaternion, 'XYZ');
  const clampedRotDeg: [number, number, number] = [
    Math.round(THREE.MathUtils.radToDeg(outEuler.x)),
    Math.round(THREE.MathUtils.radToDeg(outEuler.y)),
    Math.round(THREE.MathUtils.radToDeg(outEuler.z)),
  ];

  const insertionDepthMm = Math.round(shaftArcLengthMm * 10) / 10;

  return {
    cryoCenter,
    quaternion,
    rotationDeg: clampedRotDeg,
    anchorCenter,
    anchorQuaternion,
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
