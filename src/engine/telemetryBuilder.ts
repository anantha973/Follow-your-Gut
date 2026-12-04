import type {
  CatheterState,
  IsothermRadiiMm,
  ProximityReading,
  TelemetrySnapshot,
} from '../types/clinical';

export function buildTelemetrySnapshot(params: {
  catheter: CatheterState;
  isotherms: IsothermRadiiMm;
  readings: ProximityReading[];
  liverEnlargement: number;
  hasUmcgGlb: boolean;
}): TelemetrySnapshot {
  const { catheter, isotherms, readings, liverEnlargement, hasUmcgGlb } = params;

  const offTargetDanger = readings.filter(
    (r) => r.category !== 'target_nerve' && r.zone === 'danger',
  );
  const offTargetCaution = readings.filter(
    (r) => r.category !== 'target_nerve' && r.zone === 'caution',
  );
  const targetNerves = readings.filter((r) => r.category === 'target_nerve');
  const ablatedTargets = targetNerves.filter((r) => r.zone === 'target_ablated');

  let overallStatus: 'optimal' | 'caution' | 'danger' = 'optimal';
  if (offTargetDanger.length > 0) {
    overallStatus = 'danger';
  } else if (
    offTargetCaution.length > 0 ||
    (catheter.freezeTimeSec >= 120 && ablatedTargets.length < targetNerves.length)
  ) {
    overallStatus = 'caution';
  }

  const summaryBullets: string[] = [];

  if (ablatedTargets.length === targetNerves.length && targetNerves.length > 0) {
    summaryBullets.push(
      `Therapeutic vagal coverage achieved: both anterior and posterior vagal trunks reach ≤ -20 °C (${targetNerves
        .map((t) => `${t.distanceMm.toFixed(1)} mm / ${t.estimatedTempC.toFixed(1)} °C`)
        .join(', ')}).`,
    );
  } else if (catheter.freezeTimeSec < 60) {
    summaryBullets.push(
      `Pre-ablation positioning phase (${Math.round(catheter.freezeTimeSec)} s): advance freeze duration toward 180 s to reach therapeutic vagal temperatures (≤ -20 °C).`,
    );
  } else {
    const missed = targetNerves
      .filter((t) => t.zone !== 'target_ablated')
      .map((t) => `${t.label} (${t.distanceMm.toFixed(1)} mm, ${t.estimatedTempC.toFixed(1)} °C)`);
    summaryBullets.push(
      `Incomplete vagal trunk ablation: reposition balloon closer to cardia–fundus line for ${missed.join(' and ')}.`,
    );
  }

  if (offTargetDanger.length > 0) {
    summaryBullets.push(
      `Off-target thermal danger detected: ${offTargetDanger
        .map((o) => `${o.label} at ${o.distanceMm.toFixed(1)} mm (${o.estimatedTempC.toFixed(1)} °C)`)
        .join('; ')}. Adjust balloon trajectory or shorten freeze duration.`,
    );
  } else if (offTargetCaution.length > 0) {
    summaryBullets.push(
      `Close anatomical proximity (caution): ${offTargetCaution
        .map((o) => `${o.label} at ${o.distanceMm.toFixed(1)} mm (${o.estimatedTempC.toFixed(1)} °C)`)
        .join('; ')}. Sharp cryo drop-off maintains safety margin if freeze stays controlled.`,
    );
  } else {
    summaryBullets.push(
      `All tracked off-target organs and nerves (diaphragm, spleen, pancreas tail, left kidney, liver, phrenic nerve, celiac plexus) remain safely outside the 0 °C iceball front.`,
    );
  }

  if (liverEnlargement >= 0.45) {
    const liverReading = readings.find((r) => r.id === 'liver');
    if (liverReading) {
      summaryBullets.push(
        `Anatomical variability active (Enlarged Left Liver Lobe): hepatic clearance reduced to ${liverReading.distanceMm.toFixed(
          1,
        )} mm (${liverReading.within5Cm ? 'within 5 cm neighborhood' : '> 5 cm'}).`,
      );
    }
  }

  const diameterMm = Number((9 + (catheter.inflationPct / 100) * 31).toFixed(1));
  const lengthMm = Number((36 + (catheter.inflationPct / 100) * 4).toFixed(1));

  const snapshot: TelemetrySnapshot = {
    timestampIso: new Date().toISOString(),
    procedure: 'Sedivention Blizzard Gastric Cryo-Ablation',
    anatomySource: hasUmcgGlb ? 'umcg_glb_hybrid' : 'procedural_mm_calibrated',
    liverVariant: liverEnlargement >= 0.45 ? 'enlarged_left_lobe' : 'normal',
    liverEnlargementFactor: Number(liverEnlargement.toFixed(2)),
    catheter: {
      positionMm: catheter.positionMm,
      rotationDeg: catheter.rotationDeg,
      inflationPct: Math.round(catheter.inflationPct),
      balloonDiameterMm: diameterMm,
      balloonLengthMm: lengthMm,
      freezeTimeSec: Math.round(catheter.freezeTimeSec),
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
  }

  return snapshot;
}
