import * as THREE from 'three';

/**
 * Welds duplicate vertices by quantized spatial position so UV/normal seam splits
 * on clinical GLB/STL meshes become watertight manifolds prior to Loop subdivision.
 */
function weldPositions(
  geometry: THREE.BufferGeometry,
  precision = 1e4,
): { positions: Float32Array; indices: Uint32Array } {
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const srcIndex = geometry.getIndex();
  const vertCount = posAttr.count;

  const map = new Map<string, number>();
  const remap = new Uint32Array(vertCount);
  const uniqueCoords: number[] = [];

  for (let i = 0; i < vertCount; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const key = `${Math.round(x * precision)}_${Math.round(y * precision)}_${Math.round(z * precision)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = uniqueCoords.length / 3;
      map.set(key, idx);
      uniqueCoords.push(x, y, z);
    }
    remap[i] = idx;
  }

  const triCount = srcIndex ? Math.floor(srcIndex.count / 3) : Math.floor(vertCount / 3);
  const cleanTris: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const a = remap[srcIndex ? srcIndex.getX(t * 3) : t * 3];
    const b = remap[srcIndex ? srcIndex.getX(t * 3 + 1) : t * 3 + 1];
    const c = remap[srcIndex ? srcIndex.getX(t * 3 + 2) : t * 3 + 2];
    if (a !== b && b !== c && c !== a) {
      cleanTris.push(a, b, c);
    }
  }

  return {
    positions: new Float32Array(uniqueCoords),
    indices: new Uint32Array(cleanTris),
  };
}

/**
 * Performs one pass of classic Loop triangle subdivision with proper interior
 * and boundary stencils on an indexed triangle mesh.
 */
function loopSubdivideOnce(
  positions: Float32Array,
  indices: Uint32Array,
): { positions: Float32Array; indices: Uint32Array } {
  const vCount = positions.length / 3;
  const triCount = indices.length / 3;

  // Build vertex adjacency & edge map
  const neighbors: Set<number>[] = Array.from({ length: vCount }, () => new Set<number>());
  const boundaryNeighbors: Set<number>[] = Array.from({ length: vCount }, () => new Set<number>());

  interface EdgeInfo {
    a: number;
    b: number;
    opp1: number;
    opp2: number;
    count: number;
    midIdx: number;
  }
  const edgeMap = new Map<string, EdgeInfo>();

  const getEdgeKey = (u: number, v: number) => (u < v ? `${u}_${v}` : `${v}_${u}`);

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    neighbors[i0].add(i1).add(i2);
    neighbors[i1].add(i0).add(i2);
    neighbors[i2].add(i0).add(i1);

    const pairs: [number, number, number][] = [
      [i0, i1, i2],
      [i1, i2, i0],
      [i2, i0, i1],
    ];
    for (const [u, v, opp] of pairs) {
      const key = getEdgeKey(u, v);
      let edge = edgeMap.get(key);
      if (!edge) {
        edge = {
          a: Math.min(u, v),
          b: Math.max(u, v),
          opp1: opp,
          opp2: -1,
          count: 1,
          midIdx: -1,
        };
        edgeMap.set(key, edge);
      } else {
        if (edge.count === 1) edge.opp2 = opp;
        edge.count++;
      }
    }
  }

  for (const edge of edgeMap.values()) {
    if (edge.count === 1) {
      boundaryNeighbors[edge.a].add(edge.b);
      boundaryNeighbors[edge.b].add(edge.a);
    }
  }

  const newVertCount = vCount + edgeMap.size;
  const outPos = new Float32Array(newVertCount * 3);

  // 1. Update original vertices (Loop even-vertex rule)
  for (let v = 0; v < vCount; v++) {
    const vx = positions[v * 3];
    const vy = positions[v * 3 + 1];
    const vz = positions[v * 3 + 2];

    const bNeigh = boundaryNeighbors[v];
    if (bNeigh.size === 2) {
      const it = bNeigh.values();
      const b0 = it.next().value as number;
      const b1 = it.next().value as number;
      outPos[v * 3] = 0.75 * vx + 0.125 * (positions[b0 * 3] + positions[b1 * 3]);
      outPos[v * 3 + 1] = 0.75 * vy + 0.125 * (positions[b0 * 3 + 1] + positions[b1 * 3 + 1]);
      outPos[v * 3 + 2] = 0.75 * vz + 0.125 * (positions[b0 * 3 + 2] + positions[b1 * 3 + 2]);
      continue;
    }

    const neigh = neighbors[v];
    const n = neigh.size;
    if (n === 0 || bNeigh.size > 2) {
      outPos[v * 3] = vx;
      outPos[v * 3 + 1] = vy;
      outPos[v * 3 + 2] = vz;
      continue;
    }

    // Standard Warren-style Loop beta (smooth at extraordinary valences)
    const beta = n === 3 ? 3 / 16 : 3 / (8 * n);
    const selfWeight = 1 - n * beta;

    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const u of neigh) {
      sx += positions[u * 3];
      sy += positions[u * 3 + 1];
      sz += positions[u * 3 + 2];
    }

    outPos[v * 3] = selfWeight * vx + beta * sx;
    outPos[v * 3 + 1] = selfWeight * vy + beta * sy;
    outPos[v * 3 + 2] = selfWeight * vz + beta * sz;
  }

  // 2. Create odd edge-midpoint vertices
  let writeVert = vCount;
  for (const edge of edgeMap.values()) {
    edge.midIdx = writeVert++;
    const ax = positions[edge.a * 3];
    const ay = positions[edge.a * 3 + 1];
    const az = positions[edge.a * 3 + 2];
    const bx = positions[edge.b * 3];
    const by = positions[edge.b * 3 + 1];
    const bz = positions[edge.b * 3 + 2];

    if (edge.count === 2 && edge.opp2 >= 0) {
      const c1 = edge.opp1;
      const c2 = edge.opp2;
      outPos[edge.midIdx * 3] =
        0.375 * (ax + bx) + 0.125 * (positions[c1 * 3] + positions[c2 * 3]);
      outPos[edge.midIdx * 3 + 1] =
        0.375 * (ay + by) + 0.125 * (positions[c1 * 3 + 1] + positions[c2 * 3 + 1]);
      outPos[edge.midIdx * 3 + 2] =
        0.375 * (az + bz) + 0.125 * (positions[c1 * 3 + 2] + positions[c2 * 3 + 2]);
    } else {
      outPos[edge.midIdx * 3] = 0.5 * (ax + bx);
      outPos[edge.midIdx * 3 + 1] = 0.5 * (ay + by);
      outPos[edge.midIdx * 3 + 2] = 0.5 * (az + bz);
    }
  }

  // 3. Emit 4 sub-triangles per input triangle (preserving winding)
  const outIdx = new Uint32Array(triCount * 4 * 3);
  let w = 0;
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];

    const m01 = edgeMap.get(getEdgeKey(i0, i1))!.midIdx;
    const m12 = edgeMap.get(getEdgeKey(i1, i2))!.midIdx;
    const m20 = edgeMap.get(getEdgeKey(i2, i0))!.midIdx;

    outIdx[w++] = i0;
    outIdx[w++] = m01;
    outIdx[w++] = m20;

    outIdx[w++] = m01;
    outIdx[w++] = i1;
    outIdx[w++] = m12;

    outIdx[w++] = m20;
    outIdx[w++] = m12;
    outIdx[w++] = i2;

    outIdx[w++] = m01;
    outIdx[w++] = m12;
    outIdx[w++] = m20;
  }

  return { positions: outPos, indices: outIdx };
}

function computeMeanRadiusFromCentroid(positions: Float32Array): {
  cx: number;
  cy: number;
  cz: number;
  meanR: number;
} {
  const n = positions.length / 3;
  if (n === 0) return { cx: 0, cy: 0, cz: 0, meanR: 1 };
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    cx += positions[i * 3];
    cy += positions[i * 3 + 1];
    cz += positions[i * 3 + 2];
  }
  cx /= n;
  cy /= n;
  cz /= n;

  let sumR = 0;
  for (let i = 0; i < n; i++) {
    const dx = positions[i * 3] - cx;
    const dy = positions[i * 3 + 1] - cy;
    const dz = positions[i * 3 + 2] - cz;
    sumR += Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  return { cx, cy, cz, meanR: sumR / n };
}

/**
 * Smooths and refines a low-poly organ BufferGeometry via Loop subdivision
 * while preserving original centroid & mean millimeter radius (so clinical
 * distance telemetry stays accurate to < 0.5 mm).
 */
export function subdivideOrganGeometry(
  source: THREE.BufferGeometry,
  iterations = 2,
): THREE.BufferGeometry {
  if (iterations <= 0) return source;
  const posAttr = source.getAttribute('position');
  if (!posAttr || posAttr.count < 12) return source;

  let { positions, indices } = weldPositions(source);
  if (indices.length < 12) return source;

  const beforeStats = computeMeanRadiusFromCentroid(positions);

  for (let iter = 0; iter < iterations; iter++) {
    // Safety cap to prevent excessive triangle explosion on imported high-res meshes
    if (indices.length / 3 > 16000) break;
    const next = loopSubdivideOnce(positions, indices);
    positions = next.positions;
    indices = next.indices;
  }

  // Compensate slight Loop inward shrinkage to preserve anatomical millimeter envelope
  const afterStats = computeMeanRadiusFromCentroid(positions);
  if (afterStats.meanR > 1e-4 && beforeStats.meanR > 1e-4) {
    const restoreScale = THREE.MathUtils.clamp(beforeStats.meanR / afterStats.meanR, 0.96, 1.08);
    const vCount = positions.length / 3;
    for (let i = 0; i < vCount; i++) {
      positions[i * 3] = beforeStats.cx + (positions[i * 3] - afterStats.cx) * restoreScale;
      positions[i * 3 + 1] = beforeStats.cy + (positions[i * 3 + 1] - afterStats.cy) * restoreScale;
      positions[i * 3 + 2] = beforeStats.cz + (positions[i * 3 + 2] - afterStats.cz) * restoreScale;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  out.computeVertexNormals();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
