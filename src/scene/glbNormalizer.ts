import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import type { OrganId } from '../types/clinical';
import {
  attachThermalHeatmapToMaterial,
  type ThermalHeatmapUniforms,
} from './thermalHeatmapShader';

export interface NormalizedGlbAbdomenResult {
  root: THREE.Group;
  mappedOrgans: Partial<Record<OrganId, THREE.Object3D[]>>;
  mappedNodeNames: string[];
  applyLiverEnlargement: (factor: number) => void;
  applySpleenMedialShift: (shiftMm: number) => void;
  dispose: () => void;
}

const NODE_TO_ORGAN_MAP: Array<{ pattern: RegExp; organId: OrganId }> = [
  { pattern: /^Lever/i, organId: 'liver' },
  { pattern: /^Spleen_Milt/i, organId: 'spleen' },
  { pattern: /^Pancreas/i, organId: 'pancreas' },
  { pattern: /^Kidney_L/i, organId: 'kidney_l' },
  { pattern: /^Suprarenal_L/i, organId: 'kidney_l' },
  { pattern: /^Kidney_R/i, organId: 'kidney_r' },
  { pattern: /^Suprarenal_R/i, organId: 'kidney_r' },
  { pattern: /^Heart/i, organId: 'heart' },
  { pattern: /^Gallbladder_Galblaas/i, organId: 'gallbladder' },
  { pattern: /^(Artery_|Vein_)/i, organId: 'vessels' },
  { pattern: /^Intestine_Small_Dunne_darms/i, organId: 'stomach' },
];

const IGNORED_NODE_PATTERNS = [
  /Labels/i,
  /Bladder_Blaas/i,
  /Uterus/i,
  /Ovary/i,
  /Urether/i,
  /Intestine_Large_Dikke_darms/i,
  /Trachea/i,
  /Cartilage_/i,
  /frame_1/i,
  /^Object_2$/i,
];

const ORGAN_SOLID_CUT_HEX: Partial<Record<OrganId, string>> = {
  liver: '#7A2A28',
  spleen: '#682D57',
  pancreas: '#BA8B47',
  kidney_l: '#8A3E39',
  kidney_r: '#7D3A35',
  stomach: '#B8726B',
  gallbladder: '#3F6A40',
  heart: '#872935',
  vessels: '#991B1B',
};

const HEATMAP_TRACKED_ORGANS = new Set<OrganId>([
  'liver',
  'spleen',
  'pancreas',
  'kidney_l',
  'diaphragm',
  'esophagus',
  'vessels',
]);

function isGlbMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new DataView(buffer);
  // Little-endian ASCII "glTF" = 0x46546C67
  return view.getUint32(0, true) === 0x46546c67;
}

function parseGlbBuffer(buffer: ArrayBuffer): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.parse(
      buffer,
      '',
      (gltf) => resolve(gltf.scene),
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    );
  });
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

async function parseCadFileToGroup(
  file: File,
  defaultColorHex: string,
  clippingPlanes: THREE.Plane[],
): Promise<THREE.Group> {
  const ext = getFileExtension(file.name);

  if (ext === 'glb' || ext === 'gltf') {
    const buffer = await file.arrayBuffer();
    return parseGlbBuffer(buffer);
  }

  if (ext === 'stl') {
    const buffer = await file.arrayBuffer();
    const stlLoader = new STLLoader();
    const geometry = stlLoader.parse(buffer);
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    const mat = new THREE.MeshPhysicalMaterial({
      color: defaultColorHex,
      roughness: 0.4,
      metalness: 0.06,
      clearcoat: 0.35,
      side: THREE.DoubleSide,
      clippingPlanes,
      clipShadows: true,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = file.name.replace(/\.[^.]+$/, '');
    const group = new THREE.Group();
    group.name = `STL_${mesh.name}`;
    group.add(mesh);
    return group;
  }

  if (ext === 'obj') {
    const text = await file.text();
    const objLoader = new OBJLoader();
    const group = objLoader.parse(text);
    const defaultMat = new THREE.MeshPhysicalMaterial({
      color: defaultColorHex,
      roughness: 0.42,
      metalness: 0.05,
      clearcoat: 0.32,
      side: THREE.DoubleSide,
      clippingPlanes,
      clipShadows: true,
    });
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (!mesh.geometry.getAttribute('normal')) {
          mesh.geometry.computeVertexNormals();
        }
        mesh.material = defaultMat.clone();
      }
    });
    defaultMat.dispose();
    return group;
  }

  throw new Error(`Unsupported 3D format ".${ext}". Use .glb, .gltf, .stl, or .obj.`);
}

function normalizeAbdomenSceneGraph(
  gltfScene: THREE.Group,
  clippingPlanes: THREE.Plane[],
  heatmapUniforms: ThermalHeatmapUniforms,
): NormalizedGlbAbdomenResult {
  gltfScene.updateMatrixWorld(true);

  const frame0 =
    gltfScene.getObjectByName('frame_0') ||
    gltfScene.getObjectByName('Object_63') ||
    gltfScene;

  gltfScene.traverse((obj) => {
    if (IGNORED_NODE_PATTERNS.some((re) => re.test(obj.name))) {
      obj.visible = false;
    }
  });

  const normalizedRoot = new THREE.Group();
  normalizedRoot.name = 'LoadedAbdomenAsset';
  normalizedRoot.add(gltfScene);

  // Auto-detect meter exports (< 3 units) and scale up to mm (1 unit = 1 mm)
  const testBox = new THREE.Box3().setFromObject(frame0);
  const testSize = new THREE.Vector3();
  testBox.getSize(testSize);
  const maxExtent = Math.max(testSize.x, testSize.y, testSize.z);
  if (maxExtent > 0.01 && maxExtent < 3.0) {
    gltfScene.scale.multiplyScalar(1000);
    gltfScene.updateMatrixWorld(true);
  }

  const mappedOrgans: Partial<Record<OrganId, THREE.Object3D[]>> = {};
  const mappedNodeNames: string[] = [];

  frame0.traverse((obj) => {
    if (!obj.visible) return;
    if (IGNORED_NODE_PATTERNS.some((re) => re.test(obj.name))) {
      obj.visible = false;
      return;
    }

    let matchedOrgan: OrganId | null = null;
    for (const rule of NODE_TO_ORGAN_MAP) {
      if (rule.pattern.test(obj.name)) {
        matchedOrgan = rule.organId;
        if (!mappedOrgans[rule.organId]) mappedOrgans[rule.organId] = [];
        mappedOrgans[rule.organId]!.push(obj);
        if (!mappedNodeNames.includes(obj.name)) {
          mappedNodeNames.push(obj.name);
        }
        break;
      }
    }

    // Inherit organ id from ancestor if child mesh has generic name
    if (!matchedOrgan) {
      let parent = obj.parent;
      while (parent && parent !== frame0) {
        for (const rule of NODE_TO_ORGAN_MAP) {
          if (rule.pattern.test(parent.name)) {
            matchedOrgan = rule.organId;
            break;
          }
        }
        if (matchedOrgan) break;
        parent = parent.parent;
      }
    }

    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.userData.organId = matchedOrgan ?? undefined;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const clonedMats = mats.map((origMat) => {
        if (!origMat) return origMat;
        // Clone so each organ's opacity & thermal shader state stay independent
        const m = origMat.clone();
        m.clippingPlanes = clippingPlanes;
        m.clipShadows = true;
        m.side = THREE.DoubleSide;
        attachThermalHeatmapToMaterial(m, heatmapUniforms, {
          isTargetNerve: false,
          applyHeatmap: matchedOrgan ? HEATMAP_TRACKED_ORGANS.has(matchedOrgan) : false,
          solidCutHex: (matchedOrgan && ORGAN_SOLID_CUT_HEX[matchedOrgan]) || '#64748B',
        });
        return m;
      });
      mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
    }
  });

  // ---------------------------------------------------------------------------
  // Real-Asset Vertex-Level Left Liver Lobe Morph (Hepatomegaly)
  // ---------------------------------------------------------------------------
  interface LiverMeshMorphCache {
    mesh: THREE.Mesh;
    restPositions: Float32Array;
    localMinX: number;
    localMaxX: number;
    worldAxisXDirInLocal: THREE.Vector3;
    worldAxisZDirInLocal: THREE.Vector3;
    worldAxisYDirInLocal: THREE.Vector3;
  }

  const liverMorphCaches: LiverMeshMorphCache[] = [];
  const initLiverMorphCache = () => {
    if (liverMorphCaches.length > 0) return;
    const liverNodes = mappedOrgans.liver;
    if (!liverNodes) return;

    normalizedRoot.updateMatrixWorld(true);
    const invMat = new THREE.Matrix4();
    const tmpV = new THREE.Vector3();

    for (const node of liverNodes) {
      node.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const pos = mesh.geometry?.getAttribute('position');
        if (!pos || pos.count < 10) return;

        const rest = new Float32Array(pos.array.length);
        rest.set(pos.array as Float32Array);

        // Determine world-space +X (anatomical left), +Y (superior), +Z (anterior)
        // mapped cleanly into this mesh's local vertex space!
        mesh.updateMatrixWorld(true);
        invMat.copy(mesh.matrixWorld).invert();
        const rotOnly = new THREE.Matrix3().setFromMatrix4(invMat);
        const lx = new THREE.Vector3(1, 0, 0).applyMatrix3(rotOnly);
        const ly = new THREE.Vector3(0, 1, 0).applyMatrix3(rotOnly);
        const lz = new THREE.Vector3(0, 0, 1).applyMatrix3(rotOnly);

        // Project rest vertices along world +X to find right-to-left span
        let minWx = Infinity;
        let maxWx = -Infinity;
        for (let i = 0; i < pos.count; i++) {
          tmpV.set(rest[i * 3], rest[i * 3 + 1], rest[i * 3 + 2]).applyMatrix4(mesh.matrixWorld);
          if (tmpV.x < minWx) minWx = tmpV.x;
          if (tmpV.x > maxWx) maxWx = tmpV.x;
        }

        liverMorphCaches.push({
          mesh,
          restPositions: rest,
          localMinX: minWx,
          localMaxX: maxWx,
          worldAxisXDirInLocal: lx,
          worldAxisYDirInLocal: ly,
          worldAxisZDirInLocal: lz,
        });
      });
    }
  };

  const applyLiverEnlargement = (factor: number) => {
    initLiverMorphCache();
    const f = THREE.MathUtils.clamp(factor, 0, 1);
    const tmpW = new THREE.Vector3();

    for (const entry of liverMorphCaches) {
      const pos = entry.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const rest = entry.restPositions;
      const spanX = Math.max(entry.localMaxX - entry.localMinX, 1);
      entry.mesh.updateMatrixWorld(true);

      for (let i = 0; i < pos.count; i++) {
        const rx = rest[i * 3];
        const ry = rest[i * 3 + 1];
        const rz = rest[i * 3 + 2];

        tmpW.set(rx, ry, rz).applyMatrix4(entry.mesh.matrixWorld);
        // Normalized 0 (rightmost hepatic border) -> 1 (leftmost left-lobe tip)
        const u = THREE.MathUtils.clamp((tmpW.x - entry.localMinX) / spanX, 0, 1);
        // Only morph the left hepatic lobe (u > 0.42), keeping right lobe anchored
        const lobeWeight = THREE.MathUtils.smoothstep(u, 0.42, 0.96);

        if (lobeWeight > 0.001 && f > 0.001) {
          // Extend left lobe leftward (+X up to +44 mm), slightly posterior toward fundus (-Z up to -14 mm), and slightly fuller
          const shiftX = lobeWeight * f * 44;
          const shiftY = lobeWeight * f * 5;
          const shiftZ = -lobeWeight * f * 12;

          const nx =
            rx +
            entry.worldAxisXDirInLocal.x * shiftX +
            entry.worldAxisYDirInLocal.x * shiftY +
            entry.worldAxisZDirInLocal.x * shiftZ;
          const ny =
            ry +
            entry.worldAxisXDirInLocal.y * shiftX +
            entry.worldAxisYDirInLocal.y * shiftY +
            entry.worldAxisZDirInLocal.y * shiftZ;
          const nz =
            rz +
            entry.worldAxisXDirInLocal.z * shiftX +
            entry.worldAxisYDirInLocal.z * shiftY +
            entry.worldAxisZDirInLocal.z * shiftZ;
          pos.setXYZ(i, nx, ny, nz);
        } else {
          pos.setXYZ(i, rx, ry, rz);
        }
      }
      pos.needsUpdate = true;
      entry.mesh.geometry.computeVertexNormals();
      entry.mesh.geometry.computeBoundingBox();
      entry.mesh.geometry.computeBoundingSphere();
    }
  };

  // Real-Asset Spleen Medial-Anterior Shift (Displaced Spleen Cohort)
  const spleenBasePositions = new Map<THREE.Object3D, THREE.Vector3>();
  const applySpleenMedialShift = (shiftMm: number) => {
    const spleenNodes = mappedOrgans.spleen;
    if (!spleenNodes) return;
    for (const node of spleenNodes) {
      if (!spleenBasePositions.has(node)) {
        spleenBasePositions.set(node, node.position.clone());
      }
      const base = spleenBasePositions.get(node)!;
      // Convert world shift (-X medial, +Z anterior) into parent's local frame
      if (node.parent) {
        node.parent.updateMatrixWorld(true);
        const invParentRot = new THREE.Matrix3().setFromMatrix4(
          node.parent.matrixWorld.clone().invert(),
        );
        const localShift = new THREE.Vector3(-shiftMm, 0, shiftMm * 0.45).applyMatrix3(
          invParentRot,
        );
        node.position.copy(base).add(localShift);
      } else {
        node.position.set(base.x - shiftMm, base.y, base.z + shiftMm * 0.45);
      }
      node.updateMatrixWorld(true);
    }
  };

  const dispose = () => {
    gltfScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => m?.dispose());
      }
    });
  };

  return {
    root: normalizedRoot,
    mappedOrgans,
    mappedNodeNames,
    applyLiverEnlargement,
    applySpleenMedialShift,
    dispose,
  };
}

/**
 * Auto-fetches `/models/abdomen_anatomy.glb` from public/models on startup.
 * Safely checks binary glTF magic header so Vite SPA HTML fallbacks return null cleanly.
 */
export async function fetchDefaultAbdomenGlb(
  url: string,
  clippingPlanes: THREE.Plane[],
  heatmapUniforms: ThermalHeatmapUniforms,
): Promise<NormalizedGlbAbdomenResult | null> {
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) return null;

    const buffer = await res.arrayBuffer();
    if (!isGlbMagic(buffer)) return null;

    const gltfScene = await parseGlbBuffer(buffer);
    return normalizeAbdomenSceneGraph(gltfScene, clippingPlanes, heatmapUniforms);
  } catch {
    return null;
  }
}

/**
 * Loads and normalizes a user-dropped `.glb`, `.gltf`, `.stl`, or `.obj` full abdomen model.
 */
export async function loadAndNormalizeAbdomenGlb(
  file: File,
  clippingPlanes: THREE.Plane[],
  heatmapUniforms: ThermalHeatmapUniforms,
): Promise<NormalizedGlbAbdomenResult> {
  const sceneGroup = await parseCadFileToGroup(file, '#9E5A58', clippingPlanes);
  return normalizeAbdomenSceneGraph(sceneGroup, clippingPlanes, heatmapUniforms);
}

/**
 * Loads a standalone stomach or cryocatheter CAD prototype (`.glb`, `.gltf`, `.stl`, `.obj`),
 * centering and normalizing to millimeters while attaching clipping & optional heatmap shaders.
 */
export async function loadCustomAssetCad(
  file: File,
  targetExtentMm: number,
  clippingPlanes: THREE.Plane[],
  options: {
    defaultColorHex: string;
    heatmapUniforms?: ThermalHeatmapUniforms;
    solidCutHex?: string;
    opacity?: number;
  },
): Promise<{ group: THREE.Group; innerModel: THREE.Group; dispose: () => void }> {
  const loadedGroup = await parseCadFileToGroup(
    file,
    options.defaultColorHex,
    clippingPlanes,
  );
  loadedGroup.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(loadedGroup);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 1e-4);

  const wrapper = new THREE.Group();
  wrapper.name = `CustomAsset_${file.name}`;
  loadedGroup.position.sub(center);

  // Normalize arbitrary meter/cm CAD units smoothly into mm expectation
  if (maxDim < targetExtentMm * 0.3 || maxDim > targetExtentMm * 3.5) {
    const scale = targetExtentMm / maxDim;
    loadedGroup.scale.multiplyScalar(scale);
  }

  loadedGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const nextMats = mats.map((orig) => {
        if (!orig) return orig;
        const m = orig.clone() as THREE.MeshStandardMaterial;
        m.clippingPlanes = clippingPlanes;
        m.clipShadows = true;
        m.side = THREE.DoubleSide;
        if (options.opacity !== undefined && options.opacity < 0.99) {
          m.transparent = true;
          m.opacity = options.opacity;
          m.depthWrite = false;
        }
        if (options.heatmapUniforms) {
          attachThermalHeatmapToMaterial(m, options.heatmapUniforms, {
            isTargetNerve: false,
            applyHeatmap: false,
            solidCutHex: options.solidCutHex ?? '#B8726B',
          });
        }
        return m;
      });
      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
    }
  });

  wrapper.add(loadedGroup);

  const dispose = () => {
    loadedGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => m?.dispose());
      }
    });
  };

  return { group: wrapper, innerModel: loadedGroup, dispose };
}
