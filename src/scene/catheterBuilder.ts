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
  anchorGroup: THREE.Group;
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
 *  1. Distal 54 x 26 mm oblate ellipsoid cryo-balloon (equatorial 54 mm diameter perpendicular to shaft)
 *  2. Rigid inter-balloon shaft bridge with radiopaque titanium marker bands
 *  3. Proximal 24 x 18 mm oblate cardia-anchoring stopper balloon (locks against real GLB ~15 mm GEJ exit)
 *  4. Internal cryogen diffuser lumen & cooling spray micro-ports
 *  5. Atraumatic rounded distal polymer tip cap
 *  6. Timer-ramped glowing frost contact ring around cryo-balloon equator + oblate isotherm shells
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

  const anchorGroup = new THREE.Group();
  anchorGroup.name = 'ProximalAnchorBalloonAssembly';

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

  const markerBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#329FB5',
      emissive: '#0E7490',
      emissiveIntensity: 0.4,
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
  // 1. FLUSH RADIOPAQUE MARKER BANDS (seated on the continuous flexible shaft)
  // -------------------------------------------------------------------------
  for (const cfg of [
    { y: -13.1, mat: platinumBandMat },
    { y: 13.1, mat: markerBandMat },
  ]) {
    const band = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.64, 0.22, 8, 24)),
      cfg.mat,
    );
    band.rotation.x = Math.PI / 2;
    band.position.set(0, cfg.y, 0);
    proceduralParts.add(band);
  }

  for (const cfg of [
    { y: -9.1, mat: markerBandMat },
    { y: 9.1, mat: platinumBandMat },
  ]) {
    const band = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.64, 0.22, 8, 24)),
      cfg.mat,
    );
    band.rotation.x = Math.PI / 2;
    band.position.set(0, cfg.y, 0);
    anchorGroup.add(band);
  }

  // -------------------------------------------------------------------------
  // 2. INTERNAL CRYOGEN DIFFUSER NOZZLES (inside distal 54x26 mm cryo-balloon)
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
  // 4. DISTAL OBLATE ELLIPSOID CRYO-BALLOON (54 mm diameter x 26 mm height)
  //    Longer 54 mm equatorial diameter is perpendicular to the catheter shaft!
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

  // Glowing frost contact ring around the 54 mm equatorial rim (ramps smoothly with freeze timer)
  const frostRingGeo = trackGeo(new THREE.TorusGeometry(1, 0.042, 14, 64));
  const frostRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#BAE6FD',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const frostContactRing = new THREE.Mesh(frostRingGeo, frostRingMat);
  frostContactRing.name = 'FrostWallContactRing';
  frostContactRing.rotation.x = Math.PI / 2;
  frostContactRing.renderOrder = 7;
  frostContactRing.visible = false;
  proceduralParts.add(frostContactRing);

  const frostRingCoreGeo = trackGeo(new THREE.TorusGeometry(1, 0.018, 12, 64));
  const frostRingCoreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#F0F9FF',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const frostContactCore = new THREE.Mesh(frostRingCoreGeo, frostRingCoreMat);
  frostContactCore.rotation.x = Math.PI / 2;
  frostContactCore.renderOrder = 7;
  frostContactCore.visible = false;
  proceduralParts.add(frostContactCore);

  // -------------------------------------------------------------------------
  // 5. PROXIMAL CARDIA-ANCHORING BALLOON (24 mm diameter x 18 mm height)
  //    Oblate mechanical stopper wider than the ~15 mm GEJ throat to lock the
  //    catheter inside the stomach entrance; warm-silicone tint distinguishes it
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
  anchorBalloon.mesh.renderOrder = 6;
  anchorGroup.add(anchorBalloon.mesh);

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
      color: '#F0F9FF',
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
      side: THREE.FrontSide,
    }),
  );
  const iso0Mesh = new THREE.Mesh(isoGeo, iso0Mat);
  iso0Mesh.renderOrder = 10;
  root.add(iso0Mesh);

  const iso0WireMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      transparent: true,
      opacity: 0.16,
      wireframe: true,
      depthWrite: false,
    }),
  );
  const iso0WireMesh = new THREE.Mesh(isoGeo, iso0WireMat);
  iso0WireMesh.renderOrder = 11;
  root.add(iso0WireMesh);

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
  const _colorFrost = new THREE.Color('#F4FAFF');
  const _colorIceEmissive = new THREE.Color('#BAE6FD');
  const _colorIdleEmissive = new THREE.Color('#0E7490');
  const _colorAnchorIdle = new THREE.Color('#D8C7A8');
  const _colorAnchorLocked = new THREE.Color('#E5B869');

  const updateFromPhysics = (
    solved: SolvedCatheterPhysics,
    isotherms: IsothermRadiiMm,
    showIsotherms: boolean,
    freezeTimeSec: number,
  ) => {
    // 1. Update cryo root + spline-coupled anchor group to physics-solved lumen-safe poses
    root.position.copy(solved.cryoCenter);
    root.quaternion.copy(solved.quaternion);
    root.updateMatrixWorld(true);

    anchorGroup.position.copy(solved.anchorCenter);
    anchorGroup.quaternion.copy(solved.anchorQuaternion);
    anchorGroup.updateMatrixWorld(true);

    // 2. Update distal oblate cryo-balloon + compliant wall apposition deformation
    const axes = solved.cryoSemiAxes;
    cryoBalloon.updateShape(axes, solved.cryoContactLocal);

    // 3. Update proximal cardia-anchoring balloon + visual lock highlight when anchored at GEJ
    const aAxes = solved.anchorSemiAxes;
    anchorBalloon.updateShape(aAxes, solved.anchorContactLocal);

    const isAnchored = solved.feedback.anchorStatus === 'anchored_at_cardia';
    anchorBalloonMat.color.copy(isAnchored ? _colorAnchorLocked : _colorAnchorIdle);
    anchorBalloonMat.emissiveIntensity = isAnchored ? 0.22 : 0.1;

    // 4. Visual frost intensification + glowing wall-contact ring as freeze advances 0 -> 360 s
    const effCryoPct = solved.feedback.cryoEffectiveInflationPct;
    const freezeFactor = THREE.MathUtils.clamp(freezeTimeSec / 180, 0, 1);
    const frostRamp = THREE.MathUtils.clamp(freezeTimeSec / 120, 0, 1);
    cryoBalloonMat.color.copy(_colorCool).lerp(_colorFrost, freezeFactor * 0.92);
    cryoBalloonMat.emissive.copy(_colorIdleEmissive).lerp(_colorIceEmissive, freezeFactor * 0.78);
    cryoBalloonMat.emissiveIntensity = 0.16 + freezeFactor * 0.56;
    cryoBalloonMat.roughness = 0.22 + freezeFactor * 0.24;
    diffuserPortMat.emissiveIntensity = 0.3 + freezeFactor * 0.95;

    const showFrostRing = effCryoPct >= 40 && freezeTimeSec > 1;
    frostContactRing.visible = showFrostRing;
    frostContactCore.visible = showFrostRing;
    if (showFrostRing) {
      const rx = axes.x + 0.35 + frostRamp * 0.55;
      const rz = axes.z + 0.35 + frostRamp * 0.55;
      const bandZ = 1 + frostRamp * 1.6;
      frostContactRing.scale.set(rx, rz, bandZ);
      frostContactCore.scale.set(axes.x + 0.25, axes.z + 0.25, 1 + frostRamp * 0.7);
      frostRingMat.opacity = 0.16 + frostRamp * 0.62;
      frostRingCoreMat.opacity = 0.14 + frostRamp * 0.70;
    }

    // 5. Concentric oblate thermal isotherm shells & frosted white 0 C iceball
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

    const showFrostCloud = effCryoPct >= 15 && freezeTimeSec > 2 && isotherms.r0C > 0.4;
    iso0Mesh.visible = showFrostCloud;
    iso0WireMesh.visible = showIso && isotherms.r0C > 0.4;
    if (showFrostCloud) {
      iso0Mesh.scale.set(
        axes.x + isotherms.r0C,
        axes.y + isotherms.r0C,
        axes.z + isotherms.r0C,
      );
      iso0Mat.opacity = 0.14 + freezeFactor * 0.18;
      iso0WireMesh.scale.copy(iso0Mesh.scale);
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
    anchorGroup,
    customModelSlot,
    proceduralParts,
    shaftMesh,
    updateFromPhysics,
    getBalloonSemiAxesMm: (pct) => getCryoSemiAxesMm(pct),
    getAnchorSemiAxesMm: (pct) => getAnchorSemiAxesMm(pct),
    dispose,
  };
}
