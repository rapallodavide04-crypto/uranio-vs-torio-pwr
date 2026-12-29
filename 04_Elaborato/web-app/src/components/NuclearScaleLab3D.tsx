import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  ATLAS_NUCLIDE_MAP,
  type AtlasChannel,
  type AtlasNuclideId,
  type AtlasNuclideSpec,
  type AtlasSpectrum,
  crossSectionRadiusFm,
  generateNucleonCluster,
  getChannelCrossSectionBarn,
  isChannelTabulated,
  type NucleonPoint,
  quantumEnhancementRatio,
  R_NUCLEON_FM,
} from '../physics/nuclearAtlasModel';
import { CHART_STYLE } from '../design/tokens';
import { PARTICLE_PALETTE } from '../design/particlePalette';
import {
  ActivePoint,
  createDoubleTapState,
  getTwoPointerMetrics,
  registerTapAndCheckDouble,
} from '../utils/touchGestures';
import { MathFormula } from './MathFormula';
import { Iso } from './ChemFormula';
import {
  Focus,
  HelpCircle,
  Maximize2,
  Minimize2,
  RotateCcw,
  Scan,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export type AtlasViewMode = 'physical' | 'cross_section';
export type AtlasSigmaScale = 'linear' | 'log';

export interface NuclearScaleLab3DProps {
  nuclideIds: AtlasNuclideId[];
  selectedId: AtlasNuclideId;
  onSelectNuclide: (id: AtlasNuclideId) => void;
  viewMode: AtlasViewMode;
  channel: AtlasChannel;
  spectrum: AtlasSpectrum;
  sigmaScale: AtlasSigmaScale;
  reducedMotion?: boolean;
  height?: number | string;
}

const MAX_ATLAS_NUCLEONS = 2400;
const FM_TO_SCENE = 0.085; // 1 fm = 0.085 unita' 3D (U-235: R = 0.655 unita')
const VISUAL_NUCLEON_FM = 1.08; // Raggio visivo compatto (modello goccia liquida senza vuoti interni)

const FRESNEL_SHELL_VERT = `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const FRESNEL_SHELL_FRAG = `
  precision highp float;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewDir)));
    float alpha = pow(clamp(rim, 0.0, 1.0), 3.0) * uOpacity;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const SIGMA_DISC_VERT = `
  varying vec2 vLocalXY;
  void main() {
    vLocalXY = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SIGMA_DISC_FRAG = `
  precision highp float;
  uniform vec3 uInnerColor;
  uniform vec3 uOuterColor;
  uniform float uSplitFrac;
  uniform float uHasSplit;
  uniform float uBlend;
  uniform float uIsSelected;
  varying vec2 vLocalXY;

  void main() {
    float r = length(vLocalXY);
    if (r > 1.0) discard;

    vec3 col = uInnerColor;
    float alpha = 0.0;

    if (uHasSplit > 0.5) {
      float sf = clamp(uSplitFrac, 0.05, 0.96);
      if (r <= sf) {
        float t = r / sf;
        col = uInnerColor;
        alpha = mix(0.05, 0.28, pow(t, 1.35));
        float innerEdge = smoothstep(sf - 0.022, sf, r) * (1.0 - smoothstep(sf, sf + 0.014, r));
        alpha = max(alpha, innerEdge * (0.65 + 0.25 * uIsSelected));
      } else {
        float t = (r - sf) / max(1.0 - sf, 0.01);
        col = uOuterColor;
        alpha = mix(0.07, 0.28, pow(t, 1.25));
        float innerHalo = 1.0 - smoothstep(sf, sf + 0.025, r);
        col = mix(col, uInnerColor, innerHalo * 0.45);
      }
    } else {
      col = uInnerColor;
      alpha = mix(0.05, 0.28, pow(r, 1.45));
    }

    float selBoost = uIsSelected > 0.5 ? 1.48 : 0.72;
    alpha *= selBoost;
    col = uIsSelected > 0.5 ? mix(col, vec3(1.0), 0.14) : col * 0.88;

    float outerRing = smoothstep(0.955, 0.988, r);
    float ringAlpha = uIsSelected > 0.5 ? 0.96 : 0.68;
    alpha = max(alpha, outerRing * ringAlpha);
    col = mix(col, vec3(1.0), outerRing * (uIsSelected > 0.5 ? 0.30 : 0.08));

    gl_FragColor = vec4(col, alpha * uBlend);
  }
`;

function formatBarnCompact(val: number): string {
  if (val <= 0) return '0 b';
  if (val >= 100) return `${val.toFixed(0)} b`;
  if (val >= 1) return `${val.toFixed(1)} b`;
  if (val >= 0.01) return `${val.toFixed(3)} b`;
  return `${val.toExponential(1)} b`;
}

function computeVisualSigmaRadiusFm(
  _nuc: AtlasNuclideSpec,
  sigmaB: number,
  sigmaScale: AtlasSigmaScale,
): number {
  if (sigmaB <= 0) return 0;
  const rExact = crossSectionRadiusFm(sigmaB);
  const R_REF_FM = 8.0;
  if (sigmaScale === 'linear' || rExact <= R_REF_FM) {
    return rExact;
  }
  return R_REF_FM * (1.0 + 2.2 * Math.log10(rExact / R_REF_FM));
}

function getChannelAccent(nuc: AtlasNuclideSpec, _channel: AtlasChannel): string {
  // I colori dei nuclidi provengono sempre dalla Single Source of Truth (NUCLIDE_COLORS / PARTICLE_PALETTE)
  return nuc.accentHex;
}

const StaticNuclearAtlasView: React.FC<{
  nuclideIds: AtlasNuclideId[];
  selectedId: AtlasNuclideId;
  onSelectNuclide: (id: AtlasNuclideId) => void;
  viewMode: AtlasViewMode;
  channel: AtlasChannel;
  spectrum: AtlasSpectrum;
  sigmaScale: AtlasSigmaScale;
}> = ({ nuclideIds, selectedId, onSelectNuclide, viewMode, channel, spectrum, sigmaScale }) => {
  const specs = nuclideIds.map((id) => ATLAS_NUCLIDE_MAP[id]);
  const n = specs.length;
  const W = 560;
  const H = 260;
  const padX = 44;
  const stepX = n > 1 ? (W - padX * 2) / (n - 1) : 0;
  const cy = 118;

  const maxPhysR = Math.max(...specs.map((s) => s.R_phys_fm), 7.8);
  const maxSigR = Math.max(
    ...specs.map((s) =>
      computeVisualSigmaRadiusFm(s, getChannelCrossSectionBarn(s, channel, spectrum), sigmaScale),
    ),
    8.0,
  );
  const maxSlotR = Math.min(48, (W - padX * 2) / Math.max(1, n * 2.35));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      data-static-fallback="true"
      style={{ width: '100%', height: '100%', display: 'block' }}
      role="img"
      aria-label={`Confronto statico ${viewMode === 'physical' ? 'raggi nucleari fisici' : "sezioni d'urto JANIS"}`}
    >
      <rect x={8} y={8} width={W - 16} height={H - 16} rx={10} fill="#0B1324" stroke="#1E293B" strokeWidth={1.4} />
      {specs.map((s, idx) => {
        const cx = n === 1 ? W / 2 : padX + idx * stepX;
        const isSel = s.id === selectedId;
        const physRpx = Math.max(3.2, (s.R_phys_fm / maxPhysR) * (viewMode === 'physical' ? maxSlotR : 11));
        const sigVal = getChannelCrossSectionBarn(s, channel, spectrum);
        const sigRFm = computeVisualSigmaRadiusFm(s, sigVal, sigmaScale);
        const sigRpx =
          viewMode === 'cross_section'
            ? (sigRFm / maxSigR) * maxSlotR
            : physRpx;
        const col = getChannelAccent(s, channel);
        const sfVal = spectrum === 'E0_00253' ? s.sigma_f_0_b : s.sigma_f_300_b;
        const fissFrac =
          channel === 'absorption' && sigVal > 0 && sfVal > 0 ? Math.sqrt(sfVal / sigVal) : 0;

        return (
          <g
            key={s.id}
            onClick={() => onSelectNuclide(s.id)}
            opacity={isSel ? 1 : 0.48}
            style={{ cursor: 'pointer' }}
          >
            {viewMode === 'cross_section' && sigVal > 0 && (
              <>
                <circle
                  cx={cx}
                  cy={cy}
                  r={sigRpx}
                  fill={channel === 'absorption' && fissFrac > 0 ? PARTICLE_PALETTE.resonanceCapture : col}
                  fillOpacity={isSel ? 0.34 : 0.14}
                  stroke={channel === 'absorption' && fissFrac > 0 ? PARTICLE_PALETTE.resonanceCapture : col}
                  strokeWidth={isSel ? 2.4 : 1.1}
                />
                {channel === 'absorption' && fissFrac > 0 && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={sigRpx * fissFrac}
                    fill={s.accentHex}
                    fillOpacity={isSel ? 0.46 : 0.2}
                    stroke={s.accentHex}
                    strokeWidth={isSel ? 2.2 : 1.1}
                  />
                )}
              </>
            )}
            <circle
              cx={cx}
              cy={cy}
              r={physRpx}
              fill={s.Z === 0 ? PARTICLE_PALETTE.neutronFast : PARTICLE_PALETTE.proton}
              fillOpacity={isSel ? 0.96 : 0.72}
              stroke={isSel ? s.accentHex : '#070B14'}
              strokeWidth={isSel ? 1.5 : 0.9}
            />
            <text
              x={cx}
              y={cy + maxSlotR + 24}
              textAnchor="middle"
              fill={isSel ? '#F8FAFC' : CHART_STYLE.colors.textSecondary}
              fontSize={CHART_STYLE.fontSizes.badge}
              fontFamily={CHART_STYLE.fonts.sans}
            >
              {s.id === 'n' ? (
                'n (1)'
              ) : (
                <>
                  <tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>{s.mass}</tspan>
                  {s.el}
                </>
              )}
            </text>
            <text
              x={cx}
              y={cy + maxSlotR + 40}
              textAnchor="middle"
              fill={col}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              {viewMode === 'physical'
                ? `${s.R_phys_fm.toFixed(2)} fm`
                : s.id === 'n'
                  ? 'proiet.'
                  : !isChannelTabulated(s, channel)
                    ? '—'
                    : formatBarnCompact(sigVal)}
            </text>
          </g>
        );
      })}
      <text
        x={W / 2}
        y={H - 18}
        textAnchor="middle"
        fill={CHART_STYLE.colors.textMuted}
        fontSize={CHART_STYLE.fontSizes.legend}
        fontFamily={CHART_STYLE.fonts.mono}
      >
        {viewMode === 'physical'
          ? 'Scala fisica reale R = r0·A^(1/3) [fm] · protoni (#FB7185) + neutroni (#CBD5E1)'
          : `Sezioni d'urto JANIS (${spectrum === 'E0_00253' ? '0.0253 eV' : '300 °C'}) · nucleo fisico al centro`}
      </text>
    </svg>
  );
};

export const NuclearScaleLab3D: React.FC<NuclearScaleLab3DProps> = ({
  nuclideIds,
  selectedId,
  onSelectNuclide,
  viewMode,
  channel,
  spectrum,
  sigmaScale,
  reducedMotion = false,
  height = '100%',
}) => {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [webglReady, setWebglReady] = useState(false);
  const [nearViewport, setNearViewport] = useState(true);
  const [focusSelected, setFocusSelected] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [showPhysicsInfo, setShowPhysicsInfo] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [forcePrintRender, setForcePrintRender] = useState(false);
  const [printSnapshotUrl, setPrintSnapshotUrl] = useState<string | null>(null);
  const isPrintingRef = useRef(false);
  const captureSnapshotRef = useRef<(() => string | null) | null>(null);
  const shouldMountWebgl = !reducedMotion && !webglFailed && (nearViewport || forcePrintRender);

  const labelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const projectedHitsRef = useRef<Array<{ id: AtlasNuclideId; cx: number; cy: number; screenR: number }>>([]);
  const pickNuclideAtRef = useRef<((clientX: number, clientY: number) => AtlasNuclideId | null) | null>(null);
  const scaleBarTextRef = useRef<HTMLSpanElement | null>(null);
  const scaleBarLineRef = useRef<HTMLSpanElement | null>(null);

  const onSelectRef = useRef(onSelectNuclide);
  onSelectRef.current = onSelectNuclide;

  const stateRef = useRef({
    nuclideIds,
    selectedId,
    viewMode,
    channel,
    spectrum,
    sigmaScale,
    focusSelected,
  });
  stateRef.current = {
    nuclideIds,
    selectedId,
    viewMode,
    channel,
    spectrum,
    sigmaScale,
    focusSelected,
  };

  // Pre-calcola cluster realistici di nucleoni deterministici per tutti i nuclidi del reattore
  const clusterMap = useMemo(() => {
    const out: Record<AtlasNuclideId, NucleonPoint[]> = {} as Record<AtlasNuclideId, NucleonPoint[]>;
    Object.values(ATLAS_NUCLIDE_MAP).forEach((spec, idx) => {
      out[spec.id] = generateNucleonCluster(spec.Z, spec.N, spec.R_phys_fm, 20261201 + idx * 97);
    });
    return out;
  }, []);
  const clusterMapRef = useRef(clusterMap);
  clusterMapRef.current = clusterMap;

  const rotRef = useRef({
    yaw: 0.14,
    pitch: 0.24,
    targetYaw: 0.14,
    targetPitch: 0.24,
    distance: 4.8,
    targetDistance: 4.8,
    userZoomMul: 1.0,
    lookX: 0,
    lookY: 0,
    targetLookX: 0,
    targetLookY: 0,
    autoSpin: false,
    dragging: false,
    downX: 0,
    downY: 0,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
  });
  const activePointersRef = useRef<Map<number, ActivePoint>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoomMul: number } | null>(null);
  const doubleTapRef = useRef(createDoubleTapState());

  const resetView = () => {
    setFocusSelected(false);
    rotRef.current.autoSpin = false;
    rotRef.current.targetYaw = 0.14;
    rotRef.current.targetPitch = 0.24;
    rotRef.current.userZoomMul = 1.0;
    setZoomLevel(1.0);
  };

  const stepZoom = (delta: number) => {
    const curZoom = Math.round((1 / Math.max(0.15, rotRef.current.userZoomMul)) * 4) / 4;
    const nextZoom = Math.max(0.5, Math.min(4.5, Number((curZoom + delta).toFixed(2))));
    rotRef.current.userZoomMul = 1 / nextZoom;
    setZoomLevel(nextZoom);
  };

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => setNearViewport(entries[0]?.isIntersecting ?? true),
      { rootMargin: '240px 0px 240px 0px', threshold: 0.01 },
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
      const dataUrl = captureSnapshotRef.current?.();
      if (dataUrl) setPrintSnapshotUrl(dataUrl);
    };
    const onPreparePrint = () => {
      isPrintingRef.current = true;
      setForcePrintRender(true);
      captureNow();
      snapTimer = window.setTimeout(() => window.requestAnimationFrame(captureNow), 150);
    };
    const onCleanupPrint = () => {
      window.clearTimeout(snapTimer);
      isPrintingRef.current = false;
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

    const fallbackH = typeof height === 'number' ? Math.max(220, height - 80) : 380;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    const initW = Math.max(240, container.clientWidth || 640);
    const initH = Math.max(200, container.clientHeight || fallbackH);
    renderer.setSize(initW, initH, false);
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, initW / initH, 0.03, 260);
    camera.position.set(0, 0.4, 5.0);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.AmbientLight(0xdbeafe, 0.65));
    scene.add(new THREE.HemisphereLight(0xf0f9ff, 0x0b1120, 0.78));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.75);
    keyLight.position.set(5, 7, 8);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.95);
    rimLight.position.set(-6, 3, -5);
    scene.add(rimLight);
    const bounceLight = new THREE.DirectionalLight(0xfde68a, 0.35);
    bounceLight.position.set(4, -5, 3);
    scene.add(bounceLight);

    const pivotGroup = new THREE.Group();
    scene.add(pivotGroup);
    const atlasGroup = new THREE.Group();
    pivotGroup.add(atlasGroup);

    // 1. Nucleoni reali: protoni e neutroni con shader fisico lucido e compatto dalla palette unica
    const nucleonGeo = new THREE.SphereGeometry(VISUAL_NUCLEON_FM * FM_TO_SCENE, 18, 14);
    const protonMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(PARTICLE_PALETTE.proton),
      emissive: 0x3b0718,
      emissiveIntensity: 0.14,
      roughness: 0.26,
      metalness: 0.08,
      clearcoat: 0.45,
      clearcoatRoughness: 0.22,
    });
    const neutronMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(PARTICLE_PALETTE.neutronNucleon),
      emissive: 0x1e293b,
      emissiveIntensity: 0.10,
      roughness: 0.28,
      metalness: 0.14,
      clearcoat: 0.35,
      clearcoatRoughness: 0.24,
    });
    const selNucleonTint = new THREE.Color(1.25, 1.25, 1.25);
    const dimNucleonTint = new THREE.Color(0.50, 0.54, 0.62);

    const protonInst = new THREE.InstancedMesh(nucleonGeo, protonMat, MAX_ATLAS_NUCLEONS);
    protonInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    protonInst.frustumCulled = false;
    protonInst.renderOrder = 3;
    atlasGroup.add(protonInst);

    const neutronInst = new THREE.InstancedMesh(nucleonGeo, neutronMat, MAX_ATLAS_NUCLEONS);
    neutronInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    neutronInst.frustumCulled = false;
    neutronInst.renderOrder = 3;
    atlasGroup.add(neutronInst);

    protonInst.setColorAt(0, selNucleonTint);
    neutronInst.setColorAt(0, selNucleonTint);

    // 2. Per ogni slot di nuclide (max 9): alone Fresnel al bordo, disco radiale sigma, hitbox
    const MAX_SLOTS = 9;
    const physRingGeo = new THREE.TorusGeometry(1.0, 0.018, 10, 48);
    const physShellGeo = new THREE.SphereGeometry(1.0, 28, 20);
    const sigmaDiscGeo = new THREE.CircleGeometry(1.0, 64);
    const hitGeo = new THREE.SphereGeometry(1.0, 14, 12);

    interface NuclideSlotMeshes {
      group: THREE.Group;
      physRing: THREE.Mesh;
      physShell: THREE.Mesh;
      sigmaDisc: THREE.Mesh;
      hitMesh: THREE.Mesh;
      physShellMat: THREE.ShaderMaterial;
      sigmaShaderMat: THREE.ShaderMaterial;
      physRingMat: THREE.MeshBasicMaterial;
      hitMat: THREE.MeshBasicMaterial;
      currentX: number;
      currentSigmaR: number;
    }

    const hitMeshes: THREE.Mesh[] = [];
    const slotMeshes: NuclideSlotMeshes[] = [];

    for (let s = 0; s < MAX_SLOTS; s++) {
      const group = new THREE.Group();
      atlasGroup.add(group);

      const physShellMat = new THREE.ShaderMaterial({
        vertexShader: FRESNEL_SHELL_VERT,
        fragmentShader: FRESNEL_SHELL_FRAG,
        uniforms: {
          uColor: { value: new THREE.Color(0x38bdf8) },
          uOpacity: { value: 0.34 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const physShell = new THREE.Mesh(physShellGeo, physShellMat);
      physShell.renderOrder = 4;
      group.add(physShell);

      const physRingMat = new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.55,
      });
      const physRing = new THREE.Mesh(physRingGeo, physRingMat);
      physRing.renderOrder = 4;
      physRing.visible = false;
      group.add(physRing);

      const sigmaShaderMat = new THREE.ShaderMaterial({
        vertexShader: SIGMA_DISC_VERT,
        fragmentShader: SIGMA_DISC_FRAG,
        uniforms: {
          uInnerColor: { value: new THREE.Color(0x22d3ee) },
          uOuterColor: { value: new THREE.Color(0xa78bfa) },
          uSplitFrac: { value: 0.85 },
          uHasSplit: { value: 0.0 },
          uBlend: { value: 0.0 },
          uIsSelected: { value: 0.0 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const sigmaDisc = new THREE.Mesh(sigmaDiscGeo, sigmaShaderMat);
      sigmaDisc.renderOrder = 1;
      sigmaDisc.visible = false;
      group.add(sigmaDisc);

      const hitMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.userData.slotIdx = s;
      group.add(hitMesh);
      hitMeshes.push(hitMesh);

      slotMeshes.push({
        group,
        physRing,
        physShell,
        sigmaDisc,
        hitMesh,
        physShellMat,
        sigmaShaderMat,
        physRingMat,
        hitMat,
        currentX: 0,
        currentSigmaR: 0.2,
      });
    }

    const dummy = new THREE.Object3D();
    const raycaster = new THREE.Raycaster();
    const ptrNdc = new THREE.Vector2();
    const tmpProj = new THREE.Vector3();
    const tmpEdgeProj = new THREE.Vector3();
    const tmpCamQuat = new THREE.Quaternion();
    const tmpParentQuatInv = new THREE.Quaternion();
    const tmpBillboardQuat = new THREE.Quaternion();

    let isVisible = true;
    const io = new IntersectionObserver((entries) => {
      isVisible = entries[0]?.isIntersecting ?? true;
    });
    io.observe(container);

    let sceneDirty = true;
    let lastStateSig = '';
    let lastSizeSig = `${initW}x${initH}`;

    const onResize = () => {
      if (!container) return;
      const w = Math.max(240, container.clientWidth || 640);
      const h = Math.max(200, container.clientHeight || fallbackH);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      sceneDirty = true;
    };
    const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    resizeObs?.observe(container);
    window.addEventListener('resize', onResize);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      stepZoom(e.deltaY > 0 ? -0.25 : 0.25);
      sceneDirty = true;
    };
    container.addEventListener('wheel', onWheel, { passive: false });

    pickNuclideAtRef.current = (clientX: number, clientY: number): AtlasNuclideId | null => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const mx = clientX - rect.left;
      const my = clientY - rect.top;
      // Converti coordinate viewport (scalate sotto html.is-viewport-scaled) in pixel di layout non scalati
      const sx = container.clientWidth > 0 ? rect.width / container.clientWidth : 1;
      const sy = container.clientHeight > 0 ? rect.height / container.clientHeight : 1;
      const lx = mx / Math.max(1e-4, sx);
      const ly = my / Math.max(1e-4, sy);

      // 1. Controllo proiezione 2D su schermo: privilegia i nuclei piu' piccoli se adiacenti o sovrapposti ai grandi dischi sigma
      const candidates = projectedHitsRef.current
        .map((h) => ({ ...h, dist: Math.hypot(lx - h.cx, ly - h.cy) }))
        .filter((h) => h.dist <= Math.max(h.screenR, 26));
      if (candidates.length > 0) {
        candidates.sort((a, b) => a.screenR - b.screenR || a.dist - b.dist);
        return candidates[0].id;
      }

      // 2. Fallback raycaster 3D sulle sfere hitbox
      ptrNdc.x = (mx / rect.width) * 2 - 1;
      ptrNdc.y = -(my / rect.height) * 2 + 1;
      raycaster.setFromCamera(ptrNdc, camera);
      const activeHits = hitMeshes.slice(0, stateRef.current.nuclideIds.length);
      const hits = raycaster.intersectObjects(activeHits, false);
      if (hits.length > 0) {
        const idx = hits[0].object.userData.slotIdx as number;
        return stateRef.current.nuclideIds[idx] ?? null;
      }
      return null;
    };

    let rafId = 0;
    const clock = new THREE.Clock();
    let modeBlend = stateRef.current.viewMode === 'cross_section' ? 1 : 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible && !isPrintingRef.current) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const st = stateRef.current;
      const cw = container.clientWidth || initW;
      const ch = container.clientHeight || initH;
      const stateSig = `${st.nuclideIds.join(',')}|${st.selectedId}|${st.viewMode}|${st.channel}|${st.spectrum}|${st.sigmaScale}|${st.focusSelected ? 1 : 0}|${rotRef.current.userZoomMul.toFixed(4)}|${rotRef.current.targetYaw.toFixed(4)}|${rotRef.current.targetPitch.toFixed(4)}|${rotRef.current.targetLookY.toFixed(4)}`;
      const sizeSig = `${cw}x${ch}`;
      if (stateSig !== lastStateSig || sizeSig !== lastSizeSig || rotRef.current.dragging || rotRef.current.autoSpin || isPrintingRef.current) {
        sceneDirty = true;
        lastStateSig = stateSig;
        lastSizeSig = sizeSig;
      }
      if (!sceneDirty) return;

      const targetBlend = st.viewMode === 'cross_section' ? 1 : 0;
      modeBlend += (targetBlend - modeBlend) * Math.min(1, dt * 7.5);
      if (Math.abs(targetBlend - modeBlend) < 1e-4) modeBlend = targetBlend;

      const ids = st.nuclideIds;
      const count = Math.min(MAX_SLOTS, ids.length);
      const specs = ids.slice(0, count).map((id) => ATLAS_NUCLIDE_MAP[id]);

      // 1. Calcola i raggi fisici e i raggi sigma target (in scene units) e posiziona senza sovrapposizioni
      const physRadiiScene = specs.map((sp) => sp.R_phys_fm * FM_TO_SCENE);
      const sigRadiiScene = specs.map((sp) => {
        if (st.viewMode === 'physical' && modeBlend < 0.01) {
          return sp.R_phys_fm * FM_TO_SCENE;
        }
        const sigVal = getChannelCrossSectionBarn(sp, st.channel, st.spectrum);
        const rFm = computeVisualSigmaRadiusFm(sp, sigVal, st.sigmaScale);
        return rFm * FM_TO_SCENE;
      });
      const outerRadii = specs.map((_, i) => {
        const maxR = Math.max(physRadiiScene[i], sigRadiiScene[i]);
        return physRadiiScene[i] + (maxR - physRadiiScene[i]) * modeBlend;
      });

      const maxOuter = Math.max(...outerRadii, 0.65);
      const baseGap = st.viewMode === 'cross_section' ? Math.max(0.32, maxOuter * 0.16) : 0.42;
      const totalApproxSpan =
        outerRadii.reduce((acc, r) => acc + 2 * r, 0) + Math.max(0, count - 1) * baseGap;
      const pairGap =
        st.viewMode === 'cross_section' ? Math.max(baseGap, totalApproxSpan * 0.032) : baseGap;
      const rawX: number[] = [];
      for (let i = 0; i < count; i++) {
        if (i === 0) {
          rawX.push(0);
        } else {
          rawX.push(rawX[i - 1] + outerRadii[i - 1] + outerRadii[i] + pairGap);
        }
      }
      const leftBound = count > 0 ? rawX[0] - outerRadii[0] : 0;
      const rightBound = count > 0 ? rawX[count - 1] + outerRadii[count - 1] : 0;
      const midCenter = (leftBound + rightBound) * 0.5;
      const targetXs = rawX.map((x) => x - midCenter);
      const totalSpan = Math.max(1.5, rightBound - leftBound);

      // 2. Aggiorna camera (panoramica su tutto il preset oppure focus sul nuclide selezionato)
      const selIdx = Math.max(0, specs.findIndex((sp) => sp.id === st.selectedId));
      const fovRad = (camera.fov * Math.PI) / 180;
      const aspect = Math.max(0.8, camera.aspect);

      let autoDist: number;
      let targetGroupOffsetX = 0;
      if (st.focusSelected && specs[selIdx]) {
        const selR = outerRadii[selIdx];
        const fitR = Math.max(selR * 1.45, physRadiiScene[selIdx] * 1.75);
        autoDist = Math.max(0.55, fitR / Math.tan(fovRad * 0.5));
        targetGroupOffsetX = -slotMeshes[selIdx].currentX;
      } else {
        const halfW = totalSpan * 0.56;
        const halfH = Math.max(maxOuter * 1.38, 0.9);
        const distW = halfW / (Math.tan(fovRad * 0.5) * aspect);
        const distH = halfH / Math.tan(fovRad * 0.5);
        autoDist = Math.max(2.1, Math.max(distW, distH));
        targetGroupOffsetX = 0;
      }

      const desiredDist = Math.max(0.28, Math.min(220, autoDist * rotRef.current.userZoomMul));
      const camLerp = Math.min(1, dt * 8.0);
      rotRef.current.distance += (desiredDist - rotRef.current.distance) * camLerp;
      rotRef.current.lookX = 0;
      rotRef.current.lookY += (rotRef.current.targetLookY - rotRef.current.lookY) * camLerp;
      atlasGroup.position.x += (targetGroupOffsetX - atlasGroup.position.x) * camLerp;

      if (!rotRef.current.dragging && rotRef.current.autoSpin) {
        rotRef.current.targetYaw += dt * 0.35;
      }
      rotRef.current.yaw += (rotRef.current.targetYaw - rotRef.current.yaw) * Math.min(1, dt * 9);
      rotRef.current.pitch += (rotRef.current.targetPitch - rotRef.current.pitch) * Math.min(1, dt * 9);

      pivotGroup.rotation.y = st.viewMode === 'cross_section' ? rotRef.current.yaw * 0.35 : rotRef.current.yaw;
      pivotGroup.rotation.x = st.viewMode === 'cross_section' ? rotRef.current.pitch * 0.45 : rotRef.current.pitch;

      camera.position.set(
        0,
        rotRef.current.lookY + 0.08 * rotRef.current.distance,
        rotRef.current.distance,
      );
      camera.lookAt(0, rotRef.current.lookY, 0);
      pivotGroup.updateMatrixWorld(true);

      // Orientamento billboard per i dischi di sezione d'urto (perpendicolari alla linea di vista)
      tmpCamQuat.copy(camera.quaternion);
      atlasGroup.getWorldQuaternion(tmpParentQuatInv).invert();
      tmpBillboardQuat.multiplyQuaternions(tmpParentQuatInv, tmpCamQuat);

      // 3. Aggiorna tutti i nuclidi e i relativi cluster di protoni e neutroni
      let pWrite = 0;
      let nWrite = 0;
      const clusterMapCur = clusterMapRef.current;
      const nextProjHits: Array<{ id: AtlasNuclideId; cx: number; cy: number; screenR: number }> = [];
      const projectedLabels: Array<{
        id: AtlasNuclideId;
        sx: number;
        centerY: number;
        screenR: number;
        syBottom: number;
        syTop: number;
        isSelected: boolean;
        inView: boolean;
      }> = [];
      let stillAnimating =
        rotRef.current.dragging ||
        rotRef.current.autoSpin ||
        Math.abs(targetBlend - modeBlend) > 1e-4 ||
        Math.abs(desiredDist - rotRef.current.distance) > 1e-4 ||
        Math.abs(rotRef.current.targetLookY - rotRef.current.lookY) > 1e-4 ||
        Math.abs(targetGroupOffsetX - atlasGroup.position.x) > 1e-4 ||
        Math.abs(rotRef.current.targetYaw - rotRef.current.yaw) > 1e-4 ||
        Math.abs(rotRef.current.targetPitch - rotRef.current.pitch) > 1e-4;

      for (let s = 0; s < MAX_SLOTS; s++) {
        const slot = slotMeshes[s];
        if (s >= count) {
          slot.group.visible = false;
          continue;
        }
        slot.group.visible = true;
        const spec = specs[s];
        const tX = targetXs[s];
        if (Math.abs(slot.currentX) < 1e-6 && tX !== 0 && !rotRef.current.dragging) {
          slot.currentX += (tX - slot.currentX) * Math.min(1, dt * 10.0);
        } else {
          slot.currentX += (tX - slot.currentX) * Math.min(1, dt * 9.0);
        }
        slot.group.position.set(slot.currentX, 0, 0);

        const rPhysScene = physRadiiScene[s];
        const sigVal = getChannelCrossSectionBarn(spec, st.channel, st.spectrum);
        const sfVal = st.spectrum === 'E0_00253' ? spec.sigma_f_0_b : spec.sigma_f_300_b;
        const targetSigScene = sigRadiiScene[s];
        slot.currentSigmaR += (targetSigScene - slot.currentSigmaR) * Math.min(1, dt * 9.0);
        if (Math.abs(tX - slot.currentX) > 1e-4 || Math.abs(targetSigScene - slot.currentSigmaR) > 1e-4) {
          stillAnimating = true;
        } else {
          slot.currentX = tX;
          slot.currentSigmaR = targetSigScene;
        }

        const isSel = spec.id === st.selectedId;
        const accentHex = getChannelAccent(spec, st.channel);

        // Alone Fresnel interno/bordo nucleo: illumina il nuclide selezionato rispetto agli altri (nessun anello esterno staccato)
        slot.physShell.scale.setScalar(rPhysScene);
        slot.physShellMat.uniforms.uColor.value.set(spec.accentHex);
        slot.physShellMat.uniforms.uOpacity.value = isSel ? (st.viewMode === 'physical' ? 0.72 : 0.58) : 0.14;

        // Dischi quantistici sezione d'urto con gradiente radiale pulito
        const showSigma = modeBlend > 0.02 && sigVal > 0 && spec.id !== 'n';
        const hasSplit = st.channel === 'absorption' && sfVal > 0 && sigVal > sfVal;
        const effR = rPhysScene + (slot.currentSigmaR - rPhysScene) * modeBlend;

        // Anello fisico visibile solo in modalita' sigma quando il disco e' molto piu' grande del nucleo
        slot.physRing.visible = showSigma && effR > rPhysScene * 1.4;
        if (slot.physRing.visible) {
          slot.physRing.scale.setScalar(rPhysScene);
          slot.physRing.quaternion.copy(tmpBillboardQuat);
          slot.physRingMat.color.set(isSel ? spec.accentHex : '#64748B');
          slot.physRingMat.opacity = isSel ? 0.9 : 0.36;
        }

        if (showSigma) {
          slot.sigmaDisc.visible = true;
          slot.sigmaDisc.quaternion.copy(tmpBillboardQuat);
          slot.sigmaDisc.scale.setScalar(Math.max(0.0001, effR));
          slot.sigmaShaderMat.uniforms.uBlend.value = modeBlend;
          slot.sigmaShaderMat.uniforms.uIsSelected.value = isSel ? 1.0 : 0.0;

          if (hasSplit) {
            const fissFrac = Math.max(0.05, Math.min(0.96, Math.sqrt(sfVal / sigVal)));
            slot.sigmaShaderMat.uniforms.uHasSplit.value = 1.0;
            slot.sigmaShaderMat.uniforms.uSplitFrac.value = fissFrac;
            slot.sigmaShaderMat.uniforms.uInnerColor.value.set(spec.accentHex);
            slot.sigmaShaderMat.uniforms.uOuterColor.value.set(PARTICLE_PALETTE.resonanceCapture);
          } else {
            slot.sigmaShaderMat.uniforms.uHasSplit.value = 0.0;
            slot.sigmaShaderMat.uniforms.uInnerColor.value.set(accentHex);
            slot.sigmaShaderMat.uniforms.uOuterColor.value.set(accentHex);
          }
        } else {
          slot.sigmaDisc.visible = false;
        }

        // Hitbox 3D e proiezione 2D su schermo per selezione diretta precisa con click
        const selR = Math.max(rPhysScene, showSigma ? slot.currentSigmaR : rPhysScene);
        slot.hitMesh.scale.setScalar(Math.max(0.24, selR));

        tmpProj.set(slot.currentX, 0, 0);
        atlasGroup.localToWorld(tmpProj);
        tmpProj.project(camera);
        tmpEdgeProj.set(slot.currentX + selR, 0, 0);
        atlasGroup.localToWorld(tmpEdgeProj);
        tmpEdgeProj.project(camera);
        let hitCx = 0;
        let hitCy = 0;
        let hitScreenR = 0;
        if (tmpProj.z < 1) {
          hitCx = (tmpProj.x * 0.5 + 0.5) * cw;
          hitCy = (-tmpProj.y * 0.5 + 0.5) * ch;
          const ex = (tmpEdgeProj.x * 0.5 + 0.5) * cw;
          const ey = (-tmpEdgeProj.y * 0.5 + 0.5) * ch;
          hitScreenR = Math.hypot(ex - hitCx, ey - hitCy);
          nextProjHits.push({ id: spec.id, cx: hitCx, cy: hitCy, screenR: hitScreenR });
        }

        // Popola protonInst e neutronInst con i nucleoni del cluster reale, illuminando il nuclide selezionato
        const pts = clusterMapCur[spec.id] ?? [];
        const localScale = FM_TO_SCENE;
        const nucInstanceScale = spec.A_int === 1 ? R_NUCLEON_FM / VISUAL_NUCLEON_FM : 1.0;
        const tint = isSel ? selNucleonTint : dimNucleonTint;
        for (let k = 0; k < pts.length; k++) {
          const np = pts[k];
          dummy.position.set(slot.currentX + np.x * localScale, np.y * localScale, np.z * localScale);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(nucInstanceScale);
          dummy.updateMatrix();
          if (np.isProton) {
            if (pWrite < MAX_ATLAS_NUCLEONS) {
              protonInst.setMatrixAt(pWrite, dummy.matrix);
              protonInst.setColorAt(pWrite, tint);
              pWrite++;
            }
          } else if (nWrite < MAX_ATLAS_NUCLEONS) {
            neutronInst.setMatrixAt(nWrite, dummy.matrix);
            neutronInst.setColorAt(nWrite, tint);
            nWrite++;
          }
        }

        // Raccogli coordinate proiettate per il layout 2D anti-collisione
        const inView =
          tmpProj.z < 1 &&
          hitCx > 34 &&
          hitCx < cw - 34 &&
          hitCy > -hitScreenR &&
          hitCy < ch + hitScreenR;
        const clampedScreenR = Math.min(hitScreenR, ch * 0.36);
        projectedLabels.push({
          id: spec.id,
          sx: hitCx,
          centerY: hitCy,
          screenR: clampedScreenR,
          syBottom: hitCy + clampedScreenR + 10,
          syTop: hitCy - clampedScreenR - 44,
          isSelected: isSel,
          inView,
        });
      }

      // 4. Posizionamento 2D anti-collisione per tutte le etichette .atlas-proj-tag
      const visibleSet = new Set<AtlasNuclideId>();
      const visibleLabels = projectedLabels.filter((item) => item.inView);
      visibleLabels.sort((a, b) => a.sx - b.sx);
      const MIN_DX = 68;
      const lastPlacedX = [-Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = 0; i < visibleLabels.length; i++) {
        const item = visibleLabels[i];
        visibleSet.add(item.id);
        const lblEl = labelRefs.current[item.id];
        if (!lblEl) continue;

        const laneYs = [
          item.syBottom,
          item.syTop,
          item.syBottom + 26,
          item.syTop - 26,
        ];

        // Evita di coprire la scale-bar in basso a sinistra (x < 190, y > ch - 58)
        let chosenLane = -1;
        for (let lane = 0; lane < 4; lane++) {
          if (item.sx - lastPlacedX[lane] >= MIN_DX) {
            if (item.sx < 190 && (lane === 0 || lane === 2) && laneYs[lane] > ch - 58) {
              continue;
            }
            chosenLane = lane;
            break;
          }
        }
        if (chosenLane === -1) {
          let bestGap = -Infinity;
          chosenLane = 0;
          for (let lane = 0; lane < 4; lane++) {
            const gap = item.sx - lastPlacedX[lane];
            if (gap > bestGap) {
              bestGap = gap;
              chosenLane = lane;
            }
          }
        }

        const maxY = item.sx < 190 ? Math.max(10, ch - 60) : Math.max(10, ch - 44);
        const finalY = Math.max(10, Math.min(maxY, laneYs[chosenLane]));
        lastPlacedX[chosenLane] = item.sx;

        lblEl.style.opacity = '1';
        lblEl.style.pointerEvents = 'auto';
        lblEl.style.zIndex = item.isSelected ? '3' : '1';
        lblEl.style.transform = `translate3d(${item.sx.toFixed(1)}px, ${finalY.toFixed(1)}px, 0) translate(-50%, 0)`;
      }

      for (const id of Object.keys(labelRefs.current)) {
        if (!visibleSet.has(id as AtlasNuclideId)) {
          const lblEl = labelRefs.current[id];
          if (lblEl) {
            lblEl.style.opacity = '0';
            lblEl.style.pointerEvents = 'none';
          }
        }
      }
      projectedHitsRef.current = nextProjHits;
      protonInst.count = pWrite;
      protonInst.instanceMatrix.needsUpdate = true;
      if (protonInst.instanceColor) protonInst.instanceColor.needsUpdate = true;
      neutronInst.count = nWrite;
      neutronInst.instanceMatrix.needsUpdate = true;
      if (neutronInst.instanceColor) neutronInst.instanceColor.needsUpdate = true;

      // Aggiorna barra di scala metrica dinamica (in fm o barn)
      if (scaleBarLineRef.current && scaleBarTextRef.current) {
        const cw = container.clientWidth || initW;
        const ch = container.clientHeight || initH;
        const visHeightWorld = 2 * Math.tan(fovRad * 0.5) * rotRef.current.distance;
        const pxPerWorld = ch / Math.max(1e-4, visHeightWorld);
        const pxPerFm = pxPerWorld * FM_TO_SCENE;
        const targetBarPx = Math.min(130, cw * 0.22);
        const rawFm = targetBarPx / Math.max(1e-4, pxPerFm);
        const niceSteps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
        let bestFm = niceSteps[0];
        for (const step of niceSteps) {
          if (step <= rawFm * 1.15) bestFm = step;
        }
        const barPx = Math.max(24, Math.min(150, bestFm * pxPerFm));
        const bestLabel = bestFm < 1 ? bestFm.toFixed(1) : String(bestFm);
        scaleBarLineRef.current.style.width = `${barPx.toFixed(0)}px`;
        if (st.viewMode === 'cross_section' && st.sigmaScale === 'log') {
          scaleBarTextRef.current.textContent = `${bestLabel} fm (nuclei · dischi log)`;
        } else if (st.viewMode === 'cross_section' && st.sigmaScale === 'linear') {
          const areaBarn = (Math.PI * bestFm * bestFm) / 100;
          scaleBarTextRef.current.textContent = `r = ${bestLabel} fm (πr² = ${formatBarnCompact(areaBarn)})`;
        } else {
          scaleBarTextRef.current.textContent = `${bestLabel} fm`;
        }
      }

      renderer.render(scene, camera);
      sceneDirty = stillAnimating;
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
    if (isPrintingRef.current) {
      const snap = captureSnapshotRef.current();
      if (snap) setPrintSnapshotUrl(snap);
    }

    return () => {
      setWebglReady(false);
      captureSnapshotRef.current = null;
      pickNuclideAtRef.current = null;
      cancelAnimationFrame(rafId);
      io.disconnect();
      resizeObs?.disconnect();
      window.removeEventListener('resize', onResize);
      container.removeEventListener('wheel', onWheel);
      nucleonGeo.dispose();
      physRingGeo.dispose();
      physShellGeo.dispose();
      sigmaDiscGeo.dispose();
      hitGeo.dispose();
      protonMat.dispose();
      neutronMat.dispose();
      slotMeshes.forEach((sm) => {
        sm.physShellMat.dispose();
        sm.sigmaShaderMat.dispose();
        sm.physRingMat.dispose();
        sm.hitMat.dispose();
      });
      protonInst.dispose();
      neutronInst.dispose();
      renderer.dispose();
    };
  }, [height, shouldMountWebgl]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const pointers = activePointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignora se il browser non supporta la cattura sul target corrente
    }

    rotRef.current.autoSpin = false;

    if (pointers.size >= 2) {
      const metrics = getTwoPointerMetrics(pointers);
      if (metrics && metrics.distance > 4) {
        pinchStartRef.current = {
          dist: metrics.distance,
          zoomMul: rotRef.current.userZoomMul,
        };
      }
      rotRef.current.dragging = false;
      rotRef.current.movedDist = 999;
      return;
    }

    pinchStartRef.current = null;
    rotRef.current.dragging = true;
    rotRef.current.downX = e.clientX;
    rotRef.current.downY = e.clientY;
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
            zoomMul: rotRef.current.userZoomMul,
          };
        } else {
          const scale = metrics.distance / pinchStartRef.current.dist;
          const nextZoom = Math.max(
            0.5,
            Math.min(4.5, (1 / Math.max(0.15, pinchStartRef.current.zoomMul)) * scale),
          );
          rotRef.current.userZoomMul = 1 / nextZoom;
          setZoomLevel(Number(nextZoom.toFixed(2)));
        }
      }
      return;
    }

    if (!rotRef.current.dragging) {
      if (containerRef.current && e.pointerType !== 'touch') {
        const hovered = pickNuclideAtRef.current?.(e.clientX, e.clientY);
        containerRef.current.style.cursor = hovered ? 'pointer' : 'grab';
      }
      return;
    }
    if (containerRef.current) {
      containerRef.current.style.cursor = 'grabbing';
    }
    const dx = e.clientX - rotRef.current.lastX;
    const dy = e.clientY - rotRef.current.lastY;
    rotRef.current.movedDist += Math.hypot(dx, dy);
    rotRef.current.lastX = e.clientX;
    rotRef.current.lastY = e.clientY;
    const sensX = e.pointerType === 'touch' ? 0.013 : 0.011;
    const sensY = e.pointerType === 'touch' ? 0.01 : 0.009;
    rotRef.current.targetYaw += dx * sensX;
    rotRef.current.targetPitch = Math.max(-0.9, Math.min(0.95, rotRef.current.targetPitch + dy * sensY));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const pointers = activePointersRef.current;
    const wasDragging = rotRef.current.dragging;
    const hadPinch = pinchStartRef.current !== null;
    pointers.delete(e.pointerId);

    try {
      if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignora eventuale rilascio gia' avvenuto
    }

    if (pointers.size === 1) {
      const remaining = pointers.values().next().value as ActivePoint;
      pinchStartRef.current = null;
      rotRef.current.dragging = true;
      rotRef.current.lastX = remaining.x;
      rotRef.current.lastY = remaining.y;
      return;
    }

    pinchStartRef.current = null;
    rotRef.current.dragging = false;

    const dragDist = Math.hypot(e.clientX - rotRef.current.downX, e.clientY - rotRef.current.downY);
    const tapMaxDist = e.pointerType === 'touch' ? 14 : 8;
    const tapMaxMoved = e.pointerType === 'touch' ? 18 : 12;
    if (wasDragging && !hadPinch && dragDist < tapMaxDist && rotRef.current.movedDist < tapMaxMoved) {
      const hitId = pickNuclideAtRef.current?.(e.clientX, e.clientY);
      if (hitId) {
        onSelectRef.current(hitId);
      } else if (e.pointerType === 'touch' && registerTapAndCheckDouble(doubleTapRef.current, e.clientX, e.clientY)) {
        resetView();
      }
    }
    if (containerRef.current) {
      const hovered = e.pointerType !== 'touch' ? pickNuclideAtRef.current?.(e.clientX, e.clientY) : null;
      containerRef.current.style.cursor = hovered ? 'pointer' : 'grab';
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'BUTTON' || tag === 'INPUT') return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      rotRef.current.targetYaw -= 0.16;
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      rotRef.current.targetYaw += 0.16;
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      stepZoom(0.5);
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      stepZoom(-0.5);
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      resetView();
    } else if (e.key === 'Escape') {
      setShowPhysicsInfo(false);
      setIsFullscreen(false);
    }
  };

  const selectedSpec = ATLAS_NUCLIDE_MAP[selectedId];
  const selectedTabulated = isChannelTabulated(selectedSpec, channel);
  const selectedSigma = getChannelCrossSectionBarn(selectedSpec, channel, spectrum);
  const selectedEnhancement = selectedTabulated
    ? quantumEnhancementRatio(selectedSigma, selectedSpec.sigma_geom_b)
    : 0;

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
            ? { flex: '1 1 0', minHeight: 260 }
            : { height: typeof height === 'number' ? `${height}px` : height }
        }
        tabIndex={0}
        role="application"
        aria-label="Atlante 3D delle dimensioni nucleari reali e sezioni d'urto JANIS"
        onKeyDown={onKeyDown}
      >
        <div className="canvas-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexWrap: 'wrap' }}>
            <h3 className="canvas-title">
              {viewMode === 'physical'
                ? 'Raggi Fisici Reali (Cluster Nucleoni in fm)'
                : "Sezioni d'Urto JANIS (Area Efficace in barn)"}
            </h3>
            <div className="canvas-telemetry" aria-label="Telemetria nuclide selezionato">
              <span className="canvas-telemetry-item">
                <span className="canvas-telemetry-key">R =</span>
                <span className="canvas-telemetry-val">{selectedSpec.R_phys_fm.toFixed(2)} fm</span>
              </span>
              {selectedSpec.id !== 'n' && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">σ =</span>
                  <span className="canvas-telemetry-val">
                    {!selectedTabulated ? '—' : formatBarnCompact(selectedSigma)}
                  </span>
                </span>
              )}
              {selectedEnhancement > 0 && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">σ/πR² =</span>
                  <span className="canvas-telemetry-val">
                    {selectedEnhancement >= 10 ? `${selectedEnhancement.toFixed(0)}×` : `${selectedEnhancement.toFixed(2)}×`}
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="canvas-ctrl-group">
            <button
              type="button"
              className={`canvas-ctrl-btn ${showPhysicsInfo ? 'active' : ''}`}
              onClick={() => setShowPhysicsInfo((v) => !v)}
              aria-expanded={showPhysicsInfo}
              title="Spiegazione fisica dell'Atlante Nucleare 3D"
            >
              <HelpCircle size={12} aria-hidden="true" />
              <span>Fisica 3D</span>
            </button>
            {!reducedMotion && !webglFailed && (
              <button
                type="button"
                className="canvas-ctrl-btn canvas-ctrl-btn-icon"
                onClick={resetView}
                aria-label="Reimposta vista 3D"
                title="Reimposta vista 3D (R)"
              >
                <RotateCcw size={12} aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className={`canvas-ctrl-btn canvas-ctrl-btn-icon ${isFullscreen ? 'active' : ''}`}
              onClick={() => setIsFullscreen((v) => !v)}
              aria-label={isFullscreen ? 'Esci da schermo intero 3D' : 'Espandi modello 3D a schermo intero'}
              title={isFullscreen ? 'Esci da schermo intero (Esc)' : 'Espandi 3D a schermo intero'}
            >
              {isFullscreen ? <Minimize2 size={12} aria-hidden="true" /> : <Maximize2 size={12} aria-hidden="true" />}
            </button>
          </div>
        </div>

        <div className="canvas-viewport" data-has-snapshot={printSnapshotUrl ? 'true' : undefined}>
          {reducedMotion || webglFailed ? (
            <StaticNuclearAtlasView
              nuclideIds={nuclideIds}
              selectedId={selectedId}
              onSelectNuclide={onSelectNuclide}
              viewMode={viewMode}
              channel={channel}
              spectrum={spectrum}
              sigmaScale={sigmaScale}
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
              onLostPointerCapture={onPointerUp}
            />
          )}
          {printSnapshotUrl && <img src={printSnapshotUrl} alt="" className="print-canvas-snapshot" />}

          {/* Etichette proiettate cliccabili sotto ogni nuclide 3D */}
          {!reducedMotion && !webglFailed && webglReady && (
            <div className="atlas-projected-labels no-print">
              {nuclideIds.map((id) => {
                const sp = ATLAS_NUCLIDE_MAP[id];
                const sig = getChannelCrossSectionBarn(sp, channel, spectrum);
                const isSel = id === selectedId;
                return (
                  <button
                    key={id}
                    type="button"
                    ref={(el) => {
                      labelRefs.current[id] = el;
                    }}
                    className={`atlas-proj-tag ${isSel ? 'is-selected' : ''}`}
                    aria-pressed={isSel}
                    aria-label={`Seleziona ${sp.nameIt}`}
                    style={{
                      opacity: 0,
                      borderColor: isSel ? sp.accentHex : undefined,
                      boxShadow: isSel ? `0 0 14px ${sp.accentHex}44` : undefined,
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectNuclide(id);
                    }}
                  >
                    <span className="atlas-proj-iso" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span
                        className="atlas-pill-dot"
                        style={{ background: sp.accentHex, opacity: isSel ? 1 : 0.78 }}
                        aria-hidden="true"
                      />
                      <span>{sp.id === 'n' ? 'n' : <Iso mass={sp.mass} el={sp.el} />}</span>
                    </span>
                    <span className="atlas-proj-val mono">
                      {viewMode === 'physical'
                        ? `${sp.R_phys_fm.toFixed(2)} fm`
                        : sp.id === 'n'
                          ? '0.84 fm'
                          : !isChannelTabulated(sp, channel)
                            ? '—'
                            : formatBarnCompact(sig)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Barra di scala metrica live in femtometri */}
          {!reducedMotion && !webglFailed && webglReady && (
            <div className="atlas-scale-bar no-print" aria-hidden="true">
              <span ref={scaleBarLineRef} className="atlas-scale-line" />
              <span ref={scaleBarTextRef} className="atlas-scale-text mono">10 fm</span>
            </div>
          )}

          {showPhysicsInfo && (
            <div className="physics-info-overlay" role="dialog" aria-label="Significato fisico dell'Atlante Nucleare 3D">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ fontSize: '0.82rem', color: '#22D3EE' }}>
                  Raggio Nucleare Fisico vs Sezione d&apos;Urto Quantistica (JANIS)
                </strong>
                <button
                  type="button"
                  onClick={() => setShowPhysicsInfo(false)}
                  aria-label="Chiudi spiegazione Atlante 3D"
                  style={{ background: 'transparent', border: 'none', color: '#CBD5E1', cursor: 'pointer', padding: 2 }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
              <ul style={{ margin: 0, paddingLeft: 16, display: 'grid', gap: 4, fontSize: '0.74rem', color: '#E2E8F0' }}>
                <li>
                  <strong>Grandezza reale (Modello a goccia liquida):</strong> il raggio nucleare scala con <MathFormula latex="R = r_0 A^{1/3}" /> (<MathFormula latex="r_0 = 1.25\,\text{fm}" />), con <MathFormula latex="Z" /> protoni (<span style={{ color: PARTICLE_PALETTE.proton }}>corallo</span>) ed <MathFormula latex="N" /> neutroni (<span style={{ color: PARTICLE_PALETTE.neutronNucleon }}>argento</span>) a densità nucleare costante.
                </li>
                <li>
                  <strong>Sezione d&apos;urto efficace (<MathFormula latex="\sigma" />):</strong> non è la dimensione fisica del bersaglio, ma la <em>probabilità quantistica di interazione</em> espressa come area <MathFormula latex="\sigma = \pi r_\sigma^2" /> (<MathFormula latex="1\,\text{b} = 100\,\text{fm}^2" />).
                </li>
                <li>
                  <strong>Perché <MathFormula latex="\sigma \gg \pi R^2" /> ai neutroni termici:</strong> a <MathFormula latex="E_0 = 0.0253\,\text{eV}" /> la lunghezza d&apos;onda di de Broglie del neutrone è <MathFormula latex="\lambda_{\mathrm{th}} \approx 1.80\,\text{\AA} = 1.8\times 10^5\,\text{fm}" />, migliaia di volte più grande del nucleo, permettendo risonanze nucleari giganti (es. <Iso mass={10} el="B" /> o <Iso mass={235} el="U" />).
                </li>
                <li>
                  <strong>Canale Assorbimento sui fissili:</strong> il disco interno rappresenta la fissione (<MathFormula latex="\sigma_f" />) e la corona esterna la cattura radiativa (<MathFormula latex="\sigma_c" />), così l&apos;area totale vale esattamente <MathFormula latex="\sigma_a = \sigma_f + \sigma_c" />.
                </li>
              </ul>
            </div>
          )}
        </div>

        {!reducedMotion && !webglFailed && (
          <div className="canvas-dock-bar no-print">
            <div className="canvas-zoom-hud" role="group" aria-label="Controlli camera Atlante 3D">
              <button
                type="button"
                className={`canvas-zoom-btn ${!focusSelected ? 'active' : ''}`}
                aria-pressed={!focusSelected}
                onClick={() => {
                  setFocusSelected(false);
                  rotRef.current.userZoomMul = 1.0;
                  setZoomLevel(1.0);
                }}
                title="Inquadra tutti i nuclidi del confronto"
              >
                <Scan size={12} aria-hidden="true" />
                <span>Panoramica</span>
              </button>
              <button
                type="button"
                className={`canvas-zoom-btn ${focusSelected ? 'active' : ''}`}
                aria-pressed={focusSelected}
                onClick={() => {
                  setFocusSelected(true);
                  rotRef.current.userZoomMul = 1.0;
                  setZoomLevel(1.0);
                }}
                title={`Metti a fuoco e ingrandisci ${selectedSpec.nameIt}`}
              >
                <Focus size={12} aria-hidden="true" />
                <span>Focus {selectedSpec.id === 'n' ? 'n' : <Iso mass={selectedSpec.mass} el={selectedSpec.el} />}</span>
              </button>

              <span className="canvas-hud-sep" aria-hidden="true" />

              <button
                type="button"
                className="canvas-zoom-btn canvas-zoom-btn-icon"
                onClick={() => stepZoom(-0.5)}
                aria-label="Riduci zoom Atlante 3D"
                title="Riduci zoom (−)"
              >
                <ZoomOut size={12} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`canvas-zoom-btn canvas-zoom-readout ${Math.abs(zoomLevel - 1.0) > 0.05 ? 'active' : ''}`}
                onClick={() => {
                  rotRef.current.userZoomMul = 1.0;
                  setZoomLevel(1.0);
                }}
                title="Ripristina zoom 1.0×"
              >
                <span>{zoomLevel.toFixed(1)}×</span>
              </button>
              <button
                type="button"
                className="canvas-zoom-btn canvas-zoom-btn-icon"
                onClick={() => stepZoom(0.5)}
                aria-label="Aumenta zoom Atlante 3D"
                title="Aumenta zoom (+)"
              >
                <ZoomIn size={12} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <div className="canvas-footer-legend">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center' }}>
            <span>
              <span style={{ color: PARTICLE_PALETTE.proton }}>●</span> Protoni (Z)
            </span>
            <span>
              <span style={{ color: PARTICLE_PALETTE.neutronNucleon }}>●</span> Neutroni (N)
            </span>
            {nuclideIds.map((id) => {
              const sp = ATLAS_NUCLIDE_MAP[id];
              return (
                <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <span style={{ color: sp.accentHex }}>◉</span>
                  <span>{sp.id === 'n' ? 'n' : <Iso mass={sp.mass} el={sp.el} />}</span>
                </span>
              );
            })}
            {viewMode === 'cross_section' && channel === 'absorption' && (
              <>
                <span title="Disco interno sui fissili: sezione d'urto di fissione σf">
                  <span style={{ color: PARTICLE_PALETTE.uranium235 }}>●</span> Fissione σ<sub>f</sub>
                </span>
                <span title="Corona esterna sui fissili (o disco pieno sui non fissili): cattura σc (o reazione (n,α) per ¹⁰B); area totale σa = σf + σc">
                  <span style={{ color: PARTICLE_PALETTE.resonanceCapture }}>◎</span> Cattura σ<sub>c</sub> (corona)
                </span>
              </>
            )}
          </div>
          <div className="mono" style={{ color: '#94A3B8', fontSize: '0.68rem' }}>
            1 b = 100 fm² · R = 1.25·A<sup>1/3</sup> fm · Clicca un nucleo sull&apos;immagine
          </div>
        </div>
      </div>
    </>
  );
};
