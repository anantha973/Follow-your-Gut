import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type {
  AnatomyModelEntry,
  CameraPreset,
  CatheterPhysicsFeedback,
  CatheterState,
  CtSliceFrame,
  CustomAssetCalibration,
  LoadedAssetInfo,
  LumenContainmentInfo,
  OrganControlState,
  OrganId,
  PatientCohortProfile,
  ProximityReading,
  SliceAxis,
  ThemeMode,
  VagalCoverageInfo,
} from '../types/clinical';
import {
  computeIsothermRadiiMm,
  getEffectiveDepthCurveTempsC,
} from '../engine/cryoPhysics';
import {
  computeProximityGeometryCache,
  computeVagalBandDistances,
  evaluateReadingsFromCache,
  evaluateStomachContainment,
  evaluateVagalBandFromDistances,
  extractWorldSurfacePoints,
  type ProximityGeometryCacheEntry,
  type SampledStructureGeometry,
} from '../engine/distanceEngine';
import {
  SHAFT_NODE_COUNT,
  solveCatheterPhysics,
  type SolvedCatheterPhysics,
} from '../engine/endoscopicPhysics';
import { computeCtSliceFrame, type SliceableOrganEntry } from '../engine/ctSliceEngine';
import { createProceduralMaterialFactory } from '../scene/proceduralMaterials';
import { buildProceduralUpperAbdomen, type ProceduralAnatomyHandles } from '../scene/anatomyBuilder';
import { buildBlizzardCryocatheter, type CryoCatheterHandles } from '../scene/catheterBuilder';
import {
  buildCardiaFundusTargetGuide,
  type TargetGuideHandles,
} from '../scene/targetGuideBuilder';
import { createThermalHeatmapUniforms } from '../scene/thermalHeatmapShader';
import {
  createAtelierStagePlinth,
  createAtelierStudioEnvironment,
} from '../scene/studioStage';
import {
  fetchDefaultAbdomenGlb,
  loadAndNormalizeAbdomenGlb,
  loadCustomAssetCad,
  type NormalizedGlbAbdomenResult,
} from '../scene/glbNormalizer';

export interface ViewportAssetLoaderRef {
  loadAbdomenAsset: (file: File) => Promise<void>;
  loadStomachAsset: (file: File) => Promise<void>;
  loadCatheterAsset: (file: File) => Promise<void>;
  selectAnatomyModel: (modelId: string) => void;
  resetToProcedural: () => void;
  focusAblationCloseup: () => void;
}

interface AnatomyViewportProps {
  theme: ThemeMode;
  catheter: CatheterState;
  onCatheterTransform: (posMm: [number, number, number], rotDeg: [number, number, number]) => void;
  organControls: Record<OrganId, OrganControlState>;
  cohort: PatientCohortProfile;
  liverEnlargement: number;
  cameraPreset: CameraPreset;
  cameraTriggerId: number;
  sliceAxis: SliceAxis;
  slicePositionMm: number;
  showIsotherms: boolean;
  showHeatmap: boolean;
  showCalipers: boolean;
  showLabels: boolean;
  showTargetGuide: boolean;
  selectedOrganId: OrganId | null;
  stomachCalibration: CustomAssetCalibration;
  catheterCalibration: CustomAssetCalibration;
  onSelectOrgan: (id: OrganId | null) => void;
  onReadingsUpdate: (
    readings: ProximityReading[],
    vagalCoverage: VagalCoverageInfo,
    containment: LumenContainmentInfo,
  ) => void;
  onPhysicsFeedback: (feedback: CatheterPhysicsFeedback) => void;
  onCtSliceUpdate: (frame: CtSliceFrame | null) => void;
  onAssetsChange: (info: LoadedAssetInfo) => void;
  onAssetError: (msg: string | null) => void;
  loaderRef: React.MutableRefObject<ViewportAssetLoaderRef | null>;
}

const CAMERA_VIEWS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  surgical: {
    pos: [152, 168, 368],
    target: [118, 128, 86],
  },
  axial: {
    pos: [122, 435, 86],
    target: [122, 128, 86],
  },
  coronal: {
    pos: [118, 132, 398],
    target: [118, 128, 86],
  },
  endoluminal: {
    pos: [86, 158, 66],
    target: [136, 119, 99],
  },
};

const ZONE_HEX: Record<string, number> = {
  target_ablated: 0x38bdf8,
  target_cooling: 0x7dd3fc,
  target_missed: 0xfacc15,
  danger: 0xf43f5e,
  caution: 0xf59e0b,
  safe: 0x10b981,
};

const ORGAN_CT_HOUNSFIELD: Record<OrganId, number> = {
  liver: 175,
  spleen: 162,
  kidney_l: 158,
  kidney_r: 156,
  pancreas: 138,
  diaphragm: 145,
  stomach: 92,
  esophagus: 118,
  vessels: 225,
  gallbladder: 86,
  heart: 168,
  vagus_anterior: 240,
  vagus_posterior: 235,
  phrenic_l: 220,
  celiac_plexus: 215,
};

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * Renders crisp solid cross-section organ caps onto a transparent 3D plane canvas
 * so sliced CT meshes never read as empty hollow shells—even on open clinical meshes.
 */
function paint3DSliceCapCanvas(
  canvas: HTMLCanvasElement,
  frame: CtSliceFrame,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (frame.axis === 'none') return;

  // Match PlaneGeometry(310, 250) centered at sliceVisualGroup origin
  const centerU = frame.axis === 'sagittal' ? 82 : 72;
  const centerV = frame.axis === 'axial' ? 82 : 122;
  const spanU = 310;
  const spanV = 250;

  const toX = (u: number) => ((u - (centerU - spanU / 2)) / spanU) * w;
  const toY = (v: number) =>
    frame.axis === 'axial'
      ? ((v - (centerV - spanV / 2)) / spanV) * h
      : (1 - (v - (centerV - spanV / 2)) / spanV) * h;

  for (const contour of frame.organContours) {
    if (contour.organId === 'stomach') {
      // Hollow lumen ring for stomach so internal balloon stays clearly visible
      ctx.strokeStyle = 'rgba(216, 140, 132, 0.72)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (let i = 0; i < contour.segments.length; i += 4) {
        ctx.moveTo(toX(contour.segments[i]), toY(contour.segments[i + 1]));
        ctx.lineTo(toX(contour.segments[i + 2]), toY(contour.segments[i + 3]));
      }
      ctx.stroke();
      continue;
    }

    // Approximate solid parenchyma interior cap by centroid-fanning cut segments
    let sumX = 0;
    let sumY = 0;
    let ptCount = 0;
    for (let i = 0; i < contour.segments.length; i += 4) {
      sumX += toX(contour.segments[i]) + toX(contour.segments[i + 2]);
      sumY += toY(contour.segments[i + 1]) + toY(contour.segments[i + 3]);
      ptCount += 2;
    }
    if (ptCount >= 6) {
      const cx = sumX / ptCount;
      const cy = sumY / ptCount;
      ctx.fillStyle = contour.colorHex;
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      for (let i = 0; i < contour.segments.length; i += 4) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(toX(contour.segments[i]), toY(contour.segments[i + 1]));
        ctx.lineTo(toX(contour.segments[i + 2]), toY(contour.segments[i + 3]));
        ctx.closePath();
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Crisp bright cross-section outline
    ctx.strokeStyle = contour.colorHex;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let i = 0; i < contour.segments.length; i += 4) {
      ctx.moveTo(toX(contour.segments[i]), toY(contour.segments[i + 1]));
      ctx.lineTo(toX(contour.segments[i + 2]), toY(contour.segments[i + 3]));
    }
    ctx.stroke();
  }
}

export const AnatomyViewport: React.FC<AnatomyViewportProps> = ({
  theme,
  catheter,
  onCatheterTransform,
  organControls,
  cohort,
  liverEnlargement,
  cameraPreset,
  cameraTriggerId,
  sliceAxis,
  slicePositionMm,
  showIsotherms,
  showHeatmap,
  showCalipers,
  showLabels,
  showTargetGuide,
  selectedOrganId,
  stomachCalibration,
  catheterCalibration,
  onSelectOrgan,
  onReadingsUpdate,
  onPhysicsFeedback,
  onCtSliceUpdate,
  onAssetsChange,
  onAssetError,
  loaderRef,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelLayerRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const propsRef = useRef({
    theme,
    catheter,
    onCatheterTransform,
    organControls,
    cohort,
    liverEnlargement,
    sliceAxis,
    slicePositionMm,
    showIsotherms,
    showHeatmap,
    showCalipers,
    showLabels,
    showTargetGuide,
    selectedOrganId,
    stomachCalibration,
    catheterCalibration,
    onSelectOrgan,
    onReadingsUpdate,
    onPhysicsFeedback,
    onCtSliceUpdate,
    onAssetsChange,
    onAssetError,
  });
  propsRef.current = {
    theme,
    catheter,
    onCatheterTransform,
    organControls,
    cohort,
    liverEnlargement,
    sliceAxis,
    slicePositionMm,
    showIsotherms,
    showHeatmap,
    showCalipers,
    showLabels,
    showTargetGuide,
    selectedOrganId,
    stomachCalibration,
    catheterCalibration,
    onSelectOrgan,
    onReadingsUpdate,
    onPhysicsFeedback,
    onCtSliceUpdate,
    onAssetsChange,
    onAssetError,
  };

  const controllerRef = useRef<{
    requestRender: () => void;
    syncTheme: (mode: ThemeMode) => void;
    syncCatheter: (c: CatheterState) => void;
    syncOrgans: (controls: Record<OrganId, OrganControlState>) => void;
    syncAnatomyModifiers: () => void;
    syncSlice: (axis: SliceAxis, posMm: number) => void;
    syncCalibrations: () => void;
    syncTargetGuide: (visible: boolean) => void;
    triggerCameraPreset: (preset: CameraPreset) => void;
    recomputeDistances: () => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    // 1. Renderer & Stencil-Enabled Color Pipeline
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      stencil: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // 2. Scene, Fog & Custom Atelier Studio PMREM Environment
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#101215');
    scene.fog = new THREE.FogExp2('#101215', 0.00072);

    const envTarget = createAtelierStudioEnvironment(renderer);
    scene.environment = envTarget.texture;

    // 3. Camera & OrbitControls
    const camera = new THREE.PerspectiveCamera(42, width / height, 2, 2200);
    const initView = CAMERA_VIEWS.surgical;
    camera.position.set(...initView.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initView.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = 24;
    controls.maxDistance = 820;
    controls.panSpeed = 0.85;
    controls.rotateSpeed = 0.78;
    controls.update();

    // 4. 4-Point Surgical Atelier Studio Lighting
    const hemiLight = new THREE.HemisphereLight('#C8E0FF', '#141D2E', 0.68);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF5EB', 1.85);
    keyLight.position.set(165, 295, 275);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 60;
      keyLight.shadow.camera.far = 680;
      keyLight.shadow.camera.left = -220;
      keyLight.shadow.camera.right = 220;
      keyLight.shadow.camera.top = 220;
      keyLight.shadow.camera.bottom = -220;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.05;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#7DD3FC', 1.22);
    rimLight.position.set(-145, 175, -185);
    scene.add(rimLight);

    const warmKicker = new THREE.DirectionalLight('#FDA4AF', 0.56);
    warmKicker.position.set(210, 120, -160);
    scene.add(warmKicker);

    const underFill = new THREE.DirectionalLight('#94A3B8', 0.38);
    underFill.position.set(80, -130, 125);
    scene.add(underFill);

    // Theme-aware Atelier radial specimen plinth + contact shadow receiver
    const stagePlinth = createAtelierStagePlinth(!isSoftwareGl);
    scene.add(stagePlinth.group);

    // 5. Hardware CT Clipping Plane + Solid 3D Slice Cap Canvas Plane
    const activeClippingPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 9999);
    const clippingPlanes = [activeClippingPlane];
    const heatmapUniforms = createThermalHeatmapUniforms();

    const sliceCapCanvas = document.createElement('canvas');
    sliceCapCanvas.width = 512;
    sliceCapCanvas.height = 512;
    const sliceCapTexture = new THREE.CanvasTexture(sliceCapCanvas);
    sliceCapTexture.colorSpace = THREE.SRGBColorSpace;

    const sliceFrameGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(310, 250));
    const sliceFrameMat = new THREE.LineBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.78,
    });
    const sliceFrame = new THREE.LineSegments(sliceFrameGeo, sliceFrameMat);

    const sliceFillGeo = new THREE.PlaneGeometry(310, 250);
    const sliceFillMat = new THREE.MeshBasicMaterial({
      map: sliceCapTexture,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const sliceFill = new THREE.Mesh(sliceFillGeo, sliceFillMat);
    sliceFill.renderOrder = 11;

    const sliceVisualGroup = new THREE.Group();
    sliceVisualGroup.add(sliceFrame, sliceFill);
    sliceVisualGroup.visible = false;
    scene.add(sliceVisualGroup);

    // 6. Procedural Upper Abdomen + Blizzard Cryocatheter
    const matFactory = createProceduralMaterialFactory(
      renderer.capabilities.getMaxAnisotropy(),
      clippingPlanes,
    );
    const anatomy: ProceduralAnatomyHandles = buildProceduralUpperAbdomen(
      matFactory,
      clippingPlanes,
      heatmapUniforms,
    );
    scene.add(anatomy.root);

    const catheterHandles: CryoCatheterHandles = buildBlizzardCryocatheter(
      matFactory,
      isSoftwareGl,
    );
    scene.add(catheterHandles.root);
    scene.add(catheterHandles.anchorGroup);
    scene.add(catheterHandles.shaftMesh);

    const targetGuide: TargetGuideHandles = buildCardiaFundusTargetGuide();
    scene.add(targetGuide.root);

    const shaftPointsBuffer: THREE.Vector3[] = Array.from(
      { length: SHAFT_NODE_COUNT },
      () => new THREE.Vector3(),
    );
    let latestSolved: SolvedCatheterPhysics | null = null;

    // Multi-Model Registry (Procedural + Auto-Fetched UMCG GLB + User Dropped Models)
    const loadedAbdomenModels = new Map<string, NormalizedGlbAbdomenResult>();
    const modelEntries: AnatomyModelEntry[] = [
      {
        id: 'procedural',
        label: 'Procedural Millimeter Baseline',
        kind: 'procedural',
        fileName: null,
        mappedNodeCount: 15,
      },
    ];
    let activeModelId = 'procedural';
    let autoFetchState: LoadedAssetInfo['autoFetchState'] = 'loading';
    let customModelSeq = 1;

    let customStomachObj: {
      group: THREE.Group;
      innerModel: THREE.Group;
      dispose: () => void;
    } | null = null;
    let customCatheterObj: {
      group: THREE.Group;
      innerModel: THREE.Group;
      dispose: () => void;
    } | null = null;
    let stomachAssetName: string | null = null;
    let catheterAssetName: string | null = null;

    const getActiveLoadedAbdomen = (): NormalizedGlbAbdomenResult | null => {
      if (activeModelId === 'procedural') return null;
      return loadedAbdomenModels.get(activeModelId) ?? null;
    };

    const emitAssetInfo = () => {
      const activeLoaded = getActiveLoadedAbdomen();
      propsRef.current.onAssetsChange({
        models: [...modelEntries],
        activeModelId,
        autoFetchState,
        stomachAssetName,
        catheterAssetName,
        mappedNodes: activeLoaded ? [...activeLoaded.mappedNodeNames] : [],
      });
    };

    // 7. 3D Caliper Lines & Surface Anchor Markers
    const caliperGroup = new THREE.Group();
    caliperGroup.name = 'DistanceCalipers';
    scene.add(caliperGroup);

    const maxCalipers = 12;
    const caliperPositions = new Float32Array(maxCalipers * 2 * 3);
    const caliperColors = new Float32Array(maxCalipers * 2 * 3);
    const caliperGeo = new THREE.BufferGeometry();
    caliperGeo.setAttribute('position', new THREE.BufferAttribute(caliperPositions, 3));
    caliperGeo.setAttribute('color', new THREE.BufferAttribute(caliperColors, 3));
    const caliperMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    const caliperLines = new THREE.LineSegments(caliperGeo, caliperMat);
    caliperLines.renderOrder = 14;
    caliperLines.frustumCulled = false;
    caliperGroup.add(caliperLines);

    const markerGeo = new THREE.SphereGeometry(2.1, 10, 8);
    const markerMat = new THREE.MeshBasicMaterial({ depthTest: false });
    const markerInstanced = new THREE.InstancedMesh(markerGeo, markerMat, maxCalipers * 2);
    markerInstanced.renderOrder = 15;
    markerInstanced.frustumCulled = false;
    caliperGroup.add(markerInstanced);

    // 8. TransformControls 3D Drag & Rotate Gizmo
    const transformControls = new TransformControls(camera, renderer.domElement);
    transformControls.setSize(0.72);
    transformControls.setSpace('world');
    transformControls.attach(catheterHandles.root);
    transformControls.enabled = false;
    const tcHelper =
      typeof (transformControls as unknown as { getHelper?: () => THREE.Object3D }).getHelper ===
      'function'
        ? (transformControls as unknown as { getHelper: () => THREE.Object3D }).getHelper()
        : (transformControls as unknown as THREE.Object3D);
    tcHelper.visible = false;
    scene.add(tcHelper);

    let isGizmoDragging = false;
    transformControls.addEventListener('dragging-changed', (ev) => {
      isGizmoDragging = Boolean((ev as { value?: boolean }).value);
      controls.enabled = !isGizmoDragging;
      if (!isGizmoDragging) {
        recomputeDistances();
      }
      requestRender();
    });

    const solveAndApplyCatheter = (
      posMm: [number, number, number],
      rotDeg: [number, number, number],
      c: CatheterState,
    ): SolvedCatheterPhysics => {
      const solved = solveCatheterPhysics({
        positionMm: posMm,
        rotationDeg: rotDeg,
        anchorInflationPct: c.anchorInflationPct,
        inflationPct: c.inflationPct,
        hiatalShiftMm: propsRef.current.cohort.hiatalShiftMm,
        enforceLumenCollision: true,
        outShaftPoints: shaftPointsBuffer,
      });
      latestSolved = solved;
      const effInfl = solved.feedback.cryoEffectiveInflationPct;
      const isotherms = computeIsothermRadiiMm(c.freezeTimeSec, effInfl);
      catheterHandles.updateFromPhysics(
        solved,
        isotherms,
        propsRef.current.showIsotherms,
        c.freezeTimeSec,
      );
      propsRef.current.onPhysicsFeedback(solved.feedback);
      return solved;
    };

    transformControls.addEventListener('objectChange', () => {
      if (!isGizmoDragging) return;
      const rawX = THREE.MathUtils.clamp(catheterHandles.root.position.x, 25, 155);
      const rawY = THREE.MathUtils.clamp(catheterHandles.root.position.y, 62, 208);
      const rawZ = THREE.MathUtils.clamp(catheterHandles.root.position.z, 45, 145);
      const e = catheterHandles.root.rotation;
      const rawRot: [number, number, number] = [
        Math.round(THREE.MathUtils.radToDeg(e.x)),
        Math.round(THREE.MathUtils.radToDeg(e.y)),
        Math.round(THREE.MathUtils.radToDeg(e.z)),
      ];

      const solved = solveAndApplyCatheter(
        [rawX, rawY, rawZ],
        rawRot,
        propsRef.current.catheter,
      );
      recomputeDistances();

      const p = solved.cryoCenter;
      propsRef.current.onCatheterTransform(
        [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, Math.round(p.z * 10) / 10],
        solved.rotationDeg,
      );
      requestRender();
    });

    // 9. Sampled Surface Vertex Cache + CT Slice Emitter
    let sampledStructures: SampledStructureGeometry[] = [];
    let sampledStructuresVersion = 0;
    let latestReadings: ProximityReading[] = [];
    let cachedGeoKey = '';
    let cachedProximityGeo: ProximityGeometryCacheEntry[] = [];
    let cachedBandDistances: Float32Array = new Float32Array(64);

    const GLB_VESSEL_LABELS: Record<string, string> = {
      Artery_2: 'Celiac & Gastric A.',
      Artery_1: 'Abdominal Aorta',
      Vein_2: 'Portal & Splenic V.',
      Vein_1: 'Vena Cava (IVC)',
      Vein_3: 'Hepatic & Renal V.',
      Artery_3: 'Mesenteric Art.',
    };

    const rebuildSampledGeometries = () => {
      const next: SampledStructureGeometry[] = [];
      const ctrls = propsRef.current.organControls;
      const activeLoaded = getActiveLoadedAbdomen();

      (Object.keys(ctrls) as OrganId[]).forEach((id) => {
        const meta = ctrls[id];
        if (!meta.tracked) return;

        const glbNodes = activeLoaded?.mappedOrgans[id];
        if (glbNodes && glbNodes.length > 0) {
          const allPts: number[] = [];
          const subEntries: Array<{ id: string; label: string; worldPoints: Float32Array }> = [];
          const seenSub = new Set<string>();
          for (const node of glbNodes) {
            const pts = extractWorldSurfacePoints(node, 700);
            for (let i = 0; i < pts.length; i++) allPts.push(pts[i]);
            if (id === 'vessels' && pts.length >= 3) {
              const m = node.name.match(/^(Artery_[123]|Vein_[123])/i);
              const canonicalKey = m
                ? m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase()
                : node.name;
              if (!seenSub.has(canonicalKey)) {
                seenSub.add(canonicalKey);
                subEntries.push({
                  id: canonicalKey,
                  label: GLB_VESSEL_LABELS[canonicalKey] ?? canonicalKey,
                  worldPoints: pts,
                });
              }
            }
          }
          if (allPts.length >= 3) {
            next.push({
              id,
              label: meta.label,
              category: meta.category,
              clinicalNote: meta.clinicalNote,
              worldPoints: new Float32Array(allPts),
              ...(subEntries.length > 0 ? { subEntries } : {}),
            });
            return;
          }
        }

        const procGroup = anatomy.organGroups[id];
        if (procGroup) {
          const pts = extractWorldSurfacePoints(procGroup, 850);
          const subEntries: Array<{ id: string; label: string; worldPoints: Float32Array }> = [];
          if (id === 'vessels') {
            procGroup.children.forEach((child, idx) => {
              const childPts = extractWorldSurfacePoints(child, 350);
              if (childPts.length >= 3) {
                const label = child.name || `Vessel ${idx + 1}`;
                subEntries.push({
                  id: `proc_vessel_${idx}`,
                  label,
                  worldPoints: childPts,
                });
              }
            });
          }
          if (pts.length >= 3) {
            next.push({
              id,
              label: meta.label,
              category: meta.category,
              clinicalNote: meta.clinicalNote,
              worldPoints: pts,
              ...(subEntries.length > 0 ? { subEntries } : {}),
            });
          }
        }
      });

      sampledStructures = next;
      sampledStructuresVersion++;
      cachedGeoKey = '';
    };

    const _dummyMat = new THREE.Matrix4();
    const _markerColor = new THREE.Color();
    const _balloonCenter = new THREE.Vector3();
    const _balloonQuat = new THREE.Quaternion();
    const _balloonRigidMat = new THREE.Matrix4();
    const _unitScale = new THREE.Vector3(1, 1, 1);

    const updateCaliperGeometry = (readings: ProximityReading[]) => {
      const show = propsRef.current.showCalipers;
      caliperGroup.visible = show;
      if (!show) return;

      const selected = propsRef.current.selectedOrganId;
      const visibleReadings = readings
        .filter(
          (r, idx) =>
            r.category === 'target_nerve' ||
            r.zone === 'danger' ||
            r.zone === 'caution' ||
            r.id === selected ||
            idx < 5,
        )
        .slice(0, maxCalipers);

      let lineVertIdx = 0;
      let markerIdx = 0;

      for (const r of visibleReadings) {
        const hex = ZONE_HEX[r.zone] ?? 0x94a3b8;
        _markerColor.setHex(hex);

        caliperPositions[lineVertIdx * 3] = r.closestBalloonPt[0];
        caliperPositions[lineVertIdx * 3 + 1] = r.closestBalloonPt[1];
        caliperPositions[lineVertIdx * 3 + 2] = r.closestBalloonPt[2];
        caliperColors[lineVertIdx * 3] = _markerColor.r;
        caliperColors[lineVertIdx * 3 + 1] = _markerColor.g;
        caliperColors[lineVertIdx * 3 + 2] = _markerColor.b;
        lineVertIdx++;

        caliperPositions[lineVertIdx * 3] = r.closestOrganPt[0];
        caliperPositions[lineVertIdx * 3 + 1] = r.closestOrganPt[1];
        caliperPositions[lineVertIdx * 3 + 2] = r.closestOrganPt[2];
        caliperColors[lineVertIdx * 3] = _markerColor.r;
        caliperColors[lineVertIdx * 3 + 1] = _markerColor.g;
        caliperColors[lineVertIdx * 3 + 2] = _markerColor.b;
        lineVertIdx++;

        _dummyMat.makeTranslation(
          r.closestBalloonPt[0],
          r.closestBalloonPt[1],
          r.closestBalloonPt[2],
        );
        markerInstanced.setMatrixAt(markerIdx, _dummyMat);
        markerInstanced.setColorAt(markerIdx, _markerColor);
        markerIdx++;

        _dummyMat.makeTranslation(
          r.closestOrganPt[0],
          r.closestOrganPt[1],
          r.closestOrganPt[2],
        );
        markerInstanced.setMatrixAt(markerIdx, _dummyMat);
        markerInstanced.setColorAt(markerIdx, _markerColor);
        markerIdx++;
      }

      caliperGeo.setDrawRange(0, lineVertIdx);
      (caliperGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (caliperGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;

      markerInstanced.count = markerIdx;
      markerInstanced.instanceMatrix.needsUpdate = true;
      if (markerInstanced.instanceColor) markerInstanced.instanceColor.needsUpdate = true;
    };

    const emitCtSliceFrame = () => {
      const axis = propsRef.current.sliceAxis;
      const posMm = propsRef.current.slicePositionMm;
      if (axis === 'none') {
        propsRef.current.onCtSliceUpdate(null);
        return;
      }

      const ctrls = propsRef.current.organControls;
      const activeLoaded = getActiveLoadedAbdomen();
      const sliceableOrgans: SliceableOrganEntry[] = [];

      const sliceOrder: OrganId[] = [
        'liver',
        'spleen',
        'pancreas',
        'kidney_l',
        'diaphragm',
        'stomach',
        'esophagus',
        'vessels',
        'vagus_anterior',
        'vagus_posterior',
        'phrenic_l',
      ];

      for (const id of sliceOrder) {
        const cfg = ctrls[id];
        if (!cfg || !cfg.visible) continue;
        const objects: THREE.Object3D[] = [];

        if (id === 'stomach' && customStomachObj) {
          objects.push(customStomachObj.group);
        } else if (activeLoaded?.mappedOrgans[id]?.length) {
          objects.push(...activeLoaded.mappedOrgans[id]!);
        } else if (anatomy.organGroups[id]) {
          objects.push(anatomy.organGroups[id]);
        }

        if (objects.length > 0) {
          sliceableOrgans.push({
            id,
            label: cfg.shortLabel,
            colorHex: cfg.colorHex,
            ctIntensity: ORGAN_CT_HOUNSFIELD[id] ?? 130,
            objects,
          });
        }
      }

      catheterHandles.root.updateMatrixWorld(true);
      const c = propsRef.current.catheter;
      const solved =
        latestSolved ??
        solveAndApplyCatheter(c.positionMm, c.rotationDeg, c);
      _balloonCenter.copy(solved.cryoCenter);
      _balloonQuat.copy(solved.quaternion);
      const effInfl = solved.feedback.cryoEffectiveInflationPct;
      const isotherms = computeIsothermRadiiMm(c.freezeTimeSec, effInfl);

      const frame = computeCtSliceFrame({
        axis,
        positionMm: posMm,
        organs: sliceableOrgans,
        balloonCenter: _balloonCenter,
        balloonQuaternion: _balloonQuat,
        balloonSemiAxes: solved.cryoSemiAxes,
        anchorCenter: solved.anchorCenter,
        anchorSemiAxes: solved.anchorSemiAxes,
        isotherms,
        freezeTimeSec: c.freezeTimeSec,
      });

      paint3DSliceCapCanvas(sliceCapCanvas, frame);
      sliceCapTexture.needsUpdate = true;
      propsRef.current.onCtSliceUpdate(frame);
    };

    const recomputeDistances = () => {
      const c = propsRef.current.catheter;
      const cohort = propsRef.current.cohort;

      const solved =
        latestSolved ??
        solveAndApplyCatheter(c.positionMm, c.rotationDeg, c);
      _balloonCenter.copy(solved.cryoCenter);
      _balloonQuat.copy(solved.quaternion);
      const semiAxes = solved.cryoSemiAxes;
      const effInfl = solved.feedback.cryoEffectiveInflationPct;
      const isotherms = computeIsothermRadiiMm(c.freezeTimeSec, effInfl);

      catheterHandles.updateFromPhysics(
        solved,
        isotherms,
        propsRef.current.showIsotherms,
        c.freezeTimeSec,
      );

      // Update shared GPU PBR thermal heatmap uniforms in O(1)
      _balloonRigidMat.compose(_balloonCenter, _balloonQuat, _unitScale);
      heatmapUniforms.uBalloonInvMat4.value.copy(_balloonRigidMat).invert();
      heatmapUniforms.uBalloonSemiAxes.value.copy(semiAxes);
      heatmapUniforms.uIsoRadii.value.set(
        isotherms.rNeg40C,
        isotherms.rNeg20C,
        isotherms.r0C,
      );
      const [t0, t2, t4, t6] = getEffectiveDepthCurveTempsC(
        c.freezeTimeSec,
        effInfl,
      );
      heatmapUniforms.uDepthTempsC.value.set(t0, t2, t4, t6);
      heatmapUniforms.uCryoActive.value =
        effInfl >= 15 ? THREE.MathUtils.clamp(c.freezeTimeSec / 35, 0, 1) : 0;
      heatmapUniforms.uFreezeProgress.value =
        effInfl >= 15 ? THREE.MathUtils.clamp(c.freezeTimeSec / 180, 0, 1.35) : 0;
      heatmapUniforms.uWallBufferMm.value = cohort.wallThicknessOffsetMm;
      heatmapUniforms.uHeatmapEnabled.value = propsRef.current.showHeatmap ? 1 : 0;

      const balloonPose = {
        center: _balloonCenter,
        quaternion: _balloonQuat,
        semiAxes,
      };

      const geoKey = [
        sampledStructuresVersion,
        cohort.hiatalShiftMm.toFixed(2),
        cohort.wallThicknessOffsetMm.toFixed(2),
        _balloonCenter.x.toFixed(2),
        _balloonCenter.y.toFixed(2),
        _balloonCenter.z.toFixed(2),
        _balloonQuat.x.toFixed(4),
        _balloonQuat.y.toFixed(4),
        _balloonQuat.z.toFixed(4),
        _balloonQuat.w.toFixed(4),
        semiAxes.x.toFixed(2),
        semiAxes.y.toFixed(2),
        semiAxes.z.toFixed(2),
      ].join('|');

      if (geoKey !== cachedGeoKey) {
        cachedGeoKey = geoKey;
        cachedProximityGeo = computeProximityGeometryCache(
          sampledStructures,
          balloonPose,
          cohort.wallThicknessOffsetMm,
        );
        cachedBandDistances = computeVagalBandDistances(
          balloonPose,
          cohort.hiatalShiftMm,
          64,
        );
      }

      const readings = evaluateReadingsFromCache(
        cachedProximityGeo,
        c.freezeTimeSec,
        effInfl,
      );
      latestReadings = readings;

      // Vagal Target Coverage % across 64 samples along cardia-fundus ablation band
      const { info: vagalCoverage, sampleTempsC } =
        evaluateVagalBandFromDistances(
          cachedBandDistances,
          c.freezeTimeSec,
          effInfl,
        );
      anatomy.updateAblationBandColors(sampleTempsC);

      // Stomach & Esophagus Lumen Containment check
      const containment = evaluateStomachContainment(
        _balloonCenter,
        customStomachObj ? customStomachObj.group : anatomy.organGroups.stomach,
        cohort.hiatalShiftMm,
        Boolean(customStomachObj),
      );

      updateCaliperGeometry(readings);
      propsRef.current.onReadingsUpdate(readings, vagalCoverage, containment);
      if (propsRef.current.sliceAxis !== 'none') {
        emitCtSliceFrame();
      }
    };

    // 10. Theme-Aware Anatomy Atelier Circular Hotspot Pins & Collision-Resolved Callouts
    interface HotspotDomEntry {
      pin: HTMLButtonElement;
      dot: HTMLSpanElement;
      pill: HTMLButtonElement;
      pillDot: HTMLSpanElement;
      pillText: HTMLSpanElement;
      line: SVGLineElement;
    }
    const labelNodes = new Map<OrganId, HotspotDomEntry>();
    const guideLabelNodes = new Map<string, HTMLDivElement>();
    const _projVec = new THREE.Vector3();
    const _projBalloon = new THREE.Vector3();

    const labelSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    labelSvg.setAttribute('class', 'absolute inset-0 w-full h-full pointer-events-none');
    if (labelLayerRef.current) {
      labelLayerRef.current.appendChild(labelSvg);
    }

    const updateGuideDimensionLabels = (w: number, h: number, isDark: boolean) => {
      const layer = labelLayerRef.current;
      if (!layer) return;

      if (!propsRef.current.showTargetGuide) {
        guideLabelNodes.forEach((el) => {
          el.style.opacity = '0';
        });
        return;
      }

      const anchors = targetGuide.getLabelAnchors();
      const defs: Array<{ id: string; text: string; pos: THREE.Vector3; accent: boolean }> = [
        { id: 'fundus4cm', text: '3.8 cm Fundus', pos: anchors.fundusMid, accent: false },
        { id: 'cardia4cm', text: '3.8 cm Cardia', pos: anchors.cardiaMid, accent: false },
        { id: 'ablation4x4', text: '3.8×3.8 Oblique Plane', pos: anchors.ablationMid, accent: true },
      ];

      for (const item of defs) {
        let el = guideLabelNodes.get(item.id);
        if (!el) {
          el = document.createElement('div');
          el.className =
            'absolute top-0 left-0 pointer-events-none font-mono text-[10px] tracking-tight whitespace-nowrap px-1.5 py-0.5 rounded-[4px] border transition-opacity duration-150';
          layer.appendChild(el);
          guideLabelNodes.set(item.id, el);
        }

        _projVec.copy(item.pos).project(camera);
        if (_projVec.z < -1 || _projVec.z > 1) {
          el.style.opacity = '0';
          continue;
        }
        const sx = (_projVec.x * 0.5 + 0.5) * w;
        const sy = (-_projVec.y * 0.5 + 0.5) * h;
        if (sx < 24 || sx > w - 24 || sy < 20 || sy > h - 86) {
          el.style.opacity = '0';
          continue;
        }

        el.textContent = item.text;
        el.style.backgroundColor = isDark
          ? 'rgba(16, 18, 21, 0.82)'
          : 'rgba(255, 255, 255, 0.90)';
        el.style.borderColor = item.accent
          ? isDark
            ? 'rgba(50, 159, 181, 0.65)'
            : 'rgba(14, 116, 144, 0.55)'
          : isDark
            ? 'rgba(226, 232, 240, 0.25)'
            : 'rgba(51, 65, 85, 0.28)';
        el.style.color = item.accent
          ? isDark
            ? '#7DD3FC'
            : '#0E7490'
          : isDark
            ? '#E2E8F0'
            : '#334155';
        el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -50%)`;
        el.style.opacity = '1';
      }
    };

    const updateProjectedLabels = () => {
      const layer = labelLayerRef.current;
      if (!layer) return;

      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const isDark = propsRef.current.theme === 'dark';

      if (!propsRef.current.showLabels && !propsRef.current.showTargetGuide) {
        layer.style.display = 'none';
        return;
      }
      layer.style.display = 'block';
      if (labelSvg.parentNode !== layer) {
        layer.appendChild(labelSvg);
      }

      updateGuideDimensionLabels(w, h, isDark);

      if (!propsRef.current.showLabels) {
        labelNodes.forEach((entry) => {
          entry.pin.style.opacity = '0';
          entry.pin.style.pointerEvents = 'none';
          entry.pill.style.opacity = '0';
          entry.pill.style.pointerEvents = 'none';
          entry.line.setAttribute('opacity', '0');
        });
        return;
      }

      const ctrls = propsRef.current.organControls;
      const selected = propsRef.current.selectedOrganId;

      _projBalloon.copy(_balloonCenter).project(camera);
      const balloonSx = (_projBalloon.x * 0.5 + 0.5) * w;

      // Prioritize clinically relevant structures and cap visible labels to prevent clutter
      const scored = latestReadings
        .filter((r) => ctrls[r.id]?.visible)
        .map((r) => {
          let priority = 0;
          if (r.id === selected) priority += 1000;
          if (r.zone === 'danger') priority += 500;
          else if (r.zone === 'caution') priority += 280;
          if (r.category === 'target_nerve') priority += 220;
          if (r.category === 'risk_vessel' && r.within5Cm) priority += 160;
          priority += Math.max(0, 80 - r.distanceMm);
          return { r, priority };
        })
        .sort((a, b) => b.priority - a.priority);

      const candidates = scored
        .filter(
          (item, idx) =>
            item.r.id === selected ||
            item.r.zone === 'danger' ||
            item.r.zone === 'caution' ||
            item.r.category === 'target_nerve' ||
            idx < 5,
        )
        .slice(0, 6);

      interface PendingCallout {
        r: ProximityReading;
        sx: number;
        sy: number;
        px: number;
        py: number;
        pillW: number;
        pillH: number;
        labelStr: string;
      }

      const projected: PendingCallout[] = [];
      const activeIds = new Set<OrganId>();
      const minY = 18;
      const maxY = Math.max(minY + 40, h - 84);

      for (const { r } of candidates) {
        _projVec.set(r.closestOrganPt[0], r.closestOrganPt[1], r.closestOrganPt[2]);
        _projVec.project(camera);
        if (_projVec.z < -1 || _projVec.z > 1) continue;

        const sx = (_projVec.x * 0.5 + 0.5) * w;
        const sy = (-_projVec.y * 0.5 + 0.5) * h;

        // Keep pins & labels clear of viewport edges and bottom overlay toolbar
        if (sx < 14 || sx > w - 14 || sy < 16 || sy > h - 84) continue;

        const shortName = ctrls[r.id]?.shortLabel ?? r.label;
        const labelStr = `${shortName} · ${r.distanceMm.toFixed(1)} mm · ${r.estimatedTempC.toFixed(1)}°C`;
        const side = sx < balloonSx - 8 ? -1 : 1;
        const pillW = Math.min(268, Math.max(124, labelStr.length * 6.6 + 34));
        const pillH = 24;
        const rawPx = sx + side * (pillW * 0.5 + 22);
        const px = THREE.MathUtils.clamp(rawPx, 16 + pillW * 0.5, w - 16 - pillW * 0.5);
        const py = THREE.MathUtils.clamp(sy - 6, minY, maxY);

        projected.push({ r, sx, sy, px, py, pillW, pillH, labelStr });
        activeIds.add(r.id);
      }

      // Collision relaxation for nearby screen-space callout pills
      projected.sort((a, b) => a.py - b.py);
      for (let pass = 0; pass < 8; pass++) {
        for (let i = 0; i < projected.length; i++) {
          for (let j = i + 1; j < projected.length; j++) {
            const a = projected[i];
            const b = projected[j];
            const minDx = (a.pillW + b.pillW) * 0.5 + 8;
            const minDy = a.pillH + 6;
            const dx = Math.abs(b.px - a.px);
            const dy = b.py - a.py;
            if (dx < minDx && Math.abs(dy) < minDy) {
              const push = (minDy - Math.abs(dy)) * 0.52;
              const dir = dy >= 0 ? 1 : -1;
              a.py = THREE.MathUtils.clamp(a.py - dir * push, minY, maxY);
              b.py = THREE.MathUtils.clamp(b.py + dir * push, minY, maxY);
            }
          }
        }
      }

      // Hide non-active hotspots
      labelNodes.forEach((entry, id) => {
        if (!activeIds.has(id)) {
          entry.pin.style.opacity = '0';
          entry.pin.style.pointerEvents = 'none';
          entry.pill.style.opacity = '0';
          entry.pill.style.pointerEvents = 'none';
          entry.line.setAttribute('opacity', '0');
        }
      });

      // Position and theme-style active circular hotspot pins & callout pills
      for (const item of projected) {
        const { r, sx, sy, px, py, pillW, pillH, labelStr } = item;
        let entry = labelNodes.get(r.id);
        if (!entry) {
          const pin = document.createElement('button');
          pin.type = 'button';
          pin.className =
            'absolute top-0 left-0 w-3.5 h-3.5 rounded-full flex items-center justify-center border transition-opacity duration-150 cursor-pointer focus:outline-none';
          const dot = document.createElement('span');
          dot.className = 'w-1.5 h-1.5 rounded-full';
          pin.appendChild(dot);
          pin.addEventListener('click', (ev) => {
            ev.stopPropagation();
            propsRef.current.onSelectOrgan(r.id);
          });

          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className =
            'absolute top-0 left-0 flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap border rounded-full backdrop-blur-md transition-opacity duration-150 cursor-pointer focus:outline-none';
          const pillDot = document.createElement('span');
          pillDot.className = 'w-1.5 h-1.5 rounded-full shrink-0';
          const pillText = document.createElement('span');
          pill.append(pillDot, pillText);
          pill.addEventListener('click', (ev) => {
            ev.stopPropagation();
            propsRef.current.onSelectOrgan(r.id);
          });

          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('stroke-width', '1');
          line.setAttribute('stroke-dasharray', '2 2');

          layer.appendChild(pin);
          layer.appendChild(pill);
          labelSvg.appendChild(line);
          entry = { pin, dot, pill, pillDot, pillText, line };
          labelNodes.set(r.id, entry);
        }

        const isSelected = r.id === selected;

        const accentColor = isDark
          ? r.zone === 'danger'
            ? '#DC4C58'
            : r.zone === 'caution'
              ? '#D68C2B'
              : r.zone === 'target_ablated'
                ? '#329FB5'
                : r.zone === 'target_cooling'
                  ? '#5AB4C8'
                  : r.category === 'target_nerve'
                    ? '#D6AD3A'
                    : '#8A909C'
          : r.zone === 'danger'
            ? '#C82836'
            : r.zone === 'caution'
              ? '#B45309'
              : r.zone === 'target_ablated'
                ? '#0E7490'
                : r.zone === 'target_cooling'
                  ? '#198CA8'
                  : r.category === 'target_nerve'
                    ? '#B58914'
                    : '#5E6470';

        const borderColor = isDark
          ? isSelected
            ? '#329FB5'
            : r.zone === 'danger'
              ? 'rgba(220, 76, 88, 0.65)'
              : r.zone === 'caution'
                ? 'rgba(214, 140, 43, 0.62)'
                : r.zone === 'target_ablated'
                  ? 'rgba(50, 159, 181, 0.65)'
                  : 'rgba(236, 238, 242, 0.16)'
          : isSelected
            ? '#0E7490'
            : r.zone === 'danger'
              ? 'rgba(200, 40, 54, 0.65)'
              : r.zone === 'caution'
                ? 'rgba(180, 83, 9, 0.6)'
                : r.zone === 'target_ablated'
                  ? 'rgba(14, 116, 144, 0.65)'
                  : 'rgba(20, 23, 28, 0.18)';

        const textColor = isDark
          ? r.zone === 'danger'
            ? '#F6B8BD'
            : r.zone === 'caution'
              ? '#F3D299'
              : r.zone === 'target_ablated'
                ? '#B4E0E8'
                : '#ECEEF2'
          : r.zone === 'danger'
            ? '#A61B26'
            : r.zone === 'caution'
              ? '#92400E'
              : r.zone === 'target_ablated'
                ? '#0E7490'
                : '#14171C';

        entry.pin.style.backgroundColor = isDark
          ? 'rgba(22, 24, 29, 0.90)'
          : 'rgba(255, 255, 255, 0.94)';
        entry.pin.style.borderColor = accentColor;
        entry.pin.style.boxShadow = isSelected
          ? `0 0 8px ${accentColor}`
          : isDark
            ? '0 1px 4px rgba(0, 0, 0, 0.6)'
            : '0 1px 4px rgba(20, 23, 28, 0.16)';
        entry.dot.style.backgroundColor = accentColor;
        entry.pin.style.transform = `translate3d(${Math.round(sx - 7)}px, ${Math.round(sy - 7)}px, 0) scale(${isSelected ? 1.25 : 1})`;
        entry.pin.style.opacity = '1';
        entry.pin.style.pointerEvents = 'auto';

        entry.pill.style.backgroundColor = isDark
          ? isSelected
            ? 'rgba(29, 32, 38, 0.95)'
            : 'rgba(22, 24, 29, 0.90)'
          : 'rgba(255, 255, 255, 0.95)';
        entry.pill.style.boxShadow = isDark
          ? '0 2px 8px rgba(0, 0, 0, 0.45)'
          : '0 2px 8px rgba(20, 23, 28, 0.08)';
        entry.pill.style.borderColor = borderColor;
        entry.pill.style.color = textColor;
        entry.pill.style.fontWeight = isSelected || r.zone === 'danger' ? '600' : '500';
        entry.pillDot.style.backgroundColor = accentColor;
        entry.pillText.textContent = labelStr;
        entry.pill.style.transform = `translate3d(${Math.round(px - pillW * 0.5)}px, ${Math.round(py - pillH * 0.5)}px, 0)`;
        entry.pill.style.opacity = '1';
        entry.pill.style.pointerEvents = 'auto';

        const edgeX = px > sx ? px - pillW * 0.5 : px + pillW * 0.5;
        entry.line.setAttribute('x1', sx.toFixed(1));
        entry.line.setAttribute('y1', sy.toFixed(1));
        entry.line.setAttribute('x2', edgeX.toFixed(1));
        entry.line.setAttribute('y2', py.toFixed(1));
        entry.line.setAttribute('stroke', borderColor);
        entry.line.setAttribute('opacity', '0.8');
      }
    };

    // 11. Smooth Damped Camera Choreography
    const camGoalPos = new THREE.Vector3(...initView.pos);
    const camGoalTarget = new THREE.Vector3(...initView.target);
    let camTransitionActive = false;

    const triggerCameraPreset = (preset: CameraPreset) => {
      const cfg = CAMERA_VIEWS[preset];
      camGoalPos.set(...cfg.pos);
      camGoalTarget.set(...cfg.target);
      camTransitionActive = true;
      requestRender();
    };

    const focusAblationCloseup = () => {
      const tx = (_balloonCenter.lengthSq() > 1 ? _balloonCenter.x : 135.6) - 4;
      const ty = (_balloonCenter.lengthSq() > 1 ? _balloonCenter.y : 119.0) + 5;
      const tz = (_balloonCenter.lengthSq() > 1 ? _balloonCenter.z : 98.9) - 5;
      camGoalTarget.set(tx, ty, tz);
      camGoalPos.set(tx + 18, ty + 22, tz + 128);
      camTransitionActive = true;
      requestRender();
    };

    controls.addEventListener('start', () => {
      camTransitionActive = false;
    });

    // 12. Render-on-Demand & Software-WebGL Paced Frame Loop
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(clock.getDelta(), 0.08);

        if (camTransitionActive) {
          const lambda = isSoftwareGl ? 14 : 6.5;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, camGoalPos.x, lambda, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, camGoalPos.y, lambda, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, camGoalPos.z, lambda, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, camGoalTarget.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, camGoalTarget.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, camGoalTarget.z, lambda, dt);

          if (
            camera.position.distanceTo(camGoalPos) < 0.8 &&
            controls.target.distanceTo(camGoalTarget) < 0.8
          ) {
            camera.position.copy(camGoalPos);
            controls.target.copy(camGoalTarget);
            camTransitionActive = false;
          } else {
            renderDirty = true;
          }
        }

        const didControlMove = controls.update();
        if (didControlMove && !isSoftwareGl) {
          renderDirty = true;
        }

        renderer.render(scene, camera);
        updateProjectedLabels();

        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', requestRender);

    // 13. Throttled Raycasting across BOTH Procedural and Active Loaded GLB/STL Organs
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let lastHoverTs = 0;

    const findOrganIdFromHit = (obj: THREE.Object3D | null): OrganId | null => {
      let curr: THREE.Object3D | null = obj;
      while (curr) {
        if (curr.userData?.organId) return curr.userData.organId as OrganId;
        curr = curr.parent;
      }
      return null;
    };

    const getRaycastRoots = (): THREE.Object3D[] => {
      const roots: THREE.Object3D[] = [anatomy.root];
      const activeLoaded = getActiveLoadedAbdomen();
      if (activeLoaded) roots.push(activeLoaded.root);
      return roots;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (isGizmoDragging) return;
      const now = performance.now();
      if (now - lastHoverTs < 60) return;
      lastHoverTs = now;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(getRaycastRoots(), true);
      const visibleHit = hits.find((h) => {
        const oid = findOrganIdFromHit(h.object);
        return oid && propsRef.current.organControls[oid]?.visible;
      });
      if (visibleHit) {
        const oid = findOrganIdFromHit(visibleHit.object);
        setHoveredLabel(oid ? propsRef.current.organControls[oid].label : null);
      } else {
        setHoveredLabel(null);
      }
    };

    let downPos = { x: 0, y: 0 };
    const handlePointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (isGizmoDragging) return;
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (dist > 5) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(getRaycastRoots(), true);
      const visibleHit = hits.find((h) => {
        const oid = findOrganIdFromHit(h.object);
        return (
          oid &&
          propsRef.current.organControls[oid]?.tracked &&
          propsRef.current.organControls[oid]?.visible
        );
      });
      if (visibleHit) {
        const oid = findOrganIdFromHit(visibleHit.object);
        propsRef.current.onSelectOrgan(oid);
      }
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    // 14. Imperative Sync Helpers
    const syncTheme = (mode: ThemeMode) => {
      const isDark = mode === 'dark';
      const bgHex = isDark ? '#101215' : '#F3F4F6';
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.FogExp2(bgHex, isDark ? 0.00072 : 0.00045);
      renderer.toneMappingExposure = isDark ? 1.12 : 1.04;

      if (isDark) {
        hemiLight.color.set('#D2E2F4');
        hemiLight.groundColor.set('#181A1F');
        hemiLight.intensity = 0.68;
        keyLight.color.set('#FFF5EB');
        keyLight.intensity = 1.85;
        rimLight.color.set('#7DD3FC');
        rimLight.intensity = 1.18;
        warmKicker.color.set('#FDA4AF');
        warmKicker.intensity = 0.56;
        underFill.color.set('#9CA3AF');
        underFill.intensity = 0.38;
        sliceFrameMat.color.set('#329FB5');
      } else {
        hemiLight.color.set('#FAFAFA');
        hemiLight.groundColor.set('#D1D5DB');
        hemiLight.intensity = 0.96;
        keyLight.color.set('#FFF7ED');
        keyLight.intensity = 1.58;
        rimLight.color.set('#93C5FD');
        rimLight.intensity = 0.72;
        warmKicker.color.set('#FBCFE8');
        warmKicker.intensity = 0.32;
        underFill.color.set('#E5E7EB');
        underFill.intensity = 0.44;
        sliceFrameMat.color.set('#0E7490');
      }

      stagePlinth.setTheme(isDark);
      targetGuide.setTheme(isDark);
      updateProjectedLabels();
      requestRender();
    };

    const syncCatheter = (c: CatheterState) => {
      if (!isGizmoDragging) {
        solveAndApplyCatheter(c.positionMm, c.rotationDeg, c);
      }

      if (c.gizmoMode === 'off') {
        tcHelper.visible = false;
        transformControls.enabled = false;
      } else {
        transformControls.setMode(c.gizmoMode);
        tcHelper.visible = true;
        transformControls.enabled = true;
      }

      recomputeDistances();
      requestRender();
    };

    const syncTargetGuide = (visible: boolean) => {
      targetGuide.setVisible(visible);
      updateProjectedLabels();
      requestRender();
    };

    const applyOrganMaterialState = (
      rootObj: THREE.Object3D,
      opacity: number,
      sliceActive: boolean,
    ) => {
      rootObj.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const isOpenSheet = Boolean(mesh.userData.isOpenSheet);
          const targetSide = isOpenSheet || sliceActive ? THREE.DoubleSide : THREE.FrontSide;
          const mats = Array.isArray(mesh.material)
            ? (mesh.material as THREE.MeshStandardMaterial[])
            : [mesh.material as THREE.MeshStandardMaterial];
          mats.forEach((m) => {
            if (!m) return;
            const isTransparent = opacity < 0.99;
            let changed = false;
            if (m.transparent !== isTransparent) {
              m.transparent = isTransparent;
              m.depthWrite = !isTransparent;
              changed = true;
            }
            if ('side' in m && m.side !== targetSide) {
              m.side = targetSide;
              changed = true;
            }
            if (changed) m.needsUpdate = true;
            m.opacity = opacity;
          });
        }
      });
    };

    const syncOrgans = (ctrls: Record<OrganId, OrganControlState>) => {
      // Show only the currently active loaded abdomen model
      loadedAbdomenModels.forEach((model, id) => {
        model.root.visible = id === activeModelId;
      });
      const activeLoaded = getActiveLoadedAbdomen();
      const sliceActive = propsRef.current.sliceAxis !== 'none';
      const hasGlbGiMesh = Boolean(
        activeLoaded?.mappedOrgans.stomach?.length && !customStomachObj,
      );

      (Object.keys(ctrls) as OrganId[]).forEach((id) => {
        const cfg = ctrls[id];
        const glbNodes = activeLoaded?.mappedOrgans[id];
        const hasGlbReplacement = Boolean(glbNodes && glbNodes.length > 0);
        const hasCustomStomach = Boolean(customStomachObj && id === 'stomach');
        // Real GLB GI mesh includes both the stomach and the real esophagus
        const replacedByGlbEsophagus = id === 'esophagus' && hasGlbGiMesh;

        const procGroup = anatomy.organGroups[id];
        if (procGroup) {
          procGroup.visible =
            cfg.visible &&
            !hasGlbReplacement &&
            !hasCustomStomach &&
            !replacedByGlbEsophagus;
          applyOrganMaterialState(procGroup, cfg.opacity, sliceActive);
        }

        if (glbNodes) {
          glbNodes.forEach((node) => {
            node.visible = cfg.visible && !hasCustomStomach;
            applyOrganMaterialState(node, cfg.opacity, sliceActive);
          });
        }

        if (customStomachObj && id === 'stomach') {
          customStomachObj.group.visible = cfg.visible;
          applyOrganMaterialState(customStomachObj.group, cfg.opacity, sliceActive);
        }
      });

      if (sliceActive) {
        emitCtSliceFrame();
      }
      requestRender();
    };

    const syncAnatomyModifiers = () => {
      const cohort = propsRef.current.cohort;
      const liverFactor = propsRef.current.liverEnlargement;

      // Apply modifiers to procedural baseline (including nerves/stomach/diaphragm)
      anatomy.applyCohortModifiers({
        liverEnlargement: liverFactor,
        hiatalShiftMm: cohort.hiatalShiftMm,
        spleenMedialShiftMm: cohort.spleenMedialShiftMm,
      });

      // Apply real-mesh left-lobe vertex deformation + spleen & hiatal shifts to active loaded GLB!
      const activeLoaded = getActiveLoadedAbdomen();
      if (activeLoaded) {
        activeLoaded.applyLiverEnlargement(liverFactor);
        activeLoaded.applySpleenMedialShift(cohort.spleenMedialShiftMm);
        activeLoaded.applyHiatalShift(cohort.hiatalShiftMm);
      }

      if (customStomachObj) {
        const cal = propsRef.current.stomachCalibration;
        customStomachObj.group.position.set(
          92 + cal.offsetMm[0],
          112 + cal.offsetMm[1] + cohort.hiatalShiftMm,
          98 + cal.offsetMm[2],
        );
        customStomachObj.group.updateMatrixWorld(true);
      }

      targetGuide.setHiatalShift(cohort.hiatalShiftMm);

      const c = propsRef.current.catheter;
      solveAndApplyCatheter(c.positionMm, c.rotationDeg, c);

      rebuildSampledGeometries();
      recomputeDistances();
      requestRender();
    };

    const syncCalibrations = () => {
      if (customStomachObj) {
        const cal = propsRef.current.stomachCalibration;
        customStomachObj.group.position.set(
          92 + cal.offsetMm[0],
          112 + cal.offsetMm[1] + propsRef.current.cohort.hiatalShiftMm,
          98 + cal.offsetMm[2],
        );
        customStomachObj.group.scale.setScalar(cal.scale);
        customStomachObj.group.rotation.set(
          THREE.MathUtils.degToRad(cal.rotationDeg[0]),
          THREE.MathUtils.degToRad(cal.rotationDeg[1]),
          THREE.MathUtils.degToRad(cal.rotationDeg[2]),
        );
        customStomachObj.group.updateMatrixWorld(true);
      }

      if (customCatheterObj) {
        const cal = propsRef.current.catheterCalibration;
        customCatheterObj.group.position.set(
          cal.offsetMm[0],
          cal.offsetMm[1],
          cal.offsetMm[2],
        );
        customCatheterObj.group.scale.setScalar(cal.scale);
        customCatheterObj.group.rotation.set(
          THREE.MathUtils.degToRad(cal.rotationDeg[0]),
          THREE.MathUtils.degToRad(cal.rotationDeg[1]),
          THREE.MathUtils.degToRad(cal.rotationDeg[2]),
        );
        customCatheterObj.group.updateMatrixWorld(true);
      }

      rebuildSampledGeometries();
      recomputeDistances();
      requestRender();
    };

    const syncSlice = (axis: SliceAxis, posMm: number) => {
      if (axis === 'none') {
        activeClippingPlane.set(new THREE.Vector3(0, -1, 0), 9999);
        sliceVisualGroup.visible = false;
        heatmapUniforms.uSliceActive.value = 0;
        heatmapUniforms.uSlicePlaneVec.value.set(0, -1, 0, 9999);
        propsRef.current.onCtSliceUpdate(null);
      } else if (axis === 'axial') {
        activeClippingPlane.set(new THREE.Vector3(0, -1, 0), posMm);
        sliceVisualGroup.visible = true;
        sliceVisualGroup.position.set(72, posMm, 82);
        sliceVisualGroup.rotation.set(Math.PI / 2, 0, 0);
        heatmapUniforms.uSliceActive.value = 1;
        heatmapUniforms.uSlicePlaneVec.value.set(0, -1, 0, posMm);
        emitCtSliceFrame();
      } else if (axis === 'coronal') {
        activeClippingPlane.set(new THREE.Vector3(0, 0, -1), posMm);
        sliceVisualGroup.visible = true;
        sliceVisualGroup.position.set(72, 122, posMm);
        sliceVisualGroup.rotation.set(0, 0, 0);
        heatmapUniforms.uSliceActive.value = 1;
        heatmapUniforms.uSlicePlaneVec.value.set(0, 0, -1, posMm);
        emitCtSliceFrame();
      } else {
        activeClippingPlane.set(new THREE.Vector3(-1, 0, 0), posMm);
        sliceVisualGroup.visible = true;
        sliceVisualGroup.position.set(posMm, 122, 82);
        sliceVisualGroup.rotation.set(0, Math.PI / 2, 0);
        heatmapUniforms.uSliceActive.value = 1;
        heatmapUniforms.uSlicePlaneVec.value.set(-1, 0, 0, posMm);
        emitCtSliceFrame();
      }
      syncOrgans(propsRef.current.organControls);
      requestRender();
    };

    const activateAbdomenModel = (modelId: string) => {
      if (modelId !== 'procedural' && !loadedAbdomenModels.has(modelId)) return;
      activeModelId = modelId;
      syncOrgans(propsRef.current.organControls);
      syncAnatomyModifiers();
      emitAssetInfo();
    };

    const registerLoadedAbdomen = (
      id: string,
      label: string,
      kind: AnatomyModelEntry['kind'],
      fileName: string,
      result: NormalizedGlbAbdomenResult,
    ) => {
      const existing = loadedAbdomenModels.get(id);
      if (existing) {
        scene.remove(existing.root);
        existing.dispose();
      }
      loadedAbdomenModels.set(id, result);
      scene.add(result.root);

      // Snap procedural vagal trunks once onto the real loaded GLB stomach & esophagus surface
      if (result.mappedOrgans.stomach && result.mappedOrgans.stomach.length > 0) {
        result.root.updateMatrixWorld(true);
        anatomy.snapNervesToGlbSurface(result.mappedOrgans.stomach);
      }

      const idx = modelEntries.findIndex((m) => m.id === id);
      const entry: AnatomyModelEntry = {
        id,
        label,
        kind,
        fileName,
        mappedNodeCount: result.mappedNodeNames.length,
      };
      if (idx >= 0) modelEntries[idx] = entry;
      else modelEntries.push(entry);

      activateAbdomenModel(id);
    };

    // 15. Asset Loader & Model Selector Imperative API
    loaderRef.current = {
      loadAbdomenAsset: async (file: File) => {
        try {
          propsRef.current.onAssetError(null);
          const result = await loadAndNormalizeAbdomenGlb(
            file,
            clippingPlanes,
            heatmapUniforms,
          );
          const isDefaultUmcg = file.name.toLowerCase().includes('abdomen_anatomy');
          const id = isDefaultUmcg ? 'umcg_default' : `custom_${customModelSeq++}`;
          const label = isDefaultUmcg
            ? `UMCG Abdomen (${file.name})`
            : `Imported (${file.name})`;
          registerLoadedAbdomen(
            id,
            label,
            isDefaultUmcg ? 'abdomen_glb' : 'custom_cad',
            file.name,
            result,
          );
        } catch (err) {
          propsRef.current.onAssetError(
            `Could not load ${file.name}: ${err instanceof Error ? err.message : 'Invalid 3D file'}`,
          );
        }
      },
      loadStomachAsset: async (file: File) => {
        try {
          propsRef.current.onAssetError(null);
          const loaded = await loadCustomAssetCad(file, 115, clippingPlanes, {
            defaultColorHex: '#D88C84',
            heatmapUniforms,
            solidCutHex: '#B8726B',
            opacity: propsRef.current.organControls.stomach.opacity,
          });
          if (customStomachObj) {
            scene.remove(customStomachObj.group);
            customStomachObj.dispose();
          }
          customStomachObj = loaded;
          scene.add(loaded.group);
          stomachAssetName = file.name;
          syncOrgans(propsRef.current.organControls);
          syncCalibrations();
          emitAssetInfo();
        } catch (err) {
          propsRef.current.onAssetError(
            `Could not load stomach CAD: ${err instanceof Error ? err.message : 'Invalid file'}`,
          );
        }
      },
      loadCatheterAsset: async (file: File) => {
        try {
          propsRef.current.onAssetError(null);
          const loaded = await loadCustomAssetCad(file, 44, clippingPlanes, {
            defaultColorHex: '#7DD3FC',
          });
          if (customCatheterObj) {
            catheterHandles.customModelSlot.remove(customCatheterObj.group);
            customCatheterObj.dispose();
          }
          customCatheterObj = loaded;
          catheterHandles.customModelSlot.add(loaded.group);
          catheterHandles.customModelSlot.visible = true;
          catheterHandles.proceduralParts.visible = false;
          catheterHandles.anchorGroup.visible = false;
          catheterAssetName = file.name;
          syncCalibrations();
          emitAssetInfo();
        } catch (err) {
          propsRef.current.onAssetError(
            `Could not load catheter CAD: ${err instanceof Error ? err.message : 'Invalid file'}`,
          );
        }
      },
      selectAnatomyModel: (modelId: string) => {
        activateAbdomenModel(modelId);
      },
      resetToProcedural: () => {
        if (customStomachObj) {
          scene.remove(customStomachObj.group);
          customStomachObj.dispose();
          customStomachObj = null;
          stomachAssetName = null;
        }
        if (customCatheterObj) {
          catheterHandles.customModelSlot.remove(customCatheterObj.group);
          customCatheterObj.dispose();
          customCatheterObj = null;
          catheterAssetName = null;
          catheterHandles.customModelSlot.visible = false;
          catheterHandles.proceduralParts.visible = true;
          catheterHandles.anchorGroup.visible = true;
        }
        propsRef.current.onAssetError(null);
        activateAbdomenModel('procedural');
      },
      focusAblationCloseup,
    };

    controllerRef.current = {
      requestRender,
      syncTheme,
      syncCatheter,
      syncOrgans,
      syncAnatomyModifiers,
      syncSlice,
      syncCalibrations,
      syncTargetGuide,
      triggerCameraPreset,
      recomputeDistances,
    };

    // 16. Auto-fetch `/models/abdomen_anatomy.glb` on startup (fallback to procedural cleanly)
    let cancelledStartup = false;
    (async () => {
      const fetched = await fetchDefaultAbdomenGlb(
        '/models/abdomen_anatomy.glb',
        clippingPlanes,
        heatmapUniforms,
      );
      if (cancelledStartup || disposed) {
        fetched?.dispose();
        return;
      }
      if (fetched) {
        autoFetchState = 'loaded';
        registerLoadedAbdomen(
          'umcg_default',
          'UMCG Abdomen (abdomen_anatomy.glb)',
          'abdomen_glb',
          'abdomen_anatomy.glb',
          fetched,
        );
      } else {
        autoFetchState = 'fallback';
        emitAssetInfo();
      }
    })();

    // ResizeObserver (handles side-rail collapse/expand smoothly) + Window Resize + WebGL Context Lost
    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      if (w < 2 || h < 2) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver = new ResizeObserver(() => handleResize());
    resizeObserver.observe(container);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    // Initial scene population
    syncTheme(propsRef.current.theme);
    targetGuide.setVisible(propsRef.current.showTargetGuide);
    targetGuide.setHiatalShift(propsRef.current.cohort.hiatalShiftMm);
    rebuildSampledGeometries();
    syncOrgans(propsRef.current.organControls);
    syncSlice(propsRef.current.sliceAxis, propsRef.current.slicePositionMm);
    syncCatheter(propsRef.current.catheter);
    emitAssetInfo();
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      cancelledStartup = true;
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      transformControls.dispose();
      controls.dispose();
      anatomy.dispose();
      catheterHandles.dispose();
      targetGuide.dispose();
      matFactory.dispose();
      loadedAbdomenModels.forEach((m) => m.dispose());
      loadedAbdomenModels.clear();
      customStomachObj?.dispose();
      customCatheterObj?.dispose();
      caliperGeo.dispose();
      caliperMat.dispose();
      markerGeo.dispose();
      markerMat.dispose();
      sliceFrameGeo.dispose();
      sliceFrameMat.dispose();
      sliceFillGeo.dispose();
      sliceFillMat.dispose();
      sliceCapTexture.dispose();
      stagePlinth.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      labelNodes.forEach((entry) => {
        entry.pin.remove();
        entry.pill.remove();
        entry.line.remove();
      });
      labelNodes.clear();
      guideLabelNodes.forEach((el) => el.remove());
      guideLabelNodes.clear();
      labelSvg.remove();
      controllerRef.current = null;
      loaderRef.current = null;
    };
  }, [loaderRef]);

  // Reactive sync bridges (never tear down WebGLRenderer)
  useEffect(() => {
    controllerRef.current?.syncTheme(theme);
  }, [theme]);
  useEffect(() => {
    controllerRef.current?.syncCatheter(catheter);
  }, [
    catheter.positionMm[0],
    catheter.positionMm[1],
    catheter.positionMm[2],
    catheter.rotationDeg[0],
    catheter.rotationDeg[1],
    catheter.rotationDeg[2],
    catheter.anchorInflationPct,
    catheter.inflationPct,
    catheter.freezeTimeSec,
    catheter.gizmoMode,
    showIsotherms,
    showHeatmap,
    showCalipers,
    selectedOrganId,
  ]);

  useEffect(() => {
    controllerRef.current?.syncOrgans(organControls);
  }, [organControls]);

  useEffect(() => {
    controllerRef.current?.syncAnatomyModifiers();
  }, [
    liverEnlargement,
    cohort.id,
    cohort.hiatalShiftMm,
    cohort.spleenMedialShiftMm,
    cohort.wallThicknessOffsetMm,
  ]);

  useEffect(() => {
    controllerRef.current?.syncCalibrations();
  }, [stomachCalibration, catheterCalibration]);

  useEffect(() => {
    controllerRef.current?.syncSlice(sliceAxis, slicePositionMm);
  }, [sliceAxis, slicePositionMm]);

  useEffect(() => {
    controllerRef.current?.triggerCameraPreset(cameraPreset);
  }, [cameraPreset, cameraTriggerId]);

  useEffect(() => {
    controllerRef.current?.syncTargetGuide(showTargetGuide);
  }, [showTargetGuide]);

  useEffect(() => {
    controllerRef.current?.requestRender();
  }, [showLabels]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (
      !lower.endsWith('.glb') &&
      !lower.endsWith('.gltf') &&
      !lower.endsWith('.stl') &&
      !lower.endsWith('.obj')
    ) {
      onAssetError('Please drop a .glb, .gltf, .stl, or .obj 3D anatomy/CAD file.');
      return;
    }
    await loaderRef.current?.loadAbdomenAsset(file);
  };

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-background"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div
        ref={mountRef}
        className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
      />

      <div
        ref={labelLayerRef}
        className="absolute inset-0 pointer-events-none z-10 overflow-hidden"
      />

      {hoveredLabel && (
        <div className="pointer-events-none absolute top-3 left-3 z-20 px-2.5 py-1 bg-surface border border-border rounded text-xs text-foreground font-medium shadow-sm">
          {hoveredLabel}
        </div>
      )}

      {isDragOver && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-background/90 border-2 border-dashed border-accent">
          <div className="text-center px-6 py-4 bg-surface border border-border rounded-md shadow-lg">
            <p className="text-sm font-semibold text-accent">
              Drop 3D Anatomy or CAD Model (.glb / .stl / .obj)
            </p>
            <p className="text-xs text-muted mt-1">
              Adds to Model Selector, patches proximity heatmap shader, and refreshes millimeter distance calculations
            </p>
          </div>
        </div>
      )}

      {contextLost && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background">
          <div className="max-w-md px-6 py-5 bg-surface border border-border rounded-md text-center shadow-lg">
            <p className="text-sm font-semibold text-foreground">
              3D Graphics Context Suspended
            </p>
            <p className="text-xs text-muted mt-2">
              Your browser temporarily paused WebGL acceleration. Reload the tab to restore the anatomical stage.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
