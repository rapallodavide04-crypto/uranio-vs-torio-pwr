import React, { useEffect, useId, useRef, useState } from 'react';
import * as THREE from 'three';
import { CycleType, J0_1, besselJ0 } from '../physics/reactorEngine';
import {
  ActivePoint,
  createDoubleTapState,
  getTwoPointerMetrics,
  registerTapAndCheckDouble,
} from '../utils/touchGestures';
import {
  compute3DVisualState,
  computeAsymmetricFissionSplit,
  computeCoreSpeciesVisualRadii,
  computeCylinderScale,
  computeDirectionalLeakageShares,
  computeMacroTransportParams,
  computeNeutronEnergyAfterFastStep,
  computeVisualTerminalEventWeights,
  createDeterministicRng,
  deflectForwardProton,
  halton,
  MACRO_FAST_SPEED_3D,
  MACRO_THERMAL_SPEED_3D,
  type MacroTransportParams,
  type VisualTerminalEventWeights,
  mapSigmaTotToSceneRadius,
  MAX_BORON_3D,
  MAX_BREED_3D,
  MAX_FISSION_FLASHES_3D,
  MAX_NEUTRONS_3D,
  NEUTRON_FAST_ENERGY_EV,
  NEUTRON_THERMAL_ENERGY_EV,
  neutronSpeedKmSFromEnergyEv,
  PARTICLE_DENSITY_MULTIPLIERS,
  type ParticleDensityPreset,
  sampleExpFreeFlight,
  sampleHelmholtzPoint,
  sampleIsotropicDir,
  samplePromptFissionNeutrons,
  SPECIES_COLORS_3D,
} from '../physics/neutronics3DModel';
import { CHART_STYLE } from '../design/tokens';
import { MathFormula } from './MathFormula';
import { Iso } from './ChemFormula';
import {
  CameraPreset,
  HeroScenario,
  ReactorCoreCameraPayload,
  ReactorCoreSettingsPayload,
  ReactorCoreSyncBus,
} from './reactorCoreSync';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  Gauge,
  HelpCircle,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Unlink,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export type { HeroScenario };

export interface NeutronKinematicsSample {
  simTime: number;
  energyEv: number;
  speedKmS: number;
  regime: 'fast' | 'slowing' | 'thermal' | 'fission' | 'boron' | 'capture' | 'leakage';
  eventMarker?: 'birth' | 'scatter' | 'fission' | 'boron' | 'capture' | 'leakage';
  isSingleMode: boolean;
  swarmFastRatio: number;
  swarmMeanSpeedKmS: number;
  activeNeutronCount: number;
}

export interface HeroHudSnapshot {
  dotColor: string;
  regimeHtml: string;
  eventHtml: string;
  collisions: number;
  rRatio: string;
  zRatio: string;
  scenario: HeroScenario;
  boronDisabled: boolean;
  particleScale: number;
  lastEventSeq?: number;
  lastEventKind?: 'birth' | 'scatter' | 'fission' | 'boron' | 'capture' | 'leakage';
  lastEventColor?: string;
}

export interface ReactorCoreControlState {
  camPreset: CameraPreset;
  spinning: boolean;
  zoomLevel: number;
  simSpeed: number;
  simPaused: boolean;
  showTrails: boolean;
  showBoron: boolean;
  showFissions: boolean;
  showProfiles: boolean;
  coreOpacityOverride: number | null;
  trackSingleNeutron: boolean;
  particleScale: number;
  particleDensity: ParticleDensityPreset;
  heroScenario: HeroScenario;
  isFullscreen: boolean;
}

export interface ReactorCoreControlActions {
  applyPreset: (preset: CameraPreset) => void;
  toggleSpin: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  toggleSimPaused: () => void;
  applySimSpeed: (nextSpeed: number) => void;
  cycleSimSpeed: () => void;
  toggleTrackSingleNeutron: () => void;
  updateVisualOpts: (patch: {
    showTrails?: boolean;
    showBoron?: boolean;
    showFissions?: boolean;
    showProfiles?: boolean;
    coreOpacityOverride?: number | null;
    trackSingleNeutron?: boolean;
    particleScale?: number;
    particleDensity?: ParticleDensityPreset;
  }) => void;
  applyParticleScale: (nextScale: number, closeUpHint?: boolean) => void;
  applyParticleDensity: (nextDensity: ParticleDensityPreset) => void;
  selectHeroScenario: (next: HeroScenario) => void;
  resetView: () => void;
  toggleFullscreen: () => void;
}

export interface ReactorCore3DProps {
  cycle: CycleType;
  hOverD: number; // rapporto geometrico H/D (default ~0.924)
  fluxIntensity?: number; // >= 0.4, scala con Phi(t)/Phi(0)
  boronFraction?: number; // 0..1, scala con N_V(t)/N_V(0)
  thermalDeltaRho?: number; // 0 = stazionario, <0 = stabile (theta_1), >0 = instabile (theta_2)
  burnupProgress?: number; // 0..1 (progresso ciclo t/t*)
  fissileRemaining?: number; // 0..1 (N_1(t)/N_1(0))
  fissileDensityFactor?: number; // 0..1 (densita' fissile visiva N_1(t) su scala comune)
  breedingFraction?: number; // 0..1 (densita' relativa Pu-239 / U-233 generato)
  leakageFraction?: number; // probabilita' fisica reale 1 - P_NL (o frazione equivalente)
  volumeRatio?: number; // V / V_nom (default 1.0)
  powerDensityFactor?: number; // (P/V) / (P_nom/V_nom) (default 1.0)
  waterDensityRatio?: number; // rho_H2O(T) / 0.720 (default 1.0)
  isSubcritical?: boolean; // stato sottocritico (reattore incapace di sostenere criticita')
  reducedMotion?: boolean;
  height?: number | string;
  label?: React.ReactNode;
  compactHud?: boolean;
  defaultShowProfiles?: boolean;
  hideDock?: boolean;
  hideHeaderControls?: boolean;
  hideExpandButton?: boolean;
  hideHeroOverlay?: boolean;
  compactHeroPill?: boolean;
  hideFooterLegend?: boolean;
  hideFooterBoron?: boolean;
  dualLegend?: boolean;
  toolbarModeSwitch?: React.ReactNode;
  syncBus?: ReactorCoreSyncBus;
  onHeroHudUpdate?: (hud: HeroHudSnapshot) => void;
  onKinematicsSample?: (sample: NeutronKinematicsSample) => void;
  onControlStateChange?: (state: ReactorCoreControlState) => void;
  controlRef?: React.MutableRefObject<ReactorCoreControlActions | null>;
  telemetry?: {
    kEff?: number;
    phiBar?: number;
    boronPpm?: number;
    theta?: number;
    enrichmentPct?: number;
    tStarMonths?: number;
    dimensions?: string;
    burnupDay?: string;
  };
}

/** Shader GLSL fisicamente fedele: autofunzione stazionaria di Helmholtz J0(nu0 * r / R) * cos(pi * z / H). */
const FLUX_VERTEX_SHADER = `
  varying vec3 vLocalPos;
  varying vec3 vNormal;
  void main() {
    vLocalPos = position;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLUX_FRAGMENT_SHADER = `
  precision highp float;
  uniform float uRadius;
  uniform float uHeight;
  uniform float uFluxIntensity;
  uniform float uTime;
  uniform float uThermalShift;
  uniform float uBurnup;
  uniform float uFissileRemaining;
  uniform float uBoron;
  uniform float uCoreOpacity;
  uniform vec3 uBaseColor;
  uniform vec3 uHotColor;
  uniform vec3 uEdgeColor;

  varying vec3 vLocalPos;
  varying vec3 vNormal;

  float besselJ0(float x) {
    float t = x / 3.0;
    float t2 = t * t;
    float t4 = t2 * t2;
    float t6 = t4 * t2;
    float t8 = t4 * t4;
    float t10 = t8 * t2;
    float t12 = t6 * t6;
    return 1.0 - 2.2499997 * t2 + 1.2656208 * t4 - 0.3163866 * t6 + 0.0444479 * t8 - 0.0039444 * t10 + 0.00021 * t12;
  }

  void main() {
    float r = length(vLocalPos.xz);
    float rNorm = clamp(r / max(uRadius, 0.001), 0.0, 1.0);
    float zNorm = clamp(vLocalPos.y / max(uHeight * 0.5, 0.001), -1.0, 1.0);

    // Soluzione analitica di Helmholtz nel cilindro omogeneo
    float flux = max(0.0, besselJ0(2.40482555 * rNorm) * cos(1.57079632 * zNorm));

    // Flusso stazionario di Helmholtz: a potenza costante cresce uFluxIntensity = Phi(t)/Phi_0;
    // lieve pulsazione solo durante transitori termici non stazionari (uThermalShift != 0)
    float thermalGate = step(0.01, abs(uThermalShift));
    float pulse = 1.0 + 0.055 * sin(uTime * 3.2) * thermalGate * abs(uThermalShift);

    float scaled = clamp(pow(flux, 0.72) * uFluxIntensity * pulse, 0.0, 2.25);

    // Isolinee di flusso (ogni 0.2 di flusso normalizzato)
    float isoDist = abs(fract(flux * 5.0 + 0.5) - 0.5);
    float isoLine = smoothstep(0.032, 0.0, isoDist) * (0.24 + 0.12 * uBurnup) * smoothstep(0.04, 0.15, flux);

    // Deplezione progressiva + assorbimento omogeneo del boro disciolto (tinta violacea a BOL)
    vec3 depletedEdge = mix(uEdgeColor, vec3(0.04, 0.06, 0.12), clamp(1.0 - uFissileRemaining, 0.0, 0.72));
    vec3 baseShifted = mix(uBaseColor, vec3(0.65, 0.54, 0.98), clamp(uBoron * 0.28, 0.0, 0.32));
    vec3 col = mix(depletedEdge, baseShifted, clamp(scaled, 0.0, 1.0));
    col = mix(col, uHotColor, smoothstep(0.46, 1.38, scaled));
    col += uHotColor * smoothstep(1.15, 2.15, scaled) * 0.26 * flux;
    col += vec3(isoLine);

    vec3 nNorm = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    vec3 lightDir = normalize(vec3(0.55, 0.75, 0.65));
    float diff = 0.74 + 0.26 * max(dot(nNorm, lightDir), 0.0);
    col *= diff;

    float fresnel = pow(1.0 - abs(nNorm.z), 1.9) * 0.44;
    col += baseShifted * fresnel * clamp(uFluxIntensity, 0.28, 2.25);

    gl_FragColor = vec4(col, uCoreOpacity);
  }
`;

const GLOW_VERTEX_SHADER = `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vLocalY;
  void main() {
    vLocalY = position.y;
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPosition.xyz;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const GLOW_FRAGMENT_SHADER = `
  precision highp float;
  uniform vec3 uGlowColor;
  uniform float uIntensity;
  uniform float uTime;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vLocalY;
  void main() {
    float viewDot = abs(dot(normalize(vNormal), normalize(vViewPos)));
    float rim = pow(clamp(1.0 - viewDot, 0.0, 1.0), 1.65);
    float axial = pow(max(0.05, cos(1.57079632 * clamp(vLocalY / 1.11, -1.0, 1.0))), 0.55);
    float coreHalo = (0.18 + 0.82 * rim) * axial;
    float shimmer = 0.92 + 0.08 * sin(uTime * 3.1);
    float level = clamp(uIntensity, 0.08, 2.6);
    float alpha = clamp(coreHalo * level * 0.56 * shimmer, 0.0, 0.88);
    vec3 glowCol = mix(uGlowColor, vec3(0.95, 0.99, 1.0), smoothstep(1.15, 2.35, level) * 0.42);
    gl_FragColor = vec4(glowCol, alpha);
  }
`;

/** Fallback 2D scientifico statico (modalita' grafici statici / assenza WebGL) */
const StaticFluxCrossSection: React.FC<{
  cycle: CycleType;
  hOverD: number;
  volumeRatio?: number;
  fluxIntensity: number;
  boronFraction: number;
  breedingFraction: number;
  thermalDeltaRho?: number;
  leakageFraction?: number;
}> = ({
  cycle,
  hOverD,
  volumeRatio = 1.0,
  fluxIntensity,
  boronFraction,
  breedingFraction,
  thermalDeltaRho = 0,
  leakageFraction = 0.0005,
}) => {
  const uid = useId().replace(/:/g, '');
  const leakMarkerId = `static-leak-arrow-${uid}`;
  const isAlert = thermalDeltaRho > 150;
  const accent = isAlert
    ? SPECIES_COLORS_3D.neutronLeak
    : cycle === 'U_Pu'
      ? SPECIES_COLORS_3D.neutronThermal
      : SPECIES_COLORS_3D.fissionHeavy;
  const breedColor = cycle === 'U_Pu' ? SPECIES_COLORS_3D.plutonium239 : SPECIES_COLORS_3D.uranium233Bred;

  // Scala coerente con il 3D a volume V(t) e rapporto H/D
  const { scaleR, scaleH } = computeCylinderScale(hOverD, volumeRatio);
  const baseUnit = 62;
  const fitScale = Math.min(1, 210 / (2 * scaleR * baseUnit), 146 / (2 * scaleH * baseUnit));
  const boxW = 2 * scaleR * baseUnit * fitScale;
  const boxH = 2 * scaleH * baseUnit * fitScale;
  const cx = 186;
  const cy = 104;
  const x0 = cx - boxW / 2;
  const y0 = cy - boxH / 2;

  // Mappa ad alta risoluzione del campo di Helmholtz J0(nu0*r/R)*cos(pi*z/H)
  const cols = 36;
  const rows = 32;
  const cw = boxW / cols;
  const ch = boxH / rows;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    const zNorm = ((r + 0.5) / rows) * 2 - 1;
    const cosZ = Math.cos((Math.PI / 2) * zNorm);
    for (let c = 0; c < cols; c++) {
      const rNorm = Math.abs(((c + 0.5) / cols) * 2 - 1);
      const val = Math.max(0, besselJ0(J0_1 * rNorm) * cosZ);
      const alpha = Math.min(0.94, Math.max(0.05, Math.pow(val, 0.78) * 0.84 * Math.min(1.4, fluxIntensity)));
      cells.push(
        <rect
          key={`${r}-${c}`}
          x={x0 + c * cw}
          y={y0 + r * ch}
          width={cw + 0.4}
          height={ch + 0.4}
          fill={accent}
          fillOpacity={alpha}
        />,
      );
    }
  }

  // 3 isolinee analitiche chiuse di flusso normalizzato (0.25, 0.50, 0.75)
  const isoPaths: string[] = [];
  for (const level of [0.25, 0.5, 0.75]) {
    let rMax = 0;
    for (let k = 0; k <= 120; k++) {
      const rn = k / 120;
      if (besselJ0(J0_1 * rn) >= level) rMax = rn;
    }
    if (rMax <= 0.02) continue;
    const steps = 36;
    const upperPts: string[] = [];
    const lowerPts: string[] = [];
    for (let s = 0; s <= steps; s++) {
      const rSigned = -rMax + (2 * rMax * s) / steps;
      const jVal = Math.max(level, besselJ0(J0_1 * Math.abs(rSigned)));
      const ratio = Math.min(1, level / jVal);
      const zNorm = (2 / Math.PI) * Math.acos(ratio);
      const px = cx + rSigned * (boxW / 2);
      const pyTop = cy - zNorm * (boxH / 2);
      const pyBot = cy + zNorm * (boxH / 2);
      upperPts.push(`${s === 0 ? 'M' : 'L'}${px.toFixed(1)},${pyTop.toFixed(1)}`);
      lowerPts.unshift(`L${px.toFixed(1)},${pyBot.toFixed(1)}`);
    }
    isoPaths.push(`${upperPts.join(' ')} ${lowerPts.join(' ')} Z`);
  }

  // Boro 10B distribuito in modo davvero omogeneo con sequenza di Halton 2D (basi 2 e 3)
  const boronCount = Math.round(Math.max(0, Math.min(1, boronFraction)) * 36);
  const boronDots = [];
  for (let i = 0; i < boronCount; i++) {
    const gx = halton(i + 1, 2);
    const gy = halton(i + 1, 3);
    boronDots.push(
      <circle
        key={`b-${i}`}
        cx={x0 + 6 + gx * (boxW - 12)}
        cy={y0 + 6 + gy * (boxH - 12)}
        r={2.2}
        fill="#A78BFA"
        stroke="#070B14"
        strokeWidth={0.6}
      />,
    );
  }

  // Nuclei di breeding concentrati al centro secondo p(r,z) propto r*J0*cos
  const breedCount = Math.round(Math.max(0, Math.min(1, breedingFraction)) * 24);
  const breedRng = createDeterministicRng(20261201);
  const breedDots = [];
  for (let i = 0; i < breedCount; i++) {
    const pt = sampleHelmholtzPoint(breedRng);
    const xNorm = pt.r * Math.cos(pt.ang);
    const px = cx + xNorm * (boxW / 2 - 6);
    const py = cy + pt.y * (boxH / 2 - 6);
    breedDots.push(
      <rect
        key={`br-${i}`}
        x={px - 2.4}
        y={py - 2.4}
        width={4.8}
        height={4.8}
        transform={`rotate(45 ${px.toFixed(1)} ${py.toFixed(1)})`}
        fill={breedColor}
        stroke="#070B14"
        strokeWidth={0.7}
      />,
    );
  }

  // Profilo radiale J0(nu0*r/R) sotto il nocciolo
  const radBaseY = Math.min(226, y0 + boxH + 50);
  const radProfH = 32;
  const radPoints: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const u = (i / 48) * 2 - 1;
    const val = Math.max(0, besselJ0(J0_1 * Math.abs(u)));
    const px = x0 + ((u + 1) / 2) * boxW;
    const py = radBaseY - val * radProfH;
    radPoints.push(`${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`);
  }
  const radPath = radPoints.join(' ');
  const radArea = `${radPath} L${(x0 + boxW).toFixed(1)},${radBaseY.toFixed(1)} L${x0.toFixed(1)},${radBaseY.toFixed(1)} Z`;

  // Profilo assiale cos(pi*z/H) a destra del nocciolo
  const axBaseX = x0 + boxW + 20;
  const axProfW = 48;
  const axPoints: string[] = [];
  for (let i = 0; i <= 40; i++) {
    const zNorm = (i / 40) * 2 - 1;
    const val = Math.max(0, Math.cos((Math.PI / 2) * zNorm));
    const px = axBaseX + val * axProfW;
    const py = y0 + ((zNorm + 1) / 2) * boxH;
    axPoints.push(`${i === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`);
  }
  const axPath = axPoints.join(' ');
  const axArea = `${axPath} L${axBaseX.toFixed(1)},${(y0 + boxH).toFixed(1)} L${axBaseX.toFixed(1)},${y0.toFixed(1)} Z`;

  // Frecce di fuga secondo la legge di Fick (J = -D grad Phi): massime al centro delle facce, 0 agli spigoli
  const leakScale = Math.min(1, Math.max(0.4, leakageFraction * 1200));
  const leakBaseLen = 11 + 10 * leakScale;
  const leakOpacity = 0.58 + 0.38 * leakScale;
  const sideOffsets = [-0.55, 0, 0.55];

  return (
    <svg
      viewBox="0 0 440 260"
      data-static-fallback="true"
      style={{ width: '100%', height: '100%', display: 'block' }}
      role="img"
      aria-label={`Sezione statica del flusso neutronico J0·cos nel cilindro con rapporto H/D = ${hOverD.toFixed(3)}`}
    >
      <defs>
        <marker
          id={leakMarkerId}
          viewBox="0 0 8 8"
          refX="6"
          refY="4"
          markerWidth="4.8"
          markerHeight="4.8"
          orient="auto"
        >
          <path d="M 0 1 L 7 4 L 0 7 z" fill="#FB7185" />
        </marker>
      </defs>

      {/* Contenitore nudo del nocciolo (r, z) */}
      <rect
        x={x0 - 3}
        y={y0 - 3}
        width={boxW + 6}
        height={boxH + 6}
        rx={4}
        fill="#0B1324"
        stroke="#475569"
        strokeWidth={1.6}
      />
      {cells}
      {isoPaths.map((d, idx) => (
        <path key={`iso-${idx}`} d={d} fill="none" stroke="#E0F2FE" strokeWidth={0.9} strokeOpacity={0.35} />
      ))}
      <line x1={x0} y1={cy} x2={x0 + boxW} y2={cy} stroke="#F1F5F9" strokeOpacity={0.28} strokeDasharray="3 3" />
      <line x1={cx} y1={y0} x2={cx} y2={y0 + boxH} stroke="#F1F5F9" strokeOpacity={0.28} strokeDasharray="3 3" />
      {boronDots}
      {breedDots}

      {/* Frecce di fuga coerenti con la legge di Fick sui lati liberi (sinistro e superiore) */}
      {sideOffsets.map((zNorm, idx) => {
        const len = leakBaseLen * Math.cos((Math.PI / 2) * zNorm);
        const py = cy + zNorm * (boxH / 2);
        return (
          <line
            key={`leak-l-${idx}`}
            x1={x0 - 4}
            y1={py}
            x2={x0 - 4 - len}
            y2={py}
            stroke="#FB7185"
            strokeWidth={1.45}
            strokeOpacity={leakOpacity * (0.65 + 0.35 * Math.cos((Math.PI / 2) * zNorm))}
            markerEnd={`url(#${leakMarkerId})`}
          />
        );
      })}
      {sideOffsets.map((rNorm, idx) => {
        const jFac = Math.max(0.18, besselJ0(J0_1 * Math.abs(rNorm)));
        const len = leakBaseLen * jFac;
        const px = cx + rNorm * (boxW / 2);
        return (
          <line
            key={`leak-t-${idx}`}
            x1={px}
            y1={y0 - 4}
            x2={px}
            y2={y0 - 4 - len}
            stroke="#FB7185"
            strokeWidth={1.45}
            strokeOpacity={leakOpacity * (0.65 + 0.35 * jFac)}
            markerEnd={`url(#${leakMarkerId})`}
          />
        );
      })}

      {/* Linee guida tratteggiate verso i due profili analitici */}
      <line x1={x0} y1={y0 + boxH + 3} x2={x0} y2={radBaseY} stroke="#94A3B8" strokeOpacity={0.2} strokeDasharray="2 3" />
      <line x1={x0 + boxW} y1={y0 + boxH + 3} x2={x0 + boxW} y2={radBaseY} stroke="#94A3B8" strokeOpacity={0.2} strokeDasharray="2 3" />
      <line x1={x0 + boxW + 3} y1={y0} x2={axBaseX} y2={y0} stroke="#94A3B8" strokeOpacity={0.2} strokeDasharray="2 3" />
      <line x1={x0 + boxW + 3} y1={y0 + boxH} x2={axBaseX} y2={y0 + boxH} stroke="#94A3B8" strokeOpacity={0.2} strokeDasharray="2 3" />

      {/* Profilo radiale inferiore J0(nu0*r/R) */}
      <line x1={x0} y1={radBaseY} x2={x0 + boxW} y2={radBaseY} stroke="#475569" strokeWidth={1} />
      <line x1={cx} y1={radBaseY - radProfH - 2} x2={cx} y2={radBaseY + 2} stroke="#475569" strokeWidth={0.8} strokeDasharray="2 2" />
      <path d={radArea} fill={accent} fillOpacity={0.14} />
      <path d={radPath} fill="none" stroke={accent} strokeWidth={1.8} />
      <text x={x0} y={radBaseY + 11} textAnchor="middle" fill={CHART_STYLE.colors.textMuted} fontWeight={400} fontSize={CHART_STYLE.fontSizes.sub} fontFamily={CHART_STYLE.fonts.mono}>
        −R
      </text>
      <text x={cx} y={radBaseY + 11} textAnchor="middle" fill={CHART_STYLE.colors.textMuted} fontWeight={400} fontSize={CHART_STYLE.fontSizes.sub} fontFamily={CHART_STYLE.fonts.mono}>
        0
      </text>
      <text x={x0 + boxW} y={radBaseY + 11} textAnchor="middle" fill={CHART_STYLE.colors.textMuted} fontWeight={400} fontSize={CHART_STYLE.fontSizes.sub} fontFamily={CHART_STYLE.fonts.mono}>
        +R
      </text>
      <text x={cx} y={radBaseY + 25} textAnchor="middle" fill={CHART_STYLE.colors.textPrimary} fontWeight={600} fontSize={CHART_STYLE.fontSizes.badge} fontFamily={CHART_STYLE.fonts.sans}>
        J<tspan dy="2.5" fontSize={CHART_STYLE.fontSizes.sub}>0</tspan><tspan dy="-2.5">(ν</tspan><tspan dy="2.5" fontSize={CHART_STYLE.fontSizes.sub}>0</tspan><tspan dy="-2.5">r/R)</tspan>
      </text>

      {/* Profilo assiale destro cos(pi*z/H) */}
      <line x1={axBaseX} y1={y0} x2={axBaseX} y2={y0 + boxH} stroke="#475569" strokeWidth={1} />
      <line x1={axBaseX - 2} y1={cy} x2={axBaseX + axProfW + 3} y2={cy} stroke="#475569" strokeWidth={0.8} strokeDasharray="2 2" />
      <path d={axArea} fill={accent} fillOpacity={0.14} />
      <path d={axPath} fill="none" stroke={accent} strokeWidth={1.8} />
      <text x={axBaseX + axProfW + 10} y={y0 + 4} textAnchor="start" fill={CHART_STYLE.colors.textMuted} fontWeight={400} fontSize={CHART_STYLE.fontSizes.sub} fontFamily={CHART_STYLE.fonts.mono}>
        +H/2
      </text>
      <text x={axBaseX + axProfW + 10} y={cy + 3} textAnchor="start" fill={CHART_STYLE.colors.textMuted} fontWeight={400} fontSize={CHART_STYLE.fontSizes.sub} fontFamily={CHART_STYLE.fonts.mono}>
        0
      </text>
      <text x={axBaseX + axProfW + 10} y={y0 + boxH + 1} textAnchor="start" fill={CHART_STYLE.colors.textMuted} fontWeight={400} fontSize={CHART_STYLE.fontSizes.sub} fontFamily={CHART_STYLE.fonts.mono}>
        −H/2
      </text>
      <text x={axBaseX + axProfW / 2} y={Math.max(16, y0 - 12)} textAnchor="middle" fill={CHART_STYLE.colors.textPrimary} fontWeight={600} fontSize={CHART_STYLE.fontSizes.badge} fontFamily={CHART_STYLE.fonts.sans}>
        cos(πz/H)
      </text>
    </svg>
  );
};

const DEFAULT_CAM_DIST = 5.45;
const INSIDE_ZOOM_LEVEL = 3.0;
const INSIDE_CAM_DIST = DEFAULT_CAM_DIST / INSIDE_ZOOM_LEVEL;
const MIN_ZOOM_LEVEL = 0.5;
const MAX_ZOOM_LEVEL = 6.0;
const ZOOM_STEP = 0.25;
const MIN_CAM_DIST = DEFAULT_CAM_DIST / MAX_ZOOM_LEVEL;
const MAX_CAM_DIST = DEFAULT_CAM_DIST / MIN_ZOOM_LEVEL;

function computeBaseFitDist(scaleR: number, scaleH: number, fovDeg: number, aspect: number): number {
  const fovRad = THREE.MathUtils.degToRad(Math.max(20, Math.min(75, fovDeg)));
  const tanHalfFov = Math.tan(fovRad / 2);
  const halfH = Math.max(1.22 * scaleH + 0.26, 1.32);
  const halfW = Math.max(1.24 * scaleR, 1.18);
  const fitH = (halfH * 1.24) / tanHalfFov;
  const fitW = (halfW * 1.22) / (tanHalfFov * Math.max(0.6, aspect));
  return Math.max(DEFAULT_CAM_DIST * 0.94, fitH, fitW);
}
const SPEED_STEPS = [0.1, 0.25, 0.5, 1.0, 1.5] as const;
const PARTICLE_SCALE_STEPS = [1, 2, 3] as const;
const PARTICLE_DENSITY_OPTIONS: ReadonlyArray<{ id: ParticleDensityPreset; label: string }> = [
  { id: 'low', label: 'Poche' },
  { id: 'normal', label: 'Media' },
  { id: 'high', label: 'Tante' },
];

export const ReactorCore3D: React.FC<ReactorCore3DProps> = ({
  cycle,
  hOverD,
  fluxIntensity = 1.0,
  boronFraction = 0.0,
  thermalDeltaRho = 0.0,
  burnupProgress = 0.0,
  fissileRemaining = 1.0,
  fissileDensityFactor,
  breedingFraction = 0.0,
  leakageFraction = 0.0005,
  volumeRatio = 1.0,
  powerDensityFactor = 1.0,
  waterDensityRatio = 1.0,
  isSubcritical = false,
  reducedMotion = false,
  height = 360,
  label,
  compactHud = false,
  defaultShowProfiles = false,
  hideDock = false,
  hideHeaderControls = false,
  hideExpandButton = false,
  hideHeroOverlay = false,
  compactHeroPill = false,
  hideFooterLegend = false,
  hideFooterBoron = false,
  dualLegend = false,
  toolbarModeSwitch,
  syncBus,
  onHeroHudUpdate,
  onKinematicsSample,
  onControlStateChange,
  controlRef,
  telemetry,
}) => {
  const instanceIdRef = useRef(`core-${Math.random().toString(36).slice(2, 9)}`);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const eventFlashRef = useRef<HTMLDivElement | null>(null);
  const heroHudRef = useRef<HTMLDivElement | null>(null);
  const heroDotRef = useRef<HTMLSpanElement | null>(null);
  const heroRegimeRef = useRef<HTMLElement | null>(null);
  const heroEventRef = useRef<HTMLSpanElement | null>(null);
  const heroCollRef = useRef<HTMLSpanElement | null>(null);
  const heroPosRef = useRef<HTMLSpanElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [nearViewport, setNearViewport] = useState(false);
  const [camPreset, setCamPreset] = useState<CameraPreset>('cutaway');
  const [spinning, setSpinning] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1.0);
  const [simSpeed, setSimSpeed] = useState<number>(1.0);
  const simSpeedRef = useRef<number>(1.0);
  simSpeedRef.current = simSpeed;
  const [simPaused, setSimPaused] = useState<boolean>(false);
  const simPausedRef = useRef<boolean>(false);
  simPausedRef.current = simPaused;
  const [showTrails, setShowTrails] = useState(true);
  const [showBoron, setShowBoron] = useState(true);
  const [showFissions, setShowFissions] = useState(true);
  const [showProfiles, setShowProfiles] = useState(defaultShowProfiles);
  const [coreOpacityOverride, setCoreOpacityOverride] = useState<number | null>(null);
  const [trackSingleNeutron, setTrackSingleNeutron] = useState(false);
  const [particleScale, setParticleScale] = useState<number>(1);
  const [particleDensity, setParticleDensity] = useState<ParticleDensityPreset>('normal');
  const [heroScenario, setHeroScenario] = useState<HeroScenario>('auto');
  const [heroHudCollapsed, setHeroHudCollapsed] = useState(false);
  const hudForceRefreshRef = useRef<boolean>(false);
  const heroScenarioRef = useRef<HeroScenario>('auto');
  heroScenarioRef.current = heroScenario;
  const heroScenarioResetNonceRef = useRef<number>(0);
  const preSingleRef = useRef<{ speed: number; preset: CameraPreset } | null>(null);
  const onHeroHudUpdateRef = useRef(onHeroHudUpdate);
  onHeroHudUpdateRef.current = onHeroHudUpdate;
  const onKinematicsSampleRef = useRef(onKinematicsSample);
  onKinematicsSampleRef.current = onKinematicsSample;
  const visualOptsRef = useRef({
    showTrails: true,
    showBoron: true,
    showFissions: true,
    showProfiles: defaultShowProfiles,
    coreOpacityOverride: null as number | null,
    trackSingleNeutron: false,
    particleScale: 1,
    particleDensity: 'normal' as ParticleDensityPreset,
  });
  visualOptsRef.current = {
    showTrails,
    showBoron,
    showFissions,
    showProfiles,
    coreOpacityOverride,
    trackSingleNeutron,
    particleScale,
    particleDensity,
  };
  const [showOptions, setShowOptions] = useState(false);
  const [showPhysicsInfo, setShowPhysicsInfo] = useState(false);
  const [webglReady, setWebglReady] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isFullscreenRef = useRef(false);
  isFullscreenRef.current = isFullscreen;
  useEffect(() => {
    hudForceRefreshRef.current = true;
  }, [heroHudCollapsed, isFullscreen]);
  const syncBusRef = useRef(syncBus);
  syncBusRef.current = syncBus;
  const [isLinked, setIsLinked] = useState<boolean>(() => syncBus?.isLinked() ?? false);
  const [forcePrintRender, setForcePrintRender] = useState(false);
  const [printSnapshotUrl, setPrintSnapshotUrl] = useState<string | null>(null);
  const isPrintingRef = useRef(false);
  const printSnapshotCapturedRef = useRef(false);
  const captureSnapshotRef = useRef<(() => string | null) | null>(null);
  const shouldMountWebgl = !reducedMotion && !webglFailed && (nearViewport || forcePrintRender);

  const paramsRef = useRef({
    cycle,
    hOverD,
    fluxIntensity,
    boronFraction,
    thermalDeltaRho,
    burnupProgress,
    fissileRemaining,
    fissileDensityFactor,
    breedingFraction,
    leakageFraction,
    volumeRatio,
    powerDensityFactor,
    waterDensityRatio,
    isSubcritical,
    reducedMotion,
    telemetryTheta: telemetry?.theta,
    telemetryBoronPpm: telemetry?.boronPpm,
    telemetryEnrichmentPct: telemetry?.enrichmentPct,
    telemetryKeff: telemetry?.kEff,
  });
  paramsRef.current = {
    cycle,
    hOverD,
    fluxIntensity,
    boronFraction,
    thermalDeltaRho,
    burnupProgress,
    fissileRemaining,
    fissileDensityFactor,
    breedingFraction,
    leakageFraction,
    volumeRatio,
    powerDensityFactor,
    waterDensityRatio,
    isSubcritical,
    reducedMotion,
    telemetryTheta: telemetry?.theta,
    telemetryBoronPpm: telemetry?.boronPpm,
    telemetryEnrichmentPct: telemetry?.enrichmentPct,
    telemetryKeff: telemetry?.kEff,
  };

  const rotRef = useRef({
    yaw: 0.72,
    pitch: 0.30,
    targetYaw: 0.72,
    targetPitch: 0.30,
    distance: DEFAULT_CAM_DIST,
    targetDistance: DEFAULT_CAM_DIST,
    lookX: 0,
    lookY: 0,
    lookZ: 0,
    targetLookX: 0,
    targetLookY: 0,
    targetLookZ: 0,
    autoSpin: false,
    dragging: false,
    lastX: 0,
    lastY: 0,
    downX: 0,
    downY: 0,
    movedDist: 0,
  });
  const activePointersRef = useRef<Map<number, ActivePoint>>(new Map());
  const pinchStartRef = useRef<{ dist: number; camDist: number } | null>(null);
  const doubleTapRef = useRef(createDoubleTapState());

  const camStateRef = useRef<{ camPreset: CameraPreset; zoomLevel: number }>({
    camPreset: 'cutaway',
    zoomLevel: 1.0,
  });
  camStateRef.current = { camPreset, zoomLevel };
  const baseFitDistRef = useRef<number>(DEFAULT_CAM_DIST);

  const getCameraPayload = (
    immediate = false,
    overrides?: Partial<ReactorCoreCameraPayload>,
  ): ReactorCoreCameraPayload => ({
    targetYaw: rotRef.current.targetYaw,
    targetPitch: rotRef.current.targetPitch,
    targetDistance: rotRef.current.targetDistance,
    targetLookX: rotRef.current.targetLookX,
    targetLookY: rotRef.current.targetLookY,
    targetLookZ: rotRef.current.targetLookZ,
    autoSpin: rotRef.current.autoSpin,
    camPreset: camStateRef.current.camPreset,
    zoomLevel: camStateRef.current.zoomLevel,
    immediate,
    ...overrides,
  });

  const emitCameraSync = (immediate = false, overrides?: Partial<ReactorCoreCameraPayload>) => {
    syncBusRef.current?.publishCamera(instanceIdRef.current, getCameraPayload(immediate, overrides));
  };

  const emitSettingsSync = (next: ReactorCoreSettingsPayload) => {
    syncBusRef.current?.publishSettings(instanceIdRef.current, next);
  };

  useEffect(() => {
    if (!syncBus) {
      setIsLinked(false);
      return;
    }
    setIsLinked(syncBus.isLinked());
    const id = instanceIdRef.current;
    const unsubLinked = syncBus.subscribeLinked(setIsLinked);
    const unsubCam = syncBus.subscribeCamera(id, (payload) => {
      rotRef.current.targetYaw = payload.targetYaw;
      rotRef.current.targetPitch = payload.targetPitch;
      rotRef.current.targetDistance = payload.targetDistance;
      rotRef.current.targetLookX = payload.targetLookX;
      rotRef.current.targetLookY = payload.targetLookY;
      rotRef.current.targetLookZ = payload.targetLookZ;
      rotRef.current.autoSpin = payload.autoSpin;
      if (payload.immediate) {
        rotRef.current.yaw = payload.targetYaw;
        rotRef.current.pitch = payload.targetPitch;
        rotRef.current.distance = payload.targetDistance;
        rotRef.current.lookX = payload.targetLookX;
        rotRef.current.lookY = payload.targetLookY;
        rotRef.current.lookZ = payload.targetLookZ;
      }
      setSpinning(payload.autoSpin);
      setCamPreset(payload.camPreset);
      setZoomLevel(payload.zoomLevel);
    });
    const unsubSettings = syncBus.subscribeSettings(id, (payload) => {
      simSpeedRef.current = payload.simSpeed;
      setSimSpeed(payload.simSpeed);
      simPausedRef.current = payload.simPaused;
      setSimPaused(payload.simPaused);
      visualOptsRef.current = {
        showTrails: payload.showTrails,
        showBoron: payload.showBoron,
        showFissions: payload.showFissions,
        showProfiles: payload.showProfiles,
        coreOpacityOverride: payload.coreOpacityOverride,
        trackSingleNeutron: payload.trackSingleNeutron,
        particleScale: payload.particleScale ?? 1,
        particleDensity: payload.particleDensity ?? 'normal',
      };
      setShowTrails(payload.showTrails);
      setShowBoron(payload.showBoron);
      setShowFissions(payload.showFissions);
      setShowProfiles(payload.showProfiles);
      setCoreOpacityOverride(payload.coreOpacityOverride);
      setTrackSingleNeutron(payload.trackSingleNeutron);
      setParticleScale(payload.particleScale ?? 1);
      setParticleDensity(payload.particleDensity ?? 'normal');
      if (payload.heroScenario !== undefined && payload.heroScenario !== heroScenarioRef.current) {
        heroScenarioRef.current = payload.heroScenario;
        setHeroScenario(payload.heroScenario);
        heroScenarioResetNonceRef.current += 1;
      }
    });
    const unsubGetter = syncBus.registerStateGetter(id, () => ({
      camera: getCameraPayload(false),
      settings: {
        simSpeed: simSpeedRef.current,
        simPaused: simPausedRef.current,
        heroScenario: heroScenarioRef.current,
        ...visualOptsRef.current,
      },
    }));
    return () => {
      unsubLinked();
      unsubCam();
      unsubSettings();
      unsubGetter();
    };
  }, [syncBus]);

  const toggleSpin = () => {
    setSpinning((prev) => {
      const next = !prev;
      rotRef.current.autoSpin = next;
      emitCameraSync(false, { autoSpin: next });
      return next;
    });
  };

  const snapZoomLevel = (z: number) =>
    Math.max(MIN_ZOOM_LEVEL, Math.min(MAX_ZOOM_LEVEL, Number((Math.round(z * 4) / 4).toFixed(2))));

  const setZoomDistance = (nextDist: number, emit = true) => {
    const refDist = Math.max(DEFAULT_CAM_DIST * 0.92, baseFitDistRef.current);
    const rawZoom = refDist / Math.max(0.1, nextDist);
    const nextZoom = snapZoomLevel(rawZoom);
    const minDist = Math.min(MIN_CAM_DIST, refDist / MAX_ZOOM_LEVEL);
    const maxDist = Math.max(MAX_CAM_DIST, refDist / MIN_ZOOM_LEVEL);
    const d = Math.max(minDist, Math.min(maxDist, refDist / nextZoom));
    rotRef.current.targetDistance = d;
    const nextPreset: CameraPreset =
      nextZoom >= 2.25 ? 'inside' : camStateRef.current.camPreset === 'inside' ? 'cutaway' : camStateRef.current.camPreset;
    const insideT =
      nextPreset === 'inside'
        ? Math.max(0, Math.min(1, (nextZoom - 1.5) / (INSIDE_ZOOM_LEVEL - 1.5)))
        : 0;
    rotRef.current.targetLookX = -0.14 * insideT;
    rotRef.current.targetLookY = 0;
    rotRef.current.targetLookZ = 0.14 * insideT;
    setZoomLevel(nextZoom);
    setCamPreset(nextPreset);
    if (emit) {
      emitCameraSync(false, { zoomLevel: nextZoom, camPreset: nextPreset });
    }
  };

  const stepZoom = (delta: number) => {
    const refDist = Math.max(DEFAULT_CAM_DIST * 0.92, baseFitDistRef.current);
    const curZoom = snapZoomLevel(camStateRef.current.zoomLevel);
    const nextZoom = snapZoomLevel(curZoom + delta);
    setZoomDistance(refDist / nextZoom);
  };

  const zoomIn = () => stepZoom(ZOOM_STEP);
  const zoomOut = () => stepZoom(-ZOOM_STEP);

  const toggleSimPaused = () => {
    const nextPaused = !simPausedRef.current;
    simPausedRef.current = nextPaused;
    setSimPaused(nextPaused);
    emitSettingsSync({
      simSpeed: simSpeedRef.current,
      simPaused: nextPaused,
      heroScenario: heroScenarioRef.current,
      ...visualOptsRef.current,
    });
  };

  const applySimSpeed = (nextSpeed: number) => {
    simSpeedRef.current = nextSpeed;
    setSimSpeed(nextSpeed);
    simPausedRef.current = false;
    setSimPaused(false);
    emitSettingsSync({
      simSpeed: nextSpeed,
      simPaused: false,
      heroScenario: heroScenarioRef.current,
      ...visualOptsRef.current,
    });
  };

  const cycleSimSpeed = () => {
    const idx = SPEED_STEPS.findIndex((s) => Math.abs(s - simSpeedRef.current) < 0.05);
    const next = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    applySimSpeed(next);
  };

  const updateVisualOpts = (patch: Partial<typeof visualOptsRef.current>) => {
    const next = { ...visualOptsRef.current, ...patch };
    visualOptsRef.current = next;
    if (patch.showTrails !== undefined) setShowTrails(patch.showTrails);
    if (patch.showBoron !== undefined) setShowBoron(patch.showBoron);
    if (patch.showFissions !== undefined) setShowFissions(patch.showFissions);
    if (patch.showProfiles !== undefined) setShowProfiles(patch.showProfiles);
    if (patch.coreOpacityOverride !== undefined) setCoreOpacityOverride(patch.coreOpacityOverride);
    if (patch.trackSingleNeutron !== undefined) setTrackSingleNeutron(patch.trackSingleNeutron);
    if (patch.particleScale !== undefined) setParticleScale(patch.particleScale);
    if (patch.particleDensity !== undefined) setParticleDensity(patch.particleDensity);
    emitSettingsSync({
      simSpeed: simSpeedRef.current,
      simPaused: simPausedRef.current,
      heroScenario: heroScenarioRef.current,
      ...next,
    });
  };

  const applyPreset = (preset: CameraPreset) => {
    const fitDist = Math.max(DEFAULT_CAM_DIST * 0.92, baseFitDistRef.current);
    setCamPreset(preset);
    if (preset === 'cutaway') {
      rotRef.current.targetYaw = 0.72;
      rotRef.current.targetPitch = 0.30;
      rotRef.current.targetDistance = fitDist;
      rotRef.current.targetLookX = 0;
      rotRef.current.targetLookY = 0;
      rotRef.current.targetLookZ = 0;
      setZoomLevel(1.0);
      emitCameraSync(false, {
        camPreset: 'cutaway',
        zoomLevel: 1.0,
        targetDistance: fitDist,
        targetLookX: 0,
        targetLookY: 0,
        targetLookZ: 0,
      });
    } else if (preset === 'top') {
      rotRef.current.targetYaw = 0.55;
      rotRef.current.targetPitch = 1.12;
      rotRef.current.targetDistance = fitDist;
      rotRef.current.targetLookX = 0;
      rotRef.current.targetLookY = 0;
      rotRef.current.targetLookZ = 0;
      setZoomLevel(1.0);
      emitCameraSync(false, {
        camPreset: 'top',
        zoomLevel: 1.0,
        targetDistance: fitDist,
        targetLookX: 0,
        targetLookY: 0,
        targetLookZ: 0,
      });
    } else if (preset === 'inside') {
      rotRef.current.targetYaw = 0.74;
      rotRef.current.targetPitch = 0.22;
      rotRef.current.targetDistance = INSIDE_CAM_DIST;
      rotRef.current.targetLookX = -0.14;
      rotRef.current.targetLookY = 0;
      rotRef.current.targetLookZ = 0.14;
      const insideZoom = INSIDE_ZOOM_LEVEL;
      setZoomLevel(insideZoom);
      if (simSpeedRef.current > 1.0) {
        applySimSpeed(0.5);
      }
      emitCameraSync(false, {
        camPreset: 'inside',
        zoomLevel: insideZoom,
        targetDistance: INSIDE_CAM_DIST,
        targetLookX: -0.14,
        targetLookY: 0,
        targetLookZ: 0.14,
      });
    }
  };

  const toggleTrackSingleNeutron = () => {
    const next = !visualOptsRef.current.trackSingleNeutron;
    if (next) {
      preSingleRef.current = {
        speed: simSpeedRef.current,
        preset: camStateRef.current.camPreset,
      };
      simSpeedRef.current = 0.5;
      setSimSpeed(0.5);
      simPausedRef.current = false;
      setSimPaused(false);
      const nextOpts = { ...visualOptsRef.current, trackSingleNeutron: true };
      visualOptsRef.current = nextOpts;
      setTrackSingleNeutron(true);
      // Entra automaticamente in vista Interno per seguire il singolo neutrone (l'utente può comunque passare a Esterno)
      rotRef.current.targetYaw = 0.74;
      rotRef.current.targetPitch = 0.22;
      rotRef.current.targetDistance = INSIDE_CAM_DIST;
      rotRef.current.targetLookX = -0.14;
      rotRef.current.targetLookY = 0;
      rotRef.current.targetLookZ = 0.14;
      const insideZoom = INSIDE_ZOOM_LEVEL;
      setCamPreset('inside');
      setZoomLevel(insideZoom);
      emitCameraSync(false, {
        camPreset: 'inside',
        zoomLevel: insideZoom,
        targetYaw: 0.74,
        targetPitch: 0.22,
        targetDistance: INSIDE_CAM_DIST,
        targetLookX: -0.14,
        targetLookY: 0,
        targetLookZ: 0.14,
      });
      emitSettingsSync({
        simSpeed: 0.5,
        simPaused: false,
        heroScenario: heroScenarioRef.current,
        ...nextOpts,
      });
    } else {
      const prev = preSingleRef.current ?? { speed: 1.0, preset: 'cutaway' as CameraPreset };
      preSingleRef.current = null;
      simSpeedRef.current = prev.speed;
      setSimSpeed(prev.speed);
      const nextOpts = { ...visualOptsRef.current, trackSingleNeutron: false };
      visualOptsRef.current = nextOpts;
      setTrackSingleNeutron(false);
      heroScenarioRef.current = 'auto';
      setHeroScenario('auto');
      emitSettingsSync({
        simSpeed: prev.speed,
        simPaused: simPausedRef.current,
        heroScenario: 'auto',
        ...nextOpts,
      });
      applyPreset(prev.preset);
    }
  };

  const applyParticleScale = (nextScale: number, closeUpHint = false) => {
    updateVisualOpts({ particleScale: nextScale });
    if (closeUpHint && nextScale > 1 && rotRef.current.targetDistance > 1.38) {
      setZoomDistance(1.28);
    }
  };

  const applyParticleDensity = (nextDensity: ParticleDensityPreset) => {
    updateVisualOpts({ particleDensity: nextDensity });
  };

  const cycleParticleScale = (closeUpHint = false) => {
    const idx = PARTICLE_SCALE_STEPS.findIndex((s) => Math.abs(s - visualOptsRef.current.particleScale) < 0.05);
    const next = PARTICLE_SCALE_STEPS[(idx + 1) % PARTICLE_SCALE_STEPS.length];
    applyParticleScale(next, closeUpHint);
  };

  const selectHeroScenario = (next: HeroScenario) => {
    heroScenarioRef.current = next;
    setHeroScenario(next);
    heroScenarioResetNonceRef.current += 1;
    if (simPausedRef.current) {
      simPausedRef.current = false;
      setSimPaused(false);
    }
    emitSettingsSync({
      simSpeed: simSpeedRef.current,
      simPaused: false,
      heroScenario: next,
      ...visualOptsRef.current,
    });
  };

  useEffect(() => {
    if (!trackSingleNeutron && heroScenario !== 'auto') {
      setHeroScenario('auto');
    } else if (heroScenario === 'boron' && boronFraction <= 0.015) {
      setHeroScenario('auto');
      heroScenarioResetNonceRef.current += 1;
    }
  }, [trackSingleNeutron, heroScenario, boronFraction]);

  const resetView = () => {
    const fitDist = Math.max(DEFAULT_CAM_DIST * 0.92, baseFitDistRef.current);
    preSingleRef.current = null;
    setCamPreset('cutaway');
    setSpinning(false);
    rotRef.current.autoSpin = false;
    rotRef.current.targetYaw = 0.72;
    rotRef.current.targetPitch = 0.30;
    rotRef.current.yaw = 0.72;
    rotRef.current.pitch = 0.30;
    rotRef.current.distance = fitDist;
    rotRef.current.targetDistance = fitDist;
    rotRef.current.lookX = 0;
    rotRef.current.lookY = 0;
    rotRef.current.lookZ = 0;
    rotRef.current.targetLookX = 0;
    rotRef.current.targetLookY = 0;
    rotRef.current.targetLookZ = 0;
    setZoomLevel(1.0);
    simSpeedRef.current = 1.0;
    setSimSpeed(1.0);
    simPausedRef.current = false;
    setSimPaused(false);
    const defaultVisual = {
      showTrails: true,
      showBoron: true,
      showFissions: true,
      showProfiles: defaultShowProfiles,
      coreOpacityOverride: null as number | null,
      trackSingleNeutron: false,
      particleScale: 1,
      particleDensity: 'normal' as ParticleDensityPreset,
    };
    visualOptsRef.current = defaultVisual;
    setShowTrails(true);
    setShowBoron(true);
    setShowFissions(true);
    setShowProfiles(defaultShowProfiles);
    setCoreOpacityOverride(null);
    setTrackSingleNeutron(false);
    setParticleScale(1);
    setParticleDensity('normal');
    heroScenarioRef.current = 'auto';
    setHeroScenario('auto');
    heroScenarioResetNonceRef.current += 1;
    emitCameraSync(true, { camPreset: 'cutaway', zoomLevel: 1.0, autoSpin: false });
    emitSettingsSync({
      simSpeed: 1.0,
      simPaused: false,
      heroScenario: 'auto',
      ...defaultVisual,
    });
  };

  if (controlRef) {
    controlRef.current = {
      applyPreset,
      toggleSpin,
      zoomIn,
      zoomOut,
      resetZoom: () => setZoomDistance(Math.max(DEFAULT_CAM_DIST * 0.92, baseFitDistRef.current)),
      toggleSimPaused,
      applySimSpeed,
      cycleSimSpeed,
      toggleTrackSingleNeutron,
      updateVisualOpts,
      applyParticleScale,
      applyParticleDensity,
      selectHeroScenario,
      resetView,
      toggleFullscreen: () => setIsFullscreen((v) => !v),
    };
  }

  useEffect(() => {
    onControlStateChange?.({
      camPreset,
      spinning,
      zoomLevel,
      simSpeed,
      simPaused,
      showTrails,
      showBoron,
      showFissions,
      showProfiles,
      coreOpacityOverride,
      trackSingleNeutron,
      particleScale,
      particleDensity,
      heroScenario,
      isFullscreen,
    });
  }, [
    onControlStateChange,
    camPreset,
    spinning,
    zoomLevel,
    simSpeed,
    simPaused,
    showTrails,
    showBoron,
    showFissions,
    showProfiles,
    coreOpacityOverride,
    trackSingleNeutron,
    particleScale,
    particleDensity,
    heroScenario,
    isFullscreen,
  ]);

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
    let snapTimer2 = 0;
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
      snapTimer2 = window.setTimeout(() => {
        window.requestAnimationFrame(captureNow);
      }, 360);
    };
    const onCleanupPrint = () => {
      window.clearTimeout(snapTimer);
      window.clearTimeout(snapTimer2);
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
      window.clearTimeout(snapTimer2);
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
    const initAspect = initW / initH;
    const initCyl = computeCylinderScale(paramsRef.current.hOverD, paramsRef.current.volumeRatio);
    const initFitDist = computeBaseFitDist(initCyl.scaleR, initCyl.scaleH, 38, initAspect);
    baseFitDistRef.current = initFitDist;
    if (camStateRef.current.camPreset !== 'inside') {
      const startDist = initFitDist / Math.max(MIN_ZOOM_LEVEL, camStateRef.current.zoomLevel);
      rotRef.current.distance = startDist;
      rotRef.current.targetDistance = startDist;
    }
    const camera = new THREE.PerspectiveCamera(38, initAspect, 0.06, 65);
    camera.position.set(0, 0.42, rotRef.current.distance);
    camera.lookAt(0, 0, 0);

    const ambient = new THREE.AmbientLight(0xdbeafe, 0.72);
    scene.add(ambient);
    const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.55);
    scene.add(hemiLight);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
    keyLight.position.set(4, 6, 5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x22d3ee, 0.82);
    rimLight.position.set(-5, -2, -4);
    scene.add(rimLight);

    const reactorGroup = new THREE.Group();
    scene.add(reactorGroup);

    // 1. Shader principale del nocciolo cutaway
    const uniforms = {
      uRadius: { value: 1.0 },
      uHeight: { value: 2.0 },
      uFluxIntensity: { value: 1.0 },
      uTime: { value: 0.0 },
      uThermalShift: { value: 0.0 },
      uBurnup: { value: 0.0 },
      uFissileRemaining: { value: 1.0 },
      uBoron: { value: 0.5 },
      uCoreOpacity: { value: 0.92 },
      uBaseColor: { value: new THREE.Color('#22D3EE') },
      uHotColor: { value: new THREE.Color('#E0F2FE') },
      uEdgeColor: { value: new THREE.Color('#0B172A') },
    };

    const fluxMat = new THREE.ShaderMaterial({
      vertexShader: FLUX_VERTEX_SHADER,
      fragmentShader: FLUX_FRAGMENT_SHADER,
      uniforms,
      side: THREE.DoubleSide,
      transparent: true,
    });

    const coreCylGeo = new THREE.CylinderGeometry(1.0, 1.0, 2.0, 48, 24, false, 0.0, Math.PI * 1.5);
    const coreMesh = new THREE.Mesh(coreCylGeo, fluxMat);
    coreMesh.renderOrder = 1;
    reactorGroup.add(coreMesh);

    const cutPlaneGeo1 = new THREE.PlaneGeometry(1.0, 2.0, 20, 24);
    cutPlaneGeo1.translate(0.5, 0, 0);
    const cutPlane1 = new THREE.Mesh(cutPlaneGeo1, fluxMat);
    cutPlane1.rotation.y = -Math.PI / 2;
    cutPlane1.renderOrder = 1;
    reactorGroup.add(cutPlane1);

    const cutPlaneGeo2 = new THREE.PlaneGeometry(1.0, 2.0, 20, 24);
    cutPlaneGeo2.translate(0.5, 0, 0);
    const cutPlane2 = new THREE.Mesh(cutPlaneGeo2, fluxMat);
    cutPlane2.rotation.y = Math.PI;
    cutPlane2.renderOrder = 1;
    reactorGroup.add(cutPlane2);

    // 1b. Profili analitici 3D J0(r) e cos(z) sulle superfici cutaway
    const radialCurvePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const rn = i / 40;
      const val = Math.max(0, besselJ0(J0_1 * rn));
      radialCurvePts.push(new THREE.Vector3(-0.02, -0.96 + val * 0.92, rn * 0.98));
    }
    const radialLineGeo = new THREE.BufferGeometry().setFromPoints(radialCurvePts);
    const profileLineMat = new THREE.LineDashedMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.9,
      dashSize: 0.08,
      gapSize: 0.045,
    });
    const radialProfileLine = new THREE.Line(radialLineGeo, profileLineMat);
    radialProfileLine.computeLineDistances();
    radialProfileLine.renderOrder = 2;
    reactorGroup.add(radialProfileLine);

    const axialCurvePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const zn = (i / 40) * 2 - 1;
      const val = Math.cos((Math.PI / 2) * zn);
      axialCurvePts.push(new THREE.Vector3(-val * 0.55, zn * 0.98, 0.02));
    }
    const axialLineGeo = new THREE.BufferGeometry().setFromPoints(axialCurvePts);
    const axialProfileLine = new THREE.Line(axialLineGeo, profileLineMat);
    axialProfileLine.computeLineDistances();
    axialProfileLine.renderOrder = 2;
    reactorGroup.add(axialProfileLine);

    // 2. Contenimento Cherenkov leggero sul mantello cilindrico
    const glowUniforms = {
      uGlowColor: { value: new THREE.Color('#22D3EE') },
      uIntensity: { value: 1.0 },
      uTime: { value: 0.0 },
    };
    const cherenkovGlowMat = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERTEX_SHADER,
      fragmentShader: GLOW_FRAGMENT_SHADER,
      uniforms: glowUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const glowCylGeo = new THREE.CylinderGeometry(1.18, 1.18, 2.22, 40, 1, true);
    const glowMesh = new THREE.Mesh(glowCylGeo, cherenkovGlowMat);
    glowMesh.renderOrder = 1;
    reactorGroup.add(glowMesh);

    // 3. Cilindro nudo + anelli + 3 ugelli superiori CVCS per soluzione borata omogenea
    const vesselMat = new THREE.MeshPhysicalMaterial({
      color: 0x94a3b8,
      metalness: 0.35,
      roughness: 0.18,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const vesselGeo = new THREE.CylinderGeometry(1.13, 1.13, 2.2, 48, 1, true);
    const vesselMesh = new THREE.Mesh(vesselGeo, vesselMat);
    vesselMesh.renderOrder = 1;
    reactorGroup.add(vesselMesh);

    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.42,
      roughness: 0.35,
    });
    const ringGeo = new THREE.TorusGeometry(1.13, 0.044, 14, 48);
    const topRing = new THREE.Mesh(ringGeo, ringMat);
    topRing.rotation.x = Math.PI / 2;
    topRing.position.y = 1.1;
    reactorGroup.add(topRing);

    const botRing = new THREE.Mesh(ringGeo, ringMat);
    botRing.rotation.x = Math.PI / 2;
    botRing.position.y = -1.1;
    reactorGroup.add(botRing);

    // 3 ugelli superiori CVCS + scie fluide di diluizione chimica
    const nozzleGeo = new THREE.CylinderGeometry(0.06, 0.072, 0.3, 14);
    const cvcsPlumeGeo = new THREE.CylinderGeometry(0.025, 0.095, 1.25, 14, 1, true);
    const cvcsPlumeMat = new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const nozzles: THREE.Mesh[] = [];
    const cvcsPlumes: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const ang = (i * Math.PI * 2) / 3 + 0.4;
      const m = new THREE.Mesh(nozzleGeo, ringMat);
      m.position.set(Math.cos(ang) * 0.56, 1.22, Math.sin(ang) * 0.56);
      reactorGroup.add(m);
      nozzles.push(m);

      const plume = new THREE.Mesh(cvcsPlumeGeo, cvcsPlumeMat);
      plume.position.set(Math.cos(ang) * 0.56, 0.52, Math.sin(ang) * 0.56);
      plume.renderOrder = 2;
      reactorGroup.add(plume);
      cvcsPlumes.push(plume);
    }

    const gridHelper = new THREE.PolarGridHelper(1.42, 8, 3, 48, 0x334155, 0x1e293b);
    gridHelper.position.y = -1.16;
    reactorGroup.add(gridHelper);

    // 4. Sciame Neutronico 3D con SCIE MULTI-URTO (4 segmenti 3D) + SCINTILLE + FUGHE AL BORDO
    // Geometria unitaria: raggio reale in scena scalato da xsRadii.rNeutron (area geometrica fisica pi*(0.841 fm)^2)
    const NEUTRON_BUF_MAX = 820;
    const BORON_BUF_MAX = 300;
    const BREED_BUF_MAX = 320;
    const FISSILE_BUF_MAX = 360;
    const H2O_BUF_MAX = 360;
    const WASTE_BUF_MAX = 96;

    const neutronGeo = new THREE.SphereGeometry(1.0, 12, 12);
    const neutronMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const neutronInst = new THREE.InstancedMesh(neutronGeo, neutronMat, NEUTRON_BUF_MAX);
    neutronInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    neutronInst.frustumCulled = false;
    neutronInst.renderOrder = 4;
    reactorGroup.add(neutronInst);

    // Scintille visibili agli urti elastici su H2O, catture su 10B e nascite da fissione
    const MAX_SPARKS = 64;
    const sparkGeo = new THREE.SphereGeometry(0.040, 10, 10);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    sparkInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sparkInst.frustumCulled = false;
    sparkInst.renderOrder = 4;
    reactorGroup.add(sparkInst);
    interface CollisionSpark {
      pos: THREE.Vector3;
      age: number;
      maxAge: number;
      color: THREE.Color;
    }
    const sparks: CollisionSpark[] = [];
    const pushSpark = (p: THREE.Vector3, hex: string, maxAge = 0.28) => {
      sparks.push({ pos: p.clone(), age: 0, maxAge, color: new THREE.Color(hex) });
      if (sparks.length > MAX_SPARKS) sparks.shift();
    };

    // Ogni neutrone traccia fino a 4 segmenti 3D collegati (il neutrone 0 tracciato in 1n arriva fino a 12 segmenti)
    const TRAIL_SEGS = 4;
    const HERO_TRAIL_SEGS = 12;
    const MAX_TRAIL_INSTANCES = NEUTRON_BUF_MAX * TRAIL_SEGS + HERO_TRAIL_SEGS;
    const trailGeo = new THREE.CylinderGeometry(0.0042, 0.0028, 1.0, 5, 1, true);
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
    reactorGroup.add(trailInst);

    // Marcatori ai vertici d'urto del singolo neutrone tracciato (modalita' 1n)
    const heroVertexGeo = new THREE.SphereGeometry(0.015, 10, 10);
    const heroVertexMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const heroVertexInst = new THREE.InstancedMesh(heroVertexGeo, heroVertexMat, HERO_TRAIL_SEGS);
    heroVertexInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heroVertexInst.frustumCulled = false;
    heroVertexInst.renderOrder = 4;
    heroVertexInst.visible = false;
    reactorGroup.add(heroVertexInst);

    // Sottile anello/alone di evidenziazione attorno alla testa di neutrons[0] in modalita' 1n
    const heroHaloGeo = new THREE.RingGeometry(0.036, 0.052, 24);
    const heroHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const heroHaloMesh = new THREE.Mesh(heroHaloGeo, heroHaloMat);
    heroHaloMesh.frustumCulled = false;
    heroHaloMesh.renderOrder = 5;
    heroHaloMesh.visible = false;
    reactorGroup.add(heroHaloMesh);

    // Anello espansivo visibile alla fine vita fisica (cattura 10B, fissione, cattura radiativa o fuga)
    const heroFateRingGeo = new THREE.RingGeometry(0.044, 0.068, 28);
    const heroFateRingMat = new THREE.MeshBasicMaterial({
      color: 0xa78bfa,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const heroFateRingMesh = new THREE.Mesh(heroFateRingGeo, heroFateRingMat);
    heroFateRingMesh.frustumCulled = false;
    heroFateRingMesh.renderOrder = 5;
    heroFateRingMesh.visible = false;
    reactorGroup.add(heroFateRingMesh);

    // Bagliore radiale morbido dedicato a cattura (viola/argento) e lampo di scissione (ciano/ambra)
    const heroGlowOrbGeo = new THREE.SphereGeometry(1.0, 16, 16);
    const heroGlowOrbMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color('#A78BFA') },
        uOpacity: { value: 0.0 },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewPos;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        void main() {
          float ndv = abs(dot(normalize(vNormal), normalize(vViewPos)));
          float falloff = pow(clamp(ndv, 0.0, 1.0), 1.85);
          gl_FragColor = vec4(uColor, uOpacity * falloff);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const heroGlowOrbMesh = new THREE.Mesh(heroGlowOrbGeo, heroGlowOrbMat);
    heroGlowOrbMesh.frustumCulled = false;
    heroGlowOrbMesh.renderOrder = 5;
    heroGlowOrbMesh.visible = false;
    reactorGroup.add(heroGlowOrbMesh);

    // Popolazioni persistenti di fondo nel nocciolo: molecole H2O (1H + 16O) e nuclei fissili (235U / 233U),
    // dimensionati monotonicamente dalle sezioni d'urto totali JANIS (sigma_a + sigma_s) rispetto a 10B.
    // Materiali opachi con depthWrite: true per Z-buffering esatto per-pixel tra tutte le istanze (nessuna inversione O/H o fronte/retro).
    const ambientOxyGeo = new THREE.SphereGeometry(1.0, 10, 10);
    const ambientOxyMat = new THREE.MeshStandardMaterial({
      color: SPECIES_COLORS_3D.oxygen,
      emissive: SPECIES_COLORS_3D.oxygenEmissive,
      emissiveIntensity: 0.45,
      roughness: 0.28,
      transparent: false,
      depthWrite: true,
    });
    const ambientOxyInst = new THREE.InstancedMesh(ambientOxyGeo, ambientOxyMat, H2O_BUF_MAX);
    ambientOxyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ambientOxyInst.frustumCulled = false;
    ambientOxyInst.visible = false;
    reactorGroup.add(ambientOxyInst);

    const ambientHydGeo = new THREE.SphereGeometry(1.0, 10, 10);
    const ambientHydMat = new THREE.MeshStandardMaterial({
      color: SPECIES_COLORS_3D.hydrogen,
      emissive: SPECIES_COLORS_3D.hydrogenEmissive,
      emissiveIntensity: 0.42,
      roughness: 0.22,
      transparent: false,
      depthWrite: true,
    });
    const ambientHydInst = new THREE.InstancedMesh(ambientHydGeo, ambientHydMat, H2O_BUF_MAX * 2);
    ambientHydInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ambientHydInst.frustumCulled = false;
    ambientHydInst.visible = false;
    reactorGroup.add(ambientHydInst);

    const ambientH2oSeeds: Array<{ r: number; ang: number; y: number; phase: number; molAng: number }> = [];
    const h2oLivePos: THREE.Vector3[] = [];
    const h2oRecoilOffset: THREE.Vector3[] = [];
    const h2oRecoilVel: THREE.Vector3[] = [];
    for (let i = 0; i < H2O_BUF_MAX; i++) {
      const u1 = halton(i + 7, 2);
      const u2 = halton(i + 7, 3);
      const u3 = halton(i + 7, 5);
      ambientH2oSeeds.push({
        r: Math.sqrt(u1) * 0.90,
        ang: u2 * Math.PI * 2,
        y: (u3 * 2 - 1) * 0.88,
        phase: i * 0.43,
        molAng: i * 1.37,
      });
      h2oLivePos.push(new THREE.Vector3());
      h2oRecoilOffset.push(new THREE.Vector3());
      h2oRecoilVel.push(new THREE.Vector3());
    }

    const fissileGeo = new THREE.SphereGeometry(1.0, 14, 12);
    const fissileMat = new THREE.MeshStandardMaterial({
      color: SPECIES_COLORS_3D.uranium235,
      emissive: SPECIES_COLORS_3D.uranium235Emissive,
      emissiveIntensity: 0.58,
      roughness: 0.24,
      transparent: false,
      depthWrite: true,
    });
    const fissileInst = new THREE.InstancedMesh(fissileGeo, fissileMat, FISSILE_BUF_MAX);
    fissileInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    fissileInst.frustumCulled = false;
    fissileInst.visible = false;
    reactorGroup.add(fissileInst);

    const fissileSeeds: Array<{ r: number; ang: number; y: number; phase: number }> = [];
    const fissileLivePos: THREE.Vector3[] = [];
    for (let i = 0; i < FISSILE_BUF_MAX; i++) {
      const u1 = halton(i + 31, 7);
      const u2 = halton(i + 31, 11);
      const u3 = halton(i + 31, 13);
      fissileSeeds.push({
        r: Math.sqrt(u1) * 0.88,
        ang: u2 * Math.PI * 2,
        y: (u3 * 2 - 1) * 0.86,
        phase: i * 0.61,
      });
      fissileLivePos.push(new THREE.Vector3());
    }
    const boronLivePos: THREE.Vector3[] = Array.from({ length: BORON_BUF_MAX }, () => new THREE.Vector3());

    // Prodotti di fissione persistenti ("atomi di scarto"): distribuiti secondo J0*cos con colori distinti
    const wasteProdGeo = new THREE.SphereGeometry(1.0, 12, 10);
    const wasteProdMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x0f172a,
      emissiveIntensity: 0.35,
      roughness: 0.24,
      transparent: false,
      depthWrite: true,
    });
    const wasteProdInst = new THREE.InstancedMesh(wasteProdGeo, wasteProdMat, WASTE_BUF_MAX);
    wasteProdInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    wasteProdInst.frustumCulled = false;
    wasteProdInst.visible = false;
    wasteProdInst.setColorAt(0, new THREE.Color(SPECIES_COLORS_3D.fissionHeavy));
    reactorGroup.add(wasteProdInst);

    interface WasteSeed {
      r: number;
      ang: number;
      y: number;
      phase: number;
      isHeavy: boolean;
      isPoison: boolean;
      radiusScene: number;
      colorHex: string;
    }
    const stableWasteBgSeeds: WasteSeed[] = [];
    const xeWasteBgSeeds: WasteSeed[] = [];
    const wasteBgRng = createDeterministicRng(20261221);
    for (let i = 0; i < WASTE_BUF_MAX; i++) {
      const s = sampleHelmholtzPoint(wasteBgRng);
      const isHeavy = i % 2 === 0;
      const sigmaB = isHeavy ? 6.8 : 6.1;
      stableWasteBgSeeds.push({
        r: s.r * 0.92,
        ang: s.ang,
        y: s.y * 0.90,
        phase: i * 0.71,
        isHeavy,
        isPoison: false,
        radiusScene: mapSigmaTotToSceneRadius(sigmaB),
        colorHex: isHeavy ? SPECIES_COLORS_3D.fissionHeavy : SPECIES_COLORS_3D.fissionLight,
      });
    }
    for (let i = 0; i < 12; i++) {
      const s = sampleHelmholtzPoint(wasteBgRng);
      xeWasteBgSeeds.push({
        r: s.r * 0.88,
        ang: s.ang,
        y: s.y * 0.88,
        phase: (i + 3) * 0.93,
        isHeavy: true,
        isPoison: true,
        radiusScene: mapSigmaTotToSceneRadius(2.65e6),
        colorHex: SPECIES_COLORS_3D.poisonXe135,
      });
    }
    const liveWasteProducts: Array<{
      nx: number;
      ny: number;
      nz: number;
      phase: number;
      radiusScene: number;
      color: THREE.Color;
    }> = [];

    const heroTargetGeo = new THREE.SphereGeometry(1.0, 16, 16);
    const heroTargetMat = new THREE.MeshStandardMaterial({
      color: 0xa78bfa,
      emissive: 0x7c3aed,
      emissiveIntensity: 0.9,
      roughness: 0.2,
      transparent: true,
      opacity: 0.95,
    });
    const heroTargetMesh = new THREE.Mesh(heroTargetGeo, heroTargetMat);
    heroTargetMesh.frustumCulled = false;
    heroTargetMesh.renderOrder = 5;
    heroTargetMesh.visible = false;
    reactorGroup.add(heroTargetMesh);

    const heroFragGeo = new THREE.SphereGeometry(1.0, 12, 12);
    const heroFrag1Mat = new THREE.MeshBasicMaterial({
      color: 0xfb7185,
      transparent: true,
      opacity: 0.96,
      depthWrite: true,
    });
    const heroFrag2Mat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.96,
      depthWrite: true,
    });
    const heroFrag1Mesh = new THREE.Mesh(heroFragGeo, heroFrag1Mat);
    heroFrag1Mesh.frustumCulled = false;
    heroFrag1Mesh.renderOrder = 5;
    heroFrag1Mesh.visible = false;
    reactorGroup.add(heroFrag1Mesh);

    const heroFrag2Mesh = new THREE.Mesh(heroFragGeo, heroFrag2Mat);
    heroFrag2Mesh.frustumCulled = false;
    heroFrag2Mesh.renderOrder = 5;
    heroFrag2Mesh.visible = false;
    reactorGroup.add(heroFrag2Mesh);

    const MAX_DAUGHTER_NEUTRONS = 3;
    const heroDaughterInst = new THREE.InstancedMesh(neutronGeo, neutronMat, MAX_DAUGHTER_NEUTRONS);
    heroDaughterInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heroDaughterInst.frustumCulled = false;
    heroDaughterInst.renderOrder = 5;
    heroDaughterInst.visible = false;
    reactorGroup.add(heroDaughterInst);

    const MAX_LIVE_SIBLINGS = 6;
    const siblingInst = new THREE.InstancedMesh(neutronGeo, neutronMat, MAX_LIVE_SIBLINGS);
    siblingInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    siblingInst.frustumCulled = false;
    siblingInst.renderOrder = 5;
    siblingInst.visible = false;
    reactorGroup.add(siblingInst);

    const heroFragTrailInst = new THREE.InstancedMesh(trailGeo, trailMat, 2);
    heroFragTrailInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heroFragTrailInst.frustumCulled = false;
    heroFragTrailInst.renderOrder = 4;
    heroFragTrailInst.visible = false;
    reactorGroup.add(heroFragTrailInst);

    const heroDaughterTrailInst = new THREE.InstancedMesh(trailGeo, trailMat, MAX_DAUGHTER_NEUTRONS);
    heroDaughterTrailInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    heroDaughterTrailInst.frustumCulled = false;
    heroDaughterTrailInst.renderOrder = 4;
    heroDaughterTrailInst.visible = false;
    reactorGroup.add(heroDaughterTrailInst);

    const heroExitRingGeo = new THREE.RingGeometry(0.044, 0.068, 24);
    const heroExitRingMat = new THREE.MeshBasicMaterial({
      color: 0xfb7185,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const heroExitRingMesh = new THREE.Mesh(heroExitRingGeo, heroExitRingMat);
    heroExitRingMesh.frustumCulled = false;
    heroExitRingMesh.renderOrder = 5;
    heroExitRingMesh.visible = false;
    reactorGroup.add(heroExitRingMesh);

    const heroFragDir = new THREE.Vector3(1, 0, 0);
    const heroDaughterDirs = Array.from({ length: MAX_DAUGHTER_NEUTRONS }, () => new THREE.Vector3(1, 0, 0));
    let heroFissionNu = 2;
    let heroFissionSplit = computeAsymmetricFissionSplit(paramsRef.current.cycle, 2);
    const heroExitPoint = new THREE.Vector3();
    const heroExitNormal = new THREE.Vector3(1, 0, 0);
    const heroExitLookAt = new THREE.Vector3();
    let hasHeroExitPoint = false;

    const initP = paramsRef.current;
    let currentTransport: MacroTransportParams = computeMacroTransportParams({
      cycle: initP.cycle,
      theta: initP.telemetryTheta,
      enrichment: initP.telemetryEnrichmentPct !== undefined ? initP.telemetryEnrichmentPct / 100 : undefined,
      boronPpm: initP.telemetryBoronPpm,
      boronFraction: initP.boronFraction,
      fissileRemaining: initP.fissileRemaining,
      waterDensityRatio: initP.waterDensityRatio,
    });
    let currentTerminalWeights: VisualTerminalEventWeights = computeVisualTerminalEventWeights({
      cycle: initP.cycle,
      transport: currentTransport,
      leakageDisplayProb: 0.025,
      canBoron: initP.boronFraction > 0.015,
      canFission: true,
      isSubcritical: initP.isSubcritical,
    });
    let currentMfpFast = currentTransport.mfpFast;
    let currentMfpThermal = currentTransport.mfpThermal;
    const FAST_SPEED = MACRO_FAST_SPEED_3D;
    let currentThermalSpeed = MACRO_THERMAL_SPEED_3D * currentTransport.thermalSpeedFactor;

    const UP_AXIS = new THREE.Vector3(0, 1, 0);
    const X_AXIS = new THREE.Vector3(1, 0, 0);
    const tmpDir = new THREE.Vector3();
    const tmpSegDelta = new THREE.Vector3();
    const tmpSegMid = new THREE.Vector3();
    const tmpSegDir = new THREE.Vector3();
    const tmpSegQuat = new THREE.Quaternion();
    const tmpSegScale = new THREE.Vector3();
    const tmpSegMatrix = new THREE.Matrix4();
    const tmpCamLocal = new THREE.Vector3();
    const tmpHeroWorld = new THREE.Vector3();
    const tmpBirthPos = new THREE.Vector3();
    const tmpDaughterPos = new THREE.Vector3();
    const tmpCandDelta = new THREE.Vector3();
    const tmpPreVel = new THREE.Vector3();
    const tmpRecoil = new THREE.Vector3();
    const ZERO_VEC = new THREE.Vector3(0, 0, 0);
    const applyH2oMomentumRecoil = (idx: number, preVel: THREE.Vector3, postVel: THREE.Vector3) => {
      if (idx < 0 || idx >= H2O_BUF_MAX) return;
      tmpRecoil.copy(preVel).sub(postVel);
      h2oRecoilVel[idx].addScaledVector(tmpRecoil, 0.34);
      if (h2oRecoilVel[idx].lengthSq() > 0.42 * 0.42) {
        h2oRecoilVel[idx].setLength(0.42);
      }
    };
    const tmpSegColor = new THREE.Color();
    const tmpInitColor = new THREE.Color(0xffffff);
    const tmpWhiteColor = new THREE.Color(1, 1, 1);
    const fissileFlash = new Float32Array(FISSILE_BUF_MAX);
    const boronFlash = new Float32Array(BORON_BUF_MAX);
    for (let i = 0; i < FISSILE_BUF_MAX; i++) {
      fissileInst.setColorAt(i, tmpWhiteColor);
    }
    heroDaughterInst.setColorAt(0, tmpInitColor);
    siblingInst.setColorAt(0, tmpInitColor);
    heroFragTrailInst.setColorAt(0, tmpInitColor);
    heroDaughterTrailInst.setColorAt(0, tmpInitColor);
    neutronInst.setColorAt(0, tmpInitColor);
    sparkInst.setColorAt(0, tmpInitColor);
    trailInst.setColorAt(0, tmpInitColor);
    heroVertexInst.setColorAt(0, tmpInitColor);

    type HeroEventType =
      | 'birth'
      | 'fast_h'
      | 'thermal_scatter'
      | 'boron_capture'
      | 'parasitic_capture'
      | 'fission'
      | 'leakage';

    type PlannedChannel = 'fast_h' | 'thermal_scatter' | 'fission' | 'boron_capture' | 'parasitic_capture';
    type TargetSpeciesKind = 'none' | 'h2o' | 'fissile' | 'boron';

    interface NeutronParticle {
      pos: THREE.Vector3;
      prevScatterPos: THREE.Vector3;
      prevDir: THREE.Vector3;
      vel: THREE.Vector3;
      speed: number;
      energyEv: number;
      speedKmS: number;
      distToScatter: number;
      fastCollisionsLeft: number;
      age: number;
      life: number;
      hasScattered: boolean;
      isFast: boolean;
      isLeaking: boolean;
      collisions: number;
      lastEventType: HeroEventType;
      lastMuLab: number;
      plannedChannel: PlannedChannel;
      targetKind: TargetSpeciesKind;
      targetIdx: number;
      lastHitH2oIdx: number;
      historyPos: THREE.Vector3[];
      historyFast: number[];
      historyIsScatter: number[];
      historyCount: number;
    }
    const createNeutronParticle = (isHero = false): NeutronParticle => {
      const histCap = isHero ? HERO_TRAIL_SEGS : TRAIL_SEGS;
      const historyPos = Array.from({ length: histCap }, () => new THREE.Vector3());
      const historyFast = Array.from({ length: histCap }, () => 1.0);
      const historyIsScatter = Array.from({ length: histCap }, () => 0);
      return {
        pos: new THREE.Vector3(),
        prevScatterPos: historyPos[0],
        prevDir: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        speed: FAST_SPEED,
        energyEv: NEUTRON_FAST_ENERGY_EV,
        speedKmS: neutronSpeedKmSFromEnergyEv(NEUTRON_FAST_ENERGY_EV),
        distToScatter: currentMfpFast,
        fastCollisionsLeft: 3,
        age: 0,
        life: 1.5,
        hasScattered: false,
        isFast: true,
        isLeaking: false,
        collisions: 0,
        lastEventType: 'birth',
        lastMuLab: 0,
        plannedChannel: 'fast_h',
        targetKind: 'none',
        targetIdx: -1,
        lastHitH2oIdx: -1,
        historyPos,
        historyFast,
        historyIsScatter,
        historyCount: 1,
      };
    };
    const resetNeutron = (
      target: NeutronParticle,
      scaleR: number,
      scaleH: number,
      originWorld?: THREE.Vector3,
      isHero = false,
      scenarioHint?: HeroScenario,
      leakSpawnProb = 0,
      radialLeakShare = 0.67,
    ): void => {
      let spawnAng = 0;
      let spawnedLeak = false;
      if (originWorld) {
        target.pos.copy(originWorld);
      } else if (isHero && scenarioHint === 'leakage') {
        const r = 0.54 + Math.random() * 0.18;
        spawnAng = (0.60 + Math.random() * 0.30) * Math.PI;
        const y = (Math.random() * 2 - 1) * 0.28;
        target.pos.set(r * Math.cos(spawnAng) * scaleR, y * scaleH, r * Math.sin(spawnAng) * scaleR);
      } else if (isHero) {
        const r = 0.15 + Math.random() * 0.30;
        spawnAng = (0.58 + Math.random() * 0.34) * Math.PI;
        const y = (Math.random() * 2 - 1) * 0.35;
        target.pos.set(r * Math.cos(spawnAng) * scaleR, y * scaleH, r * Math.sin(spawnAng) * scaleR);
      } else if (leakSpawnProb > 0 && Math.random() < leakSpawnProb) {
        spawnedLeak = true;
        const s = sampleHelmholtzPoint();
        spawnAng = s.ang;
        if (Math.random() < radialLeakShare) {
          const r = 0.80 + Math.random() * 0.16;
          target.pos.set(r * Math.cos(s.ang) * scaleR, s.y * 0.92 * scaleH, r * Math.sin(s.ang) * scaleR);
          target.prevDir.set(Math.cos(s.ang), (Math.random() - 0.5) * 0.35, Math.sin(s.ang)).normalize();
        } else {
          const signY = Math.random() < 0.5 ? 1 : -1;
          const y = signY * (0.80 + Math.random() * 0.16);
          target.pos.set(s.r * 0.92 * Math.cos(s.ang) * scaleR, y * scaleH, s.r * 0.92 * Math.sin(s.ang) * scaleR);
          target.prevDir.set((Math.random() - 0.5) * 0.35, signY, (Math.random() - 0.5) * 0.35).normalize();
        }
      } else {
        const s = sampleHelmholtzPoint();
        target.pos.set(s.r * Math.cos(s.ang) * scaleR, s.y * scaleH, s.r * Math.sin(s.ang) * scaleR);
      }
      if (!originWorld && isHero && scenarioHint === 'leakage') {
        target.prevDir.set(Math.cos(spawnAng), (Math.random() - 0.5) * 0.22, Math.sin(spawnAng)).normalize();
      } else if (!spawnedLeak) {
        sampleIsotropicDir(target.prevDir);
      }
      const swarmFastSpeed = FAST_SPEED;
      target.speed = swarmFastSpeed;
      target.energyEv = NEUTRON_FAST_ENERGY_EV;
      target.speedKmS = neutronSpeedKmSFromEnergyEv(NEUTRON_FAST_ENERGY_EV);
      target.vel.copy(target.prevDir).multiplyScalar(swarmFastSpeed);
      target.distToScatter = sampleExpFreeFlight(
        spawnedLeak
          ? currentMfpFast * 2.2
          : !originWorld && isHero && scenarioHint === 'leakage'
            ? currentMfpFast * 0.95
            : currentMfpFast,
      );
      target.fastCollisionsLeft = isHero
        ? 3 + (Math.random() < 0.5 ? 1 : 0)
        : 1 + (Math.random() < 0.35 ? 1 : 0);
      target.age = isHero || originWorld ? 0 : Math.random() * 0.35;
      target.life = isHero ? 3.4 + Math.random() * 1.8 : 6.5 + Math.random() * 4.0;
      target.hasScattered = false;
      target.isFast = true;
      target.isLeaking = false;
      target.collisions = 0;
      target.lastEventType = 'birth';
      target.lastMuLab = 0;
      target.plannedChannel = 'fast_h';
      target.targetKind = 'none';
      target.targetIdx = -1;
      target.lastHitH2oIdx = -1;
      for (let h = 0; h < target.historyPos.length; h++) {
        target.historyPos[h].copy(target.pos);
        target.historyFast[h] = 1.0;
        target.historyIsScatter[h] = 0;
      }
      target.prevScatterPos = target.historyPos[0];
      target.historyCount = 1;
    };
    const neutrons: NeutronParticle[] = [];
    const initScale = computeCylinderScale(paramsRef.current.hOverD, paramsRef.current.volumeRatio);
    let prevScaleR = initScale.scaleR;
    let prevScaleH = initScale.scaleH;
    for (let i = 0; i < NEUTRON_BUF_MAX; i++) {
      const p = createNeutronParticle(i === 0);
      resetNeutron(p, initScale.scaleR, initScale.scaleH, undefined, i === 0);
      if (i > 0 && Math.random() < 0.78) {
        const thSpeed = currentThermalSpeed * 0.68;
        p.isFast = false;
        p.fastCollisionsLeft = 0;
        p.speed = thSpeed;
        p.energyEv = NEUTRON_THERMAL_ENERGY_EV * (currentTransport.tempK / 573.15);
        p.speedKmS = neutronSpeedKmSFromEnergyEv(p.energyEv);
        p.vel.copy(p.prevDir).multiplyScalar(thSpeed);
        p.distToScatter = sampleExpFreeFlight(currentMfpThermal);
        p.age = Math.random() * 2.5;
        p.historyFast.fill(0.0);
      }
      neutrons.push(p);
    }
    const liveSiblings: NeutronParticle[] = [];

    // 5. Eventi di Fissione campionati stocasticamente da J0*cos (rateo costante a P costante durante burnup!)
    const flashGeo = new THREE.SphereGeometry(0.014, 12, 12);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.84,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flashInst = new THREE.InstancedMesh(flashGeo, flashMat, MAX_FISSION_FLASHES_3D);
    flashInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    flashInst.frustumCulled = false;
    flashInst.renderOrder = 4;
    reactorGroup.add(flashInst);

    const ringWaveGeo = new THREE.TorusGeometry(0.052, 0.0045, 8, 28);
    const ringWaveMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringWaveInst = new THREE.InstancedMesh(ringWaveGeo, ringWaveMat, MAX_FISSION_FLASHES_3D);
    ringWaveInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    ringWaveInst.frustumCulled = false;
    ringWaveInst.renderOrder = 4;
    reactorGroup.add(ringWaveInst);

    interface FissionFlash {
      pos: THREE.Vector3;
      age: number;
      speed: number;
    }
    const flashes: FissionFlash[] = [];
    for (let i = 0; i < MAX_FISSION_FLASHES_3D; i++) {
      const s = sampleHelmholtzPoint();
      flashes.push({
        pos: new THREE.Vector3(s.r * Math.cos(s.ang), s.y, s.r * Math.sin(s.ang)),
        age: Math.random(),
        speed: 1.15 + Math.random() * 1.15,
      });
    }

    // 6. Boro disciolto omogeneo 10B (traccianti uniformi nel volume + flusso CVCS verso ugelli, raggio JANIS)
    const boronGeo = new THREE.SphereGeometry(1.0, 12, 12);
    const boronMat = new THREE.MeshStandardMaterial({
      color: SPECIES_COLORS_3D.boron10,
      emissive: SPECIES_COLORS_3D.boron10Emissive,
      emissiveIntensity: 0.78,
      roughness: 0.2,
      transparent: false,
      depthWrite: true,
    });
    const boronInst = new THREE.InstancedMesh(boronGeo, boronMat, BORON_BUF_MAX);
    boronInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    boronInst.frustumCulled = false;
    for (let i = 0; i < BORON_BUF_MAX; i++) {
      boronInst.setColorAt(i, tmpWhiteColor);
    }
    const boronSeeds: Array<{ r: number; ang: number; y: number; phase: number; nozzleIdx: number }> = [];
    const nozzleDirs = [0, 1, 2].map((k) => {
      const a = (k * Math.PI * 2) / 3 + 0.4;
      return { cx: Math.cos(a) * 0.56, cz: Math.sin(a) * 0.56 };
    });
    for (let i = 0; i < BORON_BUF_MAX; i++) {
      // Distribuzione spaziale uniforme nel cilindro tramite sequenza quasi-casuale di Halton (basi 2, 3, 5)
      const u1 = halton(i + 1, 2);
      const u2 = halton(i + 1, 3);
      const u3 = halton(i + 1, 5);
      const r = Math.sqrt(u1) * 0.94;
      const ang = u2 * Math.PI * 2;
      const ux = r * Math.cos(ang);
      const uz = r * Math.sin(ang);
      let bestNozzle = 0;
      let bestD2 = Infinity;
      for (let k = 0; k < 3; k++) {
        const dx = ux - nozzleDirs[k].cx;
        const dz = uz - nozzleDirs[k].cz;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestNozzle = k;
        }
      }
      boronSeeds.push({
        r,
        ang,
        y: (u3 * 2 - 1) * 0.92,
        phase: i * 0.37,
        nozzleIdx: bestNozzle,
      });
    }
    reactorGroup.add(boronInst);

    // 7. Nuclei di Breeding generati (Pu-239 / U-233) campionati secondo il flusso J0*cos, raggio JANIS
    const breedGeo = new THREE.OctahedronGeometry(1.0, 0);
    const breedMat = new THREE.MeshStandardMaterial({
      color: SPECIES_COLORS_3D.plutonium239,
      emissive: SPECIES_COLORS_3D.plutonium239Emissive,
      emissiveIntensity: 0.85,
      roughness: 0.22,
    });
    const breedInst = new THREE.InstancedMesh(breedGeo, breedMat, BREED_BUF_MAX);
    breedInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    breedInst.frustumCulled = false;
    breedInst.renderOrder = 2;
    const breedSeeds: Array<{ r: number; ang: number; y: number; phase: number }> = [];
    for (let i = 0; i < BREED_BUF_MAX; i++) {
      const s = sampleHelmholtzPoint();
      breedSeeds.push({ ...s, phase: i * 0.51 });
    }
    reactorGroup.add(breedInst);

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const tmpFastColor = new THREE.Color(SPECIES_COLORS_3D.neutronFast);
    const tmpThermalColor = new THREE.Color(SPECIES_COLORS_3D.neutronThermal);

    let isVisible = true;
    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    observer.observe(container);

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

    const onWheel = (e: WheelEvent) => {
      if (!isFullscreenRef.current && !e.ctrlKey && rotRef.current.targetDistance > 2.4) return;
      e.preventDefault();
      stepZoom(e.deltaY > 0 ? -0.25 : 0.25);
    };
    container.addEventListener('wheel', onWheel, { passive: false });

    let rafId = 0;
    const clock = new THREE.Clock();
    let simTime = 0;
    let bgOrbitalTime = 0;
    let prevSingleMode = visualOptsRef.current.trackSingleNeutron;
    let lastScenarioNonce = heroScenarioResetNonceRef.current;
    let heroSnapBoost = 0;
    type HeroFateType = 'boron_capture' | 'parasitic_capture' | 'fission' | 'leakage';
    type HeroPlannedChannel =
      | 'fast_h'
      | 'thermal_scatter'
      | 'fission'
      | 'boron_capture'
      | 'parasitic_capture'
      | 'leakage';
    type HeroTargetKind = 'h2o' | 'fissile' | 'boron' | 'none';
    let heroFate: HeroFateType | null = null;
    let heroFateTimer = 0;
    let heroFateDuration = 0.8;
    let heroNextOrigin: THREE.Vector3 | null = null;
    let heroNextChannel: HeroPlannedChannel = 'fast_h';
    let heroAutoTargetFate: HeroFateType = 'fission';
    let lastHeroAutoFate: HeroFateType | null = null;
    let heroAutoThermalScattersTarget = 2;
    let heroTargetKind: HeroTargetKind = 'none';
    let heroTargetIdx = -1;
    let lastHitH2oIdx = -1;
    let hiddenFissileIdx = -1;
    let hiddenBoronIdx = -1;
    let pendingPostFissionH2oIdx = -1;
    let heroDaughter0Travel = FAST_SPEED * 0.42;
    let heroPostFissionTotalDist = 0;
    let heroScissionTriggered = false;
    const pendingPostFissionSiblingH2o: number[] = [-1, -1, -1];
    const pendingPostFissionSiblingPos = Array.from({ length: 3 }, () => new THREE.Vector3());
    const heroSiblingTravels: number[] = [FAST_SPEED * 0.42, FAST_SPEED * 0.42, FAST_SPEED * 0.42];
    const heroPlannedHitPos = new THREE.Vector3();
    const pendingPostFissionTargetPos = new THREE.Vector3();
    const heroNextOriginVec = new THREE.Vector3();
    const tmpTargetCand = new THREE.Vector3();
    const tmpPrefDir = new THREE.Vector3();
    let lastHudUpdateAt = 0;
    let boronColorsDirty = true;
    let prevBoronCount = -1;
    let fissileColorsDirty = true;
    let prevFissileCount = -1;
    let lastKinematicsSampleAt = 0;
    let swarmTargetsInitialized = false;
    let camShakeTime = 0;
    let camShakeDuration = 0;
    let camShakeAmp = 0;
    let camShakeFreq = 82;
    let camShakeRollAmp = 0;
    let camShakeAngle = 0;
    let heroEventSeq = 0;
    let heroLastEventKind: NonNullable<HeroHudSnapshot['lastEventKind']> = 'birth';
    let heroLastEventColor = '#38BDF8';

    const triggerCamShake = (amp: number, duration: number, freq: number, rollAmp = 0) => {
      if (!visualOptsRef.current.trackSingleNeutron || paramsRef.current.reducedMotion || simPausedRef.current) {
        return;
      }
      camShakeAmp = amp;
      camShakeDuration = duration;
      camShakeTime = duration;
      camShakeFreq = freq;
      camShakeRollAmp = rollAmp;
      camShakeAngle = Math.random() * Math.PI * 2;
    };

    const triggerViewportFlash = (
      kind: 'fission' | 'boron' | 'leakage' | 'capture',
      cycleType: CycleType,
    ) => {
      if (!visualOptsRef.current.trackSingleNeutron || paramsRef.current.reducedMotion || simPausedRef.current) {
        return;
      }
      const el = eventFlashRef.current;
      if (!el) return;
      el.getAnimations?.().forEach((a) => a.cancel());
      if (kind === 'fission') {
        el.style.boxShadow =
          cycleType === 'U_Pu'
            ? 'inset 0 0 42px rgba(34, 211, 238, 0.36), inset 0 0 18px rgba(236, 254, 255, 0.24)'
            : 'inset 0 0 42px rgba(245, 158, 11, 0.36), inset 0 0 18px rgba(254, 243, 199, 0.24)';
        el.animate(
          [
            { opacity: 0 },
            { opacity: 1, offset: 0.14 },
            { opacity: 0.42, offset: 0.34 },
            { opacity: 0.88, offset: 0.50 },
            { opacity: 0 },
          ],
          { duration: 380, easing: 'ease-out', fill: 'none' },
        );
        return;
      }
      let shadow = 'inset 0 0 34px rgba(148, 163, 184, 0.26)';
      let duration = 300;
      if (kind === 'boron') {
        duration = 360;
        shadow = 'inset 0 0 40px rgba(167, 139, 250, 0.36)';
      } else if (kind === 'leakage') {
        duration = 340;
        shadow = 'inset 0 0 38px rgba(251, 113, 133, 0.35)';
      }
      el.style.boxShadow = shadow;
      el.animate(
        [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0 }],
        { duration, easing: 'ease-out', fill: 'none' },
      );
    };

    const getHeroEventAccent = (
      kind: 'scatter' | 'fission' | 'boron' | 'capture' | 'leakage',
      cycleType: CycleType,
    ): { hex: string; glowRgba: string } => {
      if (kind === 'fission') {
        return cycleType === 'U_Pu'
          ? { hex: '#22D3EE', glowRgba: 'rgba(34, 211, 238, 0.42)' }
          : { hex: '#F59E0B', glowRgba: 'rgba(245, 158, 11, 0.42)' };
      }
      if (kind === 'boron') return { hex: '#A78BFA', glowRgba: 'rgba(167, 139, 250, 0.40)' };
      if (kind === 'leakage') return { hex: '#FB7185', glowRgba: 'rgba(251, 113, 133, 0.40)' };
      if (kind === 'capture') return { hex: '#94A3B8', glowRgba: 'rgba(148, 163, 184, 0.34)' };
      return { hex: '#38BDF8', glowRgba: 'rgba(56, 189, 248, 0.38)' };
    };

    const triggerHeroHudPulse = (
      kind: 'scatter' | 'fission' | 'boron' | 'capture' | 'leakage',
      cycleType: CycleType,
    ) => {
      if (!visualOptsRef.current.trackSingleNeutron || paramsRef.current.reducedMotion || simPausedRef.current) {
        return;
      }
      const { hex, glowRgba } = getHeroEventAccent(kind, cycleType);
      heroLastEventColor = hex;
      const el = heroHudRef.current;
      if (!el) return;
      el.getAnimations?.().forEach((a) => a.cancel());
      el.animate(
        [
          {
            transform: 'scale(1)',
            borderColor: 'rgba(56, 189, 248, 0.28)',
            boxShadow: '0 8px 22px rgba(0, 0, 0, 0.45)',
          },
          {
            transform: 'scale(1.022)',
            borderColor: hex,
            boxShadow: `0 8px 22px rgba(0, 0, 0, 0.45), 0 0 18px ${glowRgba}`,
            offset: 0.36,
          },
          {
            transform: 'scale(1)',
            borderColor: 'rgba(56, 189, 248, 0.28)',
            boxShadow: '0 8px 22px rgba(0, 0, 0, 0.45)',
          },
        ],
        { duration: 240, easing: 'ease-out', fill: 'none' },
      );
    };

    const pickNextAutoFate = (canBoron: boolean, canFission: boolean): HeroFateType => {
      // Probabilita' visive calibrate sul bilancio fisico reale PWR critico:
      // ~41% fissioni (1/nu), ~56-57% catture (risonanze + termiche + boro), ~2-3% fughe al contorno
      const w = currentTerminalWeights;
      const entries: Array<{ fate: HeroFateType; weight: number }> = [];
      if (canFission && w.pFission > 0) entries.push({ fate: 'fission', weight: w.pFission });
      if (canBoron && w.pBoronCapture > 0) entries.push({ fate: 'boron_capture', weight: w.pBoronCapture });
      const capWeight = canBoron ? w.pParasiticCapture : w.pCaptureTotal;
      if (capWeight > 0) entries.push({ fate: 'parasitic_capture', weight: capWeight });
      if (w.pLeakage > 0) entries.push({ fate: 'leakage', weight: w.pLeakage });

      const totalW = entries.reduce((acc, item) => acc + item.weight, 0);
      let r = Math.random() * Math.max(1e-9, totalW);
      let chosen: HeroFateType = entries[entries.length - 1]?.fate ?? 'parasitic_capture';
      for (let idx = 0; idx < entries.length; idx++) {
        r -= entries[idx].weight;
        if (r <= 0) {
          chosen = entries[idx].fate;
          break;
        }
      }
      lastHeroAutoFate = chosen;
      heroAutoTargetFate = chosen;
      heroAutoThermalScattersTarget =
        chosen === 'leakage' ? (Math.random() < 0.55 ? 1 : 2) : 1 + Math.floor(Math.random() * 3);
      return chosen;
    };

    const rollHeroNextChannel = (
      n: NeutronParticle,
      clampedB: number,
      scenario: HeroScenario,
      canBoronNow = clampedB > 0.015,
      canFissionNow = true,
    ): HeroPlannedChannel => {
      if (n.isFast) return 'fast_h';
      const activeScen = scenario === 'boron' && !canBoronNow ? 'auto' : scenario;
      const thermalScattersSoFar = Math.max(0, n.collisions - (4 - Math.max(0, n.fastCollisionsLeft)) - 1);
      if (activeScen === 'fission' || activeScen === 'boron' || activeScen === 'capture') {
        if (thermalScattersSoFar >= 1 || n.collisions >= 4) {
          return activeScen === 'fission'
            ? 'fission'
            : activeScen === 'boron'
              ? 'boron_capture'
              : 'parasitic_capture';
        }
        return 'thermal_scatter';
      }
      if (activeScen === 'leakage') return 'leakage';

      // Modalita' Auto (1n): garantisce distribuzione casuale ed equilibrata tra fissione, cattura 10B, cattura radiativa e fuga
      if (
        (heroAutoTargetFate === 'boron_capture' && !canBoronNow) ||
        (heroAutoTargetFate === 'fission' && !canFissionNow)
      ) {
        pickNextAutoFate(canBoronNow, canFissionNow);
      }
      const forceTerminal = n.age >= n.life * 0.78;
      if (forceTerminal || thermalScattersSoFar >= heroAutoThermalScattersTarget) {
        return heroAutoTargetFate;
      }
      return 'thermal_scatter';
    };

    const steerHeroToExistingTarget = (
      n: NeutronParticle,
      channel: HeroPlannedChannel,
      activeB: number,
      activeF: number,
      scenario: HeroScenario,
      showB: boolean,
      scaleR: number,
      scaleH: number,
      activeH2OCount: number,
    ) => {
      const mfp = n.isFast ? currentMfpFast : currentMfpThermal;
      const desiredDist = sampleExpFreeFlight(mfp);

      if (!n.isFast && (scenario === 'leakage' || channel === 'leakage')) {
        const rad = Math.hypot(n.pos.x, n.pos.z);
        const radDist = Math.max(0.01, scaleR - rad);
        const axDist = Math.max(0.01, scaleH - Math.abs(n.pos.y));
        if (axDist < radDist * 0.85 && Math.abs(n.pos.y) > 0.08 * scaleH) {
          const sy = Math.sign(n.pos.y) || 1;
          tmpDir.set((n.pos.x / Math.max(scaleR, 0.2)) * 0.35, sy, (n.pos.z / Math.max(scaleR, 0.2)) * 0.35).normalize();
        } else {
          const safeRad = rad > 1e-4 ? rad : 1.0;
          const rxDir = rad > 1e-4 ? n.pos.x / safeRad : 1.0;
          const rzDir = rad > 1e-4 ? n.pos.z / safeRad : 0.0;
          tmpDir.set(rxDir, (n.pos.y / Math.max(scaleH, 0.2)) * 0.28, rzDir).normalize();
        }
        n.vel.copy(tmpDir).multiplyScalar(n.speed);
        n.distToScatter = 99;
        heroTargetKind = 'none';
        heroTargetIdx = -1;
        return;
      }

      if (channel === 'fission' && activeF > 0) {
        const dMin = Math.max(0.035, currentMfpThermal * 0.65);
        const dMax = Math.max(0.32, currentMfpThermal * 5.2);
        let bestIdx = -1;
        let bestScore = Infinity;
        for (let j = 0; j < activeF; j++) {
          if (j === hiddenFissileIdx) continue;
          const d = n.pos.distanceTo(fissileLivePos[j]);
          if (d < dMin || d > dMax) continue;
          const score = Math.abs(d - desiredDist);
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeF; j++) {
            if (j === hiddenFissileIdx) continue;
            const d = n.pos.distanceTo(fissileLivePos[j]);
            if (d > 0.04 && d < bestScore) {
              bestScore = d;
              bestIdx = j;
            }
          }
        }
        if (bestIdx >= 0) {
          heroPlannedHitPos.copy(fissileLivePos[bestIdx]);
          tmpDir.subVectors(heroPlannedHitPos, n.pos).normalize();
          n.vel.copy(tmpDir).multiplyScalar(n.speed);
          n.distToScatter = n.pos.distanceTo(heroPlannedHitPos);
          heroTargetKind = 'fissile';
          heroTargetIdx = bestIdx;
          return;
        }
      }

      if (channel === 'boron_capture' && showB && activeB > 0) {
        const dMin = Math.max(0.035, currentMfpThermal * 0.65);
        const dMax = Math.max(0.32, currentMfpThermal * 5.2);
        let bestIdx = -1;
        let bestScore = Infinity;
        for (let j = 0; j < activeB; j++) {
          if (j === hiddenBoronIdx) continue;
          const d = n.pos.distanceTo(boronLivePos[j]);
          if (d < dMin || d > dMax) continue;
          const score = Math.abs(d - desiredDist);
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeB; j++) {
            if (j === hiddenBoronIdx) continue;
            const d = n.pos.distanceTo(boronLivePos[j]);
            if (d > 0.04 && d < bestScore) {
              bestScore = d;
              bestIdx = j;
            }
          }
        }
        if (bestIdx >= 0) {
          heroPlannedHitPos.copy(boronLivePos[bestIdx]);
          tmpDir.subVectors(heroPlannedHitPos, n.pos).normalize();
          n.vel.copy(tmpDir).multiplyScalar(n.speed);
          n.distToScatter = n.pos.distanceTo(heroPlannedHitPos);
          heroTargetKind = 'boron';
          heroTargetIdx = bestIdx;
          return;
        }
      }

      if (channel === 'fast_h') {
        if (n.collisions > 0) {
          deflectForwardProton(n.prevDir, tmpPrefDir);
        } else {
          tmpPrefDir.copy(n.prevDir);
        }
        const dMin = Math.max(0.08, currentMfpFast * (n.collisions > 0 ? 0.28 : 0.32));
        const dMax = Math.max(0.42, currentMfpFast * (n.collisions > 0 ? 1.45 : 1.95));
        let bestIdx = -1;
        let bestScore = Infinity;
        for (let j = 0; j < activeH2OCount; j++) {
          if (j === lastHitH2oIdx) continue;
          tmpTargetCand.subVectors(h2oLivePos[j], n.pos);
          const d = tmpTargetCand.length();
          if (d < dMin || d > dMax) continue;
          if (n.collisions > 0) {
            const dotForward = tmpTargetCand.dot(n.prevDir) / d;
            if (dotForward < 0.12) continue;
          }
          const alignPref = tmpTargetCand.dot(tmpPrefDir) / d;
          const score = Math.abs(d - Math.min(desiredDist, dMax * 0.85)) + (1.0 - alignPref) * 0.35;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeH2OCount; j++) {
            if (j === lastHitH2oIdx) continue;
            tmpTargetCand.subVectors(h2oLivePos[j], n.pos);
            const d = tmpTargetCand.length();
            if (d <= 0.06) continue;
            if (n.collisions > 0) {
              const dotForward = tmpTargetCand.dot(n.prevDir) / d;
              if (dotForward <= 0.05) continue;
            }
            if (d < bestScore) {
              bestScore = d;
              bestIdx = j;
            }
          }
        }
        // Pass 3: se il neutrone sta ancora rallentando vicino al bordo (non in fuga), trova comunque una H2O interna
        if (bestIdx < 0 && scenario !== 'leakage') {
          for (let j = 0; j < activeH2OCount; j++) {
            if (j === lastHitH2oIdx) continue;
            const d = n.pos.distanceTo(h2oLivePos[j]);
            if (d > 0.06 && d <= 0.78 && d < bestScore) {
              bestScore = d;
              bestIdx = j;
            }
          }
        }
        if (bestIdx >= 0) {
          heroPlannedHitPos.copy(h2oLivePos[bestIdx]);
          tmpDir.subVectors(heroPlannedHitPos, n.pos).normalize();
          n.vel.copy(tmpDir).multiplyScalar(n.speed);
          n.distToScatter = n.pos.distanceTo(heroPlannedHitPos);
          heroTargetKind = 'h2o';
          heroTargetIdx = bestIdx;
          return;
        }
        n.vel.copy(tmpPrefDir).multiplyScalar(n.speed);
        n.distToScatter = 99;
        heroTargetKind = 'none';
        heroTargetIdx = -1;
        return;
      }

      // Scattering termico isotropo o cattura in H2O su molecola d'acqua gia' sulla semiretta scelta
      sampleIsotropicDir(tmpDir);
      const dMinTherm = Math.max(0.03, currentMfpThermal * 0.50);
      const dMaxTherm = Math.max(0.48, currentMfpThermal * 5.2);
      let bestIdx = -1;
      let bestScore = Infinity;
      for (let j = 0; j < activeH2OCount; j++) {
        if (j === lastHitH2oIdx) continue;
        tmpTargetCand.subVectors(h2oLivePos[j], n.pos);
        const d = tmpTargetCand.length();
        if (d < dMinTherm || d > dMaxTherm) continue;
        const align = tmpTargetCand.dot(tmpDir) / d;
        const score = Math.abs(d - desiredDist) + (1.0 - align) * 0.24;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = j;
        }
      }
      if (bestIdx < 0) {
        for (let j = 0; j < activeH2OCount; j++) {
          if (j === lastHitH2oIdx) continue;
          const d = n.pos.distanceTo(h2oLivePos[j]);
          if (d > 0.035 && d <= 0.85 && d < bestScore) {
            bestScore = d;
            bestIdx = j;
          }
        }
      }
      if (bestIdx >= 0) {
        heroPlannedHitPos.copy(h2oLivePos[bestIdx]);
        tmpDir.subVectors(heroPlannedHitPos, n.pos).normalize();
        n.vel.copy(tmpDir).multiplyScalar(n.speed);
        n.distToScatter = n.pos.distanceTo(heroPlannedHitPos);
        heroTargetKind = 'h2o';
        heroTargetIdx = bestIdx;
        return;
      }

      // Nessuna H2O utile davanti: prosegui dritto fino al bordo (J_- = 0), zero rimbalzi nel vuoto
      n.vel.copy(tmpDir).multiplyScalar(n.speed);
      n.distToScatter = 99;
      heroTargetKind = 'none';
      heroTargetIdx = -1;
    };

    const assignSwarmTarget = (
      n: NeutronParticle,
      transport: MacroTransportParams,
      activeH2O: number,
      activeFiss: number,
      activeB: number,
      showB: boolean,
      isFreshBirth = false,
    ): void => {
      n.targetKind = 'none';
      n.targetIdx = -1;

      if (n.isFast) {
        n.plannedChannel = 'fast_h';
        const desiredDist = sampleExpFreeFlight(transport.mfpFast);
        if (isFreshBirth) {
          tmpPrefDir.copy(n.prevDir);
        } else {
          deflectForwardProton(n.prevDir, tmpPrefDir);
        }
        const dMin = 0.06;
        const dMax = Math.max(0.62, transport.mfpFast * 2.2);
        const invMfp = 1 / Math.max(transport.mfpFast, 0.05);
        let bestIdx = -1;
        let bestDist = desiredDist;
        let bestScore = Infinity;
        for (let j = 0; j < activeH2O; j++) {
          if (j === n.lastHitH2oIdx) continue;
          tmpCandDelta.subVectors(h2oLivePos[j], n.pos);
          const d = tmpCandDelta.length();
          if (d < dMin || d > dMax) continue;
          const invD = 1 / d;
          if (!isFreshBirth) {
            const dotForward =
              (tmpCandDelta.x * n.prevDir.x + tmpCandDelta.y * n.prevDir.y + tmpCandDelta.z * n.prevDir.z) * invD;
            if (dotForward <= 0.08) continue;
          }
          const align =
            (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) * invD;
          if (align <= 0.30) continue;
          const score = Math.abs(d - desiredDist) * invMfp + (1.0 - align) * 1.4;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
            bestDist = d;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeH2O; j++) {
            if (j === n.lastHitH2oIdx) continue;
            tmpCandDelta.subVectors(h2oLivePos[j], n.pos);
            const d = tmpCandDelta.length();
            if (d < dMin || d > 0.82) continue;
            const invD = 1 / d;
            if (!isFreshBirth) {
              const dotForward =
                (tmpCandDelta.x * n.prevDir.x + tmpCandDelta.y * n.prevDir.y + tmpCandDelta.z * n.prevDir.z) * invD;
              if (dotForward <= 0.08) continue;
            } else {
              const align =
                (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) * invD;
              if (align <= 0.20) continue;
            }
            if (d < bestScore) {
              bestScore = d;
              bestIdx = j;
              bestDist = d;
            }
          }
        }
        if (bestIdx >= 0) {
          n.targetKind = 'h2o';
          n.targetIdx = bestIdx;
          n.distToScatter = bestDist;
          n.vel.subVectors(h2oLivePos[bestIdx], n.pos).divideScalar(bestDist).multiplyScalar(n.speed);
        } else {
          n.distToScatter = 99;
          n.vel.copy(tmpPrefDir).multiplyScalar(n.speed);
        }
        return;
      }

      // Termico: campiona il canale fisico reale secondo le probabilita' JANIS (Sigma_x / Sigma_t)
      const uRoll = Math.random();
      if (uRoll < transport.pBoron) {
        n.plannedChannel = 'boron_capture';
      } else if (uRoll < transport.pBoron + transport.pFission) {
        n.plannedChannel = 'fission';
      } else if (uRoll < transport.pBoron + transport.pFission + transport.pCapture) {
        n.plannedChannel = 'parasitic_capture';
      } else {
        n.plannedChannel = 'thermal_scatter';
      }

      const desiredDist = sampleExpFreeFlight(transport.mfpThermal);
      sampleIsotropicDir(tmpPrefDir);

      if (n.plannedChannel === 'fission' && activeFiss > 0) {
        const dMax = Math.max(0.38, transport.mfpThermal * 3.2);
        let bestIdx = -1;
        let bestDist = desiredDist;
        let bestScore = Infinity;
        for (let j = 0; j < activeFiss; j++) {
          tmpCandDelta.subVectors(fissileLivePos[j], n.pos);
          const d = tmpCandDelta.length();
          if (d < 0.04 || d > dMax) continue;
          const align =
            (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) / d;
          if (align <= 0.0) continue;
          const score = Math.abs(d - desiredDist) + (1.0 - align) * 0.22;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
            bestDist = d;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeFiss; j++) {
            tmpCandDelta.subVectors(fissileLivePos[j], n.pos);
            const d = tmpCandDelta.length();
            if (d < 0.04 || d > 0.55) continue;
            const align =
              (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) / d;
            if (align <= -0.15) continue;
            if (d < bestScore) {
              bestScore = d;
              bestIdx = j;
              bestDist = d;
            }
          }
        }
        if (bestIdx >= 0) {
          n.targetKind = 'fissile';
          n.targetIdx = bestIdx;
          n.distToScatter = bestDist;
          n.vel.subVectors(fissileLivePos[bestIdx], n.pos).divideScalar(bestDist).multiplyScalar(n.speed);
          return;
        }
      } else if (n.plannedChannel === 'boron_capture' && showB && activeB > 0) {
        const dMax = Math.max(0.40, transport.mfpThermal * 3.2);
        let bestIdx = -1;
        let bestDist = desiredDist;
        let bestScore = Infinity;
        for (let j = 0; j < activeB; j++) {
          tmpCandDelta.subVectors(boronLivePos[j], n.pos);
          const d = tmpCandDelta.length();
          if (d < 0.04 || d > dMax) continue;
          const align =
            (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) / d;
          if (align <= 0.0) continue;
          const score = Math.abs(d - desiredDist) + (1.0 - align) * 0.22;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
            bestDist = d;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeB; j++) {
            tmpCandDelta.subVectors(boronLivePos[j], n.pos);
            const d = tmpCandDelta.length();
            if (d < 0.04 || d > 0.55) continue;
            const align =
              (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) / d;
            if (align <= -0.15) continue;
            if (d < bestScore) {
              bestScore = d;
              bestIdx = j;
              bestDist = d;
            }
          }
        }
        if (bestIdx >= 0) {
          n.targetKind = 'boron';
          n.targetIdx = bestIdx;
          n.distToScatter = bestDist;
          n.vel.subVectors(boronLivePos[bestIdx], n.pos).divideScalar(bestDist).multiplyScalar(n.speed);
          return;
        }
      } else if (
        (n.plannedChannel === 'thermal_scatter' || n.plannedChannel === 'parasitic_capture') &&
        activeH2O > 0
      ) {
        const dMax = Math.max(0.34, transport.mfpThermal * 3.2);
        let bestIdx = -1;
        let bestDist = desiredDist;
        let bestScore = Infinity;
        for (let j = 0; j < activeH2O; j++) {
          if (j === n.lastHitH2oIdx) continue;
          tmpCandDelta.subVectors(h2oLivePos[j], n.pos);
          const d = tmpCandDelta.length();
          if (d < 0.04 || d > dMax) continue;
          const align =
            (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) / d;
          if (align <= 0.15) continue;
          const score = Math.abs(d - desiredDist) + (1.0 - align) * 0.24;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = j;
            bestDist = d;
          }
        }
        if (bestIdx < 0) {
          for (let j = 0; j < activeH2O; j++) {
            if (j === n.lastHitH2oIdx) continue;
            tmpCandDelta.subVectors(h2oLivePos[j], n.pos);
            const d = tmpCandDelta.length();
            if (d < 0.04 || d > 0.55) continue;
            const align =
              (tmpCandDelta.x * tmpPrefDir.x + tmpCandDelta.y * tmpPrefDir.y + tmpCandDelta.z * tmpPrefDir.z) / d;
            if (align <= 0.0) continue;
            if (d < bestScore) {
              bestScore = d;
              bestIdx = j;
              bestDist = d;
            }
          }
        }
        if (bestIdx >= 0) {
          n.targetKind = 'h2o';
          n.targetIdx = bestIdx;
          n.distToScatter = bestDist;
          n.vel.subVectors(h2oLivePos[bestIdx], n.pos).divideScalar(bestDist).multiplyScalar(n.speed);
          return;
        }
      }

      n.distToScatter = 99;
      n.vel.copy(tmpPrefDir).multiplyScalar(n.speed);
    };

    let prevCycle: CycleType = paramsRef.current.cycle;
    let prevBurnupProgress = paramsRef.current.burnupProgress;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      if (!isVisible && (!isPrintingRef.current || printSnapshotCapturedRef.current)) return;

      const dt = Math.min(clock.getDelta(), 0.05);
      const dtSim = simPausedRef.current ? 0 : dt * simSpeedRef.current;
      simTime += dtSim;
      const t = simTime;
      const p = paramsRef.current;
      const vo = visualOptsRef.current;
      const singleMode = vo.trackSingleNeutron;
      if (
        p.cycle !== prevCycle ||
        p.burnupProgress < prevBurnupProgress - 0.05 ||
        (!singleMode && p.burnupProgress <= 0.005)
      ) {
        liveWasteProducts.length = 0;
      }
      prevCycle = p.cycle;
      prevBurnupProgress = p.burnupProgress;
      if (!singleMode) {
        bgOrbitalTime += dtSim;
      }
      const tBg = bgOrbitalTime;
      heroSnapBoost = Math.max(0, heroSnapBoost - dt);

      // Calcolo geometria cilindro prima del framing camera per auto-fit dinamico su H/D e V
      const cylScale = computeCylinderScale(p.hOverD, p.volumeRatio);
      const { scaleR, scaleH } = cylScale;

      // FOV adattivo controllato (evita compressione eccessiva in viewport larghi/bassi come vista duale impilata)
      const isInsidePreset = camStateRef.current.camPreset === 'inside';
      const zoomEstimate = Math.max(MIN_ZOOM_LEVEL, camStateRef.current.zoomLevel);
      const zoomFactorEst = Math.max(0, Math.min(1, (zoomEstimate - 1.15) / (INSIDE_ZOOM_LEVEL - 1.15)));
      const aspectBoost =
        isInsidePreset && camera.aspect > 1.65 ? Math.min(3.0, (camera.aspect - 1.65) * 2.4) : 0;
      const narrowRelief = camera.aspect < 0.95 ? Math.min(10.0, (0.95 - camera.aspect) * 22.0) : 0;
      const targetFov = 38.0 - 3.0 * zoomFactorEst - aspectBoost + narrowRelief;
      if (Math.abs(camera.fov - targetFov) > 0.02) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
        camera.updateProjectionMatrix();
      }

      const baseFitDist = computeBaseFitDist(scaleR, scaleH, camera.fov, camera.aspect);
      baseFitDistRef.current = baseFitDist;

      // Interpolazione camera fluida + auto-fit esterno su baseFitDist / zoomLevel
      const camLerp = Math.min(1, dt * (singleMode ? (heroSnapBoost > 0 ? 14.0 : 9.5) : 7.5));
      let desiredDist: number;
      if (!isInsidePreset) {
        desiredDist = baseFitDist / Math.max(MIN_ZOOM_LEVEL, camStateRef.current.zoomLevel);
        rotRef.current.targetDistance = desiredDist;
      } else {
        desiredDist = singleMode ? Math.max(rotRef.current.targetDistance, 1.12) : rotRef.current.targetDistance;
      }
      rotRef.current.distance += (desiredDist - rotRef.current.distance) * camLerp;
      rotRef.current.lookX += (rotRef.current.targetLookX - rotRef.current.lookX) * camLerp;
      rotRef.current.lookY += (rotRef.current.targetLookY - rotRef.current.lookY) * camLerp;
      rotRef.current.lookZ += (rotRef.current.targetLookZ - rotRef.current.lookZ) * camLerp;

      if (!rotRef.current.dragging && rotRef.current.autoSpin) {
        rotRef.current.targetYaw += dt * 0.24;
      }
      rotRef.current.yaw += (rotRef.current.targetYaw - rotRef.current.yaw) * Math.min(1, dt * 8);
      rotRef.current.pitch += (rotRef.current.targetPitch - rotRef.current.pitch) * Math.min(1, dt * 8);
      reactorGroup.rotation.y = rotRef.current.yaw;
      reactorGroup.rotation.x = rotRef.current.pitch;

      camera.position.set(
        0,
        0.42 * (rotRef.current.distance / baseFitDist),
        rotRef.current.distance,
      );
      let shakeX = 0;
      let shakeY = 0;
      let shakeRoll = 0;
      if (camShakeTime > 0) {
        if (!singleMode || p.reducedMotion || simPausedRef.current) {
          camShakeTime = 0;
          camShakeAmp = 0;
          camShakeRollAmp = 0;
        } else {
          camShakeTime = Math.max(0, camShakeTime - dt);
          if (camShakeTime > 0 && camShakeDuration > 0) {
            const prog = 1 - camShakeTime / camShakeDuration;
            const env = Math.exp(-3.4 * prog) * (1 - prog * 0.25);
            const phase = prog * camShakeDuration * camShakeFreq;
            const wave = Math.cos(phase) + 0.35 * Math.cos(phase * 2.2);
            const ortho = Math.sin(phase * 1.15) * 0.35;
            const cosAng = Math.cos(camShakeAngle);
            const sinAng = Math.sin(camShakeAngle);
            shakeX = (cosAng * wave - sinAng * ortho) * env * camShakeAmp;
            shakeY = (sinAng * wave + cosAng * ortho) * env * camShakeAmp;
            shakeRoll = Math.sin(phase * 0.85) * env * camShakeRollAmp;
            camera.position.x += shakeX;
            camera.position.y += shakeY;
          }
        }
      }
      camera.lookAt(
        rotRef.current.lookX + shakeX,
        rotRef.current.lookY + shakeY,
        rotRef.current.lookZ,
      );
      if (shakeRoll !== 0) {
        camera.rotation.z += shakeRoll;
      }
      reactorGroup.updateMatrixWorld();
      tmpCamLocal.copy(camera.position);
      reactorGroup.worldToLocal(tmpCamLocal);

      const zoom = baseFitDist / Math.max(baseFitDist / MAX_ZOOM_LEVEL, rotRef.current.distance);
      const zoomFactor = Math.max(0, Math.min(1, (zoom - 1.15) / (INSIDE_ZOOM_LEVEL - 1.15)));
      const nearClipMin = 0.18 + 0.36 * zoomFactor;
      const nearClipMax = 0.32 + 0.62 * zoomFactor;
      const computeNearFade = (d: number, isLocked = false) => {
        if (isLocked) {
          return d < 0.24 ? Math.max(0.0, (d - 0.10) / 0.14) : 1.0;
        }
        if (d <= nearClipMin) return 0.0;
        if (d >= nearClipMax) return 1.0;
        return (d - nearClipMin) / (nearClipMax - nearClipMin);
      };
      if (Math.abs(scaleR - prevScaleR) > 1e-5 || Math.abs(scaleH - prevScaleH) > 1e-5) {
        const rx = scaleR / Math.max(prevScaleR, 1e-4);
        const ry = scaleH / Math.max(prevScaleH, 1e-4);
        for (let ni = 0; ni < neutrons.length; ni++) {
          const np = neutrons[ni];
          if (np.isLeaking) continue;
          np.pos.x *= rx;
          np.pos.y *= ry;
          np.pos.z *= rx;
          if (!(ni === 0 && singleMode)) {
            np.targetKind = 'none';
            np.targetIdx = -1;
          }
          for (let h = 0; h < np.historyPos.length; h++) {
            np.historyPos[h].x *= rx;
            np.historyPos[h].y *= ry;
            np.historyPos[h].z *= rx;
          }
        }
        for (let si = 0; si < liveSiblings.length; si++) {
          const sp = liveSiblings[si];
          if (sp.isLeaking) continue;
          sp.pos.x *= rx;
          sp.pos.y *= ry;
          sp.pos.z *= rx;
          sp.targetKind = 'none';
          sp.targetIdx = -1;
          for (let h = 0; h < sp.historyPos.length; h++) {
            sp.historyPos[h].x *= rx;
            sp.historyPos[h].y *= ry;
            sp.historyPos[h].z *= rx;
          }
        }
        for (let sk = 0; sk < sparks.length; sk++) {
          sparks[sk].pos.x *= rx;
          sparks[sk].pos.y *= ry;
          sparks[sk].pos.z *= rx;
        }
        if (heroTargetKind !== 'none' && heroTargetIdx >= 0) {
          heroPlannedHitPos.x *= rx;
          heroPlannedHitPos.y *= ry;
          heroPlannedHitPos.z *= rx;
          const h0 = neutrons[0];
          if (!h0.isLeaking) {
            tmpDir.subVectors(heroPlannedHitPos, h0.pos);
            const nd = tmpDir.length();
            if (nd > 1e-5) {
              h0.vel.copy(tmpDir).divideScalar(nd).multiplyScalar(h0.speed);
              h0.distToScatter = nd;
            }
          }
        }
        if (pendingPostFissionH2oIdx >= 0) {
          pendingPostFissionTargetPos.x *= rx;
          pendingPostFissionTargetPos.y *= ry;
          pendingPostFissionTargetPos.z *= rx;
        }
        for (let d = 1; d < 3; d++) {
          if (pendingPostFissionSiblingH2o[d] >= 0) {
            pendingPostFissionSiblingPos[d].x *= rx;
            pendingPostFissionSiblingPos[d].y *= ry;
            pendingPostFissionSiblingPos[d].z *= rx;
          }
        }
        if (hasHeroExitPoint) {
          heroExitPoint.x *= rx;
          heroExitPoint.y *= ry;
          heroExitPoint.z *= rx;
        }
        prevScaleR = scaleR;
        prevScaleH = scaleH;
      }
      const clampedBoron = Math.max(0, Math.min(1, p.boronFraction));
      const drainingActive = p.burnupProgress > 0.005 && clampedBoron > 0.008;
      const vis = compute3DVisualState({
        fluxIntensity: p.fluxIntensity,
        boronFraction: p.boronFraction,
        thermalDeltaRho: p.thermalDeltaRho,
        breedingFraction: p.breedingFraction,
        realLeakageFraction: p.leakageFraction,
        powerDensityFactor: p.powerDensityFactor,
        isSubcritical: p.isSubcritical,
      });
      currentTransport = computeMacroTransportParams({
        cycle: p.cycle,
        theta: p.telemetryTheta,
        enrichment: p.telemetryEnrichmentPct !== undefined ? p.telemetryEnrichmentPct / 100 : undefined,
        boronPpm: p.telemetryBoronPpm,
        boronFraction: clampedBoron,
        fissileRemaining: p.fissileRemaining,
        waterDensityRatio: p.waterDensityRatio,
      });
      currentMfpFast = currentTransport.mfpFast;
      currentMfpThermal = currentTransport.mfpThermal;
      currentThermalSpeed = MACRO_THERMAL_SPEED_3D * currentTransport.thermalSpeedFactor;
      const { radialShare } = computeDirectionalLeakageShares(p.hOverD);
      const fissFracPre = Math.max(0, Math.min(1, p.fissileDensityFactor ?? p.fissileRemaining));
      currentTerminalWeights = computeVisualTerminalEventWeights({
        cycle: p.cycle,
        transport: currentTransport,
        leakageDisplayProb: vis.leakageDisplayProb,
        canBoron: vo.showBoron && clampedBoron > 0.015,
        canFission: fissFracPre > 0,
        isSubcritical: p.isSubcritical,
      });
      const leakSpawnProb = currentTerminalWeights.pLeakage;

      const effIntensity = vis.effectiveFluxFactor;
      const closeAutoBoost = 1.0;
      const particleMul = Math.max(1.0, vo.particleScale);
      const densityMul = PARTICLE_DENSITY_MULTIPLIERS[vo.particleDensity ?? 'normal'];
      const neutronZoomScale = (1.0 / Math.pow(Math.max(1.0, zoom), 0.45)) * closeAutoBoost * particleMul;
      const speciesScale = neutronZoomScale * 1.05;
      const sparkZoomScale = (1.0 / Math.pow(Math.max(1.0, zoom), 0.35)) * Math.min(1.85, 1.0 + (particleMul - 1.0) * 0.45);
      const trailRadiusScale =
        Math.max(0.45, 1.0 - zoomFactor * 0.45) * (1.0 + (particleMul - 1.0) * 0.38);

      // Dimensioni fisiche coerenti da JANIS (sigma_a + sigma_s) per TUTTE le specie nel nocciolo
      const xsRadii = computeCoreSpeciesVisualRadii(p.cycle);
      // Inventario totale 10B deterministico: ogni particella ha una soglia in (0, 1]
      // e viene aspirata in modo fluido dalla propria posizione reale (x0, y0, z0) verso l'ugello CVCS più vicino
      const boronPoolCount = Math.max(1, Math.min(BORON_BUF_MAX, Math.round(MAX_BORON_3D * densityMul)));
      const suctionSpan =
        drainingActive
          ? Math.min(0.095, Math.max(0.02, clampedBoron * 1.25), Math.max(0.02, p.burnupProgress * 0.9))
          : 0;
      const suctionStartFrac = Math.max(0, clampedBoron - suctionSpan * 0.35);
      const suctionEndFrac = Math.min(1.0, clampedBoron + suctionSpan * 0.65);
      const activeBoron =
        clampedBoron <= 0.002
          ? 0
          : Math.min(boronPoolCount, Math.max(0, Math.floor(suctionStartFrac * boronPoolCount)));
      const renderedBoronCount =
        clampedBoron <= 0.002
          ? 0
          : Math.min(boronPoolCount, Math.max(activeBoron, Math.ceil(suctionEndFrac * boronPoolCount)));
      const totalBoronTarget = renderedBoronCount;
      const fissFrac = Math.max(0, Math.min(1, p.fissileDensityFactor ?? p.fissileRemaining));
      const activeFissile =
        fissFrac <= 0
          ? 0
          : Math.max(2, Math.min(FISSILE_BUF_MAX, Math.round(110 * fissFrac * densityMul)));
      const activeAmbientH2O = Math.max(
        24,
        Math.min(
          H2O_BUF_MAX,
          Math.round(
            110 *
              Math.max(0.55, Math.min(1.0, p.waterDensityRatio)) *
              densityMul,
          ),
        ),
      );
      const showMicroBg = true;
      const microBgFade = singleMode ? 1.0 : 0.72 + 0.28 * zoomFactor;
      const bgScaleMod = singleMode ? 1.0 : 0.85 + 0.15 * zoomFactor;

      // 1) Aggiorna Boro 10B nel nocciolo + aspirazione reale verso gli ugelli CVCS superiori
      boronInst.count = renderedBoronCount;
      const boronRadius = xsRadii.rBoron * speciesScale;
      let anyBoronFlashActive = false;
      const needBoronColorUpload = boronColorsDirty || renderedBoronCount !== prevBoronCount;
      const nozzleTopY = 1.1 * scaleH + 0.14;

      for (let i = 0; i < renderedBoronCount; i++) {
        const s = boronSeeds[i];
        const isLockedTarget = singleMode && heroTargetKind === 'boron' && heroTargetIdx === i && i < activeBoron;
        const jitter = singleMode ? 0.0 : 0.006;
        const x0 = s.r * Math.cos(s.ang) * scaleR + jitter * Math.sin(tBg * 1.35 + s.phase);
        const y0 = s.y * scaleH + jitter * Math.cos(tBg * 1.15 + s.phase * 1.3);
        const z0 = s.r * Math.sin(s.ang) * scaleR + jitter * Math.sin(tBg * 1.05 + s.phase * 0.7);

        let bx: number;
        let by: number;
        let bz: number;
        let suctionShrink = 1.0;

        if (isLockedTarget) {
          bx = heroPlannedHitPos.x;
          by = heroPlannedHitPos.y;
          bz = heroPlannedHitPos.z;
        } else if (i < activeBoron || suctionSpan <= 1e-5) {
          bx = x0;
          by = y0;
          bz = z0;
        } else {
          // Particella nella banda di estrazione: traiettoria curva fluida Bézier da (x0, y0, z0) all'ugello CVCS più vicino
          const th = (i + 0.5) / boronPoolCount;
          const u = Math.max(0, Math.min(1, (th - suctionStartFrac) / Math.max(suctionSpan, 1e-5)));
          const ease = u * u * (0.42 + 0.58 * u);
          const oneMinus = 1 - ease;
          const nd = nozzleDirs[s.nozzleIdx];
          const nx = nd.cx * scaleR;
          const nz = nd.cz * scaleR;
          // Punto di controllo intermedio verso l'alto e verso l'asse dell'ugello per un risucchio curvo realistico
          const cx = x0 * 0.42 + nx * 0.58;
          const cy = Math.max(y0 + 0.36 * scaleH, 0.72 * scaleH);
          const cz = z0 * 0.42 + nz * 0.58;
          bx = oneMinus * oneMinus * x0 + 2 * oneMinus * ease * cx + ease * ease * nx;
          by = oneMinus * oneMinus * y0 + 2 * oneMinus * ease * cy + ease * ease * nozzleTopY;
          bz = oneMinus * oneMinus * z0 + 2 * oneMinus * ease * cz + ease * ease * nz;
          // Accelerazione e leggero restringimento finché entra nell'ugello e scompare
          const entryFade = u > 0.86 ? Math.max(0, (1 - u) / 0.14) : 1.0;
          suctionShrink = Math.max(0.0, (1.0 - 0.48 * u * u) * entryFade);
        }

        const hadFlash = boronFlash[i] > 0;
        if (hadFlash && dtSim > 0) {
          boronFlash[i] = Math.max(0, boronFlash[i] - dtSim * 3.8);
        }
        const bf = boronFlash[i];
        if (hadFlash || bf > 0.005) anyBoronFlashActive = true;
        boronLivePos[i].set(bx, by, bz);
        dummy.position.set(bx, by, bz);
        const bCamDist = tmpCamLocal.distanceTo(dummy.position);
        const bNearFade = computeNearFade(bCamDist, isLockedTarget);
        const hideHitBoron = singleMode && heroFate === 'boron_capture' && i === hiddenBoronIdx;
        const finalScale = hideHitBoron || bNearFade <= 0.001 || suctionShrink <= 0.001 ? 0.0001 : boronRadius * bNearFade * suctionShrink;
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(finalScale);
        dummy.updateMatrix();
        boronInst.setMatrixAt(i, dummy.matrix);
        if (needBoronColorUpload || hadFlash || bf > 0.005) {
          boronInst.setColorAt(
            i,
            bf > 0.005 ? tmpColor.setRGB(1 + 1.8 * bf, 1 + 1.8 * bf, 1 + 1.8 * bf) : tmpWhiteColor,
          );
        }
      }
      boronInst.instanceMatrix.needsUpdate = true;
      if ((needBoronColorUpload || anyBoronFlashActive) && boronInst.instanceColor) {
        boronInst.instanceColor.needsUpdate = true;
      }
      prevBoronCount = renderedBoronCount;
      boronColorsDirty = anyBoronFlashActive;

      // 2) Aggiorna nuclei fissili persistenti (235U / 233U) dimensionati da JANIS sigma_tot (verde uranile)
      if (showMicroBg) {
        fissileMat.color.set(p.cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium235 : SPECIES_COLORS_3D.uranium233);
        fissileMat.emissive.set(
          p.cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium235Emissive : SPECIES_COLORS_3D.uranium233Emissive,
        );
        const fissRadius = xsRadii.rFissile * speciesScale * bgScaleMod;
        let anyFissileFlashActive = false;
        const needFissileColorUpload = fissileColorsDirty || activeFissile !== prevFissileCount;
        for (let i = 0; i < activeFissile; i++) {
          const s = fissileSeeds[i];
          const isLockedTarget = singleMode && heroTargetKind === 'fissile' && heroTargetIdx === i;
          let fx: number;
          let fy: number;
          let fz: number;
          if (isLockedTarget) {
            fx = heroPlannedHitPos.x;
            fy = heroPlannedHitPos.y;
            fz = heroPlannedHitPos.z;
          } else {
            const jitter = singleMode ? 0.0 : 0.006;
            const r = s.r * scaleR;
            fx = r * Math.cos(s.ang) + jitter * Math.sin(tBg * 1.15 + s.phase);
            fy = s.y * scaleH + jitter * Math.cos(tBg * 0.95 + s.phase * 1.3);
            fz = r * Math.sin(s.ang) + jitter * Math.sin(tBg * 1.05 + s.phase * 0.7);
          }
          const hadFlash = fissileFlash[i] > 0;
          if (hadFlash && dtSim > 0) {
            fissileFlash[i] = Math.max(0, fissileFlash[i] - dtSim * 3.6);
          }
          const ff = fissileFlash[i];
          if (hadFlash || ff > 0.005) anyFissileFlashActive = true;
          fissileLivePos[i].set(fx, fy, fz);
          dummy.position.set(fx, fy, fz);
          const fCamDist = tmpCamLocal.distanceTo(dummy.position);
          const fNearFade = computeNearFade(fCamDist, isLockedTarget);
          const hideHitFiss = singleMode && heroFate === 'fission' && i === hiddenFissileIdx;
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(hideHitFiss || fNearFade <= 0.001 ? 0.0001 : fissRadius * fNearFade);
          dummy.updateMatrix();
          fissileInst.setMatrixAt(i, dummy.matrix);
          if (needFissileColorUpload || hadFlash || ff > 0.005) {
            fissileInst.setColorAt(
              i,
              ff > 0.005 ? tmpColor.setRGB(1 + 1.8 * ff, 1 + 1.8 * ff, 1 + 1.8 * ff) : tmpWhiteColor,
            );
          }
        }
        fissileInst.count = activeFissile;
        fissileInst.visible = true;
        fissileInst.instanceMatrix.needsUpdate = true;
        if ((needFissileColorUpload || anyFissileFlashActive) && fissileInst.instanceColor) {
          fissileInst.instanceColor.needsUpdate = true;
        }
        prevFissileCount = activeFissile;
        fissileColorsDirty = anyFissileFlashActive;
      } else {
        fissileInst.visible = false;
      }

      // 3) Aggiorna molecole H2O persistenti (16O rosso CPK + due 1H bianco CPK) con densita' dinamica da T
      if (showMicroBg) {
        const damp = Math.exp(-dtSim * 4.5);
        const spring = Math.exp(-dtSim * 2.2);
        let ambHydCount = 0;
        for (let aIdx = 0; aIdx < activeAmbientH2O; aIdx++) {
          const s = ambientH2oSeeds[aIdx];
          const isLockedActive = singleMode && heroTargetKind === 'h2o' && heroTargetIdx === aIdx;
          const isLockedPostFission =
            singleMode && heroFate === 'fission' && pendingPostFissionH2oIdx === aIdx;
          const lockedSibPos =
            singleMode && heroFate === 'fission'
              ? aIdx === pendingPostFissionSiblingH2o[1]
                ? pendingPostFissionSiblingPos[1]
                : aIdx === pendingPostFissionSiblingH2o[2]
                  ? pendingPostFissionSiblingPos[2]
                  : null
              : null;
          let mx: number;
          let my: number;
          let mz: number;
          if (isLockedActive) {
            mx = heroPlannedHitPos.x;
            my = heroPlannedHitPos.y;
            mz = heroPlannedHitPos.z;
          } else if (isLockedPostFission) {
            mx = pendingPostFissionTargetPos.x;
            my = pendingPostFissionTargetPos.y;
            mz = pendingPostFissionTargetPos.z;
          } else if (lockedSibPos) {
            mx = lockedSibPos.x;
            my = lockedSibPos.y;
            mz = lockedSibPos.z;
          } else {
            if (dtSim > 0) {
              h2oRecoilOffset[aIdx].addScaledVector(h2oRecoilVel[aIdx], dtSim);
              h2oRecoilVel[aIdx].multiplyScalar(damp);
              h2oRecoilOffset[aIdx].multiplyScalar(spring);
            }
            const jitter = singleMode ? 0.0 : 0.006;
            mx = s.r * Math.cos(s.ang) * scaleR + jitter * Math.sin(tBg * 1.25 + s.phase) + h2oRecoilOffset[aIdx].x;
            my = s.y * scaleH + jitter * Math.cos(tBg * 1.05 + s.phase * 1.3) + h2oRecoilOffset[aIdx].y;
            mz = s.r * Math.sin(s.ang) * scaleR + jitter * Math.sin(tBg * 1.15 + s.phase * 0.7) + h2oRecoilOffset[aIdx].z;
          }
          h2oLivePos[aIdx].set(mx, my, mz);

          dummy.position.set(mx, my, mz);
          const aCamDist = tmpCamLocal.distanceTo(dummy.position);
          const aNearFade = computeNearFade(
            aCamDist,
            isLockedActive || isLockedPostFission || lockedSibPos !== null,
          );
          const molScale = aNearFade <= 0.001 ? 0.0001 : speciesScale * bgScaleMod * aNearFade;
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(xsRadii.rOxygen * molScale);
          dummy.updateMatrix();
          ambientOxyInst.setMatrixAt(aIdx, dummy.matrix);

          const bondLen = (xsRadii.rOxygen + xsRadii.rHydrogen) * 0.92 * molScale;
          const hHalf = 0.912; // 104.5 gradi / 2
          const dxA = Math.cos(s.molAng - hHalf) * bondLen;
          const dzA = Math.sin(s.molAng - hHalf) * bondLen;
          const dyA = Math.sin(s.molAng) * 0.35 * bondLen;
          dummy.position.set(mx + dxA, my + dyA, mz + dzA);
          dummy.scale.setScalar(xsRadii.rHydrogen * molScale);
          dummy.updateMatrix();
          ambientHydInst.setMatrixAt(ambHydCount++, dummy.matrix);

          const dxB = Math.cos(s.molAng + hHalf) * bondLen;
          const dzB = Math.sin(s.molAng + hHalf) * bondLen;
          dummy.position.set(mx + dxB, my - dyA, mz + dzB);
          dummy.scale.setScalar(xsRadii.rHydrogen * molScale);
          dummy.updateMatrix();
          ambientHydInst.setMatrixAt(ambHydCount++, dummy.matrix);
        }
        ambientOxyInst.count = activeAmbientH2O;
        ambientOxyInst.visible = true;
        ambientOxyInst.instanceMatrix.needsUpdate = true;
        ambientHydInst.count = ambHydCount;
        ambientHydInst.visible = true;
        ambientHydInst.instanceMatrix.needsUpdate = true;
      } else {
        ambientOxyInst.visible = false;
        ambientHydInst.visible = false;
      }

      // 4) Prodotti di fissione persistenti: accumulo continuo (BOL->EOL) + plateau rapido Xe-135 (~40 h, T1/2=9.14 h)
      const stableWasteTarget = Math.max(
        0,
        Math.min(
          WASTE_BUF_MAX - liveWasteProducts.length,
          Math.round(Math.max(0, p.burnupProgress) * 30 * densityMul),
        ),
      );
      const xeWasteTarget = Math.max(
        0,
        Math.min(
          xeWasteBgSeeds.length,
          WASTE_BUF_MAX - liveWasteProducts.length - stableWasteTarget,
          Math.round(Math.min(1, Math.max(0, p.burnupProgress) / 0.02) * 3 * densityMul),
        ),
      );
      const totalWasteVisible = liveWasteProducts.length + stableWasteTarget + xeWasteTarget;
      if (showMicroBg && totalWasteVisible > 0) {
        let wIdx = 0;
        for (let lw = 0; lw < liveWasteProducts.length && wIdx < WASTE_BUF_MAX; lw++) {
          const item = liveWasteProducts[lw];
          const jitter = singleMode ? 0 : 0.006;
          const wx = item.nx * scaleR + jitter * Math.sin(tBg * 1.1 + item.phase);
          const wy = item.ny * scaleH + jitter * Math.cos(tBg * 0.9 + item.phase * 1.3);
          const wz = item.nz * scaleR + jitter * Math.sin(tBg * 1.0 + item.phase * 0.7);
          dummy.position.set(wx, wy, wz);
          const wCamDist = tmpCamLocal.distanceTo(dummy.position);
          const wNearFade = computeNearFade(wCamDist, false);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(wNearFade <= 0.001 ? 0.0001 : item.radiusScene * speciesScale * bgScaleMod * wNearFade);
          dummy.updateMatrix();
          wasteProdInst.setMatrixAt(wIdx, dummy.matrix);
          wasteProdInst.setColorAt(wIdx, item.color);
          wIdx++;
        }
        const pushSeedWaste = (bs: WasteSeed) => {
          if (wIdx >= WASTE_BUF_MAX) return;
          const jitter = singleMode ? 0 : 0.006;
          const bx = bs.r * Math.cos(bs.ang) * scaleR + jitter * Math.sin(tBg * 1.1 + bs.phase);
          const by = bs.y * scaleH + jitter * Math.cos(tBg * 0.9 + bs.phase * 1.3);
          const bz = bs.r * Math.sin(bs.ang) * scaleR + jitter * Math.sin(tBg * 1.0 + bs.phase * 0.7);
          dummy.position.set(bx, by, bz);
          const wCamDist = tmpCamLocal.distanceTo(dummy.position);
          const wNearFade = computeNearFade(wCamDist, false);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(wNearFade <= 0.001 ? 0.0001 : bs.radiusScene * speciesScale * bgScaleMod * wNearFade);
          dummy.updateMatrix();
          wasteProdInst.setMatrixAt(wIdx, dummy.matrix);
          tmpColor.set(bs.colorHex);
          wasteProdInst.setColorAt(wIdx, tmpColor);
          wIdx++;
        };
        for (let bg = 0; bg < stableWasteTarget && bg < stableWasteBgSeeds.length; bg++) {
          pushSeedWaste(stableWasteBgSeeds[bg]);
        }
        for (let xe = 0; xe < xeWasteTarget && xe < xeWasteBgSeeds.length; xe++) {
          pushSeedWaste(xeWasteBgSeeds[xe]);
        }
        wasteProdInst.count = wIdx;
        wasteProdInst.visible = wIdx > 0;
        wasteProdInst.instanceMatrix.needsUpdate = true;
        if (wasteProdInst.instanceColor) wasteProdInst.instanceColor.needsUpdate = true;
      } else {
        wasteProdInst.visible = false;
      }

      if (!swarmTargetsInitialized || (prevSingleMode && !singleMode)) {
        const startIdx = singleMode ? 1 : 0;
        for (let k = startIdx; k < NEUTRON_BUF_MAX; k++) {
          assignSwarmTarget(
            neutrons[k],
            currentTransport,
            activeAmbientH2O,
            activeFissile,
            activeBoron,
            vo.showBoron,
            true,
          );
        }
        swarmTargetsInitialized = true;
      }

      if (singleMode && heroFate === 'fission') {
        if (pendingPostFissionH2oIdx >= activeAmbientH2O) {
          pendingPostFissionH2oIdx = -1;
        }
        for (let d = 1; d < 3; d++) {
          if (pendingPostFissionSiblingH2o[d] >= activeAmbientH2O) {
            pendingPostFissionSiblingH2o[d] = -1;
          }
        }
      }
      const canHeroBoron = vo.showBoron && clampedBoron > 0.015 && activeBoron > 0;
      const canHeroFission = activeFissile > 0;
      if (singleMode && heroFate === null && !neutrons[0].isLeaking) {
        const invalidTarget =
          (heroTargetKind === 'h2o' && (heroTargetIdx < 0 || heroTargetIdx >= activeAmbientH2O)) ||
          (heroTargetKind === 'fissile' && (heroTargetIdx < 0 || heroTargetIdx >= activeFissile)) ||
          (heroTargetKind === 'boron' && (!vo.showBoron || heroTargetIdx < 0 || heroTargetIdx >= activeBoron));
        if (invalidTarget) {
          if (heroNextChannel === 'boron_capture' && !canHeroBoron) {
            heroNextChannel = rollHeroNextChannel(
              neutrons[0],
              clampedBoron,
              heroScenarioRef.current,
              canHeroBoron,
              canHeroFission,
            );
          }
          steerHeroToExistingTarget(
            neutrons[0],
            heroNextChannel,
            activeBoron,
            activeFissile,
            heroScenarioRef.current,
            vo.showBoron,
            scaleR,
            scaleH,
            activeAmbientH2O,
          );
        }
      }

      if ((singleMode && !prevSingleMode) || (singleMode && lastScenarioNonce !== heroScenarioResetNonceRef.current)) {
        lastScenarioNonce = heroScenarioResetNonceRef.current;
        heroFate = null;
        heroFateTimer = 0;
        heroNextOrigin = null;
        hasHeroExitPoint = false;
        hiddenFissileIdx = -1;
        hiddenBoronIdx = -1;
        pendingPostFissionH2oIdx = -1;
        pendingPostFissionSiblingH2o.fill(-1);
        heroScissionTriggered = false;
        lastHitH2oIdx = -1;
        heroFateRingMesh.visible = false;
        heroGlowOrbMesh.visible = false;
        heroTargetMesh.visible = false;
        heroTargetMesh.quaternion.identity();
        heroFrag1Mesh.visible = false;
        heroFrag2Mesh.visible = false;
        heroFragTrailInst.visible = false;
        heroDaughterInst.visible = false;
        heroDaughterTrailInst.visible = false;
        heroExitRingMesh.visible = false;
        liveSiblings.length = 0;
        siblingInst.visible = false;
        heroSnapBoost = 0.45;
        lastHudUpdateAt = 0;
        lastKinematicsSampleAt = 0;
        if (!simPausedRef.current) {
          const autoFateInit =
            heroScenarioRef.current === 'auto' ? pickNextAutoFate(canHeroBoron, canHeroFission) : null;
          const spawnHintInit: HeroScenario =
            heroScenarioRef.current === 'auto' && autoFateInit === 'leakage' ? 'leakage' : heroScenarioRef.current;
          resetNeutron(neutrons[0], scaleR, scaleH, undefined, true, spawnHintInit);
          heroNextChannel = rollHeroNextChannel(
            neutrons[0],
            clampedBoron,
            heroScenarioRef.current,
            canHeroBoron,
            canHeroFission,
          );
          steerHeroToExistingTarget(
            neutrons[0],
            heroNextChannel,
            activeBoron,
            activeFissile,
            heroScenarioRef.current,
            vo.showBoron,
            scaleR,
            scaleH,
            activeAmbientH2O,
          );
          sparks.length = 0;
        }
      }

      coreMesh.scale.set(scaleR, scaleH, scaleR);
      cutPlane1.scale.set(scaleR, scaleH, scaleR);
      cutPlane2.scale.set(scaleR, scaleH, scaleR);
      radialProfileLine.scale.set(scaleR, scaleH, scaleR);
      axialProfileLine.scale.set(scaleR, scaleH, scaleR);
      vesselMesh.scale.set(scaleR, scaleH, scaleR);
      glowMesh.scale.set(scaleR, scaleH, scaleR);
      topRing.scale.set(scaleR, scaleR, 1);
      topRing.position.y = 1.1 * scaleH;
      botRing.scale.set(scaleR, scaleR, 1);
      botRing.position.y = -1.1 * scaleH;
      gridHelper.position.y = -1.16 * scaleH;

      nozzles.forEach((n, idx) => {
        const ang = (idx * Math.PI * 2) / 3 + 0.4;
        n.position.set(Math.cos(ang) * 0.56 * scaleR, 1.1 * scaleH + 0.12, Math.sin(ang) * 0.56 * scaleR);
      });
      // Flussi traslucidi CVCS di estrazione chimica (attenuati allo zoom interno)
      cvcsPlumeMat.opacity = drainingActive
        ? (0.14 + 0.14 * clampedBoron) * Math.max(0.06, 1.0 - zoomFactor * 0.90)
        : 0.0;
      cvcsPlumes.forEach((plume, idx) => {
        const ang = (idx * Math.PI * 2) / 3 + 0.4;
        plume.position.set(Math.cos(ang) * 0.56 * scaleR, 0.52 * scaleH, Math.sin(ang) * 0.56 * scaleR);
        plume.scale.set(scaleR, scaleH, scaleR);
        plume.visible = vo.showBoron && drainingActive && cvcsPlumeMat.opacity > 0.015;
      });

      const isThermalAlert = p.thermalDeltaRho > 150;
      const baseHex = isThermalAlert ? '#FB7185' : p.cycle === 'U_Pu' ? '#22D3EE' : '#F59E0B';
      const hotHex = isThermalAlert ? '#FFE4E6' : p.cycle === 'U_Pu' ? '#ECFEFF' : '#FEF3C7';
      const edgeHex = p.cycle === 'U_Pu' ? '#082032' : '#261708';

      uniforms.uBaseColor.value.set(baseHex);
      uniforms.uHotColor.value.set(hotHex);
      uniforms.uEdgeColor.value.set(edgeHex);
      uniforms.uBurnup.value = p.burnupProgress;
      uniforms.uFissileRemaining.value = p.fissileRemaining;
      uniforms.uBoron.value = clampedBoron;
      rimLight.color.set(baseHex);
      profileLineMat.color.set(hotHex);

      const kEffVal = p.telemetryKeff ?? 1.0;
      const rhoExcessPcm = kEffVal > 1.0 ? ((kEffVal - 1.0) / kEffVal) * 1e5 : 0;
      const reactivityGlowBoost = 1.0 + Math.min(0.95, (rhoExcessPcm / 8000) * 0.72);
      const powerGlowBoost = Math.pow(Math.max(0.35, Math.min(2.4, p.powerDensityFactor)), 0.55);
      const rawGlowLevel = p.isSubcritical
        ? 0.16
        : Math.max(0.18, Math.min(2.55, effIntensity * reactivityGlowBoost * powerGlowBoost * 1.12));

      uniforms.uFluxIntensity.value = p.isSubcritical
        ? 0.25
        : Math.max(
            0.28,
            Math.min(2.35, effIntensity * (0.72 + 0.28 * reactivityGlowBoost) * Math.pow(powerGlowBoost, 0.5)),
          );
      uniforms.uTime.value = t;
      uniforms.uThermalShift.value = p.thermalDeltaRho !== 0 ? Math.sign(p.thermalDeltaRho) : 0.0;
      const autoOpacity = Math.max(0.05, Math.min(0.90, 0.90 - Math.pow(zoomFactor, 0.85) * 0.85));
      const baseEffOpacity = vo.coreOpacityOverride !== null ? vo.coreOpacityOverride : autoOpacity;
      const effOpacity = singleMode && vo.coreOpacityOverride === null ? Math.min(0.34, baseEffOpacity) : baseEffOpacity;
      uniforms.uCoreOpacity.value = effOpacity;
      fluxMat.depthWrite =
        singleMode && vo.coreOpacityOverride === null
          ? false
          : vo.coreOpacityOverride !== null
            ? effOpacity >= 0.65
            : zoomFactor < 0.35;
      const showCoreWalls = effOpacity > 0.02;
      const showCutPlanes = showCoreWalls && !(vo.coreOpacityOverride === null && zoomFactor > 0.78);
      coreMesh.visible = showCoreWalls;
      cutPlane1.visible = showCutPlanes;
      cutPlane2.visible = showCutPlanes;
      trailInst.visible = vo.showTrails;
      boronInst.visible = vo.showBoron;
      flashInst.visible = vo.showFissions && !singleMode;
      ringWaveInst.visible = vo.showFissions && !singleMode;
      radialProfileLine.visible = vo.showProfiles;
      axialProfileLine.visible = vo.showProfiles;

      const shellFade = Math.max(0, 1.0 - zoomFactor * 1.15);
      vesselMat.opacity = 0.09 * shellFade;
      vesselMesh.visible = shellFade > 0.01;
      rimLight.intensity = 0.42 + 0.65 * Math.min(2.2, rawGlowLevel);
      glowUniforms.uGlowColor.value.set(baseHex);
      glowUniforms.uIntensity.value = rawGlowLevel * shellFade;
      glowMesh.visible = shellFade > 0.01;
      glowUniforms.uTime.value = t;
      trailMat.opacity = Math.min(0.98, 0.90 + zoomFactor * 0.08);

      // Sciame Neutronico 3D in coordinate reali scalate (scaleR, scaleH):
      // volo libero esponenziale Beer-Lambert, scattering su 1H (mu_lab = sqrt(u)), cattura 10B, fuga al vuoto J_- = 0
      const activeNeutrons = Math.max(
        12,
        Math.min(NEUTRON_BUF_MAX, Math.round(vis.neutronCount * densityMul)),
      );
      const renderedNeutrons = singleMode ? 1 : activeNeutrons;
      neutronInst.count = renderedNeutrons;
      const speedMul = vis.thermalMultiplier;
      const segLen = 0.085 * Math.min(1.65, speedMul);
      const maxVisSeg = segLen * (2.4 + zoomFactor * 2.0);
      const heroMaxVisSeg = segLen * 5.8;
      const fadeWeights = [1.0, 0.74, 0.48, 0.26];
      let trailWriteIdx = 0;
      let heroVertexCount = 0;
      tmpThermalColor.set(SPECIES_COLORS_3D.neutronThermal);

      const emitKinematics = (eventMarker?: NeutronKinematicsSample['eventMarker']) => {
        const cb = onKinematicsSampleRef.current;
        if (!cb) return;
        const hero = neutrons[0];
        let fastCount = 0;
        let speedSum = 0;
        for (let k = 0; k < activeNeutrons; k++) {
          if (neutrons[k].isFast) fastCount++;
          speedSum += neutrons[k].speedKmS;
        }
        const swarmFastRatio = activeNeutrons > 0 ? fastCount / activeNeutrons : 0;
        const swarmMeanSpeedKmS = activeNeutrons > 0 ? speedSum / activeNeutrons : hero.speedKmS;

        let regime: NeutronKinematicsSample['regime'] = 'thermal';
        if (singleMode && heroFate === 'fission') regime = 'fission';
        else if (singleMode && heroFate === 'boron_capture') regime = 'boron';
        else if (singleMode && heroFate === 'parasitic_capture') regime = 'capture';
        else if ((singleMode && heroFate === 'leakage') || hero.isLeaking) regime = 'leakage';
        else if (hero.isFast && hero.collisions === 0) regime = 'fast';
        else if (hero.isFast) regime = 'slowing';
        else regime = 'thermal';

        cb({
          simTime: t,
          energyEv: hero.energyEv,
          speedKmS: hero.speedKmS,
          regime,
          eventMarker,
          isSingleMode: singleMode,
          swarmFastRatio,
          swarmMeanSpeedKmS,
          activeNeutronCount: activeNeutrons,
        });
      };

      const triggerHeroFission = (origin: THREE.Vector3) => {
        heroFate = 'fission';
        heroFateDuration = 1.35;
        heroFateTimer = 1.35;
        heroScissionTriggered = false;
        heroNextOrigin = heroNextOriginVec.copy(origin);
        heroFissionNu = samplePromptFissionNeutrons(p.cycle);
        heroFissionSplit = computeAsymmetricFissionSplit(p.cycle, heroFissionNu);
        sampleIsotropicDir(heroFragDir);
        pendingPostFissionSiblingH2o.fill(-1);

        // Scegli gia' ora la molecola H2O bersaglio lungo la traiettoria della figlia 0 cosi' non devia a mezz'aria
        let chosenH2o = -1;
        let bestH2oScore = Infinity;
        for (let j = 0; j < activeAmbientH2O; j++) {
          if (j === lastHitH2oIdx) continue;
          const d = origin.distanceTo(h2oLivePos[j]);
          if (d >= 0.26 && d <= 0.72) {
            const score = Math.abs(d - 0.38);
            if (score < bestH2oScore) {
              bestH2oScore = score;
              chosenH2o = j;
            }
          }
        }
        if (chosenH2o < 0) {
          for (let j = 0; j < activeAmbientH2O; j++) {
            if (j === lastHitH2oIdx) continue;
            const d = origin.distanceTo(h2oLivePos[j]);
            if (d > 0.14 && d < bestH2oScore) {
              bestH2oScore = d;
              chosenH2o = j;
            }
          }
        }
        if (chosenH2o >= 0) {
          pendingPostFissionH2oIdx = chosenH2o;
          pendingPostFissionTargetPos.copy(h2oLivePos[chosenH2o]);
          heroDaughterDirs[0].subVectors(pendingPostFissionTargetPos, origin).normalize();
          heroPostFissionTotalDist = origin.distanceTo(pendingPostFissionTargetPos);
          heroDaughter0Travel = Math.min(FAST_SPEED * 0.42, heroPostFissionTotalDist * 0.52);
        } else {
          pendingPostFissionH2oIdx = -1;
          sampleIsotropicDir(heroDaughterDirs[0]);
          heroPostFissionTotalDist = 99;
          heroDaughter0Travel = FAST_SPEED * 0.42;
        }

        // Pre-seleziona molecole H2O reali distinte per ciascun neutrone fratello d = 1..heroFissionNu-1 (zero gomito post-spawn)
        for (let d = 1; d < MAX_DAUGHTER_NEUTRONS; d++) {
          if (d >= heroFissionNu) {
            sampleIsotropicDir(heroDaughterDirs[d]);
            pendingPostFissionSiblingH2o[d] = -1;
            heroSiblingTravels[d] = FAST_SPEED * 0.42;
            continue;
          }
          let sibChosen = -1;
          let sibBestScore = Infinity;
          for (let pass = 0; pass < 2 && sibChosen < 0; pass++) {
            const dMinS = pass === 0 ? 0.24 : 0.14;
            const dMaxS = pass === 0 ? 0.78 : 0.96;
            const maxDot = pass === 0 ? 0.65 : 0.92;
            for (let j = 0; j < activeAmbientH2O; j++) {
              if (j === lastHitH2oIdx || j === chosenH2o) continue;
              if (pendingPostFissionSiblingH2o.some((idx, k) => k > 0 && k < d && idx === j)) continue;
              tmpCandDelta.subVectors(h2oLivePos[j], origin);
              const dist = tmpCandDelta.length();
              if (dist < dMinS || dist > dMaxS) continue;
              tmpDir.copy(tmpCandDelta).divideScalar(dist);
              if (tmpDir.dot(heroDaughterDirs[0]) > maxDot) continue;
              let tooCloseToSib = false;
              for (let prev = 1; prev < d; prev++) {
                if (tmpDir.dot(heroDaughterDirs[prev]) > maxDot) {
                  tooCloseToSib = true;
                  break;
                }
              }
              if (tooCloseToSib) continue;
              const score = Math.abs(dist - 0.40);
              if (score < sibBestScore) {
                sibBestScore = score;
                sibChosen = j;
              }
            }
          }
          if (sibChosen >= 0) {
            pendingPostFissionSiblingH2o[d] = sibChosen;
            pendingPostFissionSiblingPos[d].copy(h2oLivePos[sibChosen]);
            heroDaughterDirs[d].subVectors(pendingPostFissionSiblingPos[d], origin).normalize();
            const totalD = origin.distanceTo(pendingPostFissionSiblingPos[d]);
            heroSiblingTravels[d] = Math.min(FAST_SPEED * 0.42, totalD * 0.52);
          } else {
            pendingPostFissionSiblingH2o[d] = -1;
            sampleIsotropicDir(heroDaughterDirs[d]);
            if (heroDaughterDirs[d].dot(heroDaughterDirs[0]) > 0.65) {
              heroDaughterDirs[d].negate();
            }
            if (d === 2 && heroDaughterDirs[2].dot(heroDaughterDirs[0]) > 0.65) {
              heroDaughterDirs[2].crossVectors(heroDaughterDirs[0], heroFragDir).normalize();
            }
            heroSiblingTravels[d] = FAST_SPEED * 0.42;
          }
        }
        neutrons[0].lastEventType = 'fission';
        heroFateRingMat.color.set(hotHex);
        emitKinematics('fission');
      };

      for (let i = 0; i < activeNeutrons; i++) {
        const isHero = i === 0;
        const n = neutrons[i];

        if (isHero && singleMode && heroFate !== null) {
          if (!simPausedRef.current) {
            heroFateTimer -= dt * Math.max(0.22, Math.min(1.5, simSpeedRef.current));
          }
          if (heroFateTimer <= 0) {
            const wasFission = heroFate === 'fission';
            const fissionOrigin = heroNextOrigin ? heroNextOrigin.clone() : n.pos.clone();
            heroFate = null;
            heroScissionTriggered = false;
            hasHeroExitPoint = false;
            hiddenFissileIdx = -1;
            hiddenBoronIdx = -1;
            heroFateRingMesh.visible = false;
            heroGlowOrbMesh.visible = false;
            heroTargetMesh.visible = false;
            heroTargetMesh.quaternion.identity();
            heroFrag1Mesh.visible = false;
            heroFrag2Mesh.visible = false;
            heroFragTrailInst.visible = false;
            heroDaughterInst.visible = false;
            heroDaughterTrailInst.visible = false;
            heroExitRingMesh.visible = false;

            if (wasFission) {
              // Salva i due atomi di scarto reali nel nocciolo alle posizioni finali del rinculo
              const split = heroFissionSplit;
              const finalSep = 0.19;
              const sepH = finalSep * ((2.0 * split.lightA) / (split.lightA + split.heavyA));
              const sepL = finalSep * ((2.0 * split.heavyA) / (split.lightA + split.heavyA));
              const hPos = tmpBirthPos.copy(fissionOrigin).addScaledVector(heroFragDir, sepH);
              const invR = 1 / Math.max(scaleR, 1e-4);
              const invH = 1 / Math.max(scaleH, 1e-4);
              liveWasteProducts.push({
                nx: Math.max(-0.88, Math.min(0.88, hPos.x * invR)),
                ny: Math.max(-0.88, Math.min(0.88, hPos.y * invH)),
                nz: Math.max(-0.88, Math.min(0.88, hPos.z * invR)),
                phase: t * 1.3 + liveWasteProducts.length * 0.7,
                radiusScene: split.heavySceneR,
                color: new THREE.Color(split.heavyColorHex),
              });
              const lPos = tmpDaughterPos.copy(fissionOrigin).addScaledVector(heroFragDir, -sepL);
              liveWasteProducts.push({
                nx: Math.max(-0.88, Math.min(0.88, lPos.x * invR)),
                ny: Math.max(-0.88, Math.min(0.88, lPos.y * invH)),
                nz: Math.max(-0.88, Math.min(0.88, lPos.z * invR)),
                phase: t * 1.1 + liveWasteProducts.length * 0.9,
                radiusScene: split.lightSceneR,
                color: new THREE.Color(split.lightColorHex),
              });
              while (liveWasteProducts.length > WASTE_BUF_MAX) {
                liveWasteProducts.shift();
              }

              // Continuità rettilinea esatta: la figlia 0 prosegue lungo la STESSA semiretta verso la H2O gia' in rotta
              if (heroScenarioRef.current === 'auto') {
                pickNextAutoFate(canHeroBoron, canHeroFission);
              }
              const daughterTravel = heroDaughter0Travel;
              resetNeutron(n, scaleR, scaleH, fissionOrigin, true, heroScenarioRef.current);
              n.prevDir.copy(heroDaughterDirs[0]);
              n.vel.copy(heroDaughterDirs[0]).multiplyScalar(FAST_SPEED);
              n.pos.copy(fissionOrigin).addScaledVector(heroDaughterDirs[0], daughterTravel);
              n.historyPos[0].copy(fissionOrigin);
              n.historyFast[0] = 1.0;
              n.historyIsScatter[0] = 0;
              n.historyCount = 1;
              heroNextChannel = 'fast_h';
              if (pendingPostFissionH2oIdx >= 0) {
                heroTargetKind = 'h2o';
                heroTargetIdx = pendingPostFissionH2oIdx;
                heroPlannedHitPos.copy(pendingPostFissionTargetPos);
                n.distToScatter = Math.max(0.02, n.pos.distanceTo(heroPlannedHitPos));
              } else {
                heroTargetKind = 'none';
                heroTargetIdx = -1;
                n.distToScatter = 99;
              }
              pendingPostFissionH2oIdx = -1;

              for (let d = 1; d < heroFissionNu; d++) {
                const sib = createNeutronParticle(false);
                resetNeutron(sib, scaleR, scaleH, fissionOrigin, false);
                const sibTravel = heroSiblingTravels[d];
                sib.prevDir.copy(heroDaughterDirs[d]);
                sib.vel.copy(heroDaughterDirs[d]).multiplyScalar(FAST_SPEED);
                sib.pos.copy(fissionOrigin).addScaledVector(heroDaughterDirs[d], sibTravel);
                sib.historyPos[0].copy(fissionOrigin);
                sib.historyFast[0] = 1.0;
                sib.historyIsScatter[0] = 0;
                sib.historyCount = 1;
                sib.age = 0;
                sib.life = 2.6;
                sib.plannedChannel = 'fast_h';
                const sibH2o = pendingPostFissionSiblingH2o[d];
                if (sibH2o >= 0 && sibH2o < activeAmbientH2O) {
                  sib.targetKind = 'h2o';
                  sib.targetIdx = sibH2o;
                  tmpDir.subVectors(h2oLivePos[sibH2o], sib.pos);
                  const remDist = tmpDir.length();
                  if (remDist > 1e-5) {
                    sib.vel.copy(tmpDir).divideScalar(remDist).multiplyScalar(FAST_SPEED);
                  }
                  sib.distToScatter = Math.max(0.02, remDist);
                } else {
                  sib.targetKind = 'none';
                  sib.targetIdx = -1;
                  sib.distToScatter = 99;
                }
                liveSiblings.push(sib);
                while (liveSiblings.length > MAX_LIVE_SIBLINGS) {
                  liveSiblings.shift();
                }
              }
              pendingPostFissionSiblingH2o.fill(-1);
            } else {
              pendingPostFissionH2oIdx = -1;
              pendingPostFissionSiblingH2o.fill(-1);
              const nextAutoFate =
                heroScenarioRef.current === 'auto' ? pickNextAutoFate(canHeroBoron, canHeroFission) : null;
              const spawnHintNext: HeroScenario =
                heroScenarioRef.current === 'auto' && nextAutoFate === 'leakage' && !heroNextOrigin
                  ? 'leakage'
                  : heroScenarioRef.current;
              resetNeutron(n, scaleR, scaleH, heroNextOrigin ?? undefined, true, spawnHintNext);
              if (!heroNextOrigin) heroSnapBoost = 0.45;
              heroNextChannel = rollHeroNextChannel(
                n,
                clampedBoron,
                heroScenarioRef.current,
                canHeroBoron,
                canHeroFission,
              );
              steerHeroToExistingTarget(
                n,
                heroNextChannel,
                activeBoron,
                activeFissile,
                heroScenarioRef.current,
                vo.showBoron,
                scaleR,
                scaleH,
                activeAmbientH2O,
              );
            }
            heroNextOrigin = null;
            lastHudUpdateAt = 0;
            emitKinematics('birth');
          }
        } else {
          const stepDt = dtSim * speedMul;
          const stepDist = n.speed * stepDt;
          n.age += stepDt;

          // Volo rigorosamente rettilineo lungo n.vel costante (nessuna deviazione in volo verso bersagli mobili)
          if (isHero && singleMode && !n.isLeaking && heroTargetKind !== 'none' && stepDist >= n.distToScatter) {
            const exactDt = Math.max(0, n.distToScatter) / Math.max(n.speed, 1e-6);
            n.pos.addScaledVector(n.vel, exactDt);
            n.distToScatter = 0;
          } else if (!(isHero && singleMode) && !n.isLeaking && n.targetKind !== 'none' && stepDist >= n.distToScatter) {
            if (n.targetKind === 'h2o' && n.targetIdx >= 0 && n.targetIdx < activeAmbientH2O) {
              n.pos.copy(h2oLivePos[n.targetIdx]);
            } else if (n.targetKind === 'fissile' && n.targetIdx >= 0 && n.targetIdx < activeFissile) {
              n.pos.copy(fissileLivePos[n.targetIdx]);
            } else if (n.targetKind === 'boron' && n.targetIdx >= 0 && n.targetIdx < activeBoron) {
              n.pos.copy(boronLivePos[n.targetIdx]);
            } else {
              const exactDt = Math.max(0, n.distToScatter) / Math.max(n.speed, 1e-6);
              n.pos.addScaledVector(n.vel, exactDt);
            }
            n.distToScatter = 0;
          } else {
            n.distToScatter -= stepDist;
            n.pos.addScaledVector(n.vel, stepDt);
          }

          let rWorld = Math.hypot(n.pos.x, n.pos.z);
          let crossedBoundary = rWorld > scaleR || Math.abs(n.pos.y) > scaleH;

          // Condizione al contorno di vuoto pulita (J_- = 0): oltre il bordo il neutrone fugge senza rimbalzare
          if (crossedBoundary && !n.isLeaking) {
            n.isLeaking = true;
            if (isHero && singleMode) {
              if (rWorld > scaleR && rWorld > 1e-5) {
                const nx = n.pos.x / rWorld;
                const nz = n.pos.z / rWorld;
                heroExitPoint.set(nx * scaleR, Math.max(-scaleH, Math.min(scaleH, n.pos.y)), nz * scaleR);
                heroExitNormal.set(nx, 0, nz);
              } else {
                const sy = Math.sign(n.pos.y) || 1;
                heroExitPoint.set(n.pos.x, sy * scaleH, n.pos.z);
                heroExitNormal.set(0, sy, 0);
              }
              hasHeroExitPoint = true;
              n.lastEventType = 'leakage';
              triggerViewportFlash('leakage', p.cycle);
              triggerHeroHudPulse('leakage', p.cycle);
              heroEventSeq += 1;
              heroLastEventKind = 'leakage';
              emitKinematics('leakage');
              lastHudUpdateAt = 0;
            }
          }

          let respawned = false;
          // Urto dentro il nocciolo secondo cammino libero esponenziale
          if (!n.isLeaking && n.distToScatter <= 0) {
            const preFastFrac = Math.max(0.0, Math.min(1.0, (n.speed - currentThermalSpeed) / (FAST_SPEED - currentThermalSpeed)));
            const histCap = n.historyPos.length;
            for (let h = histCap - 1; h > 0; h--) {
              n.historyPos[h].copy(n.historyPos[h - 1]);
              n.historyFast[h] = n.historyFast[h - 1];
              n.historyIsScatter[h] = n.historyIsScatter[h - 1];
            }
            n.historyPos[0].copy(n.pos);
            n.historyFast[0] = preFastFrac;
            n.historyIsScatter[0] = 1;
            n.historyCount = Math.min(histCap, n.historyCount + 1);

            const curLen = n.vel.length() || 1.0;
            n.prevDir.copy(n.vel).divideScalar(curLen);
            n.hasScattered = true;
            n.collisions += 1;

            if (n.isFast) {
              tmpPreVel.copy(n.vel);
              const preSpeed = n.speed;
              const preEnergyEv = n.energyEv;
              const hitKind = heroTargetKind;
              const hitIdx = heroTargetIdx;
              const hitH2oIdx = isHero && singleMode ? (hitKind === 'h2o' ? hitIdx : -1) : (n.targetKind === 'h2o' ? n.targetIdx : -1);
              if (isHero) emitKinematics();

              const willThermalize = n.fastCollisionsLeft <= 1;
              n.fastCollisionsLeft = Math.max(0, n.fastCollisionsLeft - 1);

              // Cattura risonante nel fertile durante il rallentamento (1 - p): mantiene il bilancio visivo realistico
              // (~41% fissioni, ~56-57% catture totali, ~2-3% fughe) nello sciame 3D
              if (
                willThermalize &&
                !(isHero && singleMode) &&
                currentTerminalWeights.swarmResonanceCaptureProb > 0 &&
                Math.random() < currentTerminalWeights.swarmResonanceCaptureProb
              ) {
                if (hitH2oIdx >= 0 && hitH2oIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(hitH2oIdx, tmpPreVel, ZERO_VEC);
                }
                if (!singleMode) pushSpark(n.pos, '#94A3B8', 0.28);
                if (isHero) emitKinematics('capture');
                resetNeutron(n, scaleR, scaleH, undefined, isHero, undefined, leakSpawnProb, radialShare);
                assignSwarmTarget(
                  n,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  true,
                );
                if (isHero) emitKinematics('birth');
                respawned = true;
              } else {
              if (willThermalize || n.fastCollisionsLeft <= 0) {
                // Aggiorna lo stato termico PRIMA di scegliere canale e bersaglio successivo (usa mfpThermal e canali JANIS)
                n.isFast = false;
                n.fastCollisionsLeft = 0;
              }
              if (isHero && singleMode) {
                if (hitH2oIdx >= 0 && hitH2oIdx < activeAmbientH2O) {
                  lastHitH2oIdx = hitH2oIdx;
                }
                heroNextChannel = rollHeroNextChannel(
                  n,
                  clampedBoron,
                  heroScenarioRef.current,
                  canHeroBoron,
                  canHeroFission,
                );
                steerHeroToExistingTarget(
                  n,
                  heroNextChannel,
                  activeBoron,
                  activeFissile,
                  heroScenarioRef.current,
                  vo.showBoron,
                  scaleR,
                  scaleH,
                  activeAmbientH2O,
                );
              } else {
                if (hitH2oIdx >= 0 && hitH2oIdx < activeAmbientH2O) {
                  n.lastHitH2oIdx = hitH2oIdx;
                }
                assignSwarmTarget(
                  n,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  false,
                );
              }

              const outLen = n.vel.length() || 1.0;
              tmpDir.copy(n.vel).divideScalar(outLen);
              const muActual = Math.max(0, Math.min(1, n.prevDir.dot(tmpDir)));
              const thermalTargetSpeed = isHero ? currentThermalSpeed : currentThermalSpeed * 0.68;
              const drop = 0.24 + 0.32 * (1.0 - muActual);
              let nextSpeed = Math.max(thermalTargetSpeed, preSpeed - (preSpeed - thermalTargetSpeed) * drop);
              if (n.isFast && isHero && singleMode) {
                nextSpeed = Math.max(nextSpeed, thermalTargetSpeed * 1.55);
              }
              if (!n.isFast || nextSpeed <= thermalTargetSpeed + 0.04) {
                n.isFast = false;
                nextSpeed = thermalTargetSpeed;
                n.fastCollisionsLeft = 0;
              }
              n.speed = nextSpeed;
              n.vel.copy(tmpDir).multiplyScalar(nextSpeed);
              n.lastEventType = 'fast_h';
              n.lastMuLab = muActual;
              n.energyEv = n.isFast
                ? computeNeutronEnergyAfterFastStep(preEnergyEv, muActual, n.fastCollisionsLeft)
                : NEUTRON_THERMAL_ENERGY_EV * (currentTransport.tempK / 573.15);
              n.speedKmS = neutronSpeedKmSFromEnergyEv(n.energyEv);

              if (hitH2oIdx >= 0 && hitH2oIdx < activeAmbientH2O) {
                applyH2oMomentumRecoil(hitH2oIdx, tmpPreVel, n.vel);
              }
              if ((singleMode && isHero) || (!singleMode && Math.random() < 0.55)) {
                pushSpark(n.pos, '#E0F2FE', 0.24);
              }
              if (n.targetKind === 'none' && !(isHero && singleMode)) {
                n.distToScatter = 99;
              } else if (isHero && singleMode && heroTargetKind === 'none') {
                n.distToScatter = 99;
              }

              if (isHero && singleMode) {
                lastHudUpdateAt = 0;
                triggerCamShake(0.011, 0.13, 110, 0);
                triggerHeroHudPulse('scatter', p.cycle);
                heroEventSeq += 1;
                heroLastEventKind = 'scatter';
                emitKinematics('scatter');
              } else if (isHero) {
                emitKinematics('scatter');
              }
              }
            } else if (isHero && singleMode) {
              tmpPreVel.copy(n.vel);
              const hitKind = heroTargetKind;
              const hitIdx = heroTargetIdx;
              const activeScen =
                heroScenarioRef.current === 'boron' && clampedBoron <= 0.015 ? 'auto' : heroScenarioRef.current;

              if (heroNextChannel === 'fission') {
                hiddenFissileIdx = hitKind === 'fissile' ? hitIdx : -1;
                heroTargetKind = 'none';
                heroTargetIdx = -1;
                triggerHeroFission(n.pos);
                lastHudUpdateAt = 0;
                respawned = true;
              } else if (heroNextChannel === 'boron_capture') {
                hiddenBoronIdx = hitKind === 'boron' ? hitIdx : -1;
                heroTargetKind = 'none';
                heroTargetIdx = -1;
                heroFate = 'boron_capture';
                heroFateDuration = 0.88;
                heroFateTimer = 0.88;
                heroNextOrigin = null;
                n.lastEventType = 'boron_capture';
                heroFateRingMat.color.set('#A78BFA');
                pushSpark(n.pos, '#A78BFA', 0.48);
                triggerCamShake(0.017, 0.22, 42, 0.003);
                triggerViewportFlash('boron', p.cycle);
                triggerHeroHudPulse('boron', p.cycle);
                heroEventSeq += 1;
                heroLastEventKind = 'boron';
                emitKinematics('boron');
                lastHudUpdateAt = 0;
                respawned = true;
              } else if (heroNextChannel === 'parasitic_capture') {
                if (hitKind === 'h2o' && hitIdx >= 0 && hitIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(hitIdx, tmpPreVel, ZERO_VEC);
                  lastHitH2oIdx = hitIdx;
                }
                heroTargetKind = 'none';
                heroTargetIdx = -1;
                heroFate = 'parasitic_capture';
                heroFateDuration = 0.82;
                heroFateTimer = 0.82;
                heroNextOrigin = null;
                n.lastEventType = 'parasitic_capture';
                heroFateRingMat.color.set('#94A3B8');
                pushSpark(n.pos, '#94A3B8', 0.40);
                triggerViewportFlash('capture', p.cycle);
                triggerHeroHudPulse('capture', p.cycle);
                heroEventSeq += 1;
                heroLastEventKind = 'capture';
                emitKinematics('capture');
                lastHudUpdateAt = 0;
                respawned = true;
              } else if (activeScen === 'leakage' || heroNextChannel === 'leakage') {
                if (hitKind === 'h2o' && hitIdx >= 0) {
                  lastHitH2oIdx = hitIdx;
                }
                heroTargetKind = 'none';
                heroTargetIdx = -1;
                const rad = Math.hypot(n.pos.x, n.pos.z);
                const radDist = Math.max(0.01, scaleR - rad);
                const axDist = Math.max(0.01, scaleH - Math.abs(n.pos.y));
                if (axDist < radDist * 0.85 && Math.abs(n.pos.y) > 0.08 * scaleH) {
                  const sy = Math.sign(n.pos.y) || 1;
                  tmpDir
                    .set((n.pos.x / Math.max(scaleR, 0.2)) * 0.35, sy, (n.pos.z / Math.max(scaleR, 0.2)) * 0.35)
                    .normalize();
                } else {
                  const safeRad = rad > 1e-4 ? rad : 1.0;
                  const rxDir = rad > 1e-4 ? n.pos.x / safeRad : 1.0;
                  const rzDir = rad > 1e-4 ? n.pos.z / safeRad : 0.0;
                  tmpDir.set(rxDir, (n.pos.y / Math.max(scaleH, 0.2)) * 0.28, rzDir).normalize();
                }
                n.speed = currentThermalSpeed;
                n.energyEv = NEUTRON_THERMAL_ENERGY_EV * (currentTransport.tempK / 573.15) * (0.86 + Math.random() * 0.28);
                n.speedKmS = neutronSpeedKmSFromEnergyEv(n.energyEv);
                n.vel.copy(tmpDir).multiplyScalar(currentThermalSpeed);
                n.lastEventType = 'thermal_scatter';
                n.distToScatter = 99;
                heroNextChannel = 'leakage';
                if (hitKind === 'h2o' && hitIdx >= 0 && hitIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(hitIdx, tmpPreVel, n.vel);
                }
                triggerHeroHudPulse('scatter', p.cycle);
                heroEventSeq += 1;
                heroLastEventKind = 'scatter';
                emitKinematics('scatter');
                lastHudUpdateAt = 0;
              } else {
                if (hitKind === 'h2o' && hitIdx >= 0) {
                  lastHitH2oIdx = hitIdx;
                }
                sampleIsotropicDir(tmpDir);
                n.speed = currentThermalSpeed;
                n.energyEv = NEUTRON_THERMAL_ENERGY_EV * (currentTransport.tempK / 573.15) * (0.84 + Math.random() * 0.32);
                n.speedKmS = neutronSpeedKmSFromEnergyEv(n.energyEv);
                n.vel.copy(tmpDir).multiplyScalar(currentThermalSpeed);
                n.lastEventType = 'thermal_scatter';
                n.distToScatter = sampleExpFreeFlight(currentMfpThermal);
                heroNextChannel = rollHeroNextChannel(
                  n,
                  clampedBoron,
                  heroScenarioRef.current,
                  canHeroBoron,
                  canHeroFission,
                );
                steerHeroToExistingTarget(
                  n,
                  heroNextChannel,
                  activeBoron,
                  activeFissile,
                  heroScenarioRef.current,
                  vo.showBoron,
                  scaleR,
                  scaleH,
                  activeAmbientH2O,
                );
                if (hitKind === 'h2o' && hitIdx >= 0 && hitIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(hitIdx, tmpPreVel, n.vel);
                }
                triggerHeroHudPulse('scatter', p.cycle);
                heroEventSeq += 1;
                heroLastEventKind = 'scatter';
                emitKinematics('scatter');
                lastHudUpdateAt = 0;
              }
            } else {
              // Neutrone termico sciame: canale pianificato lungo target-to-target con probabilita' JANIS (Sigma_x / Sigma_t)
              tmpPreVel.copy(n.vel);
              const ch = n.plannedChannel;
              if (ch === 'boron_capture') {
                if (n.targetKind === 'boron' && n.targetIdx >= 0 && n.targetIdx < activeBoron) {
                  boronFlash[n.targetIdx] = 1.0;
                }
                if (!singleMode) pushSpark(n.pos, '#A78BFA', 0.32);
                if (isHero) emitKinematics('boron');
                resetNeutron(n, scaleR, scaleH, undefined, isHero, undefined, leakSpawnProb, radialShare);
                assignSwarmTarget(
                  n,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  true,
                );
                if (isHero) emitKinematics('birth');
                respawned = true;
              } else if (ch === 'fission') {
                if (n.targetKind === 'fissile' && n.targetIdx >= 0 && n.targetIdx < activeFissile) {
                  fissileFlash[n.targetIdx] = 1.0;
                }
                tmpBirthPos.copy(n.pos);
                if (!singleMode) {
                  pushSpark(tmpBirthPos, hotHex, 0.22);
                  // Aggiorna uno slot lampo al sito reale di fissione dello sciame
                  let maxAgeIdx = 0;
                  for (let fi = 1; fi < vis.fissionRateCount; fi++) {
                    if (flashes[fi].age > flashes[maxAgeIdx].age) maxAgeIdx = fi;
                  }
                  const fSlot = flashes[maxAgeIdx];
                  if (fSlot) {
                    fSlot.pos.set(
                      tmpBirthPos.x / Math.max(scaleR, 1e-4),
                      tmpBirthPos.y / Math.max(scaleH, 1e-4),
                      tmpBirthPos.z / Math.max(scaleR, 1e-4),
                    );
                    fSlot.age = 0.02;
                  }
                }
                if (isHero) emitKinematics('fission');
                resetNeutron(n, scaleR, scaleH, tmpBirthPos, isHero);
                assignSwarmTarget(
                  n,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  true,
                );
                if (isHero) emitKinematics('birth');
                respawned = true;
              } else if (ch === 'parasitic_capture') {
                if (n.targetKind === 'h2o' && n.targetIdx >= 0 && n.targetIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(n.targetIdx, tmpPreVel, ZERO_VEC);
                }
                if (!singleMode) pushSpark(n.pos, '#94A3B8', 0.28);
                if (isHero) emitKinematics('capture');
                resetNeutron(n, scaleR, scaleH, undefined, isHero, undefined, leakSpawnProb, radialShare);
                assignSwarmTarget(
                  n,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  true,
                );
                if (isHero) emitKinematics('birth');
                respawned = true;
              } else {
                const hitH2oIdx = n.targetKind === 'h2o' ? n.targetIdx : -1;
                if (hitH2oIdx >= 0 && hitH2oIdx < activeAmbientH2O) {
                  n.lastHitH2oIdx = hitH2oIdx;
                }
                const thermalTargetSpeed = isHero ? currentThermalSpeed : currentThermalSpeed * 0.68;
                n.speed = thermalTargetSpeed;
                n.energyEv = NEUTRON_THERMAL_ENERGY_EV * (currentTransport.tempK / 573.15) * (0.84 + Math.random() * 0.32);
                n.speedKmS = neutronSpeedKmSFromEnergyEv(n.energyEv);
                assignSwarmTarget(
                  n,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  false,
                );
                if (hitH2oIdx >= 0 && hitH2oIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(hitH2oIdx, tmpPreVel, n.vel);
                }
                if (isHero) emitKinematics('scatter');
              }
            }
          }

          if (!respawned) {
            rWorld = Math.hypot(n.pos.x, n.pos.z);
            crossedBoundary = rWorld > scaleR || Math.abs(n.pos.y) > scaleH;
            if (crossedBoundary && !n.isLeaking) {
              n.isLeaking = true;
              if (isHero && singleMode) {
                if (rWorld > scaleR && rWorld > 1e-5) {
                  const nx = n.pos.x / rWorld;
                  const nz = n.pos.z / rWorld;
                  heroExitPoint.set(nx * scaleR, Math.max(-scaleH, Math.min(scaleH, n.pos.y)), nz * scaleR);
                  heroExitNormal.set(nx, 0, nz);
                } else {
                  const sy = Math.sign(n.pos.y) || 1;
                  heroExitPoint.set(n.pos.x, sy * scaleH, n.pos.z);
                  heroExitNormal.set(0, sy, 0);
                }
                hasHeroExitPoint = true;
                n.lastEventType = 'leakage';
                triggerViewportFlash('leakage', p.cycle);
                triggerHeroHudPulse('leakage', p.cycle);
                heroEventSeq += 1;
                heroLastEventKind = 'leakage';
                emitKinematics('leakage');
                lastHudUpdateAt = 0;
              } else if (isHero) {
                emitKinematics('leakage');
              }
            }
            const escapedEdge = rWorld > scaleR + 0.34 || Math.abs(n.pos.y) > scaleH + 0.30;

            if (isHero && singleMode) {
              if (escapedEdge) {
                heroFate = 'leakage';
                heroFateDuration = 0.70;
                heroFateTimer = 0.70;
                heroNextOrigin = null;
                n.lastEventType = 'leakage';
                heroFateRingMat.color.set('#FB7185');
                pushSpark(n.pos, '#FB7185', 0.45);
                emitKinematics('leakage');
                lastHudUpdateAt = 0;
              }
            } else if (n.age >= n.life || escapedEdge) {
              resetNeutron(n, scaleR, scaleH, undefined, isHero, undefined, leakSpawnProb, radialShare);
              assignSwarmTarget(
                n,
                currentTransport,
                activeAmbientH2O,
                activeFissile,
                activeBoron,
                vo.showBoron,
                true,
              );
              if (isHero) emitKinematics('birth');
            }
          }
        }

        if (i >= renderedNeutrons) continue;

        const cur = neutrons[i];
        const px = cur.pos.x;
        const py = cur.pos.y;
        const pz = cur.pos.z;
        const curR = Math.hypot(px, pz);
        const overshoot = Math.max(0.0, Math.max(curR - scaleR, Math.abs(py) - scaleH));
        const fade = cur.isLeaking ? Math.max(0.18, 1.0 - overshoot * 2.5) : 1.0;
        const fastFrac = Math.max(0.0, Math.min(1.0, (cur.speed - currentThermalSpeed) / (FAST_SPEED - currentThermalSpeed)));

        const camDist = tmpCamLocal.distanceTo(cur.pos);
        const nearFade = computeNearFade(camDist, isHero && singleMode);

        dummy.position.set(px, py, pz);
        dummy.rotation.set(0, 0, 0);
        const hideDuringScission =
          singleMode &&
          isHero &&
          heroFate === 'fission' &&
          1 - heroFateTimer / Math.max(heroFateDuration, 0.05) >= 0.24;
        const size = hideDuringScission
          ? 0.0001
          : xsRadii.rNeutron *
            fade *
            nearFade *
            speciesScale *
            (singleMode ? 1.15 : 1.0);
        dummy.scale.setScalar(size);
        dummy.updateMatrix();
        neutronInst.setMatrixAt(i, dummy.matrix);

        if (singleMode && isHero && heroFate !== null) {
          tmpColor.set(
            heroFate === 'boron_capture'
              ? '#A78BFA'
              : heroFate === 'fission'
                ? hotHex
                : heroFate === 'parasitic_capture'
                  ? '#94A3B8'
                  : '#FB7185',
          );
        } else if (cur.isLeaking) {
          tmpColor.set('#FB7185');
        } else {
          tmpColor.copy(tmpThermalColor).lerp(tmpFastColor, fastFrac);
        }
        neutronInst.setColorAt(i, tmpColor);

        // Polilinea multi-urto 3D (fino a 12 segmenti su i=0 in modalita' 1n, altrimenti 4)
        let ax = px;
        let ay = py;
        let az = pz;
        let clampedReached = false;
        const segLimit = singleMode ? HERO_TRAIL_SEGS : TRAIL_SEGS;
        const segMaxLen = singleMode ? heroMaxVisSeg : maxVisSeg;
        const segRadScale = trailRadiusScale * (singleMode ? 1.25 : 1.0);

        for (let seg = 0; seg < segLimit; seg++) {
          if (clampedReached || seg >= cur.historyCount) break;

          const targetPt = cur.historyPos[seg];
          let bx = targetPt.x;
          let by = targetPt.y;
          let bz = targetPt.z;
          tmpSegDelta.set(ax - bx, ay - by, az - bz);
          const segDist = tmpSegDelta.length();

          if (seg === 0 && segDist < 1e-4) {
            const vLen = cur.vel.length() || 1.0;
            bx = ax - (cur.vel.x / vLen) * segLen * 0.45;
            by = ay - (cur.vel.y / vLen) * segLen * 0.45;
            bz = az - (cur.vel.z / vLen) * segLen * 0.45;
          } else if (segDist > segMaxLen && segDist > 1e-6) {
            const clampScale = segMaxLen / segDist;
            bx = ax - tmpSegDelta.x * clampScale;
            by = ay - tmpSegDelta.y * clampScale;
            bz = az - tmpSegDelta.z * clampScale;
            clampedReached = true;
          }

          tmpSegDelta.set(ax - bx, ay - by, az - bz);
          const finalLen = tmpSegDelta.length();
          if (finalLen >= 1e-4 && trailWriteIdx < MAX_TRAIL_INSTANCES) {
            tmpSegMid.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
            const segCamDist = tmpCamLocal.distanceTo(tmpSegMid);
            const segNearFade = segCamDist < 0.32 ? Math.max(0.0, (segCamDist - 0.14) / 0.18) : 1.0;
            if (segNearFade > 0.02) {
              tmpSegDir.copy(tmpSegDelta).divideScalar(finalLen);
              if (tmpSegDir.y < -0.9999) {
                tmpSegQuat.setFromAxisAngle(X_AXIS, Math.PI);
              } else {
                tmpSegQuat.setFromUnitVectors(UP_AXIS, tmpSegDir);
              }
              tmpSegScale.set(segRadScale * segNearFade, finalLen, segRadScale * segNearFade);
              tmpSegMatrix.compose(tmpSegMid, tmpSegQuat, tmpSegScale);
              trailInst.setMatrixAt(trailWriteIdx, tmpSegMatrix);

              if (cur.isLeaking) {
                tmpSegColor.set('#FB7185');
              } else {
                const segFast = seg === 0 ? fastFrac : cur.historyFast[seg - 1];
                tmpSegColor.copy(tmpThermalColor).lerp(tmpFastColor, segFast);
              }
              const weight = singleMode ? 1.0 - (seg / HERO_TRAIL_SEGS) * 0.62 : fadeWeights[seg];
              tmpSegColor.multiplyScalar(weight * fade * segNearFade);
              trailInst.setColorAt(trailWriteIdx, tmpSegColor);
              trailWriteIdx++;
            }
          }

          ax = bx;
          ay = by;
          az = bz;
        }

        if (singleMode && isHero) {
          const vLim = Math.min(HERO_TRAIL_SEGS, cur.historyCount);
          for (let v = 0; v < vLim; v++) {
            const vp = cur.historyPos[v];
            const vCamDist = tmpCamLocal.distanceTo(vp);
            const vNearFade = vCamDist < 0.32 ? Math.max(0.0, (vCamDist - 0.14) / 0.18) : 1.0;
            if (vNearFade <= 0.02) continue;
            dummy.position.copy(vp);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(neutronZoomScale * 0.85 * vNearFade);
            dummy.updateMatrix();
            heroVertexInst.setMatrixAt(heroVertexCount, dummy.matrix);
            if (cur.isLeaking && v === 0) {
              tmpSegColor.set('#FB7185');
            } else {
              tmpSegColor.copy(tmpThermalColor).lerp(tmpFastColor, cur.historyFast[v]);
            }
            tmpSegColor.multiplyScalar((1.0 - (v / HERO_TRAIL_SEGS) * 0.55) * vNearFade);
            heroVertexInst.setColorAt(heroVertexCount, tmpSegColor);
            heroVertexCount++;
          }
        }
      }
      trailInst.count = trailWriteIdx;
      trailInst.instanceMatrix.needsUpdate = true;
      if (trailInst.instanceColor) trailInst.instanceColor.needsUpdate = true;
      neutronInst.instanceMatrix.needsUpdate = true;
      if (neutronInst.instanceColor) neutronInst.instanceColor.needsUpdate = true;
      heroVertexInst.count = heroVertexCount;
      heroVertexInst.visible = singleMode && vo.showTrails && heroVertexCount > 0;
      if (heroVertexCount > 0) {
        heroVertexInst.instanceMatrix.needsUpdate = true;
        if (heroVertexInst.instanceColor) heroVertexInst.instanceColor.needsUpdate = true;
      }

      const writeSegToInst = (
        inst: THREE.InstancedMesh,
        idx: number,
        a: THREE.Vector3,
        b: THREE.Vector3,
        rad: number,
        col: THREE.Color,
      ) => {
        tmpSegDelta.subVectors(a, b);
        const len = tmpSegDelta.length();
        if (len < 1e-4) {
          tmpSegScale.set(0.0001, 0.0001, 0.0001);
          tmpSegMatrix.compose(a, tmpSegQuat.identity(), tmpSegScale);
          inst.setMatrixAt(idx, tmpSegMatrix);
          return false;
        }
        tmpSegMid.addVectors(a, b).multiplyScalar(0.5);
        tmpSegDir.copy(tmpSegDelta).divideScalar(len);
        if (tmpSegDir.y < -0.9999) {
          tmpSegQuat.setFromAxisAngle(X_AXIS, Math.PI);
        } else {
          tmpSegQuat.setFromUnitVectors(UP_AXIS, tmpSegDir);
        }
        tmpSegScale.set(rad, len, rad);
        tmpSegMatrix.compose(tmpSegMid, tmpSegQuat, tmpSegScale);
        inst.setMatrixAt(idx, tmpSegMatrix);
        inst.setColorAt(idx, col);
        return true;
      };

      if (singleMode) {
        const hero = neutrons[0];
        const heroFastFrac = Math.max(0.0, Math.min(1.0, (hero.speed - currentThermalSpeed) / (FAST_SPEED - currentThermalSpeed)));
        const heroCamDist = tmpCamLocal.distanceTo(hero.pos);
        const heroNearFade = heroCamDist < 0.16 ? Math.max(0.0, (heroCamDist - 0.06) / 0.10) : 1.0;
        const pulse = 1.0 + 0.14 * Math.sin(t * 7.0);
        const heroProg =
          heroFate !== null ? Math.max(0, Math.min(1, 1 - heroFateTimer / Math.max(heroFateDuration, 0.05))) : 0;
        const hideHeroHalo = heroFate === 'fission' && heroProg >= 0.24;
        heroHaloMesh.visible = heroNearFade > 0.05 && !hideHeroHalo;
        heroHaloMesh.position.copy(hero.pos);
        heroHaloMesh.lookAt(tmpCamLocal);
        heroHaloMesh.scale.setScalar(neutronZoomScale * pulse * heroNearFade);
        if (heroFate !== null) {
          heroHaloMat.color.set(
            heroFate === 'boron_capture'
              ? '#A78BFA'
              : heroFate === 'fission'
                ? hotHex
                : heroFate === 'parasitic_capture'
                  ? '#94A3B8'
                  : '#FB7185',
          );
        } else if (hero.isLeaking) {
          heroHaloMat.color.set('#FB7185');
        } else {
          heroHaloMat.color.copy(tmpThermalColor).lerp(tmpFastColor, heroFastFrac);
        }
        heroHaloMat.opacity = 0.65 * heroNearFade;

        if (hasHeroExitPoint) {
          heroExitRingMesh.visible = true;
          heroExitRingMesh.position.copy(heroExitPoint);
          heroExitLookAt.copy(heroExitPoint).add(heroExitNormal);
          heroExitRingMesh.lookAt(heroExitLookAt);
          heroExitRingMesh.scale.setScalar((1.0 + 0.14 * Math.sin(t * 8.0)) * neutronZoomScale);
        } else {
          heroExitRingMesh.visible = false;
        }

        if (heroFate !== null) {
          const prog = heroProg;

          if (heroFate === 'boron_capture' || heroFate === 'parasitic_capture') {
            heroFateRingMesh.visible = heroNearFade > 0.05;
            heroFateRingMesh.position.copy(hero.pos);
            heroFateRingMesh.lookAt(tmpCamLocal);
            const ringScale =
              heroFate === 'boron_capture'
                ? Math.max(0.45, 3.2 - prog * 2.75)
                : Math.max(0.45, 2.8 - prog * 2.35);
            heroFateRingMat.color.set(heroFate === 'boron_capture' ? '#A78BFA' : '#94A3B8');
            heroFateRingMesh.scale.setScalar(ringScale * neutronZoomScale * heroNearFade);
            heroFateRingMat.opacity = 0.88 * (1.0 - prog * 0.72) * heroNearFade;

            const orbBaseR = heroFate === 'boron_capture' ? xsRadii.rBoron : xsRadii.rOxygen;
            const orbScale = orbBaseR * (1.35 + prog * (heroFate === 'boron_capture' ? 2.2 : 2.1)) * speciesScale * heroNearFade;
            heroGlowOrbMesh.visible = heroNearFade > 0.05;
            heroGlowOrbMesh.position.copy(hero.pos);
            heroGlowOrbMesh.scale.setScalar(Math.max(0.0001, orbScale));
            heroGlowOrbMat.uniforms.uColor.value.set(heroFate === 'boron_capture' ? '#A78BFA' : '#94A3B8');
            heroGlowOrbMat.uniforms.uOpacity.value =
              (heroFate === 'boron_capture' ? 0.72 : 0.64) * Math.pow(Math.max(0, 1 - prog), 1.6) * heroNearFade;

            heroTargetMesh.visible = heroNearFade > 0.05;
            heroTargetMesh.position.copy(hero.pos);
            heroTargetMesh.quaternion.identity();
            const baseR = heroFate === 'boron_capture' ? xsRadii.rBoron : xsRadii.rOxygen;
            if (heroFate === 'boron_capture') {
              heroTargetMat.color.set('#A78BFA');
              heroTargetMat.emissive.set('#7C3AED');
            } else {
              heroTargetMat.color.set('#64748B');
              heroTargetMat.emissive.set('#334155');
            }
            heroTargetMesh.scale.setScalar(baseR * speciesScale * heroNearFade);
            heroTargetMat.opacity = 0.95 * heroNearFade;
          } else if (heroFate === 'fission' && prog < 0.24) {
            // Fase 1 (0-24%): nucleo composto eccitato e allungamento a goccia liquida lungo heroFragDir
            const compoundFrac = prog / 0.24;
            const baseR = xsRadii.rFissile;
            heroFateRingMesh.visible = false;
            heroGlowOrbMesh.visible = heroNearFade > 0.05;
            heroGlowOrbMesh.position.copy(hero.pos);
            heroGlowOrbMesh.scale.setScalar(baseR * (1.15 + 0.95 * compoundFrac) * speciesScale * heroNearFade);
            heroGlowOrbMat.uniforms.uColor.value.set(baseHex);
            heroGlowOrbMat.uniforms.uOpacity.value = (0.18 + 0.36 * compoundFrac) * heroNearFade;

            heroTargetMesh.visible = heroNearFade > 0.05;
            heroTargetMesh.position.copy(hero.pos);
            heroTargetMesh.quaternion.setFromUnitVectors(X_AXIS, heroFragDir);
            heroTargetMat.color.set(p.cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium235 : SPECIES_COLORS_3D.uranium233);
            heroTargetMat.emissive.set(
              p.cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium235Emissive : SPECIES_COLORS_3D.uranium233Emissive,
            );
            const stretchX = (1.0 + 1.05 * compoundFrac) * baseR * speciesScale * heroNearFade;
            const pinchYZ = (1.0 - 0.20 * compoundFrac) * baseR * speciesScale * heroNearFade;
            heroTargetMesh.scale.set(stretchX, pinchYZ, pinchYZ);
            heroTargetMat.opacity = 0.96 * heroNearFade;
          } else {
            heroTargetMesh.visible = false;
            heroTargetMesh.quaternion.identity();
            if (heroFate === 'leakage') {
              heroFateRingMesh.visible = false;
              heroGlowOrbMesh.visible = false;
            }
          }

          if (heroFate === 'fission' && prog >= 0.24) {
            // Fase 2 (24-100%): scissione asimmetrica (A_L + A_H) + emissione di nu neutroni pronti
            if (!heroScissionTriggered) {
              heroScissionTriggered = true;
              pushSpark(hero.pos, hotHex, 0.48);
              triggerCamShake(0.036, 0.28, 82, 0.008);
              triggerViewportFlash('fission', p.cycle);
              triggerHeroHudPulse('fission', p.cycle);
              heroEventSeq += 1;
              heroLastEventKind = 'fission';
            }
            const splitProg = (prog - 0.24) / 0.76;
            const cycleRingColor = p.cycle === 'U_Pu' ? '#22D3EE' : '#F59E0B';
            heroFateRingMesh.visible = heroNearFade > 0.05;
            heroFateRingMesh.position.copy(hero.pos);
            heroFateRingMesh.lookAt(tmpCamLocal);
            heroFateRingMat.color.set(cycleRingColor);
            heroFateRingMesh.scale.setScalar((0.75 + splitProg * 3.8) * neutronZoomScale * heroNearFade);
            heroFateRingMat.opacity = 0.92 * (1.0 - splitProg) * heroNearFade;

            if (splitProg < 0.45) {
              const flashFrac = 1.0 - splitProg / 0.45;
              heroGlowOrbMesh.visible = heroNearFade > 0.05;
              heroGlowOrbMesh.position.copy(hero.pos);
              heroGlowOrbMesh.scale.setScalar(
                xsRadii.rFissile * (2.1 + splitProg * 3.4) * speciesScale * heroNearFade,
              );
              heroGlowOrbMat.uniforms.uColor.value.set(hotHex);
              heroGlowOrbMat.uniforms.uOpacity.value = 0.90 * Math.pow(flashFrac, 1.4) * heroNearFade;
            } else {
              heroGlowOrbMesh.visible = false;
            }
            const split = heroFissionSplit;
            const baseSep = splitProg * 0.21 * Math.min(2.2, 0.85 + 0.35 * neutronZoomScale);
            const sepH = baseSep * ((2.0 * split.lightA) / (split.lightA + split.heavyA));
            const sepL = baseSep * ((2.0 * split.heavyA) / (split.lightA + split.heavyA));
            const fragFade = splitProg > 0.72 ? Math.max(0.0, 1.0 - (splitProg - 0.72) / 0.28) : 1.0;

            heroFrag1Mesh.visible = heroNearFade > 0.05;
            heroFrag2Mesh.visible = heroNearFade > 0.05;
            heroFrag1Mesh.position.copy(hero.pos).addScaledVector(heroFragDir, sepH);
            heroFrag2Mesh.position.copy(hero.pos).addScaledVector(heroFragDir, -sepL);
            const fragZoom = speciesScale * heroNearFade;
            heroFrag1Mesh.scale.setScalar(split.heavySceneR * fragZoom);
            heroFrag2Mesh.scale.setScalar(split.lightSceneR * fragZoom);
            heroFrag1Mat.color.set(split.heavyColorHex);
            heroFrag2Mat.color.set(split.lightColorHex);
            heroFrag1Mat.opacity = 0.96 * fragFade * heroNearFade;
            heroFrag2Mat.opacity = 0.96 * fragFade * heroNearFade;

            const fragTrailRad = trailRadiusScale * 1.45;
            tmpSegColor.set(split.heavyColorHex).multiplyScalar(0.92 * fragFade);
            writeSegToInst(heroFragTrailInst, 0, heroFrag1Mesh.position, hero.pos, fragTrailRad, tmpSegColor);
            tmpSegColor.set(split.lightColorHex).multiplyScalar(0.92 * fragFade);
            writeSegToInst(heroFragTrailInst, 1, heroFrag2Mesh.position, hero.pos, fragTrailRad, tmpSegColor);
            heroFragTrailInst.count = 2;
            heroFragTrailInst.visible = vo.showTrails && heroNearFade > 0.05;
            heroFragTrailInst.instanceMatrix.needsUpdate = true;
            if (heroFragTrailInst.instanceColor) heroFragTrailInst.instanceColor.needsUpdate = true;

            const daughterTravel = splitProg * heroDaughter0Travel;
            heroDaughterInst.count = heroFissionNu;
            heroDaughterInst.visible = heroNearFade > 0.05;
            let dTrailCount = 0;
            for (let d = 0; d < heroFissionNu; d++) {
              const travel = d === 0 ? daughterTravel : splitProg * heroSiblingTravels[d];
              tmpDaughterPos.copy(hero.pos).addScaledVector(heroDaughterDirs[d], travel);
              dummy.position.copy(tmpDaughterPos);
              dummy.rotation.set(0, 0, 0);
              dummy.scale.setScalar(xsRadii.rNeutron * speciesScale * heroNearFade);
              dummy.updateMatrix();
              heroDaughterInst.setMatrixAt(d, dummy.matrix);
              heroDaughterInst.setColorAt(d, tmpFastColor);

              if (vo.showTrails) {
                tmpSegColor.copy(tmpFastColor).multiplyScalar(0.96 * heroNearFade);
                if (writeSegToInst(heroDaughterTrailInst, dTrailCount, tmpDaughterPos, hero.pos, trailRadiusScale * 1.35, tmpSegColor)) {
                  dTrailCount++;
                }
              }
            }
            heroDaughterInst.instanceMatrix.needsUpdate = true;
            if (heroDaughterInst.instanceColor) heroDaughterInst.instanceColor.needsUpdate = true;
            heroDaughterTrailInst.count = dTrailCount;
            heroDaughterTrailInst.visible = vo.showTrails && dTrailCount > 0 && heroNearFade > 0.05;
            if (dTrailCount > 0) {
              heroDaughterTrailInst.instanceMatrix.needsUpdate = true;
              if (heroDaughterTrailInst.instanceColor) heroDaughterTrailInst.instanceColor.needsUpdate = true;
            }
          } else {
            heroFrag1Mesh.visible = false;
            heroFrag2Mesh.visible = false;
            heroFragTrailInst.visible = false;
            heroDaughterInst.visible = false;
            heroDaughterTrailInst.visible = false;
          }
        } else {
          heroFateRingMesh.visible = false;
          heroGlowOrbMesh.visible = false;
          heroFrag1Mesh.visible = false;
          heroFrag2Mesh.visible = false;
          heroFragTrailInst.visible = false;
          heroDaughterInst.visible = false;
          heroDaughterTrailInst.visible = false;
          heroTargetMesh.visible = false;
          heroTargetMesh.quaternion.identity();
        }

        // Trasporto e resa dei neutroni fratelli generati dalla fissione (le altre figlie oltre alla 0 tracciata)
        let sibCount = 0;
        for (let sIdx = liveSiblings.length - 1; sIdx >= 0; sIdx--) {
          const sib = liveSiblings[sIdx];
          const stepDt = dtSim * speedMul;
          const stepDist = sib.speed * stepDt;
          sib.age += stepDt;
          if (!sib.isLeaking && sib.targetKind !== 'none' && stepDist >= sib.distToScatter) {
            if (sib.targetKind === 'h2o' && sib.targetIdx >= 0 && sib.targetIdx < activeAmbientH2O) {
              sib.pos.copy(h2oLivePos[sib.targetIdx]);
            } else if (sib.targetKind === 'fissile' && sib.targetIdx >= 0 && sib.targetIdx < activeFissile) {
              sib.pos.copy(fissileLivePos[sib.targetIdx]);
            } else if (sib.targetKind === 'boron' && sib.targetIdx >= 0 && sib.targetIdx < activeBoron) {
              sib.pos.copy(boronLivePos[sib.targetIdx]);
            } else {
              const exactDt = Math.max(0, sib.distToScatter) / Math.max(sib.speed, 1e-6);
              sib.pos.addScaledVector(sib.vel, exactDt);
            }
            sib.distToScatter = 0;
          } else {
            sib.distToScatter -= stepDist;
            sib.pos.addScaledVector(sib.vel, stepDt);
          }

          const sR = Math.hypot(sib.pos.x, sib.pos.z);
          if (!sib.isLeaking && (sR > scaleR || Math.abs(sib.pos.y) > scaleH)) {
            sib.isLeaking = true;
          }
          let sibConsumed = false;
          if (!sib.isLeaking && sib.distToScatter <= 0) {
            const preFastFrac = Math.max(0.0, Math.min(1.0, (sib.speed - currentThermalSpeed) / (FAST_SPEED - currentThermalSpeed)));
            const cap = sib.historyPos.length;
            for (let h = cap - 1; h > 0; h--) {
              sib.historyPos[h].copy(sib.historyPos[h - 1]);
              sib.historyFast[h] = sib.historyFast[h - 1];
            }
            sib.historyPos[0].copy(sib.pos);
            sib.historyFast[0] = preFastFrac;
            sib.historyCount = Math.min(cap, sib.historyCount + 1);

            const curLen = sib.vel.length() || 1.0;
            sib.prevDir.copy(sib.vel).divideScalar(curLen);
            tmpPreVel.copy(sib.vel);
            if (sib.isFast) {
              const preSibSpeed = sib.speed;
              const sibHitH2o = sib.targetKind === 'h2o' ? sib.targetIdx : -1;
              if (sibHitH2o >= 0 && sibHitH2o < activeAmbientH2O) {
                sib.lastHitH2oIdx = sibHitH2o;
              }
              const willThermalize = sib.fastCollisionsLeft <= 1;
              sib.fastCollisionsLeft = Math.max(0, sib.fastCollisionsLeft - 1);
              if (willThermalize || sib.fastCollisionsLeft <= 0) {
                sib.isFast = false;
                sib.fastCollisionsLeft = 0;
              }
              assignSwarmTarget(
                sib,
                currentTransport,
                activeAmbientH2O,
                activeFissile,
                activeBoron,
                vo.showBoron,
                false,
              );
              const outLen = sib.vel.length() || 1.0;
              tmpDir.copy(sib.vel).divideScalar(outLen);
              const muActual = Math.max(0, Math.min(1, sib.prevDir.dot(tmpDir)));
              const drop = 0.28 + 0.42 * (1.0 - muActual);
              let nextSibSpeed = Math.max(currentThermalSpeed, preSibSpeed - (preSibSpeed - currentThermalSpeed) * drop);
              if (!sib.isFast || nextSibSpeed <= currentThermalSpeed + 0.04) {
                sib.isFast = false;
                nextSibSpeed = currentThermalSpeed;
                sib.fastCollisionsLeft = 0;
              }
              sib.speed = nextSibSpeed;
              sib.vel.copy(tmpDir).multiplyScalar(nextSibSpeed);
              if (sibHitH2o >= 0 && sibHitH2o < activeAmbientH2O) {
                applyH2oMomentumRecoil(sibHitH2o, tmpPreVel, sib.vel);
              }
              pushSpark(sib.pos, '#E0F2FE', 0.24);
            } else {
              const sibCh = sib.plannedChannel;
              if (sibCh === 'boron_capture') {
                if (sib.targetKind === 'boron' && sib.targetIdx >= 0 && sib.targetIdx < activeBoron) {
                  boronFlash[sib.targetIdx] = 1.0;
                }
                pushSpark(sib.pos, '#A78BFA', 0.34);
                sibConsumed = true;
              } else if (sibCh === 'parasitic_capture') {
                if (sib.targetKind === 'h2o' && sib.targetIdx >= 0 && sib.targetIdx < activeAmbientH2O) {
                  applyH2oMomentumRecoil(sib.targetIdx, tmpPreVel, ZERO_VEC);
                }
                pushSpark(sib.pos, '#94A3B8', 0.28);
                sibConsumed = true;
              } else if (sibCh === 'fission') {
                if (sib.targetKind === 'fissile' && sib.targetIdx >= 0 && sib.targetIdx < activeFissile) {
                  fissileFlash[sib.targetIdx] = 1.0;
                }
                pushSpark(sib.pos, hotHex, 0.28);
                if (sib.age < sib.life - 0.6) {
                  sib.isFast = true;
                  sib.speed = FAST_SPEED;
                  sib.fastCollisionsLeft = 2;
                  sampleIsotropicDir(sib.prevDir);
                  assignSwarmTarget(
                    sib,
                    currentTransport,
                    activeAmbientH2O,
                    activeFissile,
                    activeBoron,
                    vo.showBoron,
                    true,
                  );
                } else {
                  sibConsumed = true;
                }
              } else {
                const sibHitH2o = sib.targetKind === 'h2o' ? sib.targetIdx : -1;
                if (sibHitH2o >= 0 && sibHitH2o < activeAmbientH2O) {
                  sib.lastHitH2oIdx = sibHitH2o;
                }
                sib.speed = currentThermalSpeed;
                assignSwarmTarget(
                  sib,
                  currentTransport,
                  activeAmbientH2O,
                  activeFissile,
                  activeBoron,
                  vo.showBoron,
                  false,
                );
                if (sibHitH2o >= 0 && sibHitH2o < activeAmbientH2O) {
                  applyH2oMomentumRecoil(sibHitH2o, tmpPreVel, sib.vel);
                }
              }
            }
          }

          if (sibConsumed || sib.age >= sib.life || sR > scaleR + 0.35 || Math.abs(sib.pos.y) > scaleH + 0.32) {
            liveSiblings.splice(sIdx, 1);
            continue;
          }

          const sibFade = sib.age > sib.life - 0.6 ? Math.max(0.05, (sib.life - sib.age) / 0.6) : 1.0;
          const sCamDist = tmpCamLocal.distanceTo(sib.pos);
          const sNearFade = sCamDist < 0.28 ? Math.max(0.0, (sCamDist - 0.16) / 0.12) : 1.0;
          const sFast = Math.max(0.0, Math.min(1.0, (sib.speed - currentThermalSpeed) / (FAST_SPEED - currentThermalSpeed)));

          if (sibCount < MAX_LIVE_SIBLINGS) {
            dummy.position.copy(sib.pos);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.setScalar(xsRadii.rNeutron * sibFade * sNearFade * speciesScale);
            dummy.updateMatrix();
            siblingInst.setMatrixAt(sibCount, dummy.matrix);
            tmpColor.copy(tmpThermalColor).lerp(tmpFastColor, sFast).multiplyScalar(sibFade);
            siblingInst.setColorAt(sibCount, tmpColor);
            sibCount++;
          }

          if (vo.showTrails) {
            let ax = sib.pos.x;
            let ay = sib.pos.y;
            let az = sib.pos.z;
            for (let seg = 0; seg < Math.min(TRAIL_SEGS, sib.historyCount); seg++) {
              if (trailWriteIdx >= MAX_TRAIL_INSTANCES) break;
              const tp = sib.historyPos[seg];
              tmpSegDelta.set(ax - tp.x, ay - tp.y, az - tp.z);
              const dLen = tmpSegDelta.length();
              if (dLen >= 1e-4) {
                tmpSegMid.set((ax + tp.x) * 0.5, (ay + tp.y) * 0.5, (az + tp.z) * 0.5);
                tmpSegDir.copy(tmpSegDelta).divideScalar(dLen);
                if (tmpSegDir.y < -0.9999) {
                  tmpSegQuat.setFromAxisAngle(X_AXIS, Math.PI);
                } else {
                  tmpSegQuat.setFromUnitVectors(UP_AXIS, tmpSegDir);
                }
                tmpSegScale.set(trailRadiusScale * 1.1 * sNearFade, dLen, trailRadiusScale * 1.1 * sNearFade);
                tmpSegMatrix.compose(tmpSegMid, tmpSegQuat, tmpSegScale);
                trailInst.setMatrixAt(trailWriteIdx, tmpSegMatrix);
                const segFast = seg === 0 ? sFast : sib.historyFast[seg - 1];
                tmpSegColor.copy(tmpThermalColor).lerp(tmpFastColor, segFast).multiplyScalar(fadeWeights[seg] * sibFade * sNearFade);
                trailInst.setColorAt(trailWriteIdx, tmpSegColor);
                trailWriteIdx++;
              }
              ax = tp.x;
              ay = tp.y;
              az = tp.z;
            }
          }
        }
        siblingInst.count = sibCount;
        siblingInst.visible = sibCount > 0;
        if (sibCount > 0) {
          siblingInst.instanceMatrix.needsUpdate = true;
          if (siblingInst.instanceColor) siblingInst.instanceColor.needsUpdate = true;
        }
        if (vo.showTrails) {
          trailInst.count = trailWriteIdx;
          trailInst.instanceMatrix.needsUpdate = true;
          if (trailInst.instanceColor) trailInst.instanceColor.needsUpdate = true;
        }

        if (!rotRef.current.dragging) {
          if (camStateRef.current.camPreset === 'inside') {
            tmpHeroWorld.copy(hero.pos);
            reactorGroup.localToWorld(tmpHeroWorld);
            const trackWeight = 0.90;
            const maxX = 0.88 * scaleR;
            const maxY = 0.88 * scaleH;
            const maxZ = 0.88 * scaleR;
            rotRef.current.targetLookX = Math.max(-maxX, Math.min(maxX, tmpHeroWorld.x * trackWeight));
            rotRef.current.targetLookY = Math.max(-maxY, Math.min(maxY, tmpHeroWorld.y * trackWeight));
            rotRef.current.targetLookZ = Math.max(-maxZ, Math.min(maxZ, tmpHeroWorld.z * trackWeight));
          } else {
            // Vista esterna: il reattore resta fermo mentre il singolo neutrone si muove al suo interno
            rotRef.current.targetLookX = 0;
            rotRef.current.targetLookY = 0;
            rotRef.current.targetLookZ = 0;
          }
        }

        const nowMs = performance.now();
        if (hudForceRefreshRef.current) {
          hudForceRefreshRef.current = false;
          lastHudUpdateAt = 0;
        }
        if (nowMs - lastHudUpdateAt >= 80) {
          lastHudUpdateAt = nowMs;
          const thetaDeg = Math.round((Math.acos(Math.max(-1, Math.min(1, hero.lastMuLab))) * 180) / Math.PI);
          let dotCol = '#FEF08A';
          let regimeHtml = 'Veloce (~2 MeV)';
          let eventHtml = 'Nato veloce (~2 MeV) da fissione: volo libero esponenziale nel mezzo.';

          if (heroFate === 'boron_capture') {
            dotCol = '#A78BFA';
            regimeHtml = 'Cattura su <sup>10</sup>B';
            eventHtml = 'Assorbito da un nucleo <sup>10</sup>B: reazione <sup>10</sup>B(n,α)<sup>7</sup>Li che compensa la reattività.';
          } else if (heroFate === 'fission') {
            dotCol = hotHex;
            const nuAvg = p.cycle === 'U_Pu' ? '2.430' : '2.485';
            const isoTag = p.cycle === 'U_Pu' ? '<sup>235</sup>U' : '<sup>233</sup>U';
            const split = heroFissionSplit;
            const hMass = split.heavyA;
            const hEl = split.heavySymbol.slice(String(hMass).length);
            const lMass = split.lightA;
            const lEl = split.lightSymbol.slice(String(lMass).length);
            regimeHtml = `Fissione (${isoTag})`;
            eventHtml = `Fissione ${isoTag} → <sup>${hMass}</sup>${hEl} + <sup>${lMass}</sup>${lEl} + ${heroFissionNu}n pronti (~2 MeV, ν̄=${nuAvg}).`;
          } else if (heroFate === 'parasitic_capture') {
            dotCol = '#94A3B8';
            regimeHtml = 'Cattura radiativa';
            eventHtml = `Cattura radiativa in H<sub>2</sub>O / ${p.cycle === 'U_Pu' ? '<sup>238</sup>U' : '<sup>232</sup>Th'} senza fissione.`;
          } else if (heroFate === 'leakage' || hero.isLeaking) {
            dotCol = '#FB7185';
            regimeHtml = 'Fuga al vuoto (J<sub>−</sub> = 0)';
            eventHtml = 'Attraversa il bordo nudo (r/R = 1) e fugge nel vuoto (J<sub>−</sub> = 0).';
          } else if (hero.isFast && hero.collisions === 0) {
            dotCol = '#FEF08A';
            regimeHtml = 'Veloce (~2 MeV)';
            eventHtml = 'Nato veloce (~2 MeV) da fissione: volo libero esponenziale nel mezzo.';
          } else if (hero.isFast) {
            dotCol = SPECIES_COLORS_3D.neutronFast;
            regimeHtml = 'Rallentamento (H<sub>2</sub>O)';
            eventHtml = `Urto elastico su <sup>1</sup>H (H<sub>2</sub>O): deviato in avanti θ = ${thetaDeg}° (μ = ${hero.lastMuLab.toFixed(2)}).`;
          } else {
            dotCol = SPECIES_COLORS_3D.neutronThermal;
            regimeHtml = 'Termico (~0.05 eV)';
            eventHtml =
              hero.lastEventType === 'fast_h'
                ? `Termalizzato dopo urto <sup>1</sup>H (θ = ${thetaDeg}°, μ = ${hero.lastMuLab.toFixed(2)}): diffusione termica.`
                : 'Scattering termico isotropo su H<sub>2</sub>O (~0.05 eV a 300 °C).';
          }

          const rRatio = Math.min(1.5, Math.hypot(hero.pos.x, hero.pos.z) / Math.max(scaleR, 1e-4)).toFixed(2);
          const zRatio = Math.min(1.5, Math.abs(hero.pos.y) / Math.max(scaleH, 1e-4)).toFixed(2);

          if (heroDotRef.current) {
            heroDotRef.current.style.background = dotCol;
            heroDotRef.current.style.color = dotCol;
          }
          if (heroRegimeRef.current) heroRegimeRef.current.innerHTML = regimeHtml;
          if (heroEventRef.current) heroEventRef.current.innerHTML = eventHtml;
          if (heroCollRef.current) heroCollRef.current.textContent = `Urti: ${hero.collisions}`;
          if (heroPosRef.current) {
            heroPosRef.current.textContent = `r/R = ${rRatio} · |z|/(H/2) = ${zRatio}`;
          }
          onHeroHudUpdateRef.current?.({
            dotColor: dotCol,
            regimeHtml,
            eventHtml,
            collisions: hero.collisions,
            rRatio,
            zRatio,
            scenario: heroScenarioRef.current,
            boronDisabled: clampedBoron <= 0.015,
            particleScale: vo.particleScale,
            lastEventSeq: heroEventSeq,
            lastEventKind: heroLastEventKind,
            lastEventColor: heroLastEventColor,
          });
        }
      } else {
        heroHaloMesh.visible = false;
        heroFateRingMesh.visible = false;
        heroGlowOrbMesh.visible = false;
        heroTargetMesh.visible = false;
        heroTargetMesh.quaternion.identity();
        heroFrag1Mesh.visible = false;
        heroFrag2Mesh.visible = false;
        heroFragTrailInst.visible = false;
        heroDaughterInst.visible = false;
        heroDaughterTrailInst.visible = false;
        siblingInst.visible = false;
        heroExitRingMesh.visible = false;
        if (prevSingleMode) {
          heroFate = null;
          heroFateTimer = 0;
          heroScissionTriggered = false;
          heroNextOrigin = null;
          hasHeroExitPoint = false;
          hiddenFissileIdx = -1;
          hiddenBoronIdx = -1;
          pendingPostFissionH2oIdx = -1;
          pendingPostFissionSiblingH2o.fill(-1);
          heroTargetKind = 'none';
          heroTargetIdx = -1;
          liveSiblings.length = 0;
          camShakeTime = 0;
          camShakeAmp = 0;
          camShakeRollAmp = 0;
          eventFlashRef.current?.getAnimations?.().forEach((a) => a.cancel());
          heroHudRef.current?.getAnimations?.().forEach((a) => a.cancel());
          const d = rotRef.current.targetDistance;
          const insideT = Math.max(0, Math.min(1, (3.4 - d) / (3.4 - INSIDE_CAM_DIST)));
          rotRef.current.targetLookX = -0.14 * insideT;
          rotRef.current.targetLookY = 0;
          rotRef.current.targetLookZ = 0.14 * insideT;
          lastKinematicsSampleAt = 0;
        }
      }
      prevSingleMode = singleMode;

      const nowKinMs = performance.now();
      if (!simPausedRef.current && nowKinMs - lastKinematicsSampleAt >= 110) {
        lastKinematicsSampleAt = nowKinMs;
        emitKinematics();
      }

      // Aggiorna scintille di collisione reale (urti H2O & catture 10B)
      for (let sIdx = sparks.length - 1; sIdx >= 0; sIdx--) {
        sparks[sIdx].age += dtSim;
        if (sparks[sIdx].age >= sparks[sIdx].maxAge) {
          sparks.splice(sIdx, 1);
        }
      }
      sparkInst.count = sparks.length;
      for (let sIdx = 0; sIdx < sparks.length; sIdx++) {
        const sp = sparks[sIdx];
        const lifeFrac = sp.age / sp.maxAge;
        const sCamDist = tmpCamLocal.distanceTo(sp.pos);
        const sNearFade = sCamDist < 0.38 ? Math.max(0.0, (sCamDist - 0.15) / 0.23) : 1.0;
        dummy.position.copy(sp.pos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar((1.3 - lifeFrac * 1.1) * 0.9 * sparkZoomScale * sNearFade);
        dummy.updateMatrix();
        sparkInst.setMatrixAt(sIdx, dummy.matrix);
        tmpColor.copy(sp.color).multiplyScalar(1.0 - lifeFrac * 0.75);
        sparkInst.setColorAt(sIdx, tmpColor);
      }
      sparkInst.instanceMatrix.needsUpdate = true;
      if (sparkInst.instanceColor) sparkInst.instanceColor.needsUpdate = true;

      // Rateo fissioni COSTANTE a potenza P costante durante il burnup (cambia solo se thermalDeltaRho != 0)
      const activeFlashes = vis.fissionRateCount;
      flashInst.count = activeFlashes;
      ringWaveInst.count = activeFlashes;
      ringWaveMat.color.set(isThermalAlert ? '#FB7185' : baseHex);
      ringWaveMat.opacity = 0.56 * (1.0 - zoomFactor * 0.55) * (singleMode ? 0.25 : 1.0);
      flashMat.color.set(isThermalAlert ? '#FECDD3' : hotHex);
      flashMat.opacity = singleMode ? 0.25 : 0.78;
      const flashSpeedMul = vis.thermalMultiplier;
      const flashZoomScale = zoom > 1.5 ? 1.0 / Math.pow(zoom / 1.5, 0.55) : 1.0;

      for (let i = 0; i < activeFlashes; i++) {
        const f = flashes[i];
        f.age += dtSim * f.speed * flashSpeedMul * 0.72;
        if (f.age >= 1.0) {
          f.age %= 1.0;
          const s = sampleHelmholtzPoint();
          f.pos.set(s.r * Math.cos(s.ang), s.y, s.r * Math.sin(s.ang));
          f.speed = 1.15 + Math.random() * 1.15;
        }
        const cyclePhase = f.age;
        const burst = Math.sin(Math.pow(cyclePhase, 0.55) * Math.PI);
        dummy.position.set(f.pos.x * scaleR, f.pos.y * scaleH, f.pos.z * scaleR);
        const fCamDist = tmpCamLocal.distanceTo(dummy.position);
        const fNearFade = fCamDist < 0.48 ? Math.max(0.0, (fCamDist - 0.18) / 0.30) : 1.0;
        const sFlash = burst * 1.12 * Math.min(1.35, vis.thermalMultiplier) * flashZoomScale * fNearFade;
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(Math.max(0.001, sFlash));
        dummy.updateMatrix();
        flashInst.setMatrixAt(i, dummy.matrix);

        const sRing =
          (0.28 + Math.pow(cyclePhase, 0.65) * 1.48) *
          (1.0 - cyclePhase * 0.35) *
          Math.min(1.35, vis.thermalMultiplier) *
          flashZoomScale *
          fNearFade;
        dummy.lookAt(tmpCamLocal);
        dummy.scale.setScalar(Math.max(0.001, sRing));
        dummy.updateMatrix();
        ringWaveInst.setMatrixAt(i, dummy.matrix);
      }
      flashInst.instanceMatrix.needsUpdate = true;
      ringWaveInst.instanceMatrix.needsUpdate = true;

      // Nuclei di Breeding (Pu-239 / U-233 dimensionati secondo sezioni d'urto totali JANIS, distribuiti su J0*cos)
      const activeBreed = Math.min(
        BREED_BUF_MAX,
        Math.round(Math.max(0, Math.min(1, p.breedingFraction)) * MAX_BREED_3D * densityMul),
      );
      breedInst.count = activeBreed;
      const breedRadius = xsRadii.rBreeding * speciesScale * bgScaleMod;
      breedMat.color.set(
        p.cycle === 'U_Pu' ? SPECIES_COLORS_3D.plutonium239 : SPECIES_COLORS_3D.uranium233Bred,
      );
      breedMat.emissive.set(
        p.cycle === 'U_Pu' ? SPECIES_COLORS_3D.plutonium239Emissive : SPECIES_COLORS_3D.uranium233BredEmissive,
      );
      for (let i = 0; i < activeBreed; i++) {
        const s = breedSeeds[i];
        const jitter = singleMode ? 0.0 : 0.006;
        dummy.position.set(
          s.r * Math.cos(s.ang) * scaleR + jitter * Math.sin(tBg * 1.15 + s.phase),
          s.y * scaleH + jitter * Math.cos(tBg * 0.95 + s.phase * 1.3),
          s.r * Math.sin(s.ang) * scaleR + jitter * Math.sin(tBg * 1.05 + s.phase * 0.7),
        );
        const brCamDist = tmpCamLocal.distanceTo(dummy.position);
        const brNearFade = computeNearFade(brCamDist, false);
        dummy.rotation.set(tBg + s.phase, tBg * 0.8, 0);
        dummy.scale.setScalar(brNearFade <= 0.001 ? 0.0001 : breedRadius * brNearFade);
        dummy.updateMatrix();
        breedInst.setMatrixAt(i, dummy.matrix);
      }
      breedInst.instanceMatrix.needsUpdate = true;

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

    return () => {
      setWebglReady(false);
      captureSnapshotRef.current = null;
      cancelAnimationFrame(rafId);
      eventFlashRef.current?.getAnimations?.().forEach((a) => a.cancel());
      heroHudRef.current?.getAnimations?.().forEach((a) => a.cancel());
      observer.disconnect();
      resizeObs?.disconnect();
      window.removeEventListener('resize', onResize);
      container.removeEventListener('wheel', onWheel);
      coreCylGeo.dispose();
      cutPlaneGeo1.dispose();
      cutPlaneGeo2.dispose();
      radialLineGeo.dispose();
      axialLineGeo.dispose();
      glowCylGeo.dispose();
      vesselGeo.dispose();
      ringGeo.dispose();
      nozzleGeo.dispose();
      cvcsPlumeGeo.dispose();
      gridHelper.geometry.dispose();
      if (Array.isArray(gridHelper.material)) {
        gridHelper.material.forEach((m) => m.dispose());
      } else {
        gridHelper.material.dispose();
      }
      neutronGeo.dispose();
      sparkGeo.dispose();
      trailGeo.dispose();
      heroVertexGeo.dispose();
      heroHaloGeo.dispose();
      heroFateRingGeo.dispose();
      heroGlowOrbGeo.dispose();
      ambientOxyGeo.dispose();
      ambientHydGeo.dispose();
      fissileGeo.dispose();
      wasteProdGeo.dispose();
      heroTargetGeo.dispose();
      heroFragGeo.dispose();
      heroExitRingGeo.dispose();
      flashGeo.dispose();
      ringWaveGeo.dispose();
      boronGeo.dispose();
      breedGeo.dispose();
      fluxMat.dispose();
      profileLineMat.dispose();
      cherenkovGlowMat.dispose();
      vesselMat.dispose();
      ringMat.dispose();
      cvcsPlumeMat.dispose();
      neutronMat.dispose();
      sparkMat.dispose();
      trailMat.dispose();
      heroVertexMat.dispose();
      heroHaloMat.dispose();
      heroFateRingMat.dispose();
      heroGlowOrbMat.dispose();
      ambientOxyMat.dispose();
      ambientHydMat.dispose();
      fissileMat.dispose();
      wasteProdMat.dispose();
      heroTargetMat.dispose();
      heroFrag1Mat.dispose();
      heroFrag2Mat.dispose();
      heroExitRingMat.dispose();
      flashMat.dispose();
      ringWaveMat.dispose();
      boronMat.dispose();
      breedMat.dispose();
      neutronInst.dispose();
      sparkInst.dispose();
      trailInst.dispose();
      heroVertexInst.dispose();
      ambientOxyInst.dispose();
      ambientHydInst.dispose();
      fissileInst.dispose();
      wasteProdInst.dispose();
      heroDaughterInst.dispose();
      siblingInst.dispose();
      heroFragTrailInst.dispose();
      heroDaughterTrailInst.dispose();
      flashInst.dispose();
      ringWaveInst.dispose();
      boronInst.dispose();
      breedInst.dispose();
      renderer.dispose();
    };
  }, [height, shouldMountWebgl]);

  const setPinchDistance = (nextDist: number) => {
    const refDist = Math.max(DEFAULT_CAM_DIST * 0.92, baseFitDistRef.current);
    const minDist = Math.min(MIN_CAM_DIST, refDist / MAX_ZOOM_LEVEL);
    const maxDist = Math.max(MAX_CAM_DIST, refDist / MIN_ZOOM_LEVEL);
    const d = Math.max(minDist, Math.min(maxDist, nextDist));
    rotRef.current.targetDistance = d;
    const rawZoom = Math.max(MIN_ZOOM_LEVEL, Math.min(MAX_ZOOM_LEVEL, refDist / Math.max(0.1, d)));
    const displayZoom = Number(rawZoom.toFixed(2));
    const nextPreset: CameraPreset =
      rawZoom >= 2.25 ? 'inside' : camStateRef.current.camPreset === 'inside' ? 'cutaway' : camStateRef.current.camPreset;
    const insideT =
      nextPreset === 'inside'
        ? Math.max(0, Math.min(1, (rawZoom - 1.5) / (INSIDE_ZOOM_LEVEL - 1.5)))
        : 0;
    rotRef.current.targetLookX = -0.14 * insideT;
    rotRef.current.targetLookY = 0;
    rotRef.current.targetLookZ = 0.14 * insideT;
    setZoomLevel(displayZoom);
    setCamPreset(nextPreset);
    emitCameraSync(false, { zoomLevel: displayZoom, camPreset: nextPreset });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const pointers = activePointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignora se il browser non supporta setPointerCapture
    }

    const wasSpinning = rotRef.current.autoSpin;
    rotRef.current.autoSpin = false;
    setSpinning(false);
    const nextPreset: CameraPreset = rotRef.current.targetDistance <= 2.35 ? 'inside' : 'cutaway';
    setCamPreset(nextPreset);
    if (wasSpinning) {
      emitCameraSync(false, {
        autoSpin: false,
        camPreset: nextPreset,
      });
    }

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
            camDist: rotRef.current.targetDistance,
          };
        } else {
          const scale = metrics.distance / pinchStartRef.current.dist;
          setPinchDistance(pinchStartRef.current.camDist / Math.max(0.25, Math.min(4, scale)));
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
    const sensX = e.pointerType === 'touch' ? 0.013 : 0.011;
    const sensY = e.pointerType === 'touch' ? 0.01 : 0.009;
    rotRef.current.targetYaw += dx * sensX;
    rotRef.current.targetPitch = Math.max(-0.6, Math.min(1.18, rotRef.current.targetPitch + dy * sensY));
    emitCameraSync(false);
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
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      rotRef.current.autoSpin = false;
      setSpinning(false);
      rotRef.current.targetYaw -= 0.18;
      emitCameraSync(false, { autoSpin: false });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      rotRef.current.autoSpin = false;
      setSpinning(false);
      rotRef.current.targetYaw += 0.18;
      emitCameraSync(false, { autoSpin: false });
    } else if (e.key === 'ArrowUp' && targetTag !== 'INPUT') {
      e.preventDefault();
      e.stopPropagation();
      rotRef.current.targetPitch = Math.min(1.18, rotRef.current.targetPitch + 0.12);
      emitCameraSync(false);
    } else if (e.key === 'ArrowDown' && targetTag !== 'INPUT') {
      e.preventDefault();
      e.stopPropagation();
      rotRef.current.targetPitch = Math.max(-0.6, rotRef.current.targetPitch - 0.12);
      emitCameraSync(false);
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      e.stopPropagation();
      zoomIn();
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      e.stopPropagation();
      zoomOut();
    } else if (e.key === ' ' && !isInteractiveChild) {
      e.preventDefault();
      e.stopPropagation();
      toggleSimPaused();
    } else if ((e.key === 'r' || e.key === 'R') && targetTag !== 'INPUT') {
      e.preventDefault();
      e.stopPropagation();
      resetView();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setShowOptions(false);
      setShowPhysicsInfo(false);
      setIsFullscreen(false);
    }
  };

  const cycleText = cycle === 'U_Pu' ? 'Ciclo Uranio (U-235 / U-238)' : 'Ciclo Torio (U-233 / Th-232)';
  const defaultTitle =
    cycle === 'U_Pu' ? (
      <>
        Ciclo Uranio (<Iso mass={235} el="U" /> / <Iso mass={238} el="U" />)
      </>
    ) : (
      <>
        Ciclo Torio (<Iso mass={233} el="U" /> / <Iso mass={232} el="Th" />)
      </>
    );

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
        aria-label={`Modello 3D neutronico del nocciolo cutaway (${cycleText}). Trascina col mouse o usa le frecce direzionali per ruotare.`}
        onKeyDown={onKeyDown}
      >
      {/* Toolbar superiore integrata: Titolo (non tag) + Telemetria (non bottone) + Pulsanti controllo */}
      <div className="canvas-toolbar" data-single-action={hideHeaderControls && !toolbarModeSwitch ? '1' : undefined}>
        <div className="canvas-toolbar-meta" style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexWrap: 'wrap' }}>
          <h3 className={`canvas-title ${cycle === 'Th_U' ? 'thorium' : ''}`}>
            <span>{label ?? defaultTitle}</span>
          </h3>
          {telemetry && (
            <div className="canvas-telemetry" aria-label="Grandezze di stato istantanee">
              {telemetry.enrichmentPct !== undefined && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">e =</span>
                  <span className="canvas-telemetry-val">
                    {Math.abs(telemetry.enrichmentPct * 10 - Math.round(telemetry.enrichmentPct * 10)) < 1e-3
                      ? telemetry.enrichmentPct.toFixed(1)
                      : telemetry.enrichmentPct.toFixed(2)}
                    %
                  </span>
                </span>
              )}
              {telemetry.tStarMonths !== undefined && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">
                    t<sup>*</sup> =
                  </span>
                  <span className="canvas-telemetry-val">{telemetry.tStarMonths.toFixed(1)} mesi</span>
                </span>
              )}
              {telemetry.dimensions && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-val">{telemetry.dimensions}</span>
                </span>
              )}
              {telemetry.burnupDay && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-val">{telemetry.burnupDay}</span>
                </span>
              )}
              {!compactHud && telemetry.kEff !== undefined && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">
                    k<sub>eff</sub> =
                  </span>
                  <span className="canvas-telemetry-val">{telemetry.kEff.toFixed(4)}</span>
                </span>
              )}
              {!compactHud && telemetry.theta !== undefined && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">θ =</span>
                  <span className="canvas-telemetry-val">{telemetry.theta.toFixed(2)}</span>
                </span>
              )}
              {!compactHud && telemetry.boronPpm !== undefined && (
                <span className="canvas-telemetry-item">
                  <span className="canvas-telemetry-key">
                    <Iso mass={10} el="B" /> =
                  </span>
                  <span className="canvas-telemetry-val">{telemetry.boronPpm.toFixed(1)} ppm</span>
                </span>
              )}
            </div>
          )}
        </div>
        <div className="canvas-ctrl-group">
          {toolbarModeSwitch}
          {!hideHeaderControls && syncBus && !reducedMotion && !webglFailed && (
            <button
              type="button"
              className={`canvas-ctrl-btn canvas-ctrl-link ${isLinked ? 'is-linked' : ''}`}
              aria-pressed={isLinked}
              onClick={() => syncBus.setLinked(!isLinked, instanceIdRef.current)}
              title={
                isLinked
                  ? 'Viste e controlli accoppiati tra Uranio e Torio (clicca per scollegare)'
                  : 'Accoppia viste, zoom e controlli tra Uranio e Torio'
              }
            >
              <span className="canvas-link-dot" aria-hidden="true" />
              {isLinked ? <Link2 size={12} aria-hidden="true" /> : <Unlink size={12} aria-hidden="true" />}
              <span>{isLinked ? 'Accoppiati' : 'Accoppia'}</span>
            </button>
          )}
          {!hideHeaderControls && (
            <button
              type="button"
              className={`canvas-ctrl-btn ${showPhysicsInfo ? 'active' : ''}`}
              onClick={() => {
                setShowPhysicsInfo((v) => {
                  const next = !v;
                  if (next && !isFullscreen) setShowOptions(false);
                  return next;
                });
              }}
              aria-expanded={showPhysicsInfo}
              title="Spiegazione fisica del modello 3D"
            >
              <HelpCircle size={12} aria-hidden="true" />
              <span>Fisica 3D</span>
            </button>
          )}
          {!hideHeaderControls && !reducedMotion && !webglFailed && (
            <button
              type="button"
              className="canvas-ctrl-btn canvas-ctrl-btn-icon"
              onClick={resetView}
              aria-label="Reimposta angolo camera 3D"
              title="Reimposta vista 3D e opzioni (R)"
            >
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          )}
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

      {/* Viewport WebGL / Statico */}
      <div className="canvas-viewport" data-has-snapshot={printSnapshotUrl ? 'true' : undefined}>
        {reducedMotion || webglFailed ? (
          <StaticFluxCrossSection
            cycle={cycle}
            hOverD={hOverD}
            volumeRatio={volumeRatio}
            fluxIntensity={fluxIntensity}
            boronFraction={boronFraction}
            breedingFraction={breedingFraction}
            thermalDeltaRho={thermalDeltaRho}
            leakageFraction={leakageFraction}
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
        <div ref={eventFlashRef} className="canvas-event-flash no-print" aria-hidden="true" />

        {/* Pillola traslucida discreta in alto a sinistra dentro canvas 3D in modalità 1n (Studio Reattori 3D) */}
        {!reducedMotion && !webglFailed && nearViewport && trackSingleNeutron && compactHeroPill && !isFullscreen && (
          <div ref={heroHudRef} className="canvas-hero-pill no-print" aria-live="off">
            <span ref={heroDotRef} className="canvas-hero-dot" aria-hidden="true" />
            <strong ref={heroRegimeRef} className="canvas-hero-regime">
              Veloce (~2 MeV)
            </strong>
            <span className="canvas-hero-sep" aria-hidden="true">·</span>
            <span ref={heroCollRef} className="canvas-hero-pill-coords mono">Urti: 0</span>
            <span className="canvas-hero-sep" aria-hidden="true">·</span>
            <span ref={heroPosRef} className="canvas-hero-pill-coords mono">r/R = 0.00 · |z|/(H/2) = 0.00</span>
          </div>
        )}

        {/* Micro-HUD telemetrico fisso in alto a sinistra visibile solo in modalita' 1n */}
        {!reducedMotion && !webglFailed && nearViewport && trackSingleNeutron && (!hideHeroOverlay || isFullscreen) && (!compactHeroPill || isFullscreen) && (
          <div
            ref={heroHudRef}
            className={`canvas-hero-hud no-print ${heroHudCollapsed ? 'is-collapsed' : ''}`}
            aria-live="off"
          >
            <div className="canvas-hero-head">
              <div className="canvas-hero-row">
                <span ref={heroDotRef} className="canvas-hero-dot" aria-hidden="true" />
                <strong ref={heroRegimeRef} className="canvas-hero-regime">
                  Veloce (~2 MeV)
                </strong>
              </div>
              <div className="canvas-hero-head-actions" onPointerDown={(e) => e.stopPropagation()}>
                <span className={`canvas-hero-mode-tag ${heroScenario !== 'auto' ? 'is-guided' : ''}`}>
                  {heroScenario === 'auto' ? 'Monte Carlo' : 'Demo'}
                </span>
                <button
                  type="button"
                  className="canvas-hero-collapse-btn"
                  onClick={() => setHeroHudCollapsed((c) => !c)}
                  aria-expanded={!heroHudCollapsed}
                  aria-label={heroHudCollapsed ? 'Espandi dettagli neutrone 1n' : 'Comprimi dettagli neutrone 1n'}
                  title={heroHudCollapsed ? 'Mostra dettagli 1n' : 'Comprimi scheda 1n'}
                >
                  {heroHudCollapsed ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />}
                </button>
              </div>
            </div>
            {!heroHudCollapsed && (
              <>
                <div className="canvas-hero-narrative">
                  <span ref={heroEventRef}>Nato veloce (~2 MeV) da fissione: volo libero esponenziale nel mezzo.</span>
                </div>
                <div className="canvas-hero-meta mono">
                  <span ref={heroCollRef}>Urti: 0</span>
                  <span className="canvas-hero-sep" aria-hidden="true">·</span>
                  <span ref={heroPosRef}>r/R = 0.00 · |z|/(H/2) = 0.00</span>
                </div>
                <div
                  className="canvas-hero-scenarios no-print"
                  role="group"
                  aria-label="Seleziona evento finale dimostrato dal singolo neutrone"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className={`canvas-hero-scen-btn ${heroScenario === 'auto' ? 'active' : ''}`}
                    aria-pressed={heroScenario === 'auto'}
                    onClick={() => selectHeroScenario('auto')}
                    title="Auto stocastico: campiona gli eventi terminali con proporzioni PWR realistiche (~41% fissioni, ~56–57% catture, ~2–3% fughe)"
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    className={`canvas-hero-scen-btn ${heroScenario === 'fission' ? 'active' : ''}`}
                    aria-pressed={heroScenario === 'fission'}
                    onClick={() => selectHeroScenario('fission')}
                    title="Dimostra una catena moderazione -> fissione con frammenti e figlio"
                  >
                    Fissione
                  </button>
                  <button
                    type="button"
                    className={`canvas-hero-scen-btn scen-boron ${heroScenario === 'boron' ? 'active' : ''}`}
                    aria-pressed={heroScenario === 'boron'}
                    disabled={boronFraction <= 0.015}
                    onClick={() => selectHeroScenario('boron')}
                    title={
                      boronFraction <= 0.015
                        ? 'Boro esaurito a fine ciclo (0 ppm)'
                        : 'Dimostra la cattura termica sul veleno solubile Boro-10'
                    }
                  >
                    <Iso mass={10} el="B" />
                  </button>
                  <button
                    type="button"
                    className={`canvas-hero-scen-btn scen-capture ${heroScenario === 'capture' ? 'active' : ''}`}
                    aria-pressed={heroScenario === 'capture'}
                    onClick={() => selectHeroScenario('capture')}
                    title="Dimostra la cattura radiativa parassita in acqua o fertile"
                  >
                    Cattura
                  </button>
                  <button
                    type="button"
                    className={`canvas-hero-scen-btn scen-leak ${heroScenario === 'leakage' ? 'active' : ''}`}
                    aria-pressed={heroScenario === 'leakage'}
                    onClick={() => selectHeroScenario('leakage')}
                    title="Dimostra la fuga dal bordo nudo (condizione J- = 0)"
                  >
                    Fuga
                  </button>
                  <button
                    type="button"
                    className={`canvas-hero-scen-btn canvas-hero-scale-btn ${particleScale > 1.05 ? 'active' : ''}`}
                    aria-pressed={particleScale > 1.05}
                    onClick={() => cycleParticleScale(true)}
                    title="Ingrandisci particelle e molecole d'urto nella vista ravvicinata (1× / 2× / 3×)"
                  >
                    {Number.isInteger(particleScale) ? `Scala ${particleScale}×` : `Scala ${particleScale.toFixed(1)}×`}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Mini-pannello Livelli & Opacità 3D */}
        {!reducedMotion && !webglFailed && nearViewport && showOptions && (
          <div className="canvas-options-popover" role="dialog" aria-label="Livelli e opacità 3D">
            <div className="canvas-opt-header">
              <span className="canvas-opt-title">Livelli 3D</span>
              <button
                type="button"
                className="canvas-opt-close"
                onClick={() => setShowOptions(false)}
                aria-label="Chiudi pannello livelli 3D"
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>

            <div className="canvas-layer-list" role="group" aria-label="Livelli visibili nella scena 3D">
              <button
                type="button"
                role="switch"
                aria-checked={showTrails}
                className={`canvas-layer-row ${showTrails ? 'is-on' : ''}`}
                onClick={() => updateVisualOpts({ showTrails: !showTrails })}
              >
                <span>Traiettorie</span>
                <span className="canvas-layer-switch" aria-hidden="true">
                  <span className="canvas-layer-thumb" />
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={showBoron}
                className={`canvas-layer-row ${showBoron ? 'is-on' : ''}`}
                onClick={() => updateVisualOpts({ showBoron: !showBoron })}
              >
                <span>
                  Boro <Iso mass={10} el="B" />
                </span>
                <span className="canvas-layer-switch" aria-hidden="true">
                  <span className="canvas-layer-thumb" />
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={showFissions}
                className={`canvas-layer-row ${showFissions ? 'is-on' : ''}`}
                onClick={() => updateVisualOpts({ showFissions: !showFissions })}
              >
                <span>Fissioni</span>
                <span className="canvas-layer-switch" aria-hidden="true">
                  <span className="canvas-layer-thumb" />
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={showProfiles}
                className={`canvas-layer-row ${showProfiles ? 'is-on' : ''}`}
                onClick={() => updateVisualOpts({ showProfiles: !showProfiles })}
              >
                <span>
                  Profili J<sub>0</sub>
                </span>
                <span className="canvas-layer-switch" aria-hidden="true">
                  <span className="canvas-layer-thumb" />
                </span>
              </button>
            </div>

            <div className="canvas-opt-opacity">
              <div className="canvas-opt-row">
                <label htmlFor={`opacity-range-${instanceIdRef.current}`} className="canvas-opt-label">
                  Opacità
                </label>
                <button
                  type="button"
                  className={`canvas-opt-auto ${coreOpacityOverride === null ? 'is-auto' : ''}`}
                  onClick={() => updateVisualOpts({ coreOpacityOverride: null })}
                  title="Ripristina opacità automatica"
                >
                  {coreOpacityOverride === null ? 'Auto' : `${Math.round(coreOpacityOverride * 100)}% · Auto`}
                </button>
              </div>
              <input
                id={`opacity-range-${instanceIdRef.current}`}
                type="range"
                className="canvas-opt-range"
                min={0}
                max={100}
                step={5}
                value={
                  coreOpacityOverride === null
                    ? Math.round(
                        Math.max(
                          0.05,
                          Math.min(
                            0.9,
                            0.9 -
                              Math.pow(
                                Math.max(
                                  0,
                                  Math.min(1, (4.3 - DEFAULT_CAM_DIST / Math.max(0.8, zoomLevel)) / (4.3 - 1.5)),
                                ),
                                0.85,
                              ) *
                                0.85,
                          ),
                        ) * 100,
                      )
                    : Math.round(coreOpacityOverride * 100)
                }
                onChange={(e) => updateVisualOpts({ coreOpacityOverride: Number(e.target.value) / 100 })}
                aria-label="Opacità manuale pareti del nocciolo"
              />
            </div>

            <div className="canvas-opt-scale-row">
              <span className="canvas-opt-label">Particelle</span>
              <div className="canvas-opt-scale-pills" role="group" aria-label="Scala visiva particelle 3D">
                {PARTICLE_SCALE_STEPS.map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    className={`canvas-opt-auto ${Math.abs(particleScale - sc) < 0.05 ? 'is-auto' : ''}`}
                    aria-pressed={Math.abs(particleScale - sc) < 0.05}
                    onClick={() => applyParticleScale(sc, trackSingleNeutron)}
                    title={`Ingrandimento particelle ${sc}×`}
                  >
                    {sc}×
                  </button>
                ))}
              </div>
            </div>

            <div className="canvas-opt-scale-row">
              <span className="canvas-opt-label">Densità</span>
              <div className="canvas-opt-scale-pills" role="group" aria-label="Numero particelle nel reattore 3D">
                {PARTICLE_DENSITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`canvas-opt-auto ${particleDensity === opt.id ? 'is-auto' : ''}`}
                    aria-pressed={particleDensity === opt.id}
                    onClick={() => applyParticleDensity(opt.id)}
                    title={`Densità particelle: ${opt.label}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Pannello esplicativo Fisica 3D (modale fissa non tagliata) */}
        {showPhysicsInfo && (
          <div className="physics-info-overlay" role="dialog" aria-label="Accuratezza fisica del modello 3D">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: '0.84rem', color: '#38BDF8' }}>
                Guida Fisica del Modello 3D
              </strong>
              <button
                type="button"
                onClick={() => setShowPhysicsInfo(false)}
                aria-label="Chiudi spiegazione fisica 3D"
                style={{ background: 'transparent', border: 'none', color: '#CBD5E1', cursor: 'pointer', padding: 4 }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <ul style={{ margin: 0, paddingLeft: 16, display: 'grid', gap: 6, fontSize: '0.77rem', lineHeight: 1.45, color: '#E2E8F0' }}>
              <li><strong>Profilo di Helmholtz:</strong> neutroni e fissioni seguono <MathFormula latex="J_0(\nu_0 r/R)\cos(\pi z/H)" /> (massimo al centro, nullo al bordo); <span className="chem-sub">H<sub>2</sub>O</span>, fissile e <Iso mass={10} el="B" /> sono uniformi nel mezzo omogeneo.</li>
              <li><strong>Urto &amp; Trasporto JANIS:</strong> probabilità termiche da <MathFormula latex="\Sigma_x/\Sigma_t" /> (ENDF/B-VIII.0) con bilancio terminale calibrato su un PWR critico (~41% fissioni, ~56–57% catture tra risonanze/combustibile/<span className="chem-sub">H<sub>2</sub>O</span>/<Iso mass={10} el="B" />, ~2–3% fughe).</li>
              <li><strong>Tracciamento 1n:</strong> il singolo neutrone segue segmenti rettilinei con rinculo sull&apos;<span className="chem-sub">H<sub>2</sub>O</span> e scissione asimmetrica di fissione.</li>
              <li><strong>Scala visiva:</strong> i raggi nel nocciolo rappresentano qualitativamente <MathFormula latex="\sigma_{\mathrm{tot}}" />; per i raggi fisici in fm usa l&apos;Atlante <strong>Nuclei &amp; σ</strong>.</li>
            </ul>
          </div>
        )}
      </div>

      {/* Dock inferiore unificato a 3 moduli semantici sotto il canvas */}
      {!reducedMotion && !webglFailed && (!hideDock || isFullscreen) && (
        <div className="canvas-dock-bar no-print">
          <div className="canvas-zoom-hud" role="group" aria-label="Controlli camera, simulazione e livelli 3D">
            {/* Modulo 1: Vista */}
            <div className="canvas-dock-segmented" role="group" aria-label="Inquadratura camera 3D">
              <button
                type="button"
                className={`canvas-zoom-btn ${camPreset === 'cutaway' ? 'active' : ''}`}
                aria-pressed={camPreset === 'cutaway'}
                onClick={() => applyPreset('cutaway')}
                title="Vista esterna spaccato cutaway (reattore fermo)"
              >
                Esterno
              </button>
              <button
                type="button"
                className={`canvas-zoom-btn ${camPreset === 'top' ? 'active' : ''}`}
                aria-pressed={camPreset === 'top'}
                onClick={() => applyPreset('top')}
                title="Vista dall'alto profilo radiale J0(r)"
              >
                <span>
                  Top J<sub>0</sub>
                </span>
              </button>
              <button
                type="button"
                className={`canvas-zoom-btn ${camPreset === 'inside' ? 'active' : ''}`}
                aria-pressed={camPreset === 'inside'}
                onClick={() => applyPreset('inside')}
                aria-label="Entra nella vista interna del nocciolo"
                title="Entra nello spaccato del nocciolo"
              >
                Interno
              </button>
            </div>

            <span className="canvas-hud-sep" aria-hidden="true" />

            {/* Modulo 2: Camera (Zoom) */}
            <button
              type="button"
              className="ghost-icon-btn"
              onClick={zoomOut}
              aria-label="Riduci zoom 3D"
              title="Riduci zoom (−)"
            >
              <ZoomOut size={isFullscreen ? 15 : 13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`ghost-icon-btn mono shared-zoom-readout ${Math.abs(zoomLevel - 1.0) > 0.05 ? 'is-active' : ''}`}
              onClick={() => setZoomDistance(Math.max(DEFAULT_CAM_DIST * 0.94, baseFitDistRef.current))}
              aria-label={`Zoom attuale ${Number(zoomLevel.toFixed(2))}x, clicca per reimpostare a 1.0x`}
              title="Reimposta zoom a 1.0×"
            >
              <span>{Math.abs(zoomLevel % 0.5) < 0.01 ? zoomLevel.toFixed(1) : zoomLevel.toFixed(2)}×</span>
            </button>
            <button
              type="button"
              className="ghost-icon-btn"
              onClick={zoomIn}
              aria-label="Aumenta zoom 3D"
              title="Aumenta zoom (+)"
            >
              <ZoomIn size={isFullscreen ? 15 : 13} aria-hidden="true" />
            </button>

            <span className="canvas-hud-sep" aria-hidden="true" />

            {/* Modulo 3: Simulazione (Play/Pausa + Velocita' + 1n + Livelli) */}
            <button
              type="button"
              className={`ghost-icon-btn ${simPaused ? 'is-active' : ''}`}
              aria-pressed={simPaused}
              onClick={toggleSimPaused}
              aria-label={simPaused ? 'Riprendi moto neutroni' : 'Metti in pausa moto neutroni'}
              title={simPaused ? 'Riprendi simulazione (Spazio)' : 'Congela istante 3D (Spazio)'}
            >
              {simPaused ? <Play size={isFullscreen ? 15 : 13} aria-hidden="true" /> : <Pause size={isFullscreen ? 15 : 13} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={`ghost-icon-btn mono ${simSpeed !== 1.0 ? 'is-active' : ''}`}
              onClick={cycleSimSpeed}
              aria-label={`Velocità simulazione ${simSpeed}x, clicca per cambiare`}
              title="Velocità animazione (0.1×, 0.25×, 0.5×, 1×, 1.5×)"
            >
              <Gauge size={isFullscreen ? 15 : 13} aria-hidden="true" />
              <span>{simSpeed}×</span>
            </button>
            <button
              type="button"
              className={`ghost-icon-btn ${trackSingleNeutron ? 'is-active' : ''}`}
              aria-pressed={trackSingleNeutron}
              onClick={toggleTrackSingleNeutron}
              aria-label={
                trackSingleNeutron
                  ? 'Disattiva tracciamento singolo neutrone'
                  : 'Traccia un singolo neutrone con storia lunga'
              }
              title="Modalità 1n: isola un singolo neutrone (fino a 12 urti)"
            >
              <Crosshair size={isFullscreen ? 15 : 13} aria-hidden="true" />
              <span>1n</span>
            </button>

            <span className="canvas-hud-sep" aria-hidden="true" />

            <button
              type="button"
              className={`ghost-icon-btn ${showOptions ? 'is-active' : ''}`}
              aria-expanded={showOptions}
              onClick={() => {
                setShowOptions((v) => {
                  const next = !v;
                  if (next && !isFullscreen) setShowPhysicsInfo(false);
                  return next;
                });
              }}
              aria-label="Apri pannello livelli e opacità 3D"
              title="Mostra/nascondi livelli 3D e opacità del nocciolo"
            >
              <Layers size={isFullscreen ? 15 : 13} aria-hidden="true" />
              <span>Livelli</span>
            </button>
          </div>
        </div>
      )}

      {/* Footer legenda compatta integrata (coerente con vista 3D o statica 2D) */}
      {!hideFooterLegend && (
      <div className="canvas-footer-legend">
        {reducedMotion || webglFailed ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', alignItems: 'center' }}>
            <span>
              <span
                style={{
                  color:
                    thermalDeltaRho > 150
                      ? SPECIES_COLORS_3D.neutronLeak
                      : cycle === 'U_Pu'
                        ? SPECIES_COLORS_3D.neutronThermal
                        : SPECIES_COLORS_3D.fissionHeavy,
                }}
              >
                ●
              </span>{' '}
              Flusso <MathFormula latex="\Phi(r,z) = A\,J_0\cos" />
            </span>
            <span>
              <span style={{ color: SPECIES_COLORS_3D.neutronLeak }}>→</span> Fughe (<MathFormula latex="1-P_{\mathrm{NL}}" />)
            </span>
            <span className="mono">H/D = {hOverD.toFixed(3)}</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', alignItems: 'center' }}>
            <span>
              <span style={{ color: '#FEF9C3' }}>●</span> n veloce →{' '}
              <span style={{ color: SPECIES_COLORS_3D.neutronThermal }}>●</span> termico
            </span>
            <span>
              <span style={{ color: SPECIES_COLORS_3D.neutronLeak }}>●</span> Fuga
            </span>
            <span>
              <span style={{ color: SPECIES_COLORS_3D.oxygen }}>●</span>
              <span style={{ color: SPECIES_COLORS_3D.hydrogen }}>●</span>{' '}
              <span className="chem-sub">H<sub>2</sub>O</span>
            </span>
            <span>
              {dualLegend ? (
                <>
                  <span style={{ color: SPECIES_COLORS_3D.uranium235 }}>●</span> <Iso mass={235} el="U" /> /{' '}
                  <span style={{ color: SPECIES_COLORS_3D.uranium233 }}>●</span> <Iso mass={233} el="U" />
                </>
              ) : (
                <>
                  <span style={{ color: cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium235 : SPECIES_COLORS_3D.uranium233 }}>●</span>{' '}
                  {cycle === 'U_Pu' ? <Iso mass={235} el="U" /> : <Iso mass={233} el="U" />}
                </>
              )}
            </span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {!hideFooterBoron && boronFraction > 0.005 && (
            <span className="mono" style={{ color: '#DDD6FE' }}>
              <span style={{ color: '#A78BFA' }}>●</span> <Iso mass={10} el="B" />:{' '}
              {telemetry?.boronPpm !== undefined
                ? `${telemetry.boronPpm.toFixed(1)} ppm`
                : `${(boronFraction * 100).toFixed(0)}% BOL`}
            </span>
          )}
          {breedingFraction > 0.02 && (
            <span className="mono" style={{ color: '#F1F5F9' }}>
              <span style={{ color: cycle === 'U_Pu' ? SPECIES_COLORS_3D.plutonium239 : SPECIES_COLORS_3D.uranium233Bred }}>◆</span>{' '}
              {cycle === 'U_Pu' ? <Iso mass={239} el="Pu" /> : <Iso mass={233} el="U" />} Breeding
            </span>
          )}
        </div>
      </div>
      )}
      </div>
    </>
  );
};
