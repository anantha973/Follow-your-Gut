import * as THREE from 'three';
import type { OrganId } from '../types/clinical';
import {
  createWetBiologicalMaterial,
  ORGAN_BIO_SPECS,
  type BioTissueSpec,
} from './biologicalMaterials';

function createFrostNormalCanvas(size = 256): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  let s = 4242;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 4 + rand() * 18;
    const val = Math.floor(110 + rand() * 45);
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, `rgb(${val},${val},${val})`);
    grad.addColorStop(1, 'rgba(128,128,128,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle longitudinal balloon folding ribs
  ctx.strokeStyle = 'rgba(205,205,205,0.22)';
  ctx.lineWidth = 1.5;
  for (let x = 0; x < size; x += size / 16) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  return canvas;
}

export interface OrganMaterialSet {
  createOrganMaterial: (options: {
    organId?: OrganId;
    spec?: BioTissueSpec;
    color?: string;
    accent?: string;
    seed?: number;
    roughness?: number;
    clearcoat?: number;
    opacity?: number;
    doubleSide?: boolean;
    veinDensity?: number;
  }) => THREE.MeshPhysicalMaterial;
  createFrostBumpTexture: () => THREE.CanvasTexture;
  dispose: () => void;
}

export function createProceduralMaterialFactory(
  maxAnisotropy: number,
  clippingPlanes: THREE.Plane[],
): OrganMaterialSet {
  const createdTextures: THREE.Texture[] = [];
  const createdMaterials: THREE.Material[] = [];

  const createOrganMaterial = ({
    organId,
    spec,
    color,
    roughness,
    clearcoat,
    opacity = 1,
    doubleSide = false,
  }: {
    organId?: OrganId;
    spec?: BioTissueSpec;
    color?: string;
    accent?: string;
    seed?: number;
    roughness?: number;
    clearcoat?: number;
    opacity?: number;
    doubleSide?: boolean;
    veinDensity?: number;
  }) => {
    const resolvedSpec: BioTissueSpec = spec ?? (organId ? ORGAN_BIO_SPECS[organId] : ORGAN_BIO_SPECS.stomach);
    const mat = createWetBiologicalMaterial(resolvedSpec, {
      clippingPlanes,
      opacity,
      doubleSide,
    });
    if (color) mat.color.set(color);
    if (roughness !== undefined) mat.roughness = roughness;
    if (clearcoat !== undefined) mat.clearcoat = clearcoat;
    createdMaterials.push(mat);
    return mat;
  };

  const createFrostBumpTexture = () => {
    const tex = new THREE.CanvasTexture(createFrostNormalCanvas(256));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = Math.min(maxAnisotropy, 4);
    createdTextures.push(tex);
    return tex;
  };

  const dispose = () => {
    createdTextures.forEach((t) => t.dispose());
    createdMaterials.forEach((m) => m.dispose());
  };

  return { createOrganMaterial, createFrostBumpTexture, dispose };
}
