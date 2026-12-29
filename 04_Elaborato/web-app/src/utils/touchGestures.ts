import type React from 'react';

/**
 * Utility centralizzate per interazione touch fluida su tablet e smartphone:
 * - Disambiguazione verticale (scroll pagina) vs orizzontale (scrub/sonda grafici 1D)
 * - Persistenza sonda al sollevamento del dito su touch (ignora pointerleave sintetico)
 * - Multi-touch 3D: 1 dito orbita, 2 dita pinch-to-zoom, doppio tap reset vista
 */

export interface ActivePoint {
  x: number;
  y: number;
}

export interface DoubleTapState {
  lastTapTime: number;
  lastTapX: number;
  lastTapY: number;
}

export function createDoubleTapState(): DoubleTapState {
  return { lastTapTime: 0, lastTapX: 0, lastTapY: 0 };
}

/**
 * Registra un tap pulito (movimento < maxMovePx) e ritorna true se completa un doppio tap
 * entro 320 ms e 28 px dal tap precedente.
 */
export function registerTapAndCheckDouble(
  state: DoubleTapState,
  x: number,
  y: number,
  now = performance.now(),
): boolean {
  const dt = now - state.lastTapTime;
  const dist = Math.hypot(x - state.lastTapX, y - state.lastTapY);
  if (dt > 0 && dt < 320 && dist < 28) {
    state.lastTapTime = 0;
    return true;
  }
  state.lastTapTime = now;
  state.lastTapX = x;
  state.lastTapY = y;
  return false;
}

/**
 * Calcola distanza euclidea e centro tra i primi due puntatori attivi (pinch-to-zoom).
 */
export function getTwoPointerMetrics(pointers: Map<number, ActivePoint>): {
  distance: number;
  centerX: number;
  centerY: number;
} | null {
  if (pointers.size < 2) return null;
  const iter = pointers.values();
  const a = iter.next().value as ActivePoint;
  const b = iter.next().value as ActivePoint;
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    centerX: (a.x + b.x) * 0.5,
    centerY: (a.y + b.y) * 0.5,
  };
}

/**
 * Stato interno per disambiguare scroll verticale pagina vs trascinamento orizzontale
 * sui grafici scrubbable (es. BurnupTimelineChart, ComparisonOverlayChart).
 */
export interface DirectionalScrubState {
  pointerId: number | null;
  pointerType: string;
  startX: number;
  startY: number;
  mode: 'idle' | 'pending' | 'scrubbing' | 'scrolling';
}

export function createDirectionalScrubState(): DirectionalScrubState {
  return {
    pointerId: null,
    pointerType: '',
    startX: 0,
    startY: 0,
    mode: 'idle',
  };
}

export function isTouchPointer(e: React.PointerEvent): boolean {
  return e.pointerType === 'touch';
}

/**
 * Gestore leggero per grafici con sola sonda (hover su desktop, tap/trascinamento
 * orizzontale su touch con `touch-action: pan-y` così lo scroll verticale non si blocca mai).
 */
export function makeTouchProbeHandlers<T>(opts: {
  resolveValue: (e: React.PointerEvent<SVGSVGElement>) => T | null;
  onChange: (value: T | null) => void;
}) {
  return {
    onPointerDown: (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== 'touch') return;
      const val = opts.resolveValue(e);
      opts.onChange(val);
    },
    onPointerMove: (e: React.PointerEvent<SVGSVGElement>) => {
      // Su touch evitiamo di aggiornare mentre il browser sta facendo scroll verticale puro:
      // se il dito è appoggiato (`buttons > 0` o `pressure > 0`), aggiorna la sonda live.
      if (e.pointerType === 'touch' && e.buttons === 0 && e.pressure === 0) return;
      opts.onChange(opts.resolveValue(e));
    },
    onPointerLeave: (e: React.PointerEvent<SVGSVGElement>) => {
      // Su touch iOS/Android sollevare il dito scatena pointerleave immediato:
      // manteniamo la sonda visibile così l'utente può leggere i valori toccati.
      if (e.pointerType === 'touch') return;
      opts.onChange(null);
    },
  };
}
