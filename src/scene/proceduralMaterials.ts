import * as THREE from 'three';

/**
 * Generates deterministic, zero-dependency procedural tissue micro-textures
 * (subtle organic mottling + bump map) so anatomical organs exhibit natural
 * visceral sheen rather than flat plastic shading.
 */
function createOrganicNoiseCanvas(
  size: number,
  seed: number,
  baseHex: string,
  accentHex: string,
  veinDensity = 0.25,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };

  // Soft parenchymal blotches
  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = (0.06 + rand() * 0.16) * size;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, accentHex);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.12 + rand() * 0.14;
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine sub-serosal capillary / lobule lines
  const lines = Math.floor(32 * veinDensity);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 1.1;
  for (let i = 0; i < lines; i++) {
    ctx.globalAlpha = 0.08 + rand() * 0.12;
    ctx.beginPath();
    let x = rand() * size;
    let y = rand() * size;
    ctx.moveTo(x, y);
    for (let step = 0; step < 5; step++) {
      x += (rand() - 0.5) * size * 0.22;
      y += (rand() - 0.5) * size * 0.22;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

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
    color: string;
    accent: string;
    seed: number;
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
    color,
    accent,
    seed,
    roughness = 0.42,
    clearcoat = 0.35,
    opacity = 1,
    doubleSide = false,
    veinDensity = 0.4,
  }: {
    color: string;
    accent: string;
    seed: number;
    roughness?: number;
    clearcoat?: number;
    opacity?: number;
    doubleSide?: boolean;
    veinDensity?: number;
  }) => {
    const albedoCanvas = createOrganicNoiseCanvas(256, seed, color, accent, veinDensity);
    const albedoTex = new THREE.CanvasTexture(albedoCanvas);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.wrapS = THREE.RepeatWrapping;
    albedoTex.wrapT = THREE.RepeatWrapping;
    albedoTex.repeat.set(2, 2);
    albedoTex.anisotropy = Math.min(maxAnisotropy, 4);

    const bumpCanvas = createOrganicNoiseCanvas(128, seed + 77, '#808080', '#b8b8b8', veinDensity * 1.4);
    const bumpTex = new THREE.CanvasTexture(bumpCanvas);
    bumpTex.wrapS = THREE.RepeatWrapping;
    bumpTex.wrapT = THREE.RepeatWrapping;
    bumpTex.repeat.set(2, 2);

    createdTextures.push(albedoTex, bumpTex);

    const isTransparent = opacity < 0.99;
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#ffffff'),
      map: albedoTex,
      bumpMap: bumpTex,
      bumpScale: 0.7,
      roughness,
      metalness: 0.02,
      clearcoat,
      clearcoatRoughness: 0.38,
      transparent: isTransparent,
      opacity,
      depthWrite: !isTransparent,
      side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
      clippingPlanes,
      clipShadows: true,
    });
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
