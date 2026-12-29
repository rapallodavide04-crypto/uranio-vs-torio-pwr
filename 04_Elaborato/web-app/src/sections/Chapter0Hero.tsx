import React from 'react';
import { ArrowDown, ArrowRight, BookOpen, Box, FlaskConical, Orbit, ShieldCheck } from 'lucide-react';
import { MathFormula } from '../components/MathFormula';
import { Iso, RichPhysicsText } from '../components/ChemFormula';
import { NOMINAL_REF } from '../physics/nominalReference';

interface Chapter0HeroProps {
  onStartJourney: () => void;
  onJumpChapter: (chapterId: string) => void;
  onOpenReactors: () => void;
  onOpenVirtualLab: () => void;
  onOpenNuclearAtlas: () => void;
}

const THESIS_CHAPTERS: Array<{
  id: string;
  num: string;
  title: string;
  desc: string;
  accent: 'u' | 'th' | 'b';
}> = [
  {
    id: 'cap-1',
    num: '01',
    title: 'Geometria del Nocciolo e Flusso Neutronico',
    desc: `Cilindro nudo a volume fisso (${NOMINAL_REF.V_m3.toFixed(2)} m³) e rapporto ottimale H/D = ${NOMINAL_REF.H_over_D_opt.toFixed(3)}.`,
    accent: 'u',
  },
  {
    id: 'cap-2',
    num: '02',
    title: 'Criticità, Moderazione θ e Stabilità Termica',
    desc: 'Equilibrio tra risonanze di ^{238}U / ^{232}Th e catture nel moderatore H₂O.',
    accent: 'th',
  },
  {
    id: 'cap-3',
    num: '03',
    title: 'Consumo del Combustibile (Burnup) e Boro ^{10}B',
    desc: 'Diluizione progressiva del boro solubile lungo la vita del ciclo 0 → t*.',
    accent: 'b',
  },
  {
    id: 'cap-4',
    num: '4.1',
    title: 'Confronto 3D Affiancato: Uranio vs Torio',
    desc: 'Visualizzazione simultanea dei due noccioli a pari durata o pari arricchimento.',
    accent: 'u',
  },
  {
    id: 'cap-4b',
    num: '4.2',
    title: 'Sintesi Comparativa, Curve e Tabella 4.1',
    desc: 'Bilancio di arricchimento, masse, boro iniziale e margine ai neutroni ritardati.',
    accent: 'th',
  },
  {
    id: 'cap-5',
    num: '05',
    title: 'Metodologia, Ipotesi e Limiti del Modello',
    desc: 'Invarianti fisici, validazione numerica e confini del modello omogeneo.',
    accent: 'b',
  },
  {
    id: 'cap-6',
    num: '06',
    title: 'Fonti Bibliografiche JANIS e Glossario',
    desc: 'Riferimenti accademici, libreria ENDF/B-VIII.0 e nomenclatura completa.',
    accent: 'u',
  },
];

export const Chapter0Hero: React.FC<Chapter0HeroProps> = ({
  onStartJourney,
  onJumpChapter,
  onOpenReactors,
  onOpenVirtualLab,
  onOpenNuclearAtlas,
}) => {
  return (
    <section id="cap-0" className="chapter-section" aria-labelledby="cap-0-title">
      <div className="hero-stage intro-stage">
        {/* Masthead Accademico */}
        <header className="intro-header">
          <div className="intro-header-copy">
            <div className="intro-kicker">
              Politecnico di Torino · Prova Finale in Elementi di Ingegneria Nucleare
            </div>
            <h1 id="cap-0-title" className="chapter-title intro-title">
              Reattore di Potenza Omogeneo: <span style={{ color: '#22D3EE' }}>Uranio</span> vs{' '}
              <span style={{ color: '#F59E0B' }}>Torio</span>
            </h1>
            <p className="chapter-lead intro-lead">
              Dimensionamento neutronico, evoluzione temporale a <MathFormula latex={`${NOMINAL_REF.P_th_MW.toFixed(0)}\\,\\text{MW}_{\\text{th}}`} /> e controllo al boro{' '}
              <Iso mass={10} el="B" /> in acqua leggera (<span className="tabular-nums">{NOMINAL_REF.T_op_C.toFixed(0)} °C · {NOMINAL_REF.P_sys_bar.toFixed(0)} bar</span>).
            </p>
          </div>

          <div className="hero-action-bar no-print">
            <button type="button" className="btn btn-primary" onClick={onStartJourney}>
              <ArrowDown size={15} aria-hidden="true" />
              <span>Inizia la Tesi</span>
            </button>
            <button type="button" className="btn" onClick={onOpenReactors}>
              <Box size={15} aria-hidden="true" />
              <span>Reattori 3D</span>
            </button>
            <button type="button" className="btn" onClick={onOpenVirtualLab}>
              <FlaskConical size={15} aria-hidden="true" />
              <span>Virtual Lab 3D</span>
            </button>
          </div>
        </header>

        {/* Frontespizio Accademico & Abstract */}
        <div className="card intro-meta-card">
          <div className="intro-meta-row">
            <div className="thesis-meta-item">
              <span className="thesis-meta-label">Candidato</span>
              <span className="thesis-meta-value">Davide Rapallo - 324486</span>
            </div>
            <div className="thesis-meta-item">
              <span className="thesis-meta-label">Relatore</span>
              <span className="thesis-meta-value">Prof. Nicolò Abrate</span>
            </div>
            <div className="thesis-meta-item">
              <span className="thesis-meta-label">Correlatrice</span>
              <span className="thesis-meta-value">Prof.ssa Sandra Dulla</span>
            </div>
            <div className="thesis-meta-item">
              <span className="thesis-meta-label">Corso / Anno</span>
              <span className="thesis-meta-value" style={{ whiteSpace: 'nowrap' }}>EIN · A.A. 2025/2026</span>
            </div>
          </div>
          <p className="intro-abstract-text">
            Questa piattaforma confronta le prestazioni neutroniche di un reattore omogeneo ad acqua leggera (in condizioni operative PWR) alimentato a Uranio (
            <Iso mass={235} el="U" />/<Iso mass={238} el="U" />) oppure a Torio (
            <Iso mass={233} el="U" />/<Iso mass={232} el="Th" />), impiegando dati nucleari estratti da JANIS (ENDF/B-VIII.0).
            Il percorso guida passo dopo passo dal dimensionamento geometrico alla moderazione ottimale{' '}
            <MathFormula latex="\theta_1" />, fino al controllo chimico con boro <Iso mass={10} el="B" /> e al bilancio finale tra i due cicli.
          </p>
        </div>

        {/* Griglia editoriale a 2 colonne senza spazi vuoti */}
        <div className="intro-two-col">
          {/* Colonna Sinistra: Indice Navigabile Tesi */}
          <nav className="card intro-toc-card no-print" aria-label="Indice dei capitoli della tesi">
            <div className="intro-section-head">
              <span className="intro-section-title">
                <BookOpen size={15} aria-hidden="true" style={{ color: '#22D3EE' }} />
                <span>Indice dell&apos;Elaborato</span>
              </span>
            </div>
            <div className="intro-toc-list">
              {THESIS_CHAPTERS.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  className={`intro-toc-row accent-${ch.accent}`}
                  onClick={() => onJumpChapter(ch.id)}
                >
                  <span className="mono intro-toc-num">{ch.num}</span>
                  <span className="intro-toc-body">
                    <span className="intro-toc-title"><RichPhysicsText text={ch.title} /></span>
                    <span className="intro-toc-desc"><RichPhysicsText text={ch.desc} /></span>
                  </span>
                  <span className="intro-toc-right">
                    <ArrowRight size={14} className="intro-toc-arrow" aria-hidden="true" />
                  </span>
                </button>
              ))}
            </div>
          </nav>

          {/* Colonna Destra: Ambienti 3D Interattivi + Configurazione Nominale */}
          <div className="intro-right-col">
            <div className="card intro-tools-card no-print">
              <div className="intro-section-head">
                <span className="intro-section-title">
                  <Box size={15} aria-hidden="true" style={{ color: '#F59E0B' }} />
                  <span>Ambienti 3D Interattivi</span>
                </span>
              </div>
              <div className="intro-tool-list">
                <button type="button" className="intro-tool-row is-reactors" onClick={onOpenReactors}>
                  <span className="intro-tool-icon" aria-hidden="true">
                    <Box size={18} />
                  </span>
                  <span className="intro-tool-body">
                    <span className="intro-tool-name">Studio Reattori 3D</span>
                    <span className="intro-tool-desc">
                      Noccioli Uranio e Torio (singolo o duale), specie JANIS persistenti, prodotti di fissione e tracciamento 1n.
                    </span>
                  </span>
                  <ArrowRight size={14} className="intro-toc-arrow" aria-hidden="true" />
                </button>

                <button type="button" className="intro-tool-row is-vlab" onClick={onOpenVirtualLab}>
                  <span className="intro-tool-icon" aria-hidden="true">
                    <FlaskConical size={18} />
                  </span>
                  <span className="intro-tool-body">
                    <span className="intro-tool-name">Virtual Lab 3D</span>
                    <span className="intro-tool-desc">
                      Simulatore parametrico libero su arricchimento, moderazione θ, eccesso di reattività ρ<sub>0</sub>, burnup e perturbazioni termiche.
                    </span>
                  </span>
                  <ArrowRight size={14} className="intro-toc-arrow" aria-hidden="true" />
                </button>

                <button type="button" className="intro-tool-row is-atlas" onClick={onOpenNuclearAtlas}>
                  <span className="intro-tool-icon" aria-hidden="true">
                    <Orbit size={18} />
                  </span>
                  <span className="intro-tool-body">
                    <span className="intro-tool-name">Atlante Nuclei &amp; <MathFormula latex="\sigma" /></span>
                    <span className="intro-tool-desc">
                      Confronto 3D a cluster nucleonici (Z, N) tra raggio fisico in fm e sezioni d&apos;urto termiche JANIS in barn.
                    </span>
                  </span>
                  <ArrowRight size={14} className="intro-toc-arrow" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="card intro-specs-card">
              <div className="intro-section-head">
                <span className="intro-section-title">
                  <ShieldCheck size={15} aria-hidden="true" style={{ color: '#A855F7' }} />
                  <span>Configurazione di Riferimento</span>
                </span>
                <span className="intro-specs-hint">Modificabile nel Virtual Lab</span>
              </div>
              <div className="intro-specs-grid">
                <div className="intro-spec-cell">
                  <span className="intro-spec-label">Potenza Termica</span>
                  <span className="intro-spec-val">
                    <MathFormula latex={`${NOMINAL_REF.P_th_MW.toFixed(0)}\\,\\text{MW}_{\\text{th}}`} />
                  </span>
                </div>
                <div className="intro-spec-cell">
                  <span className="intro-spec-label">Moderatore <span className="chem-sub">H<sub>2</sub>O</span></span>
                  <span className="intro-spec-val">{NOMINAL_REF.T_op_C.toFixed(0)} °C · {NOMINAL_REF.P_sys_bar.toFixed(0)} bar</span>
                </div>
                <div className="intro-spec-cell">
                  <span className="intro-spec-label">Cilindro Nudo Ottimale</span>
                  <span className="intro-spec-val">
                    <MathFormula latex={`V = ${NOMINAL_REF.V_m3.toFixed(2)}\\,\\text{m}^3`} /> · <MathFormula latex={`H/D = ${NOMINAL_REF.H_over_D_opt.toFixed(3)}`} />
                  </span>
                </div>
                <div className="intro-spec-cell">
                  <span className="intro-spec-label">Controllo &amp; Grandezze</span>
                  <span className="intro-spec-val">
                    Rapporto θ · Veleno <Iso mass={10} el="B" />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
