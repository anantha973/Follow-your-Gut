import * as THREE from 'three';
import type { IsothermRadiiMm } from '../types/clinical';
import type { OrganMaterialSet } from './proceduralMaterials';
import {
  CATHETER_SPECS,
  getAnchorSemiAxesMm,
  getCryoSemiAxesMm,
  SHAFT_NODE_COUNT,
  type SolvedCatheterPhysics,
} from '../engine/endoscopicPhysics';

export interface CryoCatheterHandles {
  root: THREE.Group;
  customModelSlot: THREE.Group;
  proceduralParts: THREE.Group;
  shaftMesh: THREE.Mesh;
  updateFromPhysics: (
    solved: SolvedCatheterPhysics,
    isotherms: IsothermRadiiMm,
    showIsotherms: boolean,
    freezeTimeSec: number,
  ) => void;
  getBalloonSemiAxesMm: (inflationPct: number) => THREE.Vector3;
  getAnchorSemiAxesMm: (anchorInflationPct: number) => THREE.Vector3;
  dispose: () => void;
}

/**
 * Procedural braided endoscopic catheter shaft texture with calibrated 10 mm
 * white depth hash bands so clinicians clearly see the tube sliding in/out of the esophagus.
 */
function createEndoscopeShaftTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Dark matte braided polymer base
    ctx.fillStyle = '#252C37';
    ctx.fillRect(0, 0, w, h);

    // Subtle helical polymer braid weave
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1.5;
    for (let y = -w; y < h + w; y += 10) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y + w * 0.55);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(w, y);
      ctx.lineTo(0, y + w * 0.55);
      ctx.stroke();
    }

    // Crisp calibrated endoscopic depth marker band (repeats every 10 mm along arc length)
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.fillRect(0, 12, w, 12);
    // Fine 5 mm secondary tick
    ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
    ctx.fillRect(0, 138, w, 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pre-allocated twist-free Bishop parallel-transport tube geometry updater
 * (zero per-frame geometry allocation or GC pressure).
 */
interface DynamicShaftBuffer {
  geometry: THREE.BufferGeometry;
  update: (points: THREE.Vector3[], radiusMm: number) => void;
}

function createDynamicShaftBuffer(
  nodeCount: number,
  radialSegments = 14,
): DynamicShaftBuffer {
  const ringVerts = radialSegments + 1;
  const vertCount = nodeCount * ringVerts;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const indices: number[] = [];
  for (let i = 0; i < nodeCount - 1; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  const normAttr = new THREE.BufferAttribute(normals, 3);
  const uvAttr = new THREE.BufferAttribute(uvs, 2);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  normAttr.setUsage(THREE.DynamicDrawUsage);
  uvAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', normAttr);
  geometry.setAttribute('uv', uvAttr);
  geometry.setIndex(indices);

  // Reusable math scratchpad (zero GC)
  const tangents = Array.from({ length: nodeCount }, () => new THREE.Vector3());
  const prevNormal = new THREE.Vector3();
  const currNormal = new THREE.Vector3();
  const currBinormal = new THREE.Vector3();
  const rotAxis = new THREE.Vector3();
  const stepQuat = new THREE.Quaternion();
  const cosTable = new Float32Array(ringVerts);
  const sinTable = new Float32Array(ringVerts);
  for (let j = 0; j < ringVerts; j++) {
    const angle = (j / radialSegments) * Math.PI * 2;
    cosTable[j] = Math.cos(angle);
    sinTable[j] = Math.sin(angle);
  }

  const update = (points: THREE.Vector3[], radiusMm: number) => {
    const n = Math.min(nodeCount, points.length);
    if (n < 2) return;

    // 1. Compute smoothed unit tangents along shaft chain
    for (let i = 0; i < n; i++) {
      if (i === 0) {
        tangents[i].subVectors(points[1], points[0]);
      } else if (i === n - 1) {
        tangents[i].subVectors(points[n - 1], points[n - 2]);
      } else {
        tangents[i].subVectors(points[i + 1], points[i - 1]);
      }
      if (tangents[i].lengthSq() < 1e-8) {
        tangents[i].set(0, -1, 0);
      } else {
        tangents[i].normalize();
      }
    }

    // 2. Initial orthogonal normal at upper esophageal entry
    const t0 = tangents[0];
    if (Math.abs(t0.x) < 0.85) prevNormal.set(1, 0, 0);
    else prevNormal.set(0, 0, 1);
    prevNormal.addScaledVector(t0, -prevNormal.dot(t0)).normalize();

    // 3. Measure total arc length from distal collar backward so depth markers
    //    physically travel WITH the catheter tube as it slides in and out!
    let totalLen = 0;
    const cumLen = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      totalLen += points[i].distanceTo(points[i - 1]);
      cumLen[i] = totalLen;
    }

    for (let i = 0; i < n; i++) {
      if (i === 0) {
        currNormal.copy(prevNormal);
      } else {
        rotAxis.crossVectors(tangents[i - 1], tangents[i]);
        const sinLen = rotAxis.length();
        if (sinLen > 1e-6) {
          rotAxis.divideScalar(sinLen);
          const dot = THREE.MathUtils.clamp(tangents[i - 1].dot(tangents[i]), -1, 1);
          stepQuat.setFromAxisAngle(rotAxis, Math.acos(dot));
          currNormal.copy(prevNormal).applyQuaternion(stepQuat);
          // Re-orthogonalize against tangent
          currNormal.addScaledVector(tangents[i], -currNormal.dot(tangents[i])).normalize();
        } else {
          currNormal.copy(prevNormal);
        }
        prevNormal.copy(currNormal);
      }

      currBinormal.crossVectors(tangents[i], currNormal).normalize();

      const p = points[i];
      // Distance from distal collar (1 repeat = 10 mm calibrated depth markings!)
      const distFromCollarMm = totalLen - cumLen[i];
      const vCoord = distFromCollarMm / 10.0;

      for (let j = 0; j < ringVerts; j++) {
        const c = cosTable[j];
        const s = sinTable[j];
        const nx = currNormal.x * c + currBinormal.x * s;
        const ny = currNormal.y * c + currBinormal.y * s;
        const nz = currNormal.z * c + currBinormal.z * s;

        const idx = i * ringVerts + j;
        const v3 = idx * 3;
        positions[v3] = p.x + nx * radiusMm;
        positions[v3 + 1] = p.y + ny * radiusMm;
        positions[v3 + 2] = p.z + nz * radiusMm;

        normals[v3] = nx;
        normals[v3 + 1] = ny;
        normals[v3 + 2] = nz;

        const v2 = idx * 2;
        uvs[v2] = j / radialSegments;
        uvs[v2 + 1] = vCoord;
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    geometry.computeBoundingSphere();
  };

  return { geometry, update };
}

/**
 * Helper that builds a unit-sphere geometry with cached base unit normals/positions
 * so we can apply smooth oblate ellipsoid scaling + compliant elastic wall contact
 * flattening cleanly in-place with zero allocations.
 */
interface CompliantBalloonMesh {
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  updateShape: (semiAxes: THREE.Vector3, contactLocal: THREE.Vector3) => void;
}

function createCompliantBalloonMesh(
  material: THREE.Material,
  widthSegs: number,
  heightSegs: number,
): CompliantBalloonMesh {
  const geometry = new THREE.SphereGeometry(1, widthSegs, heightSegs);
  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  posAttr.setUsage(THREE.DynamicDrawUsage);

  const unitCoords = new Float32Array(posAttr.array.length);
  unitCoords.set(posAttr.array as Float32Array);

  const mesh = new THREE.Mesh(geometry, material);

  let lastRx = -1;
  let lastRy = -1;
  let lastCx = 999;
  let lastCy = 999;
  let lastCz = 999;

  const updateShape = (semiAxes: THREE.Vector3, contactLocal: THREE.Vector3) => {
    const rx = semiAxes.x;
    const ry = semiAxes.y;
    const rz = semiAxes.z;
    const cx = contactLocal.x;
    const cy = contactLocal.y;
    const cz = contactLocal.z;

    if (
      Math.abs(rx - lastRx) < 0.02 &&
      Math.abs(ry - lastRy) < 0.02 &&
      Math.abs(cx - lastCx) < 0.02 &&
      Math.abs(cy - lastCy) < 0.02 &&
      Math.abs(cz - lastCz) < 0.02
    ) {
      return;
    }
    lastRx = rx;
    lastRy = ry;
    lastCx = cx;
    lastCy = cy;
    lastCz = cz;

    const contactMag = Math.sqrt(cx * cx + cy * cy + cz * cz);
    const hasContact = contactMag > 0.08;
    // Outward direction toward contacting wall is -contactLocal (since contactLocal points inward)
    const wx = hasContact ? -cx / contactMag : 0;
    const wy = hasContact ? -cy / contactMag : 0;
    const wz = hasContact ? -cz / contactMag : 0;

    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const ux = unitCoords[i];
      const uy = unitCoords[i + 1];
      const uz = unitCoords[i + 2];

      // Subtle authentic pillowed pole shoulder on oblate cryo-balloon
      const poleFlatten = 1 - 0.04 * (uy * uy * uy * uy);
      let x = ux * rx;
      let y = uy * ry * poleFlatten;
      let z = uz * rz;

      // Compliant elastic flattening where balloon apposes gastric mucosa wall
      if (hasContact) {
        const align = ux * wx + uy * wy + uz * wz;
        if (align > 0.2) {
          const patch = (align - 0.2) / 0.8;
          const indent = patch * patch * Math.min(contactMag, 2.4);
          x -= wx * indent;
          y -= wy * indent;
          z -= wz * indent;
        }
      }

      arr[i] = x;
      arr[i + 1] = y;
      arr[i + 2] = z;
    }

    posAttr.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  };

  return { mesh, geometry, updateShape };
}

/**
 * Multi-part procedural Dual-Balloon Sedivention Blizzard Cryocatheter:
 *  1. Distal 40 x 24 mm oblate ellipsoid cryo-balloon (equatorial 40 mm diameter perpendicular to shaft)
 *  2. 12 mm rigid inter-balloon shaft bridge with radiopaque titanium marker bands
 *  3. Proximal 22 x 18 mm oval-oblate cardia-anchoring balloon (seats against inner stomach entrance)
 *  4. Internal cryogen diffuser lumen & cooling spray micro-ports
 *  5. Atraumatic rounded distal polymer tip cap
 *  6. Dynamic oblate thermal isotherm shells (-40 C, -20 C, 0 C)
 *  7. Lumen-bounded flexible braided endoscopic shaft with 10 mm depth bands
 */
export function buildBlizzardCryocatheter(
  materials: OrganMaterialSet,
  isSoftwareGl: boolean,
): CryoCatheterHandles {
  const root = new THREE.Group();
  root.name = 'BlizzardDualBalloonCryocatheter';

  const proceduralParts = new THREE.Group();
  proceduralParts.name = 'ProceduralCatheterParts';
  root.add(proceduralParts);

  const customModelSlot = new THREE.Group();
  customModelSlot.name = 'CustomCatheterSlot';
  customModelSlot.visible = false;
  root.add(customModelSlot);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const anchorY = CATHETER_SPECS.anchorCenterOffsetYMm; // +33 mm
  const collarY = CATHETER_SPECS.shaftCollarOffsetYMm; // +44 mm

  // Shared medical-grade PBR materials (varied roughness & metalness across adjacent parts)
  const titaniumMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#CBD5E1',
      metalness: 0.9,
      roughness: 0.2,
      clearcoat: 0.35,
    }),
  );

  const darkPolymerMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#2A3342',
      metalness: 0.14,
      roughness: 0.48,
      clearcoat: 0.35,
    }),
  );

  const markerBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#329FB5',
      emissive: '#0E7490',
      emissiveIntensity: 0.45,
      metalness: 0.35,
      roughness: 0.24,
    }),
  );

  const platinumBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#E2E8F0',
      metalness: 0.95,
      roughness: 0.14,
    }),
  );

  // -------------------------------------------------------------------------
  // 1. CONTINUOUS INTERNAL CATHETER CORE + 12 mm INTER-BALLOON BRIDGE
  // -------------------------------------------------------------------------
  // Runs from distal tip (-13 mm) through main cryo-balloon (0), 12 mm gap (+12..+24),
  // through proximal anchor balloon (+33), up to proximal shaft collar (+44.5 mm)
  const coreLength = collarY + 13.5;
  const innerCore = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(2.15, 2.15, coreLength, 20)),
    titaniumMat,
  );
  innerCore.position.set(0, (collarY - 13.5) * 0.5, 0);
  proceduralParts.add(innerCore);

  // Braided dark polymer sleeve along the visible 12 mm inter-balloon shaft gap (+12..+24 mm)
  const bridgeSleeve = new THREE.Mesh(
    trackGeo(
      new THREE.CylinderGeometry(
        2.75,
        2.75,
        CATHETER_SPECS.interBalloonGapMm + 1.2,
        20,
      ),
    ),
    darkPolymerMat,
  );
  bridgeSleeve.position.set(0, 18.0, 0);
  proceduralParts.add(bridgeSleeve);

  // Radiopaque platinum & cyan collar rings flanking both balloons
  const ringPositions = [
    { y: -12.2, r: 3.1, mat: platinumBandMat },
    { y: 12.2, r: 3.1, mat: markerBandMat }, // distal edge of 12 mm gap
    { y: 18.0, r: 2.95, mat: platinumBandMat }, // midpoint of 12 mm gap
    { y: 23.8, r: 3.1, mat: markerBandMat }, // proximal edge of 12 mm gap
    { y: 42.2, r: 3.25, mat: platinumBandMat }, // proximal pole of anchor balloon
  ];
  for (const cfg of ringPositions) {
    const ring = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(cfg.r, 0.42, 10, 28)),
      cfg.mat,
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, cfg.y, 0);
    proceduralParts.add(ring);
  }

  // Proximal brushed titanium transition collar where flexible endoscope shaft attaches
  const proximalCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(2.85, 3.35, 5.2, 24)),
    titaniumMat,
  );
  proximalCollar.position.set(0, collarY - 1.2, 0);
  proceduralParts.add(proximalCollar);

  // -------------------------------------------------------------------------
  // 2. INTERNAL CRYOGEN DIFFUSER NOZZLES (inside distal 40x24 mm cryo-balloon)
  // -------------------------------------------------------------------------
  const diffuserPortMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#38BDF8',
      emissive: '#38BDF8',
      emissiveIntensity: 0.75,
      roughness: 0.2,
    }),
  );
  for (const y of [-5.5, 0, 5.5]) {
    const portRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.45, 0.36, 8, 22)),
      diffuserPortMat,
    );
    portRing.rotation.x = Math.PI / 2;
    portRing.position.set(0, y, 0);
    proceduralParts.add(portRing);
  }

  // -------------------------------------------------------------------------
  // 3. DISTAL ATRAUMATIC ROUNDED POLYMER TIP CAP
  // -------------------------------------------------------------------------
  const tipMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#E2E8F0',
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 0.85,
    }),
  );
  const distalTip = new THREE.Mesh(
    trackGeo(new THREE.CapsuleGeometry(2.55, 3.8, 10, 20)),
    tipMat,
  );
  distalTip.position.set(0, CATHETER_SPECS.distalTipOffsetYMm, 0);
  proceduralParts.add(distalTip);

  // -------------------------------------------------------------------------
  // 4. DISTAL OBLATE ELLIPSOID CRYO-BALLOON (40 mm diameter x 24 mm height)
  //    Longer 40 mm equatorial diameter is perpendicular to the catheter shaft!
  // -------------------------------------------------------------------------
  const frostBump = materials.createFrostBumpTexture();
  const cryoBalloonMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#6BCBE8',
      emissive: '#0E7490',
      emissiveIntensity: 0.26,
      roughness: 0.22,
      metalness: 0.04,
      clearcoat: 0.88,
      clearcoatRoughness: 0.16,
      bumpMap: frostBump,
      bumpScale: 0.42,
      transparent: true,
      opacity: isSoftwareGl ? 0.58 : 0.66,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const cryoBalloon = createCompliantBalloonMesh(cryoBalloonMat, 48, 34);
  geos.push(cryoBalloon.geometry);
  cryoBalloon.mesh.name = 'DistalCryoBalloon';
  cryoBalloon.mesh.renderOrder = 6;
  proceduralParts.add(cryoBalloon.mesh);

  // Crisp equatorial calibration band highlighting the 40 mm perpendicular freezing rim
  const equatorRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#BAE6FD',
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    }),
  );
  const cryoEquatorRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.005, 0.015, 8, 56)),
    equatorRingMat,
  );
  cryoEquatorRing.rotation.x = Math.PI / 2;
  cryoEquatorRing.renderOrder = 7;
  proceduralParts.add(cryoEquatorRing);

  // Subtle meridian ring to make oblate aspect ratio unmistakably readable from any camera angle
  const cryoMeridianMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#93C5FD',
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    }),
  );
  const cryoMeridianRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.004, 0.01, 8, 56)),
    cryoMeridianMat,
  );
  cryoMeridianRing.renderOrder = 7;
  proceduralParts.add(cryoMeridianRing);

  // -------------------------------------------------------------------------
  // 5. PROXIMAL CARDIA-ANCHORING BALLOON (22 mm diameter x 18 mm height)
  //    Oval-oblate ellipsoid (less flat than main balloon), warm-silicone tint
  //    to visually distinguish mechanical GEJ anchor from cryo-ablation balloon
  // -------------------------------------------------------------------------
  const anchorBalloonMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#D8C7A8',
      emissive: '#8A6B3E',
      emissiveIntensity: 0.12,
      roughness: 0.3,
      metalness: 0.02,
      clearcoat: 0.72,
      clearcoatRoughness: 0.22,
      transparent: true,
      opacity: isSoftwareGl ? 0.62 : 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const anchorBalloon = createCompliantBalloonMesh(anchorBalloonMat, 36, 26);
  geos.push(anchorBalloon.geometry);
  anchorBalloon.mesh.name = 'ProximalAnchorBalloon';
  anchorBalloon.mesh.position.set(0, anchorY, 0);
  anchorBalloon.mesh.renderOrder = 6;
  proceduralParts.add(anchorBalloon.mesh);

  const anchorEquatorMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#F3E5C8',
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }),
  );
  const anchorEquatorRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.008, 0.02, 8, 44)),
    anchorEquatorMat,
  );
  anchorEquatorRing.rotation.x = Math.PI / 2;
  anchorEquatorRing.position.set(0, anchorY, 0);
  anchorEquatorRing.renderOrder = 7;
  proceduralParts.add(anchorEquatorRing);

  // -------------------------------------------------------------------------
  // 6. DYNAMIC OBLATE CRYO-THERMAL ISOTHERM SHELLS (-40 C, -20 C, 0 C)
  // -------------------------------------------------------------------------
  const isoGeo = trackGeo(new THREE.SphereGeometry(1, 36, 24));

  const isoNeg40Mat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#0E7490',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
  );
  const isoNeg40Mesh = new THREE.Mesh(isoGeo, isoNeg40Mat);
  isoNeg40Mesh.renderOrder = 8;
  root.add(isoNeg40Mesh);

  const isoNeg20Mat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#329FB5',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
  );
  const isoNeg20Mesh = new THREE.Mesh(isoGeo, isoNeg20Mat);
  isoNeg20Mesh.renderOrder = 9;
  root.add(isoNeg20Mesh);

  const iso0Mat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#E0F2FE',
      transparent: true,
      opacity: 0.14,
      wireframe: true,
      depthWrite: false,
    }),
  );
  const iso0Mesh = new THREE.Mesh(isoGeo, iso0Mat);
  iso0Mesh.renderOrder = 10;
  root.add(iso0Mesh);

  // -------------------------------------------------------------------------
  // 7. FLEXIBLE LUMEN-BOUNDED ENDOSCOPIC SHAFT (Zero-Allocation Bishop Frame)
  // -------------------------------------------------------------------------
  const shaftTex = createEndoscopeShaftTexture();
  texs.push(shaftTex);

  const shaftMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      map: shaftTex,
      color: '#E2E8F0',
      roughness: 0.42,
      metalness: 0.18,
      clearcoat: 0.35,
      clearcoatRoughness: 0.3,
    }),
  );
  const dynamicShaft = createDynamicShaftBuffer(SHAFT_NODE_COUNT, 14);
  geos.push(dynamicShaft.geometry);

  const shaftMesh = new THREE.Mesh(dynamicShaft.geometry, shaftMat);
  shaftMesh.name = 'EndoscopicCatheterShaft';
  shaftMesh.castShadow = true;
  shaftMesh.receiveShadow = true;
  shaftMesh.frustumCulled = false;

  // -------------------------------------------------------------------------
  // UPDATE FROM PHYSICS SOLVER
  // -------------------------------------------------------------------------
  const _colorCool = new THREE.Color('#38BDF8');
  const _colorFrost = new THREE.Color('#CFEFFF');
  const _colorAnchorIdle = new THREE.Color('#D8C7A8');
  const _colorAnchorLocked = new THREE.Color('#E5B869');

  const updateFromPhysics = (
    solved: SolvedCatheterPhysics,
    isotherms: IsothermRadiiMm,
    showIsotherms: boolean,
    freezeTimeSec: number,
  ) => {
    // 1. Update catheter root transform to physics-solved lumen-safe pose
    root.position.copy(solved.cryoCenter);
    root.quaternion.copy(solved.quaternion);
    root.updateMatrixWorld(true);

    // 2. Update distal oblate cryo-balloon + compliant wall apposition deformation
    const axes = solved.cryoSemiAxes;
    cryoBalloon.updateShape(axes, solved.cryoContactLocal);
    cryoEquatorRing.scale.set(axes.x, axes.z, axes.y);
    cryoMeridianRing.scale.set(axes.x, axes.y, axes.z);

    // 3. Update proximal cardia-anchoring balloon + visual lock highlight when anchored at GEJ
    const aAxes = solved.anchorSemiAxes;
    anchorBalloon.updateShape(aAxes, solved.anchorContactLocal);
    anchorEquatorRing.scale.set(aAxes.x, aAxes.z, aAxes.y);

    const isAnchored = solved.feedback.anchorStatus === 'anchored_at_cardia';
    anchorBalloonMat.color.copy(isAnchored ? _colorAnchorLocked : _colorAnchorIdle);
    anchorBalloonMat.emissiveIntensity = isAnchored ? 0.22 : 0.1;

    // 4. Visual frost intensification as freeze advances 0 -> 360 s
    const effCryoPct = solved.feedback.cryoEffectiveInflationPct;
    const freezeFactor = THREE.MathUtils.clamp(freezeTimeSec / 180, 0, 1);
    cryoBalloonMat.color.copy(_colorCool).lerp(_colorFrost, freezeFactor * 0.65);
    cryoBalloonMat.emissiveIntensity = 0.16 + freezeFactor * 0.42;
    diffuserPortMat.emissiveIntensity = 0.3 + freezeFactor * 0.95;

    // 5. Concentric oblate thermal isotherm shells
    const showIso = showIsotherms && effCryoPct >= 15 && freezeTimeSec > 2;

    isoNeg40Mesh.visible = showIso && isotherms.rNeg40C > 0.2;
    if (isoNeg40Mesh.visible) {
      isoNeg40Mesh.scale.set(
        axes.x + isotherms.rNeg40C,
        axes.y + isotherms.rNeg40C,
        axes.z + isotherms.rNeg40C,
      );
    }

    isoNeg20Mesh.visible = showIso && isotherms.rNeg20C > 0.3;
    if (isoNeg20Mesh.visible) {
      isoNeg20Mesh.scale.set(
        axes.x + isotherms.rNeg20C,
        axes.y + isotherms.rNeg20C,
        axes.z + isotherms.rNeg20C,
      );
    }

    iso0Mesh.visible = showIso && isotherms.r0C > 0.4;
    if (iso0Mesh.visible) {
      iso0Mesh.scale.set(
        axes.x + isotherms.r0C,
        axes.y + isotherms.r0C,
        axes.z + isotherms.r0C,
      );
    }

    // 6. Update zero-allocation lumen-bounded endoscopic shaft tube
    dynamicShaft.update(solved.shaftPoints, CATHETER_SPECS.shaftRadiusMm);
  };

  const dispose = () => {
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    texs.forEach((t) => t.dispose());
  };

  return {
    root,
    customModelSlot,
    proceduralParts,
    shaftMesh,
    updateFromPhysics,
    getBalloonSemiAxesMm: (pct) => getCryoSemiAxesMm(pct),
    getAnchorSemiAxesMm: (pct) => getAnchorSemiAxesMm(pct),
    dispose,
  };
}
