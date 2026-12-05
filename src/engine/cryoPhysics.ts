import type { IsothermRadiiMm } from '../types/clinical';

/**
 * Empirical Sedivention Blizzard cryo-freezing curve (0 - 360 s)
 * Calibrated directly to Sedivention clinical data (PDF page 4):
 *   Baseline (t = 0 s): ~34.5 °C
 *   At 180 s: 2 mm = -41.4 °C, 4 mm = -33.0 °C, 6 mm = +8.0 °C
 *   At 360 s: 2 mm = -44.9 °C, 4 mm = -39.5 °C, 6 mm = -6.8 °C
 */
export const BASELINE_TEMP_C = 34.5;

export const EMPIRICAL_ANCHORS = {
  d2: { t180: -41.4, t360: -44.9, sd180: 4.2, sd360: 3.2 },
  d4: { t180: -33.0, t360: -39.5, sd180: 4.0, sd360: 3.9 },
  d6: { t180: 8.0, t360: -6.8, sd180: 8.7, sd360: 4.1 },
} as const;

interface WeibullCurveParams {
  amp: number;
  tau: number;
  p: number;
}

function fitWeibullParams(t180: number, t360: number, p: number): WeibullCurveParams {
  const drop180 = BASELINE_TEMP_C - t180;
  const drop360 = BASELINE_TEMP_C - t360;
  const targetRatio = drop180 / drop360;

  let lo = 10;
  let hi = 2000;
  for (let i = 0; i < 48; i++) {
    const mid = 0.5 * (lo + hi);
    const f180 = 1 - Math.exp(-Math.pow(180 / mid, p));
    const f360 = 1 - Math.exp(-Math.pow(360 / mid, p));
    const ratio = f180 / Math.max(f360, 1e-9);
    if (ratio > targetRatio) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const tau = 0.5 * (lo + hi);
  const f360 = 1 - Math.exp(-Math.pow(360 / tau, p));
  const amp = drop360 / Math.max(f360, 1e-9);
  return { amp, tau, p };
}

// Pre-solved exact curve parameters matching PDF anchors to < 0.01 °C
const CURVE_0MM: WeibullCurveParams = { amp: 86.5, tau: 34, p: 1.25 }; // Balloon surface (~ -52 °C)
const CURVE_2MM = fitWeibullParams(EMPIRICAL_ANCHORS.d2.t180, EMPIRICAL_ANCHORS.d2.t360, 1.48);
const CURVE_4MM = fitWeibullParams(EMPIRICAL_ANCHORS.d4.t180, EMPIRICAL_ANCHORS.d4.t360, 1.54);
const CURVE_6MM = fitWeibullParams(EMPIRICAL_ANCHORS.d6.t180, EMPIRICAL_ANCHORS.d6.t360, 1.78);

function evalCurve(params: WeibullCurveParams, timeSec: number): number {
  if (timeSec <= 0) return BASELINE_TEMP_C;
  const clamped = Math.min(Math.max(timeSec, 0), 360);
  const f = 1 - Math.exp(-Math.pow(clamped / params.tau, params.p));
  return BASELINE_TEMP_C - params.amp * f;
}

export function getReferenceDepthTempC(depthMm: 0 | 2 | 4 | 6, timeSec: number): number {
  switch (depthMm) {
    case 0:
      return evalCurve(CURVE_0MM, timeSec);
    case 2:
      return evalCurve(CURVE_2MM, timeSec);
    case 4:
      return evalCurve(CURVE_4MM, timeSec);
    case 6:
      return evalCurve(CURVE_6MM, timeSec);
  }
}

/**
 * Returns the inflation-efficiency-scaled tissue temperatures (°C) at
 * 0 mm, 2 mm, 4 mm, and 6 mm outside the cryo-balloon surface.
 * Used as the 4D GPU uniform (`uDepthTempsC`) so the 3D thermal shader
 * matches the 2/4/6 mm empirical chart and CPU telemetry to < 0.01 °C.
 */
export function getEffectiveDepthCurveTempsC(
  timeSec: number,
  inflationPct = 100,
): [number, number, number, number] {
  if (timeSec <= 0.1 || inflationPct < 15) {
    return [BASELINE_TEMP_C, BASELINE_TEMP_C, BASELINE_TEMP_C, BASELINE_TEMP_C];
  }

  const contactEfficiency =
    inflationPct >= 75 ? 1 : Math.max(0, (inflationPct - 15) / 60);

  const scale = (raw: number) =>
    BASELINE_TEMP_C - (BASELINE_TEMP_C - raw) * contactEfficiency;

  return [
    scale(evalCurve(CURVE_0MM, timeSec)),
    scale(evalCurve(CURVE_2MM, timeSec)),
    scale(evalCurve(CURVE_4MM, timeSec)),
    scale(evalCurve(CURVE_6MM, timeSec)),
  ];
}

/**
 * Evaluates tissue temperature (°C) from pre-scaled 0/2/4/6 mm anchor values.
 * Mirrors the exact piecewise + Hermite + exponential decay formula run in GLSL.
 */
export function evaluateCryoFromDepthAnchors(
  depthMm: number,
  t0: number,
  t2: number,
  t4: number,
  t6: number,
): number {
  const d = Math.max(0, depthMm);
  if (d <= 2) {
    return t0 + (t2 - t0) * (d / 2);
  }
  if (d <= 4) {
    return t2 + (t4 - t2) * ((d - 2) / 2);
  }
  if (d <= 6) {
    const u = (d - 4) / 2;
    const s = u * u * (3 - 2 * u);
    return t4 + (t6 - t4) * s;
  }
  const drop6 = BASELINE_TEMP_C - t6;
  const decay = Math.exp(-Math.pow((d - 6) / 3.2, 1.28));
  return BASELINE_TEMP_C - drop6 * decay;
}

/**
 * Evaluates tissue temperature (°C) at radial distance `depthMm` from the outer
 * balloon surface at `timeSec` (0..360 s) and `inflationPct` (0..100%).
 * Preserves exact empirical values at 2 mm, 4 mm, and 6 mm when fully inflated,
 * and reproduces the steep thermal drop-off beyond 6 mm.
 */
export function evaluateCryoTempC(
  depthMm: number,
  timeSec: number,
  inflationPct = 100,
): number {
  const [t0, t2, t4, t6] = getEffectiveDepthCurveTempsC(timeSec, inflationPct);
  return evaluateCryoFromDepthAnchors(depthMm, t0, t2, t4, t6);
}

/**
 * Solves exact radial thickness (mm outside balloon outer wall) for a target isotherm temperature.
 */
export function solveIsothermDepthMm(
  targetTempC: number,
  timeSec: number,
  inflationPct = 100,
): number {
  if (timeSec <= 0.5 || inflationPct < 15) return 0;
  const surfaceTemp = evaluateCryoTempC(0, timeSec, inflationPct);
  if (surfaceTemp > targetTempC) return 0;

  let lo = 0;
  let hi = 24;
  for (let i = 0; i < 28; i++) {
    const mid = 0.5 * (lo + hi);
    const temp = evaluateCryoTempC(mid, timeSec, inflationPct);
    if (temp <= targetTempC) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function computeIsothermRadiiMm(
  timeSec: number,
  inflationPct = 100,
): IsothermRadiiMm {
  return {
    rNeg40C: solveIsothermDepthMm(-40, timeSec, inflationPct),
    rNeg20C: solveIsothermDepthMm(-20, timeSec, inflationPct),
    r0C: solveIsothermDepthMm(0, timeSec, inflationPct),
  };
}
