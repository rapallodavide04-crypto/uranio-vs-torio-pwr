import React from 'react';
import { Box, FlaskConical, Menu, Pause, Play, Presentation, Orbit, X } from 'lucide-react';

export type AppMode = 'presentation' | 'reactors' | 'vlab' | 'atlas';

/** Impostare a true per riattivare il pulsante globale Pausa/Play 3D nella TopBar */
const SHOW_TOPBAR_PAUSE_BTN = false;

interface TopBarProps {
  appMode: AppMode;
  onChangeAppMode: (mode: AppMode) => void;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  showMobileMenuBtn?: boolean;
  mobileNavOpen?: boolean;
  onToggleMobileNav?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  appMode,
  onChangeAppMode,
  reducedMotion,
  onToggleReducedMotion,
  showMobileMenuBtn = false,
  mobileNavOpen = false,
  onToggleMobileNav,
}) => {
  return (
    <header className="topbar" role="banner">
      <div className="topbar-brand">
        {showMobileMenuBtn && onToggleMobileNav && (
          <button
            type="button"
            className={`btn btn-ghost btn-sm topbar-menu-btn${mobileNavOpen ? ' is-open' : ''}`}
            onClick={onToggleMobileNav}
            aria-expanded={mobileNavOpen}
            aria-controls="mobile-chapter-drawer"
            aria-label={mobileNavOpen ? 'Chiudi indice sezioni' : 'Apri indice sezioni'}
            title={mobileNavOpen ? 'Chiudi indice sezioni' : 'Indice sezioni'}
          >
            {mobileNavOpen ? <X size={16} aria-hidden="true" /> : <Menu size={16} aria-hidden="true" />}
          </button>
        )}
        <div className="brand-mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <rect x="3" y="3" width="18" height="18" rx="4" stroke="rgba(255,255,255,0.2)" strokeWidth="1.2" />
            <circle cx="9.5" cy="12" r="4.2" stroke="#22D3EE" strokeWidth="1.7" />
            <circle cx="14.5" cy="12" r="4.2" stroke="#F59E0B" strokeWidth="1.7" strokeDasharray="3 2" />
            <circle cx="12" cy="12" r="1.4" fill="#F1F5F9" />
          </svg>
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="brand-title">Ciclo Uranio vs Torio — Reattore Omogeneo</div>
          <div className="brand-subtitle">Politecnico di Torino · Prova Finale EIN</div>
        </div>
      </div>

      {/* Selettore unificato di modalità (Presentazione ↔ Reattori 3D ↔ Virtual Lab 3D ↔ Nuclei & σ) */}
      <nav className="topbar-mode-switch" aria-label="Modalità applicazione">
        <button
          type="button"
          className={appMode === 'presentation' ? 'active' : ''}
          aria-pressed={appMode === 'presentation'}
          onClick={() => onChangeAppMode('presentation')}
        >
          <Presentation size={14} aria-hidden="true" />
          <span>Presentazione</span>
        </button>
        <button
          type="button"
          className={appMode === 'reactors' ? 'active' : ''}
          aria-pressed={appMode === 'reactors'}
          onClick={() => onChangeAppMode('reactors')}
          title="Vista 3D dedicata ai noccioli Uranio e Torio (singolo o affiancati)"
        >
          <Box size={14} aria-hidden="true" />
          <span>Reattori 3D</span>
        </button>
        <button
          type="button"
          className={appMode === 'vlab' ? 'active' : ''}
          aria-pressed={appMode === 'vlab'}
          onClick={() => onChangeAppMode('vlab')}
        >
          <FlaskConical size={14} aria-hidden="true" />
          <span>Virtual Lab 3D</span>
        </button>
        <button
          type="button"
          className={appMode === 'atlas' ? 'active' : ''}
          aria-pressed={appMode === 'atlas'}
          onClick={() => onChangeAppMode('atlas')}
          title="Confronto 3D tra raggio fisico dei nuclei (fm) e sezioni d'urto JANIS (barn)"
        >
          <Orbit size={14} aria-hidden="true" />
          <span>Nuclei &amp; σ</span>
        </button>
      </nav>

      <div className="topbar-actions">
        <span className="topbar-spec-pill" aria-hidden="true">
          <span>3000 MW<sub>th</sub></span>
          <span className="topbar-spec-sep">·</span>
          <span>ENDF/B-VIII.0</span>
        </span>
        {SHOW_TOPBAR_PAUSE_BTN && (
          <>
            <span className="topbar-actions-divider" aria-hidden="true" />
            <button
              type="button"
              className={`btn btn-ghost btn-sm topbar-pause-btn ${reducedMotion ? 'is-paused' : ''}`}
              onClick={onToggleReducedMotion}
              aria-pressed={reducedMotion}
              aria-label={reducedMotion ? 'Riprendi animazioni 3D' : 'Metti in pausa le animazioni 3D'}
              title={reducedMotion ? 'Riprendi animazioni 3D' : 'Metti in pausa le animazioni 3D'}
            >
              {reducedMotion ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            </button>
          </>
        )}
      </div>
    </header>
  );
};
