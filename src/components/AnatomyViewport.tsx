import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  CameraPreset,
  CatheterState,
  LoadedAssetInfo,
  OrganControlState,
  OrganId,
  ProximityReading,
  SliceAxis,
} from '../types/clinical';
import { computeIsothermRadiiMm } from '../engine/cryoPhysics';
import {
  computeAllProximityReadings,
  extractWorldSurfacePoints,
  type SampledStructureGeometry,
} from '../engine/distanceEngine';
import { createProceduralMaterialFactory } from '../scene/proceduralMaterials';
import { buildProceduralUpperAbdomen, type ProceduralAnatomyHandles } from '../scene/anatomyBuilder';
import { buildBlizzardCryocatheter, type CryoCatheterHandles } from '../scene/catheterBuilder';
import {
  loadAndNormalizeAbdomenGlb,
  loadCustomAssetGlb,
  type NormalizedGlbAbdomenResult,
} from '../scene/glbNormalizer';

export interface ViewportAssetLoaderRef {
  loadAbdomenGlb: (file: File) => Promise<void>;
  loadStomachGlb: (file: File) => Promise<void>;
  loadCatheterGlb: (file: File) => Promise<void>;
  resetToProcedural: () => void;
}

interface AnatomyViewportProps {
  catheter: CatheterState;
  onCatheterTransform: (posMm: [number, number, number], rotDeg: [number, number, number]) => void;
  organControls: Record<OrganId, OrganControlState>;
  liverEnlargement: number;
  cameraPreset: CameraPreset;
  cameraTriggerId: number;
  sliceAxis: SliceAxis;
  slicePositionMm: number;
  showIsotherms: boolean;
  showCalipers: boolean;
  showLabels: boolean;
  selectedOrganId: OrganId | null;
  onSelectOrgan: (id: OrganId | null) => void;
  onReadingsUpdate: (readings: ProximityReading[]) => void;
  onAssetsChange: (info: LoadedAssetInfo) => void;
  onAssetError: (msg: string | null) => void;
  loaderRef: React.MutableRefObject<ViewportAssetLoaderRef | null>;
}

const CAMERA_VIEWS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  surgical: {
    pos: [122, 166, 358],
    target: [86, 124, 86],
  },
  axial: {
    pos: [88, 430, 92],
    target: [88, 126, 88],
  },
  coronal: {
    pos: [84, 130, 392],
    target: [84, 126, 86],
  },
  endoluminal: {
    pos: [67, 166, 84],
    target: [101, 131, 96],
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

export const AnatomyViewport: React.FC<AnatomyViewportProps> = ({
  catheter,
  onCatheterTransform,
  organControls,
  liverEnlargement,
  cameraPreset,
  cameraTriggerId,
  sliceAxis,
  slicePositionMm,
  showIsotherms,
  showCalipers,
  showLabels,
  selectedOrganId,
  onSelectOrgan,
  onReadingsUpdate,
  onAssetsChange,
  onAssetError,
  loaderRef,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelLayerRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  // Store latest props & callbacks in refs so WebGL scene never unmounts on UI updates
  const propsRef = useRef({
    catheter,
    onCatheterTransform,
    organControls,
    liverEnlargement,
    sliceAxis,
    slicePositionMm,
    showIsotherms,
    showCalipers,
    showLabels,
    selectedOrganId,
    onSelectOrgan,
    onReadingsUpdate,
    onAssetsChange,
    onAssetError,
  });
  propsRef.current = {
    catheter,
    onCatheterTransform,
    organControls,
    liverEnlargement,
    sliceAxis,
    slicePositionMm,
    showIsotherms,
    showCalipers,
    showLabels,
    selectedOrganId,
    onSelectOrgan,
    onReadingsUpdate,
    onAssetsChange,
    onAssetError,
  };

  // Internal scene controller ref for imperative sync effects
  const controllerRef = useRef<{
    requestRender: () => void;
    syncCatheter: (c: CatheterState) => void;
    syncOrgans: (controls: Record<OrganId, OrganControlState>) => void;
    syncLiver: (factor: number) => void;
    syncSlice: (axis: SliceAxis, posMm: number) => void;
    triggerCameraPreset: (preset: CameraPreset) => void;
    recomputeDistances: () => void;
  } | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    // 1. Renderer & Color Pipeline
    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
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

    // 2. Scene, Horizon Fog & Studio RoomEnvironment PBR
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070B12');
    scene.fog = new THREE.FogExp2('#070B12', 0.00085);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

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

    // 4. Balanced 3-Point Surgical Studio Lighting (Warm Key + Cool Fill + Cryo Rim)
    const hemiLight = new THREE.HemisphereLight('#B8D4F5', '#1B2536', 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF3E6', 1.65);
    keyLight.position.set(170, 290, 280);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 60;
      keyLight.shadow.camera.far = 680;
      keyLight.shadow.camera.left = -220;
      keyLight.shadow.camera.right = 220;
      keyLight.shadow.camera.top = 220;
      keyLight.shadow.camera.bottom = -220;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.04;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#7DD3FC', 0.95);
    rimLight.position.set(-140, 170, -180);
    scene.add(rimLight);

    const underFill = new THREE.DirectionalLight('#94A3B8', 0.42);
    underFill.position.set(80, -120, 120);
    scene.add(underFill);

    // Subtle spatial calibration floor grid (at Y = 2 mm, below abdomen)
    const gridHelper = new THREE.GridHelper(360, 18, 0x1e293b, 0x111827);
    gridHelper.position.set(70, 2, 75);
    const gridMats = Array.isArray(gridHelper.material)
      ? gridHelper.material
      : [gridHelper.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.45;
      m.polygonOffset = true;
      m.polygonOffsetFactor = 1;
      m.polygonOffsetUnits = 1;
    });
    scene.add(gridHelper);

    // 5. Hardware CT Clipping Plane + Visual Slice Reticle Frame
    const activeClippingPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 9999);
    const clippingPlanes = [activeClippingPlane];

    const sliceFrameGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(310, 250));
    const sliceFrameMat = new THREE.LineBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.72,
    });
    const sliceFrame = new THREE.LineSegments(sliceFrameGeo, sliceFrameMat);
    const sliceFillGeo = new THREE.PlaneGeometry(310, 250);
    const sliceFillMat = new THREE.MeshBasicMaterial({
      color: '#0EA5E9',
      transparent: true,
      opacity: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sliceFill = new THREE.Mesh(sliceFillGeo, sliceFillMat);
    const sliceVisualGroup = new THREE.Group();
    sliceVisualGroup.add(sliceFrame, sliceFill);
    sliceVisualGroup.visible = false;
    scene.add(sliceVisualGroup);

    // 6. Build Procedural Upper Abdominal Anatomy + Blizzard Cryocatheter
    const matFactory = createProceduralMaterialFactory(
      renderer.capabilities.getMaxAnisotropy(),
      clippingPlanes,
    );
    const anatomy: ProceduralAnatomyHandles = buildProceduralUpperAbdomen(
      matFactory,
      clippingPlanes,
    );
    scene.add(anatomy.root);

    const catheterHandles: CryoCatheterHandles = buildBlizzardCryocatheter(
      matFactory,
      isSoftwareGl,
    );
    scene.add(catheterHandles.root);
    scene.add(catheterHandles.shaftMesh);

    // Loaded custom GLB references
    let loadedUmcgAbdomen: NormalizedGlbAbdomenResult | null = null;
    let customStomachObj: { group: THREE.Group; dispose: () => void } | null = null;
    let customCatheterObj: { group: THREE.Group; dispose: () => void } | null = null;
    const assetInfo: LoadedAssetInfo = {
      abdomenGlbName: null,
      stomachGlbName: null,
      catheterGlbName: null,
      mappedNodes: [],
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

    transformControls.addEventListener('objectChange', () => {
      if (!isGizmoDragging) return;
      // Clamp catheter inside realistic upper abdominal surgical volume
      catheterHandles.root.position.x = THREE.MathUtils.clamp(
        catheterHandles.root.position.x,
        15,
        165,
      );
      catheterHandles.root.position.y = THREE.MathUtils.clamp(
        catheterHandles.root.position.y,
        55,
        175,
      );
      catheterHandles.root.position.z = THREE.MathUtils.clamp(
        catheterHandles.root.position.z,
        35,
        155,
      );
      catheterHandles.updateShaftToEsophagus();
      recomputeDistances();

      const p = catheterHandles.root.position;
      const e = catheterHandles.root.rotation;
      propsRef.current.onCatheterTransform(
        [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, Math.round(p.z * 10) / 10],
        [
          Math.round(THREE.MathUtils.radToDeg(e.x)),
          Math.round(THREE.MathUtils.radToDeg(e.y)),
          Math.round(THREE.MathUtils.radToDeg(e.z)),
        ],
      );
      requestRender();
    });

    // 9. Sampled Surface Vertex Cache for Real-Time Surface-to-Surface Distance Math
    let sampledStructures: SampledStructureGeometry[] = [];
    let latestReadings: ProximityReading[] = [];

    const rebuildSampledGeometries = () => {
      const next: SampledStructureGeometry[] = [];
      const ctrls = propsRef.current.organControls;

      (Object.keys(ctrls) as OrganId[]).forEach((id) => {
        const meta = ctrls[id];
        if (!meta.tracked) return;

        // If a UMCG GLB mapped this organ, sample the real GLB mesh vertices!
        const glbNodes = loadedUmcgAbdomen?.mappedOrgans[id];
        if (glbNodes && glbNodes.length > 0) {
          const tempGroup = new THREE.Group();
          const allPts: number[] = [];
          for (const node of glbNodes) {
            const pts = extractWorldSurfacePoints(node, 650);
            for (let i = 0; i < pts.length; i++) allPts.push(pts[i]);
          }
          if (allPts.length >= 3) {
            next.push({
              id,
              label: meta.label,
              category: meta.category,
              clinicalNote: meta.clinicalNote,
              worldPoints: new Float32Array(allPts),
            });
            tempGroup.clear();
            return;
          }
        }

        // Otherwise sample our mm-calibrated procedural organ/nerve meshes
        const procGroup = anatomy.organGroups[id];
        if (procGroup) {
          const pts = extractWorldSurfacePoints(procGroup, 850);
          if (pts.length >= 3) {
            next.push({
              id,
              label: meta.label,
              category: meta.category,
              clinicalNote: meta.clinicalNote,
              worldPoints: pts,
            });
          }
        }
      });

      sampledStructures = next;
    };

    const _dummyMat = new THREE.Matrix4();
    const _markerColor = new THREE.Color();
    const _balloonCenter = new THREE.Vector3();
    const _balloonQuat = new THREE.Quaternion();

    const updateCaliperGeometry = (readings: ProximityReading[]) => {
      const show = propsRef.current.showCalipers;
      caliperGroup.visible = show;
      if (!show) return;

      const selected = propsRef.current.selectedOrganId;
      // Show calipers for target nerves, any caution/danger structure, the selected organ, and top 4 closest organs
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

    const recomputeDistances = () => {
      const c = propsRef.current.catheter;
      catheterHandles.root.updateMatrixWorld(true);
      catheterHandles.root.getWorldPosition(_balloonCenter);
      catheterHandles.root.getWorldQuaternion(_balloonQuat);
      const semiAxes = catheterHandles.getBalloonSemiAxesMm(c.inflationPct);

      const isotherms = computeIsothermRadiiMm(c.freezeTimeSec, c.inflationPct);
      catheterHandles.updateState(
        c.inflationPct,
        isotherms,
        propsRef.current.showIsotherms,
        c.freezeTimeSec,
      );

      const readings = computeAllProximityReadings(
        sampledStructures,
        {
          center: _balloonCenter,
          quaternion: _balloonQuat,
          semiAxes,
        },
        c.freezeTimeSec,
        c.inflationPct,
      );
      latestReadings = readings;

      const riskMap: Partial<Record<OrganId, { zone: string; tempC: number }>> = {};
      readings.forEach((r) => {
        riskMap[r.id] = { zone: r.zone, tempC: r.estimatedTempC };
      });
      anatomy.updateOrganRiskVisuals(riskMap);
      updateCaliperGeometry(readings);
      propsRef.current.onReadingsUpdate(readings);
    };

    // 10. Projected 2D Callout Labels (Zero React re-renders during orbit!)
    const labelNodes = new Map<OrganId, HTMLDivElement>();
    const _projVec = new THREE.Vector3();

    const updateProjectedLabels = () => {
      const layer = labelLayerRef.current;
      if (!layer) return;

      if (!propsRef.current.showLabels) {
        layer.style.display = 'none';
        return;
      }
      layer.style.display = 'block';

      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const ctrls = propsRef.current.organControls;
      const selected = propsRef.current.selectedOrganId;

      // Pick key callouts to avoid visual clutter
      const showSet = new Set<OrganId>();
      latestReadings.forEach((r, idx) => {
        if (
          r.id === selected ||
          r.zone === 'danger' ||
          r.zone === 'caution' ||
          r.category === 'target_nerve' ||
          idx < 5
        ) {
          if (ctrls[r.id]?.visible) showSet.add(r.id);
        }
      });

      latestReadings.forEach((r) => {
        let el = labelNodes.get(r.id);
        const shouldShow = showSet.has(r.id);
        if (!shouldShow) {
          if (el) el.style.opacity = '0';
          return;
        }

        if (!el) {
          el = document.createElement('div');
          el.className =
            'absolute top-0 left-0 pointer-events-none px-1.5 py-0.5 text-[11px] font-mono tabular-nums whitespace-nowrap border rounded-[3px] transition-opacity duration-100';
          layer.appendChild(el);
          labelNodes.set(r.id, el);
        }

        _projVec.set(r.closestOrganPt[0], r.closestOrganPt[1], r.closestOrganPt[2]);
        _projVec.project(camera);

        if (_projVec.z < -1 || _projVec.z > 1) {
          el.style.opacity = '0';
          return;
        }

        const sx = (_projVec.x * 0.5 + 0.5) * w;
        const sy = (-_projVec.y * 0.5 + 0.5) * h;

        if (sx < 12 || sx > w - 12 || sy < 56 || sy > h - 180) {
          el.style.opacity = '0';
          return;
        }

        const shortName = ctrls[r.id]?.shortLabel ?? r.label;
        const tempStr =
          propsRef.current.catheter.freezeTimeSec >= 5
            ? ` · ${r.estimatedTempC >= 0 ? '+' : ''}${r.estimatedTempC.toFixed(0)}°C`
            : '';

        const borderColor =
          r.zone === 'danger'
            ? '#F43F5E'
            : r.zone === 'caution'
              ? '#F59E0B'
              : r.zone === 'target_ablated'
                ? '#38BDF8'
                : r.id === selected
                  ? '#7DD3FC'
                  : '#334155';
        const textColor =
          r.zone === 'danger'
            ? '#FDA4AF'
            : r.zone === 'caution'
              ? '#FDE68A'
              : r.zone === 'target_ablated'
                ? '#BAE6FD'
                : '#E2E8F0';

        el.style.backgroundColor = 'rgba(7, 11, 18, 0.86)';
        el.style.borderColor = borderColor;
        el.style.color = textColor;
        el.textContent = `${shortName} ${r.distanceMm.toFixed(1)} mm${tempStr}`;
        el.style.transform = `translate3d(${Math.round(sx + 8)}px, ${Math.round(sy - 12)}px, 0)`;
        el.style.opacity = '1';
      });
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

    // 13. Throttled Raycasting for Hover & Click-to-Select Organ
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

    const handlePointerMove = (e: PointerEvent) => {
      if (isGizmoDragging) return;
      const now = performance.now();
      if (now - lastHoverTs < 60) return;
      lastHoverTs = now;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(anatomy.root.children, true);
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
      const hits = raycaster.intersectObjects(anatomy.root.children, true);
      const visibleHit = hits.find((h) => {
        const oid = findOrganIdFromHit(h.object);
        return oid && propsRef.current.organControls[oid]?.tracked && propsRef.current.organControls[oid]?.visible;
      });
      if (visibleHit) {
        const oid = findOrganIdFromHit(visibleHit.object);
        propsRef.current.onSelectOrgan(oid);
      }
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    // 14. Sync Imperative Helpers
    const syncCatheter = (c: CatheterState) => {
      if (!isGizmoDragging) {
        catheterHandles.root.position.set(c.positionMm[0], c.positionMm[1], c.positionMm[2]);
        catheterHandles.root.rotation.set(
          THREE.MathUtils.degToRad(c.rotationDeg[0]),
          THREE.MathUtils.degToRad(c.rotationDeg[1]),
          THREE.MathUtils.degToRad(c.rotationDeg[2]),
          'XYZ',
        );
      }
      catheterHandles.updateShaftToEsophagus();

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

    const syncOrgans = (ctrls: Record<OrganId, OrganControlState>) => {
      (Object.keys(ctrls) as OrganId[]).forEach((id) => {
        const cfg = ctrls[id];
        const glbNodes = loadedUmcgAbdomen?.mappedOrgans[id];
        const hasGlbReplacement = Boolean(glbNodes && glbNodes.length > 0 && id !== 'stomach');
        const hasCustomStomach = Boolean(customStomachObj && id === 'stomach');

        // Procedural organ visibility/opacity
        const procGroup = anatomy.organGroups[id];
        if (procGroup) {
          procGroup.visible = cfg.visible && !hasGlbReplacement && !hasCustomStomach;
          procGroup.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const m = (obj as THREE.Mesh).material as THREE.MeshPhysicalMaterial;
              if (m && 'opacity' in m) {
                const isTransparent = cfg.opacity < 0.99;
                if (m.transparent !== isTransparent) {
                  m.transparent = isTransparent;
                  m.depthWrite = !isTransparent;
                  m.needsUpdate = true;
                }
                m.opacity = cfg.opacity;
              }
            }
          });
        }

        // UMCG GLB mapped nodes visibility/opacity
        if (glbNodes && id !== 'stomach') {
          glbNodes.forEach((node) => {
            node.visible = cfg.visible;
            node.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh) {
                const mats = Array.isArray((obj as THREE.Mesh).material)
                  ? ((obj as THREE.Mesh).material as THREE.MeshStandardMaterial[])
                  : [(obj as THREE.Mesh).material as THREE.MeshStandardMaterial];
                mats.forEach((m) => {
                  if (!m) return;
                  const isTransparent = cfg.opacity < 0.99;
                  if (m.transparent !== isTransparent) {
                    m.transparent = isTransparent;
                    m.depthWrite = !isTransparent;
                    m.needsUpdate = true;
                  }
                  m.opacity = cfg.opacity;
                });
              }
            });
          });
        }

        // Custom stomach slot
        if (customStomachObj && id === 'stomach') {
          customStomachObj.group.visible = cfg.visible;
          customStomachObj.group.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const mats = Array.isArray((obj as THREE.Mesh).material)
                ? ((obj as THREE.Mesh).material as THREE.MeshStandardMaterial[])
                : [(obj as THREE.Mesh).material as THREE.MeshStandardMaterial];
              mats.forEach((m) => {
                if (!m) return;
                const isTransparent = cfg.opacity < 0.99;
                m.transparent = isTransparent;
                m.depthWrite = !isTransparent;
                m.opacity = cfg.opacity;
              });
            }
          });
        }
      });
      requestRender();
    };

    const syncLiver = (factor: number) => {
      anatomy.setLiverEnlargement(factor);
      // If UMCG liver GLB is loaded, gently scale its left lateral direction (+X) as well
      const glbLiver = loadedUmcgAbdomen?.mappedOrgans.liver;
      if (glbLiver && glbLiver.length > 0) {
        glbLiver.forEach((n) => {
          n.scale.set(1 + factor * 0.22, 1, 1);
          n.updateMatrixWorld(true);
        });
      }
      rebuildSampledGeometries();
      recomputeDistances();
      requestRender();
    };

    const syncSlice = (axis: SliceAxis, posMm: number) => {
      if (axis === 'none') {
        activeClippingPlane.set(new THREE.Vector3(0, -1, 0), 9999);
        sliceVisualGroup.visible = false;
      } else if (axis === 'axial') {
        // Horizontal CT slice (Y-plane)
        activeClippingPlane.set(new THREE.Vector3(0, -1, 0), posMm);
        sliceVisualGroup.visible = true;
        sliceVisualGroup.position.set(72, posMm, 82);
        sliceVisualGroup.rotation.set(Math.PI / 2, 0, 0);
      } else if (axis === 'coronal') {
        // Anterior-posterior CT slice (Z-plane)
        activeClippingPlane.set(new THREE.Vector3(0, 0, -1), posMm);
        sliceVisualGroup.visible = true;
        sliceVisualGroup.position.set(72, 122, posMm);
        sliceVisualGroup.rotation.set(0, 0, 0);
      } else {
        // Sagittal CT slice (X-plane)
        activeClippingPlane.set(new THREE.Vector3(-1, 0, 0), posMm);
        sliceVisualGroup.visible = true;
        sliceVisualGroup.position.set(posMm, 122, 82);
        sliceVisualGroup.rotation.set(0, Math.PI / 2, 0);
      }
      requestRender();
    };

    // 15. GLB Drop & Slot Hot-Swap Handlers
    loaderRef.current = {
      loadAbdomenGlb: async (file: File) => {
        try {
          propsRef.current.onAssetError(null);
          const result = await loadAndNormalizeAbdomenGlb(file, clippingPlanes);
          if (loadedUmcgAbdomen) {
            scene.remove(loadedUmcgAbdomen.root);
            loadedUmcgAbdomen.dispose();
          }
          loadedUmcgAbdomen = result;
          // Hide merged Intestine_Small_Dunne_darms by default if user wants translucent procedural stomach intact
          if (result.mappedOrgans.stomach) {
            result.mappedOrgans.stomach.forEach((n) => {
              n.visible = false;
            });
          }
          scene.add(result.root);
          assetInfo.abdomenGlbName = file.name;
          assetInfo.mappedNodes = result.mappedNodeNames;
          propsRef.current.onAssetsChange({ ...assetInfo });

          syncOrgans(propsRef.current.organControls);
          rebuildSampledGeometries();
          recomputeDistances();
          requestRender();
        } catch (err) {
          propsRef.current.onAssetError(
            `Could not load ${file.name}: ${err instanceof Error ? err.message : 'Invalid GLB file'}`,
          );
        }
      },
      loadStomachGlb: async (file: File) => {
        try {
          propsRef.current.onAssetError(null);
          const loaded = await loadCustomAssetGlb(file, 115, clippingPlanes);
          if (customStomachObj) {
            scene.remove(customStomachObj.group);
            customStomachObj.dispose();
          }
          loaded.group.position.set(92, 112, 98);
          customStomachObj = loaded;
          scene.add(loaded.group);
          assetInfo.stomachGlbName = file.name;
          propsRef.current.onAssetsChange({ ...assetInfo });
          syncOrgans(propsRef.current.organControls);
          requestRender();
        } catch (err) {
          propsRef.current.onAssetError(
            `Could not load stomach GLB: ${err instanceof Error ? err.message : 'Invalid GLB'}`,
          );
        }
      },
      loadCatheterGlb: async (file: File) => {
        try {
          propsRef.current.onAssetError(null);
          const loaded = await loadCustomAssetGlb(file, 44, clippingPlanes);
          if (customCatheterObj) {
            catheterHandles.customModelSlot.remove(customCatheterObj.group);
            customCatheterObj.dispose();
          }
          customCatheterObj = loaded;
          catheterHandles.customModelSlot.add(loaded.group);
          catheterHandles.customModelSlot.visible = true;
          catheterHandles.proceduralParts.visible = false;
          assetInfo.catheterGlbName = file.name;
          propsRef.current.onAssetsChange({ ...assetInfo });
          requestRender();
        } catch (err) {
          propsRef.current.onAssetError(
            `Could not load catheter GLB: ${err instanceof Error ? err.message : 'Invalid GLB'}`,
          );
        }
      },
      resetToProcedural: () => {
        if (loadedUmcgAbdomen) {
          scene.remove(loadedUmcgAbdomen.root);
          loadedUmcgAbdomen.dispose();
          loadedUmcgAbdomen = null;
        }
        if (customStomachObj) {
          scene.remove(customStomachObj.group);
          customStomachObj.dispose();
          customStomachObj = null;
        }
        if (customCatheterObj) {
          catheterHandles.customModelSlot.remove(customCatheterObj.group);
          customCatheterObj.dispose();
          customCatheterObj = null;
          catheterHandles.customModelSlot.visible = false;
          catheterHandles.proceduralParts.visible = true;
        }
        assetInfo.abdomenGlbName = null;
        assetInfo.stomachGlbName = null;
        assetInfo.catheterGlbName = null;
        assetInfo.mappedNodes = [];
        propsRef.current.onAssetsChange({ ...assetInfo });
        propsRef.current.onAssetError(null);
        syncOrgans(propsRef.current.organControls);
        rebuildSampledGeometries();
        recomputeDistances();
        requestRender();
      },
    };

    controllerRef.current = {
      requestRender,
      syncCatheter,
      syncOrgans,
      syncLiver,
      syncSlice,
      triggerCameraPreset,
      recomputeDistances,
    };

    // Resize & WebGL Context Lost Listeners
    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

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

    // Initial scene population & shader pre-warm
    rebuildSampledGeometries();
    syncOrgans(propsRef.current.organControls);
    syncSlice(propsRef.current.sliceAxis, propsRef.current.slicePositionMm);
    syncCatheter(propsRef.current.catheter);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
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
      matFactory.dispose();
      loadedUmcgAbdomen?.dispose();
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
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      labelNodes.forEach((node) => node.remove());
      labelNodes.clear();
      controllerRef.current = null;
      loaderRef.current = null;
    };
  }, [loaderRef]);

  // Reactive sync bridges (never recreate WebGLRenderer)
  useEffect(() => {
    controllerRef.current?.syncCatheter(catheter);
  }, [
    catheter.positionMm[0],
    catheter.positionMm[1],
    catheter.positionMm[2],
    catheter.rotationDeg[0],
    catheter.rotationDeg[1],
    catheter.rotationDeg[2],
    catheter.inflationPct,
    catheter.freezeTimeSec,
    catheter.gizmoMode,
    showIsotherms,
    showCalipers,
    selectedOrganId,
  ]);

  useEffect(() => {
    controllerRef.current?.syncOrgans(organControls);
  }, [organControls]);

  useEffect(() => {
    controllerRef.current?.syncLiver(liverEnlargement);
  }, [liverEnlargement]);

  useEffect(() => {
    controllerRef.current?.syncSlice(sliceAxis, slicePositionMm);
  }, [sliceAxis, slicePositionMm]);

  useEffect(() => {
    controllerRef.current?.triggerCameraPreset(cameraPreset);
  }, [cameraPreset, cameraTriggerId]);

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
    if (!file.name.toLowerCase().endsWith('.glb') && !file.name.toLowerCase().endsWith('.gltf')) {
      onAssetError('Please drop a .glb or .gltf 3D anatomy asset.');
      return;
    }
    await loaderRef.current?.loadAbdomenGlb(file);
  };

  return (
    <div
      className="relative w-full h-full overflow-hidden bg-[#070B12]"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Isolated WebGL canvas mount */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Projected 3D measurement labels layer */}
      <div ref={labelLayerRef} className="absolute inset-0 pointer-events-none z-10 overflow-hidden" />

      {/* Subtle anatomical hover probe (top-left below header, zero center occlusion) */}
      {hoveredLabel && (
        <div className="pointer-events-none absolute top-14 left-5 z-20 px-2.5 py-1 bg-[#0F1623]/95 border border-slate-700/80 rounded text-xs text-slate-200 font-medium">
          {hoveredLabel}
        </div>
      )}

      {/* Drag-and-drop GLB overlay */}
      {isDragOver && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#070B12]/90 border-2 border-dashed border-sky-400">
          <div className="text-center px-6 py-4 bg-[#0F1623] border border-slate-700 rounded-md">
            <p className="text-base font-semibold text-sky-300">Drop UMCG abdomen_anatomy.glb</p>
            <p className="text-xs text-slate-400 mt-1">
              Automatically extracts Object_63 / frame_0 at 1 mm scale and preserves procedural diaphragm & nerves
            </p>
          </div>
        </div>
      )}

      {/* WebGL Context Lost fallback */}
      {contextLost && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[#070B12]">
          <div className="max-w-md px-6 py-5 bg-[#0F1623] border border-slate-700 rounded-md text-center">
            <p className="text-sm font-semibold text-slate-100">3D Graphics Context Suspended</p>
            <p className="text-xs text-slate-400 mt-2">
              Your browser temporarily paused WebGL acceleration. Reload the tab to restore the anatomical stage.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
