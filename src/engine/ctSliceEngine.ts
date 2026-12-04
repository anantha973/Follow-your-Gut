import * as THREE from 'three';
import type {
  CtSliceFrame,
  CtSliceSegment2D,
  IsothermRadiiMm,
  OrganId,
  SliceAxis,
} from '../types/clinical';

export interface SliceableOrganEntry {
  id: OrganId;
  label: string;
  colorHex: string;
  ctIntensity: number;
  objects: THREE.Object3D[];
}

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _box = new THREE.Box3();

function getCoordOnAxis(v: THREE.Vector3, axis: SliceAxis): number {
  if (axis === 'axial') return v.y;
  if (axis === 'coronal') return v.z;
  return v.x;
}

function projectTo2D(v: THREE.Vector3, axis: SliceAxis): [number, number] {
  if (axis === 'axial') return [v.x, v.z]; // U = Left-Right (X), V = Ant-Post (Z)
  if (axis === 'coronal') return [v.x, v.y]; // U = Left-Right (X), V = Sup-Inf (Y)
  return [v.z, v.y]; // Sagittal: U = Ant-Post (Z), V = Sup-Inf (Y)
}

function intersectEdge(
  a: THREE.Vector3,
  b: THREE.Vector3,
  da: number,
  db: number,
  out: THREE.Vector3,
): void {
  const denom = da - db;
  const t = Math.abs(denom) > 1e-6 ? da / denom : 0.5;
  out.lerpVectors(a, b, THREE.MathUtils.clamp(t, 0, 1));
}

const _rotMat = new THREE.Matrix3();

interface RotatedEllipseSlice2D {
  valid: boolean;
  centerUV: [number, number];
  radiusUV: [number, number];
  angleRad: number;
}

/**
 * Exact closed-form 2D rotated ellipse intersection of a 3D oriented ellipsoid
 * (center, quaternion, semiAxes) with an axial (Y=pos), coronal (Z=pos), or
 * sagittal (X=pos) millimeter slice plane.
 */
function sliceOrientedEllipsoid2D(
  axis: SliceAxis,
  positionMm: number,
  center: THREE.Vector3,
  quaternion: THREE.Quaternion,
  semiAxes: THREE.Vector3,
): RotatedEllipseSlice2D {
  const effAxis = axis === 'none' ? 'axial' : axis;
  const baseCenterUV = projectTo2D(center, effAxis);
  const invA2 = 1 / Math.max(semiAxes.x * semiAxes.x, 0.25);
  const invB2 = 1 / Math.max(semiAxes.y * semiAxes.y, 0.25);
  const invC2 = 1 / Math.max(semiAxes.z * semiAxes.z, 0.25);

  _rotMat.setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(quaternion));
  const e = _rotMat.elements; // column-major: col0=(e0,e1,e2), col1=(e3,e4,e5), col2=(e6,e7,e8)

  // Symmetric quadratic form Q = R * diag(invA2, invB2, invC2) * R^T
  const Q = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const cols = [
    [e[0], e[1], e[2]],
    [e[3], e[4], e[5]],
    [e[6], e[7], e[8]],
  ];
  const invSq = [invA2, invB2, invC2];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      Q[r][c] =
        cols[0][r] * cols[0][c] * invSq[0] +
        cols[1][r] * cols[1][c] * invSq[1] +
        cols[2][r] * cols[2][c] * invSq[2];
    }
  }

  // Axis indices: axial -> (U=X:0, V=Z:2, W=Y:1), coronal -> (U=X:0, V=Y:1, W=Z:2), sagittal -> (U=Z:2, V=Y:1, W=X:0)
  const [uIdx, vIdx, wIdx] =
    effAxis === 'axial' ? [0, 2, 1] : effAxis === 'coronal' ? [0, 1, 2] : [2, 1, 0];

  const cW = wIdx === 0 ? center.x : wIdx === 1 ? center.y : center.z;
  const dw = positionMm - cW;

  const a00 = Q[uIdx][uIdx];
  const a01 = Q[uIdx][vIdx];
  const a11 = Q[vIdx][vIdx];
  const b0 = Q[uIdx][wIdx];
  const b1 = Q[vIdx][wIdx];
  const qww = Q[wIdx][wIdx];

  const det = a00 * a11 - a01 * a01;
  if (det <= 1e-12) {
    return { valid: false, centerUV: baseCenterUV, radiusUV: [0, 0], angleRad: 0 };
  }

  // Solve A * d0 = -dw * b
  const inv00 = a11 / det;
  const inv01 = -a01 / det;
  const inv11 = a00 / det;

  const du = -(inv00 * b0 + inv01 * b1) * dw;
  const dv = -(inv01 * b0 + inv11 * b1) * dw;

  const bInvAb = b0 * (inv00 * b0 + inv01 * b1) + b1 * (inv01 * b0 + inv11 * b1);
  const rhs = 1 - dw * dw * (qww - bInvAb);
  if (rhs <= 1e-4) {
    return { valid: false, centerUV: baseCenterUV, radiusUV: [0, 0], angleRad: 0 };
  }

  // 2D ellipse matrix M = A / rhs; eigenvalues give exact semi-axes & rotation angle
  const m00 = a00 / rhs;
  const m01 = a01 / rhs;
  const m11 = a11 / rhs;

  const trace = m00 + m11;
  const diff = m00 - m11;
  const disc = Math.sqrt(diff * diff + 4 * m01 * m01);
  const lam1 = Math.max((trace - disc) * 0.5, 1e-8); // smaller eigenvalue -> major radius
  const lam2 = Math.max((trace + disc) * 0.5, 1e-8); // larger eigenvalue -> minor radius

  const rMajor = 1 / Math.sqrt(lam1);
  const rMinor = 1 / Math.sqrt(lam2);
  // Principal eigenvector angle for lam1 in (U, V) space
  const angleRad = 0.5 * Math.atan2(2 * m01, m00 - m11) + Math.PI * 0.5;

  return {
    valid: true,
    centerUV: [baseCenterUV[0] + du, baseCenterUV[1] + dv],
    radiusUV: [rMajor, rMinor],
    angleRad,
  };
}

/**
 * Intersects visible organ triangle meshes with the active axial/coronal/sagittal
 * millimeter plane to produce crisp real-time 2D CT cross-section contours.
 */
export function computeCtSliceFrame(params: {
  axis: SliceAxis;
  positionMm: number;
  organs: SliceableOrganEntry[];
  balloonCenter: THREE.Vector3;
  balloonQuaternion: THREE.Quaternion;
  balloonSemiAxes: THREE.Vector3;
  anchorCenter: THREE.Vector3;
  anchorSemiAxes: THREE.Vector3;
  isotherms: IsothermRadiiMm;
  freezeTimeSec: number;
}): CtSliceFrame {
  const {
    axis,
    positionMm,
    organs,
    balloonCenter,
    balloonQuaternion,
    balloonSemiAxes,
    anchorCenter,
    anchorSemiAxes,
    isotherms,
    freezeTimeSec,
  } = params;

  const organContours: CtSliceSegment2D[] = [];

  if (axis !== 'none') {
    for (const organ of organs) {
      const segments: number[] = [];

      for (const root of organ.objects) {
        if (!root.visible) continue;
        root.updateWorldMatrix(true, true);

        root.traverse((obj) => {
          if (!obj.visible || !(obj as THREE.Mesh).isMesh) return;
          const mesh = obj as THREE.Mesh;
          const geo = mesh.geometry;
          const pos = geo?.getAttribute('position');
          if (!pos || pos.count < 3) return;

          // Fast world AABB reject before scanning triangles
          if (!geo.boundingBox) geo.computeBoundingBox();
          if (geo.boundingBox) {
            _box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld);
            const minVal =
              axis === 'axial' ? _box.min.y : axis === 'coronal' ? _box.min.z : _box.min.x;
            const maxVal =
              axis === 'axial' ? _box.max.y : axis === 'coronal' ? _box.max.z : _box.max.x;
            if (positionMm < minVal - 0.5 || positionMm > maxVal + 0.5) {
              return;
            }
          }

          const index = geo.index;
          const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
          // Cap triangle stride only on ultra-dense meshes (> 30k tris) to keep CT contours gap-free
          const stride = triCount > 30000 ? Math.ceil(triCount / 16000) : 1;
          const matWorld = mesh.matrixWorld;

          for (let t = 0; t < triCount; t += stride) {
            const i0 = index ? index.getX(t * 3) : t * 3;
            const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
            const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

            _vA.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
            _vB.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
            _vC.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);

            const dA = getCoordOnAxis(_vA, axis) - positionMm;
            const dB = getCoordOnAxis(_vB, axis) - positionMm;
            const dC = getCoordOnAxis(_vC, axis) - positionMm;

            // Check if all three vertices are strictly on the same side of the slice plane
            if ((dA > 0 && dB > 0 && dC > 0) || (dA < 0 && dB < 0 && dC < 0)) {
              continue;
            }

            let hitCount = 0;
            if ((dA <= 0 && dB > 0) || (dA > 0 && dB <= 0)) {
              intersectEdge(_vA, _vB, dA, dB, hitCount === 0 ? _p0 : _p1);
              hitCount++;
            }
            if ((dB <= 0 && dC > 0) || (dB > 0 && dC <= 0)) {
              intersectEdge(_vB, _vC, dB, dC, hitCount === 0 ? _p0 : _p1);
              hitCount++;
            }
            if (hitCount < 2 && ((dC <= 0 && dA > 0) || (dC > 0 && dA <= 0))) {
              intersectEdge(_vC, _vA, dC, dA, hitCount === 0 ? _p0 : _p1);
              hitCount++;
            }

            if (hitCount === 2) {
              const [u0, v0] = projectTo2D(_p0, axis);
              const [u1, v1] = projectTo2D(_p1, axis);
              segments.push(u0, v0, u1, v1);
            }
          }
        });
      }

      if (segments.length >= 4) {
        organContours.push({
          organId: organ.id,
          label: organ.label,
          colorHex: organ.colorHex,
          ctIntensity: organ.ctIntensity,
          segments,
        });
      }
    }
  }

  const mainSlice = sliceOrientedEllipsoid2D(
    axis,
    positionMm,
    balloonCenter,
    balloonQuaternion,
    balloonSemiAxes,
  );
  const anchorSlice = sliceOrientedEllipsoid2D(
    axis,
    positionMm,
    anchorCenter,
    balloonQuaternion,
    anchorSemiAxes,
  );

  return {
    axis,
    positionMm,
    organContours,
    balloonCenterUV: mainSlice.centerUV,
    balloonRadiusUV: mainSlice.radiusUV,
    balloonAngleRad: mainSlice.angleRad,
    balloonCrossSectionValid: mainSlice.valid,
    anchorCenterUV: anchorSlice.centerUV,
    anchorRadiusUV: anchorSlice.radiusUV,
    anchorAngleRad: anchorSlice.angleRad,
    anchorCrossSectionValid: anchorSlice.valid,
    isothermsMm: isotherms,
    freezeTimeSec,
  };
}
