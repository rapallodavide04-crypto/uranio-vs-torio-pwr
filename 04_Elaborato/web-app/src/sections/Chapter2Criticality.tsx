import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Atom, ChevronDown, Cpu, Flame, Layers, RotateCcw } from 'lucide-react';
import { THEME } from '../design/tokens';
import { ReactorCore3D } from '../components/ReactorCore3D';
import { NeutronChain3D } from '../components/NeutronChain3D';
import { ModerationChart } from '../components/Charts';
import { ControlSlider } from '../components/ControlSlider';
import { SafetyBanner } from '../components/SafetyBanner';
import { MathFormula } from '../components/MathFormula';
import { PhysicsTooltip } from '../components/PhysicsTooltip';
import { Iso, RichPhysicsText } from '../components/ChemFormula';
import {
  buildCoreParameters,
  computeState,
  prepareCrossSections,
  solveThetaOperatingPoints,
  generateModerationCurve,
  runBurnupAndPoison,
  simulateThermalPerturbation,
  CycleType,
  ResonanceMode,
  HD_OPT_B2,
} from '../physics/reactorEngine';
import { evaluateSafetyDiagnostics } from '../physics/thresholds';
import {
  mapAbsoluteFluxToVisualIntensity,
  mapFissileDensityToVisualFraction,
} from '../physics/neutronics3DModel';
import { formatLatexSci, NOMINAL_REF } from '../physics/nominalReference';

interface Chapter2CriticalityProps {
  reducedMotion: boolean;
}

export const Chapter2Criticality: React.FC<Chapter2CriticalityProps> = ({ reducedMotion }) => {
  const [cycle, setCycle] = useState<CycleType>('U_Pu');
  const [overlayBoth, setOverlayBoth] = useState<boolean>(false);
  const [stage3DMode, setStage3DMode] = useState<'micro' | 'core'>('micro');
  const [enrichmentPct, setEnrichmentPct] = useState<number>(12.0);
  const [rhoPcm, setRhoPcm] = useState<number>(5000);
  const [resonanceMode, setResonanceMode] = useState<ResonanceMode>('janis_inf');
  const [selectedBranch, setSelectedBranch] = useState<'theta_1' | 'theta_2'>('theta_1');
  const [perturbationActive, setPerturbationActive] = useState<boolean>(false);
  const [safetyOpen, setSafetyOpen] = useState<boolean>(false);

  const core = useMemo(() => buildCoreParameters({ P_th_MW: 3000, D_cm: 360 }), []);
  const xs = useMemo(() => prepareCrossSections(core), [core]);

  const e = enrichmentPct / 100;
  const KT = 1.0 / (1.0 - rhoPcm * 1e-5);
  const otherCycle: CycleType = cycle === 'U_Pu' ? 'Th_U' : 'U_Pu';

  const points = useMemo(
    () => solveThetaOperatingPoints(core, xs, cycle, e, KT, resonanceMode),
    [core, xs, cycle, e, KT, resonanceMode],
  );
  const curve = useMemo(
    () => generateModerationCurve(core, xs, cycle, e, KT, resonanceMode),
    [core, xs, cycle, e, KT, resonanceMode],
  );

  // Calcoli pesanti (burnup 2000 gg + diagnostica) differiti per mantenere slider e 3D a 60 fps
  const deferredCycle = useDeferredValue(cycle);
  const deferredE = useDeferredValue(e);
  const deferredRhoPcm = useDeferredValue(rhoPcm);
  const deferredPoints = useDeferredValue(points);
  const deferredResonanceMode = useDeferredValue(resonanceMode);
  const deferredBranch = useDeferredValue(selectedBranch);

  const burnup = useMemo(() => {
    if (!deferredPoints) return null;
    return runBurnupAndPoison(
      core,
      xs,
      deferredCycle,
      deferredE,
      deferredPoints.theta_1,
      deferredResonanceMode,
      false,
      1.0,
      2000,
    );
  }, [core, xs, deferredCycle, deferredE, deferredPoints, deferredResonanceMode]);

  const overlayData = useMemo(() => {
    if (!overlayBoth) return null;
    const ovPts = solveThetaOperatingPoints(core, xs, otherCycle, e, KT, resonanceMode);
    const ovCurve = generateModerationCurve(core, xs, otherCycle, e, KT, resonanceMode);
    return { ovPts, ovCurve };
  }, [overlayBoth, core, xs, otherCycle, e, KT, resonanceMode]);

  const canPerturb = Boolean(points || (overlayBoth && overlayData?.ovPts));
  useEffect(() => {
    if (!canPerturb && perturbationActive) {
      setPerturbationActive(false);
    }
  }, [canPerturb, perturbationActive]);

  const activeTheta = points ? (selectedBranch === 'theta_1' ? points.theta_1 : points.theta_2) : null;
  const perturbation = useMemo(() => {
    if (!perturbationActive || activeTheta === null) return null;
    return simulateThermalPerturbation(core, cycle, e, activeTheta, resonanceMode, 20.0);
  }, [perturbationActive, activeTheta, core, cycle, e, resonanceMode]);

  const microState = useMemo(() => {
    if (activeTheta === null) return null;
    const effCore = perturbationActive
      ? buildCoreParameters({ P_th_MW: core.P_th_MW, D_cm: core.D_cm, customHOverD: core.H_over_D, dT_C: 20.0 })
      : core;
    const effXs = perturbationActive ? prepareCrossSections(effCore) : xs;
    const N_F = core.N_M_cm3 / activeTheta;
    return computeState(effCore, effXs, cycle, e * N_F, (1.0 - e) * N_F, 0, 0, resonanceMode);
  }, [activeTheta, perturbationActive, core, xs, cycle, e, resonanceMode]);

  const corePhiBar =
    microState && microState.Sigma_f_cm1 > 0
      ? core.P_th_W / (core.V_cm3 * core.E_f_J * microState.Sigma_f_cm1)
      : 0;
  const coreN1 = activeTheta !== null ? e * (core.N_M_cm3 / activeTheta) : 0;

  const ovActiveTheta = overlayData?.ovPts
    ? selectedBranch === 'theta_1'
      ? overlayData.ovPts.theta_1
      : overlayData.ovPts.theta_2
    : null;
  const ovPerturbation = useMemo(() => {
    if (!overlayBoth || !perturbationActive || ovActiveTheta === null) return null;
    return simulateThermalPerturbation(core, otherCycle, e, ovActiveTheta, resonanceMode, 20.0);
  }, [overlayBoth, perturbationActive, ovActiveTheta, core, otherCycle, e, resonanceMode]);

  const diagnostics = useMemo(
    () =>
      evaluateSafetyDiagnostics({
        cycle: deferredCycle,
        e: deferredE,
        rhoPcm: deferredRhoPcm,
        points: deferredPoints,
        burnup,
        selectedBranch: deferredBranch,
      }),
    [deferredCycle, deferredE, deferredRhoPcm, deferredPoints, burnup, deferredBranch],
  );

  const resetDefaults = () => {
    setCycle('U_Pu');
    setOverlayBoth(false);
    setEnrichmentPct(12.0);
    setRhoPcm(5000);
    setResonanceMode('janis_inf');
    setSelectedBranch('theta_1');
    setPerturbationActive(false);
  };

  const activeAlert =
    diagnostics.find((d) => d.severity === 'danger') ?? diagnostics.find((d) => d.severity === 'warning');
  const hasAlert = Boolean(activeAlert);

  const stage3DModeSwitch = (
    <div className="canvas-ctrl-segmented no-print" role="group" aria-label="Modalità vista 3D Capitolo 2">
      <button
        type="button"
        className={`canvas-ctrl-btn ${stage3DMode === 'micro' ? 'active' : ''}`}
        aria-pressed={stage3DMode === 'micro'}
        onClick={() => setStage3DMode('micro')}
        title="Vista Micro-Neutronica 3D"
      >
        <Cpu size={12} aria-hidden="true" />
        <span>Micro</span>
      </button>
      <button
        type="button"
        className={`canvas-ctrl-btn ${stage3DMode === 'core' ? 'active' : ''}`}
        aria-pressed={stage3DMode === 'core'}
        onClick={() => setStage3DMode('core')}
        title="Vista Nocciolo 3D completo"
      >
        <Atom size={12} aria-hidden="true" />
        <span>Nocciolo 3D</span>
      </button>
    </div>
  );

  const moderationControls = (
    <>
      <div className="btn-row-flex-fill">
        <div className="segmented segmented-fill" role="group" aria-label="Ciclo nucleare analizzato">
          <button type="button" className={cycle === 'U_Pu' ? 'active-u' : ''} onClick={() => setCycle('U_Pu')}>
            Uranio
          </button>
          <button type="button" className={cycle === 'Th_U' ? 'active-th' : ''} onClick={() => setCycle('Th_U')}>
            Torio
          </button>
        </div>

        <button
          type="button"
          className={`btn btn-sm btn-toggle ${overlayBoth ? 'is-active' : ''}`}
          aria-pressed={overlayBoth}
          onClick={() => setOverlayBoth((v) => !v)}
        >
          <Layers size={13} aria-hidden="true" />
          U + Th
        </button>

        <div className="segmented segmented-fill" role="group" aria-label="Modello integrale di risonanza">
          <button type="button" className={resonanceMode === 'janis_inf' ? 'active-neutral' : ''} onClick={() => setResonanceMode('janis_inf')}>
            <MathFormula latex="I_\infty" /> JANIS
          </button>
          <button type="button" className={resonanceMode === 'correlazione_L9' ? 'active-neutral' : ''} onClick={() => setResonanceMode('correlazione_L9')}>
            Corr. empirica
          </button>
        </div>

        <button
          type="button"
          className="ghost-icon-btn"
          style={{ width: 32, height: 32, minHeight: 32, padding: 0, flex: '0 0 auto' }}
          onClick={resetDefaults}
          aria-label="Ripristina valori nominali"
          title="Ripristina valori nominali"
        >
          <RotateCcw size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="grid-2">
        <ControlSlider
          label={<span>Arricchimento <PhysicsTooltip termKey="e" /></span>}
          ariaLabel="Arricchimento atomico in percentuale"
          value={enrichmentPct}
          min={3.0}
          max={24.0}
          step={0.1}
          decimals={1}
          unit="%"
          defaultValue={12.0}
          accent="neutral"
          reducedMotion={reducedMotion}
          onChange={setEnrichmentPct}
        />
        <ControlSlider
          label={<span>Eccesso ρ<sub>0</sub> <PhysicsTooltip termKey="pcm" /></span>}
          ariaLabel="Eccesso di reattività iniziale in pcm"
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
      </div>

      <div className="btn-row-flex-fill cap2-action-row">
        <div className="segmented segmented-fill" role="group" aria-label="Punto di lavoro sottoposto a perturbazione">
          <button type="button" className={selectedBranch === 'theta_1' ? 'active-safe' : ''} onClick={() => setSelectedBranch('theta_1')}>
            <span>θ<sub>1</sub> (Sotto-moderato)</span>
          </button>
          <button type="button" className={selectedBranch === 'theta_2' ? 'active-alert' : ''} onClick={() => setSelectedBranch('theta_2')}>
            <span>θ<sub>2</sub> (Sovra-moderato)</span>
          </button>
        </div>

        <button
          type="button"
          disabled={!canPerturb && !perturbationActive}
          className={perturbationActive ? 'btn btn-alert' : 'btn btn-thermal'}
          onClick={() => setPerturbationActive((v) => !v)}
        >
          <Flame size={14} aria-hidden="true" />
          <span>{perturbationActive ? 'Ripristina 300 °C' : 'Simula ΔT = +20 °C'}</span>
        </button>
      </div>

      {(perturbation || (overlayBoth && ovPerturbation)) && (() => {
        const anyUnstable =
          (perturbation && !perturbation.is_stable) || (overlayBoth && ovPerturbation && !ovPerturbation.is_stable);
        const primaryTag = cycle === 'U_Pu' ? 'U' : 'Th';
        const otherTag = otherCycle === 'U_Pu' ? 'U' : 'Th';
        const primaryColor = cycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
        const otherColor = otherCycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
        return (
          <div
            role="status"
            style={{
              fontSize: '0.8rem',
              padding: '6px 10px',
              borderRadius: 8,
              background: anyUnstable ? THEME.semantic.alertSoft : THEME.semantic.safeSoft,
              border: `1px solid ${anyUnstable ? THEME.semantic.alert : THEME.semantic.safe}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            {perturbation && (
              <div>
                {overlayBoth && (
                  <span style={{ color: primaryColor, fontWeight: 700, marginRight: 6 }}>
                    {primaryTag}:
                  </span>
                )}
                <span className="mono" style={{ fontWeight: 700 }}>
                  θ: {perturbation.theta_before.toFixed(2)} → {perturbation.theta_after.toFixed(2)} | Δρ = {perturbation.delta_rho_pcm > 0 ? '+' : ''}
                  {perturbation.delta_rho_pcm.toFixed(0)} pcm | α<sub>T</sub> = {perturbation.alpha_T_pcm_per_K > 0 ? '+' : ''}
                  {perturbation.alpha_T_pcm_per_K.toFixed(1)} pcm/K
                </span>{' '}
                · {perturbation.is_stable ? 'Feedback negativo (sicuro).' : 'Feedback positivo (instabile!).'}
              </div>
            )}
            {overlayBoth && ovPerturbation && (
              <div>
                <span style={{ color: otherColor, fontWeight: 700, marginRight: 6 }}>
                  {otherTag}:
                </span>
                <span className="mono" style={{ fontWeight: 700 }}>
                  θ: {ovPerturbation.theta_before.toFixed(2)} → {ovPerturbation.theta_after.toFixed(2)} | Δρ = {ovPerturbation.delta_rho_pcm > 0 ? '+' : ''}
                  {ovPerturbation.delta_rho_pcm.toFixed(0)} pcm | α<sub>T</sub> = {ovPerturbation.alpha_T_pcm_per_K > 0 ? '+' : ''}
                  {ovPerturbation.alpha_T_pcm_per_K.toFixed(1)} pcm/K
                </span>{' '}
                · {ovPerturbation.is_stable ? 'Feedback negativo (sicuro).' : 'Feedback positivo (instabile!).'}
              </div>
            )}
          </div>
        );
      })()}
    </>
  );

  return (
    <section id="cap-2" className="chapter-section" aria-labelledby="cap-2-title">
      <div className="chapter-header">
        <h2 id="cap-2-title" className="chapter-title">
          2. Rapporto di Moderazione <MathFormula latex="\theta_1" /> vs <MathFormula latex="\theta_2" /> e Cascata Neutronica 3D
        </h2>
        <p className="chapter-lead" style={{ marginBottom: 0 }}>
          Esplora le intersezioni <MathFormula latex="k_\infty(\theta) = K_T / P_{\mathrm{NL}}(\theta)" />, confronta U + Th sovrapposti e osserva in 3D la risposta a <MathFormula latex="\Delta T = +20\,^\circ\text{C}" />.
        </p>
      </div>

      <div className="chapter-main-stage">
        {/* Riga 1: Grafico k_inf(theta) e Stage 3D perfettamente allineati su bordi superiore, inferiore e didascalie (CSS Subgrid) */}
        <div className="grid-asymmetric" style={{ flex: 1, minHeight: 0 }}>
          <ModerationChart
            cycle={cycle}
            curve={curve}
            points={points}
            selectedBranch={selectedBranch}
            perturbation={perturbation}
            overlayCycle={overlayBoth ? otherCycle : undefined}
            overlayCurve={overlayBoth ? overlayData?.ovCurve : undefined}
            overlayPoints={overlayBoth ? overlayData?.ovPts : undefined}
            overlayPerturbation={ovPerturbation}
            compact
            modalControls={moderationControls}
          />

          <figure className="figure-box figure-box-grow">
            {stage3DMode === 'micro' ? (
              <NeutronChain3D
                cycle={cycle}
                theta={microState?.theta ?? activeTheta ?? 10}
                resonanceMode={resonanceMode}
                thermalDeltaRho={perturbation ? perturbation.delta_rho_pcm : 0}
                selectedBranch={selectedBranch}
                resonanceEscapeP={microState?.p}
                thermalUtilizationF={microState?.f}
                effectiveI={microState?.I_b}
                enrichment={e}
                waterDensityRatio={perturbation ? perturbation.rho_H2O_after / core.rho_H2O_g_cm3 : 1.0}
                reducedMotion={reducedMotion}
                height="100%"
                toolbarModeSwitch={stage3DModeSwitch}
              />
            ) : (
              <ReactorCore3D
                cycle={cycle}
                hOverD={HD_OPT_B2}
                fluxIntensity={points && corePhiBar > 0 ? mapAbsoluteFluxToVisualIntensity(corePhiBar) : 0.36}
                boronFraction={0}
                fissileDensityFactor={points && coreN1 > 0 ? mapFissileDensityToVisualFraction(coreN1) : 0.2}
                thermalDeltaRho={perturbation ? perturbation.delta_rho_pcm : 0}
                waterDensityRatio={perturbation ? perturbation.rho_H2O_after / core.rho_H2O_g_cm3 : 1.0}
                leakageFraction={microState ? 1 - microState.P_NL : 0.0005}
                isSubcritical={!points}
                reducedMotion={reducedMotion}
                height="100%"
                toolbarModeSwitch={stage3DModeSwitch}
                telemetry={
                  points
                    ? {
                        kEff: perturbation ? perturbation.k_eff_after : KT,
                        theta: perturbation ? perturbation.theta_after : activeTheta ?? points.theta_1,
                      }
                    : undefined
                }
              />
            )}
            <figcaption className="figure-caption">
              <strong>{stage3DMode === 'micro' ? 'Simulazione 3D:' : 'Modello 3D:'}</strong>{' '}
              {stage3DMode === 'micro' ? (
                <span>
                  Micro-cella neutronica: moderazione in <MathFormula latex="\text{H}_2\text{O}" />, trappole risonanti{' '}
                  {resonanceMode === 'janis_inf' ? (
                    <MathFormula latex="I_\infty" />
                  ) : (
                    <MathFormula latex="I_{\mathrm{eff}}" />
                  )}{' '}
                  e cascata di fissione.
                </span>
              ) : (
                'Nocciolo 3D sincronizzato ai parametri correnti.'
              )}
            </figcaption>
          </figure>
        </div>

        {/* Riga 2: Consolle controlli (sx) e 4 Fattori Live (dx) allineati alla stessa altezza */}
        <div className="cap2-bottom-grid">
          <div className="card no-print cap2-controls-card">
            {moderationControls}
          </div>

          <div className="card cap2-factors-card" aria-label="Bilancio dei quattro fattori nel punto di lavoro">
            <div className="cap2-factors-head">
              <span className="cap2-factors-title">
                4 Fattori Live ({selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂'} ={' '}
                <span className="mono">{microState ? microState.theta.toFixed(2) : '—'}</span>)
              </span>
              <div className="cap2-factors-meta">
                <span className="mono">
                  k<sub>∞</sub> = {microState ? microState.k_inf.toFixed(4) : '—'} ·{' '}
                  <span style={{ color: THEME.semantic.safe }}>
                    P<sub>NL</sub> = {microState ? `${(microState.P_NL * 100).toFixed(2)}%` : '—'}
                  </span>
                </span>
                {perturbation && (
                  <span className={`cap2-factors-dt mono ${perturbation.is_stable ? 'is-safe' : 'is-alert'}`}>
                    <Flame size={12} aria-hidden="true" />
                    <span>
                      Δρ(+20 °C) = {perturbation.delta_rho_pcm > 0 ? '+' : ''}
                      {perturbation.delta_rho_pcm.toFixed(0)} pcm
                    </span>
                  </span>
                )}
              </div>
            </div>
            <div className="cap2-factors-grid">
              <div className="cap2-factor-cell">
                <span className="cap2-factor-sym">η (Riprod.)</span>
                <span
                  className="cap2-factor-val mono"
                  style={{ color: cycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium }}
                >
                  {microState ? microState.eta.toFixed(3) : '—'}
                </span>
                <span className="cap2-factor-sub">Fissile termico</span>
              </div>
              <div className="cap2-factor-cell">
                <span className="cap2-factor-sym">ε (Veloce)</span>
                <span className="cap2-factor-val mono">
                  {microState ? microState.eps.toFixed(3) : '—'}
                </span>
                <span className="cap2-factor-sub">Mezzo omogeneo</span>
              </div>
              <div className="cap2-factor-cell">
                <span className="cap2-factor-sym">p (Rison.)</span>
                <span className="cap2-factor-val mono" style={{ color: THEME.semantic.boron }}>
                  {microState ? microState.p.toFixed(4) : '—'}
                </span>
                <span className="cap2-factor-sub">Sfuggita epiterm.</span>
              </div>
              <div className="cap2-factor-cell">
                <span className="cap2-factor-sym">f (Utiliz.)</span>
                <span className="cap2-factor-val mono" style={{ color: THEME.semantic.uranium }}>
                  {microState ? microState.f.toFixed(4) : '—'}
                </span>
                <span className="cap2-factor-sub">Assorb. nel comb.</span>
              </div>
            </div>
          </div>
        </div>

        {/* Soglie di Sicurezza a tutta larghezza sotto entrambe le colonne (mai auto-espansa: avviso inline compatto) */}
        <details
          className="collapsible-box cap2-safety-box"
          open={safetyOpen}
          onToggle={(e) => setSafetyOpen(e.currentTarget.open)}
        >
          <summary className="vlab-safety-bar-summary" style={{ fontSize: '0.85rem' }}>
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

        {/* Teoria e formule in pannello espandibile */}
        <details className="collapsible-box">
          <summary>
            <span>2.1–2.4 Formula dei quattro fattori, limite di densità solida N<sub>F</sub> e stabilità termica</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="theory-panel">
            <div className="theory-context">
              <p className="prose" style={{ fontSize: '0.91rem', margin: 0 }}>
                La ricerca dei punti di criticità al variare del rapporto di moderazione <MathFormula latex="\theta = N_M/N_F" /> accoppia la formula dei quattro fattori in mezzo infinito con la probabilità di non fuga dal cilindro finito. Adottando gli integrali di risonanza <PhysicsTooltip termKey="Iinf" /> estratti da JANIS ({NOMINAL_REF.I_inf_U238_b.toFixed(1)} b per <Iso mass={238} el="U" />, {NOMINAL_REF.I_inf_Th232_b.toFixed(1)} b per <Iso mass={232} el="Th" />), la densità atomica del combustibile <MathFormula latex="N_{F0} = N_M/\theta_1" /> vale <MathFormula latex={`${formatLatexSci(NOMINAL_REF.U_base.N_F0_cm3, 3)}\\,\\text{at/cm}^3`} /> (U) e <MathFormula latex={`${formatLatexSci(NOMINAL_REF.Th_same_e_base.N_F0_cm3, 3)}\\,\\text{at/cm}^3`} /> (Th), valori entrambi inferiori alla densità atomica di metallo pesante dell&apos;ossido ceramico solido compatto.
              </p>
            </div>

            <div className="theory-eq-grid">
              <div className="theory-eq-col">
                <MathFormula
                  displayMode
                  equationNumber="2.1"
                  latex="k_{\mathrm{eff}}(\theta, e) = \underbrace{\eta(e)\,\varepsilon\,p(\theta, e)\,f(\theta, e)}_{k_\infty(\theta, e)} \cdot \underbrace{\frac{1}{1 + L^2(\theta)\,B^2}}_{P_{\mathrm{NL}}(\theta)} = K_T = \frac{1}{1 - \rho}"
                  legend={<span>Bilancio neutronico stazionario a inizio ciclo (BOL): la criticità di progetto richiede <MathFormula latex="k_{\mathrm{eff}} = K_T" /> per garantire la riserva di reattività iniziale <MathFormula latex="\rho" /> compensabile dal boro disciolto.</span>}
                />
              </div>

              <div className="theory-params-card">
                <div className="theory-params-title">Fattori e Variabili di Criticità</div>
                <ul className="theory-param-list">
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><PhysicsTooltip termKey="kinf" /></span>
                    <span>Fattore moltiplicativo in mezzo infinito dato dal prodotto <MathFormula latex="\eta\,\varepsilon\,p\,f" />.</span>
                  </li>
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><PhysicsTooltip termKey="eta" />, <MathFormula latex="\varepsilon" /></span>
                    <span>Fattore di riproduzione (neutroni di fissione per assorbimento termico nel combustibile) e fattore di fissione veloce (<MathFormula latex="\varepsilon = 1" /> in mezzo omogeneo).</span>
                  </li>
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><PhysicsTooltip termKey="p" />, <PhysicsTooltip termKey="f" /></span>
                    <span>Probabilità di sfuggita alle risonanze epitermiche e utilizzazione termica nel combustibile.</span>
                  </li>
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><PhysicsTooltip termKey="PNL" /></span>
                    <span>Non fuga dal nocciolo finito, funzione di <MathFormula latex="L^2(\theta)" /> (area di diffusione) e <PhysicsTooltip termKey="B2" />.</span>
                  </li>
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><MathFormula latex="K_T,\,\rho" /></span>
                    <span>Fattore di moltiplicazione target ed eccesso di reattività iniziale in <PhysicsTooltip termKey="pcm" /> (<MathFormula latex="K_T = 1/(1 - \rho)" />).</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="theory-prose-sections">
              <div className="theory-subblock">
                <div className="theory-subblock-title">Competizione tra p(θ) e f(θ)</div>
                <ul className="theory-bullet-list">
                  <li><strong>Basso θ (sotto-moderato):</strong> prevalgono le catture in risonanza sui fertili e <MathFormula latex="p(\theta)" /> crolla.</li>
                  <li><strong>Alto θ (sovra-moderato):</strong> prevale l&apos;assorbimento parassita in <MathFormula latex="\mathrm{H_2O}" /> e cala <MathFormula latex="f(\theta)" />.</li>
                </ul>
              </div>
              <div className="theory-subblock">
                <div className="theory-subblock-title">Limite di densità solida e scelta di I<sub>∞,c</sub> JANIS</div>
                <ul className="theory-bullet-list">
                  <li><strong>Correlazione empirica:</strong> spinge <MathFormula latex="\theta_1 < 1" /> superando la densità fisica dell&apos;ossido solido compatto.</li>
                  <li><strong><MathFormula latex="I_{\infty,c}" /> JANIS:</strong> resta sotto il limite solido ({NOMINAL_REF.U_base.solidPct.toFixed(1)}% <MathFormula latex="\mathrm{UO}_2" />, {NOMINAL_REF.Th_same_e_base.solidPct.toFixed(1)}% <MathFormula latex="\mathrm{ThO}_2" />).</li>
                </ul>
              </div>
              <div className="theory-subblock">
                <div className="theory-subblock-title">Stabilità termica (ΔT = +20 °C)</div>
                <ul className="theory-bullet-list">
                  <li><strong>Ramo θ₁ (stabile):</strong> l&apos;acqua si espande (<MathFormula latex="\theta\downarrow" />), <MathFormula latex="p(\theta)" /> cala e spegne la potenza.</li>
                  <li><strong>Ramo θ₂ (instabile):</strong> meno acqua riduce le catture parassite e amplifica la reattività.</li>
                </ul>
              </div>
            </div>

            <div className="theory-callout thorium">
              <span className="theory-callout-label">In sintesi</span>
              Solo il punto sotto-moderato <MathFormula latex="\theta_1" /> garantisce stabilità termica passiva (<MathFormula latex="\alpha_T < 0" />): un riscaldamento riduce <MathFormula latex="\rho_{\text{H}_2\text{O}}" /> e abbassa spontaneamente <MathFormula latex="k_{\mathrm{eff}}" />.
            </div>
          </div>
        </details>
      </div>
    </section>
  );
};
