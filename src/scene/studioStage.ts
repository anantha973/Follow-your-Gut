import * as THREE from 'three';

/**
 * Generates an HDR Studio PMREM environment tailored for wet biological PBR clearcoat
 * highlights (warm overhead surgical softbox + cool cyan & warm rose rim strips).
 */
export function createAtelierStudioEnvironment(
  renderer: THREE.WebGLRenderer,
): THREE.WebGLRenderTarget {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color('#090F1A');

  const panelGeo = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];

  const addPanel = (
    pos: [number, number, number],
    scale: [number, number, number],
    rgb: [number, number, number],
  ) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace),
      side: THREE.DoubleSide,
    });
    mats.push(mat);
    const mesh = new THREE.Mesh(panelGeo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    studio.add(mesh);
  };

  // Warm overhead surgical softbox
  addPanel([1, 11, 3], [14, 10, 1], [2.4, 2.28, 2.15]);
  // Cool cyan left Atelier rim strip
  addPanel([-11, 4, -5], [5, 16, 1], [0.85, 1.85, 2.45]);
  // Subtle warm posterior-right rim strip
  addPanel([11, 3, -6], [5, 14, 1], [1.95, 1.15, 1.25]);
  // Soft front bounce card
  addPanel([0, -7, 11], [16, 6, 1], [0.5, 0.62, 0.78]);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromScene(studio, 0.035);
  pmrem.dispose();
  panelGeo.dispose();
  mats.forEach((m) => m.dispose());
  return target;
}

function createPlinthDiscTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = 256;
    const cy = 256;
    const bgGrad = ctx.createRadialGradient(cx, cy, 12, cx, cy, 248);
    if (isDark) {
      bgGrad.addColorStop(0, 'rgba(30, 48, 74, 0.42)');
      bgGrad.addColorStop(0.48, 'rgba(17, 27, 44, 0.24)');
      bgGrad.addColorStop(1, 'rgba(7, 11, 18, 0.0)');
    } else {
      bgGrad.addColorStop(0, 'rgba(203, 213, 225, 0.46)');
      bgGrad.addColorStop(0.48, 'rgba(226, 232, 240, 0.24)');
      bgGrad.addColorStop(1, 'rgba(235, 240, 246, 0.0)');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 512, 512);

    const radii = [70, 140, 210];
    radii.forEach((r, idx) => {
      ctx.strokeStyle = isDark
        ? idx === 1
          ? 'rgba(56, 189, 248, 0.14)'
          : 'rgba(148, 163, 184, 0.10)'
        : idx === 1
          ? 'rgba(2, 132, 199, 0.18)'
          : 'rgba(100, 116, 139, 0.14)';
      ctx.lineWidth = idx === 1 ? 1.25 : 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds a theme-aware medical-atelier radial plinth with millimeter calibration rings,
 * subtle spatial grid, and soft shadow-receiving ground disc under the upper abdomen.
 */
export function createAtelierStagePlinth(enableShadows: boolean): {
  group: THREE.Group;
  setTheme: (isDark: boolean) => void;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = 'AtelierStagePlinth';
  group.position.set(72, 1.5, 76);

  const discGeo = new THREE.PlaneGeometry(440, 440);
  discGeo.rotateX(-Math.PI / 2);

  const darkTex = createPlinthDiscTexture(true);
  const lightTex = createPlinthDiscTexture(false);
  const discMat = new THREE.MeshBasicMaterial({
    map: darkTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const discMesh = new THREE.Mesh(discGeo, discMat);
  group.add(discMesh);

  let shadowMat: THREE.ShadowMaterial | null = null;
  let shadowGeo: THREE.PlaneGeometry | null = null;
  if (enableShadows) {
    shadowGeo = new THREE.PlaneGeometry(380, 380);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowMat = new THREE.ShadowMaterial({
      color: '#020617',
      opacity: 0.34,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.position.y = 0.2;
    shadowPlane.receiveShadow = true;
    group.add(shadowPlane);
  }

  const createGrid = (c1: number, c2: number, opacity: number) => {
    const g = new THREE.GridHelper(340, 17, c1, c2);
    g.position.y = 0.1;
    const mats = Array.isArray(g.material) ? g.material : [g.material];
    mats.forEach((m) => {
      m.transparent = true;
      m.opacity = opacity;
      m.depthWrite = false;
    });
    return g;
  };
  const darkGrid = createGrid(0x1e293b, 0x111827, 0.18);
  const lightGrid = createGrid(0xcbd5e1, 0xdce3ec, 0.28);
  group.add(darkGrid, lightGrid);

  const setTheme = (isDark: boolean) => {
    discMat.map = isDark ? darkTex : lightTex;
    discMat.needsUpdate = true;
    darkGrid.visible = isDark;
    lightGrid.visible = !isDark;
    if (shadowMat) {
      shadowMat.color.set(isDark ? '#020617' : '#334155');
      shadowMat.opacity = isDark ? 0.34 : 0.16;
    }
  };
  setTheme(true);

  const dispose = () => {
    discGeo.dispose();
    discMat.dispose();
    darkTex.dispose();
    lightTex.dispose();
    shadowGeo?.dispose();
    shadowMat?.dispose();
    darkGrid.geometry.dispose();
    (Array.isArray(darkGrid.material) ? darkGrid.material : [darkGrid.material]).forEach((m) =>
      m.dispose(),
    );
    lightGrid.geometry.dispose();
    (Array.isArray(lightGrid.material) ? lightGrid.material : [lightGrid.material]).forEach((m) =>
      m.dispose(),
    );
  };

  return { group, setTheme, dispose };
}
