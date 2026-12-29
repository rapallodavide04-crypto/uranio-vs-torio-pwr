/**
 * Ridimensionamento proporzionale del viewport per schermi piccoli
 * (laptop 1280×720 / 1366×768 / Windows 125%-150%, tablet e smartphone).
 *
 * - Su desktop standard (>= 1440×900): scala 1:1 nativa, nessun transform,
 *   nessun margine (identico al layout desktop verificato).
 * - Su schermi più piccoli (< 1440 px in larghezza o < 900 px in altezza):
 *   mantiene intatte le proporzioni desktop e scala uniformemente l'intera UI
 *   espandendo il canvas virtuale nell'intervallo fluido [1440..1920] × [900..1080]
 *   così da azzerare i margini su quasi tutti gli schermi landscape (16:9, 16:10, 3:2, 4:3)
 *   e introdurre margini scuri centrati solo quando il rapporto d'aspetto lo impone
 *   (es. smartphone/tablet in verticale o schermi ultra-stretti).
 */

export const REF_MIN_W = 1440;
export const REF_MIN_H = 900;
export const REF_MAX_W = 1920;
export const REF_MAX_H = 1080;

export interface ViewportScaleMetrics {
  scaled: boolean;
  hasMargins: boolean;
  scale: number;
  virtualW: number;
  virtualH: number;
  renderedW: number;
  renderedH: number;
}

export function computeViewportScale(vw: number, vh: number): ViewportScaleMetrics {
  const safeW = Math.max(240, Number.isFinite(vw) ? vw : REF_MIN_W);
  const safeH = Math.max(240, Number.isFinite(vh) ? vh : REF_MIN_H);

  if (safeW >= REF_MIN_W && safeH >= REF_MIN_H) {
    return {
      scaled: false,
      hasMargins: false,
      scale: 1,
      virtualW: safeW,
      virtualH: safeH,
      renderedW: safeW,
      renderedH: safeH,
    };
  }

  const scale = Math.max(0.15, Math.min(safeW / REF_MIN_W, safeH / REF_MIN_H));
  const virtualW = Number(Math.min(REF_MAX_W, Math.max(REF_MIN_W, safeW / scale)).toFixed(2));
  const virtualH = Number(Math.min(REF_MAX_H, Math.max(REF_MIN_H, safeH / scale)).toFixed(2));
  const renderedW = Number(Math.min(safeW, virtualW * scale).toFixed(2));
  const renderedH = Number(Math.min(safeH, virtualH * scale).toFixed(2));
  const hasMargins = safeW - renderedW > 2 || safeH - renderedH > 2;

  return {
    scaled: true,
    hasMargins,
    scale,
    virtualW,
    virtualH,
    renderedW,
    renderedH,
  };
}

export function applyViewportScale(): ViewportScaleMetrics {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return computeViewportScale(REF_MIN_W, REF_MIN_H);
  }

  const root = document.documentElement;
  const metrics = computeViewportScale(window.innerWidth, window.innerHeight);

  if (!metrics.scaled) {
    root.classList.remove('is-viewport-scaled', 'has-viewport-margins');
    root.style.removeProperty('--app-vw');
    root.style.removeProperty('--app-vh');
    root.style.removeProperty('--app-scale');
    root.style.removeProperty('--app-rendered-w');
    root.style.removeProperty('--app-rendered-h');
    return metrics;
  }

  root.classList.add('is-viewport-scaled');
  root.classList.toggle('has-viewport-margins', metrics.hasMargins);
  root.style.setProperty('--app-vw', `${metrics.virtualW}px`);
  root.style.setProperty('--app-vh', `${metrics.virtualH}px`);
  root.style.setProperty('--app-scale', metrics.scale.toFixed(6));
  root.style.setProperty('--app-rendered-w', `${metrics.renderedW}px`);
  root.style.setProperty('--app-rendered-h', `${metrics.renderedH}px`);
  return metrics;
}

export function getActiveViewportScale(): number {
  if (typeof document === 'undefined') return 1;
  if (!document.documentElement.classList.contains('is-viewport-scaled')) return 1;
  const raw = parseFloat(document.documentElement.style.getPropertyValue('--app-scale'));
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

/**
 * Aggancia gli ascoltatori di resize / orientamento / stampa.
 * Usa window.innerWidth / window.innerHeight (layout viewport) e NON visualViewport,
 * così il pinch-to-zoom nativo del browser su mobile continua a funzionare liberamente.
 */
export function initViewportScale(): () => void {
  if (typeof window === 'undefined') return () => {};

  let rafId = 0;
  let printing = false;

  const scheduleApply = () => {
    if (printing) return;
    if (rafId) window.cancelAnimationFrame(rafId);
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      applyViewportScale();
    });
  };

  const onBeforePrint = () => {
    printing = true;
    document.documentElement.classList.remove('is-viewport-scaled', 'has-viewport-margins');
  };

  const onAfterPrint = () => {
    printing = false;
    applyViewportScale();
  };

  applyViewportScale();
  window.addEventListener('resize', scheduleApply, { passive: true });
  window.addEventListener('orientationchange', scheduleApply, { passive: true });
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('afterprint', onAfterPrint);
  window.addEventListener('reactor:prepare-print', onBeforePrint);
  window.addEventListener('reactor:cleanup-print', onAfterPrint);

  return () => {
    if (rafId) window.cancelAnimationFrame(rafId);
    window.removeEventListener('resize', scheduleApply);
    window.removeEventListener('orientationchange', scheduleApply);
    window.removeEventListener('beforeprint', onBeforePrint);
    window.removeEventListener('afterprint', onAfterPrint);
    window.removeEventListener('reactor:prepare-print', onBeforePrint);
    window.removeEventListener('reactor:cleanup-print', onAfterPrint);
  };
}
