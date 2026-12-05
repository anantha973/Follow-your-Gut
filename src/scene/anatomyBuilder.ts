import * as THREE from 'three';
import type { OrganId } from '../types/clinical';
import { ABLATION_BAND_CURVE } from '../engine/clinicalPresets';
import {
  applyStomachWallDeformation,
  BASE_ESOPHAGUS_POINTS,
  BASE_STOMACH_SPINE_POINTS,
} from '../engine/endoscopicPhysics';
import {
  ADRENAL_BIO_SPEC,
  createWetBiologicalMaterial,
  ORGAN_BIO_SPECS,
  VEIN_VESSEL_BIO_SPEC,
} from './biologicalMaterials';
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
  /** One-time raycast placement of vagal trunks onto the real loaded GLB stomach & esophagus */
  snapNervesToGlbSurface: (stomachObjects: THREE.Object3D[]) => void;
  dispose: () => void;
}

function createSculptedOrganGeometry(
  rx: number,
  ry: number,
  rz: number,
  deform: (x: number, y: number, z: number, out: THREE.Vector3) => void,
  widthSegs = 56,
  heightSegs = 44,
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

/**
 * Averages normals across the UV wrap seam (j=0 and j=radialSegs) of a TubeGeometry
 * so translucent & glossy PBR shading never shows a longitudinal lighting seam.
 */
function smoothTubeSeamNormals(
  geo: THREE.BufferGeometry,
  tubularSegs: number,
  radialSegs: number,
): void {
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!norm) return;
  const stride = radialSegs + 1;
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  for (let i = 0; i <= tubularSegs; i++) {
    const a = i * stride;
    const b = i * stride + radialSegs;
    if (b >= norm.count) continue;
    n0.fromBufferAttribute(norm, a);
    n1.fromBufferAttribute(norm, b);
    n0.add(n1).normalize();
    norm.setXYZ(a, n0.x, n0.y, n0.z);
    norm.setXYZ(b, n0.x, n0.y, n0.z);
  }
  norm.needsUpdate = true;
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
  // 1. SEAMLESS SCULPTED PROXIMAL STOMACH & FUNDUS + ABLATION BAND
  // ---------------------------------------------------------------------------
  const stomachGroup = makeGroup('stomach');
  const stomachSpec = ORGAN_BIO_SPECS.stomach;
  const stomachMat = materials.createOrganMaterial({
    organId: 'stomach',
    opacity: 0.34,
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(stomachMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: stomachSpec.solidCutHex,
    bioSpec: stomachSpec,
    isStomachWall: true,
    ghostLowerBowel: false,
  });

  const stomachSpine = new THREE.CatmullRomCurve3(
    BASE_STOMACH_SPINE_POINTS.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
  );

  const ST_TUBULAR = 96;
  const ST_RADIAL = 48;
  const stomachBodyGeo = trackGeo(
    new THREE.TubeGeometry(stomachSpine, ST_TUBULAR, 1, ST_RADIAL, false),
  );
  const stPos = stomachBodyGeo.attributes.position;
  const stTmp = new THREE.Vector3();
  const stCenter = new THREE.Vector3();
  const stOut = new THREE.Vector3();
  const ringCount = ST_TUBULAR + 1;
  const radialVerts = ST_RADIAL + 1;

  for (let i = 0; i < ringCount; i++) {
    const u = i / (ringCount - 1);
    stomachSpine.getPointAt(u, stCenter);
    for (let j = 0; j < radialVerts; j++) {
      const idx = i * radialVerts + j;
      if (idx >= stPos.count) continue;
      stTmp.fromBufferAttribute(stPos, idx).sub(stCenter);
      const angle = (j / ST_RADIAL) * Math.PI * 2;
      applyStomachWallDeformation(u, stTmp, stCenter, angle, stOut);
      stPos.setXYZ(idx, stOut.x, stOut.y, stOut.z);
    }
  }
  stomachBodyGeo.computeVertexNormals();
  smoothTubeSeamNormals(stomachBodyGeo, ST_TUBULAR, ST_RADIAL);
  stomachBodyGeo.computeBoundingBox();
  stomachBodyGeo.computeBoundingSphere();

  const stomachBodyMesh = new THREE.Mesh(stomachBodyGeo, stomachMat);
  stomachBodyMesh.renderOrder = 3;
  stomachGroup.add(stomachBodyMesh);

  // Per-segment vertex-colored Cardia–Fundus Target Ablation Band (subtle wall-hugging seam)
  const BAND_TUBULAR_SEGS = 96;
  const BAND_RADIAL_SEGS = 12;
  const ablationBandGeo = trackGeo(
    new THREE.TubeGeometry(ABLATION_BAND_CURVE, BAND_TUBULAR_SEGS, 0.85, BAND_RADIAL_SEGS, true),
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
      opacity: 0.18,
      depthWrite: false,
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

    let minTempC = 37;
    for (let seg = 0; seg <= BAND_TUBULAR_SEGS; seg++) {
      const sampleIdx = Math.min(n - 1, Math.floor((seg / BAND_TUBULAR_SEGS) * n));
      const tempC = sampleTempsC[sampleIdx];
      if (tempC < minTempC) minTempC = tempC;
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
    const freezeActivity = THREE.MathUtils.clamp((20 - minTempC) / 40, 0, 1);
    ablationBandMat.opacity = 0.16 + freezeActivity * 0.72;
    colorAttr.needsUpdate = true;
  };

  // ---------------------------------------------------------------------------
  // 2. ABDOMINAL ESOPHAGUS
  // ---------------------------------------------------------------------------
  const esophGroup = makeGroup('esophagus');
  const esophSpec = ORGAN_BIO_SPECS.esophagus;
  const esophMat = materials.createOrganMaterial({
    organId: 'esophagus',
    opacity: 0.78,
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(esophMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: esophSpec.solidCutHex,
    bioSpec: esophSpec,
  });
  const esophCurve = new THREE.CatmullRomCurve3(
    BASE_ESOPHAGUS_POINTS.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
  );
  const esophGeo = trackGeo(new THREE.TubeGeometry(esophCurve, 52, 9.2, 28, false));
  smoothTubeSeamNormals(esophGeo, 52, 28);
  esophGeo.computeBoundingBox();
  const esophMesh = new THREE.Mesh(esophGeo, esophMat);
  esophMesh.castShadow = true;
  esophMesh.receiveShadow = true;
  esophGroup.add(esophMesh);

  // ---------------------------------------------------------------------------
  // 3. LEFT HEMIDIAPHRAGM (Open curved muscular dome)
  // ---------------------------------------------------------------------------
  const diaphragmGroup = makeGroup('diaphragm');
  const diaSpec = ORGAN_BIO_SPECS.diaphragm;
  const diaphragmMat = materials.createOrganMaterial({
    organId: 'diaphragm',
    opacity: 0.44,
    doubleSide: true,
  });
  attachThermalHeatmapToMaterial(diaphragmMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: diaSpec.solidCutHex,
    bioSpec: diaSpec,
  });

  // Anchored to real GLB GEJ hiatus (105.3, 141.4, 85.0) and fundus apex (148.5, 165.4, 84.5)
  const diaGeo = trackGeo(new THREE.PlaneGeometry(265, 200, 72, 54));
  diaGeo.rotateX(-Math.PI / 2);
  const dPos = diaGeo.attributes.position;
  for (let i = 0; i < dPos.count; i++) {
    const lx = dPos.getX(i);
    const lz = dPos.getZ(i);
    const worldX = lx + 82;
    const worldZ = lz + 85;
    const nx = (worldX - 82) / 136;
    const nz = (worldZ - 85) / 102;
    const r2 = nx * nx + nz * nz;
    const rightDome = 34 * Math.exp(-((worldX - 18) ** 2 / 4800 + (worldZ - 86) ** 2 / 4200));
    const leftDome = 27 * Math.exp(-((worldX - 144) ** 2 / 4200 + (worldZ - 85) ** 2 / 3800));
    const hiatusDip = 13 * Math.exp(-((worldX - 105.3) ** 2 + (worldZ - 85.0) ** 2) / 520);
    const skirtDrop = Math.max(0, r2 - 0.54) * 56;
    const y = 148 + rightDome + leftDome - hiatusDip - skirtDrop;
    dPos.setXYZ(i, worldX, y, worldZ);
  }
  diaGeo.computeVertexNormals();
  diaGeo.computeBoundingBox();
  const diaphragmMesh = new THREE.Mesh(diaGeo, diaphragmMat);
  diaphragmMesh.userData.isOpenSheet = true;
  diaphragmMesh.renderOrder = 2;
  diaphragmGroup.add(diaphragmMesh);

  // ---------------------------------------------------------------------------
  // 4. SPLEEN (Fallback procedural mesh)
  // ---------------------------------------------------------------------------
  const spleenGroup = makeGroup('spleen');
  const spleenSpec = ORGAN_BIO_SPECS.spleen;
  const spleenMat = materials.createOrganMaterial({
    organId: 'spleen',
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(spleenMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: spleenSpec.solidCutHex,
    bioSpec: spleenSpec,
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
  const hilumGeo = trackGeo(new THREE.TubeGeometry(hilumCurve, 18, 4.2, 14, false));
  spleenGroup.add(new THREE.Mesh(hilumGeo, spleenMat));

  // ---------------------------------------------------------------------------
  // 5. PANCREAS (Fallback procedural mesh)
  // ---------------------------------------------------------------------------
  const pancreasGroup = makeGroup('pancreas');
  const pancSpec = ORGAN_BIO_SPECS.pancreas;
  const pancreasMat = materials.createOrganMaterial({
    organId: 'pancreas',
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(pancreasMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: pancSpec.solidCutHex,
    bioSpec: pancSpec,
  });
  const pancCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(24, 52, 92),
    new THREE.Vector3(48, 70, 96),
    new THREE.Vector3(82, 86, 84),
    new THREE.Vector3(116, 98, 74),
    new THREE.Vector3(144, 108, 62),
  ]);
  const PANC_TUBULAR = 64;
  const PANC_RADIAL = 28;
  const pancGeo = trackGeo(new THREE.TubeGeometry(pancCurve, PANC_TUBULAR, 1, PANC_RADIAL, false));
  const pPos = pancGeo.attributes.position;
  const pCenter = new THREE.Vector3();
  const pTmp = new THREE.Vector3();
  for (let i = 0; i <= PANC_TUBULAR; i++) {
    const u = i / PANC_TUBULAR;
    pancCurve.getPointAt(u, pCenter);
    const rad = u < 0.25 ? 19 - u * 16 : 15 - (u - 0.25) * 9.5;
    for (let j = 0; j <= PANC_RADIAL; j++) {
      const idx = i * (PANC_RADIAL + 1) + j;
      if (idx >= pPos.count) continue;
      pTmp.fromBufferAttribute(pPos, idx).sub(pCenter);
      const angle = (j / PANC_RADIAL) * Math.PI * 2;
      const lobule = 1 + 0.1 * Math.sin(u * 44) * Math.cos(angle * 4);
      pTmp.multiplyScalar(rad * lobule);
      pTmp.z *= 0.72;
      pPos.setXYZ(idx, pCenter.x + pTmp.x, pCenter.y + pTmp.y, pCenter.z + pTmp.z);
    }
  }
  pancGeo.computeVertexNormals();
  smoothTubeSeamNormals(pancGeo, PANC_TUBULAR, PANC_RADIAL);
  pancGeo.computeBoundingBox();
  const pancreasMesh = new THREE.Mesh(pancGeo, pancreasMat);
  pancreasMesh.castShadow = true;
  pancreasMesh.receiveShadow = true;
  pancreasGroup.add(pancreasMesh);

  // ---------------------------------------------------------------------------
  // 6. LEFT KIDNEY (Fallback procedural mesh)
  // ---------------------------------------------------------------------------
  const kidneyLGroup = makeGroup('kidney_l');
  const kidneySpec = ORGAN_BIO_SPECS.kidney_l;
  const kidneyMat = materials.createOrganMaterial({
    organId: 'kidney_l',
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(kidneyMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: kidneySpec.solidCutHex,
    bioSpec: kidneySpec,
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
    spec: ADRENAL_BIO_SPEC,
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(adrenalMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: ADRENAL_BIO_SPEC.solidCutHex,
    bioSpec: ADRENAL_BIO_SPEC,
  });
  const adrenalL = new THREE.Mesh(adrenalGeo, adrenalMat);
  adrenalL.position.set(126, 118, 24);
  adrenalL.castShadow = true;
  adrenalL.receiveShadow = true;
  kidneyLGroup.add(adrenalL);

  // ---------------------------------------------------------------------------
  // 7. LIVER — RIGHT LOBE + DYNAMIC VARIABLE LEFT LOBE (Fallback)
  // ---------------------------------------------------------------------------
  const liverGroup = makeGroup('liver');
  const liverSpec = ORGAN_BIO_SPECS.liver;
  const liverMat = materials.createOrganMaterial({
    organId: 'liver',
    opacity: 0.78,
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(liverMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: liverSpec.solidCutHex,
    bioSpec: liverSpec,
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
  // 8. TARGET & OFF-TARGET NERVES (GLB-Calibrated + One-Time Raycast Snapping)
  // ---------------------------------------------------------------------------
  interface NerveTubeRecord {
    mesh: THREE.Mesh;
    basePoints: THREE.Vector3[];
    radius: number;
  }

  const vagalAnteriorRecords: NerveTubeRecord[] = [];
  const vagalPosteriorRecords: NerveTubeRecord[] = [];

  const buildNerveGroup = (
    id: OrganId,
    emissiveHex: string,
    trunks: THREE.Vector3[][],
    radius: number,
    isTargetNerve: boolean,
    recordOut?: NerveTubeRecord[],
  ) => {
    const g = makeGroup(id);
    const spec = ORGAN_BIO_SPECS[id];
    const mat = trackMat(
      createWetBiologicalMaterial(spec, {
        clippingPlanes,
        emissiveHex,
        emissiveIntensity: 0.32,
      }),
    );
    attachThermalHeatmapToMaterial(mat, heatmapUniforms, {
      isTargetNerve,
      applyHeatmap: true,
      solidCutHex: spec.solidCutHex,
      bioSpec: spec,
    });
    trunks.forEach((pts, idx) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const r = idx === 0 ? radius : radius * 0.72;
      const geo = new THREE.TubeGeometry(curve, 52, r, 14, false);
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 5;
      g.add(mesh);
      if (recordOut) {
        recordOut.push({
          mesh,
          basePoints: pts.map((p) => p.clone()),
          radius: r,
        });
      } else {
        trackGeo(geo);
      }
    });
    return g;
  };

  // Anterior (Left) Vagal Trunk (Anterior Nerve of Latarjet + anterior fundic branch):
  // descends along anterior GLB esophagus -> anterior GEJ -> anterior border of lesser curvature
  buildNerveGroup(
    'vagus_anterior',
    '#854D0E',
    [
      [
        new THREE.Vector3(76, 204, 48),
        new THREE.Vector3(82, 184, 59),
        new THREE.Vector3(94, 162, 74),
        new THREE.Vector3(107, 142, 95),
        new THREE.Vector3(117, 126, 102),
        new THREE.Vector3(118, 110, 102),
        new THREE.Vector3(117, 100, 99),
        new THREE.Vector3(110, 86, 104),
      ],
      [
        new THREE.Vector3(107, 142, 95),
        new THREE.Vector3(124, 142, 106),
        new THREE.Vector3(144, 140, 116),
      ],
      [
        new THREE.Vector3(107, 142, 95),
        new THREE.Vector3(108, 128, 96),
        new THREE.Vector3(102, 112, 98),
      ],
    ],
    1.55,
    true,
    vagalAnteriorRecords,
  );

  // Posterior (Right) Vagal Trunk (Posterior Nerve of Latarjet + posterior gastric branch):
  // descends along posterior GLB esophagus -> posterior GEJ -> posterior border of lesser curvature
  buildNerveGroup(
    'vagus_posterior',
    '#713F12',
    [
      [
        new THREE.Vector3(74, 204, 34),
        new THREE.Vector3(80, 184, 44),
        new THREE.Vector3(91, 162, 57),
        new THREE.Vector3(104, 139, 76),
        new THREE.Vector3(116, 126, 76),
        new THREE.Vector3(121, 112, 76),
        new THREE.Vector3(119, 98, 82),
        new THREE.Vector3(112, 86, 86),
      ],
      [
        new THREE.Vector3(104, 139, 76),
        new THREE.Vector3(124, 134, 68),
        new THREE.Vector3(142, 128, 60),
      ],
    ],
    1.5,
    true,
    vagalPosteriorRecords,
  );

  // Left Phrenic Nerve: descends along mediastinum and fans across left hemidiaphragm above GLB fundus
  buildNerveGroup(
    'phrenic_l',
    '#854D0E',
    [
      [
        new THREE.Vector3(116, 224, 96),
        new THREE.Vector3(124, 198, 96),
        new THREE.Vector3(126, 177, 90),
        new THREE.Vector3(144, 174, 86),
        new THREE.Vector3(164, 162, 80),
      ],
      [
        new THREE.Vector3(126, 177, 90),
        new THREE.Vector3(112, 172, 106),
        new THREE.Vector3(100, 164, 120),
      ],
      [
        new THREE.Vector3(126, 177, 90),
        new THREE.Vector3(138, 169, 66),
      ],
    ],
    1.35,
    false,
  );

  // Celiac Plexus: deep posterior to lesser curvature near celiac trunk & superior pancreatic border
  const celiacGroup = buildNerveGroup(
    'celiac_plexus',
    '#7C2D12',
    [
      [
        new THREE.Vector3(78, 116, 48),
        new THREE.Vector3(90, 108, 54),
        new THREE.Vector3(104, 110, 56),
      ],
      [
        new THREE.Vector3(90, 108, 54),
        new THREE.Vector3(110, 116, 60),
      ],
      [
        new THREE.Vector3(90, 108, 54),
        new THREE.Vector3(74, 100, 50),
        new THREE.Vector3(68, 86, 48),
      ],
    ],
    1.3,
    false,
  );
  const ganglionGeo = trackGeo(new THREE.SphereGeometry(4.2, 20, 16));
  const celiacSpec = ORGAN_BIO_SPECS.celiac_plexus;
  const ganglionMat = trackMat(
    createWetBiologicalMaterial(celiacSpec, {
      clippingPlanes,
      emissiveHex: '#9A3412',
      emissiveIntensity: 0.36,
    }),
  );
  attachThermalHeatmapToMaterial(ganglionMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: '#C25912',
    bioSpec: celiacSpec,
  });
  const gangL = new THREE.Mesh(ganglionGeo, ganglionMat);
  gangL.position.set(94, 108, 54);
  const gangR = new THREE.Mesh(ganglionGeo, ganglionMat);
  gangR.position.set(76, 106, 50);
  celiacGroup.add(gangL, gangR);

  // One-time raycast placement of vagal nerve trunks onto the real loaded GLB GI mesh surface
  const snapNervesToGlbSurface = (stomachObjects: THREE.Object3D[]) => {
    const stomachMeshes: THREE.Mesh[] = [];
    for (const obj of stomachObjects) {
      obj.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) stomachMeshes.push(o as THREE.Mesh);
      });
    }
    if (stomachMeshes.length === 0) return;

    const prevSides: Array<{ mat: THREE.Material; side: THREE.Side }> = [];
    for (const sm of stomachMeshes) {
      sm.updateMatrixWorld(true);
      const mats = Array.isArray(sm.material) ? sm.material : [sm.material];
      for (const m of mats) {
        if (m) {
          prevSides.push({ mat: m, side: m.side });
          m.side = THREE.DoubleSide;
        }
      }
    }

    const raycaster = new THREE.Raycaster();
    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const NERVE_SURFACE_OFFSET_MM = 1.4;

    const snapPoint = (pt: THREE.Vector3, isAnterior: boolean): THREE.Vector3 => {
      if (pt.y > 144) {
        // Esophageal segment: interpolate centerline X,Z from real GLB esophagus spline
        const u = THREE.MathUtils.clamp((210 - pt.y) / (210 - 141.4), 0, 1);
        esophCurve.getPointAt(u, origin);
        origin.y = pt.y;
        dir.set(pt.x - origin.x, 0, pt.z - origin.z);
        if (dir.lengthSq() < 1e-4) dir.set(0, 0, isAnterior ? 1 : -1);
        dir.normalize();
      } else {
        // Cardia / fundus / lesser-curvature segment: cast outward from gastric chamber interior
        origin.set(136, THREE.MathUtils.clamp(pt.y, 94, 136), 92);
        dir.subVectors(pt, origin);
        if (dir.lengthSq() < 1e-4) dir.set(0, 0, isAnterior ? 1 : -1);
        dir.normalize();
      }

      raycaster.set(origin, dir);
      raycaster.near = 0.5;
      raycaster.far = 75;
      const hits = raycaster.intersectObjects(stomachMeshes, false);
      if (hits.length === 0) return pt.clone();

      // Choose FIRST valid hit on the stomach/esophagus wall (do NOT jump out to the colon/small bowel!)
      const bestHit = hits.find((h) => h.point.y >= 62) ?? hits[0];
      return bestHit.point.clone().addScaledVector(dir, NERVE_SURFACE_OFFSET_MM);
    };

    const rebuildRecords = (records: NerveTubeRecord[], isAnterior: boolean) => {
      for (const rec of records) {
        const snapped = rec.basePoints.map((p) => snapPoint(p, isAnterior));
        const curve = new THREE.CatmullRomCurve3(snapped);
        const nextGeo = new THREE.TubeGeometry(curve, 52, rec.radius, 14, false);
        nextGeo.computeBoundingBox();
        rec.mesh.geometry.dispose();
        rec.mesh.geometry = nextGeo;
      }
    };

    rebuildRecords(vagalAnteriorRecords, true);
    rebuildRecords(vagalPosteriorRecords, false);

    for (const entry of prevSides) {
      entry.mat.side = entry.side;
    }
    organGroups.vagus_anterior.updateMatrixWorld(true);
    organGroups.vagus_posterior.updateMatrixWorld(true);
  };

  // ---------------------------------------------------------------------------
  // 9. REFERENCE ORIENTATION STRUCTURES (Fallback procedural meshes)
  // ---------------------------------------------------------------------------
  const vesselsGroup = makeGroup('vessels');
  const arterySpec = ORGAN_BIO_SPECS.vessels;
  const arteryMat = trackMat(
    createWetBiologicalMaterial(arterySpec, {
      clippingPlanes,
      doubleSide: false,
    }),
  );
  attachThermalHeatmapToMaterial(arteryMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: arterySpec.solidCutHex,
    bioSpec: arterySpec,
  });
  const veinMat = trackMat(
    createWetBiologicalMaterial(VEIN_VESSEL_BIO_SPEC, {
      clippingPlanes,
      doubleSide: false,
    }),
  );
  attachThermalHeatmapToMaterial(veinMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: true,
    solidCutHex: VEIN_VESSEL_BIO_SPEC.solidCutHex,
    bioSpec: VEIN_VESSEL_BIO_SPEC,
  });

  const aortaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(56, 205, 42),
    new THREE.Vector3(58, 152, 44),
    new THREE.Vector3(58, 102, 46),
    new THREE.Vector3(56, 40, 48),
  ]);
  const aortaMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(aortaCurve, 44, 9.5, 22, false)), arteryMat);
  aortaMesh.name = 'Abdominal Aorta';
  vesselsGroup.add(aortaMesh);

  const splenicArtCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(58, 104, 52),
    new THREE.Vector3(76, 106, 64),
    new THREE.Vector3(102, 109, 68),
    new THREE.Vector3(128, 114, 64),
    new THREE.Vector3(150, 116, 56),
  ]);
  const splenicArtMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(splenicArtCurve, 36, 3.6, 14, false)), arteryMat);
  splenicArtMesh.name = 'Splenic Artery';
  vesselsGroup.add(splenicArtMesh);

  const leftGastricCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(58, 104, 54),
    new THREE.Vector3(68, 126, 74),
    new THREE.Vector3(75, 144, 86),
  ]);
  const leftGastricMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(leftGastricCurve, 24, 2.5, 12, false)), arteryMat);
  leftGastricMesh.name = 'Left Gastric Artery';
  vesselsGroup.add(leftGastricMesh);

  const ivcCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(32, 200, 48),
    new THREE.Vector3(34, 145, 50),
    new THREE.Vector3(34, 90, 48),
    new THREE.Vector3(34, 38, 48),
  ]);
  const ivcMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(ivcCurve, 40, 10.5, 22, false)), veinMat);
  ivcMesh.name = 'Inferior Vena Cava';
  vesselsGroup.add(ivcMesh);

  const portalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(148, 112, 54),
    new THREE.Vector3(102, 96, 68),
    new THREE.Vector3(54, 90, 74),
    new THREE.Vector3(24, 112, 86),
  ]);
  const portalMesh = new THREE.Mesh(trackGeo(new THREE.TubeGeometry(portalCurve, 36, 4.4, 14, false)), veinMat);
  portalMesh.name = 'Portal Vein';
  vesselsGroup.add(portalMesh);

  const gbGroup = makeGroup('gallbladder');
  const gbSpec = ORGAN_BIO_SPECS.gallbladder;
  const gbMat = materials.createOrganMaterial({
    organId: 'gallbladder',
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(gbMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: gbSpec.solidCutHex,
    bioSpec: gbSpec,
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
  gbMesh.castShadow = true;
  gbMesh.receiveShadow = true;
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
  kidneyRMesh.castShadow = true;
  kidneyRMesh.receiveShadow = true;
  kidneyRGroup.add(kidneyRMesh);

  const heartGroup = makeGroup('heart');
  const heartSpec = ORGAN_BIO_SPECS.heart;
  const heartMat = materials.createOrganMaterial({
    organId: 'heart',
    opacity: 0.35,
    doubleSide: false,
  });
  attachThermalHeatmapToMaterial(heartMat, heatmapUniforms, {
    isTargetNerve: false,
    applyHeatmap: false,
    solidCutHex: heartSpec.solidCutHex,
    bioSpec: heartSpec,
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
    vagalAnteriorRecords.forEach((r) => r.mesh.geometry?.dispose());
    vagalPosteriorRecords.forEach((r) => r.mesh.geometry?.dispose());
    extraMaterialsToDispose.forEach((m) => m.dispose());
  };

  return {
    root,
    organGroups,
    setLiverEnlargement,
    applyCohortModifiers,
    updateAblationBandColors,
    snapNervesToGlbSurface,
    dispose,
  };
}
