import React from 'react';
import { BookOpen, ChevronDown, Cpu, Database, ShieldCheck } from 'lucide-react';
import { GLOSSARY, DECISION_LOG } from '../data/glossary';
import { MathFormula } from '../components/MathFormula';
import { Iso, RichPhysicsText } from '../components/ChemFormula';
import { NOMINAL_REF } from '../physics/nominalReference';

interface Chapter5TransparencyProps {
  activeSection?: 'cap-5' | 'cap-6' | 'all';
}

export const Chapter5Transparency: React.FC<Chapter5TransparencyProps> = ({ activeSection = 'all' }) => {
  const showCap5 = activeSection === 'all' || activeSection === 'cap-5';
  const showCap6 = activeSection === 'all' || activeSection === 'cap-6';

  return (
    <>
      {showCap5 && (
      <section id="cap-5" className="chapter-section" aria-labelledby="cap-5-title">
        <div className="chapter-header">
          <h2 id="cap-5-title" className="chapter-title">
            5. Metodologia Numerica, Accuratezza 3D e Limiti del Modello
          </h2>
          <p className="chapter-lead" style={{ marginBottom: 0 }}>
            Inquadramento metodologico dello studio: integrazione temporale a potenza costante, coerenza geometrica della rappresentazione 3D e ipotesi semplificative del modello omogeneo.
          </p>
        </div>

        <div className="chapter-main-stage chapter5-stage">
          {/* 3 Card Metodologiche Sintetiche */}
          <div className="grid-3">
            <div className="kpi-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="kpi-label"><ShieldCheck size={14} color="#10B981" aria-hidden="true" /> Coerenza Numerica</span>
              </div>
              <div className="kpi-value kpi-value-text" style={{ fontSize: '1.12rem', color: '#34D399' }}>scarto Δt = <span className="mono">{NOMINAL_REF.verification.dtConvErrPct.toFixed(3)}%</span></div>
              <div className="kpi-sub">Integrazione di burnup (<MathFormula latex="\Delta t = 1\,\text{d}" />) convergente rispetto a <MathFormula latex="\Delta t = 0.25\,\text{d}" /> e formula chiusa coerente con la bisezione.</div>
            </div>

            <div className="kpi-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="kpi-label"><Cpu size={14} color="#22D3EE" aria-hidden="true" /> Fedeltà del Modello 3D</span>
              </div>
              <div className="kpi-value kpi-value-text" style={{ fontSize: '1.12rem', color: '#22D3EE' }}>Helmholtz <MathFormula latex="J_0 \cdot \cos" /></div>
              <div className="kpi-sub">Campionamento spaziale da <MathFormula latex="r \cdot J_0(\nu_0 r/R) \cdot \cos(\pi z/H)" /> a volume costante <MathFormula latex={`V = ${NOMINAL_REF.V_m3.toFixed(2)}\\,\\text{m}^3`} />.</div>
            </div>

            <div className="kpi-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="kpi-label"><Database size={14} color="#A855F7" aria-hidden="true" /> Librerie Nucleari</span>
              </div>
              <div className="kpi-value kpi-value-text" style={{ fontSize: '1.12rem', color: '#C084FC' }}>JANIS · ENDF/B-VIII.0</div>
              <div className="kpi-sub">Medie maxwelliane a <span className="mono">{NOMINAL_REF.T_op_C} °C</span> con fattori di Westcott <MathFormula latex="g(T)" /> e integrali di risonanza <MathFormula latex="I_{\infty,c}" />.</div>
            </div>
          </div>

          {/* Tabella 5.1 accademica a tutta larghezza senza badge/stati interni */}
          <div className="table-wrapper">
            <div className="table-caption">
              Tabella 5.1: Invarianti fisici e riscontro quantitativo del modello stazionario, temporale e tridimensionale.
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invariante Fisico</th>
                  <th>Formulazione / Principio Applicato</th>
                  <th>Riscontro Quantitativo nel Modello</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ fontWeight: 600, color: '#22D3EE' }}>Conservazione del Volume</td>
                  <td>Vincolo geometrico <MathFormula latex={`V = \\pi R^2 H = ${NOMINAL_REF.V_m3.toFixed(2)}\\,\\text{m}^3`} /> al variare di <MathFormula latex="H/D \in [0.45,\,2.0]" />.</td>
                  <td className="mono" style={{ fontSize: '0.8rem' }}>Scarto relativo &lt; 10⁻¹⁵ su tutto l’intervallo</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600, color: '#22D3EE' }}>Distribuzione di Flusso</td>
                  <td>Campionamento Monte Carlo secondo la forma modale <MathFormula latex="r \cdot J_0(\nu_0 r/R) \cdot \cos(\pi z/H)" />.</td>
                  <td className="mono" style={{ fontSize: '0.8rem' }}>⟨r⟩ = {NOMINAL_REF.verification.mcRMean.toFixed(3)} (rif. {NOMINAL_REF.verification.mcRRef.toFixed(3)}), ⟨|z|⟩ = {NOMINAL_REF.verification.mcZMean.toFixed(3)} (rif. {NOMINAL_REF.verification.mcZRef.toFixed(3)})</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600, color: '#22D3EE' }}>Regime a Potenza Costante</td>
                  <td>Invarianza del rateo di fissione <MathFormula latex="\Sigma_f \bar{\Phi} = P / (V E_f)" /> con diluizione del boro fino a <MathFormula latex="t^*" />.</td>
                  <td className="mono" style={{ fontSize: '0.8rem' }}><span className="sym-bar">Φ</span>(t)↑ da 1.00× a {NOMINAL_REF.U_base.phi_ratio.toFixed(2)}× mentre <Iso mass={10} el="B" /> → 0 ppm</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600, color: '#22D3EE' }}>Minimo delle Fughe al Bordo</td>
                  <td>Probabilità di fuga <MathFormula latex="1 - P_{\mathrm{NL}} = L^2 B^2 / (1 + L^2 B^2)" /> minimizzata a <MathFormula latex={`H/D \\approx ${NOMINAL_REF.H_over_D_opt.toFixed(3)}`} />.</td>
                  <td className="mono" style={{ fontSize: '0.8rem' }}>{NOMINAL_REF.leakage_opt_pct.toFixed(3)}% a {NOMINAL_REF.H_over_D_opt.toFixed(3)} vs {NOMINAL_REF.leakage_hd180_pct.toFixed(3)}% a H/D = 1.80 (BOL critico con <Iso mass={10} el="B" />)</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600, color: '#22D3EE' }}>Stabilità Termica di Moderazione</td>
                  <td>Perturbazione <MathFormula latex="\Delta T = +20\,^\circ\text{C}" />: feedback negativo in <MathFormula latex="\theta_1" /> vs positivo in <MathFormula latex="\theta_2" />.</td>
                  <td className="mono" style={{ fontSize: '0.8rem' }}>Δρ(θ₁) &lt; 0 (auto-spegnimento) vs Δρ(θ₂) &gt; 0</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Callout Fisica 3D & Limiti */}
          <div className="grid-2">
            <div className="thesis-callout" style={{ margin: 0 }}>
              <div className="thesis-callout-title">Rappresentazione 3D vs Compressioni di Scala</div>
              <ul className="theory-bullet-list">
                <li><strong>Popolazione campionata:</strong> centinaia di traccianti stocastici (fino a ~560) rappresentano <MathFormula latex="\sim 3\times 10^{15}" /> neutroni simultanei (a fronte di <MathFormula latex="\sim 10^{20}\,\text{fissioni/s}" /> a <MathFormula latex={`${NOMINAL_REF.P_th_MW}\\,\\text{MW}_{\\text{th}}`} />, con <MathFormula latex="n = \bar{\Phi}/\bar{v} \approx 8.4\times 10^7\,\text{cm}^{-3}" />).</li>
                <li><strong>Scala temporale rallentata:</strong> il tempo di vita medio pronto (<MathFormula latex="\sim 10^{-5}\,\text{s}" />) è rallentato per rendere leggibili urti e fissioni.</li>
                <li><strong>Trasporto Monte Carlo 3D:</strong> volo libero esponenziale in scala compressa, scattering elastico in avanti su <Iso mass={1} el="H" /> (<MathFormula latex="\bar{\mu}_0 = 2/3" />) e condizione al contorno di vuoto <MathFormula latex="J_- = 0" /> al bordo nudo.</li>
              </ul>
            </div>

            <div className="thesis-callout thorium" style={{ margin: 0 }}>
              <div className="thesis-callout-title">Limiti Espliciti del Modello Analitico Omogeneo</div>
              <ul className="theory-bullet-list">
                <li><strong>Mezzo omogeneo e risonanze:</strong> assenza di auto-schermaggio spaziale delle pastiglie ceramiche (<MathFormula latex="\text{UO}_2" /> nei PWR commerciali, <MathFormula latex="\text{ThO}_2" /> nel ciclo al torio) e dell’effetto Doppler termico sulle risonanze.</li>
                <li><strong>Un gruppo termico e breeding:</strong> spettro maxwelliano con Westcott <MathFormula latex={`g(${NOMINAL_REF.T_op_C}\\,^\\circ\\text{C})`} />, senza età di Fermi <MathFormula latex="\tau" />; breeding modellato sulla sola cattura termica del fertile (senza catture risonanti epitermiche).</li>
                <li><strong>Veleni e catena <MathFormula latex="^{233}\text{Pa}" />:</strong> omessi dal bilancio di reattività del modello analitico omogeneo <Iso mass={135} el="Xe" /> (mostrato nella vista 3D esclusivamente come tracciante visivo dei prodotti di fissione), <Iso mass={149} el="Sm" /> e catture parassite intermedie su <Iso mass={233} el="Pa" />; geometria nuda senza riflettore.</li>
              </ul>
            </div>
          </div>

          <details className="collapsible-box">
            <summary>
              <span>Tabella 5.2 — Registro delle Scelte Modellistiche e Progettuali</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="table-wrapper" style={{ margin: 0 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Rif.</th>
                    <th>Scelta Adottata</th>
                    <th>Alternativa Valutata</th>
                    <th>Motivazione Fisica</th>
                  </tr>
                </thead>
                <tbody>
                  {DECISION_LOG.map((d) => (
                    <tr key={d.id}>
                      <td className="mono" style={{ fontWeight: 700, color: '#22D3EE' }}>{d.id}</td>
                      <td style={{ fontWeight: 600 }}><RichPhysicsText text={d.choice} /></td>
                      <td style={{ color: '#94A3B8' }}><RichPhysicsText text={d.alternative} /></td>
                      <td style={{ color: '#CBD5E1' }}><RichPhysicsText text={d.motivation} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      </section>
      )}

      {showCap6 && (
      <section id="cap-6" className="chapter-section" aria-labelledby="cap-6-title">
        <div className="chapter-header">
          <h2 id="cap-6-title" className="chapter-title">
            6. Nomenclatura Completa e Fonti Bibliografiche
          </h2>
          <p className="chapter-lead" style={{ marginBottom: 0 }}>
            Simbologia unificata adottata nella trattazione analitica, unità di misura SI/nucleari e riferimenti bibliografici ufficiali.
          </p>
        </div>

        <div className="chapter-main-stage">
          <div className="table-wrapper">
            <div className="table-caption">
              Tabella 6.1: Nomenclatura completa — grandezze, simboli, unità di misura e formule effettive.
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Grandezza</th>
                  <th>Simbolo</th>
                  <th>Unità</th>
                  <th>Formula Effettiva</th>
                </tr>
              </thead>
              <tbody>
                {Object.values(GLOSSARY).map((g) => (
                  <tr key={g.key}>
                    <td style={{ fontWeight: 600 }}>{g.name}</td>
                    <td style={{ fontWeight: 700, color: '#22D3EE' }}><MathFormula latex={g.symbolLatex} /></td>
                    <td className="mono" style={{ fontSize: '0.78rem', color: '#94A3B8' }}>{g.unit}</td>
                    <td><MathFormula latex={g.formulaLatex} katexDisplay /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card" style={{ padding: 18 }}>
            <h3 style={{ fontSize: '0.98rem', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
              <BookOpen size={16} color="#22D3EE" aria-hidden="true" />
              <span>Fonti Bibliografiche e Banche Dati Nucleari ([1]–[8], allineate alla Tesi PDF)</span>
            </h3>
            <ol className="list-none" style={{ listStyle: 'none', margin: 0, paddingLeft: 0, display: 'grid', gap: 8, color: '#CBD5E1', fontSize: '0.84rem', lineHeight: 1.48 }}>
              <li id="ref-1"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[1]</strong> N. Abrate, S. Dulla, R. Bonifetto, <em>«Dispense del corso di Elementi di Ingegneria Nucleare»</em>, Politecnico di Torino, A.A. 2025/2026.</li>
              <li id="ref-2"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[2]</strong> N. Soppera, M. Bossant, E. Dupont, <em>«JANIS 4: An Improved Version of the NEA Java-based Nuclear Data Information System»</em>, Nuclear Data Sheets, vol. 120, pp. 294–296, 2014.</li>
              <li id="ref-3"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[3]</strong> D. A. Brown <em>et al.</em>, <em>«ENDF/B-VIII.0: The 8th Major Release of the Nuclear Reaction Data Library with CIELO-project Cross Sections, New Standards and Thermal Scattering Data»</em>, Nuclear Data Sheets, vol. 148, pp. 1–142, 2018.</li>
              <li id="ref-4"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[4]</strong> R. L. Murray, K. E. Holbert, <em>«Nuclear Energy: An Introduction to the Concepts, Systems, and Applications of Nuclear Processes»</em>, 7ª ed., Butterworth-Heinemann (Elsevier), 2015.</li>
              <li id="ref-5"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[5]</strong> U.S. Department of Energy, <em>«DOE Fundamentals Handbook: Nuclear Physics and Reactor Theory»</em>, voll. 1–2, DOE-HDBK-1019/1-93 e 2-93, Washington (D.C.), 1993.</li>
              <li id="ref-6"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[6]</strong> IAEA, <em>«IAEA Safeguards Glossary, 2022 Edition»</em>, International Nuclear Verification Series No. 3 (Rev. 1), Vienna, 2022 (voce 4.11 «Low Enriched Uranium»).</li>
              <li id="ref-7"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[7]</strong> E. W. Lemmon <em>et al.</em>, <em>«Thermophysical Properties of Fluid Systems»</em>, NIST Chemistry WebBook, NIST Standard Reference Database No. 69 (formulazione IAPWS-95).</li>
              <li id="ref-8"><strong className="mono" style={{ color: '#38BDF8', marginRight: 6 }}>[8]</strong> IAEA, <em>«Thorium Fuel Cycle — Potential Benefits and Challenges»</em>, IAEA-TECDOC-1450, Vienna, 2005.</li>
            </ol>
          </div>
        </div>
      </section>
      )}
    </>
  );
};
