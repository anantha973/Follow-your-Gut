import * as THREE from 'three';
import type { OrganId } from '../types/clinical';
import type { OrganMaterialSet } from './proceduralMaterials';

export interface ProceduralAnatomyHandles {
  root: THREE.Group;
  organGroups: Record<OrganId, THREE.Group>;
  setLiverEnlargement: (factor: number) => void;
  updateOrganRiskVisuals: (
    riskMap: Partial<Record<OrganId, { zone: string; tempC: number }>>,
  ) => void;
  dispose: () => void;
}

/**
 * Helper to sculpt an ellipsoid/sphere with deterministic organic harmonics
 * so visceral organs look genuinely anatomical rather than primitive spheres.
 */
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
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds the entire millimeter-calibrated upper abdominal anatomy scene
 * matching `abdomen_anatomy.glb` (`Object_63 / frame_0`) bounding boxes
 * and Sedivention's clinical neighborhood map (within 5 cm of gastric fundus).
 *
 * Units: 1 Three.js unit = 1 mm.
 * Axes: +X = Anatomical Left, +Y = Superior, +Z = Anterior.
 */
export function buildProceduralUpperAbdomen(
  materials: OrganMaterialSet,
  clippingPlanes: THREE.Plane[],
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
  // 1. PROXIMAL STOMACH & GASTRIC FUNDUS (Translucent anatomical envelope + target band)
  // ---------------------------------------------------------------------------
  const stomachGroup = makeGroup('stomach');
  const stomachMat = materials.createOrganMaterial({
    color: '#D88C84',
    accent: '#A45350',
    seed: 11,
    roughness: 0.45,
    clearcoat: 0.4,
    opacity: 0.36,
    doubleSide: true,
    veinDensity: 0.5,
  });

  // Sculpted J-shaped stomach via smooth variable-radius tube + fundus dome
  const stomachSpine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(73, 150, 89),  // Cardia
    new THREE.Vector3(97, 137, 94),  // Proximal fundus-cardia junction
    new THREE.Vector3(114, 114, 96), // Upper greater curvature / body
    new THREE.Vector3(96, 76, 108),  // Mid-body
    new THREE.Vector3(64, 62, 116),  // Incisura / antrum
    new THREE.Vector3(34, 72, 106),  // Pylorus
  ]);

  const stomachBodyGeo = trackGeo(new THREE.TubeGeometry(stomachSpine, 56, 1, 28, false));
  const stPos = stomachBodyGeo.attributes.position;
  const stTmp = new THREE.Vector3();
  const stCenter = new THREE.Vector3();
  const ringCount = 57;
  const radialVerts = 29;
  const radiiProfile = (u: number) => {
    if (u < 0.14) return 11 + (u / 0.14) * 16; // Cardia widens rapidly
    if (u < 0.42) return 27 + Math.sin(((u - 0.14) / 0.28) * Math.PI) * 9; // Fundus/upper body
    if (u < 0.78) return 26 - ((u - 0.42) / 0.36) * 9; // Mid body tapering
    return 17 - ((u - 0.78) / 0.22) * 8; // Pyloric canal
  };
  for (let i = 0; i < ringCount; i++) {
    const u = i / (ringCount - 1);
    stomachSpine.getPointAt(u, stCenter);
    const rad = radiiProfile(u);
    for (let j = 0; j < radialVerts; j++) {
      const idx = i * radialVerts + j;
      if (idx >= stPos.count) continue;
      stTmp.fromBufferAttribute(stPos, idx).sub(stCenter);
      // Slight anterior-posterior flattening + rugae micro-ripple
      const angle = (j / (radialVerts - 1)) * Math.PI * 2;
      const rugae = 1 + 0.03 * Math.sin(angle * 7 + u * 16);
      stTmp.multiplyScalar(rad * rugae);
      stTmp.z *= 0.86;
      stPos.setXYZ(idx, stCenter.x + stTmp.x, stCenter.y + stTmp.y, stCenter.z + stTmp.z);
    }
  }
  stomachBodyGeo.computeVertexNormals();
  const stomachBodyMesh = new THREE.Mesh(stomachBodyGeo, stomachMat);
  stomachBodyMesh.renderOrder = 3;
  stomachGroup.add(stomachBodyMesh);

  // Superior Gastric Fundus Dome (bulging cleanly above cardia level up to Y≈156)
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

  // Cardia-Fundus Target Ablation Line Band (oblique 4 cm band matching PDF page 3)
  const ablationBandCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(78, 148, 108),
    new THREE.Vector3(96, 144, 114),
    new THREE.Vector3(114, 134, 110),
    new THREE.Vector3(122, 122, 95),
    new THREE.Vector3(112, 122, 78),
    new THREE.Vector3(92, 132, 74),
    new THREE.Vector3(76, 144, 82),
  ], true);
  const ablationBandGeo = trackGeo(new THREE.TubeGeometry(ablationBandCurve, 64, 1.4, 10, true));
  const ablationBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#38BDF8',
      emissive: '#0284C7',
      emissiveIntensity: 0.7,
      roughness: 0.3,
      transparent: true,
      opacity: 0.72,
      clippingPlanes,
    }),
  );
  const ablationBandMesh = new THREE.Mesh(ablationBandGeo, ablationBandMat);
  ablationBandMesh.renderOrder = 4;
  stomachGroup.add(ablationBandMesh);

  // ---------------------------------------------------------------------------
  // 2. ABDOMINAL ESOPHAGUS (<= 50 mm at GEJ)
  // ---------------------------------------------------------------------------
  const esophGroup = makeGroup('esophagus');
  const esophMat = materials.createOrganMaterial({
    color: '#C97C7E',
    accent: '#91484B',
    seed: 22,
    roughness: 0.5,
    clearcoat: 0.3,
    opacity: 0.78,
    veinDensity: 0.35,
  });
  const esophCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(54, 212, 70),
    new THREE.Vector3(58, 186, 76),
    new THREE.Vector3(64, 166, 83), // Hiatus
    new THREE.Vector3(73, 151, 89), // GEJ / Cardia
  ]);
  const esophGeo = trackGeo(new THREE.TubeGeometry(esophCurve, 36, 9.2, 20, false));
  const esophMesh = new THREE.Mesh(esophGeo, esophMat);
  esophMesh.castShadow = true;
  esophGroup.add(esophMesh);

  // ---------------------------------------------------------------------------
  // 3. LEFT HEMIDIAPHRAGM (Superior muscular dome — often direct contact)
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

  // Sculpted bi-domed thoracic diaphragm focusing on the left hemidiaphragm over the fundus
  const diaGeo = trackGeo(new THREE.PlaneGeometry(255, 195, 48, 36));
  diaGeo.rotateX(-Math.PI / 2);
  const dPos = diaGeo.attributes.position;
  for (let i = 0; i < dPos.count; i++) {
    const lx = dPos.getX(i); // -127..+127
    const lz = dPos.getZ(i); // -97..+97
    const worldX = lx + 65;  // spans -62..192
    const worldZ = lz + 85;  // spans -12..182

    // Elliptical thoracic ribcage boundary trimming via vertical skirt drop
    const nx = (worldX - 65) / 132;
    const nz = (worldZ - 85) / 98;
    const r2 = nx * nx + nz * nz;

    // Right dome sits slightly higher (~186 mm over right liver), left dome arches at ~164 mm over fundus
    const rightDome = 36 * Math.exp(-((worldX - 5) ** 2 / 4600 + (worldZ - 86) ** 2 / 4200));
    const leftDome = 24 * Math.exp(-((worldX - 110) ** 2 / 4200 + (worldZ - 88) ** 2 / 3800));
    const skirtDrop = Math.max(0, r2 - 0.52) * 58;
    const y = 143 + rightDome + leftDome - skirtDrop;

    dPos.setXYZ(i, worldX, y, worldZ);
  }
  diaGeo.computeVertexNormals();
  const diaphragmMesh = new THREE.Mesh(diaGeo, diaphragmMat);
  diaphragmMesh.renderOrder = 2;
  diaphragmGroup.add(diaphragmMesh);

  // ---------------------------------------------------------------------------
  // 4. SPLEEN (UMCG bounds: [147.8..195.8, 80.2..156.5, 20.9..70.7])
  // ---------------------------------------------------------------------------
  const spleenGroup = makeGroup('spleen');
  const spleenMat = materials.createOrganMaterial({
    color: '#7E3B6B',
    accent: '#4C1D42',
    seed: 44,
    roughness: 0.34,
    clearcoat: 0.52,
    veinDensity: 0.45,
  });
  const spleenGeo = trackGeo(
    createSculptedOrganGeometry(24, 38, 24.5, (ux, uy, uz, v) => {
      // Concave gastric impression on medial-anterior face (-X, +Z)
      if (ux < 0 && uz > -0.2) {
        v.x += 5.5 * Math.abs(ux) * Math.max(0, uz + 0.3);
      }
      // Subtle splenic notches along anterior border
      v.z += Math.sin(uy * 7.5) * 1.6 * Math.max(0, uz);
      // Slight oblique tilt matching left 9th-11th ribs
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

  // Splenic hilum indentation marker / pedicle
  const hilumCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(142, 108, 62),
    new THREE.Vector3(154, 114, 56),
  ]);
  const hilumGeo = trackGeo(new THREE.TubeGeometry(hilumCurve, 12, 4.2, 10, false));
  const hilumMesh = new THREE.Mesh(hilumGeo, spleenMat);
  spleenGroup.add(hilumMesh);

  // ---------------------------------------------------------------------------
  // 5. PANCREAS (UMCG bounds: [12.4..156.1, 27.8..118.1, 44.5..121.6])
  // ---------------------------------------------------------------------------
  const pancreasGroup = makeGroup('pancreas');
  const pancreasMat = materials.createOrganMaterial({
    color: '#D9A45B',
    accent: '#A97230',
    seed: 55,
    roughness: 0.62,
    clearcoat: 0.14,
    veinDensity: 0.9,
  });
  const pancCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(24, 52, 92),  // Head (duodenal C-loop)
    new THREE.Vector3(48, 70, 96),  // Neck
    new THREE.Vector3(82, 86, 84),  // Body anterior to aorta
    new THREE.Vector3(116, 98, 74), // Distal body
    new THREE.Vector3(144, 108, 62), // Tail approaching splenic hilum (<= 5 cm of fundus)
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
      pTmp.z *= 0.72; // Retroperitoneal flattening
      pPos.setXYZ(idx, pCenter.x + pTmp.x, pCenter.y + pTmp.y, pCenter.z + pTmp.z);
    }
  }
  pancGeo.computeVertexNormals();
  const pancreasMesh = new THREE.Mesh(pancGeo, pancreasMat);
  pancreasMesh.castShadow = true;
  pancreasMesh.receiveShadow = true;
  pancreasGroup.add(pancreasMesh);

  // ---------------------------------------------------------------------------
  // 6. LEFT KIDNEY (UMCG bounds: [108.3..178.7, 20.8..121.1, -25.0..48.7])
  // ---------------------------------------------------------------------------
  const kidneyLGroup = makeGroup('kidney_l');
  const kidneyMat = materials.createOrganMaterial({
    color: '#9E4B45',
    accent: '#632824',
    seed: 66,
    roughness: 0.38,
    clearcoat: 0.45,
    veinDensity: 0.4,
  });
  const kidneyLGeo = trackGeo(
    createSculptedOrganGeometry(31, 49, 25, (ux, uy, uz, v) => {
      // Bean-shaped medial hilum indentation (-X side for left kidney)
      const hilum = Math.exp(-(uy * uy) / 0.22) * Math.max(0, -ux);
      v.x += hilum * 14;
      // Curve upper pole slightly medial & anterior
      v.x -= uy * 5;
      v.z += uy * 4;
    }),
  );
  const kidneyLMesh = new THREE.Mesh(kidneyLGeo, kidneyMat);
  kidneyLMesh.position.set(140, 72, 18);
  kidneyLMesh.castShadow = true;
  kidneyLMesh.receiveShadow = true;
  kidneyLGroup.add(kidneyLMesh);

  // Left suprarenal (adrenal) cap atop upper pole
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
  });
  const adrenalL = new THREE.Mesh(adrenalGeo, adrenalMat);
  adrenalL.position.set(126, 118, 24);
  kidneyLGroup.add(adrenalL);

  // ---------------------------------------------------------------------------
  // 7. LIVER — RIGHT LOBE + DYNAMIC VARIABLE LEFT LOBE (Normal > 50mm vs Enlarged <= 50mm)
  //    UMCG bounds: [-86.4..158.9, 26.2..176.5, -12.6..184.6]
  // ---------------------------------------------------------------------------
  const liverGroup = makeGroup('liver');
  const liverMat = materials.createOrganMaterial({
    color: '#8C3330',
    accent: '#591B1A',
    seed: 77,
    roughness: 0.3,
    clearcoat: 0.58,
    opacity: 0.78,
    veinDensity: 0.35,
  });

  // Main Right & Central Hepatic Lobe
  const rightLiverGeo = trackGeo(
    createSculptedOrganGeometry(66, 62, 62, (ux, uy, uz, v) => {
      // Wedge taper toward inferior-anterior margin and smooth diaphragmatic dome superiorly
      if (uy < 0) {
        v.z += uy * 12;
        v.x -= uy * 10;
      }
      if (ux > 0.3) {
        v.y *= 1 - (ux - 0.3) * 0.45;
      }
      // Slight renal/visceral concavity posteriorly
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

  // Variable Left Hepatic Lobe (pivoted near falciform ligament at X ≈ 18)
  // At liverEnlargement = 0: tip ends near X ≈ 46 mm (distance to balloon > 50 mm)
  // At liverEnlargement = 1: elongates across anterior cardia/fundus to X ≈ 108 mm (distance <= 15 mm!)
  const leftLiverPivot = new THREE.Group();
  leftLiverPivot.position.set(16, 136, 128);
  const leftLiverGeo = trackGeo(
    createSculptedOrganGeometry(34, 24, 24, (ux, uy, uz, v) => {
      // Triangular wedge tapering smoothly toward +X tip
      const taper = THREE.MathUtils.clamp(1 - (ux + 0.3) * 0.48, 0.25, 1.1);
      v.y *= taper;
      v.z *= 0.85 * taper;
      // Slight anterior curve over lesser curvature / cardia
      v.z -= Math.max(0, ux) * 6;
    }),
  );
  // Shift geometry so pivot is at the right/medial base (X = 0) and lobe extends along +X
  leftLiverGeo.translate(16, 0, 0);
  const leftLiverMesh = new THREE.Mesh(leftLiverGeo, liverMat);
  leftLiverMesh.castShadow = true;
  leftLiverMesh.receiveShadow = true;
  leftLiverPivot.add(leftLiverMesh);
  liverGroup.add(leftLiverPivot);

  const setLiverEnlargement = (factor: number) => {
    const f = THREE.MathUtils.clamp(factor, 0, 1);
    // Normal (f=0): compact left lobe reaching X ≈ 44 mm -> > 50 mm from fundus balloon
    // Enlarged (f=1): hypertrophic left lobe sweeping leftward & slightly posterior-anterior over fundus
    leftLiverPivot.scale.set(0.58 + f * 1.38, 0.82 + f * 0.48, 0.82 + f * 0.42);
    leftLiverPivot.position.set(14 + f * 6, 136 + f * 4, 132 - f * 7);
    leftLiverPivot.rotation.set(0, f * 0.14, -f * 0.06);
    leftLiverPivot.updateMatrixWorld(true);
  };
  setLiverEnlargement(0);

  // ---------------------------------------------------------------------------
  // 8. TARGET NERVES: ANTERIOR (LEFT) & POSTERIOR VAGAL TRUNKS
  // ---------------------------------------------------------------------------
  const buildNerveGroup = (
    id: OrganId,
    colorHex: string,
    emissiveHex: string,
    trunks: THREE.Vector3[][],
    radius: number,
  ) => {
    const g = makeGroup(id);
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: emissiveHex,
        emissiveIntensity: 0.38,
        roughness: 0.35,
        metalness: 0.05,
        clippingPlanes,
      }),
    );
    trunks.forEach((pts, idx) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const r = idx === 0 ? radius : radius * 0.72;
      const geo = trackGeo(new THREE.TubeGeometry(curve, 36, r, 10, false));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 5;
      g.add(mesh);
    });
    return g;
  };

  // Left (Anterior) Vagal Trunk: courses down anterior distal esophagus onto anterior cardia-fundus (2-3.5 mm from optimal balloon)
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
        new THREE.Vector3(102, 133, 118.2), // ~2.2 mm from optimal 40x40 balloon outer surface!
        new THREE.Vector3(96, 114, 118),
        new THREE.Vector3(82, 92, 122),
      ],
      // Anterior gastric fundic branch
      [
        new THREE.Vector3(76, 154, 101),
        new THREE.Vector3(98, 152, 110),
        new THREE.Vector3(114, 142, 108),
      ],
      // Hepatic branch
      [
        new THREE.Vector3(76, 154, 101),
        new THREE.Vector3(62, 138, 106),
        new THREE.Vector3(46, 126, 110),
      ],
    ],
    1.55,
  );

  // Posterior Vagal Trunk: courses along posterior distal esophagus onto posterior fundus (2.8-4 mm from optimal balloon)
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
        new THREE.Vector3(101, 131, 72.8), // ~3.2 mm from optimal 40x40 balloon outer surface!
        new THREE.Vector3(92, 112, 74),
        new THREE.Vector3(76, 96, 66),
      ],
      // Posterior fundic ("criminal nerve of Grassi") branch
      [
        new THREE.Vector3(75, 152, 78),
        new THREE.Vector3(96, 148, 76),
        new THREE.Vector3(115, 138, 76),
      ],
    ],
    1.5,
  );

  // ---------------------------------------------------------------------------
  // 9. OFF-TARGET DANGER NERVES: LEFT PHRENIC NERVE & CELIAC PLEXUS
  // ---------------------------------------------------------------------------
  // Left Phrenic Nerve: descends laterally to pericardium and branches on superior surface of left hemidiaphragm
  buildNerveGroup(
    'phrenic_l',
    '#FB7185',
    '#881337',
    [
      [
        new THREE.Vector3(98, 224, 96),
        new THREE.Vector3(106, 196, 98),
        new THREE.Vector3(102, 173, 94), // Pierces left hemidiaphragm dome (~15 mm above optimal balloon)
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
  );

  // Celiac Plexus: deep posterior autonomic ganglia wrapping celiac trunk (35-50 mm deep posterior)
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
        new THREE.Vector3(84, 112, 66), // Fundic sympathetic twig approaching <= 50 mm
      ],
      [
        new THREE.Vector3(64, 102, 60),
        new THREE.Vector3(48, 96, 56),
        new THREE.Vector3(44, 82, 52),
      ],
    ],
    1.3,
  );
  // Paired celiac ganglion nodes
  const ganglionGeo = trackGeo(new THREE.SphereGeometry(4.2, 14, 12));
  const ganglionMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#F97316',
      emissive: '#9A3412',
      emissiveIntensity: 0.45,
      roughness: 0.4,
      clippingPlanes,
    }),
  );
  const gangL = new THREE.Mesh(ganglionGeo, ganglionMat);
  gangL.position.set(66, 102, 58);
  const gangR = new THREE.Mesh(ganglionGeo, ganglionMat);
  gangR.position.set(50, 100, 54);
  celiacGroup.add(gangL, gangR);

  // ---------------------------------------------------------------------------
  // 10. REFERENCE ORIENTATION STRUCTURES: VESSELS, GALLBLADDER, KIDNEY_R, HEART
  // ---------------------------------------------------------------------------
  const vesselsGroup = makeGroup('vessels');
  const arteryMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#B91C1C',
      roughness: 0.36,
      clearcoat: 0.4,
      clippingPlanes,
    }),
  );
  const veinMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#2563EB',
      roughness: 0.4,
      clearcoat: 0.35,
      clippingPlanes,
    }),
  );

  // Abdominal Aorta
  const aortaCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(56, 205, 42),
    new THREE.Vector3(58, 152, 44),
    new THREE.Vector3(58, 102, 46),
    new THREE.Vector3(56, 40, 48),
  ]);
  vesselsGroup.add(new THREE.Mesh(trackGeo(new THREE.TubeGeometry(aortaCurve, 32, 9.5, 16, false)), arteryMat));

  // Celiac trunk -> Splenic artery (tortuous along superior pancreas) + Left gastric artery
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

  // Inferior Vena Cava & Portal Vein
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

  // Gallbladder tucked beneath right hepatic lobe
  const gbGroup = makeGroup('gallbladder');
  const gbMat = materials.createOrganMaterial({
    color: '#4E7D4E',
    accent: '#2D5231',
    seed: 88,
    roughness: 0.35,
    clearcoat: 0.5,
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

  // Right Kidney (UMCG bounds: [-39..24.7, 7.4..107.8, -23.7..44.0])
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

  // Heart (UMCG bounds: [2.7..122.7, 150.3..310.5, 40.9..169.4])
  const heartGroup = makeGroup('heart');
  const heartMat = materials.createOrganMaterial({
    color: '#9F3642',
    accent: '#6E1E28',
    seed: 99,
    roughness: 0.36,
    clearcoat: 0.45,
    opacity: 0.35,
  });
  const heartGeo = trackGeo(
    createSculptedOrganGeometry(48, 56, 44, (ux, uy, uz, v) => {
      // Cardiac apex pointing inferior-left-anterior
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

  // Dynamic risk tinting: subtly illuminates off-target danger structures or ablated vagal trunks
  const updateOrganRiskVisuals = (
    riskMap: Partial<Record<OrganId, { zone: string; tempC: number }>>,
  ) => {
    const applyEmissive = (group: THREE.Group, hex: string, intensity: number) => {
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = (obj as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (m && 'emissive' in m && m.emissive) {
            m.emissive.set(hex);
            m.emissiveIntensity = intensity;
          }
        }
      });
    };

    (Object.keys(organGroups) as OrganId[]).forEach((id) => {
      const group = organGroups[id];
      const info = riskMap[id];
      if (!info) return;

      if (id === 'vagus_anterior' || id === 'vagus_posterior') {
        if (info.zone === 'target_ablated') {
          applyEmissive(group, '#38BDF8', 0.95); // Frozen cryo-cyan target success!
        } else if (info.zone === 'target_cooling') {
          applyEmissive(group, '#0EA5E9', 0.5);
        } else {
          applyEmissive(group, '#854D0E', 0.32);
        }
      } else if (id !== 'stomach' && id !== 'vessels' && id !== 'gallbladder' && id !== 'kidney_r' && id !== 'heart') {
        if (info.zone === 'danger') {
          applyEmissive(group, '#F43F5E', 0.55);
        } else if (info.zone === 'caution') {
          applyEmissive(group, '#F59E0B', 0.24);
        } else {
          applyEmissive(group, '#000000', 0.0);
        }
      }
    });
  };

  const dispose = () => {
    geometriesToDispose.forEach((g) => g.dispose());
    extraMaterialsToDispose.forEach((m) => m.dispose());
  };

  return {
    root,
    organGroups,
    setLiverEnlargement,
    updateOrganRiskVisuals,
    dispose,
  };
}
