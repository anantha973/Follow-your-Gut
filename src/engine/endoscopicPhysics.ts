import * as THREE from 'three';
import type { AnchorStatus, CatheterPhysicsFeedback } from '../types/clinical';

/**
 * Hard-coded calibrated landmarks, oblique 3.8 x 3.8 cm cardia-fundus plane,
 * and esophageal centerline waypoints extracted read-only from untouched
 * `public/models/abdomen_anatomy.glb` (frame_0, 1 unit = 1 mm, identity transform).
 */
export const GLB_CALIBRATED_GEOMETRY = {
  /** Exact Angle of His superior roof saddle vertex (mm) */
  angleOfHis: [119.17, 143.84, 90.19] as const,
  /** Fundus dome apex (mm) */
  fundusApex: [150.34, 157.89, 90.92] as const,
  /** Gastroesophageal junction (GEJ) throat center (mm) */
  gejCenter: [105.3, 141.4, 85.0] as const,
  /** GEJ lower-side medial exit lip where esophagus meets lesser curvature */
  gejMedialLip: [105.3, 132.48, 85.0] as const,
  /** Distal esophageal descending exit unit axis (Y = 155 -> 140 mm in untouched GLB) */
  esophEntryAxis: [0.6742, -0.4576, 0.5797] as const,
  /** Supine (sleeping/flat) gravity droop vector (-Z toward mattress, slight -Y inferior relaxation) */
  supineGravityVec: [0.0, -0.15, -1.0] as const,
  /** Parabolic elastica gravity curvature inside gastric cavity (mm^-1) */
  supineGravityCurvature: 0.012,
  /** Natural gravity-settled arc distance past GEJ for optimal balloon seating (mm) */
  optimalPastGejMm: 45.0,
  /** Verified surface points on the 3.8 x 3.8 cm oblique landmarks */
  P1_Fundus: [147.53, 157.57, 87.84] as const,
  P2_Cardia: [113.42, 108.64, 106.0] as const,
  P3_PostWall: [145.88, 110.05, 56.52] as const,
  /** Geometric cross-section centroid on the 3.8 x 3.8 cm oblique plane */
  planeCentroid: [137.89, 128.34, 78.64] as const,
  /** Natural supine gravity-settled center (s = 45 mm past GEJ, k = 0.012) */
  balloonSeatCenter: [135.64, 118.99, 98.94] as const,
  /** Unit normal of the balloon inflation plane (parallel to gravity-settled tube tangent) */
  planeNormal: [0.7805, -0.6235, 0.046] as const,
  /** In-plane unit axis strictly perpendicular to tube (superior-fundus to inferior-cardia) */
  uAxis: [0.6224, 0.7818, 0.0367] as const,
  /** In-plane unit axis strictly perpendicular to tube (anterior-posterior across both vagus trunks) */
  vAxis: [0.0588, 0.0, -0.9983] as const,
  /** Pre-traced 3.8 cm surface arc along superior fundus roof (Angle of His -> P1) */
  fundusArcPoints: [
    [119.17, 143.84, 90.19],
    [125.8, 147.8, 90.0],
    [133.2, 152.4, 89.6],
    [140.6, 155.8, 88.8],
    [147.53, 157.57, 87.84],
  ] as const,
  /** Pre-traced 3.8 cm surface arc starting at lower esophageal exit lip and going DOWN along lesser curvature */
  cardiaArcPoints: [
    [105.3, 132.48, 85.0],
    [108.47, 129.01, 92.99],
    [112.55, 124.15, 99.85],
    [113.73, 118.11, 106.0],
    [113.42, 108.64, 106.0],
  ] as const,
} as const;

/**
 * Calibrated Dual-Balloon Blizzard Physical Specifications (in mm)
 * - Distal Choice B Cryo-Balloon: 54 x 26 mm oblate ellipsoid
 *   (54 mm equatorial diameter perpendicular to shaft; 26 mm axial height)
 *   Settles gently under supine gravity so its equatorial plane spans close to BOTH
 *   anterior and posterior vagus trunks without clipping the real GLB stomach wall.
 * - Proximal GEJ Anchoring Balloon: 24 x 18 mm oblate stopper balloon
 *   Wider than the ~14–15 mm distal esophageal throat so once inflated inside the
 *   stomach entrance (s = 14 mm past GEJ) it mechanically anchors and locks the catheter.
 * - Inter-Balloon Center Spacing: 31.0 mm (9.0 mm clear pole-to-pole shaft bridge).
 * - Single Continuous Flexible Endoscopic Shaft: 4.8 mm OD (2.4 mm radius).
 */
export const CATHETER_SPECS = {
  cryoDeflatedRxMm: 3.4,
  cryoInflatedRxMm: 27.0, // 54 mm equatorial diameter perpendicular to shaft
  cryoDeflatedRyMm: 11.5,
  cryoInflatedRyMm: 13.0, // 26 mm axial height along shaft
  interBalloonGapMm: 9.0, // clear gap between poles (13.0 + 9.0 + 9.0 = 31.0 mm center spacing)
  anchorDeflatedRxMm: 3.0,
  anchorInflatedRxMm: 12.0, // 24 mm max diameter (> 15 mm GEJ throat -> true mechanical stopper!)
  anchorDeflatedRyMm: 7.4,
  anchorInflatedRyMm: 9.0, // 18 mm axial height
  /** Axial spacing between distal cryo-balloon center and proximal GEJ anchor center */
  anchorCenterOffsetYMm: 31.0,
  /** Distal atraumatic tip offset past cryo-balloon center */
  distalTipOffsetYMm: -15.5,
  shaftRadiusMm: 2.4,
  esophagusInnerRadiusMm: 7.4,
  gejThroatRadiusMm: 8.2,
  elasticWallYieldMm: 2.5,
  shaftWallClearanceMm: 0.6,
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
// 1. REAL GLB ESOPHAGUS & STOMACH CENTERLINE WAYPOINTS (frame_0, 1 unit = 1 mm)
// ---------------------------------------------------------------------------

/** 6 sampled centerline waypoints along the real untouched GLB distal esophagus */
export const BASE_ESOPHAGUS_POINTS: readonly [number, number, number][] = [
  [71.5, 210.0, 38.1],
  [70.3, 195.0, 44.3],
  [71.5, 180.0, 45.8],
  [80.1, 165.0, 56.8],
  [92.3, 152.0, 73.6],
  [105.3, 141.4, 85.0], // Real GLB GEJ throat center
];

/** Centerline waypoints along the real untouched GLB stomach (for procedural fallback & spline) */
export const BASE_STOMACH_SPINE_POINTS: readonly [number, number, number][] = [
  [105.3, 141.4, 85.0], // GEJ throat
  [139.1, 128.9, 77.6], // Verified 3.8 x 3.8 cm oblique Choice B cryo-balloon seat
  [154.0, 102.0, 96.0], // Upper gastric body
  [134.0, 74.0, 118.0], // Mid gastric body
  [84.0, 66.0, 126.0], // Gastric antrum
  [44.0, 76.0, 112.0], // Pylorus
];

/**
 * Outer gastric wall radius profile (mm) matching the real distended GLB stomach
 * (used only when user manually switches to the procedural fallback baseline).
 */
export function stomachRadiusProfile(u: number): number {
  if (u < 0.08) {
    return 8.5 + THREE.MathUtils.smoothstep(u, 0, 0.08) * 9.5;
  }
  if (u < 0.3) {
    return 18.0 + THREE.MathUtils.smoothstep(u, 0.08, 0.3) * 14.0; // ~32 mm outer radius at 3.8x3.8 plane
  }
  if (u < 0.6) {
    return 32.0 + Math.sin(((u - 0.3) / 0.3) * Math.PI) * 10.0; // ~42 mm upper body
  }
  if (u < 0.85) {
    return 32.0 - ((u - 0.6) / 0.25) * 14.0;
  }
  return 18.0 - THREE.MathUtils.smoothstep(u, 0.85, 1.0) * 7.5;
}

export function applyStomachWallDeformation(
  u: number,
  radialDir: THREE.Vector3,
  spineCenter: THREE.Vector3,
  angle: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const rad = stomachRadiusProfile(u);
  const rugae =
    1 + 0.015 * Math.sin(angle * 7 + u * 18) + 0.008 * Math.cos(angle * 11 - u * 10);
  out.copy(radialDir).multiplyScalar(rad * rugae);
  out.z *= 0.94;
  const fundusDome = Math.exp(-((u - 0.22) ** 2) / 0.012);
  if (out.y > 0) {
    out.y += fundusDome * (out.y / Math.max(rad, 1)) * 7.0;
  }
  return out.add(spineCenter);
}

/**
 * Optimal anchored progress along the continuous insertion path (0..1):
 * - 0.00..0.53: Deflated tube sliding down the center of the real GLB esophagus
 * - ~0.535: Distal cryo-balloon exits the real GLB GEJ at (105.3, 141.4, 85.0)
 * - 0.80: Verified supine gravity-settled sweet spot (~48 mm past GEJ):
 *         proximal anchor inflated to 65% (~17.7 x 16.9 mm) seats against the
 *         ~16.4 mm GEJ collar without over-stretching esophagus or vagal trunks,
 *         while the distal 54 x 26 mm cryo-balloon touches 3 vagal endings and
 *         sits very close to the upper vagal trunk.
 */
export const OPTIMAL_ANCHORED_PROGRESS = 0.80;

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

  const esophSampleCount = 36;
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
  const gejTangent = new THREE.Vector3(...GLB_CALIBRATED_GEOMETRY.esophEntryAxis).normalize();

  const stomachSpinePts = BASE_STOMACH_SPINE_POINTS.map(
    ([x, y, z]) => new THREE.Vector3(x, y + hiatalShiftMm, z),
  );
  const stomachSpine = new THREE.CatmullRomCurve3(stomachSpinePts);

  // Lightweight coarse gastric envelope lobes (covers fundus + straight esophageal continuation path)
  const stomachLobes: EsophagealLumenModel['stomachLobes'] = [
    { cx: 136.0, cy: 126.0 + hiatalShiftMm, cz: 98.0, rx: 38.0, ry: 34.0, rz: 36.0 },
    { cx: 148.0, cy: 110.0 + hiatalShiftMm, cz: 112.0, rx: 44.0, ry: 38.0, rz: 42.0 },
    { cx: 124.0, cy: 84.0 + hiatalShiftMm, cz: 114.0, rx: 46.0, ry: 36.0, rz: 42.0 },
    { cx: 76.0, cy: 68.0 + hiatalShiftMm, cz: 122.0, rx: 32.0, ry: 24.0, rz: 28.0 },
  ];

  // Piecewise natural insertion path (supine/flat sleeping patient):
  //   1) Esophagus (0 -> GEJ): follows exact centerline of the real GLB esophagus
  //   2) Stomach (GEJ -> +84 mm): exits parallel to esophEntryAxis and gently droops
  //      under supine gravity (-Z toward bed, slight -Y relaxation):
  //      P(s) = GEJ + s * d0 + 0.5 * k * s^2 * g
  const gastricDropLenMm = 84.0;
  const gravVec = new THREE.Vector3(...GLB_CALIBRATED_GEOMETRY.supineGravityVec);
  const gravK = GLB_CALIBRATED_GEOMETRY.supineGravityCurvature;
  const evalGastricPoint = (s: number): THREE.Vector3 =>
    gejPoint
      .clone()
      .addScaledVector(gejTangent, s)
      .addScaledVector(gravVec, 0.5 * gravK * s * s);

  const insertionPts = [
    ...esophPts.map((p) => p.clone()),
    evalGastricPoint(22.0),
    evalGastricPoint(45.0),
    evalGastricPoint(65.0),
    evalGastricPoint(gastricDropLenMm),
  ];
  const insertionCurve = new THREE.CatmullRomCurve3(insertionPts, false, 'centripetal');

  // Build exact piecewise samples: esophagus centerline + supine gravity-drooped gastric curve
  const gastricSampleCount = 44;
  const insertionSamples: THREE.Vector3[] = [];
  const insertionArcLengths: number[] = [];
  for (let i = 0; i < esophagusSamples.length; i++) {
    insertionSamples.push(esophagusSamples[i].clone());
    insertionArcLengths.push(esophagusArcLengths[i]);
  }
  let gastricAccum = esophagusTotalLenMm;
  for (let j = 1; j <= gastricSampleCount; j++) {
    const s = (j / gastricSampleCount) * gastricDropLenMm;
    const pt = evalGastricPoint(s);
    gastricAccum += pt.distanceTo(insertionSamples[insertionSamples.length - 1]);
    insertionSamples.push(pt);
    insertionArcLengths.push(gastricAccum);
  }
  const insertionTotalLenMm = gastricAccum;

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
// 2. HARD-CODED VERIFIED 3.8 cm x 3.8 cm CARDIA-FUNDUS TARGET FRAME
// ---------------------------------------------------------------------------

export interface CardiaFundusTargetFrame {
  gejPoint: THREE.Vector3;
  angleOfHis: THREE.Vector3;
  /** 38 mm arc along superior fundus roof from Angle of His to P1 */
  fundusArcPoints: THREE.Vector3[];
  /** 38 mm arc along medial cardia / lesser curvature from GEJ lip to P2 */
  cardiaArcPoints: THREE.Vector3[];
  /** Verified surface endpoints P1 (fundus), P2 (cardia), P3 (posterior wall) */
  ablationLineFundusEnd: THREE.Vector3;
  ablationLineCardiaEnd: THREE.Vector3;
  posteriorWallPoint: THREE.Vector3;
  /** Optimal Choice B balloon center and verified unit normal of the oblique plane */
  planeCenter: THREE.Vector3;
  planeNormal: THREE.Vector3;
  uAxis: THREE.Vector3;
  vAxis: THREE.Vector3;
  /** Closed equatorial ring at the 54 mm balloon rim / inner gastric wall interface */
  ablationBandPoints: THREE.Vector3[];
}

export function computeCardiaFundusTargetFrame(
  hiatalShiftMm = 0,
): CardiaFundusTargetFrame {
  const g = GLB_CALIBRATED_GEOMETRY;
  const shift = (p: readonly [number, number, number]) =>
    new THREE.Vector3(p[0], p[1] + hiatalShiftMm, p[2]);

  const gejPoint = shift(g.gejCenter);
  const angleOfHis = shift(g.angleOfHis);
  const fundusArcPoints = g.fundusArcPoints.map(shift);
  const cardiaArcPoints = g.cardiaArcPoints.map(shift);
  const ablationLineFundusEnd = shift(g.P1_Fundus);
  const ablationLineCardiaEnd = shift(g.P2_Cardia);
  const posteriorWallPoint = shift(g.P3_PostWall);
  const planeCenter = shift(g.balloonSeatCenter);
  const planeNormal = new THREE.Vector3(...g.planeNormal).normalize();
  const uAxis = new THREE.Vector3(...g.uAxis).normalize();
  const vAxis = new THREE.Vector3(...g.vAxis).normalize();

  // Closed 32-point ring along the 54 mm cryo-balloon equator / gastric wall contact zone
  const ringRadiusMm = CATHETER_SPECS.cryoInflatedRxMm + 0.6;
  const bandLoopCount = 32;
  const ablationBandPoints: THREE.Vector3[] = [];
  for (let i = 0; i < bandLoopCount; i++) {
    const theta = (i / bandLoopCount) * Math.PI * 2;
    ablationBandPoints.push(
      planeCenter
        .clone()
        .addScaledVector(uAxis, Math.cos(theta) * ringRadiusMm)
        .addScaledVector(vAxis, Math.sin(theta) * ringRadiusMm),
    );
  }

  return {
    gejPoint,
    angleOfHis,
    fundusArcPoints,
    cardiaArcPoints,
    ablationLineFundusEnd,
    ablationLineCardiaEnd,
    posteriorWallPoint,
    planeCenter,
    planeNormal,
    uAxis,
    vAxis,
    ablationBandPoints,
  };
}

// ---------------------------------------------------------------------------
// 3. LIGHTWEIGHT COARSE LUMEN BOUNDS CHECK (for HUD containment status only)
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
  const localEsophRadius = CATHETER_SPECS.esophagusInnerRadiusMm;
  const radialDistEsoph = Math.sqrt(bestEsophDistSq);
  const signedEsoph = localEsophRadius - radialDistEsoph;
  _normalEsoph.set(bestCenterX - pt.x, bestCenterY - pt.y, bestCenterZ - pt.z);
  if (_normalEsoph.lengthSq() > 1e-6) _normalEsoph.normalize();
  else _normalEsoph.set(0, 0, 1);

  let bestStomachSigned = -Infinity;
  let bestStomachRadius = 31;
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

  if (signedEsoph >= bestStomachSigned && pastGejMm < 4.0) {
    outNormal.copy(_normalEsoph);
    return {
      signedDistMm: signedEsoph,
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
// 4. SAMPLE CATHETER POSE ALONG SIMPLE 6-POINT ESOPHAGEAL -> STOMACH SPLINE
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
  const targetArc = t * model.insertionTotalLenMm;

  if (targetArc <= model.esophagusTotalLenMm) {
    // Inside the esophagus: follow the exact esophageal centerline
    getPositionAtArcLength(
      model.esophagusSamples,
      model.esophagusArcLengths,
      targetArc,
      _samplePos,
      _sampleTan,
    );
    // Smoothly align tangent with esophageal exit axis over final 12 mm approaching GEJ
    const approachGej = THREE.MathUtils.smoothstep(
      targetArc,
      Math.max(0, model.esophagusTotalLenMm - 12),
      model.esophagusTotalLenMm,
    );
    if (approachGej > 0.001) {
      _sampleTan.lerp(model.gejTangent, approachGej).normalize();
    }
  } else {
    // Inside the supine (sleeping/flat) stomach: exit along esophEntryAxis and gently droop
    // under gravity (-Z toward mattress, slight -Y relaxation). Local -Y aligns with T(s) so
    // the oblate cryo-balloon expands strictly perpendicular to the tube across both vagus sides.
    const gravVecX = GLB_CALIBRATED_GEOMETRY.supineGravityVec[0];
    const gravVecY = GLB_CALIBRATED_GEOMETRY.supineGravityVec[1];
    const gravVecZ = GLB_CALIBRATED_GEOMETRY.supineGravityVec[2];
    const gravK = GLB_CALIBRATED_GEOMETRY.supineGravityCurvature;
    const gastricMaxArc = Math.max(model.insertionTotalLenMm - model.esophagusTotalLenMm, 1);
    const frac = THREE.MathUtils.clamp((targetArc - model.esophagusTotalLenMm) / gastricMaxArc, 0, 1);
    const s = frac * 84.0;
    const halfKs2 = 0.5 * gravK * s * s;
    _samplePos
      .copy(model.gejPoint)
      .addScaledVector(model.gejTangent, s)
      .set(
        model.gejPoint.x + model.gejTangent.x * s + halfKs2 * gravVecX,
        model.gejPoint.y + model.gejTangent.y * s + halfKs2 * gravVecY,
        model.gejPoint.z + model.gejTangent.z * s + halfKs2 * gravVecZ,
      );
    _sampleTan
      .set(
        model.gejTangent.x + gravK * s * gravVecX,
        model.gejTangent.y + gravK * s * gravVecY,
        model.gejTangent.z + gravK * s * gravVecZ,
      )
      .normalize();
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
// 5. STREAMLINED SPLINE-DRIVEN DUAL-BALLOON CATHETER SOLVER
// ---------------------------------------------------------------------------

export interface SolvedCatheterPhysics {
  cryoCenter: THREE.Vector3;
  quaternion: THREE.Quaternion;
  rotationDeg: [number, number, number];
  anchorCenter: THREE.Vector3;
  anchorQuaternion: THREE.Quaternion;
  cryoSemiAxes: THREE.Vector3;
  anchorSemiAxes: THREE.Vector3;
  cryoContactLocal: THREE.Vector3;
  anchorContactLocal: THREE.Vector3;
  shaftPoints: THREE.Vector3[];
  shaftArcLengthMm: number;
  feedback: CatheterPhysicsFeedback;
}

const _tmpNormal = new THREE.Vector3();
const _proxAxis = new THREE.Vector3();
const _alignVec = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _m0 = new THREE.Vector3();
const _m1 = new THREE.Vector3();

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

/**
 * Computes the GEJ entrance boundary constraint along `pathProgress` (0..1)
 * when the proximal anchor balloon is inflated wider than the GEJ throat.
 * Ensures an inflated anchor inside the stomach cannot be pulled back into
 * the esophagus, and an inflated anchor inside the esophagus cannot cross
 * into the stomach without deflating first.
 */
export function clampProgressForGejAnchorStopper(
  prevProgress: number,
  requestedProgress: number,
  anchorInflationPct: number,
  hiatalShiftMm = 0,
): { progress: number; blocked: boolean } {
  const clampedReq = THREE.MathUtils.clamp(requestedProgress, 0, 1);
  const anchorAxes = getAnchorSemiAxesMm(anchorInflationPct);
  if (anchorAxes.x <= CATHETER_SPECS.gejThroatRadiusMm + 0.15) {
    return { progress: clampedReq, blocked: false };
  }

  const model = getEsophagealLumenModel(hiatalShiftMm);
  const seatArcMm =
    model.esophagusTotalLenMm +
    CATHETER_SPECS.anchorCenterOffsetYMm +
    anchorAxes.y +
    0.5;
  const seatProgress = THREE.MathUtils.clamp(
    seatArcMm / Math.max(model.insertionTotalLenMm, 1),
    0,
    1,
  );

  // Anchor currently inside stomach entrance: block pulling back into esophagus
  if (prevProgress >= seatProgress - 0.025 && clampedReq < seatProgress) {
    return { progress: seatProgress, blocked: true };
  }

  // Anchor currently inside esophagus while oversized: block pushing across GEJ collar
  const esophExitArcMm =
    model.esophagusTotalLenMm + CATHETER_SPECS.anchorCenterOffsetYMm - 2.0;
  const esophMaxProgress = THREE.MathUtils.clamp(
    esophExitArcMm / Math.max(model.insertionTotalLenMm, 1),
    0,
    1,
  );
  if (prevProgress <= esophMaxProgress && clampedReq > esophMaxProgress) {
    return { progress: esophMaxProgress, blocked: true };
  }

  return { progress: clampedReq, blocked: false };
}

export function solveCatheterPhysics(params: {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
  anchorInflationPct: number;
  inflationPct: number;
  hiatalShiftMm: number;
  enforceLumenCollision?: boolean;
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

  // Place proximal 24 x 18 mm GEJ anchoring balloon 31.0 mm behind cryoCenter along the natural path
  let cryoArc = findClosestArcLength(
    cryoCenter,
    model.insertionSamples,
    model.insertionArcLengths,
  );
  let anchorArc = Math.max(4.0, cryoArc - CATHETER_SPECS.anchorCenterOffsetYMm);
  const anchorCenter = new THREE.Vector3();
  const anchorSplineTan = new THREE.Vector3();
  getPositionAtArcLength(
    model.insertionSamples,
    model.insertionArcLengths,
    anchorArc,
    anchorCenter,
    anchorSplineTan,
  );

  let anchorPastGejMm = anchorCenter
    .clone()
    .sub(model.gejPoint)
    .dot(model.gejTangent);

  // Cap 24 x 18 mm anchoring balloon radius while it is still inside the narrow ~15 mm esophagus;
  // once it clears the GEJ into the stomach entrance it expands freely (65% = 17.7 mm stopper!)
  let anchorEffectivePct = THREE.MathUtils.clamp(anchorInflationPct, 0, 100);
  let anchorEsophagusCapped = false;
  if (anchorPastGejMm < 9.0) {
    const progressPastGej = THREE.MathUtils.clamp((anchorPastGejMm + 4) / 13, 0, 1);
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

  // Mechanical GEJ boundary stopper: if an inflated anchor balloon (> GEJ throat)
  // presses into the stomach entrance collar, prevent pulling back across the GEJ
  // and shift catheter forward to the exact GEJ seat contact point.
  let anchorPullbackBlocked = false;
  const minSeatPastGejMm = anchorSemiAxes.y + 0.5;
  if (
    enforceLumenCollision &&
    anchorSemiAxes.x > CATHETER_SPECS.gejThroatRadiusMm + 0.15 &&
    anchorPastGejMm >= -2.0 &&
    anchorPastGejMm <= minSeatPastGejMm + 0.35
  ) {
    anchorPullbackBlocked = true;
    const minAnchorArc = model.esophagusTotalLenMm + minSeatPastGejMm;
    if (anchorArc < minAnchorArc && anchorPastGejMm < minSeatPastGejMm) {
      anchorArc = minAnchorArc;
      cryoArc = Math.min(
        model.insertionTotalLenMm,
        anchorArc + CATHETER_SPECS.anchorCenterOffsetYMm,
      );
      const clampedTan = new THREE.Vector3();
      getPositionAtArcLength(
        model.insertionSamples,
        model.insertionArcLengths,
        cryoArc,
        cryoCenter,
        clampedTan,
      );
      quaternion.setFromUnitVectors(_downAxis, clampedTan);
      _proxAxis.set(0, 1, 0).applyQuaternion(quaternion).normalize();
      getPositionAtArcLength(
        model.insertionSamples,
        model.insertionArcLengths,
        anchorArc,
        anchorCenter,
        anchorSplineTan,
      );
      anchorPastGejMm = anchorCenter
        .clone()
        .sub(model.gejPoint)
        .dot(model.gejTangent);
    }
  }

  const cryoPastGejMm = cryoCenter.clone().sub(model.gejPoint).dot(model.gejTangent);

  // Cap distal cryo-balloon inflation while it is still inside the narrow ~14 mm esophagus
  let cryoEffectivePct = THREE.MathUtils.clamp(inflationPct, 0, 100);
  let cryoEsophagusCapped = false;
  if (cryoPastGejMm < 14.0) {
    const progressPastGej = THREE.MathUtils.clamp((cryoPastGejMm + 4) / 18, 0, 1);
    const maxAllowedRx = THREE.MathUtils.lerp(
      CATHETER_SPECS.esophagusInnerRadiusMm - 0.8,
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

  // Align anchor orientation smoothly along the local gravity-settled trajectory
  const anchorFlowDir = cryoCenter.clone().sub(anchorCenter);
  if (anchorFlowDir.lengthSq() > 1e-4) anchorFlowDir.normalize();
  else anchorFlowDir.copy(anchorSplineTan);
  anchorFlowDir.lerp(anchorSplineTan, 0.55).normalize();
  const anchorQuaternion = new THREE.Quaternion().setFromUnitVectors(
    _downAxis,
    anchorFlowDir,
  );

  const distAnchorToGej = anchorCenter.distanceTo(model.gejPoint);
  const finalAnchorPastGejMm = anchorPastGejMm;

  const isStopperWidth = anchorSemiAxes.x > CATHETER_SPECS.gejThroatRadiusMm + 0.15;
  const anchorSeatedAtBoundary =
    isStopperWidth &&
    finalAnchorPastGejMm >= -1.0 &&
    finalAnchorPastGejMm <= anchorSemiAxes.y + 9.5;

  let anchorStatus: AnchorStatus = 'free_in_stomach';
  if (finalAnchorPastGejMm < 2.0) {
    anchorStatus = 'in_esophagus';
  } else if (
    (anchorEffectivePct >= 50 || anchorSeatedAtBoundary) &&
    finalAnchorPastGejMm <= 24.0 &&
    distAnchorToGej <= 24.0
  ) {
    anchorStatus = 'anchored_at_cardia';
  }

  // Compliant elastic shoulder flattening where the inflated anchor seats against
  // the stomach entrance (GEJ collar)
  const anchorContactLocal = new THREE.Vector3(0, 0, 0);
  if (anchorSeatedAtBoundary) {
    const proximityFrac = THREE.MathUtils.clamp(
      1 - (finalAnchorPastGejMm - anchorSemiAxes.y) / 9.5,
      0.15,
      1,
    );
    const indentMm = 0.4 + proximityFrac * (anchorPullbackBlocked ? 1.9 : 1.2);
    // Negative local Y tells createCompliantBalloonMesh to flatten the +Y proximal pole against GEJ
    anchorContactLocal.set(0, -indentMm, 0);
  }

  // Build single continuous 56-node shaft from upper GLB esophagus -> anchor -> cryo -> distal tip
  const shaftPoints =
    params.outShaftPoints && params.outShaftPoints.length === SHAFT_NODE_COUNT
      ? params.outShaftPoints
      : Array.from({ length: SHAFT_NODE_COUNT }, () => new THREE.Vector3());

  const distalEndPt = cryoCenter
    .clone()
    .addScaledVector(_proxAxis, CATHETER_SPECS.distalTipOffsetYMm + 1.5);

  const esophTopCount = 34;
  const bridgeCount = 12;
  const tipCount = SHAFT_NODE_COUNT - (esophTopCount + bridgeCount);

  const anchorSdf = evalLumenSDF(anchorCenter, model, _tmpNormal);
  const maxEsophU = THREE.MathUtils.clamp(
    anchorSdf.esophagusArcMm / Math.max(model.esophagusTotalLenMm, 1),
    0.05,
    1.0,
  );

  if (finalAnchorPastGejMm <= 4.0) {
    for (let i = 0; i < esophTopCount; i++) {
      const f = i / (esophTopCount - 1);
      model.esophagusCurve.getPointAt(f * maxEsophU, shaftPoints[i]);
      if (f > 0.72) {
        shaftPoints[i].lerp(anchorCenter, THREE.MathUtils.smoothstep(f, 0.72, 1.0));
      }
    }
    shaftPoints[esophTopCount - 1].copy(anchorCenter);
  } else {
    const pureEsophNodes = 24;
    for (let i = 0; i < pureEsophNodes; i++) {
      model.esophagusCurve.getPointAt(i / (pureEsophNodes - 1), shaftPoints[i]);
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

  // Smooth Hermite bridge anchor -> cryo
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

  // Distal core through cryo -> atraumatic tip
  for (let m = 1; m <= tipCount; m++) {
    shaftPoints[esophTopCount + bridgeCount - 1 + m].lerpVectors(
      cryoCenter,
      distalEndPt,
      m / tipCount,
    );
  }

  let shaftArcLengthMm = 0;
  for (let i = 1; i < SHAFT_NODE_COUNT; i++) {
    shaftArcLengthMm += shaftPoints[i].distanceTo(shaftPoints[i - 1]);
  }

  // Alignment score (%) of distal 54x26 mm cryo-balloon equator with 3.8x3.8 cm oblique plane
  const planeOffsetMm = Math.abs(
    _alignVec.subVectors(cryoCenter, targetFrame.planeCenter).dot(targetFrame.planeNormal),
  );
  const lateralOffsetMm = cryoCenter.distanceTo(targetFrame.planeCenter);
  const distalAxis = _proxAxis.clone().negate();
  const angleCos = Math.abs(distalAxis.dot(targetFrame.planeNormal));
  const posScore = THREE.MathUtils.clamp(
    1 - (planeOffsetMm * 0.7 + lateralOffsetMm * 0.35) / 28,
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

  // Visual mucosal apposition metric (0 when deflated, ~1.3 mm gentle contact when inflated on seat)
  const wallContactMm =
    cryoEffectivePct >= 80 && ablationLineAlignmentPct >= 70
      ? Number((((cryoEffectivePct - 75) / 25) * 1.3).toFixed(1))
      : 0;
  const cryoContactLocal = new THREE.Vector3(
    0,
    wallContactMm > 0 ? wallContactMm * 0.45 : 0,
    0,
  );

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
      anchorSeatedAtBoundary,
      anchorPullbackBlocked,
      wallContactMm,
      insertionDepthMm: Math.round(shaftArcLengthMm * 10) / 10,
      ablationLineAlignmentPct,
    },
  };
}
