import * as THREE from 'three';
import type { OrganId } from '../types/clinical';
import { ABLATION_BAND_CURVE } from '../engine/clinicalPresets';
import type { OrganMaterialSet } from './proceduralMaterials';
import {
  attachThermalHeatmapToMaterial,
  type ThermalHeatmapUniforms,
} from './thermalHeatmapShader';

export interface ProceduralAnatomyHandles {
  root: THREE.Group;
  organGroups: Record<OrganId, THREE.Group>;
  setLiverEnlargement: (factor: number) => void;
  applyCohortModifiers: (params: {
    liverEnlargement: number;
    hiatalShiftMm: number;
    spleenMedialShiftMm: number;
  }) => void;
  updateAblationBandColors: (sampleTempsC: Float32Array) => void;
  dispose: () => void;
}

function createSculptedOrganGeometry(
  rx: number,
  ry: number,
  rz: number,
  deform: (x: number, y: number, z: number, out: THREE.Vector3) => void,
  widthSegs = 36,
  heightSegs = 28,
): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, widthSegs, heightSegs);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    const ux = pos.getX(i);
    const uy = pos.getY(i);
    const uz = pos.getZ(i);
    v.set(ux * rx, uy * ry, uz * rz);
    deform(ux, uy, uz, v);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function buildProceduralUpperAbdomen(
  materials: OrganMaterialSet,
  clippingPlanes: THREE.Plane[],
  heatmapUniforms: ThermalHeatmapUniforms,
): ProceduralAnatomyHandles {
  const root = new THREE.Group();
  root.name = 'ProceduralUpperAbdomen';

  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const extraMaterialsToDispose: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometriesToDispose.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMaterialsToDispose.push(m);
    return m;
  };

  const organGroups = {} as Record<OrganId, THREE.Group>;
  const makeGroup = (id: OrganId): THREE.Group => {
    const g = new THREE.Group();
    g.name = `organ_${id}`;
    g.userData.organId = id;
    organGroups[id] = g;
    root.add(g);
    return g;
  };

  // ---------------------------------------------------------------------------
  // 1. PROXIMAL STOMACH & GASTRIC FUNDUS + PER-SEGMENT ABLATION BAND
  // ---------------------------------------------------------------------------
  const stomachGroup = makeGroup('stomach');
  const stomachMat = materials.createOrganMaterial({
    color: '#D88C84',
    accent: '#A45350',
    seed: 11,
    roughness: 0.45,
    clearcoat: 0.4,
    opacity: 0.34,
    doubleSide: true,
    veinDensity: 0.5,
  });
  attachThermalHeatmapToMaterial(stomachMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: '#B8726B',
  });

  const stomachSpine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(73, 150, 89),
    new THREE.Vector3(97, 137, 94),
    new THREE.Vector3(114, 114, 96),
    new THREE.Vector3(96, 76, 108),
    new THREE.Vector3(64, 62, 116),
    new THREE.Vector3(34, 72, 106),
  ]);

  const stomachBodyGeo = trackGeo(new THREE.TubeGeometry(stomachSpine, 56, 1, 28, false));
  const stPos = stomachBodyGeo.attributes.position;
  const stTmp = new THREE.Vector3();
  const stCenter = new THREE.Vector3();
  const ringCount = 57;
  const radialVerts = 29;
  const radiiProfile = (u: number) => {
    if (u < 0.14) return 11 + (u / 0.14) * 16;
    if (u < 0.42) return 27 + Math.sin(((u - 0.14) / 0.28) * Math.PI) * 9;
    if (u < 0.78) return 26 - ((u - 0.42) / 0.36) * 9;
    return 17 - ((u - 0.78) / 0.22) * 8;
  };
  for (let i = 0; i < ringCount; i++) {
    const u = i / (ringCount - 1);
    stomachSpine.getPointAt(u, stCenter);
    const rad = radiiProfile(u);
    for (let j = 0; j < radialVerts; j++) {
      const idx = i * radialVerts + j;
      if (idx >= stPos.count) continue;
      stTmp.fromBufferAttribute(stPos, idx).sub(stCenter);
      const angle = (j / (radialVerts - 1)) * Math.PI * 2;
      const rugae = 1 + 0.03 * Math.sin(angle * 7 + u * 16);
      stTmp.multiplyScalar(rad * rugae);
      stTmp.z *= 0.86;
      stPos.setXYZ(idx, stCenter.x + stTmp.x, stCenter.y + stTmp.y, stCenter.z + stTmp.z);
    }
  }
  stomachBodyGeo.computeVertexNormals();
  stomachBodyGeo.computeBoundingBox();
  const stomachBodyMesh = new THREE.Mesh(stomachBodyGeo, stomachMat);
  stomachBodyMesh.renderOrder = 3;
  stomachGroup.add(stomachBodyMesh);

  const fundusDomeGeo = trackGeo(
    createSculptedOrganGeometry(29, 25, 24, (ux, uy, uz, v) => {
      if (uy > 0) v.x += uy * 4;
      v.z *= 0.94 + 0.06 * Math.cos(ux * 3);
    }),
  );
  const fundusDome = new THREE.Mesh(fundusDomeGeo, stomachMat);
  fundusDome.position.set(102, 134, 94);
  fundusDome.renderOrder = 3;
  stomachGroup.add(fundusDome);

  // Per-segment vertex-colored Cardia–Fundus Target Ablation Band (64 tubular segments)
  const BAND_TUBULAR_SEGS = 64;
  const BAND_RADIAL_SEGS = 10;
  const ablationBandGeo = trackGeo(
    new THREE.TubeGeometry(ABLATION_BAND_CURVE, BAND_TUBULAR_SEGS, 1.55, BAND_RADIAL_SEGS, true),
  );
  const bandVertCount = ablationBandGeo.attributes.position.count;
  const bandColors = new Float32Array(bandVertCount * 3);
  for (let i = 0; i < bandVertCount; i++) {
    bandColors[i * 3] = 0.22;
    bandColors[i * 3 + 1] = 0.74;
    bandColors[i * 3 + 2] = 0.97;
  }
  ablationBandGeo.setAttribute('color', new THREE.BufferAttribute(bandColors, 3));

  const ablationBandMat = trackMat(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      clippingPlanes,
    }),
  );
  const ablationBandMesh = new THREE.Mesh(ablationBandGeo, ablationBandMat);
  ablationBandMesh.renderOrder = 4;
  stomachGroup.add(ablationBandMesh);

  const _cAblated = new THREE.Color('#38BDF8');
  const _cCooling = new THREE.Color('#7DD3FC');
  const _cUnablated = new THREE.Color('#64748B');
  const _cTmp = new THREE.Color();

  const updateAblationBandColors = (sampleTempsC: Float32Array) => {
    const colorAttr = ablationBandGeo.getAttribute('color') as THREE.BufferAttribute;
    const radialStride = BAND_RADIAL_SEGS + 1;
    const n = sampleTempsC.length;
    if (n === 0) return;

    for (let seg = 0; seg <= BAND_TUBULAR_SEGS; seg++) {
      const sampleIdx = Math.min(n - 1, Math.floor((seg / BAND_TUBULAR_SEGS) * n));
      const tempC = sampleTempsC[sampleIdx];
      if (tempC <= -20) {
        _cTmp.copy(_cAblated);
      } else if (tempC <= 0) {
        const f = THREE.MathUtils.clamp((0 - tempC) / 20, 0, 1);
        _cTmp.copy(_cCooling).lerp(_cAblated, f);
      } else {
        const f = THREE.MathUtils.clamp((25 - tempC) / 25, 0, 1);
        _cTmp.copy(_cUnablated).lerp(_cCooling, f * 0.45);
      }
      for (let r = 0; r < radialStride; r++) {
        const idx = seg * radialStride + r;
        if (idx < colorAttr.count) {
          colorAttr.setXYZ(idx, _cTmp.r, _cTmp.g, _cTmp.b);
        }
      }
    }
    colorAttr.needsUpdate = true;
  };

  // ---------------------------------------------------------------------------
  // 2. ABDOMINAL ESOPHAGUS
  // ---------------------------------------------------------------------------
  const esophGroup = makeGroup('esophagus');
  const esophMat = materials.createOrganMaterial({
    color: '#C97C7E',
    accent: '#91484B',
    seed: 22,
    roughness: 0.5,
    clearcoat: 0.3,
    opacity: 0.78,
    doubleSide: true,
    veinDensity: 0.35,
  });
  attachThermalHeatmapToMaterial(esophMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#A65F62',
  });
  const esophCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(54, 212, 70),
    new THREE.Vector3(58, 186, 76),
    new THREE.Vector3(64, 166, 83),
    new THREE.Vector3(73, 151, 89),
  ]);
  const esophGeo = trackGeo(new THREE.TubeGeometry(esophCurve, 36, 9.2, 20, false));
  esophGeo.computeBoundingBox();
  const esophMesh = new THREE.Mesh(esophGeo, esophMat);
  esophMesh.castShadow = true;
  esophGroup.add(esophMesh);

  // ---------------------------------------------------------------------------
  // 3. LEFT HEMIDIAPHRAGM
  // ---------------------------------------------------------------------------
  const diaphragmGroup = makeGroup('diaphragm');
  const diaphragmMat = materials.createOrganMaterial({
    color: '#B4535E',
    accent: '#7A2D36',
    seed: 33,
    roughness: 0.55,
    clearcoat: 0.2,
    opacity: 0.44,
    doubleSide: true,
    veinDensity: 0.7,
  });
  attachThermalHeatmapToMaterial(diaphragmMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#943F49',
  });

  const diaGeo = trackGeo(new THREE.PlaneGeometry(255, 195, 48, 36));
  diaGeo.rotateX(-Math.PI / 2);
  const dPos = diaGeo.attributes.position;
  for (let i = 0; i < dPos.count; i++) {
    const lx = dPos.getX(i);
    const lz = dPos.getZ(i);
    const worldX = lx + 65;
    const worldZ = lz + 85;
    const nx = (worldX - 65) / 132;
    const nz = (worldZ - 85) / 98;
    const r2 = nx * nx + nz * nz;
    const rightDome = 36 * Math.exp(-((worldX - 5) ** 2 / 4600 + (worldZ - 86) ** 2 / 4200));
    const leftDome = 24 * Math.exp(-((worldX - 110) ** 2 / 4200 + (worldZ - 88) ** 2 / 3800));
    const skirtDrop = Math.max(0, r2 - 0.52) * 58;
    const y = 143 + rightDome + leftDome - skirtDrop;
    dPos.setXYZ(i, worldX, y, worldZ);
  }
  diaGeo.computeVertexNormals();
  diaGeo.computeBoundingBox();
  const diaphragmMesh = new THREE.Mesh(diaGeo, diaphragmMat);
  diaphragmMesh.renderOrder = 2;
  diaphragmGroup.add(diaphragmMesh);

  // ---------------------------------------------------------------------------
  // 4. SPLEEN (with Displaced Spleen cohort shift)
  // ---------------------------------------------------------------------------
  const spleenGroup = makeGroup('spleen');
  const spleenMat = materials.createOrganMaterial({
    color: '#7E3B6B',
    accent: '#4C1D42',
    seed: 44,
    roughness: 0.34,
    clearcoat: 0.52,
    doubleSide: true,
    veinDensity: 0.45,
  });
  attachThermalHeatmapToMaterial(spleenMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#632954',
  });
  const spleenGeo = trackGeo(
    createSculptedOrganGeometry(24, 38, 24.5, (ux, uy, uz, v) => {
      if (ux < 0 && uz > -0.2) {
        v.x += 5.5 * Math.abs(ux) * Math.max(0, uz + 0.3);
      }
      v.z += Math.sin(uy * 7.5) * 1.6 * Math.max(0, uz);
      const tilt = uy * 0.25;
      v.z += tilt * 14;
      v.x -= tilt * 6;
    }),
  );
  const spleenMesh = new THREE.Mesh(spleenGeo, spleenMat);
  spleenMesh.position.set(171, 118, 48);
  spleenMesh.castShadow = true;
  spleenMesh.receiveShadow = true;
  spleenGroup.add(spleenMesh);

  const hilumCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(142, 108, 62),
    new THREE.Vector3(154, 114, 56),
  ]);
  const hilumGeo = trackGeo(new THREE.TubeGeometry(hilumCurve, 12, 4.2, 10, false));
  spleenGroup.add(new THREE.Mesh(hilumGeo, spleenMat));

  // ---------------------------------------------------------------------------
  // 5. PANCREAS
  // ---------------------------------------------------------------------------
  const pancreasGroup = makeGroup('pancreas');
  const pancreasMat = materials.createOrganMaterial({
    color: '#D9A45B',
    accent: '#A97230',
    seed: 55,
    roughness: 0.62,
    clearcoat: 0.14,
    doubleSide: true,
    veinDensity: 0.9,
  });
  attachThermalHeatmapToMaterial(pancreasMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#B68542',
  });
  const pancCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(24, 52, 92),
    new THREE.Vector3(48, 70, 96),
    new THREE.Vector3(82, 86, 84),
    new THREE.Vector3(116, 98, 74),
    new THREE.Vector3(144, 108, 62),
  ]);
  const pancGeo = trackGeo(new THREE.TubeGeometry(pancCurve, 44, 1, 18, false));
  const pPos = pancGeo.attributes.position;
  const pCenter = new THREE.Vector3();
  const pTmp = new THREE.Vector3();
  for (let i = 0; i <= 44; i++) {
    const u = i / 44;
    pancCurve.getPointAt(u, pCenter);
    const rad = u < 0.25 ? 19 - u * 16 : 15 - (u - 0.25) * 9.5;
    for (let j = 0; j < 19; j++) {
      const idx = i * 19 + j;
      if (idx >= pPos.count) continue;
      pTmp.fromBufferAttribute(pPos, idx).sub(pCenter);
      const lobule = 1 + 0.12 * Math.sin(u * 42) * Math.cos(j * 1.4);
      pTmp.multiplyScalar(rad * lobule);
      pTmp.z *= 0.72;
      pPos.setXYZ(idx, pCenter.x + pTmp.x, pCenter.y + pTmp.y, pCenter.z + pTmp.z);
    }
  }
  pancGeo.computeVertexNormals();
  pancGeo.computeBoundingBox();
  const pancreasMesh = new THREE.Mesh(pancGeo, pancreasMat);
  pancreasMesh.castShadow = true;
  pancreasMesh.receiveShadow = true;
  pancreasGroup.add(pancreasMesh);

  // ---------------------------------------------------------------------------
  // 6. LEFT KIDNEY
  // ---------------------------------------------------------------------------
  const kidneyLGroup = makeGroup('kidney_l');
  const kidneyMat = materials.createOrganMaterial({
    color: '#9E4B45',
    accent: '#632824',
    seed: 66,
    roughness: 0.38,
    clearcoat: 0.45,
    doubleSide: true,
    veinDensity: 0.4,
  });
  attachThermalHeatmapToMaterial(kidneyMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#803833',
  });
  const kidneyLGeo = trackGeo(
    createSculptedOrganGeometry(31, 49, 25, (ux, uy, uz, v) => {
      const hilum = Math.exp(-(uy * uy) / 0.22) * Math.max(0, -ux);
      v.x += hilum * 14;
      v.x -= uy * 5;
      v.z += uy * 4;
    }),
  );
  const kidneyLMesh = new THREE.Mesh(kidneyLGeo, kidneyMat);
  kidneyLMesh.position.set(140, 72, 18);
  kidneyLMesh.castShadow = true;
  kidneyLMesh.receiveShadow = true;
  kidneyLGroup.add(kidneyLMesh);

  const adrenalGeo = trackGeo(
    createSculptedOrganGeometry(15, 11, 10, (ux, uy, uz, v) => {
      if (uy > 0) {
        v.x *= 0.6;
        v.z *= 0.7;
      }
    }),
  );
  const adrenalMat = materials.createOrganMaterial({
    color: '#C79B52',
    accent: '#8E6728',
    seed: 67,
    roughness: 0.55,
    clearcoat: 0.2,
    doubleSide: true,
  });
  attachThermalHeatmapToMaterial(adrenalMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#A67F3C',
  });
  const adrenalL = new THREE.Mesh(adrenalGeo, adrenalMat);
  adrenalL.position.set(126, 118, 24);
  kidneyLGroup.add(adrenalL);

  // ---------------------------------------------------------------------------
  // 7. LIVER — RIGHT LOBE + DYNAMIC VARIABLE LEFT LOBE
  // ---------------------------------------------------------------------------
  const liverGroup = makeGroup('liver');
  const liverMat = materials.createOrganMaterial({
    color: '#8C3330',
    accent: '#591B1A',
    seed: 77,
    roughness: 0.3,
    clearcoat: 0.58,
    opacity: 0.78,
    doubleSide: true,
    veinDensity: 0.35,
  });
  attachThermalHeatmapToMaterial(liverMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#732624',
  });

  const rightLiverGeo = trackGeo(
    createSculptedOrganGeometry(66, 62, 62, (ux, uy, uz, v) => {
      if (uy < 0) {
        v.z += uy * 12;
        v.x -= uy * 10;
      }
      if (ux > 0.3) {
        v.y *= 1 - (ux - 0.3) * 0.45;
      }
      if (uz < -0.2 && uy < 0.2) {
        v.z += 12 * Math.abs(uz);
      }
    }),
  );
  const rightLiverMesh = new THREE.Mesh(rightLiverGeo, liverMat);
  rightLiverMesh.position.set(-22, 114, 92);
  rightLiverMesh.castShadow = true;
  rightLiverMesh.receiveShadow = true;
  liverGroup.add(rightLiverMesh);

  const leftLiverPivot = new THREE.Group();
  leftLiverPivot.position.set(16, 136, 128);
  const leftLiverGeo = trackGeo(
    createSculptedOrganGeometry(34, 24, 24, (ux, uy, uz, v) => {
      const taper = THREE.MathUtils.clamp(1 - (ux + 0.3) * 0.48, 0.25, 1.1);
      v.y *= taper;
      v.z *= 0.85 * taper;
      v.z -= Math.max(0, ux) * 6;
    }),
  );
  leftLiverGeo.translate(16, 0, 0);
  const leftLiverMesh = new THREE.Mesh(leftLiverGeo, liverMat);
  leftLiverMesh.castShadow = true;
  leftLiverMesh.receiveShadow = true;
  leftLiverPivot.add(leftLiverMesh);
  liverGroup.add(leftLiverPivot);

  const setLiverEnlargement = (factor: number) => {
    const f = THREE.MathUtils.clamp(factor, 0, 1);
    leftLiverPivot.scale.set(0.58 + f * 1.38, 0.82 + f * 0.48, 0.82 + f * 0.42);
    leftLiverPivot.position.set(14 + f * 6, 136 + f * 4, 132 - f * 7);
    leftLiverPivot.rotation.set(0, f * 0.14, -f * 0.06);
    leftLiverPivot.updateMatrixWorld(true);
  };
  setLiverEnlargement(0);

  // ---------------------------------------------------------------------------
  // 8. TARGET & OFF-TARGET NERVES (with Localized Thermal Heatmap Shader!)
  // ---------------------------------------------------------------------------
  const buildNerveGroup = (
    id: OrganId,
    colorHex: string,
    emissiveHex: string,
    trunks: THREE.Vector3[][],
    radius: number,
    isTargetNerve: boolean,
  ) => {
    const g = makeGroup(id);
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: emissiveHex,
        emissiveIntensity: 0.34,
        roughness: 0.35,
        metalness: 0.05,
        clippingPlanes,
      }),
    );
    attachThermalHeatmapToMaterial(mat, heatmapUniforms, {
      isTargetNerve,
      applyHeatmap: true,
      solidCutHex: colorHex,
    });
    trunks.forEach((pts, idx) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const r = idx === 0 ? radius : radius * 0.72;
      const geo = trackGeo(new THREE.TubeGeometry(curve, 36, r, 10, false));
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 5;
      g.add(mesh);
    });
    return g;
  };

  buildNerveGroup(
    'vagus_anterior',
    '#FACC15',
    '#854D0E',
    [
      [
        new THREE.Vector3(58, 206, 80),
        new THREE.Vector3(64, 178, 88),
        new THREE.Vector3(76, 154, 101),
        new THREE.Vector3(94, 144, 114.5),
        new THREE.Vector3(102, 133, 118.2),
        new THREE.Vector3(96, 114, 118),
        new THREE.Vector3(82, 92, 122),
      ],
      [
        new THREE.Vector3(76, 154, 101),
        new THREE.Vector3(98, 152, 110),
        new THREE.Vector3(114, 142, 108),
      ],
      [
        new THREE.Vector3(76, 154, 101),
        new THREE.Vector3(62, 138, 106),
        new THREE.Vector3(46, 126, 110),
      ],
    ],
    1.55,
    true,
  );

  buildNerveGroup(
    'vagus_posterior',
    '#EAB308',
    '#713F12',
    [
      [
        new THREE.Vector3(55, 206, 65),
        new THREE.Vector3(62, 176, 72),
        new THREE.Vector3(75, 152, 78),
        new THREE.Vector3(93, 140, 74.2),
        new THREE.Vector3(101, 131, 72.8),
        new THREE.Vector3(92, 112, 74),
        new THREE.Vector3(76, 96, 66),
      ],
      [
        new THREE.Vector3(75, 152, 78),
        new THREE.Vector3(96, 148, 76),
        new THREE.Vector3(115, 138, 76),
      ],
    ],
    1.5,
    true,
  );

  buildNerveGroup(
    'phrenic_l',
    '#FB7185',
    '#881337',
    [
      [
        new THREE.Vector3(98, 224, 96),
        new THREE.Vector3(106, 196, 98),
        new THREE.Vector3(102, 173, 94),
        new THREE.Vector3(122, 166, 86),
        new THREE.Vector3(144, 154, 78),
      ],
      [
        new THREE.Vector3(102, 173, 94),
        new THREE.Vector3(86, 169, 108),
        new THREE.Vector3(74, 162, 122),
      ],
      [
        new THREE.Vector3(102, 173, 94),
        new THREE.Vector3(114, 164, 68),
      ],
    ],
    1.35,
    false,
  );

  const celiacGroup = buildNerveGroup(
    'celiac_plexus',
    '#F97316',
    '#7C2D12',
    [
      [
        new THREE.Vector3(54, 112, 54),
        new THREE.Vector3(64, 102, 60),
        new THREE.Vector3(76, 104, 62),
      ],
      [
        new THREE.Vector3(64, 102, 60),
        new THREE.Vector3(84, 112, 66),
      ],
      [
        new THREE.Vector3(64, 102, 60),
        new THREE.Vector3(48, 96, 56),
        new THREE.Vector3(44, 82, 52),
      ],
    ],
    1.3,
    false,
  );
  const ganglionGeo = trackGeo(new THREE.SphereGeometry(4.2, 14, 12));
  const ganglionMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#F97316',
      emissive: '#9A3412',
      emissiveIntensity: 0.42,
      roughness: 0.4,
      clippingPlanes,
    }),
  );
  attachThermalHeatmapToMaterial(ganglionMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#C25912',
  });
  const gangL = new THREE.Mesh(ganglionGeo, ganglionMat);
  gangL.position.set(66, 102, 58);
  const gangR = new THREE.Mesh(ganglionGeo, ganglionMat);
  gangR.position.set(50, 100, 54);
  celiacGroup.add(gangL, gangR);

  // ---------------------------------------------------------------------------
  // 9. REFERENCE ORIENTATION STRUCTURES
  // ---------------------------------------------------------------------------
  const vesselsGroup = makeGroup('vessels');
  const arteryMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#B91C1C',
      roughness: 0.36,
      clearcoat: 0.4,
      side: THREE.DoubleSide,
      clippingPlanes,
    }),
  );
  attachThermalHeatmapToMaterial(arteryMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: '#991B1B',
  });
  const veinMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#2563EB',
      roughness: 0.4,
      clearcoat: 0.35,
      side: THREE.DoubleSide,
      clippingPlanes,
    }),
  );
  attachThermalHeatmapToMaterial(veinMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: '#1D4ED8',
  });

  const aortaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(56, 205, 42),
    new THREE.Vector3(58, 152, 44),
    new THREE.Vector3(58, 102, 46),
    new THREE.Vector3(56, 40, 48),
  ]);
  vesselsGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(aortaCurve, 32, 9.5, 16, false)), arteryMat));

  const splenicArtCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(58, 104, 52),
    new THREE.Vector3(76, 106, 64),
    new THREE.Vector3(102, 109, 68),
    new THREE.Vector3(128, 114, 64),
    new THREE.Vector3(150, 116, 56),
  ]);
  vesselsGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(splenicArtCurve, 28, 3.6, 10, false)), arteryMat));

  const leftGastricCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(58, 104, 54),
    new THREE.Vector3(68, 126, 74),
    new THREE.Vector3(75, 144, 86),
  ]);
  vesselsGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(leftGastricCurve, 18, 2.5, 8, false)), arteryMat));

  const ivcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(32, 200, 48),
    new THREE.Vector3(34, 145, 50),
    new THREE.Vector3(34, 90, 48),
    new THREE.Vector3(34, 38, 48),
  ]);
  vesselsGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(ivcCurve, 28, 10.5, 16, false)), veinMat));

  const portalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(148, 112, 54),
    new THREE.Vector3(102, 96, 68),
    new THREE.Vector3(54, 90, 74),
    new THREE.Vector3(24, 112, 86),
  ]);
  vesselsGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(portalCurve, 26, 4.4, 10, false)), veinMat));

  const gbGroup = makeGroup('gallbladder');
  const gbMat = materials.createOrganMaterial({
    color: '#4E7D4E',
    accent: '#2D5231',
    seed: 88,
    roughness: 0.35,
    clearcoat: 0.5,
    doubleSide: true,
  });
  attachThermalHeatmapToMaterial(gbMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: '#3B633B',
  });
  const gbGeo = trackGeo(
    createSculptedOrganGeometry(12, 22, 12, (ux, uy, uz, v) => {
      const pear = 0.72 + (1 - uy) * 0.25;
      v.x *= pear;
      v.z *= pear;
    }),
  );
  const gbMesh = new THREE.Mesh(gbGeo, gbMat);
  gbMesh.position.set(-14, 72, 116);
  gbMesh.rotation.set(0.35, 0, -0.45);
  gbGroup.add(gbMesh);

  const kidneyRGroup = makeGroup('kidney_r');
  const kidneyRGeo = trackGeo(
    createSculptedOrganGeometry(30, 48, 24, (ux, uy, uz, v) => {
      const hilum = Math.exp(-(uy * uy) / 0.22) * Math.max(0, ux);
      v.x -= hilum * 13;
    }),
  );
  const kidneyRMesh = new THREE.Mesh(kidneyRGeo, kidneyMat);
  kidneyRMesh.position.set(-8, 58, 12);
  kidneyRGroup.add(kidneyRMesh);

  const heartGroup = makeGroup('heart');
  const heartMat = materials.createOrganMaterial({
    color: '#9F3642',
    accent: '#6E1E28',
    seed: 99,
    roughness: 0.36,
    clearcoat: 0.45,
    opacity: 0.35,
    doubleSide: true,
  });
  attachThermalHeatmapToMaterial(heartMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: '#7A2430',
  });
  const heartGeo = trackGeo(
    createSculptedOrganGeometry(48, 56, 44, (ux, uy, uz, v) => {
      if (uy < 0) {
        v.x += -uy * 16;
        v.z += -uy * 10;
        const apexTaper = 1 + uy * 0.42;
        v.x *= apexTaper;
        v.z *= apexTaper;
      }
    }),
  );
  const heartMesh = new THREE.Mesh(heartGeo, heartMat);
  heartMesh.position.set(66, 214, 108);
  heartGroup.add(heartMesh);

  // Apply synthetic patient cohort anatomical transforms cleanly
  const applyCohortModifiers = ({
    liverEnlargement,
    hiatalShiftMm,
    spleenMedialShiftMm,
  }: {
    liverEnlargement: number;
    hiatalShiftMm: number;
    spleenMedialShiftMm: number;
  }) => {
    setLiverEnlargement(liverEnlargement);

    // Hiatal hernia cranial shift (+Y) on proximal stomach, GEJ, and vagal trunks
    stomachGroup.position.set(0, hiatalShiftMm, 0);
    esophGroup.position.set(0, hiatalShiftMm * 0.75, 0);
    organGroups.vagus_anterior.position.set(0, hiatalShiftMm, 0);
    organGroups.vagus_posterior.position.set(0, hiatalShiftMm, 0);

    // Displaced spleen medial-anterior shift (-X, +Z) toward lateral fundus
    spleenGroup.position.set(-spleenMedialShiftMm, 0, spleenMedialShiftMm * 0.45);

    root.updateMatrixWorld(true);
  };

  const dispose = () => {
    geometriesToDispose.forEach((g) => g.dispose());
    extraMaterialsToDispose.forEach((m) => m.dispose());
  };

  return {
    root,
    organGroups,
    setLiverEnlargement,
    applyCohortModifiers,
    updateAblationBandColors,
    dispose,
  };
}
