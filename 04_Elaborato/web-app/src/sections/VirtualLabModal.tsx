import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Flame, Play, Pause, Layers, Atom, Cpu, ChevronDown, Maximize2, Minimize2, SlidersHorizontal, X } from 'lucide-react';
import {
  ReactorCore3D,
  ReactorCoreControlActions,
  ReactorCoreControlState,
} from '../components/ReactorCore3D';
import { SharedReactorDock } from '../components/SharedReactorDock';
import { useReactorCoreSync } from '../components/reactorCoreSync';
import { NeutronChain3D } from '../components/NeutronChain3D';
import {
  ModerationChart,
  BurnupChart,
  ComparisonOverlayChart,
  ComparisonMetric,
} from '../components/Charts';
import { ControlSlider } from '../components/ControlSlider';
import { NeutronCycleWidget } from '../components/NeutronCycleWidget';
import { SegmentedControl } from '../components/SegmentedControl';
import { SafetyBanner } from '../components/SafetyBanner';
import { MathFormula } from '../components/MathFormula';
import { Iso, RichPhysicsText } from '../components/ChemFormula';
import {
  analyticalPoisonNV,
  buildCoreParameters,
  prepareCrossSections,
  computeState,
  solveThetaOperatingPoints,
  generateModerationCurve,
  runBurnupAndPoison,
  solveEqualDurationEnrichmentTh,
  simulateThermalPerturbation,
  BurnupPoint,
  CycleType,
  DAYS_PER_MONTH,
  ResonanceMode,
  HD_OPT_B2,
  NUCLEAR_DATA,
} from '../physics/reactorEngine';
import { DiagnosticSeverity, evaluateSafetyDiagnostics, SAFETY_THRESHOLDS, SafetyDiagnostic } from '../physics/thresholds';
import {
  mapAbsoluteFluxToVisualIntensity,
  mapBoronPpmToVisualFraction,
  mapFissileDensityToVisualFraction,
  NOMINAL_POWER_MW,
  NOMINAL_RHO_H2O,
  NOMINAL_VOLUME_M3,
} from '../physics/neutronics3DModel';

interface VirtualLabModalProps {
  open: boolean;
  onClose: () => void;
  reducedMotion: boolean;
}

function interpAt(history: BurnupPoint[], day: number): BurnupPoint | null {
  if (history.length === 0) return null;
  const last = history[history.length - 1];
  const d = Math.max(0, Math.min(day, last.t_days));
  let i = 0;
  while (i < history.length - 2 && history[i + 1].t_days < d) i++;
  const a = history[i];
  const b = Math.min(history.length - 1, i + 1);
  const f = history[b].t_days > a.t_days ? (d - a.t_days) / (history[b].t_days - a.t_days) : 0;
  return {
    t_days: d,
    t_months: d / DAYS_PER_MONTH,
    k_eff: a.k_eff + f * (history[b].k_eff - a.k_eff),
    phi_bar: a.phi_bar + f * (history[b].phi_bar - a.phi_bar),
    N_1: a.N_1 + f * (history[b].N_1 - a.N_1),
    N_2: a.N_2 + f * (history[b].N_2 - a.N_2),
    N_3: a.N_3 + f * (history[b].N_3 - a.N_3),
    N_V: a.N_V + f * (history[b].N_V - a.N_V),
    B10_ppm: a.B10_ppm + f * (history[b].B10_ppm - a.B10_ppm),
  };
}

const SEVERITY_RANK: Record<DiagnosticSeverity, number> = {
  safe: 0,
  info: 1,
  warning: 2,
  danger: 3,
};

function mergeOverlayDiagnostics(
  uDiags: SafetyDiagnostic[],
  thDiags: SafetyDiagnostic[],
  ctx: {
    eU: number;
    eTh: number;
    rhoPcm: number;
    ptsU: { theta_1: number; theta_2: number } | null;
    ptsTh: { theta_1: number; theta_2: number } | null;
    burnupU: { N_F0_cm3: number; t_star_months: number } | null;
    burnupTh: { N_F0_cm3: number; t_star_months: number } | null;
    selectedBranch: 'theta_1' | 'theta_2';
  },
): SafetyDiagnostic[] {
  const orderedCodes: SafetyDiagnostic['code'][] = ['S1', 'S6', 'S2', 'S3', 'S4', 'S7', 'S5'];
  const uMap = new Map(uDiags.map((d) => [d.code, d]));
  const thMap = new Map(thDiags.map((d) => [d.code, d]));
  const merged: SafetyDiagnostic[] = [];

  for (const code of orderedCodes) {
    const u = uMap.get(code);
    const th = thMap.get(code);
    if (!u && !th) continue;
    if (u && !th) {
      merged.push({ ...u, title: `[U] ${u.title}` });
      continue;
    }
    if (!u && th) {
      merged.push({ ...th, title: `[Th] ${th.title}` });
      continue;
    }
    const uRank = SEVERITY_RANK[u!.severity];
    const thRank = SEVERITY_RANK[th!.severity];
    if (uRank > thRank) {
      merged.push({ ...u!, title: `[U] ${u!.title}` });
    } else if (thRank > uRank) {
      merged.push({ ...th!, title: `[Th] ${th!.title}` });
    } else if (uRank >= SEVERITY_RANK.warning) {
      let dualTitle = `[U + Th] ${u!.title}`;
      if (code === 'S2' && ctx.ptsU && ctx.ptsTh) {
        dualTitle = `[U + Th] Punti sovra-moderati: U θ₂ = ${ctx.ptsU.theta_2.toFixed(1)} · Th θ₂ = ${ctx.ptsTh.theta_2.toFixed(1)} (INSTABILI)`;
      } else if (code === 'S4' && ctx.burnupU && ctx.burnupTh) {
        dualTitle = `[U + Th] Durata fuori target: U t* = ${ctx.burnupU.t_star_months.toFixed(2)} · Th ${ctx.burnupTh.t_star_months.toFixed(2)} mesi`;
      } else if (code === 'S5' && ctx.burnupU && ctx.burnupTh) {
        const pctU = ((ctx.burnupU.N_F0_cm3 / SAFETY_THRESHOLDS.N_SOLID_CM3.U_Pu) * 100).toFixed(0);
        const pctTh = ((ctx.burnupTh.N_F0_cm3 / SAFETY_THRESHOLDS.N_SOLID_CM3.Th_U) * 100).toFixed(0);
        dualTitle = `[U + Th] Densità oltre limite solido: U ${pctU}% UO₂ · Th ${pctTh}% ThO₂`;
      }
      merged.push({
        ...u!,
        title: dualTitle,
        message: `U: ${u!.message} Th: ${th!.message}`,
      });
    } else if (code === 'S1' && Math.abs(ctx.eU - ctx.eTh) > 1e-4) {
      merged.push({
        ...u!,
        title: `Conforme IAEA LEU (U ${(ctx.eU * 100).toFixed(1)}% · Th ${(ctx.eTh * 100).toFixed(2)}% < 20%)`,
      });
    } else if (code === 'S2' && ctx.ptsU && ctx.ptsTh) {
      const thSym = ctx.selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂';
      const vU = ctx.selectedBranch === 'theta_1' ? ctx.ptsU.theta_1.toFixed(2) : ctx.ptsU.theta_2.toFixed(1);
      const vTh = ctx.selectedBranch === 'theta_1' ? ctx.ptsTh.theta_1.toFixed(2) : ctx.ptsTh.theta_2.toFixed(1);
      merged.push({
        ...u!,
        title: `Punti sotto-moderati: U ${thSym} = ${vU} · Th ${thSym} = ${vTh} (STABILI)`,
      });
    } else if (code === 'S3') {
      const rU = (ctx.rhoPcm / SAFETY_THRESHOLDS.BETA_EFF_PCM.U_Pu).toFixed(1);
      const rTh = (ctx.rhoPcm / SAFETY_THRESHOLDS.BETA_EFF_PCM.Th_U).toFixed(1);
      merged.push({
        ...u!,
        title: `Compensazione cinetica: ρ₀ = ${ctx.rhoPcm.toFixed(0)} pcm (U ${rU}× · Th ${rTh}× β_eff)`,
        message: `U: ${u!.message} Th: ${th!.message}`,
      });
    } else if (code === 'S4' && ctx.burnupU && ctx.burnupTh) {
      merged.push({
        ...u!,
        title: `Durata ciclo nel target: U t* = ${ctx.burnupU.t_star_months.toFixed(2)} · Th ${ctx.burnupTh.t_star_months.toFixed(2)} mesi`,
      });
    } else if (code === 'S5' && ctx.burnupU && ctx.burnupTh) {
      const pctU = ((ctx.burnupU.N_F0_cm3 / SAFETY_THRESHOLDS.N_SOLID_CM3.U_Pu) * 100).toFixed(1);
      const pctTh = ((ctx.burnupTh.N_F0_cm3 / SAFETY_THRESHOLDS.N_SOLID_CM3.Th_U) * 100).toFixed(1);
      merged.push({
        ...u!,
        title: `Densità omogenea valida: U ${pctU}% UO₂ · Th ${pctTh}% ThO₂`,
        message: `U: ${u!.message} Th: ${th!.message}`,
      });
    } else {
      merged.push(u!);
    }
  }
  return merged;
}

const VLAB_STATE_STORAGE_KEY = 'reactor_vlab_state';

interface SavedVlabState {
  labMode?: 'U_Pu' | 'Th_U' | 'overlay';
  expandedPane?: 'charts' | '3d' | null;
  chartTab?: 'kinf' | 'factors' | 'burnup';
  overlayCriterion?: 'same_params' | 'same_duration';
  stage3DView?: 'core' | 'micro';
  overlayMetric?: ComparisonMetric;
  hOverD?: number;
  powerMw?: number;
  volumeM3?: number;
  tempC?: number;
  enrichmentPct?: number;
  rhoPcm?: number;
  resonanceMode?: ResonanceMode;
  breeding?: boolean;
  selectedBranch?: 'theta_1' | 'theta_2';
  safetyOpen?: boolean;
}

function loadSavedVlabState(): SavedVlabState {
  try {
    const raw = window.sessionStorage.getItem(VLAB_STATE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SavedVlabState) : {};
  } catch {
    return {};
  }
}

const DEFAULT_VLAB_CTRL_STATE: ReactorCoreControlState = {
  camPreset: 'cutaway',
  spinning: false,
  zoomLevel: 1.0,
  simSpeed: 1.0,
  simPaused: false,
  showTrails: true,
  showBoron: true,
  showFissions: true,
  showProfiles: false,
  coreOpacityOverride: null,
  trackSingleNeutron: false,
  particleScale: 1,
  particleDensity: 'normal',
  heroScenario: 'auto',
  isFullscreen: false,
};

export const VirtualLabModal: React.FC<VirtualLabModalProps> = ({ open, onClose, reducedMotion }) => {
  const initial = useMemo(() => loadSavedVlabState(), []);
  const labSyncBus = useReactorCoreSync(true);
  const [isLinked, setIsLinked] = useState<boolean>(() => labSyncBus.isLinked());
  const [vlabCtrlState, setVlabCtrlState] = useState<ReactorCoreControlState>(DEFAULT_VLAB_CTRL_STATE);
  const vlabActionsRef = useRef<ReactorCoreControlActions | null>(null);

  useEffect(() => {
    setIsLinked(labSyncBus.isLinked());
    return labSyncBus.subscribeLinked(setIsLinked);
  }, [labSyncBus]);

  const useSharedVlabDock = !reducedMotion && isLinked;
  const [labMode, setLabMode] = useState<'U_Pu' | 'Th_U' | 'overlay'>(initial.labMode ?? 'overlay');
  const [expandedPane, setExpandedPane] = useState<'charts' | '3d' | null>(initial.expandedPane ?? null);
  const [chartTab, setChartTab] = useState<'kinf' | 'factors' | 'burnup'>(initial.chartTab ?? 'kinf');
  const [overlayCriterion, setOverlayCriterion] = useState<'same_params' | 'same_duration'>(initial.overlayCriterion ?? 'same_params');
  const [stage3DView, setStage3DView] = useState<'core' | 'micro'>(initial.stage3DView ?? 'core');
  const [overlayMetric, setOverlayMetric] = useState<ComparisonMetric>(initial.overlayMetric ?? 'B10_ppm');
  const [hOverD, setHOverD] = useState<number>(initial.hOverD ?? Number(HD_OPT_B2.toFixed(3)));
  const [powerMw, setPowerMw] = useState<number>(initial.powerMw ?? 3000);
  const [volumeM3, setVolumeM3] = useState<number>(initial.volumeM3 ?? 33.85);
  const [tempC, setTempC] = useState<number>(initial.tempC ?? 300);
  const [enrichmentPct, setEnrichmentPct] = useState<number>(initial.enrichmentPct ?? 12.0);
  const [rhoPcm, setRhoPcm] = useState<number>(initial.rhoPcm ?? 5000);
  const [resonanceMode, setResonanceMode] = useState<ResonanceMode>(initial.resonanceMode ?? 'janis_inf');
  const [breeding, setBreeding] = useState<boolean>(initial.breeding ?? false);
  const [selectedBranch, setSelectedBranch] = useState<'theta_1' | 'theta_2'>(initial.selectedBranch ?? 'theta_1');
  const [perturbOn, setPerturbOn] = useState<boolean>(false);
  const [day, setDay] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [safetyOpen, setSafetyOpen] = useState<boolean>(initial.safetyOpen ?? false);
  const [plantOpen, setPlantOpen] = useState<boolean>(false);
  const plantAnchorRef = useRef<HTMLDivElement | null>(null);
  const plantOpenRef = useRef<boolean>(false);
  plantOpenRef.current = plantOpen;
  const prevHasAlertRef = useRef<boolean>(false);

  useEffect(() => {
    if (!plantOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (plantAnchorRef.current && !plantAnchorRef.current.contains(ev.target as Node)) {
        setPlantOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [plantOpen]);

  useEffect(() => {
    if (!breeding && overlayMetric === 'breeding_pct') {
      setOverlayMetric('B10_ppm');
    }
  }, [breeding, overlayMetric]);

  useEffect(() => {
    try {
      const payload: SavedVlabState = {
        labMode,
        expandedPane,
        chartTab,
        overlayCriterion,
        stage3DView,
        overlayMetric,
        hOverD,
        powerMw,
        volumeM3,
        tempC,
        enrichmentPct,
        rhoPcm,
        resonanceMode,
        breeding,
        selectedBranch,
        safetyOpen,
      };
      window.sessionStorage.setItem(VLAB_STATE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage error
    }
  }, [
    labMode,
    expandedPane,
    chartTab,
    overlayCriterion,
    stage3DView,
    overlayMetric,
    hOverD,
    powerMw,
    volumeM3,
    tempC,
    enrichmentPct,
    rhoPcm,
    resonanceMode,
    breeding,
    selectedBranch,
    safetyOpen,
  ]);

  useEffect(() => {
    if (!open) return;
    window.scrollTo({ top: 0, behavior: 'auto' });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (plantOpenRef.current) {
          e.preventDefault();
          setPlantOpen(false);
          return;
        }
        if (
          document.querySelector(
            '.is-fullscreen, .chart-fullscreen-backdrop, .tooltip-popover, .canvas-options-popover, .physics-info-overlay, .vlab-plant-popover',
          )
        ) {
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const core = useMemo(
    () =>
      buildCoreParameters({
        P_th_MW: powerMw,
        customVolumeM3: Math.abs(volumeM3 - 33.85) < 1e-6 ? undefined : volumeM3,
        customHOverD: Math.abs(hOverD - Number(HD_OPT_B2.toFixed(3))) < 1e-6 ? HD_OPT_B2 : hOverD,
        dT_C: tempC - 300.0,
      }),
    [powerMw, volumeM3, hOverD, tempC],
  );
  const xs = useMemo(() => prepareCrossSections(core), [core]);
  const e = enrichmentPct / 100;
  const KT = 1 / (1 - rhoPcm * 1e-5);

  const primaryCycle: CycleType = labMode === 'Th_U' ? 'Th_U' : 'U_Pu';
  const overlayBoth = labMode === 'overlay';

  const points = useMemo(
    () => solveThetaOperatingPoints(core, xs, primaryCycle, e, KT, resonanceMode),
    [core, xs, primaryCycle, e, KT, resonanceMode],
  );
  const curve = useMemo(
    () => generateModerationCurve(core, xs, primaryCycle, e, KT, resonanceMode, 140),
    [core, xs, primaryCycle, e, KT, resonanceMode],
  );

  // Calcoli pesanti (burnup, ricerca arricchimento Pari t* e diagnostica S1-S5) differiti per fluidita' 60 fps sugli slider
  const deferredCore = useDeferredValue(core);
  const deferredXs = useDeferredValue(xs);
  const deferredPrimaryCycle = useDeferredValue(primaryCycle);
  const deferredE = useDeferredValue(e);
  const deferredKT = useDeferredValue(KT);
  const deferredRhoPcm = useDeferredValue(rhoPcm);
  const deferredPoints = useDeferredValue(points);
  const deferredResonanceMode = useDeferredValue(resonanceMode);
  const deferredBreeding = useDeferredValue(breeding);
  const deferredOverlayBoth = useDeferredValue(overlayBoth);
  const deferredOverlayCriterion = useDeferredValue(overlayCriterion);
  const deferredBranch = useDeferredValue(selectedBranch);

  const burnup = useMemo(() => {
    if (!deferredPoints) return null;
    return runBurnupAndPoison(
      deferredCore,
      deferredXs,
      deferredPrimaryCycle,
      deferredE,
      deferredPoints.theta_1,
      deferredResonanceMode,
      deferredBreeding,
      1.0,
      2200,
    );
  }, [deferredCore, deferredXs, deferredPrimaryCycle, deferredE, deferredPoints, deferredResonanceMode, deferredBreeding]);

  const overlayData = useMemo(() => {
    if (!deferredOverlayBoth) return null;

    if (deferredOverlayCriterion === 'same_duration' && burnup && !burnup.hit_max_days) {
      const matched = solveEqualDurationEnrichmentTh(
        deferredCore,
        deferredXs,
        burnup.t_star_days,
        deferredRhoPcm,
        deferredResonanceMode,
        deferredBreeding,
      );
      if (matched) {
        const ovCurve = generateModerationCurve(deferredCore, deferredXs, 'Th_U', matched.e, deferredKT, deferredResonanceMode, 140);
        return { ovPts: matched.pts, ovCurve, ovBurnup: matched.sim, ovE: matched.e, equalDurationMatched: true };
      }
    }

    const ovPts = solveThetaOperatingPoints(deferredCore, deferredXs, 'Th_U', deferredE, deferredKT, deferredResonanceMode);
    const ovCurve = generateModerationCurve(deferredCore, deferredXs, 'Th_U', deferredE, deferredKT, deferredResonanceMode, 140);
    const ovBurnup = ovPts
      ? runBurnupAndPoison(deferredCore, deferredXs, 'Th_U', deferredE, ovPts.theta_1, deferredResonanceMode, deferredBreeding, 1.0, 2200)
      : null;
    return { ovPts, ovCurve, ovBurnup, ovE: deferredE, equalDurationMatched: false };
  }, [
    deferredOverlayBoth,
    deferredOverlayCriterion,
    burnup,
    deferredCore,
    deferredXs,
    deferredE,
    deferredKT,
    deferredRhoPcm,
    deferredResonanceMode,
    deferredBreeding,
  ]);

  const canPerturb = Boolean(points || (overlayBoth && overlayData?.ovPts));
  useEffect(() => {
    if (!canPerturb && perturbOn) {
      setPerturbOn(false);
    }
  }, [canPerturb, perturbOn]);

  const activeTheta = points ? (selectedBranch === 'theta_1' ? points.theta_1 : points.theta_2) : null;
  const perturbation = useMemo(() => {
    if (!perturbOn || activeTheta === null) return null;
    return simulateThermalPerturbation(core, primaryCycle, e, activeTheta, resonanceMode, 20.0);
  }, [perturbOn, activeTheta, core, primaryCycle, e, resonanceMode]);

  const overlayActiveTheta = overlayData?.ovPts
    ? selectedBranch === 'theta_1'
      ? overlayData.ovPts.theta_1
      : overlayData.ovPts.theta_2
    : null;
  const overlayPerturbation = useMemo(() => {
    if (!overlayBoth || !perturbOn || overlayActiveTheta === null || !overlayData) return null;
    return simulateThermalPerturbation(core, 'Th_U', overlayData.ovE, overlayActiveTheta, resonanceMode, 20.0);
  }, [overlayBoth, perturbOn, overlayActiveTheta, overlayData, core, resonanceMode]);

  const diagnostics = useMemo(() => {
    const primaryDiags = evaluateSafetyDiagnostics({
      cycle: deferredPrimaryCycle,
      e: deferredE,
      rhoPcm: deferredRhoPcm,
      points: deferredPoints,
      burnup,
      selectedBranch: deferredBranch,
    });
    if (!deferredOverlayBoth || !overlayData) return primaryDiags;
    const thDiags = evaluateSafetyDiagnostics({
      cycle: 'Th_U',
      e: overlayData.ovE,
      rhoPcm: deferredRhoPcm,
      points: overlayData.ovPts,
      burnup: overlayData.ovBurnup,
      selectedBranch: deferredBranch,
    });
    return mergeOverlayDiagnostics(primaryDiags, thDiags, {
      eU: deferredE,
      eTh: overlayData.ovE,
      rhoPcm: deferredRhoPcm,
      ptsU: deferredPoints,
      ptsTh: overlayData.ovPts,
      burnupU: burnup,
      burnupTh: overlayData.ovBurnup,
      selectedBranch: deferredBranch,
    });
  }, [deferredPrimaryCycle, deferredE, deferredRhoPcm, deferredPoints, burnup, deferredBranch, deferredOverlayBoth, overlayData]);
  const activeAlert =
    diagnostics.find((d) => d.severity === 'danger') ?? diagnostics.find((d) => d.severity === 'warning');
  const hasAlert = Boolean(activeAlert);

  const hasBurnup = Boolean(burnup || (overlayBoth && overlayData?.ovBurnup));
  const maxDay = overlayBoth
    ? Math.max(burnup?.t_star_days ?? 1, overlayData?.ovBurnup?.t_star_days ?? 1)
    : burnup?.t_star_days ?? 1;
  const clampedDay = Math.min(day, maxDay);
  const dayRef = useRef(clampedDay);
  dayRef.current = clampedDay;

  useEffect(() => {
    if ((!hasBurnup || reducedMotion) && playing) {
      setPlaying(false);
    }
  }, [hasBurnup, reducedMotion, playing]);

  // Animazione burnup fluida con requestAnimationFrame + dt (1x ~14s, 2x ~7s, 4x ~3.5s) — safe su React 19 automatic batching
  useEffect(() => {
    if (!playing || !hasBurnup || reducedMotion) return;
    let rafId = 0;
    let lastTs = performance.now();
    const baseDurationS = 14.0;
    const daysPerSec = (maxDay / baseDurationS) * speed;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const next = Math.min(maxDay, dayRef.current + daysPerSec * dt);
      dayRef.current = next;
      setDay(next);
      if (next >= maxDay) {
        setPlaying(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, hasBurnup, maxDay, speed, reducedMotion]);

  const curPt = burnup ? interpAt(burnup.history, clampedDay) : null;
  const ovPt = overlayData?.ovBurnup ? interpAt(overlayData.ovBurnup.history, clampedDay) : null;

  const realLeakPrimary = useMemo(() => {
    if (!curPt || !burnup) return 0.0005;
    const st = computeState(core, xs, primaryCycle, curPt.N_1, curPt.N_2, curPt.N_3, curPt.N_V, resonanceMode);
    return 1 - st.P_NL;
  }, [core, xs, primaryCycle, curPt, burnup, resonanceMode]);

  const realLeakOverlay = useMemo(() => {
    if (!ovPt) return 0.0005;
    const st = computeState(core, xs, 'Th_U', ovPt.N_1, ovPt.N_2, ovPt.N_3, ovPt.N_V, resonanceMode);
    return 1 - st.P_NL;
  }, [core, xs, ovPt, resonanceMode]);

  const microStatePrimary = useMemo(() => {
    if (activeTheta === null) return null;
    const effCore = perturbOn
      ? buildCoreParameters({
          P_th_MW: core.P_th_MW,
          customVolumeM3: core.V_m3,
          customHOverD: core.H_over_D,
          dT_C: tempC - 300.0 + 20.0,
        })
      : core;
    const effXs = perturbOn ? prepareCrossSections(effCore) : xs;
    const N_F = core.N_M_cm3 / activeTheta;
    return computeState(effCore, effXs, primaryCycle, e * N_F, (1.0 - e) * N_F, 0, 0, resonanceMode);
  }, [activeTheta, perturbOn, core, xs, primaryCycle, e, resonanceMode, tempC]);

  const microStateOverlay = useMemo(() => {
    if (!overlayBoth || !overlayData || overlayActiveTheta === null) return null;
    const effCore = perturbOn
      ? buildCoreParameters({
          P_th_MW: core.P_th_MW,
          customVolumeM3: core.V_m3,
          customHOverD: core.H_over_D,
          dT_C: tempC - 300.0 + 20.0,
        })
      : core;
    const effXs = perturbOn ? prepareCrossSections(effCore) : xs;
    const N_F = core.N_M_cm3 / overlayActiveTheta;
    return computeState(
      effCore,
      effXs,
      'Th_U',
      overlayData.ovE * N_F,
      (1.0 - overlayData.ovE) * N_F,
      0,
      0,
      resonanceMode,
    );
  }, [overlayBoth, overlayData, overlayActiveTheta, perturbOn, core, xs, resonanceMode, tempC]);

  const resetAll = () => {
    setLabMode('overlay');
    setExpandedPane(null);
    setChartTab('kinf');
    setOverlayCriterion('same_params');
    setStage3DView('core');
    setOverlayMetric('B10_ppm');
    setHOverD(Number(HD_OPT_B2.toFixed(3)));
    setPowerMw(3000);
    setVolumeM3(33.85);
    setTempC(300);
    setEnrichmentPct(12.0);
    setRhoPcm(5000);
    setResonanceMode('janis_inf');
    setBreeding(false);
    setSelectedBranch('theta_1');
    setPerturbOn(false);
    setDay(0);
    setPlaying(false);
    setSpeed(1);
    setSafetyOpen(false);
    setPlantOpen(false);
    try {
      window.sessionStorage.removeItem(VLAB_STATE_STORAGE_KEY);
    } catch {
      // ignore storage error
    }
  };

  const applyQaScenario = (scenario: 'nominal' | 'equal_t' | 'instability_theta2' | 'limit_l9_s5') => {
    setPlaying(false);
    setDay(0);
    setHOverD(Number(HD_OPT_B2.toFixed(3)));
    setPowerMw(3000);
    setVolumeM3(33.85);
    setTempC(300);
    setEnrichmentPct(12.0);
    setRhoPcm(5000);
    setBreeding(false);
    if (scenario === 'nominal') {
      setLabMode('overlay');
      setOverlayCriterion('same_params');
      setResonanceMode('janis_inf');
      setSelectedBranch('theta_1');
      setPerturbOn(false);
      setStage3DView('core');
      setSafetyOpen(false);
    } else if (scenario === 'equal_t') {
      setLabMode('overlay');
      setOverlayCriterion('same_duration');
      setResonanceMode('janis_inf');
      setSelectedBranch('theta_1');
      setPerturbOn(false);
      setStage3DView('core');
      setSafetyOpen(false);
    } else if (scenario === 'instability_theta2') {
      setLabMode('overlay');
      setOverlayCriterion('same_params');
      setResonanceMode('janis_inf');
      setSelectedBranch('theta_2');
      setPerturbOn(true);
      setStage3DView('micro');
    } else {
      setLabMode('Th_U');
      setResonanceMode('correlazione_L9');
      setSelectedBranch('theta_1');
      setPerturbOn(false);
      setStage3DView('core');
      setSafetyOpen(true);
    }
  };


  if (!open) return null;

  const fluxRatio = curPt && burnup ? curPt.phi_bar / burnup.phi_0 : 1.0;
  const boronFrac = curPt && burnup && burnup.N_V_0_ppm_mass > 0 ? Math.max(0, curPt.B10_ppm / burnup.N_V_0_ppm_mass) : 0;
  const fissileRem = curPt && burnup ? Math.max(0, Math.min(1, curPt.N_1 / burnup.history[0].N_1)) : 1;

  const primaryUseBranchState =
    selectedBranch === 'theta_2' && clampedDay === 0 && microStatePrimary !== null && activeTheta !== null;
  const primaryPhiBar = primaryUseBranchState
    ? microStatePrimary.Sigma_f_cm1 > 0
      ? core.P_th_W / (core.V_cm3 * core.E_f_J * microStatePrimary.Sigma_f_cm1)
      : 0
    : curPt?.phi_bar ?? 0;
  const primaryN1 = primaryUseBranchState ? e * (core.N_M_cm3 / activeTheta) : curPt?.N_1 ?? 0;
  const primaryBoronPpm = (() => {
    if (!primaryUseBranchState || activeTheta === null) return curPt?.B10_ppm ?? 0;
    const nf = core.N_M_cm3 / activeTheta;
    const nv = analyticalPoisonNV(core, xs, primaryCycle, e * nf, (1 - e) * nf, 0, resonanceMode);
    return ((nv * xs.B10.A) / (core.N_M_cm3 * NUCLEAR_DATA.condizioni_operative.M_H2O_g_mol)) * 1e6;
  })();
  const primaryLeak = primaryUseBranchState ? 1 - microStatePrimary.P_NL : realLeakPrimary;

  const ovUseBranchState =
    selectedBranch === 'theta_2' &&
    clampedDay === 0 &&
    microStateOverlay !== null &&
    overlayActiveTheta !== null &&
    overlayData !== null;
  const ovPhiBar = ovUseBranchState
    ? microStateOverlay.Sigma_f_cm1 > 0
      ? core.P_th_W / (core.V_cm3 * core.E_f_J * microStateOverlay.Sigma_f_cm1)
      : 0
    : ovPt?.phi_bar ?? 0;
  const ovN1 = ovUseBranchState ? overlayData.ovE * (core.N_M_cm3 / overlayActiveTheta) : ovPt?.N_1 ?? 0;
  const ovBoronPpm = (() => {
    if (!ovUseBranchState || overlayActiveTheta === null || !overlayData) return ovPt?.B10_ppm ?? 0;
    const nf = core.N_M_cm3 / overlayActiveTheta;
    const nv = analyticalPoisonNV(
      core,
      xs,
      'Th_U',
      overlayData.ovE * nf,
      (1 - overlayData.ovE) * nf,
      0,
      resonanceMode,
    );
    return ((nv * xs.B10.A) / (core.N_M_cm3 * NUCLEAR_DATA.condizioni_operative.M_H2O_g_mol)) * 1e6;
  })();
  const ovLeak = ovUseBranchState ? 1 - microStateOverlay.P_NL : realLeakOverlay;

  const opKeffPrimary = perturbation ? 1 / (1 - perturbation.delta_rho_pcm * 1e-5) : 1.0;
  const opKeffOverlay = overlayPerturbation ? 1 / (1 - overlayPerturbation.delta_rho_pcm * 1e-5) : 1.0;

  const volumeRatio = core.V_m3 / NOMINAL_VOLUME_M3;
  const powerDensityFactor = (core.P_th_MW / core.V_m3) / (NOMINAL_POWER_MW / NOMINAL_VOLUME_M3);
  const activePertForWater = perturbOn ? perturbation ?? (overlayBoth ? overlayPerturbation : null) : null;
  const waterDensityRatio =
    (activePertForWater ? activePertForWater.rho_H2O_after : core.rho_H2O_g_cm3) / NOMINAL_RHO_H2O;

  const moderationModalControls = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="grid-2">
        <ControlSlider
          label={overlayBoth && overlayCriterion === 'same_duration' ? 'Arricchimento e (U)' : 'Arricchimento e (<20%)'}
          ariaLabel="Arricchimento nel grafico ingrandito"
          value={enrichmentPct}
          min={3}
          max={24}
          step={0.1}
          decimals={1}
          unit="%"
          defaultValue={12}
          accent={labMode === 'overlay' ? 'neutral' : primaryCycle === 'U_Pu' ? 'uranium' : 'thorium'}
          reducedMotion={reducedMotion}
          onChange={setEnrichmentPct}
        />
        <ControlSlider
          label={<span>Eccesso ρ<sub>0</sub></span>}
          ariaLabel="Eccesso di reattività iniziale nel grafico ingrandito"
          value={rhoPcm}
          min={500}
          max={12000}
          step={50}
          decimals={0}
          unit="pcm"
          defaultValue={5000}
          accent="boron"
          reducedMotion={reducedMotion}
          onChange={setRhoPcm}
        />
      </div>
      <div className="btn-row-flex-fill">
        <div className="segmented segmented-fill" role="group" aria-label="Ciclo nel grafico ingrandito">
          <button type="button" className={labMode === 'U_Pu' ? 'active-u' : ''} onClick={() => setLabMode('U_Pu')}>Solo Uranio</button>
          <button type="button" className={labMode === 'Th_U' ? 'active-th' : ''} onClick={() => setLabMode('Th_U')}>Solo Torio</button>
          <button type="button" className={labMode === 'overlay' ? 'active-overlay' : ''} onClick={() => setLabMode('overlay')}>Sovrapponi U + Th</button>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setResonanceMode((m) => (m === 'janis_inf' ? 'correlazione_L9' : 'janis_inf'))}>
          {resonanceMode === 'janis_inf' ? <span><MathFormula latex="I_{\infty,c}" /> JANIS</span> : 'Corr. empirica'}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${selectedBranch === 'theta_2' ? 'btn-alert' : ''}`}
          onClick={() => setSelectedBranch((b) => (b === 'theta_1' ? 'theta_2' : 'theta_1'))}
        >
          {selectedBranch === 'theta_1' ? <span>θ<sub>1</sub> (stabile)</span> : <span>θ<sub>2</sub> (instabile)</span>}
        </button>
        <button
          type="button"
          disabled={!canPerturb && !perturbOn}
          className={perturbOn ? 'btn btn-alert btn-sm' : 'btn btn-thermal btn-sm'}
          onClick={() => setPerturbOn((v) => !v)}
        >
          <Flame size={14} aria-hidden="true" />
          <span>{perturbOn ? 'Ferma T↑' : 'ΔT = +20 °C'}</span>
        </button>
      </div>
    </div>
  );

  const burnupModalControls = hasBurnup ? (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <ControlSlider
        label="Burnup (0 → t*)"
        ariaLabel="Giorno di burnup nel grafico ingrandito"
        value={clampedDay}
        min={0}
        max={Number(maxDay.toFixed(1))}
        step={1}
        decimals={0}
        unit="gg"
        defaultValue={0}
        accent="neutral"
        autoLoopMode="loop"
        reducedMotion={reducedMotion}
        hideAutoPlay
        onChange={(v) => {
          setPlaying(false);
          setDay(v);
        }}
      />
      <div className="btn-row-flex-fill">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={reducedMotion}
          onClick={() => {
            if (clampedDay >= maxDay - 1) setDay(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          <span>{playing ? 'Pausa' : 'Anima 0 → t*'}</span>
        </button>
        <div className="segmented" role="group" aria-label="Velocità nel grafico ingrandito">
          {([1, 2, 4] as const).map((s) => (
            <button key={s} type="button" className={speed === s ? 'active-neutral' : ''} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <button type="button" className={`btn btn-sm ${breeding ? 'btn-active-neutral' : ''}`} onClick={() => setBreeding((b) => !b)}>
          Breeding: {breeding ? 'ON' : 'OFF'}
        </button>
      </div>
    </div>
  ) : undefined;

  const singleStage3D =
    stage3DView === 'core' ? (
      <ReactorCore3D
        cycle={primaryCycle}
        hOverD={hOverD}
        fluxIntensity={points && primaryPhiBar > 0 ? mapAbsoluteFluxToVisualIntensity(primaryPhiBar) : 0.36}
        boronFraction={points ? mapBoronPpmToVisualFraction(primaryBoronPpm) : 0}
        thermalDeltaRho={perturbation ? perturbation.delta_rho_pcm : 0}
        burnupProgress={burnup ? Math.min(1, clampedDay / burnup.t_star_days) : 0}
        fissileRemaining={fissileRem}
        fissileDensityFactor={points && primaryN1 > 0 ? mapFissileDensityToVisualFraction(primaryN1) : 0.2}
        breedingFraction={breeding && curPt && burnup ? Math.min(1, curPt.N_3 / (burnup.history[0].N_1 * 0.25)) : 0}
        leakageFraction={primaryLeak}
        volumeRatio={volumeRatio}
        powerDensityFactor={powerDensityFactor}
        waterDensityRatio={waterDensityRatio}
        isSubcritical={!points}
        reducedMotion={reducedMotion}
        height="100%"
        compactHud
        hideExpandButton
        label={
          primaryCycle === 'U_Pu' ? (
            <>
              Uranio (<Iso mass={235} el="U" />)
            </>
          ) : (
            <>
              Torio (<Iso mass={233} el="U" />)
            </>
          )
        }
        telemetry={
          points && curPt
            ? {
                enrichmentPct: e * 100,
                tStarMonths: burnup?.t_star_months,
                kEff: opKeffPrimary,
                theta: perturbation
                  ? perturbation.theta_after
                  : clampedDay > 0
                    ? points.theta_1
                    : activeTheta ?? points.theta_1,
                boronPpm: primaryBoronPpm,
                dimensions: `${core.D_cm.toFixed(0)}×${core.H_cm.toFixed(0)}cm`,
              }
            : undefined
        }
      />
    ) : (
      <NeutronChain3D
        cycle={primaryCycle}
        theta={microStatePrimary?.theta ?? activeTheta ?? points?.theta_1 ?? 10}
        resonanceMode={resonanceMode}
        thermalDeltaRho={perturbation ? perturbation.delta_rho_pcm : 0}
        selectedBranch={selectedBranch}
        resonanceEscapeP={microStatePrimary?.p}
        thermalUtilizationF={microStatePrimary?.f}
        effectiveI={microStatePrimary?.I_b}
        enrichment={e}
        waterDensityRatio={waterDensityRatio}
        powerDensityFactor={powerDensityFactor}
        reducedMotion={reducedMotion}
        height="100%"
        hideExpandButton
      />
    );

  return (
    <section className="virtual-lab-page" role="region" aria-label="Modalità Virtual Reactor Lab — Sala Controllo 3D">
      <div className="virtual-lab-body">
        {/* Colonna 1: Sidebar controlli allineata in alto (header = toolbar) e in basso (= workspace) */}
        <aside className="virtual-lab-controls" aria-label="Pannello controlli Virtual Lab">
          <div className="card virtual-lab-controls-card">
            <div className="vlab-controls-head">
              <div className="vlab-section-title">Parametri di Progetto</div>
              {overlayBoth && overlayCriterion === 'same_duration' && overlayData && (
                <span
                  className="mono vlab-auto-eth-tag"
                  style={overlayData.equalDurationMatched ? undefined : { borderColor: 'rgba(245, 158, 11, 0.45)', color: '#F59E0B' }}
                  title={
                    overlayData.equalDurationMatched
                      ? 'Arricchimento Torio calcolato automaticamente a pari durata t*'
                      : 'Pari durata t* non raggiungibile con questi parametri: fallback a pari arricchimento e'
                  }
                >
                  {overlayData.equalDurationMatched
                    ? `Th: ${(overlayData.ovE * 100).toFixed(2)}%`
                    : `Th: ${(overlayData.ovE * 100).toFixed(1)}% (pari e)`}
                </span>
              )}
            </div>
            <div className="vlab-controls-body">
            {/* Sezione A — Parametri di Progetto */}
            <div className="vlab-section">
              <ControlSlider
                label={overlayBoth && overlayCriterion === 'same_duration' ? 'Arricchimento e (U)' : 'Arricchimento e'}
                ariaLabel={
                  overlayBoth && overlayCriterion === 'same_duration'
                    ? 'Arricchimento Uranio nel Virtual Lab (Torio calcolato automaticamente a pari t*)'
                    : 'Arricchimento nel Virtual Lab'
                }
                value={enrichmentPct}
                min={3}
                max={24}
                step={0.1}
                decimals={1}
                unit="%"
                defaultValue={12}
                accent="neutral"
                reducedMotion={reducedMotion}
                onChange={setEnrichmentPct}
              />
              <ControlSlider
                label={<span>Eccesso ρ<sub>0</sub></span>}
                ariaLabel="Eccesso di reattività iniziale nel Virtual Lab"
                value={rhoPcm}
                min={500}
                max={12000}
                step={50}
                decimals={0}
                unit="pcm"
                defaultValue={5000}
                accent="neutral"
                reducedMotion={reducedMotion}
                onChange={setRhoPcm}
              />
              <ControlSlider
                label="Aspetto H / D"
                ariaLabel="Rapporto H su D nel Virtual Lab"
                value={hOverD}
                min={0.45}
                max={2.0}
                step={0.01}
                decimals={3}
                unit="adim."
                defaultValue={Number(HD_OPT_B2.toFixed(3))}
                accent="neutral"
                reducedMotion={reducedMotion}
                onChange={setHOverD}
              />
            </div>

            {/* Sezione B — Opzioni Fisiche (griglia 2x2 simmetrica h-8) */}
            <div className="vlab-section">
              <div className="vlab-section-title">Opzioni Fisiche</div>
              <div className="vlab-options-grid" role="group" aria-label="Opzioni fisiche di simulazione">
                <button
                  type="button"
                  className={`btn btn-sm btn-toggle ${breeding ? 'is-active' : ''}`}
                  aria-pressed={breeding}
                  onClick={() => setBreeding((b) => !b)}
                >
                  <span className="toggle-dot" aria-hidden="true" />
                  <span>Breeding: {breeding ? 'ON' : 'OFF'}</span>
                </button>
                <button
                  type="button"
                  className={`btn btn-sm btn-toggle ${resonanceMode === 'correlazione_L9' ? 'is-active' : ''}`}
                  aria-pressed={resonanceMode === 'correlazione_L9'}
                  onClick={() => setResonanceMode((m) => (m === 'janis_inf' ? 'correlazione_L9' : 'janis_inf'))}
                >
                  <span className="toggle-dot" aria-hidden="true" />
                  {resonanceMode === 'janis_inf' ? <span><MathFormula latex="I_{\infty,c}" /> / Emp.</span> : <span>Corr. empirica</span>}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm btn-toggle ${selectedBranch === 'theta_2' ? 'btn-alert is-alert' : 'is-safe'}`}
                  aria-pressed={selectedBranch === 'theta_2'}
                  onClick={() => setSelectedBranch((b) => (b === 'theta_1' ? 'theta_2' : 'theta_1'))}
                >
                  <span className="toggle-dot" aria-hidden="true" />
                  {selectedBranch === 'theta_1' ? <span>θ<sub>1</sub> Stabile</span> : <span>θ<sub>2</sub> Instabile</span>}
                </button>
                <button
                  type="button"
                  disabled={!canPerturb && !perturbOn}
                  className={`btn btn-sm btn-toggle ${perturbOn ? 'btn-alert is-alert' : 'btn-thermal'}`}
                  aria-pressed={perturbOn}
                  onClick={() => setPerturbOn((v) => !v)}
                >
                  <Flame size={13} aria-hidden="true" />
                  <span>{perturbOn ? 'Ferma T↑' : 'ΔT +20 °C'}</span>
                </button>
              </div>
            </div>

            {/* Sezione C — Burnup & Scenari */}
            <div className="vlab-section">
              <div className="vlab-section-title">Burnup &amp; Scenari</div>
              {hasBurnup && (
                <>
                  <ControlSlider
                    label="Burnup (0 → t*)"
                    ariaLabel="Giorno di burnup nel Virtual Lab"
                    value={clampedDay}
                    min={0}
                    max={Number(maxDay.toFixed(1))}
                    step={1}
                    decimals={0}
                    unit="gg"
                    defaultValue={0}
                    accent="neutral"
                    autoLoopMode="loop"
                    reducedMotion={reducedMotion}
                    hideAutoPlay
                    onChange={(v) => {
                      setPlaying(false);
                      setDay(v);
                    }}
                  />
                  <div className="btn-row-flex-fill vlab-burnup-actions">
                    <button
                      type="button"
                      className={`btn btn-sm vlab-play-btn ${playing ? 'is-playing' : ''}`}
                      style={{ flex: 1 }}
                      disabled={reducedMotion}
                      onClick={() => {
                        if (clampedDay >= maxDay - 1) setDay(0);
                        setPlaying((p) => !p);
                      }}
                    >
                      {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                      <span>{playing ? 'Pausa' : 'Anima'}</span>
                    </button>
                    <SegmentedControl<'1' | '2' | '4'>
                      ariaLabel="Velocità animazione Virtual Lab"
                      className="vlab-speed-seg"
                      value={String(speed) as '1' | '2' | '4'}
                      onChange={(v) => setSpeed(Number(v) as 1 | 2 | 4)}
                      options={[
                        { value: '1', label: '1×' },
                        { value: '2', label: '2×' },
                        { value: '4', label: '4×' },
                      ]}
                    />
                  </div>
                </>
              )}

              <div className="virtual-lab-qa-grid" role="group" aria-label="Preset rapidi di simulazione">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => applyQaScenario('nominal')}
                  title="Overlay U+Th, pari parametri (e=12%, ρ₀=5000), I∞ JANIS, θ₁, ΔT Off, Nocciolo 3D"
                >
                  Nominale
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => applyQaScenario('equal_t')}
                  title="Overlay U+Th a pari durata t* (10.47 mesi), e=12%, ρ₀=5000, θ₁, Nocciolo 3D"
                >
                  <span>Pari t<sup>*</sup></span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => applyQaScenario('instability_theta2')}
                  title="Overlay U+Th sul ramo instabile θ₂ con ΔT = +20 °C ON in vista Micro-Cella"
                >
                  <span>Instabilità θ<sub>2</sub></span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => applyQaScenario('limit_l9_s5')}
                  title="Solo Torio con correlazione empirica (e = 12%, ρ₀ = 5000 pcm): evidenzia il superamento del limite di densità solida"
                >
                  Limite solido
                </button>
              </div>
            </div>
            </div>
          </div>

          <NeutronCycleWidget
            primaryCycle={primaryCycle}
            overlayBoth={overlayBoth}
            primaryState={microStatePrimary}
            overlayState={microStateOverlay}
            selectedBranch={selectedBranch}
            fluxRatio={fluxRatio}
            burnupFraction={maxDay > 0 ? Math.min(1, clampedDay / maxDay) : 0}
            deltaRhoPcm={
              perturbOn
                ? (perturbation?.delta_rho_pcm ?? (overlayBoth ? overlayPerturbation?.delta_rho_pcm ?? null : null))
                : null
            }
            isStable={
              perturbOn
                ? (perturbation?.is_stable ?? (overlayBoth ? overlayPerturbation?.is_stable ?? null : null))
                : null
            }
            reducedMotion={reducedMotion}
          />
        </aside>

        {/* Colonna 2: Centro operativo simmetrico (Barra unica -> KPI 4 col -> Workspace 50% / 50% -> Soglie full-width) */}
        <div className="virtual-lab-stage">
          {/* 1. Barra superiore unica */}
          <div className="virtual-lab-toolbar">
            <div className="vlab-toolbar-group">
              <SegmentedControl<'overlay' | 'U_Pu' | 'Th_U'>
                ariaLabel="Modalità di visualizzazione cicli nel Virtual Lab"
                value={labMode}
                onChange={setLabMode}
                options={[
                  {
                    value: 'overlay',
                    tone: 'overlay',
                    label: (
                      <>
                        <Layers size={13} aria-hidden="true" />
                        <span>Sovrapponi U + Th</span>
                      </>
                    ),
                  },
                  { value: 'U_Pu', tone: 'uranium', label: 'Solo Uranio' },
                  { value: 'Th_U', tone: 'thorium', label: 'Solo Torio' },
                ]}
              />

              {overlayBoth && (
                <SegmentedControl<'same_params' | 'same_duration'>
                  ariaLabel="Criterio di confronto sovrapposto"
                  value={overlayCriterion}
                  onChange={setOverlayCriterion}
                  options={[
                    { value: 'same_params', label: <span>Pari (e, ρ<sub>0</sub>)</span> },
                    { value: 'same_duration', label: <span>Pari t<sup>*</sup></span> },
                  ]}
                />
              )}
            </div>

            <div className="vlab-toolbar-group">
              <div className="vlab-plant-anchor" ref={plantAnchorRef}>
                <button
                  type="button"
                  className={`btn btn-sm vlab-plant-btn ${plantOpen ? 'btn-active-neutral' : ''}`}
                  aria-expanded={plantOpen}
                  onClick={() => setPlantOpen((o) => !o)}
                  title="Parametri nominali d'impianto (clicca per regolare P, V, T)"
                >
                  <SlidersHorizontal size={12} aria-hidden="true" />
                  <span className="vlab-plant-label">Impianto:</span>
                  <span className="mono vlab-plant-values">
                    {powerMw.toFixed(0)} MW · {volumeM3.toFixed(2)} m³ · {tempC.toFixed(0)} °C
                  </span>
                </button>
                {plantOpen && (
                  <div className="card vlab-plant-popover" role="dialog" aria-label="Parametri d'impianto">
                    <div className="vlab-plant-popover-head">
                      <span>Parametri d&apos;Impianto</span>
                      <button
                        type="button"
                        className="ghost-icon-btn"
                        style={{ width: 26, height: 26, minHeight: 26, minWidth: 26, padding: 0 }}
                        onClick={() => setPlantOpen(false)}
                        aria-label="Chiudi parametri impianto"
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="virtual-lab-plant-sliders">
                      <ControlSlider
                        label="Potenza Termica P"
                        ariaLabel="Potenza termica di progetto nel Virtual Lab"
                        value={powerMw}
                        min={1000}
                        max={4500}
                        step={50}
                        decimals={0}
                        unit="MW"
                        defaultValue={3000}
                        accent="neutral"
                        reducedMotion={reducedMotion}
                        onChange={setPowerMw}
                      />
                      <ControlSlider
                        label="Volume Attivo V"
                        ariaLabel="Volume attivo del nocciolo nel Virtual Lab"
                        value={volumeM3}
                        min={15}
                        max={60}
                        step={0.5}
                        decimals={2}
                        unit="m³"
                        defaultValue={33.85}
                        accent="neutral"
                        reducedMotion={reducedMotion}
                        onChange={setVolumeM3}
                      />
                      <ControlSlider
                        label="Temperatura T (155 bar)"
                        ariaLabel="Temperatura operativa media del moderatore nel Virtual Lab"
                        value={tempC}
                        min={260}
                        max={325}
                        step={1}
                        decimals={0}
                        unit="°C"
                        defaultValue={300}
                        accent="neutral"
                        reducedMotion={reducedMotion}
                        onChange={setTempC}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="view-mode-pills" role="group" aria-label="Vista 3D">
                <button type="button" className={stage3DView === 'core' ? 'active' : ''} onClick={() => setStage3DView('core')}>
                  <Atom size={13} aria-hidden="true" />
                  <span>Nocciolo 3D</span>
                </button>
                <button type="button" className={stage3DView === 'micro' ? 'active' : ''} onClick={() => setStage3DView('micro')}>
                  <Cpu size={13} aria-hidden="true" />
                  <span>Micro-Cella</span>
                </button>
              </div>
              <button
                type="button"
                className="ghost-icon-btn vlab-reset-btn"
                onClick={resetAll}
                aria-label="Ripristina parametri nominali Virtual Lab"
                title="Ripristina parametri nominali"
              >
                <RotateCcw size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* 2. Barra KPI live a 4 colonne SUBITO sotto la barra superiore */}
          <div className="vlab-kpi-wrap">
            {overlayBoth && (points || overlayData?.ovPts) ? (
              <div className="delta-strip virtual-lab-delta-strip">
                <div>
                  <div className="kpi-label">
                    <span>Moderazione {selectedBranch === 'theta_1' ? <>θ<sub>1</sub></> : <>θ<sub>2</sub></>}</span>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                    <span style={{ color: '#22D3EE' }}>{activeTheta !== null ? activeTheta.toFixed(2) : 'Sottocrit.'}</span> vs{' '}
                    <span style={{ color: '#F59E0B' }}>{overlayActiveTheta !== null ? overlayActiveTheta.toFixed(2) : 'Sottocrit.'}</span>
                  </div>
                </div>
                <div>
                  <div className="kpi-label"><span>Durata t<sup>*</sup></span></div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                    <span style={{ color: '#22D3EE' }}>{burnup ? burnup.t_star_months.toFixed(2) : '—'}</span> vs{' '}
                    <span style={{ color: '#F59E0B' }}>{overlayData?.ovBurnup ? overlayData.ovBurnup.t_star_months.toFixed(2) : '—'}</span>{' '}
                    <span style={{ fontSize: '0.76rem', color: '#94A3B8', fontWeight: 500 }}>mesi</span>
                  </div>
                </div>
                <div>
                  <div className="kpi-label">
                    <span>
                      <Iso mass={10} el="B" />({clampedDay > 0 ? 't' : '0'}) [ppm]
                    </span>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem', color: '#A855F7' }}>
                    {points ? primaryBoronPpm.toFixed(1) : '—'} vs {overlayData?.ovPts ? ovBoronPpm.toFixed(1) : '—'}
                  </div>
                </div>
                <div>
                  <div className="kpi-label">Consumo specifico</div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                    <span style={{ color: '#22D3EE' }}>{burnup ? burnup.specific_fiss_consumption_g_per_MWd.toFixed(2) : '—'}</span> vs{' '}
                    <span style={{ color: '#F59E0B' }}>{overlayData?.ovBurnup ? overlayData.ovBurnup.specific_fiss_consumption_g_per_MWd.toFixed(2) : '—'}</span>{' '}
                    <span style={{ fontSize: '0.74rem', color: '#94A3B8', fontWeight: 500 }}>g/MWd</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="delta-strip virtual-lab-delta-strip">
                <div>
                  <div className="kpi-label">
                    <span>Moderazione {selectedBranch === 'theta_1' ? <>θ<sub>1</sub></> : <>θ<sub>2</sub></>} · Fissile</span>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem', color: primaryCycle === 'U_Pu' ? '#22D3EE' : '#F59E0B' }}>
                    {activeTheta !== null ? activeTheta.toFixed(2) : 'Sottocritico'}{' '}
                    <span style={{ fontSize: '0.76rem', color: '#94A3B8', fontWeight: 500 }}>
                      · {(fissileRem * 100).toFixed(0)}% N<sub>1</sub>
                    </span>
                  </div>
                </div>
                <div>
                  <div className="kpi-label"><span>Durata t<sup>*</sup> · Ciclo</span></div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem', color: primaryCycle === 'U_Pu' ? '#22D3EE' : '#F59E0B' }}>
                    {burnup ? `${burnup.t_star_months.toFixed(2)} mesi` : '—'}{' '}
                    <span style={{ fontSize: '0.76rem', color: '#94A3B8', fontWeight: 500 }}>
                      ({Math.round((clampedDay / maxDay) * 100)}%)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="kpi-label">
                    <span>
                      <Iso mass={10} el="B" />({clampedDay > 0 ? 't' : '0'}) [ppm]
                    </span>
                  </div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem', color: '#A855F7' }}>
                    {points ? primaryBoronPpm.toFixed(1) : '—'}{' '}
                    <span style={{ fontSize: '0.76rem', color: '#94A3B8', fontWeight: 500 }}>
                      ({(boronFrac * 100).toFixed(0)}%)
                    </span>
                  </div>
                </div>
                <div>
                  <div className="kpi-label"><span>Flusso · Consumo</span></div>
                  <div className="mono" style={{ fontWeight: 700, fontSize: '0.9rem', color: '#38BDF8' }}>
                    {fluxRatio.toFixed(2)}×{' '}
                    <span style={{ fontSize: '0.76rem', color: '#94A3B8', fontWeight: 500 }}>
                      · {burnup ? `${burnup.specific_fiss_consumption_g_per_MWd.toFixed(2)} g/MWd` : '—'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {perturbOn && (perturbation || (overlayBoth && overlayPerturbation)) && (() => {
              const refPert = perturbation ?? overlayPerturbation!;
              const anyUnstable =
                (perturbation && !perturbation.is_stable) ||
                (overlayBoth && overlayPerturbation && !overlayPerturbation.is_stable);
              return (
                <div
                  className={`vlab-dt-badge ${anyUnstable ? 'is-alert' : 'is-safe'}`}
                  role="status"
                  title={`Coefficiente di temperatura α_T: ${
                    perturbation
                      ? `${primaryCycle === 'U_Pu' ? 'Uranio' : 'Torio'} ${perturbation.alpha_T_pcm_per_K > 0 ? '+' : ''}${perturbation.alpha_T_pcm_per_K.toFixed(1)} pcm/K`
                      : ''
                  }${
                    overlayBoth && overlayPerturbation
                      ? `${perturbation ? ' · ' : ''}Torio ${overlayPerturbation.alpha_T_pcm_per_K > 0 ? '+' : ''}${overlayPerturbation.alpha_T_pcm_per_K.toFixed(1)} pcm/K`
                      : ''
                  }`}
                >
                  <Flame size={13} aria-hidden="true" />
                  <span>ΔT = +20 °C:</span>
                  <span className="mono">
                    Δρ ={' '}
                    {perturbation
                      ? `${perturbation.delta_rho_pcm > 0 ? '+' : ''}${perturbation.delta_rho_pcm.toFixed(0)}`
                      : `${refPert.delta_rho_pcm > 0 ? '+' : ''}${refPert.delta_rho_pcm.toFixed(0)}`}
                    {perturbation && overlayBoth && overlayPerturbation
                      ? ` vs ${overlayPerturbation.delta_rho_pcm > 0 ? '+' : ''}${overlayPerturbation.delta_rho_pcm.toFixed(0)}`
                      : ''}{' '}
                    pcm
                  </span>
                  <span className="mono" style={{ opacity: 0.85 }}>
                    (α<sub>T</sub>:{' '}
                    {perturbation
                      ? `${perturbation.alpha_T_pcm_per_K > 0 ? '+' : ''}${perturbation.alpha_T_pcm_per_K.toFixed(1)}`
                      : `${refPert.alpha_T_pcm_per_K > 0 ? '+' : ''}${refPert.alpha_T_pcm_per_K.toFixed(1)}`}
                    {perturbation && overlayBoth && overlayPerturbation
                      ? ` vs ${overlayPerturbation.alpha_T_pcm_per_K > 0 ? '+' : ''}${overlayPerturbation.alpha_T_pcm_per_K.toFixed(1)}`
                      : ''}{' '}
                    pcm/K)
                  </span>
                </div>
              );
            })()}
          </div>

          {/* 3. Workspace principale affiancato 50% / 50% alla stessa altezza generosa (>=480px) */}
          <div className={`vlab-workspace ${expandedPane ? 'is-single-pane' : ''}`}>
            {/* Colonna SINISTRA (50%): Grafico interattivo completo con header pulito a 2 righe max */}
            {expandedPane !== '3d' && (
              <div className="vlab-pane vlab-pane-charts virtual-lab-charts-grid">
                <div className="vlab-pane-header">
                  <div className="vlab-pane-title-group">
                    <span className="vlab-pane-title">
                      {chartTab === 'kinf' ? (
                        <span className="chem-sub">Criticità k<sub>∞</sub>(θ)</span>
                      ) : chartTab === 'factors' ? (
                        '4 Fattori'
                      ) : (
                        'Evoluzione Burnup'
                      )}
                    </span>
                    {overlayBoth && <span className="vlab-pane-mode-tag">U + Th</span>}
                  </div>

                  <div className="vlab-pane-header-actions">
                    <SegmentedControl<'kinf' | 'factors' | 'burnup'>
                      role="tablist"
                      ariaLabel="Grafici interattivi Virtual Lab"
                      value={chartTab}
                      onChange={setChartTab}
                      options={[
                        { value: 'kinf', label: <span className="chem-sub">Criticità k<sub>∞</sub></span> },
                        { value: 'factors', label: '4 Fattori' },
                        { value: 'burnup', label: 'Burnup' },
                      ]}
                    />

                    <button
                      type="button"
                      className={`ghost-icon-btn vlab-pane-expand ${expandedPane === 'charts' ? 'is-active' : ''}`}
                      onClick={() => setExpandedPane((p) => (p === 'charts' ? null : 'charts'))}
                      aria-label={expandedPane === 'charts' ? 'Ripristina vista affiancata' : 'Espandi pannello grafici'}
                      title={expandedPane === 'charts' ? 'Ripristina vista affiancata 50/50' : 'Espandi solo Grafici'}
                    >
                      {expandedPane === 'charts' ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
                    </button>
                  </div>
                </div>

                <div className="vlab-pane-body vlab-pane-charts-body">
                  {chartTab !== 'burnup' ? (
                    <ModerationChart
                      cycle={primaryCycle}
                      curve={curve}
                      points={points}
                      selectedBranch={selectedBranch}
                      perturbation={perturbation}
                      overlayCycle={overlayBoth ? 'Th_U' : undefined}
                      overlayCurve={overlayBoth ? overlayData?.ovCurve : undefined}
                      overlayPoints={overlayBoth ? overlayData?.ovPts : undefined}
                      overlayPerturbation={overlayPerturbation}
                      view={chartTab}
                      onViewChange={(next) => setChartTab(next)}
                      hideTitle
                      hideViewToggle
                      hideExpandButton
                      tall={expandedPane !== 'charts'}
                      compact
                      hideFigureCaption
                      modalControls={moderationModalControls}
                    />
                  ) : overlayBoth && burnup && overlayData?.ovBurnup ? (
                    <ComparisonOverlayChart
                      uHistory={burnup.history}
                      thHistory={overlayData.ovBurnup.history}
                      metric={overlayMetric}
                      currentDay={clampedDay}
                      compact
                      hideTitle
                      hideFigureCaption
                      hideExpandButton
                      tall={expandedPane !== 'charts'}
                      modalControls={burnupModalControls}
                      subHeaderControls={
                        <SegmentedControl<ComparisonMetric>
                          ariaLabel="Metrica confronto burnup"
                          value={overlayMetric}
                          onChange={setOverlayMetric}
                          options={([
                            ['B10_ppm', <Iso key="b" mass={10} el="B" />],
                            ['phi_bar', <span key="p"><span className="sym-bar">Φ</span>(t)</span>],
                            ['k_eff', <span key="k" className="chem-sub">k<sub>eff</sub></span>],
                            ['fissile_pct', <span key="n1" className="chem-sub">N<sub>1</sub>%</span>],
                            ...(breeding ? [['breeding_pct', <span key="n3" className="chem-sub">N<sub>3</sub>%</span>]] : []),
                          ] as Array<[ComparisonMetric, React.ReactNode]>).map(([val, lbl]) => ({
                            value: val,
                            label: lbl,
                          }))}
                        />
                      }
                      onScrubDay={(d) => {
                        setPlaying(false);
                        setDay(d);
                      }}
                    />
                  ) : (() => {
                    const activeBurnup = burnup ?? (overlayBoth ? overlayData?.ovBurnup ?? null : null);
                    const activeBurnupCycle: CycleType = burnup ? primaryCycle : 'Th_U';
                    return activeBurnup ? (
                      <BurnupChart
                        cycle={activeBurnupCycle}
                        history={activeBurnup.history}
                        currentDay={clampedDay}
                        tStarDays={activeBurnup.t_star_days}
                        compact
                        hideTitle
                        hideFigureCaption
                        hideExpandButton
                        tall={expandedPane !== 'charts'}
                        modalControls={burnupModalControls}
                        onScrubDay={(d) => {
                          setPlaying(false);
                          setDay(d);
                        }}
                      />
                    ) : (
                      <div className="vlab-empty-chart">
                        Reattore sottocritico con questi parametri: aumenta l&apos;arricchimento <MathFormula latex="e" /> o riduci <MathFormula latex="\rho_0" /> per calcolare il burnup.
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {/* Colonna DESTRA (50%): Stage 3D completo alla stessa altezza della colonna sinistra */}
            {expandedPane !== 'charts' && (
              <div className={`vlab-pane vlab-pane-3d virtual-lab-3d-row ${expandedPane === '3d' ? 'is-solo-3d' : ''}`}>
                <div className="vlab-pane-header">
                  <span className="vlab-pane-title">
                    {stage3DView === 'core' ? 'Stage 3D · Nocciolo' : 'Stage 3D · Micro-Cella'}
                    {' · '}
                    {overlayBoth ? (
                      'Duale U + Th'
                    ) : primaryCycle === 'U_Pu' ? (
                      <>Uranio (<Iso mass={235} el="U" />)</>
                    ) : (
                      <>Torio (<Iso mass={233} el="U" />)</>
                    )}
                  </span>
                  <button
                    type="button"
                    className={`ghost-icon-btn vlab-pane-expand ${expandedPane === '3d' ? 'is-active' : ''}`}
                    onClick={() => setExpandedPane((p) => (p === '3d' ? null : '3d'))}
                    aria-label={expandedPane === '3d' ? 'Ripristina vista affiancata' : 'Espandi pannello 3D'}
                    title={expandedPane === '3d' ? 'Ripristina vista affiancata 50/50' : 'Espandi solo 3D'}
                  >
                    {expandedPane === '3d' ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
                  </button>
                </div>

                <div className="vlab-pane-body vlab-pane-3d-body">
                  {overlayBoth ? (
                    stage3DView === 'core' ? (
                      overlayData?.ovPts && overlayData?.ovBurnup ? (
                        <>
                          <div className={`vlab-dual-3d-grid ${expandedPane === '3d' ? 'is-side-by-side' : 'is-stacked'}`}>
                            <ReactorCore3D
                              cycle="U_Pu"
                              hOverD={hOverD}
                              fluxIntensity={points && primaryPhiBar > 0 ? mapAbsoluteFluxToVisualIntensity(primaryPhiBar) : 0.36}
                              boronFraction={points ? mapBoronPpmToVisualFraction(primaryBoronPpm) : 0}
                              thermalDeltaRho={perturbation ? perturbation.delta_rho_pcm : 0}
                              burnupProgress={burnup ? Math.min(1, clampedDay / burnup.t_star_days) : 0}
                              fissileRemaining={fissileRem}
                              fissileDensityFactor={points && primaryN1 > 0 ? mapFissileDensityToVisualFraction(primaryN1) : 0.2}
                              breedingFraction={breeding && curPt && burnup ? Math.min(1, curPt.N_3 / (burnup.history[0].N_1 * 0.25)) : 0}
                              leakageFraction={primaryLeak}
                              volumeRatio={volumeRatio}
                              powerDensityFactor={powerDensityFactor}
                              waterDensityRatio={waterDensityRatio}
                              isSubcritical={!points}
                              reducedMotion={reducedMotion}
                              height="100%"
                              compactHud
                              hideFooterLegend={expandedPane !== '3d'}
                              hideExpandButton
                              syncBus={labSyncBus}
                              hideDock={useSharedVlabDock}
                              hideHeaderControls={useSharedVlabDock}
                              controlRef={vlabActionsRef}
                              onControlStateChange={setVlabCtrlState}
                              label={
                                <>
                                  Uranio (<Iso mass={235} el="U" />)
                                </>
                              }
                              telemetry={points && curPt ? { enrichmentPct: e * 100, tStarMonths: burnup?.t_star_months, kEff: opKeffPrimary, theta: perturbation ? perturbation.theta_after : clampedDay > 0 ? points.theta_1 : activeTheta ?? points.theta_1, boronPpm: primaryBoronPpm } : undefined}
                            />
                            <ReactorCore3D
                              cycle="Th_U"
                              hOverD={hOverD}
                              fluxIntensity={ovPhiBar > 0 ? mapAbsoluteFluxToVisualIntensity(ovPhiBar) : 0.36}
                              boronFraction={mapBoronPpmToVisualFraction(ovBoronPpm)}
                              thermalDeltaRho={overlayPerturbation ? overlayPerturbation.delta_rho_pcm : 0}
                              burnupProgress={Math.min(1, clampedDay / overlayData.ovBurnup.t_star_days)}
                              fissileRemaining={ovPt ? ovPt.N_1 / overlayData.ovBurnup.history[0].N_1 : 1}
                              fissileDensityFactor={ovN1 > 0 ? mapFissileDensityToVisualFraction(ovN1) : 0.2}
                              breedingFraction={breeding && ovPt ? Math.min(1, ovPt.N_3 / (overlayData.ovBurnup.history[0].N_1 * 0.25)) : 0}
                              leakageFraction={ovLeak}
                              volumeRatio={volumeRatio}
                              powerDensityFactor={powerDensityFactor}
                              waterDensityRatio={waterDensityRatio}
                              isSubcritical={!overlayData.ovPts}
                              reducedMotion={reducedMotion}
                              height="100%"
                              compactHud
                              hideFooterBoron={expandedPane !== '3d'}
                              dualLegend={expandedPane !== '3d'}
                              hideExpandButton
                              syncBus={labSyncBus}
                              hideDock={useSharedVlabDock}
                              hideHeaderControls={useSharedVlabDock}
                              label={
                                <>
                                  Torio (<Iso mass={233} el="U" />)
                                </>
                              }
                              telemetry={ovPt ? { enrichmentPct: overlayData.ovE * 100, tStarMonths: overlayData.ovBurnup.t_star_months, kEff: opKeffOverlay, theta: overlayPerturbation ? overlayPerturbation.theta_after : clampedDay > 0 ? overlayData.ovPts.theta_1 : overlayActiveTheta ?? overlayData.ovPts.theta_1, boronPpm: ovBoronPpm } : undefined}
                            />
                          </div>
                          {useSharedVlabDock && (
                            <SharedReactorDock
                              ctrlState={vlabCtrlState}
                              actionsRef={vlabActionsRef}
                              isLinked={isLinked}
                              onToggleLinked={() => labSyncBus.setLinked(!isLinked)}
                              compact
                            />
                          )}
                        </>
                      ) : (
                        singleStage3D
                      )
                    ) : overlayData?.ovPts ? (
                      <div className={`vlab-dual-3d-grid ${expandedPane === '3d' ? 'is-side-by-side' : 'is-stacked'}`}>
                        <NeutronChain3D
                          cycle="U_Pu"
                          theta={microStatePrimary?.theta ?? activeTheta ?? points?.theta_1 ?? 10}
                          resonanceMode={resonanceMode}
                          thermalDeltaRho={perturbation ? perturbation.delta_rho_pcm : 0}
                          selectedBranch={selectedBranch}
                          resonanceEscapeP={microStatePrimary?.p}
                          thermalUtilizationF={microStatePrimary?.f}
                          effectiveI={microStatePrimary?.I_b}
                          enrichment={e}
                          waterDensityRatio={waterDensityRatio}
                          powerDensityFactor={powerDensityFactor}
                          reducedMotion={reducedMotion}
                          height="100%"
                          hideExpandButton
                          label={
                            <>
                              Uranio (<Iso mass={235} el="U" />)
                            </>
                          }
                        />
                        <NeutronChain3D
                          cycle="Th_U"
                          theta={microStateOverlay?.theta ?? overlayActiveTheta ?? overlayData.ovPts.theta_1}
                          resonanceMode={resonanceMode}
                          thermalDeltaRho={overlayPerturbation ? overlayPerturbation.delta_rho_pcm : 0}
                          selectedBranch={selectedBranch}
                          resonanceEscapeP={microStateOverlay?.p}
                          thermalUtilizationF={microStateOverlay?.f}
                          effectiveI={microStateOverlay?.I_b}
                          enrichment={overlayData.ovE}
                          waterDensityRatio={waterDensityRatio}
                          powerDensityFactor={powerDensityFactor}
                          reducedMotion={reducedMotion}
                          height="100%"
                          hideExpandButton
                          label={
                            <>
                              Torio (<Iso mass={233} el="U" />)
                            </>
                          }
                        />
                      </div>
                    ) : (
                      singleStage3D
                    )
                  ) : (
                    singleStage3D
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Riga 2 full-width: Fascia collassabile Soglie S1–S5 sotto entrambi i box allineati */}
        <details
          className="collapsible-box vlab-safety-bar"
          open={safetyOpen}
          onToggle={(e) => setSafetyOpen(e.currentTarget.open)}
        >
          <summary className="vlab-safety-bar-summary">
            <div className="vlab-safety-bar-left">
              <span>
                Vincoli Fisici e di Sicurezza{' '}
                {activeAlert ? (
                  <span style={{ color: activeAlert.severity === 'danger' ? '#FB7185' : '#F59E0B', fontWeight: 600 }}>
                    · {activeAlert.code}: <RichPhysicsText text={activeAlert.title} />
                  </span>
                ) : (
                  '(Tutti conformi)'
                )}
              </span>
              <div className="safety-pill-strip vlab-safety-inline-pills" aria-hidden="true">
                {diagnostics.map((d) => (
                  <span key={d.code} className={`safety-micro-pill ${d.severity}`} title={`${d.code}: ${d.title}`}>
                    <span className={`safety-status-dot ${d.severity}`} />
                    <span>{d.code}</span>
                  </span>
                ))}
              </div>
            </div>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <SafetyBanner diagnostics={diagnostics} compact columns={2} />
        </details>
      </div>
    </section>
  );
};
