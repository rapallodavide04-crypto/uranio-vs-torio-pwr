import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Repeat, ChevronDown } from 'lucide-react';
import { ReactorCore3D } from '../components/ReactorCore3D';
import { BurnupChart } from '../components/Charts';
import { ControlSlider } from '../components/ControlSlider';
import { MathFormula } from '../components/MathFormula';
import { PhysicsTooltip } from '../components/PhysicsTooltip';
import { Iso } from '../components/ChemFormula';
import {
  buildCoreParameters,
  computeState,
  prepareCrossSections,
  solveThetaOperatingPoints,
  runBurnupAndPoison,
  CycleType,
  DAYS_PER_MONTH,
  HD_OPT_B2,
} from '../physics/reactorEngine';
import {
  mapAbsoluteFluxToVisualIntensity,
  mapBoronPpmToVisualFraction,
  mapFissileDensityToVisualFraction,
} from '../physics/neutronics3DModel';
import { NOMINAL_REF } from '../physics/nominalReference';

interface Chapter3BurnupProps {
  reducedMotion: boolean;
}

export const Chapter3Burnup: React.FC<Chapter3BurnupProps> = ({ reducedMotion }) => {
  const [cycle, setCycle] = useState<CycleType>('U_Pu');
  const [breeding, setBreeding] = useState<boolean>(false);
  const [day, setDay] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(true);

  const core = useMemo(() => buildCoreParameters({ P_th_MW: 3000, D_cm: 360 }), []);
  const xs = useMemo(() => prepareCrossSections(core), [core]);

  const e = 0.12;
  const rhoPcm = 5000;
  const KT = 1 / (1 - rhoPcm * 1e-5);

  const { simBase, simBreed } = useMemo(() => {
    const pts = solveThetaOperatingPoints(core, xs, cycle, e, KT, 'janis_inf')!;
    return {
      simBase: runBurnupAndPoison(core, xs, cycle, e, pts.theta_1, 'janis_inf', false, 1.0, 2500),
      simBreed: runBurnupAndPoison(core, xs, cycle, e, pts.theta_1, 'janis_inf', true, 1.0, 2500),
    };
  }, [core, xs, cycle, e, KT]);

  const sim = breeding ? simBreed : simBase;
  const maxDay = sim.t_star_days;

  useEffect(() => {
    setDay(0);
    setPlaying(false);
  }, [cycle]);

  const dayRef = useRef(day);
  dayRef.current = day;

  useEffect(() => {
    setDay((d) => Math.min(d, maxDay));
  }, [maxDay]);

  useEffect(() => {
    if (reducedMotion && playing) setPlaying(false);
  }, [reducedMotion, playing]);

  // Animazione burnup fluida con requestAnimationFrame + dt (safe su React 19 automatic batching)
  useEffect(() => {
    if (!playing || reducedMotion || maxDay <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    const baseDurationS = 11.0;
    const daysPerSec = maxDay / baseDurationS;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const next = dayRef.current + daysPerSec * dt;
      if (next >= maxDay) {
        if (loop) {
          dayRef.current = 0;
          setDay(0);
        } else {
          dayRef.current = maxDay;
          setDay(maxDay);
          setPlaying(false);
          return;
        }
      } else {
        dayRef.current = next;
        setDay(next);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, maxDay, loop, reducedMotion]);

  const curState = useMemo(() => {
    const h = sim.history;
    if (h.length === 0) return null;
    if (day <= 0) return h[0];
    if (day >= h[h.length - 1].t_days) return h[h.length - 1];
    let idx = 0;
    while (idx < h.length - 2 && h[idx + 1].t_days < day) idx++;
    const a = h[idx];
    const b = h[idx + 1];
    const f = (day - a.t_days) / Math.max(b.t_days - a.t_days, 1e-6);
    return {
      t_days: day,
      t_months: day / DAYS_PER_MONTH,
      k_eff: a.k_eff + f * (b.k_eff - a.k_eff),
      phi_bar: a.phi_bar + f * (b.phi_bar - a.phi_bar),
      N_1: a.N_1 + f * (b.N_1 - a.N_1),
      N_2: a.N_2 + f * (b.N_2 - a.N_2),
      N_3: a.N_3 + f * (b.N_3 - a.N_3),
      N_V: a.N_V + f * (b.N_V - a.N_V),
      B10_ppm: a.B10_ppm + f * (b.B10_ppm - a.B10_ppm),
    };
  }, [sim.history, day]);

  const fluxRatio = curState ? curState.phi_bar / sim.phi_0 : 1.0;
  const boronFrac = curState && sim.N_V_0_ppm_mass > 0 ? Math.max(0, curState.B10_ppm / sim.N_V_0_ppm_mass) : 0;
  const fissileRem = curState ? Math.max(0, Math.min(1, curState.N_1 / sim.history[0].N_1)) : 1;
  const burnProgress = Math.max(0, Math.min(1, day / Math.max(maxDay, 1)));
  const breedFrac =
    breeding && curState ? Math.max(0, Math.min(1, curState.N_3 / (sim.history[0].N_1 * 0.25))) : 0;
  const realLeak = useMemo(() => {
    if (!curState) return 0.0005;
    return 1 - computeState(core, xs, cycle, curState.N_1, curState.N_2, curState.N_3, curState.N_V, 'janis_inf').P_NL;
  }, [core, xs, cycle, curState]);
  const gainDays = simBreed.t_star_days - simBase.t_star_days;
  const cycleAccent = cycle === 'U_Pu' ? '#22D3EE' : '#F59E0B';

  const phaseTitle =
    burnProgress < 0.08 ? (
      <>
        Inizio Ciclo · Carica Fresca (<Iso mass={10} el="B" /> Max)
      </>
    ) : burnProgress < 0.85 ? (
      <>
        Esercizio · Diluizione <Iso mass={10} el="B" /> &amp; Flusso <span className="sym-bar">Φ</span>↑
      </>
    ) : (
      <>
        Fine Ciclo · Boro Esaurito (<Iso mass={10} el="B" /> → 0 ppm)
      </>
    );

  const burnupTimelineControls = (
    <>
      <ControlSlider
        label="Timeline Burnup (0 → t*)"
        ariaLabel="Giorno di esercizio nella simulazione di burnup"
        value={day}
        min={0}
        max={Number(maxDay.toFixed(1))}
        step={1}
        decimals={1}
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
            if (!playing && day >= maxDay - 1) setDay(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
          <span>{playing ? 'Pausa' : 'Anima Ciclo'}</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setDay(0); }}>
          <RotateCcw size={12} aria-hidden="true" />
          Inizio
        </button>
        <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setDay(maxDay * 0.5); }}>
          50%
        </button>
        {maxDay > 183 && (
          <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setDay(182.6); }}>
            6 mesi
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={() => { setPlaying(false); setDay(maxDay); }}>
          Fine
        </button>
        <button
          type="button"
          className={`btn btn-sm btn-toggle ${loop ? 'is-active' : ''}`}
          style={{ flex: '0 0 auto' }}
          aria-pressed={loop}
          onClick={() => setLoop((l) => !l)}
          title="Ripetizione ciclica automatica"
        >
          <Repeat size={12} aria-hidden="true" />
        </button>
      </div>
    </>
  );

  const burnupModalControls = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="btn-row-flex-fill">
        <div className="segmented segmented-fill" role="group" aria-label="Ciclo per burnup nel grafico ingrandito">
          <button type="button" className={cycle === 'U_Pu' ? 'active-u' : ''} onClick={() => setCycle('U_Pu')}>
            <span>Ciclo Uranio (<Iso mass={235} el="U" />)</span>
          </button>
          <button type="button" className={cycle === 'Th_U' ? 'active-th' : ''} onClick={() => setCycle('Th_U')}>
            <span>Ciclo Torio (<Iso mass={233} el="U" />)</span>
          </button>
        </div>
        <div className="segmented segmented-fill" role="group" aria-label="Modello Base vs Breeding nel grafico ingrandito">
          <button type="button" className={!breeding ? 'active-neutral' : ''} onClick={() => setBreeding(false)}>
            Base
          </button>
          <button type="button" className={breeding ? 'active-neutral' : ''} onClick={() => setBreeding(true)}>
            <span>+ Breeding ({cycle === 'U_Pu' ? <Iso mass={239} el="Pu" /> : <Iso mass={233} el="U" />})</span>
          </button>
        </div>
      </div>
      {burnupTimelineControls}
    </div>
  );

  return (
    <section id="cap-3" className="chapter-section" aria-labelledby="cap-3-title">
      <div className="chapter-header">
        <h2 id="cap-3-title" className="chapter-title">
          3. Evoluzione del Burnup e Controllo Chimico al Boro <Iso mass={10} el="B" />
        </h2>
        <p className="chapter-lead" style={{ marginBottom: 0 }}>
          A potenza costante (<MathFormula latex={`${NOMINAL_REF.P_th_MW.toFixed(0)}\\,\\text{MW}_{\\text{th}}`} />), mentre il fissile <MathFormula latex="N_1" /> si consuma, il boro <Iso mass={10} el="B" /> viene diluito e il flusso medio <PhysicsTooltip termKey="phiBar" /> cresce fino a <PhysicsTooltip termKey="tStar" /> compensando il calo di <MathFormula latex="\Sigma_f(t)" />.
        </p>
      </div>

      <div className="chapter-main-stage">
        {/* Plancia Showstopper Burnup */}
        <div className="burnup-stage-card">
        {/* Barra di controllo superiore: Ciclo, Breeding, Stato Fase */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }} className="no-print">
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="segmented" role="group" aria-label="Ciclo per burnup">
              <button type="button" className={cycle === 'U_Pu' ? 'active-u' : ''} onClick={() => setCycle('U_Pu')}>
                <span>Ciclo Uranio (<Iso mass={235} el="U" />)</span>
              </button>
              <button type="button" className={cycle === 'Th_U' ? 'active-th' : ''} onClick={() => setCycle('Th_U')}>
                <span>Ciclo Torio (<Iso mass={233} el="U" />)</span>
              </button>
            </div>
            <div className="segmented" role="group" aria-label="Modello Base vs Breeding">
              <button type="button" className={!breeding ? 'active-neutral' : ''} onClick={() => setBreeding(false)}>
                Base
              </button>
              <button type="button" className={breeding ? 'active-neutral' : ''} onClick={() => setBreeding(true)}>
                <span>+ Breeding ({cycle === 'U_Pu' ? <Iso mass={239} el="Pu" /> : <Iso mass={233} el="U" />})</span>
              </button>
            </div>
          </div>

          <span className="phase-status-pill">
            <span
              className="semantic-dot"
              style={{ background: burnProgress >= 0.94 ? '#10B981' : '#A855F7' }}
              aria-hidden="true"
            />
            <span>{phaseTitle}</span>
          </span>
        </div>

        {/* Griglia Asimmetrica Bilanciata: 3D + Timeline Burnup a sinistra | 4 Gauge + BurnupChart a destra */}
        <div className="grid-asymmetric" style={{ flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
            <figure className="figure-box figure-box-grow">
              <ReactorCore3D
                cycle={cycle}
                hOverD={HD_OPT_B2}
                fluxIntensity={curState ? mapAbsoluteFluxToVisualIntensity(curState.phi_bar) : 0.96}
                boronFraction={curState ? mapBoronPpmToVisualFraction(curState.B10_ppm) : 0}
                burnupProgress={burnProgress}
                fissileRemaining={fissileRem}
                fissileDensityFactor={curState ? mapFissileDensityToVisualFraction(curState.N_1) : 0.55}
                breedingFraction={breedFrac}
                leakageFraction={realLeak}
                reducedMotion={reducedMotion}
                height="100%"
                label={cycle === 'U_Pu' ? <>Nocciolo Uranio (<Iso mass={235} el="U" />)</> : <>Nocciolo Torio (<Iso mass={233} el="U" />)</>}
                telemetry={
                  curState
                    ? {
                        burnupDay: `${Math.round(day)}/${Math.round(maxDay)} gg`,
                        kEff: 1.0,
                        boronPpm: curState.B10_ppm,
                      }
                    : undefined
                }
              />
              <figcaption className="figure-caption">
                <strong>Modello 3D:</strong> Diluizione chimica <Iso mass={10} el="B" />, aumento di <MathFormula latex="\bar{\Phi}(t)" /> e fissili di breeding.
              </figcaption>
            </figure>

            {/* Plancia Timeline Burnup compatta nella stessa schermata */}
            <div className="card no-print" style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: 10, flexShrink: 0 }}>
              {burnupTimelineControls}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0 }}>
            {/* 4 KPI Compatti Orizzontali con mini-barra (massimo respiro verticale al grafico burnup) */}
            {curState && (
              <div className="burnup-kpi-strip" style={{ flexShrink: 0 }}>
                <div className="burnup-kpi-card">
                  <div className="burnup-kpi-top">
                    <span className="burnup-kpi-label">Fissile <MathFormula latex="N_1" /></span>
                    <span className="burnup-kpi-val mono" style={{ color: cycleAccent }}>
                      {(fissileRem * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="burnup-kpi-bar">
                    <div className="burnup-kpi-fill" style={{ width: `${Math.max(0, Math.min(100, fissileRem * 100))}%`, background: cycleAccent }} />
                  </div>
                  <span className="burnup-kpi-sub mono">{(curState.N_1 / 1e20).toFixed(2)}e20 at/cm³</span>
                </div>

                <div className="burnup-kpi-card">
                  <div className="burnup-kpi-top">
                    <span className="burnup-kpi-label">Flusso <MathFormula latex="\bar{\Phi}/\bar{\Phi}_0" /></span>
                    <span className="burnup-kpi-val mono" style={{ color: '#38BDF8' }}>
                      {fluxRatio.toFixed(2)}×
                    </span>
                  </div>
                  <div className="burnup-kpi-bar">
                    <div className="burnup-kpi-fill" style={{ width: `${Math.max(0, Math.min(100, ((fluxRatio - 0.8) / 0.9) * 100))}%`, background: '#38BDF8' }} />
                  </div>
                  <span className="burnup-kpi-sub mono">{(curState.phi_bar / 1e13).toFixed(2)}e13 n/cm²s</span>
                </div>

                <div className="burnup-kpi-card">
                  <div className="burnup-kpi-top">
                    <span className="burnup-kpi-label">Boro <MathFormula latex="^{10}\text{B}" /></span>
                    <span className="burnup-kpi-val mono" style={{ color: '#A855F7' }}>
                      {(boronFrac * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="burnup-kpi-bar">
                    <div className="burnup-kpi-fill" style={{ width: `${Math.max(0, Math.min(100, boronFrac * 100))}%`, background: '#A855F7' }} />
                  </div>
                  <span className="burnup-kpi-sub"><span className="mono">{curState.B10_ppm.toFixed(1)}</span> ppm</span>
                </div>

                <div className="burnup-kpi-card">
                  <div className="burnup-kpi-top">
                    <span className="burnup-kpi-label">Ciclo <MathFormula latex="t/t^*" /></span>
                    <span className="burnup-kpi-val mono" style={{ color: '#F59E0B' }}>
                      {(burnProgress * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="burnup-kpi-bar">
                    <div className="burnup-kpi-fill" style={{ width: `${Math.max(0, Math.min(100, burnProgress * 100))}%`, background: '#F59E0B' }} />
                  </div>
                  <span className="burnup-kpi-sub">
                    <span className="mono">{sim.t_star_months.toFixed(2)}</span> mesi
                    {breeding ? <span className="mono" style={{ color: '#10B981' }}> (+{gainDays.toFixed(1)} gg)</span> : ' tot'}
                  </span>
                </div>
              </div>
            )}

            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <BurnupChart
                cycle={cycle}
                history={sim.history}
                currentDay={day}
                tStarDays={maxDay}
                compact
                modalControls={burnupModalControls}
                onScrubDay={(d) => {
                  setPlaying(false);
                  setDay(d);
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Approfondimento analitico compattato */}
      <details className="collapsible-box">
        <summary>
          <span>3.1–3.3 Equazioni di depletion esponenziale, compensazione con <Iso mass={10} el="B" /> e catena di breeding</span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className="theory-panel">
          <div className="theory-context">
            <p className="prose" style={{ fontSize: '0.88rem', margin: 0 }}>
              A potenza costante (<MathFormula latex={`P = ${NOMINAL_REF.P_th_MW.toFixed(0)}\\,\\text{MW}_{\\text{th}}`} />), il consumo di <MathFormula latex="N_1(t)" /> fa crescere il flusso <PhysicsTooltip termKey="phiBar" /> mentre il boro <Iso mass={10} el="B" /> viene diluito fino a esaurimento a <PhysicsTooltip termKey="tStar" />.
            </p>
          </div>

          <div className="theory-eq-grid">
            <div className="theory-eq-col">
              <MathFormula
                displayMode
                equationNumber="3.1"
                latex="\bar{\Phi}(t^m) = \frac{P}{V\,E_f\,\Sigma_f(t^m)}, \qquad N_1(t^{m+1}) = N_1(t^m)\,\exp\!\left(-\bar{\sigma}_{a,1}\,\bar{\Phi}(t^m)\,\Delta t\right)"
                legend={<span>Flusso a potenza costante e consumo del fissile primario.</span>}
              />
              <MathFormula
                displayMode
                equationNumber="3.2"
                latex="f(t, N_V) = \frac{\Sigma_{a,F}(t)}{\Sigma_{a,F}(t) + \Sigma_{a,M} + N_V(t)\,\bar{\sigma}_{a,V}} \implies k_{\mathrm{eff}}(N_1, N_V) = 1"
                legend={<span>Diluizione del boro solubile con <MathFormula latex="N_V(t^*) = 0" />.</span>}
              />
              <MathFormula
                displayMode
                equationNumber="3.3"
                latex="N_3(t^{m+1}) = N_3(t^m)\,e^{-\bar{\sigma}_{a,3}\bar{\Phi}\Delta t} + \frac{\bar{\sigma}_{c,2}\,N_2(t^m)}{\bar{\sigma}_{a,3} - \bar{\sigma}_{c,2}}\left(e^{-\bar{\sigma}_{c,2}\bar{\Phi}\Delta t} - e^{-\bar{\sigma}_{a,3}\bar{\Phi}\Delta t}\right)"
                legend={<span>Accumulo del fissile secondario nella variante con breeding.</span>}
              />
            </div>

            <div className="theory-params-card">
              <div className="theory-params-title">Punti Chiave del Modello</div>
              <ul className="theory-param-list">
                <li className="theory-param-row">
                  <span className="theory-param-sym"><MathFormula latex="\Delta t,\,E_f" /></span>
                  <span>Passo <span className="mono">1 gg</span> (convergenza <span className="mono">{NOMINAL_REF.verification.dtConvErrPct.toFixed(3)}%</span>) ed energia per fissione <span className="mono">{NOMINAL_REF.E_f_MeV.toFixed(0)} MeV</span>.</span>
                </li>
                <li className="theory-param-row">
                  <span className="theory-param-sym"><Iso mass={10} el="B" /></span>
                  <span>Diluizione uniforme di acido borico nel moderatore: mantiene <MathFormula latex="k_{\mathrm{eff}} = 1" /> senza distorcere il profilo spaziale <MathFormula latex="J_0\cdot\cos" />.</span>
                </li>
                <li className="theory-param-row">
                  <span className="theory-param-sym"><MathFormula latex="N_2 \to N_3" /></span>
                  <span>Conversione termica (<Iso mass={238} el="U" />→<Iso mass={239} el="Pu" /> o <Iso mass={232} el="Th" />→<Iso mass={233} el="U" />); omessi il ritardo di decadimento (<MathFormula latex="T_{1/2} = 27.0\,\text{d}" />) e le catture parassite sul <Iso mass={233} el="Pa" />.</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="theory-callout boron">
            <span className="theory-callout-label">In sintesi</span>
            Nel modello base <MathFormula latex="N_1(t)" /> cala linearmente e <MathFormula latex="\bar{\Phi}(t)" /> cresce in modo iperbolico; la diluizione continua di <Iso mass={10} el="B" /> azzera la reattività in eccesso esattamente a fine ciclo <MathFormula latex="t^*" />.
          </div>
        </div>
      </details>
      </div>
    </section>
  );
};
