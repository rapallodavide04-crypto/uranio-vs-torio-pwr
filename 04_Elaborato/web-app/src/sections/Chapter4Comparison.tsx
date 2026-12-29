import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Pause, Play } from 'lucide-react';
import {
  ReactorCore3D,
  ReactorCoreControlActions,
  ReactorCoreControlState,
} from '../components/ReactorCore3D';
import { SharedReactorDock } from '../components/SharedReactorDock';
import { useReactorCoreSync } from '../components/reactorCoreSync';
import {
  ComparisonMetric,
  ComparisonOverlayChart,
  EnrichmentMapChart,
  MassBalanceChart,
  PointKineticsChart,
} from '../components/Charts';
import { ControlSlider } from '../components/ControlSlider';
import { SegmentedControl } from '../components/SegmentedControl';
import { PhysicsTooltip } from '../components/PhysicsTooltip';
import { MathFormula } from '../components/MathFormula';
import { Iso } from '../components/ChemFormula';
import {
  buildCoreParameters,
  computeState,
  prepareCrossSections,
  solveThetaOperatingPoints,
  runBurnupAndPoison,
  solveEqualDurationEnrichmentTh,
  BurnupPoint,
  DAYS_PER_MONTH,
  HD_OPT_B2,
} from '../physics/reactorEngine';
import { SAFETY_THRESHOLDS } from '../physics/thresholds';
import { NOMINAL_REF } from '../physics/nominalReference';
import {
  mapAbsoluteFluxToVisualIntensity,
  mapBoronPpmToVisualFraction,
  mapFissileDensityToVisualFraction,
  SPECIES_COLORS_3D,
} from '../physics/neutronics3DModel';

interface Chapter4ComparisonProps {
  reducedMotion: boolean;
  activeSection?: 'cap-4' | 'cap-4b' | 'all';
}

function interpPoint(arr: BurnupPoint[], day: number): BurnupPoint | null {
  if (arr.length === 0) return null;
  const last = arr[arr.length - 1];
  const d = Math.max(0, Math.min(day, last.t_days));
  let i = 0;
  while (i < arr.length - 2 && arr[i + 1].t_days < d) i++;
  const a = arr[i];
  const b = Math.min(arr.length - 1, i + 1);
  const f = arr[b].t_days > a.t_days ? (d - a.t_days) / (arr[b].t_days - a.t_days) : 0;
  return {
    t_days: d,
    t_months: d / DAYS_PER_MONTH,
    k_eff: a.k_eff + f * (arr[b].k_eff - a.k_eff),
    phi_bar: a.phi_bar + f * (arr[b].phi_bar - a.phi_bar),
    N_1: a.N_1 + f * (arr[b].N_1 - a.N_1),
    N_2: a.N_2 + f * (arr[b].N_2 - a.N_2),
    N_3: a.N_3 + f * (arr[b].N_3 - a.N_3),
    N_V: a.N_V + f * (arr[b].N_V - a.N_V),
    B10_ppm: a.B10_ppm + f * (arr[b].B10_ppm - a.B10_ppm),
  };
}

const DEFAULT_SHARED_CTRL_STATE: ReactorCoreControlState = {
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

export const Chapter4Comparison: React.FC<Chapter4ComparisonProps> = ({
  reducedMotion,
  activeSection = 'all',
}) => {
  const [comparisonMode, setComparisonMode] = useState<'same_params' | 'same_duration'>('same_duration');
  const [breeding, setBreeding] = useState<boolean>(false);
  const [cap4ChartView, setCap4ChartView] = useState<'evolution' | 'enrichment_map' | 'mass_balance' | 'point_kinetics'>('evolution');
  const [chartMetric, setChartMetric] = useState<ComparisonMetric>('B10_ppm');
  const [syncDay, setSyncDay] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const comparisonSyncBus = useReactorCoreSync(true);
  const [isLinked, setIsLinked] = useState<boolean>(() => comparisonSyncBus.isLinked());
  const [sharedCtrlState, setSharedCtrlState] = useState<ReactorCoreControlState>(DEFAULT_SHARED_CTRL_STATE);
  const sharedActionsRef = useRef<ReactorCoreControlActions | null>(null);

  useEffect(() => {
    setIsLinked(comparisonSyncBus.isLinked());
    return comparisonSyncBus.subscribeLinked(setIsLinked);
  }, [comparisonSyncBus]);

  const useSharedDock = !reducedMotion && isLinked;

  const core = useMemo(() => buildCoreParameters({ P_th_MW: 3000, D_cm: 360 }), []);
  const xs = useMemo(() => prepareCrossSections(core), [core]);

  const eU = 0.12;
  const rhoPcm = 5000;
  const KT = 1 / (1 - rhoPcm * 1e-5);

  const baselineSummary = useMemo(() => {
    const uPts = solveThetaOperatingPoints(core, xs, 'U_Pu', eU, KT, 'janis_inf')!;
    const thPts = solveThetaOperatingPoints(core, xs, 'Th_U', eU, KT, 'janis_inf')!;
    const uSim = runBurnupAndPoison(core, xs, 'U_Pu', eU, uPts.theta_1, 'janis_inf', false, 1, 2500);
    const thSim = runBurnupAndPoison(core, xs, 'Th_U', eU, thPts.theta_1, 'janis_inf', false, 1, 2500);
    const thMatched = solveEqualDurationEnrichmentTh(core, xs, uSim.t_star_days, rhoPcm, 'janis_inf', false);
    return { uPts, thPts, uSim, thSim, thMatched };
  }, [core, xs, eU, KT, rhoPcm]);

  const data = useMemo(() => {
    if (!breeding) {
      if (comparisonMode === 'same_params') {
        return {
          uPts: baselineSummary.uPts,
          uSim: baselineSummary.uSim,
          thPts: baselineSummary.thPts,
          thSim: baselineSummary.thSim,
          eTh: eU,
        };
      }
      if (baselineSummary.thMatched) {
        return {
          uPts: baselineSummary.uPts,
          uSim: baselineSummary.uSim,
          thPts: baselineSummary.thMatched.pts,
          thSim: baselineSummary.thMatched.sim,
          eTh: baselineSummary.thMatched.e,
        };
      }
    }

    const uPts = solveThetaOperatingPoints(core, xs, 'U_Pu', eU, KT, 'janis_inf')!;
    const uSim = runBurnupAndPoison(core, xs, 'U_Pu', eU, uPts.theta_1, 'janis_inf', breeding, 1.0, 2500);

    if (comparisonMode === 'same_params') {
      const thPts = solveThetaOperatingPoints(core, xs, 'Th_U', eU, KT, 'janis_inf')!;
      const thSim = runBurnupAndPoison(core, xs, 'Th_U', eU, thPts.theta_1, 'janis_inf', breeding, 1.0, 2500);
      return { uPts, uSim, thPts, thSim, eTh: eU };
    }

    const matched = solveEqualDurationEnrichmentTh(core, xs, uSim.t_star_days, rhoPcm, 'janis_inf', breeding)!;
    return { uPts, uSim, thPts: matched.pts, thSim: matched.sim, eTh: matched.e };
  }, [core, xs, comparisonMode, breeding, eU, KT, rhoPcm, baselineSummary]);

  const tableSummary = useMemo(() => {
    if (!breeding && baselineSummary.thMatched) {
      return {
        uPts: baselineSummary.uPts,
        uSim: baselineSummary.uSim,
        thSamePts: baselineSummary.thPts,
        thSameSim: baselineSummary.thSim,
        thMatchPts: baselineSummary.thMatched.pts,
        thMatchSim: baselineSummary.thMatched.sim,
        eThMatch: baselineSummary.thMatched.e,
      };
    }
    const uPts = solveThetaOperatingPoints(core, xs, 'U_Pu', eU, KT, 'janis_inf')!;
    const thSamePts = solveThetaOperatingPoints(core, xs, 'Th_U', eU, KT, 'janis_inf')!;
    const uSim = runBurnupAndPoison(core, xs, 'U_Pu', eU, uPts.theta_1, 'janis_inf', breeding, 1, 2500);
    const thSameSim = runBurnupAndPoison(core, xs, 'Th_U', eU, thSamePts.theta_1, 'janis_inf', breeding, 1, 2500);
    const matched = solveEqualDurationEnrichmentTh(core, xs, uSim.t_star_days, rhoPcm, 'janis_inf', breeding)!;
    return {
      uPts,
      uSim,
      thSamePts,
      thSameSim,
      thMatchPts: matched.pts,
      thMatchSim: matched.sim,
      eThMatch: matched.e,
    };
  }, [core, xs, eU, KT, rhoPcm, breeding, baselineSummary]);

  const maxSyncDay = Math.max(data.uSim.t_star_days, data.thSim.t_star_days);
  const clampedDay = Math.min(syncDay, maxSyncDay);
  const syncDayRef = useRef(clampedDay);
  syncDayRef.current = clampedDay;

  useEffect(() => {
    setSyncDay((d) => Math.min(d, maxSyncDay));
  }, [maxSyncDay]);

  useEffect(() => {
    if (playing && (reducedMotion || (activeSection === 'cap-4b' && cap4ChartView !== 'evolution'))) {
      setPlaying(false);
    }
  }, [playing, reducedMotion, activeSection, cap4ChartView]);

  useEffect(() => {
    if (!playing || reducedMotion) return;
    let rafId = 0;
    let lastTs = performance.now();
    const durationS = 14.0;
    const daysPerSec = maxSyncDay / durationS;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const next = Math.min(maxSyncDay, syncDayRef.current + daysPerSec * dt);
      syncDayRef.current = next;
      setSyncDay(next);
      if (next >= maxSyncDay) {
        setPlaying(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, maxSyncDay, reducedMotion]);

  const uPt = interpPoint(data.uSim.history, clampedDay);
  const thPt = interpPoint(data.thSim.history, clampedDay);

  const uLeak = uPt ? 1 - computeState(core, xs, 'U_Pu', uPt.N_1, uPt.N_2, uPt.N_3, uPt.N_V).P_NL : 0.0005;
  const thLeak = thPt ? 1 - computeState(core, xs, 'Th_U', thPt.N_1, thPt.N_2, thPt.N_3, thPt.N_V).P_NL : 0.0005;

  const uBolState = useMemo(() => {
    const nf = core.N_M_cm3 / data.uPts.theta_1;
    return computeState(core, xs, 'U_Pu', eU * nf, (1 - eU) * nf, 0, 0, 'janis_inf');
  }, [core, xs, data.uPts.theta_1, eU]);

  const thBolState = useMemo(() => {
    const nf = core.N_M_cm3 / data.thPts.theta_1;
    return computeState(core, xs, 'Th_U', data.eTh * nf, (1 - data.eTh) * nf, 0, 0, 'janis_inf');
  }, [core, xs, data.thPts.theta_1, data.eTh]);

  const eta1U = (xs.U235.nu * xs.U235.sf_b) / xs.U235.sa_b;
  const eta1Th = (xs.U233.nu * xs.U233.sf_b) / xs.U233.sa_b;


  useEffect(() => {
    if (!breeding && chartMetric === 'breeding_pct') {
      setChartMetric('B10_ppm');
    }
  }, [breeding, chartMetric]);

  const comparisonFilterControls = (
    <>
      <SegmentedControl<'same_duration' | 'same_params'>
        fill
        ariaLabel="Criterio di confronto U vs Th"
        value={comparisonMode}
        onChange={setComparisonMode}
        options={[
          { value: 'same_duration', label: <span>Pari t<sup>*</sup> ({data.uSim.t_star_months.toFixed(2)} mesi)</span> },
          { value: 'same_params', label: <span>Pari (e=12%, ρ<sub>0</sub>=5000)</span> },
        ]}
      />
      <SegmentedControl<'base' | 'breeding'>
        ariaLabel="Breeding nel confronto"
        style={{ flex: '0 0 auto' }}
        value={breeding ? 'breeding' : 'base'}
        onChange={(v) => {
          const next = v === 'breeding';
          setBreeding(next);
          if (!next && chartMetric === 'breeding_pct') setChartMetric('B10_ppm');
        }}
        options={[
          { value: 'base', label: 'Base' },
          { value: 'breeding', label: '+ Breeding' },
        ]}
      />
    </>
  );

  const comparisonModeControls = (
    <>
      {comparisonFilterControls}
      <button
        type="button"
        className="btn btn-primary btn-sm"
        style={{ flex: '0 0 auto' }}
        disabled={reducedMotion}
        onClick={() => {
          if (!playing && clampedDay >= maxSyncDay - 1) setSyncDay(0);
          setPlaying((p) => !p);
        }}
      >
        {playing ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
        <span>{playing ? 'Pausa' : 'Anima Confronto'}</span>
      </button>
    </>
  );

  const comparisonSliderControl = (
    <ControlSlider
      label="Istante sincronizzato U ↔ Th"
      ariaLabel="Giorno sincronizzato nel confronto split-screen"
      value={clampedDay}
      min={0}
      max={Number(maxSyncDay.toFixed(0))}
      step={1}
      decimals={0}
      unit="gg"
      defaultValue={0}
      autoLoopMode="loop"
      reducedMotion={reducedMotion}
      hideAutoPlay
      onChange={(v) => {
        setPlaying(false);
        setSyncDay(v);
      }}
    />
  );

  const showCap4 = activeSection === 'all' || activeSection === 'cap-4';
  const showCap4b = activeSection === 'all' || activeSection === 'cap-4b';

  return (
    <>
      {showCap4 && (
      <section id="cap-4" className="chapter-section" aria-labelledby="cap-4-title">
        <div className="chapter-header">
          <h2 id="cap-4-title" className="chapter-title">
            4.1 Confronto Split-Screen 3D (<MathFormula latex="^{235}\mathrm{U}/^{238}\mathrm{U}" /> vs <MathFormula latex="^{233}\mathrm{U}/^{232}\mathrm{Th}" />)
          </h2>
          <p className="chapter-lead" style={{ marginBottom: 0 }}>
            A vincoli impiantistici identici (<MathFormula latex={`${NOMINAL_REF.P_th_MW}\\,\\text{MW}_{\\text{th}}`} />, <MathFormula latex={`${NOMINAL_REF.V_m3.toFixed(2)}\\,\\text{m}^3`} />, <MathFormula latex={`\\text{H}_2\\text{O}\\;${NOMINAL_REF.T_op_C}\\,^\\circ\\text{C} / ${NOMINAL_REF.P_sys_bar}\\,\\text{bar}`} />), osserva i due noccioli sincronizzati a pari <MathFormula latex="t^*" /> o a pari <MathFormula latex="(e, \rho_0)" />.
          </p>
        </div>

        <div className="chapter-main-stage">
          {/* Consolle Compatta Confronto */}
          <div className="card no-print" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 11, flexShrink: 0 }}>
            <div className="btn-row-flex-fill">
              {comparisonModeControls}
            </div>

            {comparisonSliderControl}
          </div>

          {/* Split-Screen 3D a tutta altezza */}
          <figure className="figure-box figure-box-grow">
            <div className="grid-2" style={{ flex: 1, height: '100%', minHeight: 0 }}>
              <ReactorCore3D
                cycle="U_Pu"
                hOverD={HD_OPT_B2}
                fluxIntensity={uPt ? mapAbsoluteFluxToVisualIntensity(uPt.phi_bar) : 0.96}
                boronFraction={uPt ? mapBoronPpmToVisualFraction(uPt.B10_ppm) : 0}
                burnupProgress={Math.min(1, clampedDay / data.uSim.t_star_days)}
                fissileRemaining={uPt ? uPt.N_1 / data.uSim.history[0].N_1 : 1}
                fissileDensityFactor={uPt ? mapFissileDensityToVisualFraction(uPt.N_1) : 0.55}
                breedingFraction={breeding && uPt ? Math.min(1, uPt.N_3 / (data.uSim.history[0].N_1 * 0.25)) : 0}
                leakageFraction={uLeak}
                isSubcritical={clampedDay > data.uSim.t_star_days + 0.5}
                reducedMotion={reducedMotion}
                height="100%"
                syncBus={comparisonSyncBus}
                hideDock={useSharedDock}
                hideHeaderControls={useSharedDock}
                hideFooterLegend
                controlRef={sharedActionsRef}
                onControlStateChange={setSharedCtrlState}
                label={
                  <>
                    Uranio (<Iso mass={235} el="U" />)
                  </>
                }
                telemetry={{
                  enrichmentPct: eU * 100,
                  tStarMonths: data.uSim.t_star_months,
                  theta: data.uPts.theta_1,
                  boronPpm: uPt?.B10_ppm ?? data.uSim.N_V_0_ppm_mass,
                }}
              />

              <ReactorCore3D
                cycle="Th_U"
                hOverD={HD_OPT_B2}
                fluxIntensity={thPt ? mapAbsoluteFluxToVisualIntensity(thPt.phi_bar) : 0.96}
                boronFraction={thPt ? mapBoronPpmToVisualFraction(thPt.B10_ppm) : 0}
                burnupProgress={Math.min(1, clampedDay / data.thSim.t_star_days)}
                fissileRemaining={thPt ? thPt.N_1 / data.thSim.history[0].N_1 : 1}
                fissileDensityFactor={thPt ? mapFissileDensityToVisualFraction(thPt.N_1) : 0.55}
                breedingFraction={breeding && thPt ? Math.min(1, thPt.N_3 / (data.thSim.history[0].N_1 * 0.25)) : 0}
                leakageFraction={thLeak}
                isSubcritical={clampedDay > data.thSim.t_star_days + 0.5}
                reducedMotion={reducedMotion}
                height="100%"
                syncBus={comparisonSyncBus}
                hideDock={useSharedDock}
                hideHeaderControls={useSharedDock}
                hideFooterLegend
                label={
                  <>
                    Torio (<Iso mass={233} el="U" />)
                  </>
                }
                telemetry={{
                  enrichmentPct: data.eTh * 100,
                  tStarMonths: data.thSim.t_star_months,
                  theta: data.thPts.theta_1,
                  boronPpm: thPt?.B10_ppm ?? data.thSim.N_V_0_ppm_mass,
                }}
              />
            </div>
            <div className="shared-3d-legend" aria-label="Legenda specie 3D condivisa">
              <span><span style={{ color: '#FEF9C3' }}>●</span> n veloce → <span style={{ color: SPECIES_COLORS_3D.neutronThermal }}>●</span> termico</span>
              <span><span style={{ color: SPECIES_COLORS_3D.neutronLeak }}>●</span> Fuga</span>
              <span><span style={{ color: SPECIES_COLORS_3D.oxygen }}>●</span><span style={{ color: SPECIES_COLORS_3D.hydrogen }}>●</span> <span className="chem-sub">H<sub>2</sub>O</span></span>
              <span><span style={{ color: SPECIES_COLORS_3D.uranium235 }}>●</span> <Iso mass={235} el="U" /> / <span style={{ color: SPECIES_COLORS_3D.uranium233 }}>●</span> <Iso mass={233} el="U" /></span>
              <span><span style={{ color: SPECIES_COLORS_3D.boron10 }}>●</span> <Iso mass={10} el="B" /> (U: <span className="mono">{(uPt?.B10_ppm ?? data.uSim.N_V_0_ppm_mass).toFixed(1)}</span> · Th: <span className="mono">{(thPt?.B10_ppm ?? data.thSim.N_V_0_ppm_mass).toFixed(1)}</span> ppm)</span>
            </div>
            {useSharedDock && (
              <SharedReactorDock
                ctrlState={sharedCtrlState}
                actionsRef={sharedActionsRef}
                isLinked={isLinked}
                onToggleLinked={() => comparisonSyncBus.setLinked(!isLinked)}
              />
            )}
            <figcaption className="figure-caption">
              <strong>Modello 3D:</strong> Noccioli sincronizzati a <span className="mono">t = {Math.round(clampedDay)} gg</span> — diluizione <Iso mass={10} el="B" /> e crescita del flusso <span className="mono"><span className="sym-bar">Φ</span>(t)</span>.
            </figcaption>
          </figure>

          {/* Riepilogo istantaneo dal vivo */}
          <div className="delta-strip" style={{ padding: '9px 14px', flexShrink: 0 }}>
            <div>
              <div className="kpi-label"><span>Moderazione θ<sub>1</sub></span></div>
              <div className="mono" style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                <span style={{ color: '#22D3EE' }}>{data.uPts.theta_1.toFixed(2)}</span> vs{' '}
                <span style={{ color: '#F59E0B' }}>{data.thPts.theta_1.toFixed(2)}</span>
              </div>
            </div>
            <div>
              <div className="kpi-label"><span>Durata Ciclo t<sup>*</sup></span></div>
              <div className="mono" style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                <span style={{ color: '#22D3EE' }}>{data.uSim.t_star_months.toFixed(2)}</span> vs{' '}
                <span style={{ color: '#F59E0B' }}>{data.thSim.t_star_months.toFixed(2)}</span>{' '}
                <span style={{ fontSize: '0.78rem', color: '#94A3B8', fontWeight: 500 }}>mesi</span>
              </div>
            </div>
            <div>
              <div className="kpi-label"><span><Iso mass={10} el="B" />(t) [ppm]</span></div>
              <div className="mono" style={{ fontWeight: 700, fontSize: '0.92rem', color: '#A855F7' }}>
                {uPt ? uPt.B10_ppm.toFixed(1) : '—'} vs {thPt ? thPt.B10_ppm.toFixed(1) : '—'}
              </div>
            </div>
            <div>
              <div className="kpi-label">Consumo [g/MWd]</div>
              <div className="mono" style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                <span style={{ color: '#22D3EE' }}>{data.uSim.specific_fiss_consumption_g_per_MWd.toFixed(2)}</span> vs{' '}
                <span style={{ color: '#F59E0B' }}>{data.thSim.specific_fiss_consumption_g_per_MWd.toFixed(2)}</span>
              </div>
            </div>
          </div>
        </div>
      </section>
      )}

      {showCap4b && (
      <section id="cap-4b" className="chapter-section" aria-labelledby="cap-4b-title">
        <div className="chapter-header">
          <h2 id="cap-4b-title" className="chapter-title">
            4.2 Curve Sovrapposte e Sintesi Fisica Comparativa (U vs Th)
          </h2>
          <p className="chapter-lead" style={{ marginBottom: 0 }}>
            Confronto quantitativo dell’evoluzione temporale ({comparisonMode === 'same_duration' ? `a pari durata t* = ${data.uSim.t_star_months.toFixed(2)} mesi` : <>a pari arricchimento e = 12% ed eccesso di reattività iniziale ρ<sub>0</sub> = 5000 pcm</>}) e bilancio dei tre pilastri fisici.
          </p>
        </div>

        <div className="chapter-main-stage">
          <div className="cap4b-filter-bar no-print">
            <div className="cap4b-filter-group">
              <span className="kpi-label" style={{ whiteSpace: 'nowrap' }}>Filtro confronto:</span>
              <SegmentedControl<'same_duration' | 'same_params'>
                ariaLabel="Criterio di confronto U vs Th (Curve)"
                value={comparisonMode}
                onChange={setComparisonMode}
                options={[
                  { value: 'same_duration', label: <span>Pari t<sup>*</sup> ({data.uSim.t_star_months.toFixed(2)} mesi)</span> },
                  { value: 'same_params', label: <span>Pari (e=12%, ρ<sub>0</sub>=5000)</span> },
                ]}
              />
              <SegmentedControl<'base' | 'breeding'>
                ariaLabel="Breeding nel confronto (Curve)"
                value={breeding ? 'breeding' : 'base'}
                onChange={(v) => {
                  const next = v === 'breeding';
                  setBreeding(next);
                  if (!next && chartMetric === 'breeding_pct') setChartMetric('B10_ppm');
                }}
                options={[
                  { value: 'base', label: 'Base' },
                  { value: 'breeding', label: '+ Breeding' },
                ]}
              />
            </div>
            <span className="mono" style={{ fontSize: '0.76rem', color: '#CBD5E1', whiteSpace: 'nowrap' }}>
              <span style={{ color: '#22D3EE' }}>U: {(eU * 100).toFixed(1)}% · {data.uSim.t_star_months.toFixed(2)} mesi</span>
              {' · '}
              <span style={{ color: '#F59E0B' }}>Th: {(data.eTh * 100).toFixed(2)}% · {data.thSim.t_star_months.toFixed(2)} mesi</span>
            </span>
          </div>

          {/* Grafico Sovrapposto + 3 card sintesi fisica a destra (CSS Subgrid per allineamento 0 px) */}
          <div className="grid-asymmetric cap4b-grid" style={{ flex: 1, minHeight: 0 }}>
            {(() => {
              const cap4ViewSwitch = (
                <SegmentedControl<'evolution' | 'enrichment_map' | 'mass_balance' | 'point_kinetics'>
                  ariaLabel="Vista analitica confronto U vs Th"
                  value={cap4ChartView}
                  onChange={setCap4ChartView}
                  options={[
                    { value: 'evolution', label: 'Evoluzione' },
                    { value: 'enrichment_map', label: <span>Mappa t<sup>*</sup>(e)</span> },
                    { value: 'mass_balance', label: 'Masse' },
                    { value: 'point_kinetics', label: <span>Cinetica β<sub>eff</sub></span> },
                  ]}
                />
              );
              const metricOptions = [
                { value: 'B10_ppm' as ComparisonMetric, label: <Iso mass={10} el="B" /> },
                { value: 'phi_bar' as ComparisonMetric, label: <span><span className="sym-bar">Φ</span>(t)</span> },
                ...(breeding ? [{ value: 'breeding_pct' as ComparisonMetric, label: <span className="chem-sub">N<sub>3</sub>%</span> }] : []),
              ];
              const filterModalControls = (
                <div className="btn-row-flex-fill">
                  {comparisonFilterControls}
                </div>
              );
              const sharedModalControls = (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="btn-row-flex-fill">
                    {comparisonModeControls}
                    <SegmentedControl<ComparisonMetric>
                      ariaLabel="Grandezza sul grafico sovrapposto (ingrandito)"
                      value={chartMetric}
                      onChange={setChartMetric}
                      options={metricOptions}
                    />
                  </div>
                  {comparisonSliderControl}
                </div>
              );

              if (cap4ChartView === 'enrichment_map') {
                return (
                  <EnrichmentMapChart
                    title={<span>Mappa Durata <MathFormula latex="t^*(e)" /></span>}
                    core={core}
                    xs={xs}
                    rhoPcm={rhoPcm}
                    breeding={breeding}
                    currentEU={eU}
                    currentETh={data.eTh}
                    currentTStarUMonths={data.uSim.t_star_months}
                    currentTStarThMonths={data.thSim.t_star_months}
                    compact
                    headerControls={cap4ViewSwitch}
                    modalControls={filterModalControls}
                  />
                );
              }
              if (cap4ChartView === 'mass_balance') {
                return (
                  <MassBalanceChart
                    title="Bilancio Masse U vs Th"
                    uSim={data.uSim}
                    thSim={data.thSim}
                    compact
                    headerControls={cap4ViewSwitch}
                    modalControls={filterModalControls}
                  />
                );
              }
              if (cap4ChartView === 'point_kinetics') {
                return (
                  <PointKineticsChart
                    title={<span>Cinetica Puntiforme <MathFormula latex="\beta_{\mathrm{eff}}" /></span>}
                    compact
                    headerControls={cap4ViewSwitch}
                  />
                );
              }
              return (
                <ComparisonOverlayChart
                  title="Confronto U vs Th"
                  uHistory={data.uSim.history}
                  thHistory={data.thSim.history}
                  metric={chartMetric}
                  currentDay={clampedDay}
                  compact
                  headerControls={cap4ViewSwitch}
                  subHeaderControls={
                    <div className="chart-metric-bar" role="group" aria-label="Grandezza sul grafico sovrapposto">
                      <span className="chart-metric-label">Curva:</span>
                      <SegmentedControl<ComparisonMetric>
                        ariaLabel="Grandezza sul grafico sovrapposto"
                        value={chartMetric}
                        onChange={setChartMetric}
                        options={metricOptions}
                      />
                    </div>
                  }
                  modalControls={sharedModalControls}
                  onScrubDay={(d) => {
                    setPlaying(false);
                    setSyncDay(d);
                  }}
                />
              );
            })()}

        <div className="cap4b-pillars-col">
          <div className="cap4b-pillars-stack">
            {(() => {
              const iInfDeltaPct = Math.round(((NOMINAL_REF.I_inf_Th232_b - NOMINAL_REF.I_inf_U238_b) / NOMINAL_REF.I_inf_U238_b) * 100);
              const iInfThBar = Math.round((NOMINAL_REF.I_inf_Th232_b / NOMINAL_REF.I_inf_U238_b) * 100);
              const econRatio =
                comparisonMode === 'same_duration'
                  ? Math.round(((data.eTh - eU) / eU) * 100)
                  : Math.round(((data.thSim.t_star_days - data.uSim.t_star_days) / data.uSim.t_star_days) * 100);
              const econThBar =
                comparisonMode === 'same_duration'
                  ? Math.min(100, Math.round((data.eTh / eU) * 100))
                  : 100;
              const econUBar =
                comparisonMode === 'same_duration'
                  ? 100
                  : Math.max(14, Math.round((data.uSim.t_star_days / Math.max(1, data.thSim.t_star_days)) * 100));
              const betaThBar = Math.round((NOMINAL_REF.beta_eff_Th_pcm / NOMINAL_REF.beta_eff_U_pcm) * 100);
              return (
                <>
            <div
              className={`pillar-card is-interactive ${cap4ChartView === 'mass_balance' ? 'is-focused' : ''}`}
              onClick={() => setCap4ChartView('mass_balance')}
              role="button"
              tabIndex={0}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  setCap4ChartView('mass_balance');
                }
              }}
            >
              <div className="pillar-card-head">
                <span className="kpi-label">Integrale di Risonanza <PhysicsTooltip termKey="Iinf" /></span>
                <div className="pillar-head-right">
                  <span className="pillar-delta-pill is-thorium mono">{iInfDeltaPct}% I<sub>∞</sub></span>
                  <span className="pillar-jump-link">Masse →</span>
                </div>
              </div>
              <div className="pillar-metrics">
                <div className="pillar-metric-cell">
                  <span className="pillar-metric-label">
                    <span className="semantic-dot" style={{ background: '#F59E0B' }} aria-hidden="true" />
                    Torio <Iso mass={232} el="Th" />
                  </span>
                  <span className="pillar-metric-val">
                    {NOMINAL_REF.I_inf_Th232_b.toFixed(1)} b <span className="pm-op">· θ<sub>1</sub> =</span> {data.thPts.theta_1.toFixed(2)}
                  </span>
                  <span className="pillar-metric-sub">N<sub>F0</sub> = {data.thSim.N_F0_cm3.toExponential(2)} at/cm³</span>
                </div>
                <div className="pillar-metric-cell">
                  <span className="pillar-metric-label">
                    <span className="semantic-dot" style={{ background: '#22D3EE' }} aria-hidden="true" />
                    Uranio <Iso mass={238} el="U" />
                  </span>
                  <span className="pillar-metric-val">
                    {NOMINAL_REF.I_inf_U238_b.toFixed(0)} b <span className="pm-op">· θ<sub>1</sub> =</span> {data.uPts.theta_1.toFixed(2)}
                  </span>
                  <span className="pillar-metric-sub">N<sub>F0</sub> = {data.uSim.N_F0_cm3.toExponential(2)} at/cm³</span>
                </div>
              </div>
              <div className="pillar-bars" aria-hidden="true">
                <div className="pillar-bar-row">
                  <span className="pillar-bar-tag mono" style={{ color: '#F59E0B' }}>Th</span>
                  <div className="pillar-bar-track"><div className="pillar-bar-fill" style={{ width: `${iInfThBar}%`, background: '#F59E0B' }} /></div>
                  <span className="pillar-bar-num mono">{NOMINAL_REF.I_inf_Th232_b.toFixed(0)} b</span>
                </div>
                <div className="pillar-bar-row">
                  <span className="pillar-bar-tag mono" style={{ color: '#22D3EE' }}>U</span>
                  <div className="pillar-bar-track"><div className="pillar-bar-fill" style={{ width: '100%', background: '#22D3EE' }} /></div>
                  <span className="pillar-bar-num mono">{NOMINAL_REF.I_inf_U238_b.toFixed(0)} b</span>
                </div>
              </div>
              <p className="pillar-prose">
                Meno risonanze su <Iso mass={232} el="Th" /> → θ<sub>1</sub> più bassa e carica {(data.thSim.m_tot_0_kg / 1000).toFixed(1)}{'\u00A0'}t vs {(data.uSim.m_tot_0_kg / 1000).toFixed(1)}{'\u00A0'}t.
              </p>
            </div>

            <div
              className={`pillar-card is-interactive ${cap4ChartView === 'enrichment_map' ? 'is-focused' : ''}`}
              onClick={() => setCap4ChartView('enrichment_map')}
              role="button"
              tabIndex={0}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  setCap4ChartView('enrichment_map');
                }
              }}
            >
              <div className="pillar-card-head">
                <span className="kpi-label">Economia Neutronica <PhysicsTooltip termKey="eta" /></span>
                <div className="pillar-head-right">
                  <span className="pillar-delta-pill is-safe mono">
                    {comparisonMode === 'same_duration' ? `${econRatio}% e` : `+${econRatio}% t*`}
                  </span>
                  <span className="pillar-jump-link">Mappa t*(e) →</span>
                </div>
              </div>
              <div className="pillar-metrics">
                <div className="pillar-metric-cell">
                  <span className="pillar-metric-label">
                    <span className="semantic-dot" style={{ background: '#F59E0B' }} aria-hidden="true" />
                    Torio <Iso mass={233} el="U" />
                  </span>
                  <span className="pillar-metric-val">
                    <span className="pm-op">e =</span> {(data.eTh * 100).toFixed(2)}% <span className="pm-op">· η =</span> {thBolState.eta.toFixed(2)}
                  </span>
                  <span className="pillar-metric-sub">η<sub>1</sub> = {eta1Th.toFixed(2)} · {data.thSim.specific_fiss_consumption_g_per_MWd.toFixed(2)} g/MWd</span>
                </div>
                <div className="pillar-metric-cell">
                  <span className="pillar-metric-label">
                    <span className="semantic-dot" style={{ background: '#22D3EE' }} aria-hidden="true" />
                    Uranio <Iso mass={235} el="U" />
                  </span>
                  <span className="pillar-metric-val">
                    <span className="pm-op">e =</span> {(eU * 100).toFixed(1)}% <span className="pm-op">· η =</span> {uBolState.eta.toFixed(2)}
                  </span>
                  <span className="pillar-metric-sub">η<sub>1</sub> = {eta1U.toFixed(2)} · {data.uSim.specific_fiss_consumption_g_per_MWd.toFixed(2)} g/MWd</span>
                </div>
              </div>
              <div className="pillar-bars" aria-hidden="true">
                <div className="pillar-bar-row">
                  <span className="pillar-bar-tag mono" style={{ color: '#F59E0B' }}>Th</span>
                  <div className="pillar-bar-track"><div className="pillar-bar-fill" style={{ width: `${econThBar}%`, background: '#F59E0B' }} /></div>
                  <span className="pillar-bar-num mono">
                    {comparisonMode === 'same_duration' ? `${(data.eTh * 100).toFixed(1)}%` : `${data.thSim.t_star_months.toFixed(1)} m`}
                  </span>
                </div>
                <div className="pillar-bar-row">
                  <span className="pillar-bar-tag mono" style={{ color: '#22D3EE' }}>U</span>
                  <div className="pillar-bar-track"><div className="pillar-bar-fill" style={{ width: `${econUBar}%`, background: '#22D3EE' }} /></div>
                  <span className="pillar-bar-num mono">
                    {comparisonMode === 'same_duration' ? `${(eU * 100).toFixed(1)}%` : `${data.uSim.t_star_months.toFixed(1)} m`}
                  </span>
                </div>
              </div>
              <p className="pillar-prose">
                {comparisonMode === 'same_duration' ? (
                  <>
                    A pari durata ({data.uSim.t_star_months.toFixed(2)} mesi) dimezza e e riduce il consumo specifico.
                  </>
                ) : (
                  <>
                    A pari e = 12% estende il ciclo di {(data.thSim.t_star_days / data.uSim.t_star_days).toFixed(2)}× ({data.thSim.t_star_months.toFixed(1)} vs {data.uSim.t_star_months.toFixed(1)} mesi).
                  </>
                )}
              </p>
            </div>

            <div
              className={`pillar-card is-interactive ${cap4ChartView === 'point_kinetics' ? 'is-focused' : ''}`}
              onClick={() => setCap4ChartView('point_kinetics')}
              role="button"
              tabIndex={0}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  setCap4ChartView('point_kinetics');
                }
              }}
            >
              <div className="pillar-card-head">
                <span className="kpi-label">Margine Cinetico <PhysicsTooltip termKey="betaEff" /></span>
                <div className="pillar-head-right">
                  <span className="pillar-delta-pill is-alert mono">−{NOMINAL_REF.beta_reduction_pct}% β<sub>eff</sub></span>
                  <span className="pillar-jump-link">Cinetica →</span>
                </div>
              </div>
              <div className="pillar-metrics">
                <div className="pillar-metric-cell">
                  <span className="pillar-metric-label">
                    <span className="semantic-dot" style={{ background: '#F59E0B' }} aria-hidden="true" />
                    Torio <Iso mass={233} el="U" />
                  </span>
                  <span className="pillar-metric-val">
                    {NOMINAL_REF.beta_eff_Th_pcm} pcm <span style={{ color: '#FDA4AF' }}>(−{NOMINAL_REF.beta_reduction_pct}%)</span>
                  </span>
                  <span className="pillar-metric-sub"><Iso mass={10} el="B" />(0) = {data.thSim.N_V_0_ppm_mass.toFixed(1)} ppm</span>
                </div>
                <div className="pillar-metric-cell">
                  <span className="pillar-metric-label">
                    <span className="semantic-dot" style={{ background: '#22D3EE' }} aria-hidden="true" />
                    Uranio <Iso mass={235} el="U" />
                  </span>
                  <span className="pillar-metric-val">{NOMINAL_REF.beta_eff_U_pcm} pcm</span>
                  <span className="pillar-metric-sub"><Iso mass={10} el="B" />(0) = {data.uSim.N_V_0_ppm_mass.toFixed(1)} ppm</span>
                </div>
              </div>
              <div className="pillar-bars" aria-hidden="true">
                <div className="pillar-bar-row">
                  <span className="pillar-bar-tag mono" style={{ color: '#F59E0B' }}>Th</span>
                  <div className="pillar-bar-track"><div className="pillar-bar-fill" style={{ width: `${betaThBar}%`, background: '#FB7185' }} /></div>
                  <span className="pillar-bar-num mono">{NOMINAL_REF.beta_eff_Th_pcm} pcm</span>
                </div>
                <div className="pillar-bar-row">
                  <span className="pillar-bar-tag mono" style={{ color: '#22D3EE' }}>U</span>
                  <div className="pillar-bar-track"><div className="pillar-bar-fill" style={{ width: '100%', background: '#22D3EE' }} /></div>
                  <span className="pillar-bar-num mono">{NOMINAL_REF.beta_eff_U_pcm} pcm</span>
                </div>
              </div>
              <p className="pillar-prose">
                Margine alla criticità pronta ridotto del {NOMINAL_REF.beta_reduction_pct}% su <Iso mass={233} el="U" /> → controllo <Iso mass={10} el="B" /> più fine.
              </p>
            </div>
                </>
              );
            })()}
          </div>

          <div className="figure-caption cap4b-pillars-caption">
            <strong>Bilancio dei 3 pilastri:</strong> confronto a vincoli identici ({NOMINAL_REF.P_th_MW} MW<sub>th</sub>, {NOMINAL_REF.V_m3.toFixed(2)} m³).
          </div>
        </div>
      </div>

      {/* Tabella Quantitativa Completa in <details> */}
      <details className="collapsible-box">
        <summary>
          <span>4.3 Tabella 4.1 — Confronto quantitativo completo Uranio vs Torio</span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="table-wrapper" style={{ margin: 0 }}>
          <div className="table-caption">
            Tabella 4.1: Confronto quantitativo finale U vs Th — pari arricchimento (<span className="mono">e = 12%</span>) e pari durata (<MathFormula latex={`t^* = ${tableSummary.uSim.t_star_months.toFixed(2)}\\,\\text{mesi}`} />)
            {breeding ? ' (+ Breeding)' : ' (Base)'}.
          </div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Grandezza di Progetto</th>
                <th className="num" style={{ color: '#22D3EE' }}>Ciclo Uranio (12%)</th>
                <th className="num" style={{ color: '#F59E0B' }}>Ciclo Torio (pari e = 12%)</th>
                <th className="num" style={{ color: '#F59E0B' }}>
                  Ciclo Torio (pari t<sup>*</sup>, {(tableSummary.eThMatch * 100).toFixed(2)}%)
                </th>
                <th>Interpretazione Fisica</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Arricchimento iniziale <span className="mono">e</span></td>
                <td className="num">{(eU * 100).toFixed(2)} %</td>
                <td className="num">{(eU * 100).toFixed(2)} %</td>
                <td className="num">{(tableSummary.eThMatch * 100).toFixed(2)} %</td>
                <td>Tutti entro il limite del 20% (soglia IAEA LEU); a pari t<sup>*</sup> il Torio dimezza e.</td>
              </tr>
              <tr>
                <td>Moderazione <MathFormula latex="\theta_1" /></td>
                <td className="num">{tableSummary.uPts.theta_1.toFixed(3)}</td>
                <td className="num">{tableSummary.thSamePts.theta_1.toFixed(3)}</td>
                <td className="num">{tableSummary.thMatchPts.theta_1.toFixed(3)}</td>
                <td><MathFormula latex="I_{\infty,c}(^{232}\text{Th}) \ll I_{\infty,c}(^{238}\text{U})" />.</td>
              </tr>
              <tr>
                <td>Densità <MathFormula latex="N_{F0}" /> [<MathFormula latex="\text{at/cm}^3" />]</td>
                <td className="num">{tableSummary.uSim.N_F0_cm3.toExponential(3)}</td>
                <td className="num">{tableSummary.thSameSim.N_F0_cm3.toExponential(3)}</td>
                <td className="num">{tableSummary.thMatchSim.N_F0_cm3.toExponential(3)}</td>
                <td>Tutte &lt; <MathFormula latex="N_{\mathrm{sol}}" /> (limite ossido solido compatto).</td>
              </tr>
              <tr>
                <td>Massa fissile / totale</td>
                <td className="num">{tableSummary.uSim.m_fiss_0_kg.toFixed(1)} kg / {(tableSummary.uSim.m_tot_0_kg / 1000).toFixed(2)} t</td>
                <td className="num">{tableSummary.thSameSim.m_fiss_0_kg.toFixed(1)} kg / {(tableSummary.thSameSim.m_tot_0_kg / 1000).toFixed(2)} t</td>
                <td className="num">{tableSummary.thMatchSim.m_fiss_0_kg.toFixed(1)} kg / {(tableSummary.thMatchSim.m_tot_0_kg / 1000).toFixed(2)} t</td>
                <td>Carica pesante maggiore per Torio.</td>
              </tr>
              <tr>
                <td>Durata <MathFormula latex="t^*" /></td>
                <td className="num">{tableSummary.uSim.t_star_days.toFixed(2)} gg ({tableSummary.uSim.t_star_months.toFixed(2)} mesi)</td>
                <td className="num">{tableSummary.thSameSim.t_star_days.toFixed(2)} gg ({tableSummary.thSameSim.t_star_months.toFixed(2)} mesi)</td>
                <td className="num">{tableSummary.thMatchSim.t_star_days.toFixed(2)} gg ({tableSummary.thMatchSim.t_star_months.toFixed(2)} mesi)</td>
                <td>
                  A pari e il Torio dura {(tableSummary.thSameSim.t_star_days / tableSummary.uSim.t_star_days).toFixed(2)}×.
                </td>
              </tr>
              <tr>
                <td>Consumo specifico</td>
                <td className="num">{tableSummary.uSim.specific_fiss_consumption_g_per_MWd.toFixed(3)} g/MWd</td>
                <td className="num">{tableSummary.thSameSim.specific_fiss_consumption_g_per_MWd.toFixed(3)} g/MWd</td>
                <td className="num">{tableSummary.thMatchSim.specific_fiss_consumption_g_per_MWd.toFixed(3)} g/MWd</td>
                <td><MathFormula latex="\eta_1(^{233}\text{U})" /> superiore.</td>
              </tr>
              <tr>
                <td>Burnup di scarica / Potenza spec.</td>
                <td className="num">
                  {tableSummary.uSim.discharge_burnup_GWd_per_tHM.toFixed(2)} GWd/t<sub>HM</sub> ({tableSummary.uSim.specific_power_MW_per_tHM.toFixed(2)} MW/t<sub>HM</sub>)
                </td>
                <td className="num">
                  {tableSummary.thSameSim.discharge_burnup_GWd_per_tHM.toFixed(2)} GWd/t<sub>HM</sub> ({tableSummary.thSameSim.specific_power_MW_per_tHM.toFixed(2)} MW/t<sub>HM</sub>)
                </td>
                <td className="num">
                  {tableSummary.thMatchSim.discharge_burnup_GWd_per_tHM.toFixed(2)} GWd/t<sub>HM</sub> ({tableSummary.thMatchSim.specific_power_MW_per_tHM.toFixed(2)} MW/t<sub>HM</sub>)
                </td>
                <td>Carica pesante Torio riduce MW/t<sub>HM</sub>.</td>
              </tr>
              <tr>
                <td><MathFormula latex="^{10}\text{B}(0) / \beta_{\mathrm{eff}}" /></td>
                <td className="num">{tableSummary.uSim.N_V_0_ppm_mass.toFixed(2)} ppm / {SAFETY_THRESHOLDS.BETA_EFF_PCM.U_Pu} pcm</td>
                <td className="num">{tableSummary.thSameSim.N_V_0_ppm_mass.toFixed(2)} ppm / {SAFETY_THRESHOLDS.BETA_EFF_PCM.Th_U} pcm</td>
                <td className="num">{tableSummary.thMatchSim.N_V_0_ppm_mass.toFixed(2)} ppm / {SAFETY_THRESHOLDS.BETA_EFF_PCM.Th_U} pcm</td>
                <td>Controllo più sensibile su Torio.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
      </div>
    </section>
      )}
    </>
  );
};
