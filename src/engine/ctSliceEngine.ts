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

/**
 * Intersects visible organ triangle meshes with the active axial/coronal/sagittal
 * millimeter plane to produce crisp real-time 2D CT cross-section contours.
 */
export function computeCtSliceFrame(params: {
  axis: SliceAxis;
  positionMm: number;
  organs: SliceableOrganEntry[];
  balloonCenter: THREE.Vector3;
  balloonSemiAxes: THREE.Vector3;
  isotherms: IsothermRadiiMm;
  freezeTimeSec: number;
}): CtSliceFrame {
  const {
    axis,
    positionMm,
    organs,
    balloonCenter,
    balloonSemiAxes,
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

  // Analytical cross-section of the 40x40 mm balloon ellipsoid at `positionMm`
  const axisCoord = getCoordOnAxis(balloonCenter, axis === 'none' ? 'axial' : axis);
  const perpRadius =
    axis === 'axial'
      ? balloonSemiAxes.y
      : axis === 'coronal'
        ? balloonSemiAxes.z
        : balloonSemiAxes.x;
  const delta = Math.abs(positionMm - axisCoord);
  const ratioSq = (delta * delta) / Math.max(perpRadius * perpRadius, 1);

  const balloonCenterUV = projectTo2D(balloonCenter, axis === 'none' ? 'axial' : axis);
  const baseRU =
    axis === 'sagittal' ? balloonSemiAxes.z : balloonSemiAxes.x;
  const baseRV =
    axis === 'axial' ? balloonSemiAxes.z : balloonSemiAxes.y;

  let balloonCrossSectionValid = false;
  let balloonRadiusUV: [number, number] = [0, 0];
  if (ratioSq < 1) {
    const scale = Math.sqrt(1 - ratioSq);
    balloonCrossSectionValid = true;
    balloonRadiusUV = [baseRU * scale, baseRV * scale];
  }

  return {
    axis,
    positionMm,
    organContours,
    balloonCenterUV,
    balloonRadiusUV,
    balloonCrossSectionValid,
    isothermsMm: isotherms,
    freezeTimeSec,
  };
}
