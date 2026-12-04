import * as THREE from 'three';
import type {
  CatheterState,
  ClinicalPreset,
  CohortId,
  CustomAssetCalibration,
  OrganControlState,
  OrganId,
  PatientCohortProfile,
  ProcedureWalkthroughStep,
} from '../types/clinical';

/**
 * World coordinate system matches `abdomen_anatomy.glb` (`Object_63 / frame_0`)
 * where 1 Three.js unit = 1 mm, Y-up, +X = anatomical Left, +Z = Anterior.
 */
export const UPPER_ABDOMEN_FOCUS = new THREE.Vector3(96, 128, 90);

export const DEFAULT_CALIBRATION: CustomAssetCalibration = {
  offsetMm: [0, 0, 0],
  scale: 1,
  rotationDeg: [0, 0, 0],
};

/**
 * Guided endoscopic trajectory through distal esophagus -> cardia -> proximal fundus
 * ablation line (matches Sedivention PDF page 3 oblique 4 cm x 4 cm target zone).
 */
export const CARDIA_FUNDUS_SPLINE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(64, 156, 86),  // Distal abdominal esophagus / GEJ
  new THREE.Vector3(82, 143, 93),  // Gastric cardia entry
  new THREE.Vector3(98, 134, 96),  // Optimal proximal fundus ablation line
  new THREE.Vector3(114, 124, 92), // Lateral fundus / greater curvature side
  new THREE.Vector3(106, 104, 102), // Upper gastric body
]);

/**
 * Proximal cardia–fundus target curve used for real-time Vagal Target Coverage
 * telemetry. The visible contact marker traces the stomach wall 30 mm from entry.
 */
export const ABLATION_BAND_POINTS: THREE.Vector3[] = [
  new THREE.Vector3(79, 148, 108),
  new THREE.Vector3(96, 144, 114),
  new THREE.Vector3(113, 134, 110),
  new THREE.Vector3(119, 123, 95),
  new THREE.Vector3(111, 122, 79),
  new THREE.Vector3(93, 132, 75),
  new THREE.Vector3(77, 143, 83),
];

export const ABLATION_BAND_CURVE = new THREE.CatmullRomCurve3(ABLATION_BAND_POINTS, true);

export function sampleCatheterPoseOnPath(pathProgress: number): {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
} {
  const t = THREE.MathUtils.clamp(pathProgress, 0, 1);
  const pos = CARDIA_FUNDUS_SPLINE.getPoint(t);
  const tangent = CARDIA_FUNDUS_SPLINE.getTangent(t).normalize();

  const quat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, -1, 0),
    tangent,
  );
  const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');

  return {
    positionMm: [
      Math.round(pos.x * 10) / 10,
      Math.round(pos.y * 10) / 10,
      Math.round(pos.z * 10) / 10,
    ],
    rotationDeg: [
      Math.round(THREE.MathUtils.radToDeg(euler.x)),
      Math.round(THREE.MathUtils.radToDeg(euler.y)),
      Math.round(THREE.MathUtils.radToDeg(euler.z)),
    ],
  };
}

export const INITIAL_CATHETER_STATE: CatheterState = (() => {
  const optimal = sampleCatheterPoseOnPath(0.5);
  return {
    positionMm: optimal.positionMm,
    rotationDeg: optimal.rotationDeg,
    pathProgress: 0.5,
    inflationPct: 100,
    freezeTimeSec: 180,
    isFreezing: false,
    gizmoMode: 'off',
  };
})();

export const PATIENT_COHORTS: Record<CohortId, PatientCohortProfile> = {
  standard: {
    id: 'standard',
    name: 'Case 01 — Standard Anatomy',
    shortLabel: 'Standard',
    bmiLabel: 'BMI 36 · Normal Lobe',
    clinicalSummary:
      'Typical obese upper abdominal geometry: left liver lobe > 50 mm from fundus, balanced perigastric fat buffer, vagal trunks at 2–4 mm.',
    liverEnlargement: 0,
    hiatalShiftMm: 0,
    spleenMedialShiftMm: 0,
    wallThicknessOffsetMm: 0,
  },
  hepatomegaly: {
    id: 'hepatomegaly',
    name: 'Case 02 — Enlarged Left Liver Lobe',
    shortLabel: 'Enlarged Liver',
    bmiLabel: 'BMI 41 · MASLD Hepatomegaly',
    clinicalSummary:
      'Hypertrophic left hepatic lobe sweeps anteriorly across cardia and gastric fundus, reducing hepatic clearance from > 50 mm into ≤ 25 mm risk range.',
    liverEnlargement: 1.0,
    hiatalShiftMm: 0,
    spleenMedialShiftMm: 0,
    wallThicknessOffsetMm: 0,
  },
  hiatal_hernia: {
    id: 'hiatal_hernia',
    name: 'Case 03 — Sliding Hiatal Hernia',
    shortLabel: 'Hiatal Hernia',
    bmiLabel: 'BMI 39 · +16 mm Cranial Shift',
    clinicalSummary:
      'Proximal stomach and GEJ migrate superiorly toward the diaphragmatic hiatus, compressing clearance to the left hemidiaphragm and left phrenic nerve.',
    liverEnlargement: 0.2,
    hiatalShiftMm: 16,
    spleenMedialShiftMm: 0,
    wallThicknessOffsetMm: 0,
  },
  thin_wall: {
    id: 'thin_wall',
    name: 'Case 04 — Thin Gastric Wall',
    shortLabel: 'Thin Wall',
    bmiLabel: 'BMI 31 · Reduced Fat Buffer',
    clinicalSummary:
      'Minimal perigastric adipose layer (-3.5 mm effective thermal buffer) accelerates cooling propagation toward diaphragm, pancreas tail, and spleen.',
    liverEnlargement: 0.15,
    hiatalShiftMm: 2,
    spleenMedialShiftMm: 4,
    wallThicknessOffsetMm: -3.5,
  },
  displaced_spleen: {
    id: 'displaced_spleen',
    name: 'Case 05 — Anteriorly Displaced Spleen',
    shortLabel: 'Displaced Spleen',
    bmiLabel: 'BMI 37 · Splenic Proximity',
    clinicalSummary:
      'Enlarged / medially positioned spleen abuts the lateral gastric fundus across a short gastrosplenic ligament, creating collateral risk on lateral placement.',
    liverEnlargement: 0,
    hiatalShiftMm: 0,
    spleenMedialShiftMm: 24,
    wallThicknessOffsetMm: 0,
  },
};

export const COHORT_LIST: PatientCohortProfile[] = [
  PATIENT_COHORTS.standard,
  PATIENT_COHORTS.hepatomegaly,
  PATIENT_COHORTS.hiatal_hernia,
  PATIENT_COHORTS.thin_wall,
  PATIENT_COHORTS.displaced_spleen,
];

export const PROCEDURE_WALKTHROUGH_STEPS: ProcedureWalkthroughStep[] = [
  {
    index: 0,
    shortTitle: '1. Insert',
    title: 'Step 1 · Endoscopic Insertion (GEJ Entry)',
    narration:
      'Advance deflated Blizzard cryocatheter through the abdominal esophagus to the gastroesophageal junction (0 s, 10% profile).',
    catheter: {
      ...sampleCatheterPoseOnPath(0.06),
      pathProgress: 0.06,
      inflationPct: 10,
      freezeTimeSec: 0,
      isFreezing: false,
      gizmoMode: 'off',
    },
    cohortId: 'standard',
    cameraPreset: 'surgical',
    sliceAxis: 'none',
    slicePositionMm: 140,
  },
  {
    index: 1,
    shortTitle: '2. Seat Line',
    title: 'Step 2 · Seat Along Cardia–Fundus Target Line',
    narration:
      'Position catheter centrally inside the proximal stomach along the oblique vagal ablation line; verify lumen containment.',
    catheter: {
      ...sampleCatheterPoseOnPath(0.5),
      pathProgress: 0.5,
      inflationPct: 22,
      freezeTimeSec: 0,
      isFreezing: false,
      gizmoMode: 'off',
    },
    cohortId: 'standard',
    cameraPreset: 'endoluminal',
    sliceAxis: 'none',
    slicePositionMm: 140,
  },
  {
    index: 2,
    shortTitle: '3. Inflate 4×4',
    title: 'Step 3 · Inflate 4 cm × 4 cm Balloon',
    narration:
      'Deploy full 40 × 40 mm balloon apposition against proximal gastric wall, bringing anterior and posterior vagal trunks within 2–4 mm.',
    catheter: {
      ...sampleCatheterPoseOnPath(0.5),
      pathProgress: 0.5,
      inflationPct: 100,
      freezeTimeSec: 0,
      isFreezing: false,
      gizmoMode: 'off',
    },
    cohortId: 'standard',
    cameraPreset: 'surgical',
    sliceAxis: 'none',
    slicePositionMm: 140,
  },
  {
    index: 3,
    shortTitle: '4. 180s Freeze',
    title: 'Step 4 · 180 s Therapeutic Cryo-Ablation',
    narration:
      'At 180 s (2 mm = -41.4 °C, 4 mm = -33.0 °C, 6 mm = +8.0 °C), vagal trunks reach lethal ablation while sharp drop-off spares adjacent organs.',
    catheter: {
      ...sampleCatheterPoseOnPath(0.5),
      pathProgress: 0.5,
      inflationPct: 100,
      freezeTimeSec: 180,
      isFreezing: false,
      gizmoMode: 'off',
    },
    cohortId: 'standard',
    cameraPreset: 'surgical',
    sliceAxis: 'none',
    slicePositionMm: 140,
  },
  {
    index: 4,
    shortTitle: '5. 360s Stress',
    title: 'Step 5 · 360 s & Enlarged Liver CT Stress Test',
    narration:
      'Extend freeze to 360 s (6 mm = -6.8 °C) with enlarged left liver lobe in Axial CT view to inspect localized surface thermal footprint.',
    catheter: {
      positionMm: [86, 138, 105],
      rotationDeg: [6, -8, 40],
      pathProgress: 0.44,
      inflationPct: 100,
      freezeTimeSec: 360,
      isFreezing: false,
      gizmoMode: 'off',
    },
    cohortId: 'hepatomegaly',
    cameraPreset: 'axial',
    sliceAxis: 'axial',
    slicePositionMm: 142,
  },
];

export const INITIAL_ORGAN_CONTROLS: Record<OrganId, OrganControlState> = {
  vagus_anterior: {
    id: 'vagus_anterior',
    label: 'Left (Anterior) Vagal Trunk',
    shortLabel: 'Ant. Vagus',
    category: 'target_nerve',
    tracked: true,
    visible: true,
    opacity: 1,
    colorHex: '#FACC15',
    source: 'procedural',
    clinicalNote: 'Primary therapeutic target along anterior cardia/fundus (target ≤ -20 °C).',
    expectedRangeMm: '2 – 4 mm',
  },
  vagus_posterior: {
    id: 'vagus_posterior',
    label: 'Posterior Vagal Trunk',
    shortLabel: 'Post. Vagus',
    category: 'target_nerve',
    tracked: true,
    visible: true,
    opacity: 1,
    colorHex: '#EAB308',
    source: 'procedural',
    clinicalNote: 'Primary therapeutic target along posterior esophageal-fundic junction.',
    expectedRangeMm: '2 – 5 mm',
  },
  diaphragm: {
    id: 'diaphragm',
    label: 'Left Hemidiaphragm',
    shortLabel: 'Diaphragm',
    category: 'risk_organ',
    tracked: true,
    visible: true,
    opacity: 0.42,
    colorHex: '#B4535E',
    source: 'procedural',
    clinicalNote: 'Often in direct superior contact with the gastric fundus; monitor at > 180 s.',
    expectedRangeMm: '≤ 15 mm',
  },
  phrenic_l: {
    id: 'phrenic_l',
    label: 'Left Phrenic Nerve',
    shortLabel: 'Phrenic N.',
    category: 'risk_nerve',
    tracked: true,
    visible: true,
    opacity: 1,
    colorHex: '#FB7185',
    source: 'procedural',
    clinicalNote: 'Off-target motor nerve via left hemidiaphragm; avoid cooling below 0 °C.',
    expectedRangeMm: '10 – 25 mm',
  },
  spleen: {
    id: 'spleen',
    label: 'Spleen',
    shortLabel: 'Spleen',
    category: 'risk_organ',
    tracked: true,
    visible: true,
    opacity: 0.88,
    colorHex: '#7E3B6B',
    source: 'procedural',
    clinicalNote: 'Lateral to gastric fundus across gastrosplenic ligament (≤ 50 mm).',
    expectedRangeMm: '12 – 38 mm',
  },
  pancreas: {
    id: 'pancreas',
    label: 'Pancreas (Tail)',
    shortLabel: 'Pancreas',
    category: 'risk_organ',
    tracked: true,
    visible: true,
    opacity: 0.88,
    colorHex: '#D9A45B',
    source: 'procedural',
    clinicalNote: 'Posterior-inferior to fundus; sensitive to off-target thermal pancreatitis.',
    expectedRangeMm: '15 – 42 mm',
  },
  esophagus: {
    id: 'esophagus',
    label: 'Abdominal Esophagus',
    shortLabel: 'Esophagus',
    category: 'risk_organ',
    tracked: true,
    visible: true,
    opacity: 0.65,
    colorHex: '#C97C7E',
    source: 'procedural',
    clinicalNote: 'Gastroesophageal junction entry; protect luminal mucosa from unintended stricture.',
    expectedRangeMm: '≤ 25 mm',
  },
  kidney_l: {
    id: 'kidney_l',
    label: 'Left Kidney (Upper Pole)',
    shortLabel: 'Left Kidney',
    category: 'risk_organ',
    tracked: true,
    visible: true,
    opacity: 0.85,
    colorHex: '#9E4B45',
    source: 'procedural',
    clinicalNote: 'Posterior within Gerota’s fascia (~30–50 mm from fundus).',
    expectedRangeMm: '30 – 50 mm',
  },
  liver: {
    id: 'liver',
    label: 'Liver (Left Lobe)',
    shortLabel: 'Liver',
    category: 'risk_organ',
    tracked: true,
    visible: true,
    opacity: 0.78,
    colorHex: '#8C3330',
    source: 'procedural',
    clinicalNote: 'Normally > 50 mm from fundus, but enters ≤ 50 mm risk envelope when enlarged.',
    expectedRangeMm: '> 50 mm (normal)',
  },
  celiac_plexus: {
    id: 'celiac_plexus',
    label: 'Celiac Plexus',
    shortLabel: 'Celiac Plexus',
    category: 'risk_nerve',
    tracked: true,
    visible: true,
    opacity: 1,
    colorHex: '#F97316',
    source: 'procedural',
    clinicalNote: 'Deep posterior autonomic plexus near celiac trunk (typically > 35–50 mm).',
    expectedRangeMm: '30 – 55 mm',
  },
  stomach: {
    id: 'stomach',
    label: 'Proximal Stomach & Fundus',
    shortLabel: 'Stomach',
    category: 'reference',
    tracked: false,
    visible: true,
    opacity: 0.34,
    colorHex: '#D88C84',
    source: 'procedural',
    clinicalNote: 'Translucent anatomical envelope revealing internal 4 cm × 4 cm balloon placement.',
    expectedRangeMm: 'Lumen',
  },
  vessels: {
    id: 'vessels',
    label: 'Aorta, Celiac & Splenic Vessels',
    shortLabel: 'Major Vessels',
    category: 'risk_vessel',
    tracked: true,
    visible: true,
    opacity: 0.88,
    colorHex: '#B91C1C',
    source: 'procedural',
    clinicalNote: 'Major arterial and venous structures (aorta, splenic, left gastric, portal) monitored for proximity and thermal heat-sink interaction.',
    expectedRangeMm: '12 – 45 mm',
  },
  gallbladder: {
    id: 'gallbladder',
    label: 'Gallbladder',
    shortLabel: 'Gallbladder',
    category: 'reference',
    tracked: false,
    visible: true,
    opacity: 0.82,
    colorHex: '#4E7D4E',
    source: 'procedural',
    clinicalNote: 'Inferior hepatic reference landmark.',
    expectedRangeMm: 'Reference',
  },
  kidney_r: {
    id: 'kidney_r',
    label: 'Right Kidney',
    shortLabel: 'Right Kidney',
    category: 'reference',
    tracked: false,
    visible: false,
    opacity: 0.7,
    colorHex: '#8C433E',
    source: 'procedural',
    clinicalNote: 'Contralateral anatomical orientation landmark.',
    expectedRangeMm: 'Reference',
  },
  heart: {
    id: 'heart',
    label: 'Heart (Inferior Border)',
    shortLabel: 'Heart',
    category: 'reference',
    tracked: false,
    visible: false,
    opacity: 0.35,
    colorHex: '#9F3642',
    source: 'procedural',
    clinicalNote: 'Superior thoracic reference above the diaphragm dome.',
    expectedRangeMm: 'Reference',
  },
};

export const CLINICAL_PRESETS: ClinicalPreset[] = [
  {
    id: 'optimal_180s',
    label: 'Optimal Target (180 s)',
    description: '4×4 cm balloon seated at cardia–fundus ablation line; vagal trunks ablated, organs protected.',
    catheter: {
      ...sampleCatheterPoseOnPath(0.5),
      pathProgress: 0.5,
      inflationPct: 100,
      freezeTimeSec: 180,
      isFreezing: false,
    },
    liverEnlargement: 0,
    cohortId: 'standard',
    cameraPreset: 'surgical',
  },
  {
    id: 'extended_360s',
    label: 'Extended Freeze (360 s)',
    description: 'Full 360 s freeze cycle showing 6 mm tissue dropping to -6.8 °C and sharper risk boundary.',
    catheter: {
      ...sampleCatheterPoseOnPath(0.5),
      pathProgress: 0.5,
      inflationPct: 100,
      freezeTimeSec: 360,
      isFreezing: false,
    },
    liverEnlargement: 0,
    cohortId: 'standard',
    cameraPreset: 'surgical',
  },
  {
    id: 'phrenic_risk',
    label: 'High Diaphragm Risk',
    description: 'Superior migration toward left hemidiaphragm bringing phrenic nerve into thermal danger.',
    catheter: {
      positionMm: [98, 152, 92],
      rotationDeg: [-6, 4, 28],
      pathProgress: 0.25,
      inflationPct: 100,
      freezeTimeSec: 240,
      isFreezing: false,
    },
    liverEnlargement: 0,
    cohortId: 'hiatal_hernia',
    cameraPreset: 'coronal',
  },
  {
    id: 'enlarged_liver',
    label: 'Enlarged Left Liver',
    description: 'Hepatomegaly extending the left hepatic lobe across the anterior fundus into ≤ 50 mm risk zone.',
    catheter: {
      positionMm: [84, 136, 106],
      rotationDeg: [8, -10, 42],
      pathProgress: 0.42,
      inflationPct: 100,
      freezeTimeSec: 210,
      isFreezing: false,
    },
    liverEnlargement: 1.0,
    cohortId: 'hepatomegaly',
    cameraPreset: 'axial',
  },
];
