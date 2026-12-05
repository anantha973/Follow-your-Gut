import * as THREE from 'three';
import { computeCardiaFundusTargetFrame } from '../engine/endoscopicPhysics';

export interface TargetGuideHandles {
  root: THREE.Group;
  /** World-space anchor points for subtle 2D screen-space "4 cm" dimension callouts */
  getLabelAnchors: () => {
    fundusMid: THREE.Vector3;
    cardiaMid: THREE.Vector3;
    ablationMid: THREE.Vector3;
  };
  setHiatalShift: (hiatalShiftMm: number) => void;
  setTheme: (isDark: boolean) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

/**
 * Builds an architectural 3D measurement bracket along a curved anatomical arc
 * (matching the 4 cm fundus & 4 cm cardia brackets and oblique white ablation line
 * in the Sedivention anatomical reference diagram).
 */
function buildBracketLineGeometry(
  arcPoints: THREE.Vector3[],
  outwardDir: THREE.Vector3,
  offsetMm: number,
  tickMm: number,
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const start = arcPoints[0].clone().addScaledVector(outwardDir, offsetMm);
  const end = arcPoints[arcPoints.length - 1].clone().addScaledVector(outwardDir, offsetMm);

  // Start inward tick toward wall
  pts.push(arcPoints[0].clone().addScaledVector(outwardDir, Math.max(1, offsetMm - tickMm)));
  pts.push(start);

  // Smooth elevated curve parallel to anatomical wall
  for (let i = 1; i < arcPoints.length - 1; i++) {
    pts.push(arcPoints[i].clone().addScaledVector(outwardDir, offsetMm));
  }

  // End inward tick toward wall
  pts.push(end);
  pts.push(
    arcPoints[arcPoints.length - 1]
      .clone()
      .addScaledVector(outwardDir, Math.max(1, offsetMm - tickMm)),
  );

  return new THREE.BufferGeometry().setFromPoints(pts);
}

export function buildCardiaFundusTargetGuide(): TargetGuideHandles {
  const root = new THREE.Group();
  root.name = 'CardiaFundus4x4TargetGuide';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const frame = computeCardiaFundusTargetFrame(0);

  // 1. 3.8 cm Fundus & 3.8 cm Cardia Measurement Brackets
  const bracketMat = new THREE.LineBasicMaterial({
    color: '#E2E8F0',
    transparent: true,
    opacity: 0.85,
    depthTest: false,
  });
  mats.push(bracketMat);

  const fundusOutward = new THREE.Vector3(0.16, 0.9, 0.4).normalize();
  const cardiaOutward = new THREE.Vector3(-0.92, -0.15, 0.36).normalize();

  const fundusBracketGeo = buildBracketLineGeometry(
    frame.fundusArcPoints,
    fundusOutward,
    7.5,
    4.5,
  );
  const cardiaBracketGeo = buildBracketLineGeometry(
    frame.cardiaArcPoints,
    cardiaOutward,
    7.5,
    4.5,
  );
  geos.push(fundusBracketGeo, cardiaBracketGeo);

  const fundusBracketLine = new THREE.Line(fundusBracketGeo, bracketMat);
  fundusBracketLine.renderOrder = 16;
  const cardiaBracketLine = new THREE.Line(cardiaBracketGeo, bracketMat);
  cardiaBracketLine.renderOrder = 16;
  root.add(fundusBracketLine, cardiaBracketLine);

  // 2. Oblique 3.8 × 3.8 cm Ablation Line (connecting P1_Fundus & P2_Cardia) + Equatorial Ring
  const ablationLineGeo = new THREE.BufferGeometry().setFromPoints([
    frame.ablationLineCardiaEnd,
    frame.ablationLineFundusEnd,
  ]);
  geos.push(ablationLineGeo);

  const ablationLineMat = new THREE.LineDashedMaterial({
    color: '#F8FAFC',
    dashSize: 3.5,
    gapSize: 2.0,
    transparent: true,
    opacity: 0.94,
    depthTest: false,
  });
  mats.push(ablationLineMat);

  const ablationLine = new THREE.Line(ablationLineGeo, ablationLineMat);
  ablationLine.computeLineDistances();
  ablationLine.renderOrder = 17;
  root.add(ablationLine);

  const bandRingPoints = [...frame.ablationBandPoints, frame.ablationBandPoints[0]];
  const bandRingGeo = new THREE.BufferGeometry().setFromPoints(bandRingPoints);
  geos.push(bandRingGeo);
  const bandRingMat = new THREE.LineDashedMaterial({
    color: '#38BDF8',
    dashSize: 3.0,
    gapSize: 2.2,
    transparent: true,
    opacity: 0.65,
    depthTest: false,
  });
  mats.push(bandRingMat);
  const bandRing = new THREE.Line(bandRingGeo, bandRingMat);
  bandRing.computeLineDistances();
  bandRing.renderOrder = 16;
  root.add(bandRing);

  // 3. Landmark Anchor Dots (Angle of His / GEJ, 3.8 cm Fundus P1, 3.8 cm Cardia P2)
  const dotGeo = new THREE.SphereGeometry(1.55, 12, 10);
  geos.push(dotGeo);
  const dotMat = new THREE.MeshBasicMaterial({
    color: '#F8FAFC',
    depthTest: false,
  });
  mats.push(dotMat);

  const dotPositions = [
    frame.angleOfHis,
    frame.cardiaArcPoints[0],
    frame.ablationLineFundusEnd,
    frame.ablationLineCardiaEnd,
  ];
  for (const pos of dotPositions) {
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.position.copy(pos);
    dot.renderOrder = 18;
    root.add(dot);
  }

  // Midpoint anchors for 2D screen-space dimension labels
  const fundusMidIdx = Math.floor(frame.fundusArcPoints.length / 2);
  const cardiaMidIdx = Math.floor(frame.cardiaArcPoints.length / 2);
  const baseFundusMid = frame.fundusArcPoints[fundusMidIdx]
    .clone()
    .addScaledVector(fundusOutward, 11.5);
  const baseCardiaMid = frame.cardiaArcPoints[cardiaMidIdx]
    .clone()
    .addScaledVector(cardiaOutward, 11.5);
  const baseAblationMid = frame.planeCenter
    .clone()
    .add(new THREE.Vector3(6, 4, 24));

  let currentHiatalShift = 0;

  const setHiatalShift = (hiatalShiftMm: number) => {
    currentHiatalShift = hiatalShiftMm;
    root.position.set(0, hiatalShiftMm, 0);
    root.updateMatrixWorld(true);
  };

  const setTheme = (isDark: boolean) => {
    if (isDark) {
      bracketMat.color.set('#E2E8F0');
      ablationLineMat.color.set('#F8FAFC');
      dotMat.color.set('#F8FAFC');
    } else {
      bracketMat.color.set('#1E293B');
      ablationLineMat.color.set('#0F172A');
      dotMat.color.set('#0E7490');
    }
  };

  const setVisible = (visible: boolean) => {
    root.visible = visible;
  };

  const getLabelAnchors = () => ({
    fundusMid: new THREE.Vector3(
      baseFundusMid.x,
      baseFundusMid.y + currentHiatalShift,
      baseFundusMid.z,
    ),
    cardiaMid: new THREE.Vector3(
      baseCardiaMid.x,
      baseCardiaMid.y + currentHiatalShift,
      baseCardiaMid.z,
    ),
    ablationMid: new THREE.Vector3(
      baseAblationMid.x,
      baseAblationMid.y + currentHiatalShift,
      baseAblationMid.z,
    ),
  });

  const dispose = () => {
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  };

  return {
    root,
    getLabelAnchors,
    setHiatalShift,
    setTheme,
    setVisible,
    dispose,
  };
}
