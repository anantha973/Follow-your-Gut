import * as THREE from 'three';
import type { OrganCategory, OrganId, ProximityReading, RiskZone } from '../types/clinical';
import { evaluateCryoTempC } from './cryoPhysics';

export interface SampledStructureGeometry {
  id: OrganId;
  label: string;
  category: OrganCategory;
  clinicalNote: string;
  /** World-space sampled surface vertices [x0,y0,z0, x1,y1,z1, ...] in mm */
  worldPoints: Float32Array;
}

export interface BalloonEllipsoidPose {
  center: THREE.Vector3;
  quaternion: THREE.Quaternion;
  /** Semi-axes in mm: [rx, ry, rz] (at 100% inflation: 20, 20, 20 mm = 4 cm x 4 cm) */
  semiAxes: THREE.Vector3;
}

// Reusable math temporaries to keep GC at zero during real-time dragging
const _invQuat = new THREE.Quaternion();
const _localPt = new THREE.Vector3();
const _closestLocal = new THREE.Vector3();
const _bestOrganWorld = new THREE.Vector3();
const _bestBalloonWorld = new THREE.Vector3();
const _tmpWorld = new THREE.Vector3();

/**
 * Exact shortest distance and closest point from point (px, py, pz) to an axis-aligned
 * ellipsoid (x/a)^2 + (y/b)^2 + (z/c)^2 = 1 centered at origin.
 * Returns signed distance in mm (<= 0 when inside or touching surface).
 */
function closestPointOnEllipsoid(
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

  // Fast check if point is at or inside ellipsoid
  const normEq = (y0 * y0) / (e0 * e0) + (y1 * y1) / (e1 * e1) + (y2 * y2) / (e2 * e2);
  if (normEq <= 1.0) {
    // Project radially onto surface for visual anchor, report 0 mm contact
    const invLen = normEq > 1e-8 ? 1 / Math.sqrt(normEq) : 1;
    outClosest.set(sx * y0 * invLen, sy * y1 * invLen, sz * y2 * invLen);
    return 0;
  }

  // Solve g(t) = (e0*y0 / (t + e0^2))^2 + (e1*y1 / (t + e1^2))^2 + (e2*y2 / (t + e2^2))^2 - 1 = 0
  // for t > 0 via Newton-Raphson (monotone decreasing and convex on t >= 0).
  const e0Sq = e0 * e0;
  const e1Sq = e1 * e1;
  const e2Sq = e2 * e2;
  const n0 = e0 * y0;
  const n1 = e1 * y1;
  const n2 = e2 * y2;

  // Safe initial guess guaranteed >= 0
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
 * Samples world-space surface vertices from a Three.js Object3D hierarchy (meshes),
 * capping point count cleanly so distance evaluation runs in < 2 ms per frame.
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

  // Off-target high-risk organs & nerves
  if ((cryoActive && estimatedTempC <= 0) || distanceMm <= 3.0) {
    return 'danger';
  }
  if ((cryoActive && estimatedTempC <= 22) || distanceMm <= 12.0) {
    return 'caution';
  }
  return 'safe';
}

export function computeAllProximityReadings(
  structures: SampledStructureGeometry[],
  balloon: BalloonEllipsoidPose,
  freezeTimeSec: number,
  inflationPct: number,
): ProximityReading[] {
  _invQuat.copy(balloon.quaternion).invert();
  const a = balloon.semiAxes.x;
  const b = balloon.semiAxes.y;
  const c = balloon.semiAxes.z;

  const readings: ProximityReading[] = [];

  for (const s of structures) {
    const pts = s.worldPoints;
    if (pts.length < 3) continue;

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
        .applyQuaternion(_invQuat);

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

    _bestBalloonWorld
      .set(bestBlx, bestBly, bestBlz)
      .applyQuaternion(balloon.quaternion)
      .add(balloon.center);
    _bestOrganWorld.set(bestOx, bestOy, bestOz);

    const distanceMm = Number.isFinite(minDist) ? Math.max(0, minDist) : 999;
    const estimatedTempC = evaluateCryoTempC(distanceMm, freezeTimeSec, inflationPct);
    const zone = classifyProximityZone(
      s.category,
      distanceMm,
      estimatedTempC,
      freezeTimeSec,
      inflationPct,
    );

    readings.push({
      id: s.id,
      label: s.label,
      category: s.category,
      distanceMm,
      estimatedTempC,
      zone,
      within5Cm: distanceMm <= 50,
      closestBalloonPt: [
        _bestBalloonWorld.x,
        _bestBalloonWorld.y,
        _bestBalloonWorld.z,
      ],
      closestOrganPt: [_bestOrganWorld.x, _bestOrganWorld.y, _bestOrganWorld.z],
      clinicalNote: s.clinicalNote,
    });
  }

  // Sort: target nerves first, then off-target sorted by closest distance
  readings.sort((r1, r2) => {
    const t1 = r1.category === 'target_nerve' ? 0 : 1;
    const t2 = r2.category === 'target_nerve' ? 0 : 1;
    if (t1 !== t2) return t1 - t2;
    return r1.distanceMm - r2.distanceMm;
  });

  return readings;
}
