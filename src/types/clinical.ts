export type OrganId =
  | 'stomach'
  | 'diaphragm'
  | 'spleen'
  | 'pancreas'
  | 'esophagus'
  | 'kidney_l'
  | 'liver'
  | 'vagus_anterior'
  | 'vagus_posterior'
  | 'phrenic_l'
  | 'celiac_plexus'
  | 'heart'
  | 'kidney_r'
  | 'gallbladder'
  | 'vessels';

export type OrganCategory =
  | 'target_nerve'
  | 'risk_organ'
  | 'risk_vessel'
  | 'risk_nerve'
  | 'reference';

export type ThemeMode = 'light' | 'dark';

export type DistanceFilter = 'all' | 'within_5cm' | 'at_risk';

export type RiskZone =
  | 'target_ablated'
  | 'target_cooling'
  | 'target_missed'
  | 'safe'
  | 'caution'
  | 'danger';

export type CameraPreset = 'surgical' | 'axial' | 'coronal' | 'endoluminal';

export type SliceAxis = 'none' | 'axial' | 'coronal' | 'sagittal';

export type GizmoMode = 'off' | 'translate' | 'rotate';

export type DockTab = 'catheter' | 'anatomy' | 'distances' | 'report';

export type ContainmentStatus = 'contained' | 'wall_margin' | 'outside_lumen';

export type CohortId =
  | 'standard'
  | 'hepatomegaly'
  | 'hiatal_hernia'
  | 'thin_wall'
  | 'displaced_spleen';

export interface OrganControlState {
  id: OrganId;
  label: string;
  shortLabel: string;
  category: OrganCategory;
  tracked: boolean;
  visible: boolean;
  opacity: number;
  colorHex: string;
  source: 'procedural' | 'glb';
  clinicalNote: string;
  expectedRangeMm: string;
}

export type AnchorStatus =
  | 'in_esophagus'
  | 'free_in_stomach'
  | 'anchored_at_cardia';

export type ProcedurePlayStatus = 'idle' | 'playing' | 'paused';

export type ProcedurePlayPhase =
  | 'idle'
  | 'enter'
  | 'inflate_anchor'
  | 'pullback_lock'
  | 'inflate_cryo'
  | 'freeze'
  | 'retract';

export interface ProcedurePlayConfig {
  targetInsertionPct: number;
  targetAnchorPct: number;
  targetCryoPct: number;
  targetFreezeSec: number;
}

export interface CatheterState {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
  pathProgress: number; // 0..1 continuous esophagus -> GEJ -> cardia -> fundus -> body
  anchorInflationPct: number; // 0..100% proximal cardia-anchoring balloon (24 x 18 mm)
  inflationPct: number; // 0..100% distal oblate cryo-balloon (54 x 26 mm)
  freezeTimeSec: number; // 0..360 s
  isFreezing: boolean;
  gizmoMode: GizmoMode;
}

export interface CatheterPhysicsFeedback {
  anchorStatus: AnchorStatus;
  cryoEffectiveInflationPct: number;
  anchorEffectiveInflationPct: number;
  cryoEsophagusCapped: boolean;
  anchorEsophagusCapped: boolean;
  anchorSeatedAtBoundary: boolean;
  anchorPullbackBlocked: boolean;
  wallContactMm: number;
  insertionDepthMm: number;
  ablationLineAlignmentPct: number;
}

export interface VesselSubReading {
  id: string;
  label: string;
  distanceMm: number;
  estimatedTempC: number;
  zone: RiskZone;
}

export interface ProximityReading {
  id: OrganId;
  label: string;
  category: OrganCategory;
  distanceMm: number;
  estimatedTempC: number;
  zone: RiskZone;
  within5Cm: boolean;
  closestBalloonPt: [number, number, number];
  closestOrganPt: [number, number, number];
  clinicalNote: string;
  subReadings?: VesselSubReading[];
}

export interface IsothermRadiiMm {
  rNeg40C: number;
  rNeg20C: number;
  r0C: number;
}

export interface LumenContainmentInfo {
  status: ContainmentStatus;
  /** Positive = inside lumen (mm margin to wall), negative = outside lumen (mm past outer wall) */
  marginMm: number;
  message: string;
}

export interface VagalCoverageInfo {
  coveragePct: number; // 0..100% of proximal cardia-fundus ablation band <= -20 °C
  ablatedSamples: number;
  totalSamples: number;
  meanBandTempC: number;
}

export interface PatientCohortProfile {
  id: CohortId;
  name: string;
  shortLabel: string;
  bmiLabel: string;
  clinicalSummary: string;
  liverEnlargement: number; // 0..1
  hiatalShiftMm: number; // cranial shift (+Y) of proximal stomach/GEJ/vagus
  spleenMedialShiftMm: number; // medial-anterior shift (-X/+Z) of spleen toward fundus
  wallThicknessOffsetMm: number; // negative = thinner gastric wall / reduced perigastric fat buffer
  recommendedCatheter?: Partial<CatheterState>;
}

export interface ProcedureWalkthroughStep {
  index: number;
  shortTitle: string;
  title: string;
  narration: string;
  catheter: Partial<CatheterState>;
  cohortId: CohortId;
  cameraPreset: CameraPreset;
  sliceAxis: SliceAxis;
  slicePositionMm: number;
  showTargetGuide?: boolean;
}

export interface CustomAssetCalibration {
  offsetMm: [number, number, number];
  scale: number;
  rotationDeg: [number, number, number];
}

export interface AnatomyModelEntry {
  id: string;
  label: string;
  kind: 'procedural' | 'abdomen_glb' | 'custom_cad';
  fileName: string | null;
  mappedNodeCount: number;
}

export interface LoadedAssetInfo {
  models: AnatomyModelEntry[];
  activeModelId: string;
  autoFetchState: 'loading' | 'loaded' | 'fallback';
  stomachAssetName: string | null;
  catheterAssetName: string | null;
  mappedNodes: string[];
}

export interface CtSliceSegment2D {
  organId: OrganId;
  label: string;
  colorHex: string;
  ctIntensity: number; // 0..255 grayscale Hounsfield-like luminance
  /** 2D plane coordinates [u0, v0, u1, v1, ...] in mm */
  segments: number[];
}

export interface CtSliceFrame {
  axis: SliceAxis;
  positionMm: number;
  organContours: CtSliceSegment2D[];
  balloonCenterUV: [number, number];
  balloonRadiusUV: [number, number];
  balloonAngleRad: number;
  balloonCrossSectionValid: boolean;
  anchorCenterUV: [number, number];
  anchorRadiusUV: [number, number];
  anchorAngleRad: number;
  anchorCrossSectionValid: boolean;
  isothermsMm: IsothermRadiiMm;
  freezeTimeSec: number;
}

export interface TelemetrySnapshot {
  timestampIso: string;
  procedure: 'Sedivention Blizzard Gastric Cryo-Ablation';
  activeAnatomyModel: string;
  anatomySource: 'procedural_mm_calibrated' | 'umcg_glb_hybrid';
  cohort: {
    id: CohortId;
    name: string;
    liverVariant: 'normal' | 'enlarged_left_lobe';
    liverEnlargementFactor: number;
    hiatalShiftMm: number;
    spleenMedialShiftMm: number;
    wallThicknessOffsetMm: number;
  };
  catheter: {
    positionMm: [number, number, number];
    rotationDeg: [number, number, number];
    insertionDepthMm: number;
    anchorStatus: AnchorStatus;
    anchorInflationPct: number;
    anchorDiameterMm: number;
    anchorLengthMm: number;
    inflationPct: number;
    balloonDiameterMm: number;
    balloonLengthMm: number;
    interBalloonGapMm: number;
    freezeTimeSec: number;
  };
  targetMetrics: {
    vagalCoveragePct: number;
    meanBandTempC: number;
    ablationLineAlignmentPct: number;
    lumenContainment: ContainmentStatus;
    lumenMarginMm: number;
  };
  isothermsMm: IsothermRadiiMm;
  overallStatus: 'optimal' | 'caution' | 'danger';
  summaryBullets: string[];
  structures: ProximityReading[];
}

export interface ClinicalPreset {
  id: string;
  label: string;
  description: string;
  catheter: Partial<CatheterState>;
  liverEnlargement: number;
  cohortId?: CohortId;
  cameraPreset?: CameraPreset;
}

declare global {
  interface Window {
    __BLIZZARD_TELEMETRY__?: TelemetrySnapshot;
  }
}
