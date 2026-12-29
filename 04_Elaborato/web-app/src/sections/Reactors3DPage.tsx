import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Gauge,
  HelpCircle,
  Link2,
  Pause,
  Play,
  RotateCcw,
  Settings,
  Unlink,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  HeroHudSnapshot,
  HeroScenario,
  NeutronKinematicsSample,
  ReactorCore3D,
  ReactorCoreControlActions,
  ReactorCoreControlState,
} from '../components/ReactorCore3D';
import { NeutronKineticsPanel } from '../components/NeutronKineticsPanel';
import { useReactorCoreSync } from '../components/reactorCoreSync';
import { MathFormula } from '../components/MathFormula';
import { Iso } from '../components/ChemFormula';
import {
  buildCoreParameters,
  computeState,
  prepareCrossSections,
  solveThetaOperatingPoints,
  runBurnupAndPoison,
  HD_OPT_B2,
} from '../physics/reactorEngine';
import {
  mapAbsoluteFluxToVisualIntensity,
  mapBoronPpmToVisualFraction,
  mapFissileDensityToVisualFraction,
  type ParticleDensityPreset,
  SPECIES_COLORS_3D,
} from '../physics/neutronics3DModel';

interface Reactors3DPageProps {
  reducedMotion: boolean;
}

type ReactorViewMode = 'dual' | 'U_Pu' | 'Th_U';

const SPEED_OPTIONS = [0.25, 0.5, 1.0, 1.5] as const;
const PARTICLE_SCALE_OPTIONS = [1, 2, 3] as const;
const DENSITY_OPTIONS: ReadonlyArray<{ id: ParticleDensityPreset; label: string }> = [
  { id: 'low', label: 'Poche' },
  { id: 'normal', label: 'Media' },
  { id: 'high', label: 'Tante' },
];

const DEFAULT_CONTROL_STATE: ReactorCoreControlState = {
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

interface KineticsBus {
  emit: (sample: NeutronKinematicsSample) => void;
  reset: () => void;
  subscribe: (fn: (samples: NeutronKinematicsSample[]) => void) => () => void;
}

function createKineticsBus(): KineticsBus {
  let samples: NeutronKinematicsSample[] = [];
  const listeners = new Set<(s: NeutronKinematicsSample[]) => void>();
  const notify = () => {
    listeners.forEach((fn) => fn(samples));
  };
  return {
    emit(sample) {
      if (samples.length > 0 && samples[samples.length - 1].isSingleMode !== sample.isSingleMode) {
        samples = [sample];
      } else {
        const next = samples.length >= 140 ? samples.slice(samples.length - 139) : samples.slice();
        next.push(sample);
        samples = next;
      }
      notify();
    },
    reset() {
      samples = [];
      notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      fn(samples);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

const LiveKineticsPanel: React.FC<{
  bus: KineticsBus;
  cycle: 'U_Pu' | 'Th_U';
  isSingleMode: boolean;
  hOverD: number;
  phiBar: number;
  theta: number;
  enrichment: number;
  boronPpm: number;
}> = ({ bus, cycle, isSingleMode, hOverD, phiBar, theta, enrichment, boronPpm }) => {
  const [samples, setSamples] = useState<NeutronKinematicsSample[]>([]);
  useEffect(() => bus.subscribe(setSamples), [bus]);
  return (
    <NeutronKineticsPanel
      cycle={cycle}
      samples={samples}
      isSingleMode={isSingleMode}
      hOverD={hOverD}
      phiBar={phiBar}
      theta={theta}
      enrichment={enrichment}
      boronPpm={boronPpm}
    />
  );
};

export const Reactors3DPage: React.FC<Reactors3DPageProps> = ({ reducedMotion }) => {
  const [viewMode, setViewMode] = useState<ReactorViewMode>('dual');
  const syncBus = useReactorCoreSync(true);
  const [isLinked, setIsLinked] = useState<boolean>(() => syncBus.isLinked());
  const [showPhysicsDrawer, setShowPhysicsDrawer] = useState(false);
  const [showLevelsPopover, setShowLevelsPopover] = useState(false);
  const [ctrlState, setCtrlState] = useState<ReactorCoreControlState>(DEFAULT_CONTROL_STATE);
  const [heroHud, setHeroHud] = useState<HeroHudSnapshot | null>(null);

  const kineticsBus = useMemo(() => createKineticsBus(), []);
  const levelsWrapRef = useRef<HTMLDivElement | null>(null);
  const primaryActionsRef = useRef<ReactorCoreControlActions | null>(null);
  const heroStripRef = useRef<HTMLDivElement | null>(null);
  const lastEventSeqRef = useRef<number>(0);

  useEffect(() => {
    const el = heroStripRef.current;
    if (!el) return;
    if (reducedMotion || ctrlState.simPaused || !ctrlState.trackSingleNeutron) {
      el.getAnimations?.().forEach((a) => a.cancel());
      return;
    }
    const kind = heroHud?.lastEventKind;
    if (
      kind &&
      kind !== 'birth' &&
      heroHud?.lastEventSeq &&
      heroHud.lastEventSeq !== lastEventSeqRef.current
    ) {
      lastEventSeqRef.current = heroHud.lastEventSeq;
      const accent =
        heroHud.lastEventColor ??
        (kind === 'fission'
          ? viewMode === 'Th_U'
            ? '#F59E0B'
            : '#22D3EE'
          : kind === 'boron'
            ? '#A78BFA'
            : kind === 'leakage'
              ? '#FB7185'
              : kind === 'capture'
                ? '#94A3B8'
                : '#38BDF8');
      el.getAnimations?.().forEach((a) => a.cancel());
      el.animate(
        [
          {
            transform: 'scale(1)',
            borderColor: 'rgba(34, 211, 238, 0.42)',
            boxShadow: 'none',
          },
          {
            transform: 'scale(1.018)',
            borderColor: accent,
            boxShadow: `0 0 18px ${accent}55`,
            offset: 0.36,
          },
          {
            transform: 'scale(1)',
            borderColor: 'rgba(34, 211, 238, 0.42)',
            boxShadow: 'none',
          },
        ],
        { duration: 240, easing: 'ease-out', fill: 'none' },
      );
    }
  }, [
    heroHud?.lastEventSeq,
    heroHud?.lastEventKind,
    heroHud?.lastEventColor,
    reducedMotion,
    ctrlState.simPaused,
    ctrlState.trackSingleNeutron,
    viewMode,
  ]);

  useEffect(() => {
    kineticsBus.reset();
  }, [viewMode, kineticsBus]);

  const handleKinematicsSample = useCallback(
    (sample: NeutronKinematicsSample) => {
      kineticsBus.emit(sample);
    },
    [kineticsBus],
  );

  useEffect(() => {
    if (!showLevelsPopover) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (levelsWrapRef.current && !levelsWrapRef.current.contains(ev.target as Node)) {
        setShowLevelsPopover(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [showLevelsPopover]);

  useEffect(() => {
    setIsLinked(syncBus.isLinked());
    return syncBus.subscribeLinked(setIsLinked);
  }, [syncBus]);

  const summary = useMemo(() => {
    const core = buildCoreParameters({ P_th_MW: 3000, D_cm: 360 });
    const xs = prepareCrossSections(core);
    const e = 0.12;
    const rhoPcm = 5000;
    const KT = 1 / (1 - rhoPcm * 1e-5);
    const uPts = solveThetaOperatingPoints(core, xs, 'U_Pu', e, KT, 'janis_inf')!;
    const thPts = solveThetaOperatingPoints(core, xs, 'Th_U', e, KT, 'janis_inf')!;
    const uSim = runBurnupAndPoison(core, xs, 'U_Pu', e, uPts.theta_1, 'janis_inf', false, 1, 3000);
    const thSim = runBurnupAndPoison(core, xs, 'Th_U', e, thPts.theta_1, 'janis_inf', false, 1, 3000);
    const uLeak =
      1 -
      computeState(
        core,
        xs,
        'U_Pu',
        uSim.history[0].N_1,
        uSim.history[0].N_2,
        0,
        uSim.history[0].N_V,
        'janis_inf',
      ).P_NL;
    const thLeak =
      1 -
      computeState(
        core,
        xs,
        'Th_U',
        thSim.history[0].N_1,
        thSim.history[0].N_2,
        0,
        thSim.history[0].N_V,
        'janis_inf',
      ).P_NL;
    return { uPts, thPts, uSim, thSim, uLeak, thLeak };
  }, []);

  const useUnifiedControls = !reducedMotion && (viewMode !== 'dual' || isLinked);

  useEffect(() => {
    if (!useUnifiedControls) {
      setShowLevelsPopover(false);
    }
  }, [useUnifiedControls]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setShowLevelsPopover(false);
        setShowPhysicsDrawer(false);
        return;
      }
      if (!useUnifiedControls) return;
      if (e.key === ' ' && tag !== 'BUTTON') {
        e.preventDefault();
        primaryActionsRef.current?.toggleSimPaused();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        primaryActionsRef.current?.resetView();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [useUnifiedControls]);

  const handleToggleLinked = () => {
    syncBus.setLinked(!isLinked);
  };

  const showKineticsPanel = viewMode !== 'dual' && !showPhysicsDrawer && !reducedMotion;
  const autoCoreOpacityPct = Math.round(
    Math.max(
      0.05,
      Math.min(
        0.9,
        0.9 -
          Math.pow(
            Math.max(0, Math.min(1, (4.3 - 5.45 / Math.max(0.8, ctrlState.zoomLevel)) / (4.3 - 1.5))),
            0.85,
          ) *
            0.85,
      ),
    ) * 100,
  );

  return (
    <section className="reactors-page" aria-label="Studio 3D Reattori Uranio e Torio">
      {/* Barra superiore dedicata allo Studio 3D */}
      <div className="reactors-toolbar no-print">
        <div className="reactors-toolbar-title-group">
          <h1 className="reactors-page-title">Studio Reattori 3D</h1>
          <span className="reactors-meta-pill">
            <MathFormula latex="3000\,\text{MW}_{\text{th}}" /> · e = <span className="mono">12%</span> ·{' '}
            <MathFormula latex="H/D = 0.924" />
          </span>
        </div>

        <div className="segmented reactors-mode-segmented" role="group" aria-label="Layout noccioli 3D">
          <button
            type="button"
            className={viewMode === 'dual' ? 'active-neutral' : ''}
            aria-pressed={viewMode === 'dual'}
            onClick={() => setViewMode('dual')}
          >
            Duale U + Th
          </button>
          <button
            type="button"
            className={viewMode === 'U_Pu' ? 'active-u' : ''}
            aria-pressed={viewMode === 'U_Pu'}
            onClick={() => setViewMode('U_Pu')}
          >
            Solo Uranio
          </button>
          <button
            type="button"
            className={viewMode === 'Th_U' ? 'active-th' : ''}
            aria-pressed={viewMode === 'Th_U'}
            onClick={() => setViewMode('Th_U')}
          >
            Solo Torio
          </button>
        </div>

        <div className="reactors-toolbar-actions">
          {viewMode === 'dual' && !reducedMotion && (
            <button
              type="button"
              className={`btn btn-sm reactors-link-btn ${isLinked ? 'is-linked' : ''}`}
              aria-pressed={isLinked}
              onClick={handleToggleLinked}
              title={
                isLinked
                  ? 'Comandi e vista accoppiati tra i due reattori (clicca per separare i controlli)'
                  : 'Accoppia comandi e vista tra Uranio e Torio in una sola barra'
              }
            >
              <span className="canvas-link-dot" aria-hidden="true" />
              {isLinked ? <Link2 size={14} aria-hidden="true" /> : <Unlink size={14} aria-hidden="true" />}
              <span>{isLinked ? 'Comandi Accoppiati' : 'Comandi Indipendenti'}</span>
            </button>
          )}
          <button
            type="button"
            className={`btn btn-sm ${showPhysicsDrawer ? 'btn-active-neutral' : ''}`}
            aria-expanded={showPhysicsDrawer}
            onClick={() => setShowPhysicsDrawer((v) => !v)}
            title="Apri o chiudi la guida fisica e legenda del modello 3D"
          >
            <HelpCircle size={14} aria-hidden="true" />
            <span>Spiegazione Fisica</span>
          </button>
        </div>
      </div>

      {/* Area centrale: Canvas 3D + pannello laterale (Grafici E/v in vista singola o Guida Fisica) */}
      <div
        className={`reactors-workspace ${showPhysicsDrawer ? 'has-drawer' : showKineticsPanel ? 'has-kinetics-panel' : ''}`}
      >
        <div className="reactors-stage">
          {viewMode === 'dual' ? (
            <div className="grid-2 reactors-dual-grid">
              <ReactorCore3D
                cycle="U_Pu"
                hOverD={HD_OPT_B2}
                fluxIntensity={mapAbsoluteFluxToVisualIntensity(summary.uSim.phi_0)}
                boronFraction={mapBoronPpmToVisualFraction(summary.uSim.N_V_0_ppm_mass)}
                fissileDensityFactor={mapFissileDensityToVisualFraction(summary.uSim.history[0].N_1)}
                leakageFraction={summary.uLeak}
                reducedMotion={reducedMotion}
                height="100%"
                syncBus={syncBus}
                hideDock={useUnifiedControls}
                hideHeaderControls={useUnifiedControls}
                hideHeroOverlay={useUnifiedControls}
                compactHeroPill={useUnifiedControls}
                hideFooterLegend
                controlRef={primaryActionsRef}
                onControlStateChange={setCtrlState}
                onHeroHudUpdate={setHeroHud}
                label={
                  <>
                    Nocciolo Uranio (<Iso mass={235} el="U" />/<Iso mass={238} el="U" />)
                  </>
                }
                telemetry={{
                  tStarMonths: summary.uSim.t_star_months,
                  kEff: 1.0,
                  theta: summary.uPts.theta_1,
                  boronPpm: summary.uSim.N_V_0_ppm_mass,
                }}
              />
              <ReactorCore3D
                cycle="Th_U"
                hOverD={HD_OPT_B2}
                fluxIntensity={mapAbsoluteFluxToVisualIntensity(summary.thSim.phi_0)}
                boronFraction={mapBoronPpmToVisualFraction(summary.thSim.N_V_0_ppm_mass)}
                fissileDensityFactor={mapFissileDensityToVisualFraction(summary.thSim.history[0].N_1)}
                leakageFraction={summary.thLeak}
                reducedMotion={reducedMotion}
                height="100%"
                syncBus={syncBus}
                hideDock={useUnifiedControls}
                hideHeaderControls={useUnifiedControls}
                hideHeroOverlay={useUnifiedControls}
                compactHeroPill={useUnifiedControls}
                hideFooterLegend
                label={
                  <>
                    Nocciolo Torio (<Iso mass={233} el="U" />/<Iso mass={232} el="Th" />)
                  </>
                }
                telemetry={{
                  tStarMonths: summary.thSim.t_star_months,
                  kEff: 1.0,
                  theta: summary.thPts.theta_1,
                  boronPpm: summary.thSim.N_V_0_ppm_mass,
                }}
              />
            </div>
          ) : (
            <ReactorCore3D
              key={viewMode}
              cycle={viewMode}
              hOverD={HD_OPT_B2}
              fluxIntensity={mapAbsoluteFluxToVisualIntensity(
                viewMode === 'U_Pu' ? summary.uSim.phi_0 : summary.thSim.phi_0,
              )}
              boronFraction={mapBoronPpmToVisualFraction(
                viewMode === 'U_Pu' ? summary.uSim.N_V_0_ppm_mass : summary.thSim.N_V_0_ppm_mass,
              )}
              fissileDensityFactor={mapFissileDensityToVisualFraction(
                viewMode === 'U_Pu' ? summary.uSim.history[0].N_1 : summary.thSim.history[0].N_1,
              )}
              leakageFraction={viewMode === 'U_Pu' ? summary.uLeak : summary.thLeak}
              reducedMotion={reducedMotion}
              height="100%"
              hideDock={useUnifiedControls}
              hideHeaderControls={useUnifiedControls}
              hideHeroOverlay={useUnifiedControls}
              compactHeroPill={useUnifiedControls}
              hideFooterLegend={showKineticsPanel}
              controlRef={primaryActionsRef}
              onControlStateChange={setCtrlState}
              onHeroHudUpdate={setHeroHud}
              onKinematicsSample={handleKinematicsSample}
              label={
                viewMode === 'U_Pu' ? (
                  <>
                    Nocciolo Uranio (<Iso mass={235} el="U" />/<Iso mass={238} el="U" />)
                  </>
                ) : (
                  <>
                    Nocciolo Torio (<Iso mass={233} el="U" />/<Iso mass={232} el="Th" />)
                  </>
                )
              }
              telemetry={{
                tStarMonths: viewMode === 'U_Pu' ? summary.uSim.t_star_months : summary.thSim.t_star_months,
                kEff: 1.0,
                theta: viewMode === 'U_Pu' ? summary.uPts.theta_1 : summary.thPts.theta_1,
                boronPpm: viewMode === 'U_Pu' ? summary.uSim.N_V_0_ppm_mass : summary.thSim.N_V_0_ppm_mass,
              }}
            />
          )}
          {/* Legenda unica condivisa in modalità Duale (evita doppioni sotto entrambi i noccioli) */}
          {viewMode === 'dual' && !reducedMotion && (
            <div className="shared-3d-legend" style={{ marginTop: 6 }} aria-label="Legenda specie 3D condivisa">
              <span><span style={{ color: '#FEF9C3' }}>●</span> n veloce → <span style={{ color: SPECIES_COLORS_3D.neutronThermal }}>●</span> termico</span>
              <span><span style={{ color: SPECIES_COLORS_3D.neutronLeak }}>●</span> Fuga</span>
              <span><span style={{ color: SPECIES_COLORS_3D.oxygen }}>●</span><span style={{ color: SPECIES_COLORS_3D.hydrogen }}>●</span> <span className="chem-sub">H<sub>2</sub>O</span></span>
              <span><span style={{ color: SPECIES_COLORS_3D.uranium235 }}>●</span> <Iso mass={235} el="U" /> / <Iso mass={233} el="U" /></span>
              <span><span style={{ color: SPECIES_COLORS_3D.boron10 }}>●</span> <Iso mass={10} el="B" /> (U: <span className="mono">{summary.uSim.N_V_0_ppm_mass.toFixed(1)}</span> · Th: <span className="mono">{summary.thSim.N_V_0_ppm_mass.toFixed(1)}</span> ppm)</span>
            </div>
          )}
        </div>
        {showKineticsPanel && (
          <LiveKineticsPanel
            bus={kineticsBus}
            cycle={viewMode}
            isSingleMode={ctrlState.trackSingleNeutron}
            hOverD={HD_OPT_B2}
            phiBar={viewMode === 'U_Pu' ? summary.uSim.phi_0 : summary.thSim.phi_0}
            theta={viewMode === 'U_Pu' ? summary.uPts.theta_1 : summary.thPts.theta_1}
            enrichment={0.12}
            boronPpm={viewMode === 'U_Pu' ? summary.uSim.N_V_0_ppm_mass : summary.thSim.N_V_0_ppm_mass}
          />
        )}

        {showPhysicsDrawer && (
          <aside className="reactors-info-drawer" aria-label="Spiegazione fisica del modello 3D">
            <div className="reactors-drawer-header">
              <strong>Guida Fisica 3D</strong>
              <button
                type="button"
                className="canvas-opt-close"
                onClick={() => setShowPhysicsDrawer(false)}
                aria-label="Chiudi spiegazione fisica"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>

            <div className="reactors-drawer-cards">
              <div className="reactors-drawer-card">
                <div className="reactors-drawer-card-title" style={{ color: '#22D3EE' }}>
                  Helmholtz J<sub>0</sub>·cos vs Mezzo Omogeneo
                </div>
                <p>
                  Neutroni, fissioni, breeding e prodotti di fissione seguono <MathFormula latex="\Phi(r,z)=A\,J_0(\nu_0 r/R)\cos(\pi z/H)" /> (massima densità al centro, nulla al bordo). <span className="chem-sub">H<sub>2</sub>O</span>, fissile e <Iso mass={10} el="B" /> hanno invece densità uniforme nel volume cilindrico (<MathFormula latex="V=33.85\,\text{m}^3" />).
                </p>
              </div>

              <div className="reactors-drawer-card">
                <div className="reactors-drawer-card-title" style={{ color: '#38BDF8' }}>
                  Traiettoria Rettilinea 1n &amp; Colori CPK + Nucleari
                </div>
                <p>
                  In <strong>1n</strong> il neutrone viaggia lungo segmenti rigorosamente rettilinei verso bersagli già presenti sulla sua retta, con rinculo reale (<MathFormula latex="\bar{\mu}_0=2/3" />). Colori: <span style={{ color: SPECIES_COLORS_3D.oxygen }}>●</span> <Iso mass={16} el="O" /> rosso, <span style={{ color: SPECIES_COLORS_3D.hydrogen }}>●</span> <Iso mass={1} el="H" /> bianco, <span style={{ color: SPECIES_COLORS_3D.uranium235 }}>●</span> <Iso mass={235} el="U" /> / <span style={{ color: SPECIES_COLORS_3D.uranium233 }}>●</span> <Iso mass={233} el="U" /> verde uranile, <span style={{ color: SPECIES_COLORS_3D.boron10 }}>●</span> <Iso mass={10} el="B" /> viola, <span style={{ color: SPECIES_COLORS_3D.plutonium239 }}>◆</span> <Iso mass={239} el="Pu" /> arancione, neutroni giallo → ciano.
                </p>
              </div>

              <div className="reactors-drawer-card">
                <div className="reactors-drawer-card-title" style={{ color: '#FEF08A' }}>
                  Fissione &amp; Prodotti di Fissione
                </div>
                <p>
                  Su <Iso mass={235} el="U" /> o <Iso mass={233} el="U" /> il nucleo si scinde in due prodotti asimmetrici di fissione (pesante ambra <span style={{ color: SPECIES_COLORS_3D.fissionHeavy }}>●</span>, leggero magenta <span style={{ color: SPECIES_COLORS_3D.fissionLight }}>●</span> e frammento secondario fucsia <span style={{ color: SPECIES_COLORS_3D.poisonXe135 }}>●</span>; i veleni <Iso mass={135} el="Xe" /> e <Iso mass={149} el="Sm" /> non sono inclusi nel modello neutronico), insieme a <MathFormula latex="\nu\in\{2,3\}" /> neutroni pronti. I raggi nel nocciolo seguono una scala logaritmica sulle sezioni d&apos;urto totali <MathFormula latex="\sigma_{\mathrm{tot}}" /> viste dal neutrone (per questo <Iso mass={1} el="H" /> appare leggermente più grande di <Iso mass={16} el="O" />); per i raggi nucleari fisici reali <MathFormula latex="R = r_0 A^{1/3}" /> in fm vedi l&apos;Atlante Nuclei &amp; <MathFormula latex="\sigma" />.
                </p>
              </div>

              <div className="reactors-drawer-card">
                <div className="reactors-drawer-card-title" style={{ color: SPECIES_COLORS_3D.boron10 }}>
                  Controllo <Iso mass={10} el="B" />, Densità &amp; Bordo Nudo
                </div>
                <p>
                  Usa il selettore <strong>Densità</strong> (Poche / Media / Tante) per modulare il numero di particelle visibili; al contorno nudo vale <MathFormula latex="J_- = 0" /> (chi esce non rientra).
                </p>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Barretta ultra-snella dedicata ai soli controlli 1n (lo stato neutrone è nella pillola traslucida dentro il canvas 3D) */}
      {useUnifiedControls && ctrlState.trackSingleNeutron && (
        <div ref={heroStripRef} className="reactors-hero-strip no-print" aria-live="off">
          <div className="reactors-hero-controls">
            <span className="reactors-hero-ctrl-label">Evento:</span>
            <div className="reactors-scen-group" role="group" aria-label="Evento finale singolo neutrone">
              {(
                [
                  { id: 'auto', label: 'Auto', cls: '' },
                  { id: 'fission', label: 'Fissione', cls: '' },
                  { id: 'boron', label: 'B-10', cls: 'scen-boron' },
                  { id: 'capture', label: 'Cattura', cls: 'scen-capture' },
                  { id: 'leakage', label: 'Fuga', cls: 'scen-leak' },
                ] as Array<{ id: HeroScenario; label: string; cls: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`reactors-pill-btn ${item.cls} ${ctrlState.heroScenario === item.id ? 'active' : ''}`}
                  aria-pressed={ctrlState.heroScenario === item.id}
                  disabled={item.id === 'boron' && Boolean(heroHud?.boronDisabled)}
                  onClick={() => primaryActionsRef.current?.selectHeroScenario(item.id)}
                >
                  {item.id === 'boron' ? <Iso mass={10} el="B" /> : item.label}
                </button>
              ))}
            </div>

            <span className="reactors-hero-ctrl-label">Zoom 1n:</span>
            <div className="reactors-scale-group" role="group" aria-label="Scala visiva particelle">
              {PARTICLE_SCALE_OPTIONS.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  className={`reactors-pill-btn ${Math.abs(ctrlState.particleScale - sc) < 0.05 ? 'active' : ''}`}
                  aria-pressed={Math.abs(ctrlState.particleScale - sc) < 0.05}
                  onClick={() => primaryActionsRef.current?.applyParticleScale(sc, true)}
                >
                  {sc}×
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Dock Unificata Snellita (5 blocchi essenziali + popover Opzioni verso l'alto, tooltip custom upward) */}
      {useUnifiedControls && (
        <div className="reactors-unified-dock no-print" role="toolbar" aria-label="Comandi unificati reattori 3D">
          {/* Blocco 1: Vista */}
          <div className="reactors-dock-group">
            <span className="reactors-dock-label">Vista</span>
            <div className="reactors-dock-segmented" role="group" aria-label="Posizione camera">
              <button
                type="button"
                className={`reactors-dock-btn ${ctrlState.camPreset === 'cutaway' ? 'active' : ''}`}
                aria-pressed={ctrlState.camPreset === 'cutaway'}
                onClick={() => primaryActionsRef.current?.applyPreset('cutaway')}
              >
                Esterno
              </button>
              <button
                type="button"
                className={`reactors-dock-btn ${ctrlState.camPreset === 'top' ? 'active' : ''}`}
                aria-pressed={ctrlState.camPreset === 'top'}
                onClick={() => primaryActionsRef.current?.applyPreset('top')}
              >
                <span>
                  Top J<sub>0</sub>
                </span>
              </button>
              <button
                type="button"
                className={`reactors-dock-btn ${ctrlState.camPreset === 'inside' ? 'active' : ''}`}
                aria-pressed={ctrlState.camPreset === 'inside'}
                onClick={() => primaryActionsRef.current?.applyPreset('inside')}
              >
                Interno
              </button>
            </div>
          </div>

          <span className="reactors-dock-sep" aria-hidden="true" />

          {/* Blocco 2: Zoom */}
          <div className="reactors-dock-group">
            <div className="reactors-dock-zoom" role="group" aria-label="Controllo zoom">
              <button
                type="button"
                className="ghost-icon-btn"
                onClick={() => primaryActionsRef.current?.zoomOut()}
                aria-label="Riduci zoom"
              >
                <ZoomOut size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`ghost-icon-btn mono shared-zoom-readout dock-tip ${Math.abs(ctrlState.zoomLevel - 1.0) > 0.05 ? 'is-active' : ''}`}
                data-tip="Ripristina zoom 1.0×"
                onClick={() => primaryActionsRef.current?.resetZoom()}
              >
                {Math.abs(ctrlState.zoomLevel % 0.5) < 0.01
                  ? ctrlState.zoomLevel.toFixed(1)
                  : ctrlState.zoomLevel.toFixed(2)}×
              </button>
              <button
                type="button"
                className="ghost-icon-btn"
                onClick={() => primaryActionsRef.current?.zoomIn()}
                aria-label="Aumenta zoom"
              >
                <ZoomIn size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          <span className="reactors-dock-sep" aria-hidden="true" />

          {/* Blocco 3: Pausa & Velocità */}
          <div className="reactors-dock-group">
            <button
              type="button"
              className={`reactors-dock-btn reactors-dock-pause dock-tip ${ctrlState.simPaused ? 'active' : ''}`}
              aria-pressed={ctrlState.simPaused}
              data-tip="Pausa / Riprendi (Spazio)"
              onClick={() => primaryActionsRef.current?.toggleSimPaused()}
            >
              {ctrlState.simPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              <span>{ctrlState.simPaused ? 'Riprendi' : 'Pausa'}</span>
            </button>

            <div className="reactors-dock-segmented" role="group" aria-label="Velocità simulazione">
              <span className="reactors-dock-speed-icon" aria-hidden="true">
                <Gauge size={13} />
              </span>
              {SPEED_OPTIONS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  className={`reactors-dock-btn reactors-dock-mono ${Math.abs(ctrlState.simSpeed - sp) < 0.05 ? 'active' : ''}`}
                  aria-pressed={Math.abs(ctrlState.simSpeed - sp) < 0.05}
                  onClick={() => primaryActionsRef.current?.applySimSpeed(sp)}
                >
                  {sp}×
                </button>
              ))}
            </div>
          </div>

          <span className="reactors-dock-sep" aria-hidden="true" />

          {/* Blocco 4: 1n · Segui Neutrone */}
          <div className="reactors-dock-group">
            <button
              type="button"
              className={`reactors-dock-btn reactors-dock-1n dock-tip ${ctrlState.trackSingleNeutron ? 'active' : ''}`}
              aria-pressed={ctrlState.trackSingleNeutron}
              data-tip="Isola e segui un singolo neutrone (Interno 0.5×)"
              onClick={() => primaryActionsRef.current?.toggleTrackSingleNeutron()}
            >
              <Crosshair size={14} aria-hidden="true" />
              <span>1n · Segui Neutrone</span>
            </button>
          </div>

          <span className="reactors-dock-sep" aria-hidden="true" />

          {/* Blocco 5: Opzioni (Popover verso l'alto con Densità, Livelli 3D, Opacità e Reset) */}
          <div ref={levelsWrapRef} className="reactors-dock-group reactors-dock-layers-wrap">
            <button
              type="button"
              className={`reactors-dock-btn dock-tip dock-tip-right ${showLevelsPopover ? 'active' : ''}`}
              aria-expanded={showLevelsPopover}
              aria-label="Apri opzioni, densità particelle e livelli 3D"
              data-tip="Densità, livelli 3D, opacità e reset"
              onClick={() => setShowLevelsPopover((v) => !v)}
            >
              <Settings size={14} aria-hidden="true" />
              <span>Opzioni</span>
            </button>

            {showLevelsPopover && (
              <div className="canvas-options-popover reactors-levels-popover reactors-options-popover" role="dialog" aria-label="Opzioni, densità particelle e livelli 3D">
                <div className="canvas-opt-header">
                  <span className="canvas-opt-title">Opzioni 3D</span>
                  <button
                    type="button"
                    className="canvas-opt-close"
                    onClick={() => setShowLevelsPopover(false)}
                    aria-label="Chiudi pannello opzioni 3D"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                </div>

                <div className="canvas-opt-scale-row">
                  <span className="canvas-opt-label">Particelle</span>
                  <div className="canvas-opt-scale-pills" role="group" aria-label="Quantità particelle 3D">
                    {DENSITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`canvas-opt-auto ${ctrlState.particleDensity === opt.id ? 'is-auto' : ''}`}
                        aria-pressed={ctrlState.particleDensity === opt.id}
                        onClick={() => primaryActionsRef.current?.applyParticleDensity(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="canvas-layer-list" role="group" aria-label="Livelli visibili">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ctrlState.showTrails}
                    className={`canvas-layer-row ${ctrlState.showTrails ? 'is-on' : ''}`}
                    onClick={() => primaryActionsRef.current?.updateVisualOpts({ showTrails: !ctrlState.showTrails })}
                  >
                    <span>Traiettorie</span>
                    <span className="canvas-layer-switch" aria-hidden="true">
                      <span className="canvas-layer-thumb" />
                    </span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ctrlState.showBoron}
                    className={`canvas-layer-row ${ctrlState.showBoron ? 'is-on' : ''}`}
                    onClick={() => primaryActionsRef.current?.updateVisualOpts({ showBoron: !ctrlState.showBoron })}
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
                    aria-checked={ctrlState.showFissions}
                    className={`canvas-layer-row ${ctrlState.showFissions ? 'is-on' : ''}`}
                    onClick={() => primaryActionsRef.current?.updateVisualOpts({ showFissions: !ctrlState.showFissions })}
                  >
                    <span>Fissioni</span>
                    <span className="canvas-layer-switch" aria-hidden="true">
                      <span className="canvas-layer-thumb" />
                    </span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ctrlState.showProfiles}
                    className={`canvas-layer-row ${ctrlState.showProfiles ? 'is-on' : ''}`}
                    onClick={() => primaryActionsRef.current?.updateVisualOpts({ showProfiles: !ctrlState.showProfiles })}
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
                    <label htmlFor="reactors-opacity-range" className="canvas-opt-label">
                      Opacità pareti
                    </label>
                    <button
                      type="button"
                      className={`canvas-opt-auto ${ctrlState.coreOpacityOverride === null ? 'is-auto' : ''}`}
                      onClick={() => primaryActionsRef.current?.updateVisualOpts({ coreOpacityOverride: null })}
                    >
                      {ctrlState.coreOpacityOverride === null
                        ? 'Auto'
                        : `${Math.round(ctrlState.coreOpacityOverride * 100)}% · Auto`}
                    </button>
                  </div>
                  <input
                    id="reactors-opacity-range"
                    type="range"
                    className="canvas-opt-range"
                    min={0}
                    max={100}
                    step={5}
                    value={
                      ctrlState.coreOpacityOverride === null
                        ? autoCoreOpacityPct
                        : Math.round(ctrlState.coreOpacityOverride * 100)
                    }
                    onChange={(e) => primaryActionsRef.current?.updateVisualOpts({ coreOpacityOverride: Number(e.target.value) / 100 })}
                    aria-label="Opacità manuale pareti del nocciolo"
                  />
                </div>

                <div className="canvas-opt-reset-btn">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      primaryActionsRef.current?.resetView();
                      setShowLevelsPopover(false);
                    }}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>Ripristina vista (R)</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
