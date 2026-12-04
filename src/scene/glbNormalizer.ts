import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { OrganId } from '../types/clinical';

export interface NormalizedGlbAbdomenResult {
  root: THREE.Group;
  mappedOrgans: Partial<Record<OrganId, THREE.Object3D[]>>;
  mappedNodeNames: string[];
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

/**
 * Loads and normalizes UMCG `abdomen_anatomy.glb`:
 * - Isolates `Object_63 / frame_0` (ignores `Object_2 / frame_1` scaled at 1e-10 and `Labels`)
 * - Preserves millimeter scale (`1 unit = 1 mm`)
 * - Attaches clipping planes and maps recognized organs to our clinical registry
 * - Leaves procedural diaphragm, nerves, and cryocatheter seamlessly integrated.
 */
export async function loadAndNormalizeAbdomenGlb(
  file: File,
  clippingPlanes: THREE.Plane[],
): Promise<NormalizedGlbAbdomenResult> {
  const buffer = await file.arrayBuffer();
  const gltfScene = await parseGlbBuffer(buffer);
  gltfScene.updateMatrixWorld(true);

  // Locate Sketchfab frame_0 branch if present; otherwise use entire root
  const frame0 =
    gltfScene.getObjectByName('frame_0') ||
    gltfScene.getObjectByName('Object_63') ||
    gltfScene;

  // Explicitly hide frame_1 / Object_2 if still in scene
  gltfScene.traverse((obj) => {
    if (IGNORED_NODE_PATTERNS.some((re) => re.test(obj.name))) {
      obj.visible = false;
    }
  });

  const normalizedRoot = new THREE.Group();
  normalizedRoot.name = 'LoadedUmcgAbdomenGlb';

  // Ensure world orientation matches raw mm Y-up frame
  normalizedRoot.add(gltfScene);

  // Auto-detect if a non-UMCG GLB was exported in meters (size < 2.5 units) and scale to mm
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

    // Attach hardware clipping planes to every mesh material
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m) {
          m.clippingPlanes = clippingPlanes;
          m.clipShadows = true;
        }
      });
    }

    for (const rule of NODE_TO_ORGAN_MAP) {
      if (rule.pattern.test(obj.name)) {
        if (!mappedOrgans[rule.organId]) mappedOrgans[rule.organId] = [];
        mappedOrgans[rule.organId]!.push(obj);
        if (!mappedNodeNames.includes(obj.name)) {
          mappedNodeNames.push(obj.name);
        }
        break;
      }
    }
  });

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
    dispose,
  };
}

/**
 * Loads a standalone stomach or cryocatheter prototype `.glb` from Sedivention,
 * auto-centering and scaling cleanly into millimeters if exported in meters/cm.
 */
export async function loadCustomAssetGlb(
  file: File,
  targetExtentMm: number,
  clippingPlanes: THREE.Plane[],
): Promise<{ group: THREE.Group; dispose: () => void }> {
  const buffer = await file.arrayBuffer();
  const gltfScene = await parseGlbBuffer(buffer);
  gltfScene.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(gltfScene);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 1e-4);

  const wrapper = new THREE.Group();
  wrapper.name = `CustomAsset_${file.name}`;
  gltfScene.position.sub(center);

  // If dimension is far outside millimeter expectation, normalize smoothly to targetExtentMm
  if (maxDim < targetExtentMm * 0.25 || maxDim > targetExtentMm * 4) {
    const scale = targetExtentMm / maxDim;
    gltfScene.scale.multiplyScalar(scale);
  }

  gltfScene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m) {
          m.clippingPlanes = clippingPlanes;
          m.clipShadows = true;
        }
      });
    }
  });

  wrapper.add(gltfScene);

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

  return { group: wrapper, dispose };
}
