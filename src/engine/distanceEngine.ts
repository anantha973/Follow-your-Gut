import * as THREE from 'three';
import type {
  LumenContainmentInfo,
  OrganCategory,
  OrganId,
  ProximityReading,
  RiskZone,
  VagalCoverageInfo,
  VesselSubReading,
} from '../types/clinical';
import { evaluateCryoTempC } from './cryoPhysics';
import { ABLATION_BAND_CURVE } from './clinicalPresets';
import {
  evalLumenSDF,
  getEsophagealLumenModel,
} from './endoscopicPhysics';

export interface SubStructureGeometry {
  id: string;
  label: string;
  worldPoints: Float32Array;
}

export interface SampledStructureGeometry {
  id: OrganId;
  label: string;
  category: OrganCategory;
  clinicalNote: string;
  /** World-space sampled surface vertices [x0,y0,z0, x1,y1,z1, ...] in mm */
  worldPoints: Float32Array;
  /** Optional individual sub-structures (e.g. individual major vessels) */
  subEntries?: SubStructureGeometry[];
}

export interface BalloonEllipsoidPose {
  center: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Semi-axes in mm: [rx, ry, rz] (at 100% inflation: 20, 20, 20 mm = 4 cm x 4 cm) */
  semiAxes: THREE.Vector3;
}

const _invQuat = new THREE.Quaternion();
const _localPt = new THREE.Vector3();
const _closestLocal = new THREE.Vector3();
const _bestOrganWorld = new THREE.Vector3();
const _bestBalloonWorld = new THREE.Vector3();
const _tmpWorld = new THREE.Vector3();
const _bandPt = new THREE.Vector3();

/**
 * Exact shortest distance and closest point from point (px, py, pz) to an axis-aligned
 * ellipsoid (x/a)^2 + (y/b)^2 + (z/c)^2 = 1 centered at origin.
 */
export function closestPointOnEllipsoid(
  px: number,
  py: number,
  pz: number,
  a: number,
  b: number,
  c: number,
  outClosest: THREE.Vector3,
): number {
  const sx = px < 0 ? -1 : 1;
  const sy = py < 0 ? -1 : 1;
  const sz = pz < 0 ? -1 : 1;

  const y0 = Math.abs(px);
  const y1 = Math.abs(py);
  const y2 = Math.abs(pz);

  const e0 = Math.max(a, 0.5);
  const e1 = Math.max(b, 0.5);
  const e2 = Math.max(c, 0.5);

  const normEq = (y0 * y0) / (e0 * e0) + (y1 * y1) / (e1 * e1) + (y2 * y2) / (e2 * e2);
  if (normEq <= 1.0) {
    const invLen = normEq > 1e-8 ? 1 / Math.sqrt(normEq) : 1;
    outClosest.set(sx * y0 * invLen, sy * y1 * invLen, sz * y2 * invLen);
    return 0;
  }

  const e0Sq = e0 * e0;
  const e1Sq = e1 * e1;
  const e2Sq = e2 * e2;
  const n0 = e0 * y0;
  const n1 = e1 * y1;
  const n2 = e2 * y2;

  const maxTerm = Math.max(n0 - e0Sq, n1 - e1Sq, n2 - e2Sq, 0);
  let t = maxTerm;

  for (let iter = 0; iter < 12; iter++) {
    const d0 = t + e0Sq;
    const d1 = t + e1Sq;
    const d2 = t + e2Sq;
    const r0 = n0 / d0;
    const r1 = n1 / d1;
    const r2 = n2 / d2;
    const g = r0 * r0 + r1 * r1 + r2 * r2 - 1;
    if (Math.abs(g) < 1e-7) break;
    const dg = -2 * ((r0 * r0) / d0 + (r1 * r1) / d1 + (r2 * r2) / d2);
    const nextT = t - g / dg;
    t = nextT > 0 ? nextT : t * 0.5;
  }

  const x0 = (e0Sq * y0) / (t + e0Sq);
  const x1 = (e1Sq * y1) / (t + e1Sq);
  const x2 = (e2Sq * y2) / (t + e2Sq);

  outClosest.set(sx * x0, sy * x1, sz * x2);
  const dx = x0 - y0;
  const dy = x1 - y1;
  const dz = x2 - y2;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Samples world-space surface vertices from a Three.js Object3D hierarchy.
 */
export function extractWorldSurfacePoints(
  root: THREE.Object3D,
  maxPoints = 900,
): Float32Array {
  root.updateWorldMatrix(true, true);
  const meshes: THREE.Mesh[] = [];
  let totalVertices = 0;

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry?.getAttribute('position');
      if (pos && pos.count > 0) {
        meshes.push(mesh);
        totalVertices += pos.count;
      }
    }
  });

  if (totalVertices === 0) return new Float32Array(0);

  const stride = Math.max(1, Math.floor(totalVertices / maxPoints));
  const estimatedCount = Math.ceil(totalVertices / stride) + meshes.length;
  const out = new Float32Array(estimatedCount * 3);
  let writeIdx = 0;

  for (const mesh of meshes) {
    const pos = mesh.geometry.getAttribute('position');
    const matrixWorld = mesh.matrixWorld;
    for (let i = 0; i < pos.count; i += stride) {
      if (writeIdx + 3 > out.length) break;
      _tmpWorld.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
      out[writeIdx++] = _tmpWorld.x;
      out[writeIdx++] = _tmpWorld.y;
      out[writeIdx++] = _tmpWorld.z;
    }
  }

  return out.subarray(0, writeIdx);
}

export function classifyProximityZone(
  category: OrganCategory,
  distanceMm: number,
  estimatedTempC: number,
  freezeTimeSec: number,
  inflationPct: number,
): RiskZone {
  const cryoActive = freezeTimeSec >= 5 && inflationPct >= 15;

  if (category === 'target_nerve') {
    if (cryoActive && estimatedTempC <= -20) return 'target_ablated';
    if ((cryoActive && estimatedTempC <= 0) || distanceMm <= 6.5) return 'target_cooling';
    return 'target_missed';
  }

  if ((cryoActive && estimatedTempC <= 0) || distanceMm <= 3.0) {
    return 'danger';
  }
  if ((cryoActive && estimatedTempC <= 22) || distanceMm <= 12.0) {
    return 'caution';
  }
  return 'safe';
}

function findClosestPointToEllipsoid(
  pts: Float32Array,
  balloon: BalloonEllipsoidPose,
  invQuat: THREE.Quaternion,
  a: number,
  b: number,
  c: number,
): {
  minDist: number;
  bestOx: number;
  bestOy: number;
  bestOz: number;
  bestBlx: number;
  bestBly: number;
  bestBlz: number;
} {
  let minDist = Infinity;
  let bestOx = 0;
  let bestOy = 0;
  let bestOz = 0;
  let bestBlx = 0;
  let bestBly = 0;
  let bestBlz = 0;

  for (let i = 0; i < pts.length; i += 3) {
    const wx = pts[i];
    const wy = pts[i + 1];
    const wz = pts[i + 2];

    _localPt
      .set(wx - balloon.center.x, wy - balloon.center.y, wz - balloon.center.z)
      .applyQuaternion(invQuat);

    const d = closestPointOnEllipsoid(
      _localPt.x,
      _localPt.y,
      _localPt.z,
      a,
      b,
      c,
      _closestLocal,
    );

    if (d < minDist) {
      minDist = d;
      bestOx = wx;
      bestOy = wy;
      bestOz = wz;
      bestBlx = _closestLocal.x;
      bestBly = _closestLocal.y;
      bestBlz = _closestLocal.z;
      if (minDist === 0) break;
    }
  }

  return { minDist, bestOx, bestOy, bestOz, bestBlx, bestBly, bestBlz };
}

export interface ProximityGeometryCacheEntry {
  id: OrganId;
  label: string;
  category: OrganCategory;
  distanceMm: number;
  within5Cm: boolean;
  closestBalloonPt: [number, number, number];
  closestOrganPt: [number, number, number];
  clinicalNote: string;
  subEntries?: Array<{ id: string; label: string; distanceMm: number }>;
}

/**
 * Pre-computes pose-dependent balloon-to-structure surface distances.
 * Can be reused across freeze-timer ticks when balloon pose & anatomy are unchanged.
 */
export function computeProximityGeometryCache(
  structures: SampledStructureGeometry[],
  balloon: BalloonEllipsoidPose,
  wallThicknessOffsetMm = 0,
): ProximityGeometryCacheEntry[] {
  _invQuat.copy(balloon.quaternion).invert();
  const a = balloon.semiAxes.x;
  const b = balloon.semiAxes.y;
  const c = balloon.semiAxes.z;

  const entries: ProximityGeometryCacheEntry[] = [];

  for (const s of structures) {
    const pts = s.worldPoints;
    if (pts.length < 3) continue;

    const hit = findClosestPointToEllipsoid(pts, balloon, _invQuat, a, b, c);

    _bestBalloonWorld
      .set(hit.bestBlx, hit.bestBly, hit.bestBlz)
      .applyQuaternion(balloon.quaternion)
      .add(balloon.center);
    _bestOrganWorld.set(hit.bestOx, hit.bestOy, hit.bestOz);

    const rawDist = Number.isFinite(hit.minDist) ? Math.max(0, hit.minDist) : 999;
    const distanceMm =
      s.category === 'target_nerve'
        ? rawDist
        : Math.max(0, rawDist + wallThicknessOffsetMm);

    let subEntries: Array<{ id: string; label: string; distanceMm: number }> | undefined;
    if (s.subEntries && s.subEntries.length > 0) {
      subEntries = [];
      for (const sub of s.subEntries) {
        if (sub.worldPoints.length < 3) continue;
        const subHit = findClosestPointToEllipsoid(
          sub.worldPoints,
          balloon,
          _invQuat,
          a,
          b,
          c,
        );
        const subRaw = Number.isFinite(subHit.minDist)
          ? Math.max(0, subHit.minDist)
          : 999;
        const subDistMm =
          s.category === 'target_nerve'
            ? subRaw
            : Math.max(0, subRaw + wallThicknessOffsetMm);
        subEntries.push({
          id: sub.id,
          label: sub.label,
          distanceMm: subDistMm,
        });
      }
      subEntries.sort((r1, r2) => r1.distanceMm - r2.distanceMm);
    }

    entries.push({
      id: s.id,
      label: s.label,
      category: s.category,
      distanceMm,
      within5Cm: distanceMm <= 50,
      closestBalloonPt: [
        _bestBalloonWorld.x,
        _bestBalloonWorld.y,
        _bestBalloonWorld.z,
      ],
      closestOrganPt: [_bestOrganWorld.x, _bestOrganWorld.y, _bestOrganWorld.z],
      clinicalNote: s.clinicalNote,
      ...(subEntries ? { subEntries } : {}),
    });
  }

  entries.sort((r1, r2) => {
    const t1 = r1.category === 'target_nerve' ? 0 : 1;
    const t2 = r2.category === 'target_nerve' ? 0 : 1;
    if (t1 !== t2) return t1 - t2;
    return r1.distanceMm - r2.distanceMm;
  });

  return entries;
}

/**
 * Evaluates O(K) cryo temperatures and risk classifications from cached geometric distances.
 */
export function evaluateReadingsFromCache(
  cache: ProximityGeometryCacheEntry[],
  freezeTimeSec: number,
  inflationPct: number,
): ProximityReading[] {
  return cache.map((entry) => {
    const estimatedTempC = evaluateCryoTempC(
      entry.distanceMm,
      freezeTimeSec,
      inflationPct,
    );
    const zone = classifyProximityZone(
      entry.category,
      entry.distanceMm,
      estimatedTempC,
      freezeTimeSec,
      inflationPct,
    );

    let subReadings: VesselSubReading[] | undefined;
    if (entry.subEntries) {
      subReadings = entry.subEntries.map((sub) => {
        const subTempC = evaluateCryoTempC(
          sub.distanceMm,
          freezeTimeSec,
          inflationPct,
        );
        const subZone = classifyProximityZone(
          entry.category,
          sub.distanceMm,
          subTempC,
          freezeTimeSec,
          inflationPct,
        );
        return {
          id: sub.id,
          label: sub.label,
          distanceMm: sub.distanceMm,
          estimatedTempC: subTempC,
          zone: subZone,
        };
      });
    }

    return {
      id: entry.id,
      label: entry.label,
      category: entry.category,
      distanceMm: entry.distanceMm,
      estimatedTempC,
      zone,
      within5Cm: entry.within5Cm,
      closestBalloonPt: entry.closestBalloonPt,
      closestOrganPt: entry.closestOrganPt,
      clinicalNote: entry.clinicalNote,
      ...(subReadings ? { subReadings } : {}),
    };
  });
}

export function computeAllProximityReadings(
  structures: SampledStructureGeometry[],
  balloon: BalloonEllipsoidPose,
  freezeTimeSec: number,
  inflationPct: number,
  wallThicknessOffsetMm = 0,
): ProximityReading[] {
  const cache = computeProximityGeometryCache(
    structures,
    balloon,
    wallThicknessOffsetMm,
  );
  return evaluateReadingsFromCache(cache, freezeTimeSec, inflationPct);
}

export function computeVagalBandDistances(
  balloon: BalloonEllipsoidPose,
  hiatalShiftMm = 0,
  sampleCount = 64,
): Float32Array {
  _invQuat.copy(balloon.quaternion).invert();
  const a = balloon.semiAxes.x;
  const b = balloon.semiAxes.y;
  const c = balloon.semiAxes.z;

  const distancesMm = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const u = i / sampleCount;
    ABLATION_BAND_CURVE.getPointAt(u, _bandPt);
    _bandPt.y += hiatalShiftMm;

    _localPt
      .set(
        _bandPt.x - balloon.center.x,
        _bandPt.y - balloon.center.y,
        _bandPt.z - balloon.center.z,
      )
      .applyQuaternion(_invQuat);

    distancesMm[i] = closestPointOnEllipsoid(
      _localPt.x,
      _localPt.y,
      _localPt.z,
      a,
      b,
      c,
      _closestLocal,
    );
  }
  return distancesMm;
}

export function evaluateVagalBandFromDistances(
  distancesMm: Float32Array,
  freezeTimeSec: number,
  inflationPct: number,
): { info: VagalCoverageInfo; sampleTempsC: Float32Array } {
  const sampleCount = distancesMm.length;
  const sampleTempsC = new Float32Array(sampleCount);
  let ablated = 0;
  let sumTemp = 0;

  for (let i = 0; i < sampleCount; i++) {
    const tempC = evaluateCryoTempC(distancesMm[i], freezeTimeSec, inflationPct);
    sampleTempsC[i] = tempC;
    sumTemp += tempC;
    if (tempC <= -20) {
      ablated++;
    }
  }

  return {
    info: {
      coveragePct: Math.round((ablated / sampleCount) * 100),
      ablatedSamples: ablated,
      totalSamples: sampleCount,
      meanBandTempC: sumTemp / sampleCount,
    },
    sampleTempsC,
  };
}

/**
 * Evaluates what percentage of the proximal cardia-fundus ablation band reaches
 * therapeutic cryo-ablation temperature (<= -20 °C), plus returns per-sample
 * temperatures so the 3D ablation ring can colorize ablated vs. unablated segments.
 */
export function computeVagalBandCoverage(
  balloon: BalloonEllipsoidPose,
  freezeTimeSec: number,
  inflationPct: number,
  hiatalShiftMm = 0,
  sampleCount = 64,
): { info: VagalCoverageInfo; sampleTempsC: Float32Array } {
  const distancesMm = computeVagalBandDistances(
    balloon,
    hiatalShiftMm,
    sampleCount,
  );
  return evaluateVagalBandFromDistances(
    distancesMm,
    freezeTimeSec,
    inflationPct,
  );
}

/**
 * Evaluates whether the balloon cryocatheter is safely contained inside the
 * esophagus/stomach lumen envelope (supports both unified procedural lumen SDF
 * and custom imported stomach CAD meshes).
 */
export function evaluateStomachContainment(
  balloonCenter: THREE.Vector3,
  stomachRoot: THREE.Object3D | null,
  hiatalShiftMm = 0,
  hasCustomStomach = false,
): LumenContainmentInfo {
  if (hasCustomStomach && stomachRoot) {
    stomachRoot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(stomachRoot);
    if (!box.isEmpty()) {
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      const rx = Math.max(size.x * 0.5, 16);
      const ry = Math.max(size.y * 0.5, 16);
      const rz = Math.max(size.z * 0.5, 16);
      const dx = (balloonCenter.x - center.x) / rx;
      const dy = (balloonCenter.y - center.y) / ry;
      const dz = (balloonCenter.z - center.z) / rz;
      const rNorm = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const avgR = (rx + ry + rz) / 3;
      const marginMm = (1.0 - rNorm) * avgR;

      if (marginMm < -4) {
        return {
          status: 'outside_lumen',
          marginMm,
          message: `Balloon displaced ${Math.abs(marginMm).toFixed(1)} mm outside custom stomach lumen.`,
        };
      }
      if (marginMm < 6) {
        return {
          status: 'wall_margin',
          marginMm,
          message: `Balloon at gastric wall margin (${marginMm.toFixed(1)} mm clearance).`,
        };
      }
      return {
        status: 'contained',
        marginMm,
        message: 'Balloon properly seated inside custom stomach lumen.',
      };
    }
  }

  const lumenModel = getEsophagealLumenModel(hiatalShiftMm);
  const sdf = evalLumenSDF(balloonCenter, lumenModel);
  const marginMm = sdf.signedDistMm;

  if (sdf.region === 'esophagus') {
    if (marginMm < -1.0) {
      return {
        status: 'outside_lumen',
        marginMm,
        message: 'Catheter tip constrained against esophageal wall.',
      };
    }
    return {
      status: 'contained',
      marginMm,
      message: `Advancing inside esophageal lumen (${marginMm.toFixed(1)} mm inner clearance).`,
    };
  }

  if (marginMm < -2.5) {
    return {
      status: 'outside_lumen',
      marginMm,
      message: `Balloon constrained at gastric lumen boundary (${Math.abs(marginMm).toFixed(1)} mm).`,
    };
  }
  if (marginMm < 6.0) {
    return {
      status: 'wall_margin',
      marginMm,
      message: `Compliant gastric wall apposition (${marginMm.toFixed(1)} mm inner margin).`,
    };
  }
  return {
    status: 'contained',
    marginMm,
    message: 'Dual-balloon catheter safely contained inside proximal stomach lumen.',
  };
}
