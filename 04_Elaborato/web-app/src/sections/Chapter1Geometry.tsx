import React, { useDeferredValue, useMemo, useState } from 'react';
import { ChevronDown, Orbit, Search } from 'lucide-react';
import { ReactorCore3D } from '../components/ReactorCore3D';
import { GeometryOptChart } from '../components/Charts';
import { PowerDistributionChart } from '../components/PowerDistributionChart';
import { ControlSlider } from '../components/ControlSlider';
import { SegmentedControl } from '../components/SegmentedControl';
import { MathFormula } from '../components/MathFormula';
import { PhysicsTooltip } from '../components/PhysicsTooltip';
import { Iso, RichPhysicsText } from '../components/ChemFormula';
import {
  analyticalPoisonNV,
  buildCoreParameters,
  computeState,
  F_AXIAL_CYL,
  F_RADIAL_CYL,
  F_TOTAL_CYL,
  prepareCrossSections,
  solveThetaOperatingPoints,
  thermalAvgSigma,
  HD_OPT_B2,
  HD_OPT_SV,
  NUCLEAR_DATA,
} from '../physics/reactorEngine';
import {
  mapAbsoluteFluxToVisualIntensity,
  mapFissileDensityToVisualFraction,
} from '../physics/neutronics3DModel';
import { formatLatexSci, NOMINAL_REF } from '../physics/nominalReference';

interface Chapter1GeometryProps {
  reducedMotion: boolean;
  onOpenNuclearAtlas?: () => void;
  onJumpChapter?: (id: string) => void;
}

type NuclideCategory = 'tutti' | 'fissili' | 'fertili' | 'moderatore' | 'veleno';

interface TableRow {
  id: string;
  label: string;
  category: Exclude<NuclideCategory, 'tutti'>;
  A: number;
  sf0: number;
  sc0: number;
  ss: number;
  gA: number;
  nu: number;
  Iinf: number | null;
  saTherm: number;
  sfTherm: number;
}

export const Chapter1Geometry: React.FC<Chapter1GeometryProps> = ({ reducedMotion, onOpenNuclearAtlas, onJumpChapter }) => {
  const [hOverD, setHOverD] = useState<number>(Number(HD_OPT_B2.toFixed(3)));
  const [cap1ChartView, setCap1ChartView] = useState<'opt' | 'power'>('opt');
  const [geoZoomOpt, setGeoZoomOpt] = useState<boolean>(false);
  const [manualFullLock, setManualFullLock] = useState<boolean>(false);
  const [filterCat, setFilterCat] = useState<NuclideCategory>('tutti');
  const [searchText, setSearchText] = useState<string>('');

  const handleSliderHOverD = (val: number) => {
    setHOverD(val);
    if (val < 0.82 || val > 1.12) {
      // Fuori dalla zona dei minimi: torna automaticamente alla vista intera
      setGeoZoomOpt(false);
      setManualFullLock(false);
    } else if (val >= 0.87 && val <= 1.05 && !manualFullLock) {
      // Ingresso nella fascia ottima dei due minimi: attiva lo zoom automaticamente
      setGeoZoomOpt(true);
    }
  };

  const handleToggleGeoZoom = (next: boolean) => {
    setGeoZoomOpt(next);
    if (!next && hOverD >= 0.82 && hOverD <= 1.12) {
      setManualFullLock(true);
    } else if (next) {
      setManualFullLock(false);
    }
  };

  const core = useMemo(
    () =>
      buildCoreParameters({
        P_th_MW: 3000,
        D_cm: 360,
        customHOverD: Math.abs(hOverD - Number(HD_OPT_B2.toFixed(3))) < 1e-6 ? HD_OPT_B2 : hOverD,
      }),
    [hOverD],
  );
  const coreOptB2 = useMemo(() => buildCoreParameters({ P_th_MW: 3000, D_cm: 360, customHOverD: HD_OPT_B2 }), []);
  const coreOptSV = useMemo(() => buildCoreParameters({ P_th_MW: 3000, D_cm: 360, customHOverD: HD_OPT_SV }), []);
  const xs = useMemo(() => prepareCrossSections(coreOptB2), [coreOptB2]);

  const rows: TableRow[] = useMemo(() => {
    const n = NUCLEAR_DATA.nuclidi;
    return [
      { id: 'U235', label: '²³⁵U (Fissile ciclo U)', category: 'fissili', A: n.U235.A_g_mol, sf0: n.U235.sigma_f_0_b, sc0: n.U235.sigma_c_0_b, ss: n.U235.sigma_s_b, gA: n.U235.g_a_300C, nu: n.U235.nu, Iinf: n.U235.I_inf_c_b, saTherm: xs.U235.sa_b, sfTherm: xs.U235.sf_b },
      { id: 'U233', label: '²³³U (Fissile ciclo Th)', category: 'fissili', A: n.U233.A_g_mol, sf0: n.U233.sigma_f_0_b, sc0: n.U233.sigma_c_0_b, ss: n.U233.sigma_s_b, gA: n.U233.g_a_300C, nu: n.U233.nu, Iinf: n.U233.I_inf_c_b, saTherm: xs.U233.sa_b, sfTherm: xs.U233.sf_b },
      { id: 'Pu239', label: '²³⁹Pu (Generato da ²³⁸U)', category: 'fissili', A: n.Pu239.A_g_mol, sf0: n.Pu239.sigma_f_0_b, sc0: n.Pu239.sigma_c_0_b, ss: n.Pu239.sigma_s_b, gA: n.Pu239.g_a_300C, nu: n.Pu239.nu, Iinf: n.Pu239.I_inf_c_b, saTherm: xs.Pu239.sa_b, sfTherm: xs.Pu239.sf_b },
      { id: 'U238', label: '²³⁸U (Fertile ciclo U)', category: 'fertili', A: n.U238.A_g_mol, sf0: 0, sc0: n.U238.sigma_c_0_b, ss: n.U238.sigma_s_b, gA: n.U238.g_a_300C, nu: 0, Iinf: n.U238.I_inf_c_b, saTherm: xs.U238.sa_b, sfTherm: 0 },
      { id: 'Th232', label: '²³²Th (Fertile ciclo Th)', category: 'fertili', A: n.Th232.A_g_mol, sf0: 0, sc0: n.Th232.sigma_c_0_b, ss: n.Th232.sigma_s_b, gA: n.Th232.g_a_300C, nu: 0, Iinf: n.Th232.I_inf_c_b, saTherm: xs.Th232.sa_b, sfTherm: 0 },
      { id: 'H1', label: '¹H (Moderatore H₂O)', category: 'moderatore', A: n.H1.A_g_mol, sf0: 0, sc0: n.H1.sigma_c_0_b, ss: n.H1.sigma_s_b, gA: n.H1.g_a_300C, nu: 0, Iinf: null, saTherm: thermalAvgSigma(n.H1.sigma_c_0_b, n.H1.g_a_300C, coreOptB2.T0_K, coreOptB2.T_op_K), sfTherm: 0 },
      { id: 'O16', label: '¹⁶O (Moderatore H₂O)', category: 'moderatore', A: n.O16.A_g_mol, sf0: 0, sc0: n.O16.sigma_c_0_b, ss: n.O16.sigma_s_b, gA: n.O16.g_a_300C, nu: 0, Iinf: null, saTherm: thermalAvgSigma(n.O16.sigma_c_0_b, n.O16.g_a_300C, coreOptB2.T0_K, coreOptB2.T_op_K), sfTherm: 0 },
      { id: 'B10', label: '¹⁰B (Veleno di controllo)', category: 'veleno', A: n.B10.A_g_mol, sf0: 0, sc0: n.B10.sigma_c_0_b, ss: n.B10.sigma_s_b, gA: n.B10.g_a_300C, nu: 0, Iinf: null, saTherm: xs.B10.sa_b, sfTherm: 0 },
    ];
  }, [xs, coreOptB2]);

  const normalizeNuclideQuery = (s: string) =>
    s
      .toLowerCase()
      .replace(/⁰/g, '0')
      .replace(/¹/g, '1')
      .replace(/²/g, '2')
      .replace(/³/g, '3')
      .replace(/⁴/g, '4')
      .replace(/⁵/g, '5')
      .replace(/⁶/g, '6')
      .replace(/⁷/g, '7')
      .replace(/⁸/g, '8')
      .replace(/⁹/g, '9')
      .replace(/₀/g, '0')
      .replace(/₁/g, '1')
      .replace(/₂/g, '2')
      .replace(/[-_\s]/g, '');

  const filteredRows = rows.filter((r) => {
    const matchCat = filterCat === 'tutti' || r.category === filterCat;
    const q = normalizeNuclideQuery(searchText.trim());
    const matchTxt =
      q === '' ||
      normalizeNuclideQuery(r.label).includes(q) ||
      normalizeNuclideQuery(r.id).includes(q);
    return matchCat && matchTxt;
  });

  const deferredCore = useDeferredValue(core);
  const deltaB2Pct = ((core.B2_cm2 - coreOptB2.B2_cm2) / coreOptB2.B2_cm2) * 100;
  const deltaSVPct = ((core.S_over_V_cm1 - coreOptSV.S_over_V_cm1) / coreOptSV.S_over_V_cm1) * 100;
  const geoState = useMemo(() => {
    const KT = 1 / (1 - 5000 * 1e-5);
    const pts = solveThetaOperatingPoints(deferredCore, xs, 'U_Pu', 0.12, KT, 'janis_inf');
    if (!pts) return { realLeakage: 0.0005, phi0: NOMINAL_REF.U_base.phi_0, n1_0: 0.12 * NOMINAL_REF.U_base.N_F0_cm3 };
    const nf0 = deferredCore.N_M_cm3 / pts.theta_1;
    const n1_0 = 0.12 * nf0;
    const n2_0 = 0.88 * nf0;
    const nv0 = analyticalPoisonNV(deferredCore, xs, 'U_Pu', n1_0, n2_0, 0, 'janis_inf');
    const st = computeState(deferredCore, xs, 'U_Pu', n1_0, n2_0, 0, nv0, 'janis_inf');
    const phi0 = deferredCore.P_th_W / (deferredCore.V_cm3 * deferredCore.E_f_J * st.Sigma_f_cm1);
    return { realLeakage: 1 - st.P_NL, phi0, n1_0 };
  }, [deferredCore, xs]);

  const hdPresetKey =
    Math.abs(hOverD - Number(HD_OPT_B2.toFixed(3))) < 0.002
      ? 'opt_b2'
      : Math.abs(hOverD - 1.0) < 0.002
        ? 'opt_sv'
        : Math.abs(hOverD - 1.7) < 0.002
          ? 'slender'
          : 'custom';

  const geometryControls = (
    <>
      <ControlSlider
        label="Rapporto H / D (V = 33.85 m³)"
        ariaLabel="Rapporto geometrico H su D"
        value={hOverD}
        min={0.45}
        max={2.0}
        step={0.001}
        decimals={3}
        unit="adim."
        defaultValue={Number(HD_OPT_B2.toFixed(3))}
        slowZone={{ min: 0.82, max: 1.12, trackShare: 0.46, autoSpeedFactor: 0.22 }}
        reducedMotion={reducedMotion}
        onChange={handleSliderHOverD}
      />
      <SegmentedControl
        fill
        ariaLabel="Preset rapporto geometrico H su D"
        value={hdPresetKey}
        onChange={(v) => {
          if (v === 'opt_b2') {
            setHOverD(Number(HD_OPT_B2.toFixed(3)));
            setManualFullLock(false);
            setGeoZoomOpt(true);
          } else if (v === 'opt_sv') {
            setHOverD(1.0);
            setManualFullLock(false);
            setGeoZoomOpt(true);
          } else if (v === 'slender') {
            setHOverD(1.7);
            setManualFullLock(false);
            setGeoZoomOpt(false);
          }
        }}
        options={[
          { value: 'opt_b2', label: <span>Ottimo B<sup>2</sup> (0.924)</span> },
          { value: 'opt_sv', label: 'Ottimo S/V (1)' },
          { value: 'slender', label: 'Slanciato (1.70)' },
        ]}
      />
    </>
  );

  return (
    <section id="cap-1" className="chapter-section" aria-labelledby="cap-1-title">
      <div className="chapter-header">
        <h2 id="cap-1-title" className="chapter-title">
          1. Ottimizzazione del Nocciolo (H/D = 0.924) e Flusso 3D
        </h2>
        <p className="chapter-lead" style={{ marginBottom: 0 }}>
          Trascina <MathFormula latex="H/D" /> a volume costante (<MathFormula latex="33.85\,\text{m}^3" />) per osservare come il minimo di buckling <PhysicsTooltip termKey="B2" /> riduca le fughe neutroniche (<PhysicsTooltip termKey="PNL" /> max).
        </p>
      </div>

      <div className="chapter-main-stage">
        {/* Stage 3D + Grafico Ottimizzazione adattivi alla viewport (griglia 2×2 allineata) */}
        <div className="grid-asymmetric cap1-grid" style={{ flex: 1, minHeight: 0 }}>
          <figure className="figure-box figure-box-grow">
            <ReactorCore3D
              cycle="U_Pu"
              hOverD={hOverD}
              fluxIntensity={mapAbsoluteFluxToVisualIntensity(geoState.phi0)}
              fissileDensityFactor={mapFissileDensityToVisualFraction(geoState.n1_0)}
              leakageFraction={geoState.realLeakage}
              reducedMotion={reducedMotion}
              height="100%"
              label={
                <>
                  Cilindro <Iso mass={235} el="U" />
                </>
              }
              telemetry={{
                dimensions: `D = ${core.D_cm.toFixed(0)} cm × H = ${core.H_cm.toFixed(0)} cm`,
              }}
            />
            <figcaption className="figure-caption">
              <strong>Modello 3D:</strong> Flusso <span className="mono">J<sub>0</sub>(ν<sub>0</sub>r/R)·cos(πz/H)</span> e fughe al bordo al variare di <MathFormula latex="H/D" />.
            </figcaption>
          </figure>

          <div className="cap1-chart-col">
            {(() => {
              const cap1ChartSwitch = (
                <SegmentedControl<'opt' | 'power'>
                  ariaLabel="Vista grafica geometria e densità di potenza"
                  value={cap1ChartView}
                  onChange={setCap1ChartView}
                  options={[
                    { value: 'opt', label: 'Ottimizzazione H/D' },
                    { value: 'power', label: <span>Potenza q&apos;&apos;&apos;(r,z)</span> },
                  ]}
                />
              );
              return cap1ChartView === 'power' ? (
                <PowerDistributionChart
                  core={core}
                  phiBar={geoState.phi0}
                  compact
                  headerControls={cap1ChartSwitch}
                  modalControls={geometryControls}
                />
              ) : (
                <GeometryOptChart
                  currentHOverD={hOverD}
                  volumeCm3={core.V_cm3}
                  compact
                  headerControls={cap1ChartSwitch}
                  modalControls={geometryControls}
                  zoomOpt={geoZoomOpt}
                  onZoomOptChange={handleToggleGeoZoom}
                />
              );
            })()}
          </div>

          <div className="card no-print cap1-controls-card">
            {geometryControls}
          </div>

          <div className="grid-3 cap1-kpi-row">
            <div className="kpi-card" data-geom-kpi="dims">
              <span className="kpi-label">Dimensioni D × H</span>
              <span className="kpi-value cap1-kpi-val">{core.D_cm.toFixed(0)} × {core.H_cm.toFixed(0)} cm</span>
              <span className="kpi-sub">Volume fisso 33.85 m³</span>
            </div>
            <div className="kpi-card" data-geom-kpi="buckling">
              <span className="kpi-label">Buckling <span className="chem-sup">B<sup>2</sup></span></span>
              <span className="kpi-value cap1-kpi-val">
                {core.B2_cm2.toExponential(2)} cm⁻²
              </span>
              <span className="kpi-sub">
                {deltaB2Pct < 0.02 ? 'Minimo fughe' : `+${deltaB2Pct.toFixed(2)}% dal minimo`}
              </span>
            </div>
            <div className="kpi-card" data-geom-kpi="sv">
              <span className="kpi-label">Rapporto S / V</span>
              <span className="kpi-value cap1-kpi-val">
                {(core.S_over_V_cm1 * 100).toFixed(2)} m⁻¹
              </span>
              <span className="kpi-sub">
                {deltaSVPct < 0.02 ? 'Minimo geometrico' : `+${deltaSVPct.toFixed(2)}% dal minimo`}
              </span>
            </div>
          </div>
        </div>

        {/* Approfondimenti e Tabella JANIS compattati affiancati (si espandono a tutta larghezza quando aperti) */}
        <div className="details-pair">
        <details className="collapsible-box">
          <summary>
            <span>1.1–1.2 Ipotesi di mezzo omogeneo, equazione di Helmholtz e correzione di Westcott</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div className="theory-panel">
            <div className="theory-context">
              <p className="prose" style={{ fontSize: '0.88rem', margin: 0 }}>
                Cilindro nudo omogeneo ad acqua leggera (condizioni PWR) a <MathFormula latex={`P = ${NOMINAL_REF.P_th_MW.toFixed(0)}\\,\\text{MW}_{\\text{th}}`} />,{' '}
                300 °C · 155 bar (<MathFormula latex={`\\rho_{\\text{H}_2\\text{O}} = ${NOMINAL_REF.rho_H2O_g_cm3.toFixed(3)}\\,\\text{g/cm}^3`} />,{' '}
                <MathFormula latex={`L_M^2 = ${NOMINAL_REF.L_M2_cm2.toFixed(2)}\\,\\text{cm}^2`} />), studiato in diffusione a un gruppo.
              </p>
            </div>

            <div className="theory-eq-grid">
              <div className="theory-eq-col">
                <MathFormula
                  displayMode
                  equationNumber="1.1"
                  latex="\Phi(r, z) = A \, J_0\!\left(\frac{\nu_0\,r}{R}\right)\cos\!\left(\frac{\pi\,z}{H}\right), \qquad B^2 = \left(\frac{\nu_0}{R}\right)^2 + \left(\frac{\pi}{H}\right)^2"
                  legend={<span>Profilo modale di Helmholtz (flusso nullo al bordo).</span>}
                />
                <MathFormula
                  displayMode
                  equationNumber="1.2"
                  latex="\bar{\sigma}_x(T) = g_x(T)\,\frac{\sqrt{\pi}}{2}\sqrt{\frac{T_0}{T}}\,\sigma_x(E_0)"
                  legend={<span>Media termica maxwelliana a <span className="mono">573.15 K</span> con fattori di Westcott <MathFormula latex="g_x(T)" />.</span>}
                />
              </div>

              <div className="theory-params-card">
                <div className="theory-params-title">Valori Chiave</div>
                <ul className="theory-param-list">
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><MathFormula latex="\nu_0,\,H/D" /></span>
                    <span><span className="mono">{NOMINAL_REF.nu0.toFixed(4)}</span> · ottimo buckling <span className="mono">H/D = {NOMINAL_REF.H_over_D_opt.toFixed(4)}</span> (<span className="mono">{NOMINAL_REF.D_cm.toFixed(0)} × {NOMINAL_REF.H_cm.toFixed(2)} cm</span>).</span>
                  </li>
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><MathFormula latex="F_q,\,\bar{q}'''" /></span>
                    <span>Media <span className="mono">{NOMINAL_REF.q_avg.toFixed(2)} MW/m³</span>, picco centrale <span className="mono">{NOMINAL_REF.q_peak.toFixed(2)} MW/m³</span> (<MathFormula latex={`F_q = F_r F_z = ${NOMINAL_REF.F_q.toFixed(2)}`} />).</span>
                  </li>
                  <li className="theory-param-row">
                    <span className="theory-param-sym"><PhysicsTooltip termKey="gT" /></span>
                    <span>Fattori di Westcott a <span className="mono">300 °C</span>{' '}
                      <a
                        href="#ref-1"
                        className="cite-ref"
                        onClick={(e) => {
                          if (onJumpChapter) {
                            e.preventDefault();
                            onJumpChapter('cap-6');
                          }
                        }}
                      >
                        [1]
                      </a>: <Iso mass={233} el="U" /> quasi ideale (<span className="mono">0.999</span>), picco risonante sul <Iso mass={239} el="Pu" /> (<span className="mono">1.615</span>).</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="theory-callout">
              <span className="theory-callout-label">In sintesi</span>
              A volume fissato (<MathFormula latex={`V = ${NOMINAL_REF.V_m3.toFixed(2)}\\,\\text{m}^3`} />), il minimo di buckling cade a{' '}
              <MathFormula latex={`H/D = \\pi/(\\sqrt{2}\\,\\nu_0) \\approx ${NOMINAL_REF.H_over_D_opt.toFixed(4)}`} /> (2/3 fughe radiali, 1/3 assiali), leggermente più compatto del minimo geometrico <MathFormula latex="S/V" /> (<MathFormula latex="H/D = 1" />).
            </div>
          </div>
        </details>

        <details className="collapsible-box">
          <summary>
            <span>1.3 Tabella 1.2 — Database nucleare JANIS (E₀ = 0.0253 eV e medie termiche a 300 °C)</span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 10 }} className="no-print">
            <SegmentedControl<NuclideCategory>
              ariaLabel="Filtra nuclidi per categoria"
              value={filterCat}
              onChange={setFilterCat}
              options={(['tutti', 'fissili', 'fertili', 'moderatore', 'veleno'] as NuclideCategory[]).map((cat) => ({
                value: cat,
                label: cat.charAt(0).toUpperCase() + cat.slice(1),
              }))}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {onOpenNuclearAtlas && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onOpenNuclearAtlas}
                  title="Apri la vista 3D dedicata alle dimensioni fisiche reali dei nuclei e alle sezioni d'urto JANIS"
                >
                  <Orbit size={14} aria-hidden="true" />
                  <span>Atlante 3D: Nuclei vs σ</span>
                </button>
              )}
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: '#0F172A', border: '1px solid #334155', borderRadius: 8, padding: '5px 10px' }}>
                <Search size={14} color="#94A3B8" aria-hidden="true" />
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Filtra nuclide..."
                  aria-label="Cerca nuclide nella tabella JANIS"
                  style={{ background: 'transparent', border: 'none', color: '#F1F5F9', fontSize: '0.84rem', outline: 'none', width: 160 }}
                />
              </label>
            </div>
          </div>
          <div className="table-wrapper" style={{ margin: 0 }}>
            <div className="table-caption">Tabella 1.2: Dati nucleari JANIS (ENDF/B-VIII.0) e sezioni d’urto medie termiche a T = 300 °C.</div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nuclide</th>
                  <th className="num">A</th>
                  <th className="num"><MathFormula latex="\sigma_f(E_0)" /></th>
                  <th className="num"><MathFormula latex="\sigma_c(E_0)" /></th>
                  <th className="num"><MathFormula latex="g_a(300^\circ\text{C})" /></th>
                  <th className="num"><MathFormula latex="\nu" /></th>
                  <th className="num"><MathFormula latex="I_{\infty,c}" /> [b]</th>
                  <th className="num"><MathFormula latex="\bar{\sigma}_a(300^\circ\text{C})" /></th>
                  <th className="num"><MathFormula latex="\bar{\sigma}_f(300^\circ\text{C})" /></th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '14px 8px' }}>
                      Nessun nuclide corrisponde al filtro selezionato.
                    </td>
                  </tr>
                ) : filteredRows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}><RichPhysicsText text={r.label} /></td>
                    <td className="num">{r.A.toFixed(2)}</td>
                    <td className="num">{r.sf0 > 0 ? r.sf0.toFixed(1) : '—'}</td>
                    <td className="num">
                      {r.id === 'B10'
                        ? `${r.sc0.toFixed(1)}*`
                        : r.sc0 >= 10
                          ? r.sc0.toFixed(2)
                          : r.sc0 >= 1
                            ? r.sc0.toFixed(3)
                            : r.sc0 >= 0.01
                              ? r.sc0.toFixed(4)
                              : r.sc0.toFixed(5)}
                    </td>
                    <td className="num">{(Math.round((r.gA + 1e-12) * 1e4) / 1e4).toFixed(4)}</td>
                    <td className="num">{r.nu > 0 ? r.nu.toFixed(3) : '—'}</td>
                    <td className="num">{r.Iinf !== null ? r.Iinf.toFixed(1) : '—'}</td>
                    <td className="num" style={{ color: '#22D3EE', fontWeight: 600 }}>
                      {r.saTherm >= 1
                        ? r.saTherm.toFixed(2)
                        : r.saTherm >= 0.01
                          ? r.saTherm.toFixed(4)
                          : r.saTherm.toFixed(5)}
                    </td>
                    <td className="num" style={{ color: '#F59E0B', fontWeight: 600 }}>{r.sfTherm > 0 ? r.sfTherm.toFixed(2) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={{ margin: '8px 2px 0', fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
            *Per il <Iso mass={10} el="B" /> il valore {NOMINAL_REF.sigma_c0_B10_b.toFixed(1)} b in colonna <MathFormula latex="\sigma_c(E_0)" /> indica l’assorbimento totale senza fissione in ENDF/B-VIII.0, dominato dal canale <MathFormula latex="^{10}\mathrm{B}(n,\alpha)^{7}\mathrm{Li}" /> (MT = 107 in JANIS) e non dalla cattura radiativa <MathFormula latex="(n,\gamma)" />.
          </p>
        </details>
      </div>
      </div>
    </section>
  );
};
