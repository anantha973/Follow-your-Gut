import * as THREE from 'three';
import type { CatheterState, ClinicalPreset, OrganControlState, OrganId } from '../types/clinical';

/**
 * World coordinate system matches `abdomen_anatomy.glb` (`Object_63 / frame_0`)
 * where 1 Three.js unit = 1 mm, Y-up, +X = anatomical Left, +Z = Anterior.
 *
 * Key UMCG bounding boxes (in raw mm):
 *   Liver (`Lever`):       min [-86.4, 26.2, -12.6], max [158.9, 176.5, 184.6]
 *   Spleen (`Spleen_Milt`): min [147.8, 80.2, 20.9], max [195.8, 156.5, 70.7]
 *   Pancreas (`Pancreas`): min [12.4, 27.8, 44.5],  max [156.1, 118.1, 121.6]
 *   Kidney_L:              min [108.3, 20.8, -25.0], max [178.7, 121.1, 48.7]
 *   Kidney_R:              min [-39.0, 7.4, -23.7],  max [24.7, 107.8, 44.0]
 *   Heart:                 min [2.7, 150.3, 40.9],   max [122.7, 310.5, 169.4]
 *
 * Gastric Fundus & Cardia anchor center: approximately [96, 132, 92] mm.
 */
export const UPPER_ABDOMEN_FOCUS = new THREE.Vector3(96, 128, 90);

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
    inflationPct: 100, // 40 mm x 40 mm full therapeutic deployment
    freezeTimeSec: 180, // Primary empirical milestone from Sedivention PDF
    isFreezing: false,
    gizmoMode: 'off',
  };
})();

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
    opacity: 0.72,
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
    opacity: 0.36,
    colorHex: '#D88C84',
    source: 'procedural',
    clinicalNote: 'Translucent anatomical envelope revealing internal 4 cm × 4 cm balloon placement.',
    expectedRangeMm: 'Lumen',
  },
  vessels: {
    id: 'vessels',
    label: 'Aorta, Celiac & Splenic Vessels',
    shortLabel: 'Vessels',
    category: 'reference',
    tracked: false,
    visible: true,
    opacity: 0.82,
    colorHex: '#B91C1C',
    source: 'procedural',
    clinicalNote: 'Major arterial and venous landmarks providing heat-sink context.',
    expectedRangeMm: 'Reference',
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
    cameraPreset: 'axial',
  },
];
