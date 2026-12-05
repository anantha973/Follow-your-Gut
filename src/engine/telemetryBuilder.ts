import type {
  CatheterPhysicsFeedback,
  CatheterState,
  IsothermRadiiMm,
  LumenContainmentInfo,
  PatientCohortProfile,
  ProximityReading,
  TelemetrySnapshot,
  VagalCoverageInfo,
} from '../types/clinical';
import {
  CATHETER_SPECS,
  getAnchorSemiAxesMm,
  getCryoSemiAxesMm,
} from './endoscopicPhysics';

export function buildTelemetrySnapshot(params: {
  catheter: CatheterState;
  physicsFeedback: CatheterPhysicsFeedback;
  isotherms: IsothermRadiiMm;
  readings: ProximityReading[];
  cohort: PatientCohortProfile;
  liverEnlargement: number;
  activeModelLabel: string;
  hasUmcgGlb: boolean;
  vagalCoverage: VagalCoverageInfo;
  containment: LumenContainmentInfo;
}): TelemetrySnapshot {
  const {
    catheter,
    physicsFeedback,
    isotherms,
    readings,
    cohort,
    liverEnlargement,
    activeModelLabel,
    hasUmcgGlb,
    vagalCoverage,
    containment,
  } = params;

  const offTargetDanger = readings.filter(
    (r) => r.category !== 'target_nerve' && r.zone === 'danger',
  );
  const offTargetCaution = readings.filter(
    (r) => r.category !== 'target_nerve' && r.zone === 'caution',
  );
  const targetNerves = readings.filter((r) => r.category === 'target_nerve');
  const ablatedTargets = targetNerves.filter((r) => r.zone === 'target_ablated');

  let overallStatus: 'optimal' | 'caution' | 'danger' = 'optimal';
  if (offTargetDanger.length > 0 || containment.status === 'outside_lumen') {
    overallStatus = 'danger';
  } else if (
    offTargetCaution.length > 0 ||
    containment.status === 'wall_margin' ||
    (catheter.freezeTimeSec >= 120 &&
      (ablatedTargets.length < targetNerves.length || vagalCoverage.coveragePct < 55))
  ) {
    overallStatus = 'caution';
  }

  const summaryBullets: string[] = [];

  const anchorLabel =
    physicsFeedback.anchorStatus === 'anchored_at_cardia'
      ? 'Proximal anchoring balloon seated at inner gastric cardia entrance'
      : physicsFeedback.anchorStatus === 'in_esophagus'
        ? 'Catheter advancing inside esophageal lumen'
        : 'Catheter inside gastric lumen (anchor unseated)';

  if (containment.status === 'outside_lumen') {
    summaryBullets.push(`ALERT — ${containment.message}`);
  } else {
    summaryBullets.push(
      `${anchorLabel}. Oblique 3.8 × 3.8 cm ablation-plane alignment is ${physicsFeedback.ablationLineAlignmentPct}% with ${vagalCoverage.coveragePct}% vagal band coverage (mean ${vagalCoverage.meanBandTempC.toFixed(1)} °C).`,
    );
  }

  if (ablatedTargets.length === targetNerves.length && targetNerves.length > 0) {
    summaryBullets.push(
      `Vagal trunks ablated: ${targetNerves
        .map((t) => `${t.label} (${t.distanceMm.toFixed(1)} mm / ${t.estimatedTempC.toFixed(1)} °C)`)
        .join(', ')}.`,
    );
  } else if (catheter.freezeTimeSec < 60) {
    summaryBullets.push(
      `Pre-ablation positioning (${Math.round(catheter.freezeTimeSec)} s): seat proximal 24 × 18 mm stopper anchor at GEJ, inflate 54 × 26 mm oblate cryo-balloon, and run 180 s freeze.`,
    );
  } else {
    const missed = targetNerves
      .filter((t) => t.zone !== 'target_ablated')
      .map((t) => `${t.label} (${t.distanceMm.toFixed(1)} mm, ${t.estimatedTempC.toFixed(1)} °C)`);
    if (missed.length > 0) {
      summaryBullets.push(
        `Sub-therapeutic vagal trunk coverage: align 54 mm oblate equator with cardia–fundus ablation plane for ${missed.join(' and ')}.`,
      );
    }
  }

  if (offTargetDanger.length > 0) {
    summaryBullets.push(
      `Off-target thermal danger: ${offTargetDanger
        .map((o) => `${o.label} at ${o.distanceMm.toFixed(1)} mm (${o.estimatedTempC.toFixed(1)} °C)`)
        .join('; ')}. Reposition balloon or shorten freeze cycle.`,
    );
  } else if (offTargetCaution.length > 0) {
    summaryBullets.push(
      `Collateral proximity caution: ${offTargetCaution
        .map((o) => `${o.label} at ${o.distanceMm.toFixed(1)} mm (${o.estimatedTempC.toFixed(1)} °C)`)
        .join('; ')}. Monitor localized surface heatmap closely.`,
    );
  } else {
    summaryBullets.push(
      `All tracked off-target organs and nerves remain safely outside the 0 °C iceball front.`,
    );
  }

  if (cohort.id !== 'standard' || liverEnlargement >= 0.45) {
    summaryBullets.push(`Active Patient Profile (${cohort.name}): ${cohort.clinicalSummary}`);
  }

  const cryoAxes = getCryoSemiAxesMm(physicsFeedback.cryoEffectiveInflationPct);
  const anchorAxes = getAnchorSemiAxesMm(physicsFeedback.anchorEffectiveInflationPct);
  const diameterMm = Number((cryoAxes.x * 2).toFixed(1));
  const lengthMm = Number((cryoAxes.y * 2).toFixed(1));
  const anchorDiameterMm = Number((anchorAxes.x * 2).toFixed(1));
  const anchorLengthMm = Number((anchorAxes.y * 2).toFixed(1));

  const snapshot: TelemetrySnapshot = {
    timestampIso: new Date().toISOString(),
    procedure: 'Sedivention Blizzard Gastric Cryo-Ablation',
    activeAnatomyModel: activeModelLabel,
    anatomySource: hasUmcgGlb ? 'umcg_glb_hybrid' : 'procedural_mm_calibrated',
    cohort: {
      id: cohort.id,
      name: cohort.name,
      liverVariant: liverEnlargement >= 0.45 ? 'enlarged_left_lobe' : 'normal',
      liverEnlargementFactor: Number(liverEnlargement.toFixed(2)),
      hiatalShiftMm: cohort.hiatalShiftMm,
      spleenMedialShiftMm: cohort.spleenMedialShiftMm,
      wallThicknessOffsetMm: cohort.wallThicknessOffsetMm,
    },
    catheter: {
      positionMm: catheter.positionMm,
      rotationDeg: catheter.rotationDeg,
      insertionDepthMm: physicsFeedback.insertionDepthMm,
      anchorStatus: physicsFeedback.anchorStatus,
      anchorInflationPct: physicsFeedback.anchorEffectiveInflationPct,
      anchorDiameterMm,
      anchorLengthMm,
      inflationPct: physicsFeedback.cryoEffectiveInflationPct,
      balloonDiameterMm: diameterMm,
      balloonLengthMm: lengthMm,
      interBalloonGapMm: CATHETER_SPECS.interBalloonGapMm,
      freezeTimeSec: Math.round(catheter.freezeTimeSec),
    },
    targetMetrics: {
      vagalCoveragePct: vagalCoverage.coveragePct,
      meanBandTempC: Number(vagalCoverage.meanBandTempC.toFixed(1)),
      ablationLineAlignmentPct: physicsFeedback.ablationLineAlignmentPct,
      lumenContainment: containment.status,
      lumenMarginMm: Number(containment.marginMm.toFixed(1)),
    },
    isothermsMm: {
      rNeg40C: Number(isotherms.rNeg40C.toFixed(2)),
      rNeg20C: Number(isotherms.rNeg20C.toFixed(2)),
      r0C: Number(isotherms.r0C.toFixed(2)),
    },
    overallStatus,
    summaryBullets,
    structures: readings.map((r) => ({
      ...r,
      distanceMm: Number(r.distanceMm.toFixed(1)),
      estimatedTempC: Number(r.estimatedTempC.toFixed(1)),
    })),
  };

  if (typeof window !== 'undefined') {
    window.__BLIZZARD_TELEMETRY__ = snapshot;
    window.dispatchEvent(new CustomEvent('blizzard:telemetry', { detail: snapshot }));
  }

  return snapshot;
}
