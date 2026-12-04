import type {
  CatheterState,
  IsothermRadiiMm,
  LumenContainmentInfo,
  PatientCohortProfile,
  ProximityReading,
  TelemetrySnapshot,
  VagalCoverageInfo,
} from '../types/clinical';

export function buildTelemetrySnapshot(params: {
  catheter: CatheterState;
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

  if (containment.status === 'outside_lumen') {
    summaryBullets.push(`ALERT — ${containment.message}`);
  } else {
    summaryBullets.push(
      `Lumen Containment: ${containment.message} Cardia–fundus vagal band therapeutic coverage (≤ -20 °C) is ${vagalCoverage.coveragePct}% (mean band temp ${vagalCoverage.meanBandTempC.toFixed(1)} °C).`,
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
      `Pre-ablation positioning (${Math.round(catheter.freezeTimeSec)} s): advance freeze duration to 180 s to reach ≤ -20 °C across anterior and posterior vagal trunks.`,
    );
  } else {
    const missed = targetNerves
      .filter((t) => t.zone !== 'target_ablated')
      .map((t) => `${t.label} (${t.distanceMm.toFixed(1)} mm, ${t.estimatedTempC.toFixed(1)} °C)`);
    if (missed.length > 0) {
      summaryBullets.push(
        `Sub-therapeutic vagal trunk coverage: adjust balloon closer to cardia–fundus line for ${missed.join(' and ')}.`,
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

  const diameterMm = Number((9 + (catheter.inflationPct / 100) * 31).toFixed(1));
  const lengthMm = Number((36 + (catheter.inflationPct / 100) * 4).toFixed(1));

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
      inflationPct: Math.round(catheter.inflationPct),
      balloonDiameterMm: diameterMm,
      balloonLengthMm: lengthMm,
      freezeTimeSec: Math.round(catheter.freezeTimeSec),
    },
    targetMetrics: {
      vagalCoveragePct: vagalCoverage.coveragePct,
      meanBandTempC: Number(vagalCoverage.meanBandTempC.toFixed(1)),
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
