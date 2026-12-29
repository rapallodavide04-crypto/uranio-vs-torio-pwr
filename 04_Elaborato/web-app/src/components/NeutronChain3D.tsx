import React, { useEffect, useId, useRef, useState } from 'react';
import * as THREE from 'three';
import { CycleType, ResonanceMode } from '../physics/reactorEngine';
import {
  computeCoreSpeciesVisualRadii,
  computeMicroCellVisualState,
  deflectForwardProton,
  halton,
  MAX_MICRO_H2O_3D,
  MAX_MICRO_NEUTRONS_3D,
  MICRO_FAST_SPEED_3D,
  MICRO_SPECIES_SCALE,
  MICRO_THERMAL_SPEED_3D,
  sampleIsotropicDir,
} from '../physics/neutronics3DModel';
import { CHART_STYLE } from '../design/tokens';
import { getCycleParticleColors, PARTICLE_PALETTE } from '../design/particlePalette';
import { MathFormula } from './MathFormula';
import { Iso, RichPhysicsText } from './ChemFormula';
import { Crosshair, HelpCircle, Maximize2, Minimize2, Pause, Play, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  ActivePoint,
  createDoubleTapState,
  getTwoPointerMetrics,
  registerTapAndCheckDouble,
} from '../utils/touchGestures';

export interface NeutronChain3DProps {
  cycle: CycleType;
  theta: number;
  resonanceMode: ResonanceMode;
  thermalDeltaRho: number;
  selectedBranch: 'theta_1' | 'theta_2';
  resonanceEscapeP?: number;
  thermalUtilizationF?: number;
  effectiveI?: number;
  enrichment?: number;
  waterDensityRatio?: number;
  powerDensityFactor?: number;
  reducedMotion?: boolean;
  height?: number | string;
  hideExpandButton?: boolean;
  label?: React.ReactNode;
  toolbarModeSwitch?: React.ReactNode;
}

const StaticMicroView: React.FC<{
  cycle: CycleType;
  theta: number;
  resonanceMode: ResonanceMode;
  thermalDeltaRho: number;
  selectedBranch: 'theta_1' | 'theta_2';
  resonanceEscapeP?: number;
  thermalUtilizationF?: number;
  effectiveI?: number;
  enrichment?: number;
  waterDensityRatio?: number;
  powerDensityFactor?: number;
}> = ({
  cycle,
  theta,
  resonanceMode,
  thermalDeltaRho,
  selectedBranch,
  resonanceEscapeP,
  thermalUtilizationF,
  effectiveI,
  enrichment = 0.12,
  waterDensityRatio = 1.0,
  powerDensityFactor = 1.0,
}) => {
  const uid = useId().replace(/:/g, '');
  const fastArrowId = `micro-fast-${uid}`;
  const thermalArrowId = `micro-therm-${uid}`;
  const alert = thermalDeltaRho > 150;
  const damp = thermalDeltaRho < -150;
  const cycleColors = getCycleParticleColors(cycle);
  const fissColor = cycleColors.fissile;
  const fertColor = cycleColors.fertile;
  const thermalColor = alert ? PARTICLE_PALETTE.neutronLeak : PARTICLE_PALETTE.neutronThermal;
  const fastColor = PARTICLE_PALETTE.neutronFastLegend; // Riferimento C18: #FEF9C3 / #A78BFA

  const vis = computeMicroCellVisualState({
    theta,
    resonanceMode,
    cycle,
    thermalDeltaRho,
    resonanceEscapeP,
    thermalUtilizationF,
    effectiveI,
    enrichment,
    waterDensityRatio,
    powerDensityFactor,
  });

  const fissilePts = [
    { x: 84, y: 74 },
    { x: 212, y: 66 },
    { x: 332, y: 84 },
    { x: 126, y: 178 },
    { x: 288, y: 174 },
  ];
  const fertilePts = [
    { x: 146, y: 112 },
    { x: 268, y: 116 },
    { x: 76, y: 152 },
    { x: 210, y: 196 },
    { x: 348, y: 158 },
  ];
  const ringR = 16 * vis.resRingScale;

  // Punti chiave per le 3 traiettorie schematiche dei 4 fattori
  const modHit = { x: 164, y: 54 };
  const capModHit = { x: 314, y: 132 };
  const capWaterPt = { x: 362, y: 114 };

  const h2oCount = Math.round(10 + (vis.activeH2O / MAX_MICRO_H2O_3D) * 18);
  const h2oPts: Array<{ x: number; y: number }> = [];
  const staticObstacles = [...fissilePts, ...fertilePts, modHit, capModHit, capWaterPt];
  for (let k = 1; h2oPts.length < h2oCount && k <= 240; k++) {
    const cx = 42 + halton(k, 2) * 336;
    const cy = 34 + halton(k, 3) * 184;
    const clearOfNuclei = staticObstacles.every((o) => Math.hypot(cx - o.x, cy - o.y) >= 24);
    const clearOfWater = h2oPts.every((w) => Math.hypot(cx - w.x, cy - w.y) >= 16);
    if (clearOfNuclei && clearOfWater) {
      h2oPts.push({ x: cx, y: cy });
    }
  }

  const resOpacity = selectedBranch === 'theta_1' ? 0.95 : 0.62;
  const waterCapOpacity = selectedBranch === 'theta_2' ? 0.95 : 0.62;

  return (
    <svg
      viewBox="0 0 420 272"
      data-static-fallback="true"
      style={{ width: '100%', height: '100%', display: 'block' }}
      role="img"
      aria-label={`Vista micro-neutronica statica: θ=${theta.toFixed(2)}, ramo ${selectedBranch}`}
    >
      <defs>
        <marker id={fastArrowId} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M 0 1 L 7 4 L 0 7 z" fill={fastColor} />
        </marker>
        <marker id={thermalArrowId} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M 0 1 L 7 4 L 0 7 z" fill={thermalColor} />
        </marker>
      </defs>

      <rect
        x={20}
        y={16}
        width={380}
        height={220}
        rx={12}
        fill="#0B1324"
        stroke={alert ? PARTICLE_PALETTE.neutronLeak : damp ? PARTICLE_PALETTE.neutronThermal : '#334155'}
        strokeWidth={1.8}
      />

      {/* Molecole moderatore H2O CPK (16O rosso + 2 x 1H bianco, Halton 2D uniforme) */}
      {h2oPts.map((pt, i) => (
        <g key={`m-${i}`} opacity={0.82}>
          <circle cx={pt.x} cy={pt.y} r={4.2} fill={PARTICLE_PALETTE.oxygen16} stroke="#070B14" strokeWidth={0.5} />
          <circle cx={pt.x + 3.4} cy={pt.y - 2.3} r={2.2} fill={PARTICLE_PALETTE.hydrogen1} stroke="#070B14" strokeWidth={0.4} />
          <circle cx={pt.x - 3.4} cy={pt.y - 2.3} r={2.2} fill={PARTICLE_PALETTE.hydrogen1} stroke="#070B14" strokeWidth={0.4} />
        </g>
      ))}

      {/* Nuclei fertili + anelli risonanti viola (raggio proporzionale a I_inf / I_eff) */}
      {fertilePts.map((pt, i) => (
        <g key={`fert-${i}`}>
          <circle
            cx={pt.x}
            cy={pt.y}
            r={ringR}
            fill="none"
            stroke={PARTICLE_PALETTE.resonanceCapture}
            strokeWidth={1.35}
            strokeOpacity={0.72}
            strokeDasharray="4 2"
          />
          <circle cx={pt.x} cy={pt.y} r={8} fill={fertColor} stroke="#070B14" strokeWidth={0.9} />
        </g>
      ))}

      {/* Nuclei fissili */}
      {fissilePts.map((pt, i) => (
        <g key={`fiss-${i}`}>
          <circle cx={pt.x} cy={pt.y} r={14} fill={fissColor} fillOpacity={0.16} />
          <circle cx={pt.x} cy={pt.y} r={10} fill={fissColor} fillOpacity={0.94} stroke="#070B14" strokeWidth={1} />
        </g>
      ))}

      {/* Traiettoria 1: Moderazione su H2O -> scattering elastico -> Fissione reale (eta) */}
      <line
        x1={fissilePts[0].x + 9}
        y1={fissilePts[0].y - 4}
        x2={modHit.x - 4}
        y2={modHit.y}
        stroke={fastColor}
        strokeWidth={1.7}
        markerEnd={`url(#${fastArrowId})`}
      />
      <circle cx={modHit.x} cy={modHit.y} r={7} fill={PARTICLE_PALETTE.hydrogen1} fillOpacity={0.28} stroke={PARTICLE_PALETTE.neutronThermal} strokeWidth={1} />
      <line
        x1={modHit.x + 5}
        y1={modHit.y + 2}
        x2={fissilePts[1].x - 11}
        y2={fissilePts[1].y - 2}
        stroke={thermalColor}
        strokeWidth={1.7}
        markerEnd={`url(#${thermalArrowId})`}
      />
      <circle cx={fissilePts[1].x} cy={fissilePts[1].y} r={18} fill="none" stroke={fissColor} strokeWidth={1.4} strokeOpacity={0.78} />

      {/* Traiettoria 2: Cattura risonante su nucleo fertile (1 - p) */}
      <line
        x1={fissilePts[3].x + 4}
        y1={fissilePts[3].y - 10}
        x2={fertilePts[0].x - 6}
        y2={fertilePts[0].y + 8}
        stroke={fastColor}
        strokeWidth={1.6}
        strokeOpacity={resOpacity}
        markerEnd={`url(#${fastArrowId})`}
      />
      <circle
        cx={fertilePts[0].x}
        cy={fertilePts[0].y}
        r={ringR * 0.72}
        fill={PARTICLE_PALETTE.resonanceCapture}
        fillOpacity={0.28 * resOpacity}
        stroke={PARTICLE_PALETTE.resonanceCapture}
        strokeWidth={1.5}
        strokeOpacity={resOpacity}
      />

      {/* Traiettoria 3: Moderazione veloce su H2O -> Cattura parassita termica in seconda H2O (1 - f) */}
      <line
        x1={fissilePts[4].x + 6}
        y1={fissilePts[4].y - 8}
        x2={capModHit.x - 4}
        y2={capModHit.y + 5}
        stroke={fastColor}
        strokeWidth={1.6}
        strokeOpacity={waterCapOpacity}
        markerEnd={`url(#${fastArrowId})`}
      />
      <circle
        cx={capModHit.x}
        cy={capModHit.y}
        r={7}
        fill={PARTICLE_PALETTE.hydrogen1}
        fillOpacity={0.28 * waterCapOpacity}
        stroke={PARTICLE_PALETTE.neutronThermal}
        strokeWidth={1}
        strokeOpacity={waterCapOpacity}
      />
      <line
        x1={capModHit.x + 6}
        y1={capModHit.y - 2}
        x2={capWaterPt.x - 7}
        y2={capWaterPt.y + 3}
        stroke={thermalColor}
        strokeWidth={1.55}
        strokeOpacity={waterCapOpacity}
        strokeDasharray="4 2"
        markerEnd={`url(#${thermalArrowId})`}
      />
      <circle
        cx={capWaterPt.x}
        cy={capWaterPt.y}
        r={9}
        fill={PARTICLE_PALETTE.radiativeCapture}
        fillOpacity={0.35 * waterCapOpacity}
        stroke={PARTICLE_PALETTE.oxygen16}
        strokeWidth={1.3}
        strokeOpacity={waterCapOpacity}
      />

      {/* Etichette discrete dei processi fisici */}
      <text
        x={modHit.x}
        y={modHit.y - 14}
        textAnchor="middle"
        fill={CHART_STYLE.colors.textMuted}
        fontSize={CHART_STYLE.fontSizes.badge}
        fontFamily={CHART_STYLE.fonts.mono}
      >
        H<tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan>O
      </text>
      <text
        x={fissilePts[1].x}
        y={fissilePts[1].y - 22}
        textAnchor="middle"
        fill={CHART_STYLE.colors.textSecondary}
        fontSize={CHART_STYLE.fontSizes.badge}
        fontFamily={CHART_STYLE.fonts.mono}
      >
        Fissione
      </text>
      <text
        x={fertilePts[0].x}
        y={fertilePts[0].y + 31}
        textAnchor="middle"
        fill={CHART_STYLE.colors.textMuted}
        fontSize={CHART_STYLE.fontSizes.badge}
        fontFamily={CHART_STYLE.fonts.mono}
      >
        Cattura I<tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>∞</tspan>/I
        <tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>eff</tspan>
      </text>
      <text
        x={capWaterPt.x - 4}
        y={capWaterPt.y - 14}
        textAnchor="middle"
        fill={CHART_STYLE.colors.textMuted}
        fontSize={CHART_STYLE.fontSizes.badge}
        fontFamily={CHART_STYLE.fonts.mono}
      >
        Cattura H<tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan>O
      </text>

      <text
        x={210}
        y={256}
        textAnchor="middle"
        fill={CHART_STYLE.colors.textSecondary}
        fontSize={CHART_STYLE.fontSizes.legend}
        fontFamily={CHART_STYLE.fonts.mono}
      >
        Cella Micro-Neutronica · θ = {theta.toFixed(2)} · I
        <tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>
          {resonanceMode === 'janis_inf' ? '∞' : 'eff'}
        </tspan>
        {' '}· θ
        <tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>
          {selectedBranch === 'theta_1' ? '1' : '2'}
        </tspan>
        {selectedBranch === 'theta_1' ? ' stabile' : ' instabile'}
      </text>
    </svg>
  );
};

const MICRO_SPEED_STEPS = [0.25, 0.5, 1, 1.5] as const;

export const NeutronChain3D: React.FC<NeutronChain3DProps> = ({
  cycle,
  theta,
  resonanceMode,
  thermalDeltaRho,
  selectedBranch,
  resonanceEscapeP,
  thermalUtilizationF,
  effectiveI,
  enrichment = 0.12,
  waterDensityRatio = 1.0,
  powerDensityFactor = 1.0,
  reducedMotion = false,
  height = 340,
  hideExpandButton = false,
  label,
  toolbarModeSwitch,
}) => {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);
  const [simSpeed, setSimSpeed] = useState<number>(0.5);
  const simSpeedRef = useRef<number>(0.5);
  const lastNonZeroSpeedRef = useRef<number>(0.5);
  const [trackSingleNeutron, setTrackSingleNeutron] = useState(false);
  const trackSingleRef = useRef(false);
  trackSingleRef.current = trackSingleNeutron;
  const [heroHud, setHeroHud] = useState<{ label: string; color: string }>({
    label: 'Veloce · Moderazione H₂O',
    color: PARTICLE_PALETTE.neutronFast,
  });
  const setHeroHudRef = useRef(setHeroHud);
  setHeroHudRef.current = setHeroHud;
  const [showPhysicsInfo, setShowPhysicsInfo] = useState(false);
  const [webglReady, setWebglReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [forcePrintRender, setForcePrintRender] = useState(false);
  const [printSnapshotUrl, setPrintSnapshotUrl] = useState<string | null>(null);
  const isPrintingRef = useRef(false);
  const printSnapshotCapturedRef = useRef(false);
  const captureSnapshotRef = useRef<(() => string | null) | null>(null);
  const shouldMountWebgl = !reducedMotion && !webglFailed && (nearViewport || forcePrintRender);

  const paramsRef = useRef({
    cycle,
    theta,
    resonanceMode,
    thermalDeltaRho,
    selectedBranch,
    resonanceEscapeP,
    thermalUtilizationF,
    effectiveI,
    enrichment,
    waterDensityRatio,
    powerDensityFactor,
  });
  paramsRef.current = {
    cycle,
    theta,
    resonanceMode,
    thermalDeltaRho,
    selectedBranch,
    resonanceEscapeP,
    thermalUtilizationF,
    effectiveI,
    enrichment,
    waterDensityRatio,
    powerDensityFactor,
  };

  const rotRef = useRef({
    yaw: 0.45,
    pitch: 0.28,
    distance: 4.4,
    targetDistance: 4.4,
    autoSpin: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
  });
  const activePointersRef = useRef<Map<number, ActivePoint>>(new Map());
  const pinchStartRef = useRef<{ dist: number; camDist: number } | null>(null);
  const doubleTapRef = useRef(createDoubleTapState());
  const selectSimSpeed = (next: number) => {
    simSpeedRef.current = next;
    setSimSpeed(next);
    if (next > 0) {
      lastNonZeroSpeedRef.current = next;
    }
  };
  const toggleSimPaused = () => {
    if (simSpeedRef.current === 0) {
      selectSimSpeed(lastNonZeroSpeedRef.current || 0.5);
    } else {
      selectSimSpeed(0);
    }
  };
  const resetView = () => {
    rotRef.current.autoSpin = false;
    rotRef.current.yaw = 0.45;
    rotRef.current.pitch = 0.28;
    rotRef.current.targetDistance = 4.4;
  };
  const zoomIn = () => {
    rotRef.current.targetDistance = Math.max(2.1, rotRef.current.targetDistance - 0.65);
  };
  const zoomOut = () => {
    rotRef.current.targetDistance = Math.min(7.2, rotRef.current.targetDistance + 0.65);
  };

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => setNearViewport(entries[0]?.isIntersecting ?? false),
      { rootMargin: '360px 0px 360px 0px', threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen]);

  useEffect(() => {
    let snapTimer = 0;
    const captureNow = () => {
      if (printSnapshotCapturedRef.current) return;
      const dataUrl = captureSnapshotRef.current?.();
      if (dataUrl) {
        printSnapshotCapturedRef.current = true;
        setPrintSnapshotUrl(dataUrl);
      }
    };
    const onPreparePrint = () => {
      isPrintingRef.current = true;
      printSnapshotCapturedRef.current = false;
      setForcePrintRender(true);
      captureNow();
      snapTimer = window.setTimeout(() => {
        window.requestAnimationFrame(captureNow);
      }, 150);
    };
    const onCleanupPrint = () => {
      window.clearTimeout(snapTimer);
      isPrintingRef.current = false;
      printSnapshotCapturedRef.current = false;
      setForcePrintRender(false);
      setPrintSnapshotUrl(null);
    };
    window.addEventListener('reactor:prepare-print', onPreparePrint);
    window.addEventListener('reactor:cleanup-print', onCleanupPrint);
    window.addEventListener('afterprint', onCleanupPrint);
    return () => {
      window.clearTimeout(snapTimer);
      window.removeEventListener('reactor:prepare-print', onPreparePrint);
      window.removeEventListener('reactor:cleanup-print', onCleanupPrint);
      window.removeEventListener('afterprint', onCleanupPrint);
    };
  }, []);

  useEffect(() => {
    if (!shouldMountWebgl) return;
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const fallbackH = typeof height === 'number' ? Math.max(150, height - 66) : 260;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    const initW = Math.max(220, container.clientWidth || 400);
    const initH = Math.max(150, container.clientHeight || fallbackH);
    renderer.setSize(initW, initH, false);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, initW / initH, 0.1, 40);
    camera.position.set(0, 0.35, 4.4);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.8));
    const key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(4, 5, 4);
    scene.add(key);

    const cellGroup = new THREE.Group();
    scene.add(cellGroup);

    // Gabbia cubica olografica della cella elementare omogeneizzata
    const boxGeo = new THREE.BoxGeometry(2.3, 2.3, 2.3);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    const boxMat = new THREE.LineBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.75 });
    const boxWire = new THREE.LineSegments(edgesGeo, boxMat);
    cellGroup.add(boxWire);

    // 1. Nuclei Fissili (capacita' fino a 18 sfere dinamiche con e, raggio unitario scalato da JANIS)
    const FISSILE_CAP = 18;
    const fissGeo = new THREE.SphereGeometry(1.0, 16, 16);
    const fissMat = new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0891b2,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    const fissInst = new THREE.InstancedMesh(fissGeo, fissMat, FISSILE_CAP);
    fissInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    fissInst.frustumCulled = false;
    const fissPositions: THREE.Vector3[] = [];
    for (let i = 0; i < FISSILE_CAP; i++) {
      fissPositions.push(
        new THREE.Vector3(
          (halton(i + 5, 2) * 2 - 1) * 0.82,
          (halton(i + 5, 3) * 2 - 1) * 0.82,
          (halton(i + 5, 5) * 2 - 1) * 0.82,
        ),
      );
    }
    const fissFlashBoost = new Float32Array(FISSILE_CAP);
    cellGroup.add(fissInst);

    // 2. Nuclei Fertili trappola risonante (capacita' fino a 26 sfere dinamiche + anelli I_inf / I_eff, raggio JANIS)
    const FERTILE_CAP = 26;
    const fertGeo = new THREE.SphereGeometry(1.0, 14, 14);
    const fertMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      emissive: 0x334155,
      emissiveIntensity: 0.45,
      roughness: 0.4,
    });
    const fertInst = new THREE.InstancedMesh(fertGeo, fertMat, FERTILE_CAP);
    fertInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    fertInst.frustumCulled = false;

    const resRingGeo = new THREE.TorusGeometry(0.115, 0.0038, 8, 24);
    const resRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const resRingInst = new THREE.InstancedMesh(resRingGeo, resRingMat, FERTILE_CAP);
    resRingInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    resRingInst.frustumCulled = false;

    const fertPositions: THREE.Vector3[] = [];
    for (let i = 0; i < FERTILE_CAP; i++) {
      fertPositions.push(
        new THREE.Vector3(
          (halton(i + 19, 7) * 2 - 1) * 0.88,
          (halton(i + 19, 11) * 2 - 1) * 0.88,
          (halton(i + 19, 13) * 2 - 1) * 0.88,
        ),
      );
    }
    const fertFlashBoost = new Float32Array(FERTILE_CAP);
    cellGroup.add(fertInst);
    cellGroup.add(resRingInst);

    // 3. Molecole Moderatore H2O CPK (16O rosso + 2x 1H bianco dalla palette unica)
    const h2oGeo = new THREE.SphereGeometry(1.0, 12, 12);
    const h2oOMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(PARTICLE_PALETTE.oxygen16),
      emissive: new THREE.Color(PARTICLE_PALETTE.oxygen16Emissive),
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.78,
      roughness: 0.25,
    });
    const h2oHMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(PARTICLE_PALETTE.hydrogen1),
      emissive: new THREE.Color(PARTICLE_PALETTE.hydrogen1Emissive),
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.88,
      roughness: 0.2,
    });
    const h2oInst = new THREE.InstancedMesh(h2oGeo, h2oOMat, MAX_MICRO_H2O_3D);
    h2oInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    h2oInst.frustumCulled = false;
    const h2oHInst = new THREE.InstancedMesh(h2oGeo, h2oHMat, MAX_MICRO_H2O_3D * 2);
    h2oHInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    h2oHInst.frustumCulled = false;
    const h2oSeeds = Array.from({ length: MAX_MICRO_H2O_3D }, (_, i) => ({
      base: new THREE.Vector3(
        (halton(i + 1, 2) * 2 - 1) * 0.96,
        (halton(i + 1, 3) * 2 - 1) * 0.96,
        (halton(i + 1, 5) * 2 - 1) * 0.96,
      ),
      phase: i * 0.43,
      rotY: ((i * 53) % 100) * 0.0628,
      rotX: ((i * 29) % 100) * 0.0314,
    }));
    const h2oPositions: THREE.Vector3[] = Array.from(
      { length: MAX_MICRO_H2O_3D },
      (_, i) => h2oSeeds[i].base.clone(),
    );
    const h2oRecoilOff: THREE.Vector3[] = Array.from(
      { length: MAX_MICRO_H2O_3D },
      () => new THREE.Vector3(),
    );
    const h2oRecoilVel: THREE.Vector3[] = Array.from(
      { length: MAX_MICRO_H2O_3D },
      () => new THREE.Vector3(),
    );
    const applyMicroH2oRecoil = (idx: number, preV: THREE.Vector3, postV: THREE.Vector3) => {
      if (idx < 0 || idx >= MAX_MICRO_H2O_3D) return;
      h2oRecoilVel[idx].x += (preV.x - postV.x) * 0.42;
      h2oRecoilVel[idx].y += (preV.y - postV.y) * 0.42;
      h2oRecoilVel[idx].z += (preV.z - postV.z) * 0.42;
    };
    const ZERO_VEC = new THREE.Vector3(0, 0, 0);
    cellGroup.add(h2oInst);
    cellGroup.add(h2oHInst);

    // 4. Cascate di Neutroni con spezzate multi-urto 3D (raggio unitario scalato da JANIS rNeutron)
    const nGeo = new THREE.SphereGeometry(1.0, 10, 10);
    const nMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const nInst = new THREE.InstancedMesh(nGeo, nMat, MAX_MICRO_NEUTRONS_3D);
    nInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    nInst.frustumCulled = false;
    nInst.renderOrder = 4;
    cellGroup.add(nInst);

    const TRAIL_SEGS = 3;
    const HERO_TRAIL_SEGS = 10;
    const MAX_TRAIL_INSTANCES = MAX_MICRO_NEUTRONS_3D * TRAIL_SEGS + HERO_TRAIL_SEGS;
    const trailGeo = new THREE.CylinderGeometry(0.0052, 0.0032, 1.0, 5, 1, true);
    const trailPosAttr = trailGeo.attributes.position;
    const trailVertColors = new Float32Array(trailPosAttr.count * 3);
    for (let vIdx = 0; vIdx < trailPosAttr.count; vIdx++) {
      const c = trailPosAttr.getY(vIdx) > 0 ? 1.0 : 0.38;
      trailVertColors[vIdx * 3] = c;
      trailVertColors[vIdx * 3 + 1] = c;
      trailVertColors[vIdx * 3 + 2] = c;
    }
    trailGeo.setAttribute('color', new THREE.BufferAttribute(trailVertColors, 3));
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const trailInst = new THREE.InstancedMesh(trailGeo, trailMat, MAX_TRAIL_INSTANCES);
    trailInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    trailInst.frustumCulled = false;
    trailInst.renderOrder = 3;
    cellGroup.add(trailInst);

    // 5. Scintille di interazione reale (H2O scattering, cattura risonante, cattura in H2O, fissione)
    const MAX_SPARKS = 44;
    const sparkGeo = new THREE.SphereGeometry(0.048, 10, 10);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    sparkInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sparkInst.frustumCulled = false;
    sparkInst.renderOrder = 4;
    cellGroup.add(sparkInst);

    interface MicroSparkSlot {
      active: boolean;
      pos: THREE.Vector3;
      age: number;
      maxAge: number;
      baseScale: number;
      color: THREE.Color;
      implode: boolean;
    }
    const sparkSlots: MicroSparkSlot[] = Array.from({ length: MAX_SPARKS }, () => ({
      active: false,
      pos: new THREE.Vector3(),
      age: 0,
      maxAge: 0.25,
      baseScale: 1.0,
      color: new THREE.Color('#7DD3FC'),
      implode: false,
    }));
    let sparkCursor = 0;
    const pushSpark = (
      p: THREE.Vector3,
      hex: string,
      maxAge = 0.25,
      baseScale = 1.0,
      implode = false,
    ) => {
      const slot = sparkSlots[sparkCursor];
      sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
      slot.active = true;
      slot.pos.copy(p);
      slot.age = 0;
      slot.maxAge = maxAge;
      slot.baseScale = baseScale;
      slot.color.set(hex);
      slot.implode = implode;
    };

    // 6. Anelli di fissione (su nucleo fissile) e cattura risonante (su nucleo fertile) event-driven
    const MAX_BURSTS = 18;
    const burstGeo = new THREE.TorusGeometry(0.14, 0.015, 8, 24);
    const burstMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const burstInst = new THREE.InstancedMesh(burstGeo, burstMat, MAX_BURSTS);
    burstInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    burstInst.frustumCulled = false;
    burstInst.renderOrder = 4;
    cellGroup.add(burstInst);

    const initWhite = new THREE.Color(0xffffff);
    resRingInst.setColorAt(0, initWhite);
    nInst.setColorAt(0, initWhite);
    trailInst.setColorAt(0, initWhite);
    sparkInst.setColorAt(0, initWhite);
    burstInst.setColorAt(0, initWhite);

    interface MicroBurstSlot {
      active: boolean;
      pos: THREE.Vector3;
      age: number;
      maxAge: number;
      maxScale: number;
      color: THREE.Color;
      rotX: number;
      rotY: number;
    }
    const burstSlots: MicroBurstSlot[] = Array.from({ length: MAX_BURSTS }, () => ({
      active: false,
      pos: new THREE.Vector3(),
      age: 0,
      maxAge: 0.55,
      maxScale: 2.2,
      color: new THREE.Color('#22D3EE'),
      rotX: 0,
      rotY: 0,
    }));
    let burstCursor = 0;
    const pushBurst = (
      p: THREE.Vector3,
      hex: string,
      maxScale = 2.45,
      maxAge = 0.62,
    ) => {
      const slot = burstSlots[burstCursor];
      burstCursor = (burstCursor + 1) % MAX_BURSTS;
      slot.active = true;
      slot.pos.copy(p);
      slot.age = 0;
      slot.maxAge = maxAge;
      slot.maxScale = maxScale;
      slot.color.set(hex);
      slot.rotX = Math.random() * Math.PI;
      slot.rotY = Math.random() * Math.PI;
    };

    const FAST_SPEED = MICRO_FAST_SPEED_3D;
    const THERMAL_SPEED = MICRO_THERMAL_SPEED_3D;
    const CELL_HALF = 1.08;

    const UP_AXIS = new THREE.Vector3(0, 1, 0);
    const X_AXIS = new THREE.Vector3(1, 0, 0);
    const tmpDir = new THREE.Vector3();
    const tmpPrefDir = new THREE.Vector3();
    const tmpCand = new THREE.Vector3();
    const tmpPreVel = new THREE.Vector3();
    const tmpSegDelta = new THREE.Vector3();
    const tmpSegMid = new THREE.Vector3();
    const tmpSegDir = new THREE.Vector3();
    const tmpSegQuat = new THREE.Quaternion();
    const tmpSegScale = new THREE.Vector3();
    const tmpSegMatrix = new THREE.Matrix4();
    const tmpSegColor = new THREE.Color();
    const tmpFastColor = new THREE.Color(PARTICLE_PALETTE.neutronFast);
    const tmpThermalColor = new THREE.Color();
    const tmpResRestColor = new THREE.Color(PARTICLE_PALETTE.resonanceCapture).multiplyScalar(0.32);
    const tmpResFlashColor = new THREE.Color('#E9D5FF');
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();

    type MicroTargetKind = 'h2o' | 'fissile' | 'fertile' | 'none';
    type MicroPlannedAction = 'mod_h2o' | 'res_capture' | 'therm_h2o' | 'water_capture' | 'fission';

    interface MicroNeutron {
      pos: THREE.Vector3;
      vel: THREE.Vector3;
      prevDir: THREE.Vector3;
      speed: number;
      isFast: boolean;
      fastCollisionsLeft: number;
      thermalScattersLeft: number;
      age: number;
      lastHitH2o: number;
      lastHitFiss: number;
      targetKind: MicroTargetKind;
      targetIdx: number;
      plannedAction: MicroPlannedAction;
      distToTarget: number;
      historyPos: THREE.Vector3[];
      historyFast: number[];
      historyCount: number;
    }

    let lastHeroHudLabel = '';
    const pushHeroHud = (lbl: string, col: string) => {
      if (!trackSingleRef.current) return;
      if (lbl === lastHeroHudLabel) return;
      lastHeroHudLabel = lbl;
      setHeroHudRef.current({ label: lbl, color: col });
    };

    const pickTargetInList = (
      origin: THREE.Vector3,
      list: THREE.Vector3[],
      count: number,
      excludeIdx: number,
      prefDir: THREE.Vector3 | null,
      dMin: number,
      dMax: number,
    ): number => {
      let bestIdx = -1;
      let bestScore = Infinity;
      for (let j = 0; j < count; j++) {
        if (j === excludeIdx) continue;
        tmpCand.subVectors(list[j], origin);
        const d = tmpCand.length();
        if (d < dMin || d > dMax) continue;
        const alignPen = prefDir ? (1.0 - tmpCand.dot(prefDir) / d) * 0.45 : 0;
        const score = Math.abs(d - (dMin + dMax) * 0.42) + alignPen;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = j;
        }
      }
      if (bestIdx < 0) {
        for (let j = 0; j < count; j++) {
          if (j === excludeIdx) continue;
          const d = origin.distanceTo(list[j]);
          if (d > 0.08 && d < bestScore) {
            bestScore = d;
            bestIdx = j;
          }
        }
      }
      return bestIdx;
    };

    const assignMicroTarget = (
      n: MicroNeutron,
      activeH2O: number,
      activeFiss: number,
      activeFert: number,
      resCapProb: number,
      waterCapProb: number,
    ) => {
      if (n.isFast) {
        // Durante il rallentamento: o cattura risonante (1 - p) su fertile reale, o urto di moderazione su H2O reale
        const tryResonance = n.fastCollisionsLeft <= 1 && activeFert > 0 && Math.random() < resCapProb * 0.62;
        if (tryResonance) {
          const idx = pickTargetInList(n.pos, fertPositions, activeFert, -1, n.prevDir, 0.16, 1.05);
          if (idx >= 0) {
            tmpDir.subVectors(fertPositions[idx], n.pos);
            const d = tmpDir.length() || 0.25;
            n.vel.copy(tmpDir).divideScalar(d).multiplyScalar(n.speed);
            n.targetKind = 'fertile';
            n.targetIdx = idx;
            n.plannedAction = 'res_capture';
            n.distToTarget = d;
            return;
          }
        }
        if (n.age > 0.02) {
          deflectForwardProton(n.prevDir, tmpPrefDir);
        } else {
          tmpPrefDir.copy(n.prevDir);
        }
        const idx = pickTargetInList(n.pos, h2oPositions, activeH2O, n.lastHitH2o, tmpPrefDir, 0.14, 0.95);
        if (idx >= 0) {
          tmpDir.subVectors(h2oPositions[idx], n.pos);
          const d = tmpDir.length() || 0.25;
          n.vel.copy(tmpDir).divideScalar(d).multiplyScalar(n.speed);
          n.targetKind = 'h2o';
          n.targetIdx = idx;
          n.plannedAction = 'mod_h2o';
          n.distToTarget = d;
          return;
        }
      } else {
        // Neutrone termico: scattering termico in H2O, cattura parassita (1 - f) o fissione su fissile (eta)
        if (n.thermalScattersLeft > 0) {
          sampleIsotropicDir(tmpPrefDir);
          const idx = pickTargetInList(n.pos, h2oPositions, activeH2O, n.lastHitH2o, tmpPrefDir, 0.14, 0.72);
          if (idx >= 0) {
            tmpDir.subVectors(h2oPositions[idx], n.pos);
            const d = tmpDir.length() || 0.22;
            n.vel.copy(tmpDir).divideScalar(d).multiplyScalar(n.speed);
            n.targetKind = 'h2o';
            n.targetIdx = idx;
            n.plannedAction = 'therm_h2o';
            n.distToTarget = d;
            return;
          }
        }
        const capShare = Math.min(0.68, waterCapProb / (waterCapProb + 0.42));
        if (Math.random() < capShare && activeH2O > 0) {
          const idx = pickTargetInList(n.pos, h2oPositions, activeH2O, n.lastHitH2o, null, 0.14, 0.85);
          if (idx >= 0) {
            tmpDir.subVectors(h2oPositions[idx], n.pos);
            const d = tmpDir.length() || 0.22;
            n.vel.copy(tmpDir).divideScalar(d).multiplyScalar(n.speed);
            n.targetKind = 'h2o';
            n.targetIdx = idx;
            n.plannedAction = 'water_capture';
            n.distToTarget = d;
            return;
          }
        }
        if (activeFiss > 0) {
          const idx = pickTargetInList(n.pos, fissPositions, activeFiss, n.lastHitFiss, null, 0.16, 1.15);
          if (idx >= 0) {
            tmpDir.subVectors(fissPositions[idx], n.pos);
            const d = tmpDir.length() || 0.25;
            n.vel.copy(tmpDir).divideScalar(d).multiplyScalar(n.speed);
            n.targetKind = 'fissile';
            n.targetIdx = idx;
            n.plannedAction = 'fission';
            n.distToTarget = d;
            return;
          }
        }
      }
      sampleIsotropicDir(tmpDir);
      n.vel.copy(tmpDir).multiplyScalar(n.speed);
      n.targetKind = 'none';
      n.targetIdx = -1;
      n.distToTarget = 0.45;
    };

    const resetNeutronAt = (n: MicroNeutron, originPos: THREE.Vector3, fissIdx = -1) => {
      n.pos.copy(originPos);
      sampleIsotropicDir(tmpDir);
      n.prevDir.copy(tmpDir);
      n.speed = FAST_SPEED;
      n.vel.copy(tmpDir).multiplyScalar(FAST_SPEED);
      n.isFast = true;
      n.fastCollisionsLeft = 2 + (Math.random() < 0.5 ? 1 : 0);
      n.thermalScattersLeft = 1 + (Math.random() < 0.55 ? 1 : 0);
      n.age = 0;
      n.lastHitH2o = -1;
      n.lastHitFiss = fissIdx;
      n.targetKind = 'none';
      n.targetIdx = -1;
      n.plannedAction = 'mod_h2o';
      n.distToTarget = 0;
      const cap = n.historyPos.length;
      for (let h = 0; h < cap; h++) {
        n.historyPos[h].copy(originPos);
        n.historyFast[h] = 1.0;
      }
      n.historyCount = 1;
    };

    const recordScatterVertex = (n: MicroNeutron, preFastFrac: number) => {
      const cap = n.historyPos.length;
      for (let h = cap - 1; h > 0; h--) {
        n.historyPos[h].copy(n.historyPos[h - 1]);
        n.historyFast[h] = n.historyFast[h - 1];
      }
      n.historyPos[0].copy(n.pos);
      n.historyFast[0] = preFastFrac;
      n.historyCount = Math.min(cap, n.historyCount + 1);
    };

    const microNeutrons: MicroNeutron[] = Array.from({ length: MAX_MICRO_NEUTRONS_3D }, (_, i) => {
      const origin = fissPositions[i % 10];
      const histCap = i === 0 ? HERO_TRAIL_SEGS : TRAIL_SEGS;
      const n: MicroNeutron = {
        pos: origin.clone(),
        vel: new THREE.Vector3(),
        prevDir: new THREE.Vector3(1, 0, 0),
        speed: FAST_SPEED,
        isFast: true,
        fastCollisionsLeft: 3,
        thermalScattersLeft: 1,
        age: 0,
        lastHitH2o: -1,
        lastHitFiss: i % 10,
        targetKind: 'none',
        targetIdx: -1,
        plannedAction: 'mod_h2o',
        distToTarget: 0,
        historyPos: Array.from({ length: histCap }, () => origin.clone()),
        historyFast: Array.from({ length: histCap }, () => 1.0),
        historyCount: 1,
      };
      resetNeutronAt(n, origin, i % 10);
      return n;
    });
    let heroPauseTimer = 0;
    let prevSingleMode = false;

    let isVisible = true;
    const io = new IntersectionObserver((entries) => {
      isVisible = entries[0]?.isIntersecting ?? true;
    });
    io.observe(container);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(220, container.clientWidth || 400);
      const h = Math.max(150, container.clientHeight || fallbackH);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    resizeObs?.observe(container);
    window.addEventListener('resize', onResize);

    let simTime = 0;

    const stepSimulation = (dtSim: number) => {
      simTime += dtSim;
      const t = simTime;
      const p = paramsRef.current;

      const vis = computeMicroCellVisualState({
        theta: p.theta,
        resonanceMode: p.resonanceMode,
        cycle: p.cycle,
        thermalDeltaRho: p.thermalDeltaRho,
        resonanceEscapeP: p.resonanceEscapeP,
        thermalUtilizationF: p.thermalUtilizationF,
        effectiveI: p.effectiveI,
        enrichment: p.enrichment,
        waterDensityRatio: p.waterDensityRatio,
        powerDensityFactor: p.powerDensityFactor,
      });

      const xsRadii = computeCoreSpeciesVisualRadii(p.cycle);
      const rFiss = xsRadii.rFissile * MICRO_SPECIES_SCALE;
      const rFert = xsRadii.rFertile * MICRO_SPECIES_SCALE;
      const rWaterO = xsRadii.rOxygen * MICRO_SPECIES_SCALE;
      const rWaterH = xsRadii.rHydrogen * MICRO_SPECIES_SCALE;
      const rNeut = xsRadii.rNeutron * MICRO_SPECIES_SCALE;
      const activeFiss = Math.min(FISSILE_CAP, vis.activeFissile);
      const safeFissCount = Math.max(1, activeFiss);
      const activeFert = Math.min(FERTILE_CAP, vis.activeFertile);

      const isAlert = p.thermalDeltaRho > 150;
      const cycleCols = getCycleParticleColors(p.cycle);
      const thermHex = isAlert ? PARTICLE_PALETTE.neutronLeak : PARTICLE_PALETTE.neutronThermal;
      fissMat.color.set(cycleCols.fissile);
      fissMat.emissive.set(isAlert ? PARTICLE_PALETTE.neutronLeakEmissive : cycleCols.fissileEmissive);
      boxMat.color.set(
        isAlert
          ? PARTICLE_PALETTE.neutronLeak
          : p.thermalDeltaRho < -150
            ? PARTICLE_PALETTE.neutronThermal
            : '#334155',
      );

      // Aggiorna posizioni, rinculo elastico e geometria H2O identica a ReactorCore3D (16O + 2x 1H a 104.5°)
      const activeH2O = vis.activeH2O;
      h2oInst.count = activeH2O;
      h2oHInst.count = activeH2O * 2;
      const wDens = Math.max(0.55, Math.min(1.25, p.waterDensityRatio ?? 1.0));
      const vibAmp = (p.thermalDeltaRho !== 0 ? 0.042 : 0.016) * (1.4 - 0.4 * Math.min(1.2, wDens));
      const vibFreq = (p.thermalDeltaRho !== 0 ? 3.2 : 1.3) * (1.3 - 0.3 * Math.min(1.2, wDens));
      const bondLen = (rWaterO + rWaterH) * 0.92;
      const hHalf = 0.912; // 104.5° / 2
      const dampRec = Math.exp(-dtSim * 6.5);
      for (let i = 0; i < activeH2O; i++) {
        if (dtSim > 0) {
          h2oRecoilOff[i].addScaledVector(h2oRecoilVel[i], dtSim);
          h2oRecoilVel[i].addScaledVector(h2oRecoilOff[i], -dtSim * 18.0);
          h2oRecoilVel[i].multiplyScalar(dampRec);
          h2oRecoilOff[i].multiplyScalar(Math.exp(-dtSim * 3.8));
          const rLen = h2oRecoilOff[i].length();
          if (rLen > 0.11) h2oRecoilOff[i].multiplyScalar(0.11 / rLen);
        }
        const s = h2oSeeds[i];
        const px = s.base.x + Math.sin(t * vibFreq + s.phase) * vibAmp + h2oRecoilOff[i].x;
        const py = s.base.y + Math.cos(t * vibFreq * 1.1 + s.phase) * vibAmp + h2oRecoilOff[i].y;
        const pz = s.base.z + Math.sin(t * vibFreq * 0.9 + s.phase) * vibAmp + h2oRecoilOff[i].z;
        h2oPositions[i].set(px, py, pz);
        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(rWaterO);
        dummy.updateMatrix();
        h2oInst.setMatrixAt(i, dummy.matrix);

        const molAng = s.rotY + t * 0.28;
        const dxA = Math.cos(molAng - hHalf) * bondLen;
        const dzA = Math.sin(molAng - hHalf) * bondLen;
        const dyA = Math.sin(molAng) * 0.35 * bondLen;
        dummy.scale.setScalar(rWaterH);
        dummy.position.set(px + dxA, py + dyA, pz + dzA);
        dummy.updateMatrix();
        h2oHInst.setMatrixAt(i * 2, dummy.matrix);

        const dxB = Math.cos(molAng + hHalf) * bondLen;
        const dzB = Math.sin(molAng + hHalf) * bondLen;
        dummy.position.set(px + dxB, py - dyA, pz + dzB);
        dummy.updateMatrix();
        h2oHInst.setMatrixAt(i * 2 + 1, dummy.matrix);
      }
      h2oInst.instanceMatrix.needsUpdate = true;
      h2oHInst.instanceMatrix.needsUpdate = true;

      // Avanza i neutroni con trasporto target-to-target reale coerente con ReactorCore3D
      const activeN = vis.activeNeutrons;
      const singleMode = trackSingleRef.current;
      if (singleMode && !prevSingleMode) {
        const hero = microNeutrons[0];
        resetNeutronAt(hero, fissPositions[0], 0);
        assignMicroTarget(hero, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
        heroPauseTimer = 0;
        lastHeroHudLabel = '';
        pushHeroHud('Veloce · Moderazione H₂O', PARTICLE_PALETTE.neutronFast);
      }
      prevSingleMode = singleMode;

      const renderedN = singleMode ? 1 : activeN;
      nInst.count = renderedN;
      const stepDt = dtSim * vis.speedMul * 0.92;
      const fadeWeights = [1.0, 0.72, 0.44];
      const segMaxLen = 0.28 * vis.speedMul + 0.14;
      let trailWriteIdx = 0;
      tmpThermalColor.set(thermHex);

      for (let i = 0; i < renderedN; i++) {
        const isHero = i === 0;
        const n = microNeutrons[i];

        if (dtSim > 0) {
          if (singleMode && isHero && heroPauseTimer > 0) {
            heroPauseTimer -= dtSim;
            if (heroPauseTimer <= 0) {
              const birthIdx = Math.floor(Math.random() * safeFissCount);
              resetNeutronAt(n, fissPositions[birthIdx], birthIdx);
              assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
              pushHeroHud('Veloce · Moderazione H₂O', PARTICLE_PALETTE.neutronFast);
            }
          } else {
            if (n.targetKind === 'none' && n.distToTarget <= 0) {
              assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
            }
            n.age += stepDt;
            const stepDist = n.speed * stepDt;
            if (stepDist >= n.distToTarget && n.targetKind !== 'none') {
              // Raggiunge esattamente il bersaglio reale (zero attraversamenti a vuoto)
              if (n.targetKind === 'h2o' && n.targetIdx >= 0 && n.targetIdx < activeH2O) {
                n.pos.copy(h2oPositions[n.targetIdx]);
              } else if (n.targetKind === 'fissile' && n.targetIdx >= 0 && n.targetIdx < activeFiss) {
                n.pos.copy(fissPositions[n.targetIdx]);
              } else if (n.targetKind === 'fertile' && n.targetIdx >= 0 && n.targetIdx < activeFert) {
                n.pos.copy(fertPositions[n.targetIdx]);
              } else {
                n.pos.addScaledVector(n.vel, Math.max(0, n.distToTarget) / Math.max(n.speed, 1e-6));
              }
              n.distToTarget = 0;

              tmpPreVel.copy(n.vel);
              const curLen = n.vel.length() || 1.0;
              n.prevDir.copy(n.vel).divideScalar(curLen);
              const preFastFrac = Math.max(0.0, Math.min(1.0, (n.speed - THERMAL_SPEED) / (FAST_SPEED - THERMAL_SPEED)));

              if (n.plannedAction === 'mod_h2o') {
                recordScatterVertex(n, preFastFrac);
                const hitIdx = n.targetIdx;
                n.lastHitH2o = hitIdx;
                n.fastCollisionsLeft -= 1;
                if (n.fastCollisionsLeft <= 0) {
                  n.isFast = false;
                  n.speed = THERMAL_SPEED;
                } else {
                  n.speed = Math.max(THERMAL_SPEED * 1.45, n.speed * 0.68);
                }
                assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
                applyMicroH2oRecoil(hitIdx, tmpPreVel, n.vel);
                pushSpark(n.pos, '#7DD3FC', 0.30, 0.95, false);
                if (singleMode && isHero) {
                  pushHeroHud(
                    n.isFast ? 'Rallentamento su H₂O' : 'Termico · Diffusione H₂O',
                    n.isFast ? '#FDE047' : thermHex,
                  );
                }
              } else if (n.plannedAction === 'res_capture') {
                const k = n.targetIdx;
                if (k >= 0 && k < activeFert) {
                  pushBurst(fertPositions[k], PARTICLE_PALETTE.resonanceCapture, 1.55, 0.62);
                  pushSpark(fertPositions[k], PARTICLE_PALETTE.resonanceCapture, 0.44, 1.15, false);
                  fertFlashBoost[k] = 1.0;
                }
                if (singleMode && isHero) {
                  heroPauseTimer = 0.55;
                  pushHeroHud('Cattura risonante (1 − p)', PARTICLE_PALETTE.resonanceCapture);
                } else {
                  const birthIdx = (i + Math.max(0, k)) % safeFissCount;
                  resetNeutronAt(n, fissPositions[birthIdx], birthIdx);
                  assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
                }
              } else if (n.plannedAction === 'therm_h2o') {
                recordScatterVertex(n, 0.0);
                const hitIdx = n.targetIdx;
                n.lastHitH2o = hitIdx;
                n.thermalScattersLeft = Math.max(0, n.thermalScattersLeft - 1);
                n.speed = THERMAL_SPEED;
                assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
                applyMicroH2oRecoil(hitIdx, tmpPreVel, n.vel);
                pushSpark(n.pos, '#E0F2FE', 0.24, 0.8, false);
                if (singleMode && isHero) {
                  pushHeroHud('Termico · Urto elastico H₂O', thermHex);
                }
              } else if (n.plannedAction === 'water_capture') {
                const hitIdx = n.targetIdx;
                applyMicroH2oRecoil(hitIdx, tmpPreVel, ZERO_VEC);
                pushSpark(n.pos, PARTICLE_PALETTE.radiativeCapture, 0.48, 1.35, true);
                if (singleMode && isHero) {
                  heroPauseTimer = 0.55;
                  pushHeroHud('Cattura parassita in H₂O (1 − f)', PARTICLE_PALETTE.radiativeCapture);
                } else {
                  const birthIdx = (i + Math.max(0, hitIdx)) % safeFissCount;
                  resetNeutronAt(n, fissPositions[birthIdx], birthIdx);
                  assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
                }
              } else if (n.plannedAction === 'fission') {
                const fIdx = n.targetIdx;
                const originF = fIdx >= 0 && fIdx < activeFiss ? fissPositions[fIdx] : n.pos;
                pushBurst(originF, cycleCols.fissile, 2.2, 0.78);
                pushSpark(originF, PARTICLE_PALETTE.neutronFast, 0.36, 1.25, false);
                if (fIdx >= 0 && fIdx < activeFiss) fissFlashBoost[fIdx] = 1.0;

                if (singleMode && isHero) {
                  heroPauseTimer = 0.62;
                  pushHeroHud('Fissione termica (η)', cycleCols.fissile);
                } else {
                  resetNeutronAt(n, originF, fIdx);
                  assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
                  if (renderedN > 2) {
                    const sibIdx = (i + 1) % renderedN;
                    if (sibIdx !== 0) {
                      const sibling = microNeutrons[sibIdx];
                      if (sibling.age > 0.75) {
                        resetNeutronAt(sibling, originF, fIdx);
                        assignMicroTarget(sibling, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
                      }
                    }
                  }
                }
              } else {
                assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
              }
            } else {
              n.distToTarget -= stepDist;
              n.pos.addScaledVector(n.vel, stepDt);
              // Clamping morbido alla cella elementare
              if (
                Math.abs(n.pos.x) > CELL_HALF ||
                Math.abs(n.pos.y) > CELL_HALF ||
                Math.abs(n.pos.z) > CELL_HALF ||
                n.age > 8.5
              ) {
                const birthIdx = i % safeFissCount;
                resetNeutronAt(n, fissPositions[birthIdx], birthIdx);
                assignMicroTarget(n, activeH2O, activeFiss, activeFert, vis.resonantCaptureProb, vis.waterCaptureProb);
              }
            }
          }
        }

        // Matrice e colore neutrone (raggio fisico JANIS scalato da rNeut)
        const fastFrac = Math.max(0.0, Math.min(1.0, (n.speed - THERMAL_SPEED) / (FAST_SPEED - THERMAL_SPEED)));
        const heroHidden = singleMode && isHero && heroPauseTimer > 0;
        const heroScaleMul = singleMode ? 1.38 : 1.0;
        dummy.position.copy(n.pos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(heroHidden ? 0.0001 : rNeut * (0.94 + fastFrac * 0.14) * heroScaleMul);
        dummy.updateMatrix();
        nInst.setMatrixAt(i, dummy.matrix);

        tmpColor.copy(tmpThermalColor).lerp(tmpFastColor, fastFrac);
        nInst.setColorAt(i, tmpColor);

        if (heroHidden) continue;

        // Spezzata multi-urto 3D (fino a 10 segmenti su i=0 in modalità 1n, altrimenti 3)
        let ax = n.pos.x;
        let ay = n.pos.y;
        let az = n.pos.z;
        let clampedReached = false;
        const segLimit = singleMode ? HERO_TRAIL_SEGS : TRAIL_SEGS;
        const curSegMaxLen = singleMode ? segMaxLen * 1.55 : segMaxLen;

        for (let seg = 0; seg < segLimit; seg++) {
          if (clampedReached || seg >= n.historyCount) break;
          const targetPt = n.historyPos[seg];
          let bx = targetPt.x;
          let by = targetPt.y;
          let bz = targetPt.z;
          tmpSegDelta.set(ax - bx, ay - by, az - bz);
          const segDist = tmpSegDelta.length();

          if (seg === 0 && segDist < 1e-4) {
            const vLen = n.vel.length() || 1.0;
            bx = ax - (n.vel.x / vLen) * 0.055;
            by = ay - (n.vel.y / vLen) * 0.055;
            bz = az - (n.vel.z / vLen) * 0.055;
          } else if (segDist > curSegMaxLen && segDist > 1e-6) {
            const clampScale = curSegMaxLen / segDist;
            bx = ax - tmpSegDelta.x * clampScale;
            by = ay - tmpSegDelta.y * clampScale;
            bz = az - tmpSegDelta.z * clampScale;
            clampedReached = true;
          }

          tmpSegDelta.set(ax - bx, ay - by, az - bz);
          const finalLen = tmpSegDelta.length();
          if (finalLen >= 1e-4 && trailWriteIdx < MAX_TRAIL_INSTANCES) {
            tmpSegMid.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
            tmpSegDir.copy(tmpSegDelta).divideScalar(finalLen);
            if (tmpSegDir.y < -0.9999) {
              tmpSegQuat.setFromAxisAngle(X_AXIS, Math.PI);
            } else {
              tmpSegQuat.setFromUnitVectors(UP_AXIS, tmpSegDir);
            }
            const segRad = singleMode ? 1.25 : 1.0;
            tmpSegScale.set(segRad, finalLen, segRad);
            tmpSegMatrix.compose(tmpSegMid, tmpSegQuat, tmpSegScale);
            trailInst.setMatrixAt(trailWriteIdx, tmpSegMatrix);

            const segFast = seg === 0 ? fastFrac : n.historyFast[seg - 1];
            const weight = singleMode
              ? 1.0 - (seg / HERO_TRAIL_SEGS) * 0.62
              : fadeWeights[seg];
            tmpSegColor.copy(tmpThermalColor).lerp(tmpFastColor, segFast).multiplyScalar(weight);
            trailInst.setColorAt(trailWriteIdx, tmpSegColor);
            trailWriteIdx++;
          }

          ax = bx;
          ay = by;
          az = bz;
        }
      }

      nInst.instanceMatrix.needsUpdate = true;
      if (nInst.instanceColor) nInst.instanceColor.needsUpdate = true;
      trailInst.count = trailWriteIdx;
      trailInst.instanceMatrix.needsUpdate = true;
      if (trailInst.instanceColor) trailInst.instanceColor.needsUpdate = true;

      // Aggiorna nuclei fissili (numero dinamico da arricchimento e, raggio JANIS)
      fissInst.count = activeFiss;
      for (let i = 0; i < activeFiss; i++) {
        fissFlashBoost[i] = Math.max(0, fissFlashBoost[i] - dtSim * 2.6);
        const pulse = 1.0 + 0.08 * Math.sin(t * 2.8 + i) + fissFlashBoost[i] * 0.38;
        dummy.position.copy(fissPositions[i]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(rFiss * pulse);
        dummy.updateMatrix();
        fissInst.setMatrixAt(i, dummy.matrix);
      }
      fissInst.instanceMatrix.needsUpdate = true;

      // Aggiorna nuclei fertili + anelli risonanti (numero dinamico da 1 - e, raggio JANIS)
      fertInst.count = activeFert;
      resRingInst.count = activeFert;
      fertMat.color.set(cycleCols.fertile);
      fertMat.emissive.set(cycleCols.fertileEmissive);
      for (let i = 0; i < activeFert; i++) {
        fertFlashBoost[i] = Math.max(0, fertFlashBoost[i] - dtSim * 2.4);
        const fp = fertPositions[i];
        dummy.position.copy(fp);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(rFert * (1.0 + fertFlashBoost[i] * 0.34));
        dummy.updateMatrix();
        fertInst.setMatrixAt(i, dummy.matrix);

        dummy.rotation.set(t * 0.8 + i, t * 0.5, 0);
        dummy.scale.setScalar(
          vis.resRingScale * (0.9 + 0.12 * Math.sin(t * 2.5 + i)) + fertFlashBoost[i] * 0.42,
        );
        dummy.updateMatrix();
        resRingInst.setMatrixAt(i, dummy.matrix);
        tmpColor.copy(tmpResRestColor).lerp(tmpResFlashColor, fertFlashBoost[i]);
        resRingInst.setColorAt(i, tmpColor);
      }
      fertInst.instanceMatrix.needsUpdate = true;
      resRingInst.instanceMatrix.needsUpdate = true;
      if (resRingInst.instanceColor) resRingInst.instanceColor.needsUpdate = true;

      // Aggiorna scintille attive
      let activeSparkCount = 0;
      for (let i = 0; i < MAX_SPARKS; i++) {
        const s = sparkSlots[i];
        if (!s.active) continue;
        s.age += dtSim;
        if (s.age >= s.maxAge) {
          s.active = false;
          continue;
        }
        const lifeFrac = s.age / s.maxAge;
        const sc = s.implode
          ? s.baseScale * Math.max(0.15, 1.0 - lifeFrac * 0.85)
          : s.baseScale * (1.25 - lifeFrac * 1.0);
        dummy.position.copy(s.pos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        sparkInst.setMatrixAt(activeSparkCount, dummy.matrix);
        tmpColor.copy(s.color).multiplyScalar(1.0 - lifeFrac * 0.72);
        sparkInst.setColorAt(activeSparkCount, tmpColor);
        activeSparkCount++;
      }
      sparkInst.count = activeSparkCount;
      if (activeSparkCount > 0) {
        sparkInst.instanceMatrix.needsUpdate = true;
        if (sparkInst.instanceColor) sparkInst.instanceColor.needsUpdate = true;
      }

      // Aggiorna anelli d'urto reali (fissioni & catture risonanti)
      let activeBurstCount = 0;
      for (let i = 0; i < MAX_BURSTS; i++) {
        const b = burstSlots[i];
        if (!b.active) continue;
        b.age += dtSim;
        if (b.age >= b.maxAge) {
          b.active = false;
          continue;
        }
        const ph = b.age / b.maxAge;
        dummy.position.copy(b.pos);
        dummy.rotation.set(b.rotX + t * 0.7, b.rotY + t * 0.4, 0);
        dummy.scale.setScalar(0.55 + ph * b.maxScale);
        dummy.updateMatrix();
        burstInst.setMatrixAt(activeBurstCount, dummy.matrix);
        tmpColor.copy(b.color).multiplyScalar(Math.max(0.05, 1.0 - ph * 0.85));
        burstInst.setColorAt(activeBurstCount, tmpColor);
        activeBurstCount++;
      }
      burstInst.count = activeBurstCount;
      if (activeBurstCount > 0) {
        burstInst.instanceMatrix.needsUpdate = true;
        if (burstInst.instanceColor) burstInst.instanceColor.needsUpdate = true;
      }
    };

    // Pre-riscaldamento iniziale per mostrare subito spezzate multi-urto e interazioni reali
    for (let w = 0; w < 20; w++) {
      stepSimulation(0.03);
    }

    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible && (!isPrintingRef.current || printSnapshotCapturedRef.current)) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const dtSim = dt * simSpeedRef.current;
      stepSimulation(dtSim);

      if (!rotRef.current.dragging && rotRef.current.autoSpin) {
        rotRef.current.yaw += dt * 0.22;
      }
      cellGroup.rotation.y = rotRef.current.yaw;
      cellGroup.rotation.x = rotRef.current.pitch;
      rotRef.current.distance += (rotRef.current.targetDistance - rotRef.current.distance) * Math.min(1, dt * 10);
      camera.position.z = rotRef.current.distance;

      renderer.render(scene, camera);
    };

    captureSnapshotRef.current = () => {
      try {
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    };

    animate();
    setWebglReady(true);
    if (isPrintingRef.current && !printSnapshotCapturedRef.current) {
      try {
        const snap = renderer.domElement.toDataURL('image/png');
        if (snap) {
          printSnapshotCapturedRef.current = true;
          setPrintSnapshotUrl(snap);
        }
      } catch {
        // fallback to snapTimer
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 0.35 : -0.35;
      rotRef.current.targetDistance = Math.max(2.1, Math.min(7.2, rotRef.current.targetDistance + delta));
    };
    container.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      setWebglReady(false);
      captureSnapshotRef.current = null;
      cancelAnimationFrame(rafId);
      io.disconnect();
      resizeObs?.disconnect();
      container.removeEventListener('wheel', onWheel);
      window.removeEventListener('resize', onResize);
      boxGeo.dispose();
      edgesGeo.dispose();
      fissGeo.dispose();
      fertGeo.dispose();
      resRingGeo.dispose();
      h2oGeo.dispose();
      nGeo.dispose();
      trailGeo.dispose();
      sparkGeo.dispose();
      burstGeo.dispose();
      boxMat.dispose();
      fissMat.dispose();
      fertMat.dispose();
      resRingMat.dispose();
      h2oOMat.dispose();
      h2oHMat.dispose();
      nMat.dispose();
      trailMat.dispose();
      sparkMat.dispose();
      burstMat.dispose();
      fissInst.dispose();
      fertInst.dispose();
      resRingInst.dispose();
      h2oInst.dispose();
      h2oHInst.dispose();
      nInst.dispose();
      trailInst.dispose();
      sparkInst.dispose();
      burstInst.dispose();
      renderer.dispose();
    };
  }, [height, shouldMountWebgl]);

  const onPointerDown = (e: React.PointerEvent) => {
    const pointers = activePointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignora
    }
    rotRef.current.autoSpin = false;

    if (pointers.size >= 2) {
      const metrics = getTwoPointerMetrics(pointers);
      if (metrics && metrics.distance > 4) {
        pinchStartRef.current = {
          dist: metrics.distance,
          camDist: rotRef.current.targetDistance,
        };
      }
      rotRef.current.dragging = false;
      rotRef.current.movedDist = 999;
      return;
    }

    pinchStartRef.current = null;
    rotRef.current.dragging = true;
    rotRef.current.lastX = e.clientX;
    rotRef.current.lastY = e.clientY;
    rotRef.current.movedDist = 0;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const pointers = activePointersRef.current;
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointers.size >= 2) {
      const metrics = getTwoPointerMetrics(pointers);
      if (metrics && metrics.distance > 4) {
        if (!pinchStartRef.current) {
          pinchStartRef.current = {
            dist: metrics.distance,
            camDist: rotRef.current.targetDistance,
          };
        } else {
          const scale = metrics.distance / pinchStartRef.current.dist;
          rotRef.current.targetDistance = Math.max(
            2.1,
            Math.min(7.2, pinchStartRef.current.camDist / Math.max(0.25, Math.min(4, scale))),
          );
        }
      }
      return;
    }

    if (!rotRef.current.dragging) return;
    const dx = e.clientX - rotRef.current.lastX;
    const dy = e.clientY - rotRef.current.lastY;
    rotRef.current.movedDist += Math.hypot(dx, dy);
    rotRef.current.lastX = e.clientX;
    rotRef.current.lastY = e.clientY;
    const sensX = e.pointerType === 'touch' ? 0.012 : 0.01;
    const sensY = e.pointerType === 'touch' ? 0.01 : 0.008;
    rotRef.current.yaw += dx * sensX;
    rotRef.current.pitch = Math.max(-0.8, Math.min(0.95, rotRef.current.pitch + dy * sensY));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const pointers = activePointersRef.current;
    const wasSingleTouchTap =
      e.pointerType === 'touch' &&
      pointers.size === 1 &&
      !pinchStartRef.current &&
      rotRef.current.movedDist < 12;

    pointers.delete(e.pointerId);
    try {
      if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignora
    }

    if (pointers.size === 1) {
      const remaining = pointers.values().next().value as ActivePoint;
      pinchStartRef.current = null;
      rotRef.current.dragging = true;
      rotRef.current.lastX = remaining.x;
      rotRef.current.lastY = remaining.y;
      return;
    }

    if (pointers.size === 0) {
      pinchStartRef.current = null;
      rotRef.current.dragging = false;
      if (wasSingleTouchTap && registerTapAndCheckDouble(doubleTapRef.current, e.clientX, e.clientY)) {
        resetView();
      }
    }
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const targetTag = (e.target as HTMLElement | null)?.tagName;
    const isInteractiveChild = targetTag === 'BUTTON' || targetTag === 'INPUT';
    if (e.key === ' ' && !isInteractiveChild) {
      e.preventDefault();
      toggleSimPaused();
    } else if ((e.key === 'r' || e.key === 'R') && targetTag !== 'INPUT') {
      e.preventDefault();
      resetView();
    } else if (e.key === 'Escape') {
      setShowPhysicsInfo(false);
      setIsFullscreen(false);
    }
  };

  const isAlert = thermalDeltaRho > 150;
  const isDamp = thermalDeltaRho < -150;

  return (
    <>
      {isFullscreen && (
        <div
          className="canvas-fullscreen-backdrop"
          onClick={() => setIsFullscreen(false)}
          aria-hidden="true"
        />
      )}
      <div
        ref={frameRef}
        className={`canvas-frame ${isFullscreen ? 'is-fullscreen' : ''}`}
        style={
          height === '100%'
            ? { flex: '1 1 0', minHeight: 200 }
            : { height: typeof height === 'number' ? `${height}px` : height }
        }
        tabIndex={0}
        role="application"
        aria-label="Simulazione 3D micro-neutronica di moderazione e cattura risonante"
        onKeyDown={onKeyDown}
      >
      <div className="canvas-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexWrap: 'wrap' }}>
          <h3 className={`canvas-title ${isAlert ? 'alert' : cycle === 'Th_U' ? 'thorium' : ''}`}>
            {label ? (
              <>
                Micro-Cella · {label}
              </>
            ) : (
              <>Micro-Cella ({selectedBranch === 'theta_1' ? 'Sotto-moderata' : 'Sovra-moderata'})</>
            )}
          </h3>
          <div className="canvas-telemetry" aria-label="Rapporto di moderazione della micro-cella">
            <span className="canvas-telemetry-item">
              <span className="canvas-telemetry-key">θ =</span>
              <span className="canvas-telemetry-val">{theta.toFixed(2)}</span>
            </span>
          </div>
          {(isAlert || isDamp) && (
            <span className={`badge ${isAlert ? 'badge-alert' : 'badge-safe'}`}>
              {isAlert ? 'ΔT↑: Reazione Divergente' : 'ΔT↑: Auto-Spegnimento'}
            </span>
          )}
        </div>
        <div className="canvas-ctrl-group">
          {toolbarModeSwitch}
          {!reducedMotion && !webglFailed && (
            <button
              type="button"
              className="canvas-ctrl-btn canvas-ctrl-btn-icon"
              onClick={resetView}
              aria-label="Reimposta vista micro-cella 3D"
              title="Reimposta vista 3D"
            >
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className={`canvas-ctrl-btn ${showPhysicsInfo ? 'active' : ''}`}
            onClick={() => setShowPhysicsInfo((v) => !v)}
            aria-expanded={showPhysicsInfo}
          >
            <HelpCircle size={12} aria-hidden="true" />
            <span>Fisica 3D</span>
          </button>
          {!hideExpandButton && (
            <button
              type="button"
              className={`canvas-ctrl-btn canvas-ctrl-btn-icon ${isFullscreen ? 'active' : ''}`}
              onClick={() => setIsFullscreen((v) => !v)}
              aria-label={isFullscreen ? 'Esci da schermo intero 3D' : 'Espandi modello 3D a schermo intero'}
              title={isFullscreen ? 'Esci da schermo intero (Esc)' : 'Espandi 3D a schermo intero'}
            >
              {isFullscreen ? <Minimize2 size={12} aria-hidden="true" /> : <Maximize2 size={12} aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      <div className="canvas-viewport" data-has-snapshot={printSnapshotUrl ? 'true' : undefined}>
        {reducedMotion || webglFailed ? (
          <StaticMicroView
            cycle={cycle}
            theta={theta}
            resonanceMode={resonanceMode}
            thermalDeltaRho={thermalDeltaRho}
            selectedBranch={selectedBranch}
            resonanceEscapeP={resonanceEscapeP}
            thermalUtilizationF={thermalUtilizationF}
            effectiveI={effectiveI}
            enrichment={enrichment}
            waterDensityRatio={waterDensityRatio}
            powerDensityFactor={powerDensityFactor}
          />
        ) : !nearViewport && !forcePrintRender ? (
          <div className="canvas-placeholder" aria-hidden="true" />
        ) : (
          <div
            ref={containerRef}
            className={`canvas-webgl-host ${webglReady ? 'is-ready' : ''}`}
            style={{ width: '100%', height: '100%', cursor: 'grab', touchAction: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        )}
        {printSnapshotUrl && <img src={printSnapshotUrl} alt="" className="print-canvas-snapshot" />}

        {trackSingleNeutron && !reducedMotion && !webglFailed && (
          <div className="micro-hero-pill" role="status" aria-live="polite">
            <span style={{ color: heroHud.color }}>●</span>
            <span>
              1n · <RichPhysicsText text={heroHud.label} />
            </span>
          </div>
        )}

        {showPhysicsInfo && (
          <div className="physics-info-overlay is-scoped-overlay" role="dialog" aria-label="Significato fisico della micro-cella 3D">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: '0.84rem', color: '#38BDF8' }}>
                Micro-Cella 3D — I 4 Fattori
              </strong>
              <button
                type="button"
                onClick={() => setShowPhysicsInfo(false)}
                aria-label="Chiudi spiegazione micro-cella"
                style={{ background: 'transparent', border: 'none', color: '#CBD5E1', cursor: 'pointer', padding: 4 }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <ul style={{ margin: 0, paddingLeft: 16, display: 'grid', gap: 6, fontSize: '0.77rem', lineHeight: 1.45, color: '#E2E8F0' }}>
              <li><strong>Moderazione in <span className="chem-sub">H<sub>2</sub>O</span>:</strong> i neutroni veloci (gialli) rallentano in pochi urti elastici sull&apos;idrogeno fino a diventare termici (ciano).</li>
              <li><strong>Trappole risonanti (<MathFormula latex="1-p" />):</strong> gli anelli viola sui fertili ({resonanceMode === 'janis_inf' ? <MathFormula latex="I_\infty" /> : <MathFormula latex="I_{\mathrm{eff}}" />}{effectiveI !== undefined ? <span className="mono"> = {effectiveI.toFixed(1)} b</span> : null}) catturano neutroni durante il rallentamento.</li>
              <li><strong>Cattura in acqua (<MathFormula latex="1-f" />):</strong> in regime sovra-moderato (<MathFormula latex="\theta_2" />) un aumento <MathFormula latex="\Delta T = +20\,^\circ\text{C}" /> riduce le catture in acqua e rende il sistema instabile.</li>
              <li><strong>Fissione (<MathFormula latex="\eta" />):</strong> l&apos;urto termico su fissile (<Iso mass={235} el="U" /> o <Iso mass={233} el="U" />) genera un nuovo neutrone veloce chiudendo il ciclo.</li>
            </ul>
          </div>
        )}
      </div>

      {!reducedMotion && !webglFailed && (
        <div className="canvas-dock-bar no-print">
          <div className="canvas-zoom-hud" role="group" aria-label="Controllo tracciamento e velocità simulazione micro-cella 3D">
            <button
              type="button"
              className={`canvas-zoom-btn ${trackSingleNeutron ? 'active' : ''}`}
              aria-pressed={trackSingleNeutron}
              onClick={() => setTrackSingleNeutron((v) => !v)}
              aria-label={
                trackSingleNeutron
                  ? 'Disattiva tracciamento singolo neutrone'
                  : 'Traccia un singolo neutrone nella micro-cella'
              }
              title="Modalità 1n: isola un singolo neutrone (fino a 10 urti) attenuando lo sciame di sfondo"
            >
              <Crosshair size={13} aria-hidden="true" />
              <span>1n</span>
            </button>
            <span className="canvas-hud-sep" aria-hidden="true" />
            <button
              type="button"
              className={`canvas-zoom-btn canvas-zoom-btn-icon ${simSpeed === 0 ? 'active' : ''}`}
              aria-pressed={simSpeed === 0}
              onClick={toggleSimPaused}
              aria-label={simSpeed === 0 ? 'Riprendi simulazione micro-cella' : 'Metti in pausa simulazione micro-cella'}
              title={simSpeed === 0 ? 'Riprendi simulazione (Spazio)' : 'Congela istante 3D (Spazio)'}
            >
              {simSpeed === 0 ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
            </button>
            <span className="canvas-hud-sep" aria-hidden="true" />
            {MICRO_SPEED_STEPS.map((sp) => (
              <button
                key={sp}
                type="button"
                className={`canvas-zoom-btn ${Math.abs(simSpeed - sp) < 0.01 ? 'active' : ''}`}
                aria-pressed={Math.abs(simSpeed - sp) < 0.01}
                onClick={() => selectSimSpeed(sp)}
                aria-label={`Velocità simulazione ${sp}x`}
                title={`Velocità animazione ${sp}×`}
              >
                {sp}×
              </button>
            ))}
            <span className="canvas-hud-sep" aria-hidden="true" />
            <button
              type="button"
              className="canvas-zoom-btn canvas-zoom-btn-icon"
              onClick={zoomOut}
              aria-label="Riduci zoom micro-cella 3D"
              title="Allontana camera (rotella giù)"
            >
              <ZoomOut size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="canvas-zoom-btn canvas-zoom-btn-icon"
              onClick={zoomIn}
              aria-label="Aumenta zoom micro-cella 3D"
              title="Avvicina camera (rotella su)"
            >
              <ZoomIn size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className="canvas-footer-legend">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
          <span>
            <span style={{ color: cycle === 'U_Pu' ? PARTICLE_PALETTE.uranium235 : PARTICLE_PALETTE.uranium233 }}>●</span>{' '}
            <Iso mass={cycle === 'U_Pu' ? 235 : 233} el="U" />
          </span>
          <span>
            <span style={{ color: cycle === 'U_Pu' ? PARTICLE_PALETTE.uranium238 : PARTICLE_PALETTE.thorium232 }}>●</span>{' '}
            <Iso mass={cycle === 'U_Pu' ? 238 : 232} el={cycle === 'U_Pu' ? 'U' : 'Th'} />
          </span>
          <span>
            <span style={{ color: PARTICLE_PALETTE.resonanceCapture }}>◯</span>{' '}
            {resonanceMode === 'janis_inf' ? (
              <MathFormula latex="I_\infty" />
            ) : (
              <MathFormula latex="I_{\mathrm{eff}}" />
            )}
          </span>
          <span>
            <span style={{ color: PARTICLE_PALETTE.oxygen16 }}>●</span>
            <span style={{ color: PARTICLE_PALETTE.hydrogen1 }}>●</span> <span className="chem-sub">H<sub>2</sub>O</span>
          </span>
          <span>
            <span style={{ color: PARTICLE_PALETTE.neutronFastLegend }}>●</span> Veloci →{' '}
            <span style={{ color: isAlert ? PARTICLE_PALETTE.neutronLeak : PARTICLE_PALETTE.neutronThermal }}>●</span> Termici
          </span>
        </div>
        {resonanceEscapeP !== undefined && thermalUtilizationF !== undefined && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="mono" style={{ color: '#DDD6FE' }}>
              p = {resonanceEscapeP.toFixed(3)}
            </span>
            <span className="mono" style={{ color: '#7DD3FC' }}>
              f = {thermalUtilizationF.toFixed(3)}
            </span>
          </div>
        )}
      </div>
      </div>
    </>
  );
};
