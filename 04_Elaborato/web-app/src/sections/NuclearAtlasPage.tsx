import React, { useMemo, useState } from 'react';
import { Atom, Layers, Maximize, Ruler, Sparkles } from 'lucide-react';
import {
  ATLAS_NUCLIDE_MAP,
  ATLAS_PRESETS,
  type AtlasChannel,
  type AtlasNuclideId,
  type AtlasPresetId,
  type AtlasSpectrum,
  crossSectionRadiusFm,
  getChannelCrossSectionBarn,
  isChannelTabulated,
  quantumEnhancementRatio,
} from '../physics/nuclearAtlasModel';
import {
  type AtlasSigmaScale,
  type AtlasViewMode,
  NuclearScaleLab3D,
} from '../components/NuclearScaleLab3D';
import { Iso, RichPhysicsText } from '../components/ChemFormula';
import { MathFormula } from '../components/MathFormula';
import { PARTICLE_PALETTE } from '../design/particlePalette';

interface NuclearAtlasPageProps {
  reducedMotion: boolean;
}

const CHANNEL_OPTIONS: Array<{ id: AtlasChannel; label: React.ReactNode; title: string }> = [
  {
    id: 'absorption',
    label: (
      <span>
        σ<sub>a</sub> (Assorb.)
      </span>
    ),
    title: 'Assorbimento totale σa = σf + σc',
  },
  {
    id: 'fission',
    label: (
      <span>
        σ<sub>f</sub> (Fiss.)
      </span>
    ),
    title: 'Sezione d’urto microscopica di fissione',
  },
  {
    id: 'capture',
    label: (
      <span>
        σ<sub>c</sub> (Catt.)
      </span>
    ),
    title: 'Sezione d’urto microscopica di cattura (reazione (n,α) per ¹⁰B)',
  },
  {
    id: 'scattering',
    label: (
      <span>
        σ<sub>s</sub> (Scatt.)
      </span>
    ),
    title: 'Sezione d’urto microscopica di scattering elastico',
  },
  {
    id: 'resonance',
    label: <MathFormula latex="I_\infty" />,
    title: 'Integrale di risonanza a diluizione infinita (cattura + fissione)',
  },
  {
    id: 'total',
    label: (
      <span>
        σ<sub>tot</sub>
      </span>
    ),
    title: 'Sezione d’urto totale σa + σs',
  },
];

function formatBarnReadable(v: number): string {
  if (v <= 0) return '0.00 b';
  if (v >= 100) return `${v.toFixed(1)} b`;
  if (v >= 1) return `${v.toFixed(2)} b`;
  if (v >= 0.01) return `${v.toFixed(4)} b`;
  return `${v.toExponential(2)} b`;
}

export const NuclearAtlasPage: React.FC<NuclearAtlasPageProps> = ({ reducedMotion }) => {
  const [presetId, setPresetId] = useState<AtlasPresetId>('b10_u235_o16');
  const [viewMode, setViewMode] = useState<AtlasViewMode>('physical');
  const [channel, setChannel] = useState<AtlasChannel>('absorption');
  const [spectrum, setSpectrum] = useState<AtlasSpectrum>('E0_00253');
  const [sigmaScale, setSigmaScale] = useState<AtlasSigmaScale>('linear');
  const [selectedId, setSelectedId] = useState<AtlasNuclideId>('U235');

  const activePreset = useMemo(
    () => ATLAS_PRESETS.find((p) => p.id === presetId) ?? ATLAS_PRESETS[0],
    [presetId],
  );
  const guidedPresets = useMemo(() => ATLAS_PRESETS.filter((p) => p.id !== 'all'), []);
  const allPreset = useMemo(() => ATLAS_PRESETS.find((p) => p.id === 'all'), []);

  const handleSelectPreset = (nextId: AtlasPresetId) => {
    setPresetId(nextId);
    const nextPreset = ATLAS_PRESETS.find((p) => p.id === nextId);
    if (nextPreset) {
      if (!nextPreset.nuclides.includes(selectedId)) {
        const firstTarget = nextPreset.nuclides.find((id) => id !== 'n') ?? nextPreset.nuclides[0];
        setSelectedId(firstTarget);
      }
      if (nextId === 'h1_vs_o16') {
        setChannel('scattering');
      } else if (nextId === 'b10_u235_o16' && (channel === 'fission' || channel === 'resonance')) {
        setChannel('absorption');
      } else if ((nextId === 'u235_vs_u238' || nextId === 'u233_vs_th232') && channel === 'scattering') {
        setChannel('absorption');
      } else {
        const hasNonZero = nextPreset.nuclides.some(
          (id) => id !== 'n' && getChannelCrossSectionBarn(ATLAS_NUCLIDE_MAP[id], channel, spectrum) > 0,
        );
        if (!hasNonZero) {
          setChannel('absorption');
        }
      }
    }
  };

  const spec = ATLAS_NUCLIDE_MAP[selectedId];
  const isTabulated = isChannelTabulated(spec, channel);
  const sigmaVal = getChannelCrossSectionBarn(spec, channel, spectrum);
  const rSigmaFm = crossSectionRadiusFm(sigmaVal);
  const enhancement = isTabulated ? quantumEnhancementRatio(sigmaVal, spec.sigma_geom_b) : 0;
  const spectrumDisabled = channel === 'scattering' || channel === 'resonance';
  const sigmaScaleDisabled = viewMode === 'physical';

  const channelShortLabel: React.ReactNode =
    channel === 'absorption' ? (
      <>σ<sub>a</sub></>
    ) : channel === 'fission' ? (
      <>σ<sub>f</sub></>
    ) : channel === 'capture' ? (
      <>σ<sub>c</sub></>
    ) : channel === 'scattering' ? (
      <>σ<sub>s</sub></>
    ) : channel === 'resonance' ? (
      <>I<sub>∞</sub></>
    ) : (
      <>σ<sub>tot</sub></>
    );
  const kpiSpectrumTag = spectrumDisabled
    ? 'JANIS'
    : spectrum === 'T_300C'
      ? '300 °C'
      : '0.0253 eV';
  // Barra logaritmica compatta per il rapporto quantistico σ / πR² (range 10^-4 .. 10^4, tacca centrale a 1x)
  const logRatioPosPct =
    isTabulated && enhancement > 0
      ? Math.max(2, Math.min(98, ((Math.log10(enhancement) + 4) / 8) * 100))
      : null;

  const badgeClass =
    spec.cycleTag === 'U_Pu'
      ? 'badge-uranium'
      : spec.cycleTag === 'Th_U'
        ? 'badge-thorium'
        : spec.role === 'veleno'
          ? 'badge-boron'
          : 'badge-safe';

  return (
    <section
      className="nuclear-atlas-page"
      role="region"
      aria-label="Atlante 3D delle dimensioni nucleari reali e sezioni d'urto JANIS"
    >
      <div className="nuclear-atlas-body">
        {/* Colonna 1: Switch Grandezza Reale vs Sezione d'Urto, Preset e Ispettore JANIS */}
        <aside className="nuclear-atlas-sidebar">
          <div className="card atlas-panel-card">
            <div className="atlas-section-label">Modalità di Scala 3D</div>
            <div className="segmented segmented-fill" role="group" aria-label="Switch tra grandezza reale dei nuclei e sezione d'urto JANIS">
              <button
                type="button"
                className={viewMode === 'physical' ? 'active-neutral' : ''}
                aria-pressed={viewMode === 'physical'}
                onClick={() => setViewMode('physical')}
              >
                <Ruler size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} aria-hidden="true" />
                <span>Grandezza Reale (fm)</span>
              </button>
              <button
                type="button"
                className={viewMode === 'cross_section' ? 'active-neutral' : ''}
                aria-pressed={viewMode === 'cross_section'}
                onClick={() => setViewMode('cross_section')}
              >
                <Maximize size={13} style={{ marginRight: 5, verticalAlign: '-2px' }} aria-hidden="true" />
                <span>Sezione d&apos;Urto (b)</span>
              </button>
            </div>

            <div className="atlas-section-head" style={{ marginTop: 4 }}>
              <div className="atlas-section-label">Confronto Guidato</div>
              {allPreset && (
                <button
                  type="button"
                  className={`btn btn-sm atlas-all-pill ${presetId === allPreset.id ? 'btn-active-neutral' : ''}`}
                  aria-pressed={presetId === allPreset.id}
                  onClick={() => handleSelectPreset(allPreset.id)}
                  title={allPreset.subtitle}
                >
                  <RichPhysicsText text={allPreset.label} />
                </button>
              )}
            </div>
            <div className="atlas-preset-grid" role="group" aria-label="Preset di confronto nucleare">
              {guidedPresets.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  className={`btn btn-sm ${presetId === pr.id ? 'btn-active-neutral' : ''}`}
                  aria-pressed={presetId === pr.id}
                  onClick={() => handleSelectPreset(pr.id)}
                  title={pr.subtitle}
                >
                  <RichPhysicsText text={pr.label} />
                </button>
              ))}
            </div>
            <p className="atlas-preset-sub">
              <RichPhysicsText text={activePreset.subtitle} />
            </p>

            {viewMode === 'physical' ? (
              <div className="atlas-physical-hint">
                Visualizzazione dei <strong>raggi fisici reali</strong>{' '}
                <span style={{ whiteSpace: 'nowrap' }}>
                  (<MathFormula latex="R \approx 1.25\,A^{1/3}\,\text{fm}" />).
                </span>{' '}
                Passa a <strong>Sezione d&apos;Urto (b)</strong> sopra per esplorare i canali JANIS{' '}
                <span style={{ whiteSpace: 'nowrap' }}>
                  (<MathFormula latex="\sigma_a, \sigma_f, \sigma_c, \sigma_s, I_\infty" />).
                </span>
              </div>
            ) : (
            <div className="atlas-sigma-subblock">
              <div className="atlas-section-head">
                <div className="atlas-section-label">Canale di Reazione (JANIS)</div>
              </div>
              <div className="atlas-channel-grid" role="group" aria-label="Canale di sezione d'urto">
                {CHANNEL_OPTIONS.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    className={`btn btn-sm ${channel === ch.id ? 'btn-active-neutral' : ''}`}
                    aria-pressed={channel === ch.id}
                    title={ch.title}
                    onClick={() => setChannel(ch.id)}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>

              <div className="atlas-section-label" style={{ marginTop: 4 }}>Spettro Energetico</div>
              <div className="atlas-dual-row">
                <div className="segmented segmented-fill" role="group" aria-label="Energia o spettro termico">
                  <button
                    type="button"
                    className={spectrum === 'E0_00253' ? 'active-neutral' : ''}
                    aria-pressed={spectrum === 'E0_00253'}
                    disabled={spectrumDisabled}
                    onClick={() => setSpectrum('E0_00253')}
                    title={
                      spectrumDisabled
                        ? 'Non applicabile: scattering (σs) e integrale di risonanza (I∞) non dipendono dallo spettro termico'
                        : 'Valore puntuale JANIS a E0 = 0.0253 eV (293.6 K)'
                    }
                  >
                    <span>E<sub>0</sub> = 0.0253 eV</span>
                  </button>
                  <button
                    type="button"
                    className={spectrum === 'T_300C' ? 'active-neutral' : ''}
                    aria-pressed={spectrum === 'T_300C'}
                    disabled={spectrumDisabled}
                    onClick={() => setSpectrum('T_300C')}
                    title={
                      spectrumDisabled
                        ? 'Non applicabile: scattering (σs) e integrale di risonanza (I∞) non dipendono dallo spettro termico'
                        : 'Media maxwelliana a 300 °C con fattori di Westcott g(T)'
                    }
                  >
                    300 °C · g(T)
                  </button>
                </div>
              </div>

              <div className="atlas-section-label" style={{ marginTop: 4 }}>Scala dei Dischi 3D</div>
              <div className="atlas-dual-row">
                <div className="segmented segmented-fill" role="group" aria-label="Scala radiale della sezione d'urto">
                  <button
                    type="button"
                    className={sigmaScale === 'linear' ? 'active-neutral' : ''}
                    aria-pressed={sigmaScale === 'linear'}
                    onClick={() => setSigmaScale('linear')}
                    title="Scala fisica esatta: area del disco esattamente proporzionale a sigma"
                  >
                    Scala 1:1 (Area ∝ σ)
                  </button>
                  <button
                    type="button"
                    className={sigmaScale === 'log' ? 'active-neutral' : ''}
                    aria-pressed={sigmaScale === 'log'}
                    onClick={() => setSigmaScale('log')}
                    title="Scala log-radiale per confrontare insieme ordini di grandezza estremi"
                  >
                    Log-radiale
                  </button>
                </div>
              </div>
            </div>
            )}
          </div>

          {/* Scheda ispettore fisico del nuclide selezionato */}
          <div className="card atlas-inspector-card">
            <div className="atlas-inspector-head">
              <div className="atlas-inspector-title-wrap">
                <span
                  className="atlas-inspector-accent"
                  style={{ background: spec.accentHex }}
                  aria-hidden="true"
                />
                <Atom size={15} color={spec.accentHex} aria-hidden="true" style={{ flexShrink: 0 }} />
                <strong className="atlas-inspector-symbol">
                  {spec.id === 'n' ? 'Neutrone libero (n)' : <Iso mass={spec.mass} el={spec.el} />}
                </strong>
                <span className="atlas-inspector-name">{spec.id !== 'n' ? spec.nameIt : 'riferimento'}</span>
              </div>
              <span className={`badge ${badgeClass}`}>
                <RichPhysicsText text={spec.roleLabel} />
              </span>
            </div>

            <div className="atlas-kpi-grid">
              <div className="atlas-kpi-cell">
                <span className="atlas-kpi-k">Nucleoni (A = {spec.A_int})</span>
                <span className="atlas-kpi-v mono">
                  {spec.Z} p<sup>+</sup> + {spec.N} n
                </span>
              </div>
              <div className="atlas-kpi-cell">
                <span className="atlas-kpi-k">Raggio fisico R</span>
                <span className="atlas-kpi-v mono" style={{ color: PARTICLE_PALETTE.proton }}>
                  {spec.R_phys_fm.toFixed(2)} fm
                </span>
              </div>
              <div className="atlas-kpi-cell">
                <span className="atlas-kpi-k">Area geometrica πR²</span>
                <span className="atlas-kpi-v mono">
                  {spec.sigma_geom_b.toFixed(3)} b
                </span>
              </div>
              <div className="atlas-kpi-cell">
                <span className="atlas-kpi-k">{channelShortLabel} · {kpiSpectrumTag}</span>
                <span className="atlas-kpi-v mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#F8FAFC' }}>
                  <span
                    className="atlas-pill-dot"
                    style={{ background: spec.accentHex }}
                    aria-hidden="true"
                  />
                  <span>{!isTabulated ? '—' : formatBarnReadable(sigmaVal)}</span>
                </span>
              </div>
              <div className="atlas-kpi-cell">
                <span className="atlas-kpi-k">Raggio eq. r<sub>σ</sub></span>
                <span className="atlas-kpi-v mono">
                  {!isTabulated ? '—' : `${rSigmaFm >= 10 ? rSigmaFm.toFixed(1) : rSigmaFm.toFixed(2)} fm`}
                </span>
              </div>
              <div className="atlas-kpi-cell">
                <span className="atlas-kpi-k">Fattore σ / πR²</span>
                <span className="atlas-kpi-v mono" style={{ color: PARTICLE_PALETTE.resonanceCapture }}>
                  {enhancement > 0
                    ? enhancement >= 10
                      ? `${enhancement.toFixed(0)}×`
                      : enhancement >= 0.01
                        ? `${enhancement.toFixed(2)}×`
                        : `${enhancement.toExponential(1)}×`
                    : '—'}
                </span>
              </div>
            </div>

            {logRatioPosPct !== null && (
              <div className="atlas-ratio-bar-wrap" aria-label={`Scala logaritmica del rapporto sigma su area geometrica: ${enhancement.toFixed(2)}x`}>
                <div className="atlas-ratio-bar-head">
                  <span>Scala {channelShortLabel} / πR²</span>
                  <span className="mono" style={{ color: enhancement >= 1 ? PARTICLE_PALETTE.resonanceCapture : 'var(--text-secondary)' }}>
                    {enhancement >= 1 ? 'σ > πR² (effetto onda)' : 'σ < πR² (trasparente)'}
                  </span>
                </div>
                <div className="atlas-ratio-track">
                  <div className="atlas-ratio-midline" title="1× (σ = πR²)" />
                  <div
                    className="atlas-ratio-fill"
                    style={
                      logRatioPosPct >= 50
                        ? { left: '50%', width: `${logRatioPosPct - 50}%`, background: spec.accentHex }
                        : { left: `${logRatioPosPct}%`, width: `${50 - logRatioPosPct}%`, background: '#64748B' }
                    }
                  />
                  <span
                    className="atlas-ratio-dot"
                    style={{ left: `${logRatioPosPct}%`, background: spec.accentHex }}
                  />
                </div>
                <div className="atlas-ratio-ticks mono">
                  <span>10⁻⁴×</span>
                  <span>1× (πR²)</span>
                  <span>10⁴×</span>
                </div>
              </div>
            )}

            {spec.id !== 'n' && (() => {
              const sigTot = Math.max(1e-9, spec.sigma_f_0_b + spec.sigma_c_0_b + spec.sigma_s_b);
              const fPct = (spec.sigma_f_0_b / sigTot) * 100;
              const cPct = (spec.sigma_c_0_b / sigTot) * 100;
              const sPct = Math.max(0, 100 - fPct - cPct);
              const fissSharePct = spec.sigma_a_0_b > 0 ? (spec.sigma_f_0_b / spec.sigma_a_0_b) * 100 : 0;
              const eta1 = spec.sigma_a_0_b > 0 && spec.nu > 0 ? (spec.nu * spec.sigma_f_0_b) / spec.sigma_a_0_b : 0;
              const resRatio = spec.sigma_c_0_b > 0 && spec.I_inf_tot_b > 0 ? spec.I_inf_tot_b / spec.sigma_c_0_b : 0;
              const modRatio = spec.sigma_a_0_b > 0 ? spec.sigma_s_b / spec.sigma_a_0_b : 0;

              let roleMetric: React.ReactNode = null;
              if (spec.nu > 0 && eta1 > 0) {
                roleMetric = (
                  <span className="mono" style={{ color: spec.accentHex }}>
                    fiss {fissSharePct.toFixed(1)}% · η<sub>1</sub> = {eta1.toFixed(2)}
                  </span>
                );
              } else if (resRatio >= 2) {
                roleMetric = (
                  <span className="mono" style={{ color: PARTICLE_PALETTE.resonanceCapture }}>
                    I<sub>∞</sub>/σ<sub>c</sub> = {resRatio.toFixed(0)}×
                  </span>
                );
              } else if (spec.role === 'veleno') {
                roleMetric = (
                  <span className="mono" style={{ color: PARTICLE_PALETTE.boron10 }}>
                    cattura {cPct.toFixed(1)}%
                  </span>
                );
              } else if (modRatio > 1) {
                roleMetric = (
                  <span className="mono" style={{ color: '#38BDF8' }}>
                    σ<sub>s</sub>/σ<sub>a</sub> = {modRatio >= 100 ? modRatio.toFixed(0) : modRatio.toFixed(1)}×
                  </span>
                );
              }

              return (
                <div className="atlas-channels-strip" aria-label="Riepilogo e ripartizione canali JANIS a 0.0253 eV">
                  <div className="atlas-channels-head">
                    <span>Canali JANIS (0.0253 eV)</span>
                    {roleMetric}
                  </div>
                  <div
                    className="atlas-ch-bar-track"
                    role="img"
                    aria-label={`Ripartizione sezione d'urto totale: fissione ${fPct.toFixed(1)}%, cattura ${cPct.toFixed(1)}%, scattering ${sPct.toFixed(1)}%`}
                  >
                    {fPct > 0.3 && (
                      <div
                        className="atlas-ch-bar-seg"
                        style={{ width: `${fPct.toFixed(1)}%`, background: spec.accentHex }}
                        title={`Fissione: ${fPct.toFixed(1)}% della sezione d'urto totale`}
                      />
                    )}
                    {cPct > 0.3 && (
                      <div
                        className="atlas-ch-bar-seg"
                        style={{ width: `${cPct.toFixed(1)}%`, background: PARTICLE_PALETTE.boron10 }}
                        title={`Cattura: ${cPct.toFixed(1)}% della sezione d'urto totale`}
                      />
                    )}
                    {sPct > 0.3 && (
                      <div
                        className="atlas-ch-bar-seg"
                        style={{ width: `${sPct.toFixed(1)}%`, background: '#38BDF8' }}
                        title={`Scattering: ${sPct.toFixed(1)}% della sezione d'urto totale`}
                      />
                    )}
                  </div>
                  {viewMode === 'physical' && (
                    <div className="atlas-channels-grid">
                      <div className="atlas-ch-chip">
                        <span className="atlas-ch-k">
                          <span className="atlas-ch-dot" style={{ background: spec.accentHex }} aria-hidden="true" />
                          σ<sub>f</sub>
                        </span>
                        <span className="atlas-ch-v mono">{spec.sigma_f_0_b > 0 ? formatBarnReadable(spec.sigma_f_0_b) : '—'}</span>
                      </div>
                      <div className="atlas-ch-chip">
                        <span className="atlas-ch-k">
                          <span className="atlas-ch-dot" style={{ background: PARTICLE_PALETTE.boron10 }} aria-hidden="true" />
                          σ<sub>c</sub>
                        </span>
                        <span className="atlas-ch-v mono">{formatBarnReadable(spec.sigma_c_0_b)}</span>
                      </div>
                      <div className="atlas-ch-chip">
                        <span className="atlas-ch-k">
                          <span className="atlas-ch-dot" style={{ background: '#38BDF8' }} aria-hidden="true" />
                          σ<sub>s</sub>
                        </span>
                        <span className="atlas-ch-v mono">{formatBarnReadable(spec.sigma_s_b)}</span>
                      </div>
                      <div className="atlas-ch-chip">
                        <span className="atlas-ch-k">I<sub>∞</sub></span>
                        <span className="atlas-ch-v mono">{spec.I_inf_tot_b > 0 ? formatBarnReadable(spec.I_inf_tot_b) : '—'}</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <p className="atlas-inspector-note" style={{ borderLeftColor: spec.accentHex }}>
              <RichPhysicsText text={spec.physicsNote} />
            </p>

            {viewMode === 'physical' && spec.id !== 'n' && (() => {
              const s0 = spec.sigma_a_0_b;
              const s300 = spec.sigma_a_300_b;
              const maxS = Math.max(s0, s300, 1e-9);
              const w0Pct = Math.max(4, (s0 / maxS) * 100);
              const w300Pct = Math.max(4, (s300 / maxS) * 100);
              const deltaPct = s0 > 0 ? ((s300 - s0) / s0) * 100 : 0;
              return (
                <div className="atlas-westcott-cta">
                  <div className="atlas-westcott-row">
                    <span className="atlas-westcott-k">
                      Spettro 20 → 300 °C · g<sub>a</sub> = {spec.g_a_300C.toFixed(3)}
                    </span>
                    <span className="atlas-westcott-v mono">
                      <strong style={{ color: spec.accentHex }}>{deltaPct >= 0 ? '+' : ''}{deltaPct.toFixed(1)}%</strong>
                    </span>
                  </div>
                  <div className="atlas-westcott-bars" aria-label={`Confronto spettro termico assorbimento: 20 gradi ${formatBarnReadable(s0)}, 300 gradi ${formatBarnReadable(s300)}`}>
                    <div className="atlas-westcott-bar-row">
                      <span className="atlas-westcott-tag mono">20 °C</span>
                      <div className="atlas-westcott-track">
                        <div className="atlas-westcott-fill is-ref" style={{ width: `${w0Pct.toFixed(1)}%` }} />
                      </div>
                      <span className="atlas-westcott-num mono">{formatBarnReadable(s0)}</span>
                    </div>
                    <div className="atlas-westcott-bar-row">
                      <span className="atlas-westcott-tag mono">300 °C</span>
                      <div className="atlas-westcott-track">
                        <div className="atlas-westcott-fill" style={{ width: `${w300Pct.toFixed(1)}%`, background: spec.accentHex }} />
                      </div>
                      <span className="atlas-westcott-num mono" style={{ color: spec.accentHex }}>{formatBarnReadable(s300)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm atlas-jump-sigma-btn"
                    onClick={() => setViewMode('cross_section')}
                  >
                    <Maximize size={13} aria-hidden="true" />
                    <span>
                      Esplora <Iso mass={spec.mass} el={spec.el} /> in Sezione d&apos;Urto (b) →
                    </span>
                  </button>
                </div>
              );
            })()}

            <div className="atlas-debroglie-pill">
              <Sparkles size={13} color={PARTICLE_PALETTE.neutronThermal} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span>
                <MathFormula latex="\lambda_{\mathrm{th}}(0.0253\,\text{eV}) \approx 1.80\,\text{\AA} = 1.8\times 10^5\,\text{fm} \gg R" />
              </span>
            </div>
          </div>
        </aside>

        {/* Colonna 2: Barra selezione rapida nuclidi + Viewport 3D Atlante */}
        <div className="nuclear-atlas-stage">
          <div className="atlas-nuclide-strip" role="group" aria-label="Seleziona nuclide da ispezionare">
            <span className="atlas-strip-title">
              <Layers size={13} aria-hidden="true" />
              <span>Specie nel reattore:</span>
            </span>
            <div className="atlas-strip-pills">
              {activePreset.nuclides.map((id) => {
                const sp = ATLAS_NUCLIDE_MAP[id];
                const sig = getChannelCrossSectionBarn(sp, channel, spectrum);
                const isSel = id === selectedId;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`btn btn-sm ${isSel ? 'atlas-pill-selected' : ''}`}
                    style={
                      isSel
                        ? {
                            background: 'rgba(15, 23, 42, 0.96)',
                            color: '#F8FAFC',
                            borderColor: sp.accentHex,
                            boxShadow: `0 0 12px ${sp.accentHex}44`,
                          }
                        : undefined
                    }
                    aria-pressed={isSel}
                    onClick={() => setSelectedId(id)}
                  >
                    <span
                      className="atlas-pill-dot"
                      style={{ background: sp.accentHex }}
                      aria-hidden="true"
                    />
                    <span style={{ fontWeight: 700 }}>
                      {sp.id === 'n' ? 'n' : <Iso mass={sp.mass} el={sp.el} />}
                    </span>
                    <span className="mono" style={{ fontSize: '0.72rem', opacity: 0.9 }}>
                      {viewMode === 'physical'
                        ? `${sp.R_phys_fm.toFixed(2)} fm`
                        : sp.id === 'n'
                          ? 'proiet.'
                          : !isChannelTabulated(sp, channel)
                            ? '—'
                            : formatBarnReadable(sig)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="nuclear-atlas-3d-wrap">
            <NuclearScaleLab3D
              nuclideIds={activePreset.nuclides}
              selectedId={selectedId}
              onSelectNuclide={setSelectedId}
              viewMode={viewMode}
              channel={channel}
              spectrum={spectrum}
              sigmaScale={sigmaScale}
              reducedMotion={reducedMotion}
              height="100%"
            />
          </div>
        </div>
      </div>
    </section>
  );
};
