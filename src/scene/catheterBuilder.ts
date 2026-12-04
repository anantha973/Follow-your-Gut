import * as THREE from 'three';
import type { IsothermRadiiMm } from '../types/clinical';
import type { OrganMaterialSet } from './proceduralMaterials';

export interface CryoCatheterHandles {
  root: THREE.Group;
  customModelSlot: THREE.Group;
  proceduralParts: THREE.Group;
  shaftMesh: THREE.Mesh;
  updateState: (
    inflationPct: number,
    isotherms: IsothermRadiiMm,
    showIsotherms: boolean,
    freezeTimeSec: number,
  ) => void;
  updateShaftToEsophagus: () => void;
  getBalloonSemiAxesMm: (inflationPct: number) => THREE.Vector3;
  dispose: () => void;
}

/**
 * Multi-part procedural Sedivention Blizzard 4 cm x 4 cm (40 mm x 40 mm)
 * balloon cryocatheter assembly + dynamic concentric thermal isotherm shells
 * (-40 °C lethal core, -20 °C therapeutic vagal margin, 0 °C iceball perimeter).
 */
export function buildBlizzardCryocatheter(
  materials: OrganMaterialSet,
  isSoftwareGl: boolean,
): CryoCatheterHandles {
  const root = new THREE.Group();
  root.name = 'BlizzardCryocatheter';

  const proceduralParts = new THREE.Group();
  proceduralParts.name = 'ProceduralCatheterParts';
  root.add(proceduralParts);

  const customModelSlot = new THREE.Group();
  customModelSlot.name = 'CustomCatheterSlot';
  customModelSlot.visible = false;
  root.add(customModelSlot);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  // 1. Proximal Brushed Titanium Collar + Radiopaque Marker Rings
  const collarMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#CBD5E1',
      metalness: 0.88,
      roughness: 0.22,
      clearcoat: 0.3,
    }),
  );
  const collarGeo = trackGeo(new THREE.CylinderGeometry(4.2, 4.6, 11, 24));
  const collarMesh = new THREE.Mesh(collarGeo, collarMat);
  collarMesh.position.set(0, 23, 0);
  proceduralParts.add(collarMesh);

  const markerBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#0EA5E9',
      emissive: '#0284C7',
      emissiveIntensity: 0.5,
      metalness: 0.3,
      roughness: 0.25,
    }),
  );
  const markerRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(4.45, 0.55, 10, 28)),
    markerBandMat,
  );
  markerRing.rotation.x = Math.PI / 2;
  markerRing.position.set(0, 20, 0);
  proceduralParts.add(markerRing);

  // 2. Internal Cryogen Diffuser Core & Micro-Ports (visible through translucent balloon)
  const coreTube = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(2.3, 2.3, 42, 18)),
    collarMat,
  );
  proceduralParts.add(coreTube);

  const diffuserPortMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: '#38BDF8',
      emissive: '#38BDF8',
      emissiveIntensity: 0.9,
      roughness: 0.2,
    }),
  );
  for (let y = -10; y <= 10; y += 5) {
    const portRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(2.55, 0.38, 8, 20)),
      diffuserPortMat,
    );
    portRing.rotation.x = Math.PI / 2;
    portRing.position.y = y;
    proceduralParts.add(portRing);
  }

  // 3. Distal Atraumatic Polymer Tip Cap
  const tipMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#E2E8F0',
      roughness: 0.25,
      metalness: 0.1,
      clearcoat: 0.8,
    }),
  );
  const distalTip = new THREE.Mesh(
    trackGeo(new THREE.CapsuleGeometry(3.1, 4.5, 10, 20)),
    tipMat,
  );
  distalTip.position.set(0, -23.5, 0);
  proceduralParts.add(distalTip);

  // 4. Inflatable 40 mm x 40 mm Frosted Cryo-Balloon (unit sphere scaled to exact semiAxes)
  const frostBump = materials.createFrostBumpTexture();
  const balloonMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#7DD3FC',
      emissive: '#0284C7',
      emissiveIntensity: 0.32,
      roughness: 0.22,
      metalness: 0.04,
      clearcoat: 0.85,
      clearcoatRoughness: 0.18,
      bumpMap: frostBump,
      bumpScale: 0.45,
      transparent: true,
      opacity: isSoftwareGl ? 0.58 : 0.64,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const balloonMesh = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(1, 42, 32)),
    balloonMat,
  );
  balloonMesh.renderOrder = 6;
  proceduralParts.add(balloonMesh);

  // 5. Precision 4 cm x 4 cm Calibration Meridian & Equator Rings on Balloon
  const ringLineMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#BAE6FD',
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    }),
  );
  const equatorRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.006, 0.014, 8, 48)),
    ringLineMat,
  );
  equatorRing.rotation.x = Math.PI / 2;
  equatorRing.renderOrder = 7;
  balloonMesh.add(equatorRing);

  const meridianRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.006, 0.012, 8, 48)),
    ringLineMat,
  );
  meridianRing.renderOrder = 7;
  balloonMesh.add(meridianRing);

  // 6. Dynamic Concentric Cryo-Thermal Isotherm Shells (-40 °C, -20 °C, 0 °C)
  const isoGeo = trackGeo(new THREE.SphereGeometry(1, 32, 24));

  const isoNeg40Mat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#0284C7',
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
      color: '#38BDF8',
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

  // 7. Flexible Endoscopic Shaft connecting catheter collar up into the esophagus
  // Placed in world space (added directly to scene by viewport controller)
  const shaftMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#334155',
      roughness: 0.38,
      metalness: 0.25,
      clearcoat: 0.4,
    }),
  );
  const initialShaftCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(54, 212, 70),
    new THREE.Vector3(60, 178, 79),
    new THREE.Vector3(73, 151, 89),
    new THREE.Vector3(88, 144, 94),
  ]);
  const shaftMesh = new THREE.Mesh(
    new THREE.TubeGeometry(initialShaftCurve, 28, 3.1, 12, false),
    shaftMat,
  );
  shaftMesh.name = 'EndoscopicCatheterShaft';

  const getBalloonSemiAxesMm = (inflationPct: number): THREE.Vector3 => {
    const f = THREE.MathUtils.clamp(inflationPct / 100, 0, 1);
    // Deflated catheter profile: 4.5 mm radius x 20 mm length;
    // Fully inflated (100%): exact 4 cm x 4 cm (20 mm radius x 20 mm half-length)
    const radial = 4.5 + f * 15.5;
    const axial = 18.0 + f * 2.0;
    return new THREE.Vector3(radial, axial, radial);
  };

  const _collarWorld = new THREE.Vector3();
  const _collarTangent = new THREE.Vector3();

  const updateShaftToEsophagus = () => {
    root.updateMatrixWorld(true);
    _collarWorld.set(0, 26, 0).applyMatrix4(root.matrixWorld);
    _collarTangent.set(0, 1, 0).applyQuaternion(root.quaternion).normalize();
    const midPt = _collarWorld.clone().addScaledVector(_collarTangent, 18);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(54, 214, 70),
      new THREE.Vector3(59, 182, 77),
      new THREE.Vector3(69, 158, 86),
      midPt,
      _collarWorld,
    ]);
    const oldGeo = shaftMesh.geometry;
    shaftMesh.geometry = new THREE.TubeGeometry(curve, 28, 3.0, 12, false);
    oldGeo.dispose();
  };

  const updateState = (
    inflationPct: number,
    isotherms: IsothermRadiiMm,
    showIsotherms: boolean,
    freezeTimeSec: number,
  ) => {
    const axes = getBalloonSemiAxesMm(inflationPct);
    balloonMesh.scale.copy(axes);

    // Visual frost intensification as freeze advances 0 -> 360 s
    const freezeFactor = THREE.MathUtils.clamp(freezeTimeSec / 180, 0, 1);
    balloonMat.color.set('#38BDF8').lerp(new THREE.Color('#BAE6FD'), freezeFactor * 0.65);
    balloonMat.emissiveIntensity = 0.18 + freezeFactor * 0.42;
    diffuserPortMat.emissiveIntensity = 0.35 + freezeFactor * 0.95;

    const showIso = showIsotherms && inflationPct >= 15 && freezeTimeSec > 2;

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
  };

  const dispose = () => {
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    shaftMesh.geometry.dispose();
  };

  return {
    root,
    customModelSlot,
    proceduralParts,
    shaftMesh,
    updateState,
    updateShaftToEsophagus,
    getBalloonSemiAxesMm,
    dispose,
  };
}
