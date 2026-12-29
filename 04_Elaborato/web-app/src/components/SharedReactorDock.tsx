import React from 'react';
import {
  Crosshair,
  Link2,
  Pause,
  Play,
  RotateCcw,
  Unlink,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ReactorCoreControlActions, ReactorCoreControlState } from './ReactorCore3D';

export interface SharedReactorDockProps {
  ctrlState: ReactorCoreControlState;
  actionsRef: React.RefObject<ReactorCoreControlActions | null>;
  isLinked: boolean;
  onToggleLinked: () => void;
  compact?: boolean;
}

export const SharedReactorDock: React.FC<SharedReactorDockProps> = ({
  ctrlState,
  actionsRef,
  isLinked,
  onToggleLinked,
  compact = false,
}) => {
  return (
    <div
      className={`shared-3d-dock no-print ${compact ? 'is-compact' : ''}`}
      role="toolbar"
      aria-label="Comandi condivisi noccioli 3D accoppiati"
    >
      <div className="shared-3d-dock-group">
        <div className="canvas-dock-segmented" role="group" aria-label="Vista camera 3D">
          <button
            type="button"
            className={`canvas-zoom-btn ${ctrlState.camPreset === 'cutaway' ? 'active' : ''}`}
            aria-pressed={ctrlState.camPreset === 'cutaway'}
            onClick={() => actionsRef.current?.applyPreset('cutaway')}
            title="Vista esterna spaccato"
          >
            Esterno
          </button>
          <button
            type="button"
            className={`canvas-zoom-btn ${ctrlState.camPreset === 'top' ? 'active' : ''}`}
            aria-pressed={ctrlState.camPreset === 'top'}
            onClick={() => actionsRef.current?.applyPreset('top')}
            title="Vista dall'alto profilo radiale J0"
          >
            <span>
              Top J<sub>0</sub>
            </span>
          </button>
          <button
            type="button"
            className={`canvas-zoom-btn ${ctrlState.camPreset === 'inside' ? 'active' : ''}`}
            aria-pressed={ctrlState.camPreset === 'inside'}
            onClick={() => actionsRef.current?.applyPreset('inside')}
            title="Entra all'interno dei noccioli"
          >
            Interno
          </button>
        </div>

        <span className="canvas-hud-sep" aria-hidden="true" />

        <div className="shared-3d-dock-ghosts" role="group" aria-label="Controlli zoom">
          <button
            type="button"
            className="ghost-icon-btn"
            onClick={() => actionsRef.current?.zoomOut()}
            aria-label="Riduci zoom"
            title="Riduci zoom (−)"
          >
            <ZoomOut size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ghost-icon-btn mono shared-zoom-readout"
            onClick={() => actionsRef.current?.resetZoom()}
            title="Ripristina zoom a 1.0×"
          >
            {Math.abs(ctrlState.zoomLevel % 0.5) < 0.01
              ? ctrlState.zoomLevel.toFixed(1)
              : ctrlState.zoomLevel.toFixed(2)}×
          </button>
          <button
            type="button"
            className="ghost-icon-btn"
            onClick={() => actionsRef.current?.zoomIn()}
            aria-label="Aumenta zoom"
            title="Aumenta zoom (+)"
          >
            <ZoomIn size={13} aria-hidden="true" />
          </button>
        </div>

        <span className="canvas-hud-sep" aria-hidden="true" />

        <div className="shared-3d-dock-ghosts" role="group" aria-label="Controlli simulazione 3D">
          <button
            type="button"
            className={`ghost-icon-btn ${ctrlState.simPaused ? 'is-active' : ''}`}
            aria-pressed={ctrlState.simPaused}
            onClick={() => actionsRef.current?.toggleSimPaused()}
            aria-label={ctrlState.simPaused ? 'Riprendi simulazione' : 'Metti in pausa simulazione'}
            title={ctrlState.simPaused ? 'Riprendi simulazione' : 'Metti in pausa simulazione'}
          >
            {ctrlState.simPaused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className={`ghost-icon-btn ghost-pill-btn ${ctrlState.trackSingleNeutron ? 'is-active' : ''}`}
            aria-pressed={ctrlState.trackSingleNeutron}
            onClick={() => actionsRef.current?.toggleTrackSingleNeutron()}
            title="Segui un singolo neutrone (1n)"
          >
            <Crosshair size={13} aria-hidden="true" />
            <span>1n</span>
          </button>
          <button
            type="button"
            className="ghost-icon-btn"
            onClick={() => actionsRef.current?.resetView()}
            aria-label="Reimposta vista 3D"
            title="Reimposta vista 3D"
          >
            <RotateCcw size={13} aria-hidden="true" />
          </button>
        </div>

        <span className="canvas-hud-sep" aria-hidden="true" />

        <button
          type="button"
          className={`ghost-icon-btn ghost-pill-btn ${isLinked ? 'is-linked' : ''}`}
          aria-pressed={isLinked}
          onClick={onToggleLinked}
          title={isLinked ? 'Vista accoppiata (clicca per separare i controlli)' : 'Accoppia controlli 3D'}
        >
          <span className="canvas-link-dot" aria-hidden="true" />
          {isLinked ? <Link2 size={13} aria-hidden="true" /> : <Unlink size={13} aria-hidden="true" />}
          <span>{isLinked ? 'Accoppiati' : 'Indipendenti'}</span>
        </button>
      </div>
    </div>
  );
};
