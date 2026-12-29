import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import {
  BurnupPoint,
  BurnupResult,
  CoreParameters,
  CycleType,
  DAYS_PER_MONTH,
  HD_OPT_B2,
  HD_OPT_SV,
  J0_1,
  OperatingPoints,
  PreparedCrossSections,
  runBurnupAndPoison,
  solvePointKineticsStep,
  solveThetaOperatingPoints,
  ThermalPerturbationResult,
} from '../physics/reactorEngine';
import { CHART_STYLE, THEME } from '../design/tokens';
import { NOMINAL_REF } from '../physics/nominalReference';
import { MathFormula } from './MathFormula';
import { SegmentedControl } from './SegmentedControl';
import {
  createDirectionalScrubState,
  makeTouchProbeHandlers,
} from '../utils/touchGestures';

/** Preset grafici centralizzati su THEME / CHART_STYLE per uniformità rigorosa tra tutti i 7 grafici */
const CHART_PRESETS = {
  line: {
    primaryWidth: 2.6,
    secondaryWidth: 2.6,
    secondaryDash: '7 4',
    referenceWidth: 1.8,
    referenceDash: '5 4',
    boronDash: THEME.strokes.boron,
    glowStdDev: 2.0,
    flowColor: '#E0F2FE',
    flowWidth: 1.1,
    flowOpacity: 0.34,
  },
  grid: {
    stroke: CHART_STYLE.colors.grid,
    dash: '3 4',
    verticalOpacity: 0.55,
    baselineStroke: THEME.bg.borderStrong,
  },
  targetBand: {
    fill: THEME.semantic.safeSoft,
    stroke: THEME.semantic.safe,
    strokeOpacity: 0.35,
    strokeDash: '3 4',
  },
  crosshair: {
    stroke: CHART_STYLE.colors.textSecondary,
    strokeWidth: 1.2,
    strokeOpacity: 0.55,
    strokeDash: '4 4',
  },
  marker: {
    outerR: 4.5,
    innerR: 1.5,
    strokeWidth: 2.1,
    pulseR: 9.5,
    pulseStrokeWidth: 1.3,
    pulseOpacity: 0.72,
  },
  colors: {
    alertText: '#FECDD3',
    boronText: '#DDD6FE',
    boronSoftStroke: '#C4B5FD',
    scrubBorderIdle: '#64748B',
    barUStart: '#0891B2',
    barThStart: '#D97706',
    barThEdge: '#FDE68A',
    underModFill: 'rgba(56, 189, 248, 0.06)',
    alertBoxFill: THEME.semantic.alertSoft,
    rowFillIdle: 'rgba(16, 26, 46, 0.55)',
    rowFillHover: 'rgba(56, 189, 248, 0.10)',
    rowStrokeIdle: 'rgba(30, 41, 59, 0.78)',
    barTrackBg: 'rgba(8, 14, 26, 0.72)',
  },
  axis: {
    yTitleX: 16,
  },
} as const;

/** Genera una scala con un numero esatto di intervalli allineati alla griglia (es. asse destro Φ̄ su ¹⁰B). */
function alignNiceScale(
  minVal: number,
  maxVal: number,
  intervals: number,
): { min: number; max: number; step: number; ticks: number[] } {
  const n = Math.max(2, intervals);
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) {
    const step = 1 / n;
    return {
      min: 0,
      max: 1,
      step,
      ticks: Array.from({ length: n + 1 }, (_, i) => Number((i * step).toPrecision(10))),
    };
  }
  const span = maxVal - minVal;
  const roughStep = span / n;
  const exp = Math.floor(Math.log10(roughStep));
  const pow10 = Math.pow(10, exp);
  const candidates = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20];
  let bestStep = roughStep;
  let bestMin = Math.floor(minVal / roughStep) * roughStep;
  for (const c of candidates) {
    const step = c * pow10;
    const niceMin = Math.max(0, Math.floor(minVal / step + 1e-9) * step);
    if (niceMin + n * step >= maxVal - 1e-9) {
      bestStep = step;
      bestMin = niceMin;
      break;
    }
  }
  const ticks: number[] = [];
  for (let i = 0; i <= n; i++) {
    const v = bestMin + i * bestStep;
    ticks.push(Math.abs(v) < bestStep * 1e-9 ? 0 : Number(v.toPrecision(10)));
  }
  return {
    min: bestMin,
    max: bestMin + n * bestStep,
    step: bestStep,
    ticks,
  };
}

/** Interpolazione lineare continua in spazio log(theta) per curve di moderazione */
function interpModerationAtTheta(arr: ModerationCurvePoint[], th: number): ModerationCurvePoint | null {
  if (arr.length === 0) return null;
  if (th <= arr[0].theta) return { ...arr[0], theta: th };
  const last = arr[arr.length - 1];
  if (th >= last.theta) return { ...last, theta: th };
  let lo = 0;
  let hi = arr.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].theta <= th) lo = mid;
    else hi = mid;
  }
  const a = arr[lo];
  const b = arr[hi];
  const la = Math.log(Math.max(1e-9, a.theta));
  const lb = Math.log(Math.max(1e-9, b.theta));
  const lt = Math.log(Math.max(1e-9, th));
  const f = lb > la ? Math.max(0, Math.min(1, (lt - la) / (lb - la))) : 0;
  const lerp = (va: number, vb: number) => va + f * (vb - va);
  return {
    theta: th,
    k_inf: lerp(a.k_inf, b.k_inf),
    target_curve: lerp(a.target_curve, b.target_curve),
    k_eff: lerp(a.k_eff, b.k_eff),
    p: a.p !== undefined && b.p !== undefined ? lerp(a.p, b.p) : a.p,
    f: a.f !== undefined && b.f !== undefined ? lerp(a.f, b.f) : a.f,
    eta: a.eta !== undefined && b.eta !== undefined ? lerp(a.eta, b.eta) : a.eta,
    P_NL: a.P_NL !== undefined && b.P_NL !== undefined ? lerp(a.P_NL, b.P_NL) : a.P_NL,
  };
}

/**
 * Costruisce un path SVG tagliato analiticamente nella fascia verticale [yTop, yBottom]:
 * le curve che escono dal plot si interrompono al punto esatto di intersezione con il bordo
 * senza appiattirsi in una linea orizzontale e senza sforare sulle etichette degli assi.
 */
function buildClippedPath(
  pts: Array<{ x: number; y: number }>,
  yTop: number,
  yBottom: number,
): { d: string; firstX: number | null; lastX: number | null } {
  const segs: string[] = [];
  let penDown = false;
  let firstX: number | null = null;
  let lastX: number | null = null;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dy = b.y - a.y;
    let t0 = 0;
    let t1 = 1;

    if (Math.abs(dy) < 1e-12) {
      if (a.y < yTop || a.y > yBottom) {
        penDown = false;
        continue;
      }
    } else if (dy > 0) {
      t0 = Math.max(t0, (yTop - a.y) / dy);
      t1 = Math.min(t1, (yBottom - a.y) / dy);
    } else {
      t0 = Math.max(t0, (yBottom - a.y) / dy);
      t1 = Math.min(t1, (yTop - a.y) / dy);
    }

    if (t0 > t1) {
      penDown = false;
      continue;
    }

    const x0 = a.x + t0 * (b.x - a.x);
    const y0 = a.y + t0 * (b.y - a.y);
    const x1 = a.x + t1 * (b.x - a.x);
    const y1 = a.y + t1 * (b.y - a.y);

    if (firstX === null) firstX = x0;
    lastX = x1;

    if (!penDown || t0 > 1e-9) {
      segs.push(`M${x0.toFixed(1)},${y0.toFixed(1)}`);
    }
    segs.push(`L${x1.toFixed(1)},${y1.toFixed(1)}`);
    penDown = t1 >= 1 - 1e-9;
  }

  return { d: segs.join(' '), firstX, lastX };
}

/** Helper conversione puntatore mouse -> coordinate interne SVG viewBox (sicuro anche con letterboxing/pillarboxing xMidYMid meet) */
function getSvgX(e: React.PointerEvent<SVGSVGElement>, viewW: number): number {
  const rect = e.currentTarget.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return 0;
  const viewH = e.currentTarget.viewBox?.baseVal?.height || 0;
  if (viewH > 0) {
    const scale = Math.min(rect.width / viewW, rect.height / viewH);
    const offsetX = (rect.width - viewW * scale) * 0.5;
    return (e.clientX - rect.left - offsetX) / Math.max(1e-6, scale);
  }
  return ((e.clientX - rect.left) / rect.width) * viewW;
}

/** Adatta dinamicamente l'altezza del viewBox SVG al rapporto reale del contenitore (zero bande vuote, resistente a remount/fullscreen). */
function useResponsiveSvgHeight(
  svgEl: SVGSVGElement | null,
  viewW: number,
  fallbackH: number,
  minH = 260,
  maxH = 520,
): number {
  const [svgH, setSvgH] = useState<number>(fallbackH);
  useEffect(() => {
    setSvgH(fallbackH);
  }, [fallbackH]);
  useEffect(() => {
    if (!svgEl || typeof ResizeObserver === 'undefined') return;
    const applyDims = (w: number, h: number) => {
      if (w > 80 && h > 80) {
        const next = Math.round(Math.max(minH, Math.min(maxH, (h / w) * viewW)));
        setSvgH((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
      }
    };
    const initRect = svgEl.getBoundingClientRect();
    applyDims(initRect.width, initRect.height);
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr && cr.width > 80 && cr.height > 80) {
        applyDims(cr.width, cr.height);
      } else {
        const r = svgEl.getBoundingClientRect();
        applyDims(r.width, r.height);
      }
    });
    ro.observe(svgEl);
    return () => ro.disconnect();
  }, [svgEl, viewW, minH, maxH]);
  return svgH;
}

/** Genera tacche tonde pulite su un asse numerico (es. 0, 25, 50, 75, 100 o 0, 50, 100, 150, 200, 250). */
export function niceTicks(
  minVal: number,
  maxVal: number,
  targetSteps = 4.5,
): { min: number; max: number; step: number; ticks: number[] } {
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || maxVal <= minVal) {
    return { min: 0, max: 1, step: 0.25, ticks: [0, 0.25, 0.5, 0.75, 1] };
  }
  const span = maxVal - minVal;
  const roughStep = span / Math.max(1, targetSteps);
  const exp = Math.floor(Math.log10(roughStep));
  const pow10 = Math.pow(10, exp);
  const norm = roughStep / pow10;
  let niceNorm: number;
  if (norm <= 1.0) niceNorm = 1;
  else if (norm <= 2.0) niceNorm = 2;
  else if (norm <= 2.5) niceNorm = 2.5;
  else if (norm <= 5.0) niceNorm = 5;
  else niceNorm = 10;
  const step = niceNorm * pow10;
  const niceMin = Math.floor(minVal / step + 1e-9) * step;
  const niceMax = Math.ceil(maxVal / step - 1e-9) * step;
  const ticks: number[] = [];
  const count = Math.min(12, Math.round((niceMax - niceMin) / step));
  for (let i = 0; i <= count; i++) {
    const v = niceMin + i * step;
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(10)));
  }
  return { min: niceMin, max: niceMax, step, ticks };
}

/** Genera tacche tonde pulite sull'asse X dei giorni di burnup (es. 0, 80, 160, 240, 320 o 0, 300, 600, 900, 1200) */
function buildNiceDayTicks(maxDay: number): number[] {
  const candidates = [5, 10, 20, 25, 40, 50, 80, 100, 150, 200, 250, 300, 400, 500, 600, 800, 1000];
  const minStep = maxDay / 5.5;
  const step = candidates.find((c) => c >= minStep) ?? Math.ceil(maxDay / 4 / 100) * 100;
  const ticks: number[] = [];
  for (let d = 0; d <= maxDay + 1e-6; d += step) {
    ticks.push(d);
  }
  return ticks;
}

export interface LegendItem {
  label: React.ReactNode;
  color: string;
  dashed?: boolean;
  dotted?: boolean;
  active?: boolean;
  onClick?: () => void;
  title?: string;
}

/** Contenitore unificato per tutti i grafici SVG: header, legenda esterna (anche interattiva), HUD overlay interno e didascalia Figura sempre esterna sotto il box */
export const ChartShell: React.FC<{
  title: React.ReactNode;
  figureLabel?: string;
  hideTitle?: boolean;
  hideFigureCaption?: boolean;
  hideExpandButton?: boolean;
  headerControls?: React.ReactNode;
  subHeaderControls?: React.ReactNode;
  probeBar?: React.ReactNode;
  overlayTopLeft?: React.ReactNode;
  overlayProbe?: React.ReactNode;
  modalControls?: React.ReactNode;
  legendItems: LegendItem[];
  explanation?: React.ReactNode;
  compact?: boolean;
  children: React.ReactNode;
}> = ({
  title,
  figureLabel,
  hideTitle = false,
  hideFigureCaption = false,
  hideExpandButton = false,
  headerControls,
  subHeaderControls,
  probeBar,
  overlayTopLeft,
  overlayProbe,
  modalControls,
  legendItems,
  explanation,
  compact = false,
  children,
}) => {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const legendNode = (
    <div className="chart-panel-legend" aria-label="Legenda del grafico">
      {legendItems.map((it, idx) => {
        const swatch = (
          <span
            style={{
              width: 16,
              height: 0,
              borderTop: `3px ${it.dotted ? 'dotted' : it.dashed ? 'dashed' : 'solid'} ${it.color}`,
              display: 'inline-block',
              flexShrink: 0,
            }}
          />
        );
        if (it.onClick) {
          const isOn = it.active !== false;
          return (
            <button
              key={idx}
              type="button"
              className={`chart-legend-item is-toggle ${isOn ? 'is-on' : 'is-off'}`}
              aria-pressed={isOn}
              onClick={it.onClick}
              title={it.title}
            >
              {swatch}
              <span>{it.label}</span>
            </button>
          );
        }
        return (
          <span key={idx} className="chart-legend-item" title={it.title}>
            {swatch}
            <span>{it.label}</span>
          </span>
        );
      })}
    </div>
  );

  const renderChartBody = () => {
    if (!overlayTopLeft && !overlayProbe) return children;
    return (
      <div className="chart-svg-stage">
        {children}
        <div className="chart-svg-hud no-print">
          {overlayTopLeft && <div className="chart-svg-hud-left">{overlayTopLeft}</div>}
          {overlayProbe && <div className="chart-svg-hud-right">{overlayProbe}</div>}
        </div>
      </div>
    );
  };

  return (
    <>
      <figure
        className="figure-box figure-box-grow"
      >
        <div className={`chart-panel${compact ? ' is-compact' : ''}`}>
          {(!hideTitle || headerControls || !hideExpandButton) && (
            <div className="chart-panel-header">
              {!hideTitle && <h3 className="chart-panel-title" style={{ margin: 0 }}>{title}</h3>}
              <div className="no-print" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: hideTitle ? 'auto' : undefined }}>
                {headerControls}
                {!hideExpandButton && (
                  <button
                    type="button"
                    className="ghost-icon-btn"
                    style={{ width: 32, height: 32, minHeight: 32, padding: 0 }}
                    onClick={() => setExpanded(true)}
                    aria-label="Espandi grafico a schermo intero"
                    title="Espandi grafico a schermo intero"
                  >
                    <Maximize2 size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}

          {(subHeaderControls || probeBar) && (
            <div className={`chart-panel-subbar no-print ${subHeaderControls && probeBar ? 'has-both' : ''}`}>
              {subHeaderControls}
              {probeBar}
            </div>
          )}

          {expanded ? (
            <div className="chart-expanded-placeholder" aria-hidden="true">
              Grafico visualizzato a schermo intero
            </div>
          ) : (
            renderChartBody()
          )}

          {legendNode}
        </div>

        {!hideFigureCaption && explanation && (
          <figcaption className="figure-caption">
            {figureLabel && <strong>{figureLabel}: </strong>}
            {explanation}
          </figcaption>
        )}
      </figure>

      {expanded && (
        <div
          className="chart-fullscreen-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="Grafico a schermo intero"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpanded(false);
          }}
        >
          <div className="chart-fullscreen-card">
            <div className="chart-panel-header">
              <span className="chart-panel-title" style={{ fontSize: '1.05rem' }}>
                {figureLabel ? `${figureLabel} · ` : ''}
                {title}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {headerControls}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setExpanded(false)}
                  aria-label="Chiudi grafico a schermo intero"
                >
                  <Minimize2 size={14} aria-hidden="true" />
                  <span>Chiudi</span>
                </button>
              </div>
            </div>

            {(subHeaderControls || probeBar) && (
              <div className={`chart-panel-subbar no-print ${subHeaderControls && probeBar ? 'has-both' : ''}`}>
                {subHeaderControls}
                {probeBar}
              </div>
            )}

            {renderChartBody()}

            {modalControls && (
              <div className="chart-fullscreen-controls" aria-label="Controlli interattivi del grafico">
                {modalControls}
              </div>
            )}

            {legendNode}

            {explanation && (
              <div className="chart-panel-explain" style={{ fontSize: '0.86rem' }}>
                {explanation}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};

/** 0. Radial Gauge animato (per Cap. 3 Burnup & Virtual Lab) */
export const RadialGauge: React.FC<{
  label: React.ReactNode;
  valueText: string;
  subText?: React.ReactNode;
  fraction: number; // 0..1
  color: string;
}> = ({ label, valueText, subText, fraction, color }) => {
  const clamped = Math.max(0, Math.min(1, fraction));
  const r = 27;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped);

  return (
    <div className="radial-gauge">
      <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true">
        <circle cx="34" cy="34" r={r} fill="none" stroke={CHART_STYLE.colors.grid} strokeWidth="6" />
        <circle
          cx="34"
          cy="34"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform="rotate(-90 34 34)"
          style={{ transition: 'stroke-dashoffset 0.14s linear' }}
        />
        <text
          x="34"
          y="38"
          textAnchor="middle"
          fill={CHART_STYLE.colors.textPrimary}
          fontSize={CHART_STYLE.fontSizes.gaugeValue}
          fontWeight={700}
          fontFamily={CHART_STYLE.fonts.mono}
        >
          {valueText}
        </text>
      </svg>
      <div className="radial-gauge-label">{label}</div>
      {subText && <div className="radial-gauge-sub">{subText}</div>}
    </div>
  );
};

/** 1. Grafico Cap. 1: Ottimizzazione geometrica H/D — Minimo S/V vs Minimo Buckling B^2 (con Zoom regione ottima come in Fig. 1.1 della tesi) */
export const GeometryOptChart: React.FC<{
  currentHOverD: number;
  volumeCm3: number;
  figureLabel?: string;
  compact?: boolean;
  hideFigureCaption?: boolean;
  headerControls?: React.ReactNode;
  modalControls?: React.ReactNode;
  zoomOpt?: boolean;
  onZoomOptChange?: (next: boolean) => void;
}> = ({
  currentHOverD,
  volumeCm3,
  figureLabel = 'Grafico interattivo',
  compact = false,
  hideFigureCaption = false,
  headerControls,
  modalControls,
  zoomOpt: zoomOptProp,
  onZoomOptChange,
}) => {
  const uid = useId().replace(/:/g, '');
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [hoverHd, setHoverHd] = useState<number | null>(null);
  const [internalZoomOpt, setInternalZoomOpt] = useState<boolean>(false);
  const zoomOpt = zoomOptProp ?? internalZoomOpt;
  const setZoomOpt = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(zoomOpt) : next;
    if (onZoomOptChange) onZoomOptChange(resolved);
    else setInternalZoomOpt(resolved);
  };
  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = useResponsiveSvgHeight(svgEl, W, H, 270, 440);
  const pad = { top: 50, right: 22, bottom: 44, left: 66 };
  const plotW = W - pad.left - pad.right;
  const plotH = svgH - pad.top - pad.bottom;

  const hdMin = zoomOpt ? 0.82 : 0.45;
  const hdMax = zoomOpt ? 1.12 : 2.0;
  const yMin = zoomOpt ? 0.9992 : 0.985;
  const yMax = zoomOpt ? 1.0145 : 1.42;

  const xMap = (hd: number) => pad.left + ((hd - hdMin) / (hdMax - hdMin)) * plotW;
  const yMapRaw = (y: number) => pad.top + (1 - (y - yMin) / (yMax - yMin)) * plotH;

  const staticGeo = useMemo(() => {
    const calcLocal = (hd: number) => {
      const D = Math.cbrt((4 * volumeCm3) / (Math.PI * hd));
      const R = D / 2;
      const h = hd * D;
      const sv = (2 * Math.PI * R * R + 2 * Math.PI * R * h) / volumeCm3;
      const b2 = (J0_1 / R) ** 2 + (Math.PI / h) ** 2;
      return { sv, b2 };
    };
    const svOptLocal = calcLocal(HD_OPT_SV).sv;
    const b2OptLocal = calcLocal(HD_OPT_B2).b2;
    const pts: Array<{ hd: number; svRel: number; b2Rel: number }> = [];
    for (let i = 0; i <= 120; i++) {
      const hd = hdMin + ((hdMax - hdMin) * i) / 120;
      const { sv, b2 } = calcLocal(hd);
      pts.push({ hd, svRel: sv / svOptLocal, b2Rel: b2 / b2OptLocal });
    }
    const pB2 = buildClippedPath(
      pts.map((p) => ({ x: xMap(p.hd), y: yMapRaw(p.b2Rel) })),
      pad.top,
      svgH - pad.bottom,
    );
    const aB2 =
      pB2.d && pB2.firstX !== null && pB2.lastX !== null
        ? `${pB2.d} L${pB2.lastX.toFixed(1)},${(svgH - pad.bottom).toFixed(1)} L${pB2.firstX.toFixed(1)},${(svgH - pad.bottom).toFixed(1)} Z`
        : '';
    const pSV = buildClippedPath(
      pts.map((p) => ({ x: xMap(p.hd), y: yMapRaw(p.svRel) })),
      pad.top,
      svgH - pad.bottom,
    );
    return { calc: calcLocal, svOpt: svOptLocal, b2Opt: b2OptLocal, pathB2: pB2.d, areaB2: aB2, pathSV: pSV.d };
  }, [volumeCm3, zoomOpt, svgH]);

  const { calc, svOpt, b2Opt, pathB2, areaB2, pathSV } = staticGeo;

  const activeHd = hoverHd ?? currentHOverD;
  const cur = calc(activeHd);
  const clampedHd = Math.min(hdMax, Math.max(hdMin, activeHd));
  const curInRange = activeHd >= hdMin - 1e-4 && activeHd <= hdMax + 1e-4;
  const curX = xMap(clampedHd);
  const curB2Rel = cur.b2 / b2Opt;
  const curSVRel = cur.sv / svOpt;
  const b2Pct = (curB2Rel - 1) * 100;
  const svPct = (curSVRel - 1) * 100;

  const geometryProbeOverlay = (
    <div className="chart-probe-bar is-overlay mono" role="status" aria-live="polite" data-probe-bar="geometry">
      <span className="probe-time">
        H/D = {activeHd.toFixed(3)}
        {hoverHd !== null ? ' (sonda)' : ''}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        ΔB²: {b2Pct < 0.005 ? '0.00% (MIN)' : `+${b2Pct.toFixed(2)}%`}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
        Δ(S/V): {svPct < 0.005 ? '0.00% (MIN)' : `+${svPct.toFixed(2)}%`}
      </span>
    </div>
  );

  const zoomToggleOverlay = (
    <button
      type="button"
      className={`chart-overlay-btn ${zoomOpt ? 'is-active' : ''}`}
      aria-pressed={zoomOpt}
      onClick={() => setZoomOpt((z) => !z)}
      title={
        zoomOpt
          ? 'Torna alla vista intera (H/D da 0.45 a 2.0)'
          : 'Ingrandisci la regione dei minimi (0.82 ≤ H/D ≤ 1.12) per distinguere 0.924 e 1 come in Fig. 1.1 della tesi'
      }
    >
      {zoomOpt ? <ZoomOut size={12} aria-hidden="true" /> : <ZoomIn size={12} aria-hidden="true" />}
      <span>{zoomOpt ? 'Vista intera' : 'Zoom minimi'}</span>
    </button>
  );

  const yTicks = zoomOpt ? [1.0, 1.003, 1.006, 1.009, 1.012, 1.014] : [1.0, 1.1, 1.2, 1.3, 1.4];
  const xTicks = zoomOpt ? [0.82, 0.924, 1.0, 1.12] : [0.5, 1.0, 1.5, 2.0];

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideFigureCaption={hideFigureCaption}
      headerControls={headerControls}
      overlayTopLeft={zoomToggleOverlay}
      overlayProbe={geometryProbeOverlay}
      modalControls={modalControls}
      title={
        <>
          Ottimizzazione Geometrica <MathFormula latex="H/D" /> (<MathFormula latex="B^2" /> vs <MathFormula latex="S/V" />)
        </>
      }
      compact={compact}
      legendItems={[
        {
          label: (
            <>
              <MathFormula latex="B^2 / B^2_{\min}" /> (ottimo neutronico <MathFormula latex="H/D \approx 0.924" />)
            </>
          ),
          color: THEME.semantic.uranium,
        },
        {
          label: (
            <>
              <MathFormula latex="(S/V) / (S/V)_{\min}" /> (ottimo geometrico <MathFormula latex="H/D = 1" />)
            </>
          ),
          color: THEME.semantic.thorium,
          dashed: true,
        },
      ]}
      explanation={
        <span>
          A volume fissato (<MathFormula latex={`V = ${(volumeCm3 / 1e6).toFixed(2)}\\;\\mathrm{m}^3`} />), minimizzare il buckling <MathFormula latex="B^2" /> (<MathFormula latex="H/D \approx 0.924" />) massimizza la probabilità di non fuga <MathFormula latex="P_{\mathrm{NL}} = (1 + L^2 B^2)^{-1}" />. Clicca <strong>Zoom minimi</strong> o i preset ottimi per separare i due minimi come in Fig. 1.1 della tesi.
        </span>
      }
    >
      <svg
        ref={setSvgEl}
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          cursor: 'crosshair',
          touchAction: 'pan-y',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        role="img"
        aria-label="Confronto normalizzato tra rapporto superficie-volume S/V e buckling geometrico B² al variare del rapporto H/D"
        {...makeTouchProbeHandlers<number>({
          resolveValue: (e) => {
            const sx = getSvgX(e, W);
            const frac = (sx - pad.left) / plotW;
            return frac >= 0 && frac <= 1 ? hdMin + frac * (hdMax - hdMin) : null;
          },
          onChange: setHoverHd,
        })}
      >
        <defs>
          <clipPath id={`clipGeo-${uid}`}>
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
          <linearGradient id={`gradB2-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={THEME.semantic.uranium} stopOpacity="0.22" />
            <stop offset="100%" stopColor={THEME.semantic.uranium} stopOpacity="0.01" />
          </linearGradient>
          <filter id={`glow-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={CHART_PRESETS.line.glowStdDev} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {yTicks.map((v) => (
          <g key={v}>
            <line
              x1={pad.left}
              y1={yMapRaw(v)}
              x2={W - pad.right}
              y2={yMapRaw(v)}
              stroke={v === 1.0 ? CHART_PRESETS.grid.baselineStroke : CHART_PRESETS.grid.stroke}
              strokeDasharray={v === 1.0 ? undefined : CHART_PRESETS.grid.dash}
            />
            <text x={pad.left - 8} y={yMapRaw(v) + 4} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
              {zoomOpt ? v.toFixed(3) : v.toFixed(2)}
            </text>
          </g>
        ))}

        {xTicks.map((hd) => (
          <g key={hd}>
            <line
              x1={xMap(hd)}
              y1={pad.top}
              x2={xMap(hd)}
              y2={svgH - pad.bottom}
              stroke={
                zoomOpt && Math.abs(hd - 0.924) < 0.002
                  ? THEME.semantic.uranium
                  : zoomOpt && Math.abs(hd - 1.0) < 0.002
                    ? THEME.semantic.thorium
                    : CHART_PRESETS.grid.stroke
              }
              strokeOpacity={zoomOpt && (Math.abs(hd - 0.924) < 0.002 || Math.abs(hd - 1.0) < 0.002) ? 0.45 : CHART_PRESETS.grid.verticalOpacity}
              strokeDasharray={zoomOpt && (Math.abs(hd - 0.924) < 0.002 || Math.abs(hd - 1.0) < 0.002) ? '3 3' : undefined}
            />
            <text
              x={xMap(hd)}
              y={svgH - pad.bottom + 16}
              textAnchor="middle"
              fill={
                zoomOpt && Math.abs(hd - 0.924) < 0.002
                  ? THEME.semantic.uranium
                  : zoomOpt && Math.abs(hd - 1.0) < 0.002
                    ? THEME.semantic.thorium
                    : CHART_STYLE.colors.textMuted
              }
              fontSize={CHART_STYLE.fontSizes.tick}
              fontWeight={zoomOpt && (Math.abs(hd - 0.924) < 0.002 || Math.abs(hd - 1.0) < 0.002) ? 700 : 400}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              {hd === 0.924 ? '0.924' : zoomOpt ? hd.toFixed(2) : hd.toFixed(1)}
            </text>
          </g>
        ))}

        {/* Finestra tratteggiata cliccabile della regione ottima (0.82–1.12) in vista intera con invito visivo */}
        {!zoomOpt && (() => {
          const zx1 = xMap(0.82);
          const zx2 = xMap(1.12);
          const zMid = 0.5 * (zx1 + zx2);
          const zyTop = yMapRaw(1.032);
          const zyBot = yMapRaw(0.990);
          return (
            <g style={{ cursor: 'pointer' }} onClick={() => setZoomOpt(true)}>
              <title>Clicca per ingrandire la regione dei minimi (0.82 ≤ H/D ≤ 1.12)</title>
              <rect
                x={zx1}
                y={zyTop}
                width={zx2 - zx1}
                height={Math.max(14, zyBot - zyTop)}
                rx={5}
                fill="rgba(56, 189, 248, 0.07)"
                stroke="rgba(56, 189, 248, 0.52)"
                strokeWidth={1.15}
                strokeDasharray="3 3"
              />
              <line
                x1={zMid}
                y1={zyTop}
                x2={zMid}
                y2={zyTop - 16}
                stroke="rgba(56, 189, 248, 0.5)"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <rect
                x={zMid - 56}
                y={zyTop - 34}
                width={112}
                height={18}
                rx={9}
                fill="#0D192EEB"
                stroke="rgba(56, 189, 248, 0.52)"
                strokeWidth={0.95}
              />
              <text
                x={zMid}
                y={zyTop - 22}
                textAnchor="middle"
                fill="#7DD3FC"
                fontSize={CHART_STYLE.fontSizes.sub}
                fontWeight={600}
                fontFamily={CHART_STYLE.fonts.sans}
              >
                ⊕ Zoom minimi
              </text>
            </g>
          );
        })()}

        <g clipPath={`url(#clipGeo-${uid})`}>
          <path d={areaB2} fill={`url(#gradB2-${uid})`} />
          <path d={pathB2} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.line.primaryWidth} filter={`url(#glow-${uid})`} />
          <path d={pathB2} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />
          <path d={pathSV} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.line.secondaryWidth} strokeDasharray={CHART_PRESETS.line.secondaryDash} />
        </g>

        <circle cx={xMap(HD_OPT_B2)} cy={yMapRaw(1.0)} r={4.5} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={2.0} />
        <rect x={xMap(HD_OPT_SV) - 4.2} y={yMapRaw(1.0) - 4.2} width={8.4} height={8.4} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={1.9} />

        {/* Annotazioni chiare dei due minimi in modalità Zoom (coerenti con Fig. 1.1 della tesi) */}
        {zoomOpt && (() => {
          const b2AtSv = calc(HD_OPT_SV).b2 / b2Opt;
          const xB2 = xMap(HD_OPT_B2);
          const xSV = xMap(HD_OPT_SV);
          const yOne = yMapRaw(1.0);
          const yB2AtSv = yMapRaw(b2AtSv);
          const b2Label = 'Ottimo B²: 0.924';
          const b2BadgeW = 132;
          const b2BadgeY = yMapRaw(1.0088) - 10;
          const deltaB2AtSvPct = (b2AtSv - 1) * 100;
          const svLabel = `S/V min: 1.00 · ΔB² +${deltaB2AtSvPct.toFixed(2)}%`;
          const svBadgeW = 182;
          const svBadgeX = Math.min(W - pad.right - svBadgeW - 4, xSV + 12);
          const svBadgeY = Math.max(pad.top + 6, yB2AtSv - 9);
          return (
            <g>
              {/* Segmento verticale ΔB² = +0.27% in H/D = 1 */}
              <line x1={xSV} y1={yOne} x2={xSV} y2={yB2AtSv} stroke={THEME.semantic.uranium} strokeWidth={1.9} />
              <circle cx={xSV} cy={yB2AtSv} r={3.4} fill={THEME.semantic.uranium} stroke={CHART_STYLE.colors.bg} strokeWidth={1.1} />
              {/* Connettore pulito al badge S/V min */}
              <line x1={xSV + 4} y1={yB2AtSv} x2={svBadgeX} y2={svBadgeY + 10} stroke={`${THEME.semantic.thorium}88`} strokeWidth={1} strokeDasharray="2 2" />
              {/* Badge Ottimo B² */}
              <rect x={xB2 - b2BadgeW / 2} y={b2BadgeY} width={b2BadgeW} height={20} rx={5} fill="#080E1AF0" stroke={`${THEME.semantic.uranium}88`} strokeWidth={0.95} />
              <text x={xB2} y={b2BadgeY + 13.5} textAnchor="middle" fill={THEME.semantic.uranium} fontSize={CHART_STYLE.fontSizes.badge} fontWeight={700} fontFamily={CHART_STYLE.fonts.mono}>
                {b2Label}
              </text>
              {/* Badge Ottimo S/V + ΔB² (largo, mai tagliato) */}
              <rect x={svBadgeX} y={svBadgeY} width={svBadgeW} height={20} rx={5} fill="#080E1AF0" stroke={`${THEME.semantic.thorium}88`} strokeWidth={0.95} />
              <text x={svBadgeX + svBadgeW / 2} y={svBadgeY + 13.5} textAnchor="middle" fill={THEME.semantic.thorium} fontSize={CHART_STYLE.fontSizes.badge} fontWeight={700} fontFamily={CHART_STYLE.fonts.mono}>
                {svLabel}
              </text>
            </g>
          );
        })()}

        {curInRange && (
          <>
            <line
              x1={curX}
              y1={pad.top}
              x2={curX}
              y2={svgH - pad.bottom}
              stroke={CHART_PRESETS.crosshair.stroke}
              strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
              strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
              strokeOpacity={CHART_PRESETS.crosshair.strokeOpacity}
            />
            <g clipPath={`url(#clipGeo-${uid})`}>
              {curSVRel <= yMax && curSVRel >= yMin && (
                <>
                  <circle cx={curX} cy={yMapRaw(curSVRel)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={curX} cy={yMapRaw(curSVRel)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.thorium} />
                </>
              )}
              {curB2Rel <= yMax && curB2Rel >= yMin && (
                <>
                  <circle cx={curX} cy={yMapRaw(curB2Rel)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  <circle cx={curX} cy={yMapRaw(curB2Rel)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={curX} cy={yMapRaw(curB2Rel)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.uranium} />
                </>
              )}
            </g>
          </>
        )}

        <text x={CHART_PRESETS.axis.yTitleX} y={pad.top + plotH / 2} transform={`rotate(-90 ${CHART_PRESETS.axis.yTitleX} ${pad.top + plotH / 2})`} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Grandezza normalizzata al minimo [−]
        </text>
        <text x={pad.left + plotW / 2} y={svgH - 10} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Rapporto geometrico H / D (volume V = {(volumeCm3 / 1e6).toFixed(2)} m³)
        </text>
      </svg>
    </ChartShell>
  );
};

export interface ModerationCurvePoint {
  theta: number;
  k_inf: number;
  target_curve: number;
  k_eff: number;
  p?: number;
  f?: number;
  eta?: number;
  P_NL?: number;
}

/** 2. Grafico Cap. 2 & Virtual Lab: Curve k_inf(theta) vs K_T / P_NL(theta) o 4 Fattori (p, f, P_NL) con overlay U + Th */
export const ModerationChart: React.FC<{
  cycle: CycleType;
  curve: ModerationCurvePoint[];
  points: OperatingPoints | null;
  selectedBranch: 'theta_1' | 'theta_2';
  perturbation?: ThermalPerturbationResult | null;
  overlayCycle?: CycleType;
  overlayCurve?: ModerationCurvePoint[];
  overlayPoints?: OperatingPoints | null;
  overlayPerturbation?: ThermalPerturbationResult | null;
  figureLabel?: string;
  compact?: boolean;
  hideTitle?: boolean;
  hideFigureCaption?: boolean;
  hideExpandButton?: boolean;
  tall?: boolean;
  modalControls?: React.ReactNode;
  view?: 'kinf' | 'factors';
  onViewChange?: (view: 'kinf' | 'factors') => void;
  hideViewToggle?: boolean;
}> = ({
  cycle,
  curve,
  points,
  selectedBranch,
  perturbation,
  overlayCycle,
  overlayCurve,
  overlayPoints,
  overlayPerturbation,
  figureLabel="Grafico interattivo",
  compact = false,
  hideTitle = false,
  hideFigureCaption = false,
  hideExpandButton = false,
  tall = false,
  modalControls,
  view,
  onViewChange,
  hideViewToggle = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [hoverTheta, setHoverTheta] = useState<number | null>(null);
  const [internalChartView, setInternalChartView] = useState<'kinf' | 'factors'>('kinf');
  const [zoomPoint, setZoomPoint] = useState<boolean>(false);
  const [showFactorP, setShowFactorP] = useState<boolean>(!overlayCurve);
  const [showFactorF, setShowFactorF] = useState<boolean>(!overlayCurve);
  const [showFactorPNL, setShowFactorPNL] = useState<boolean>(false);
  const chartView = view ?? internalChartView;
  const setChartView = (next: 'kinf' | 'factors') => {
    if (onViewChange) onViewChange(next);
    else setInternalChartView(next);
  };
  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = useResponsiveSvgHeight(svgEl, W, tall ? 500 : H, 260, tall ? 540 : 440);
  const pad = { top: 56, right: 24, bottom: 44, left: 62 };
  const plotW = W - pad.left - pad.right;
  const plotH = svgH - pad.top - pad.bottom;

  const hasFactors = curve.length > 0 && curve[0].p !== undefined && curve[0].f !== undefined;
  const activeView = hasFactors ? chartView : 'kinf';
  const isZoomed = activeView === 'kinf' && zoomPoint && Boolean(points);

  // Calcola range X/Y pulito: vista intera più compatta (+37% amplificazione verticale e +16% orizzontale, assi ancorati)
  // oppure Zoom punto (4.5x) centrato su θ₁/θ₂ attivo, soglia K_T/P_NL e vettore ΔT = +20 °C
  const { logMin, logMax, yMin, yMax, yTicks, xTicks } = useMemo(() => {
    if (activeView === 'factors') {
      const maxTh2F = Math.max(points?.theta_2 ?? 0, overlayPoints?.theta_2 ?? 0);
      const wideF = maxTh2F > 480;
      return {
        logMin: Math.log10(0.7),
        logMax: Math.log10(wideF ? 1000 : 600),
        yMin: -0.04,
        yMax: 1.05,
        yTicks: [0.0, 0.2, 0.4, 0.6, 0.8, 1.0],
        xTicks: wideF ? [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000] : [1, 2, 5, 10, 20, 50, 100, 200, 500],
      };
    }

    if (isZoomed && points) {
      const focusTh = selectedBranch === 'theta_1' ? points.theta_1 : points.theta_2;
      const focusLog = Math.log10(Math.max(0.5, focusTh));
      let lMin = focusLog - 0.34;
      let lMax = focusLog + 0.34;

      if (overlayPoints) {
        const ovFocusTh = selectedBranch === 'theta_1' ? overlayPoints.theta_1 : overlayPoints.theta_2;
        const ovLog = Math.log10(Math.max(0.5, ovFocusTh));
        if (Math.abs(ovLog - focusLog) <= 0.85) {
          lMin = Math.min(lMin, ovLog - 0.22);
          lMax = Math.max(lMax, ovLog + 0.22);
        }
      }
      if (perturbation) {
        const pLog = Math.log10(Math.max(0.5, perturbation.theta_after));
        lMin = Math.min(lMin, pLog - 0.16);
        lMax = Math.max(lMax, pLog + 0.16);
      }
      if (overlayPerturbation) {
        const opLog = Math.log10(Math.max(0.5, overlayPerturbation.theta_after));
        if (Math.abs(opLog - focusLog) <= 0.9) {
          lMin = Math.min(lMin, opLog - 0.14);
          lMax = Math.max(lMax, opLog + 0.14);
        }
      }
      lMin = Math.max(Math.log10(0.5), lMin);
      lMax = Math.min(Math.log10(1000), lMax);
      if (lMax - lMin < 0.45) {
        const mid = 0.5 * (lMin + lMax);
        lMin = Math.max(Math.log10(0.5), mid - 0.24);
        lMax = Math.min(Math.log10(1000), mid + 0.24);
      }

      const focusPt = interpModerationAtTheta(curve, focusTh);
      const kRef = focusPt ? focusPt.target_curve : 1.05;
      let yLo = Math.max(0.65, Math.floor((kRef - 0.17) * 20) / 20);
      let yHi = Math.min(1.65, Math.ceil((kRef + 0.21) * 20) / 20);
      if (perturbation) {
        const pAfter = interpModerationAtTheta(curve, perturbation.theta_after);
        if (pAfter) {
          yLo = Math.min(yLo, Math.max(0.55, Math.floor((pAfter.k_inf - 0.06) * 20) / 20));
          yHi = Math.max(yHi, Math.min(1.85, Math.ceil((pAfter.k_inf + 0.06) * 20) / 20));
        }
      }
      const span = yHi - yLo;
      const step = span <= 0.38 ? 0.05 : span <= 0.72 ? 0.1 : 0.15;
      const yt: number[] = [];
      for (let v = Math.ceil(yLo / step) * step; v <= yHi + 1e-6; v += step) {
        yt.push(Number(v.toFixed(2)));
      }
      const candidates = [
        0.5, 0.7, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 300, 400,
        500, 700, 1000,
      ];
      const xt: number[] = [];
      let lastPx = -999;
      for (const th of candidates) {
        const lt = Math.log10(th);
        if (lt < lMin + 0.01 || lt > lMax - 0.01) continue;
        const px = pad.left + ((lt - lMin) / (lMax - lMin)) * plotW;
        if (px - lastPx >= 42) {
          xt.push(th);
          lastPx = px;
        }
      }
      return { logMin: lMin, logMax: lMax, yMin: yLo, yMax: yHi, yTicks: yt, xTicks: xt };
    }

    // Vista intera: range stretto e ancorato per vedere chiaramente variazioni di arricchimento e reattività
    const peakCurve = Math.max(
      curve.reduce((m, pt) => Math.max(m, pt.k_inf), 0),
      overlayCurve ? overlayCurve.reduce((m, pt) => Math.max(m, pt.k_inf), 0) : 0,
    );
    const highCeiling = peakCurve > 1.84;
    const maxTh2 = Math.max(points?.theta_2 ?? 0, overlayPoints?.theta_2 ?? 0);
    const needWideX = maxTh2 > 480;
    return {
      logMin: Math.log10(0.7),
      logMax: Math.log10(needWideX ? 1000 : 600),
      yMin: 0.65,
      yMax: highCeiling ? 2.1 : 1.9,
      yTicks: highCeiling ? [0.7, 0.9, 1.0, 1.2, 1.4, 1.6, 1.8, 2.0] : [0.7, 0.9, 1.0, 1.1, 1.3, 1.5, 1.7, 1.9],
      xTicks: needWideX ? [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000] : [1, 2, 5, 10, 20, 50, 100, 200, 500],
    };
  }, [activeView, isZoomed, points, overlayPoints, selectedBranch, perturbation, overlayPerturbation, curve, overlayCurve, plotW]);

  const xMap = (th: number) =>
    pad.left + ((Math.log10(Math.max(0.5, Math.min(1000, th))) - logMin) / (logMax - logMin)) * plotW;
  const yMapRaw = (y: number) => pad.top + (1 - (y - yMin) / (yMax - yMin)) * plotH;
  const yMap = (y: number) => pad.top + (1 - Math.max(0, Math.min(1, (y - yMin) / (yMax - yMin)))) * plotH;

  const cycleColor = cycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
  const cycleDash = cycle === 'U_Pu' ? undefined : CHART_PRESETS.line.secondaryDash;
  const ovColor = overlayCycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
  const ovDash = overlayCycle === 'U_Pu' ? undefined : CHART_PRESETS.line.secondaryDash;

  const staticPaths = useMemo(() => {
    const thLo = Math.pow(10, logMin);
    const thHi = Math.pow(10, logMax);
    const sliceToXBounds = (arr: ModerationCurvePoint[]): ModerationCurvePoint[] => {
      if (arr.length === 0) return arr;
      const out: ModerationCurvePoint[] = [];
      const firstPt = interpModerationAtTheta(arr, thLo);
      if (firstPt && arr[0].theta < thLo) out.push(firstPt);
      for (const pt of arr) {
        if (pt.theta >= thLo && pt.theta <= thHi) out.push(pt);
      }
      const lastPt = interpModerationAtTheta(arr, thHi);
      if (lastPt && arr[arr.length - 1].theta > thHi) out.push(lastPt);
      return out;
    };
    const buildClipped = (arr: ModerationCurvePoint[], getter: (pt: ModerationCurvePoint) => number) =>
      buildClippedPath(
        sliceToXBounds(arr).map((p) => ({ x: xMap(p.theta), y: yMapRaw(getter(p)) })),
        pad.top,
        svgH - pad.bottom,
      ).d;
    return {
      pathKinf: buildClipped(curve, (p) => p.k_inf),
      pathTarget: buildClipped(curve, (p) => p.target_curve),
      pathOverlay: overlayCurve ? buildClipped(overlayCurve, (p) => p.k_inf) : null,
      pathOverlayTarget: overlayCurve ? buildClipped(overlayCurve, (p) => p.target_curve) : null,
      pathP: activeView === 'factors' ? buildClipped(curve, (pt) => pt.p ?? 0) : '',
      pathF: activeView === 'factors' ? buildClipped(curve, (pt) => pt.f ?? 0) : '',
      pathPNL: activeView === 'factors' ? buildClipped(curve, (pt) => pt.P_NL ?? 1) : '',
      pathPF: activeView === 'factors' ? buildClipped(curve, (pt) => (pt.p ?? 0) * (pt.f ?? 0)) : '',
      pathOvP: activeView === 'factors' && overlayCurve ? buildClipped(overlayCurve, (pt) => pt.p ?? 0) : null,
      pathOvF: activeView === 'factors' && overlayCurve ? buildClipped(overlayCurve, (pt) => pt.f ?? 0) : null,
      pathOvPF:
        activeView === 'factors' && overlayCurve
          ? buildClipped(overlayCurve, (pt) => (pt.p ?? 0) * (pt.f ?? 0))
          : null,
      p1: points ? interpModerationAtTheta(curve, points.theta_1) : null,
      p2: points ? interpModerationAtTheta(curve, points.theta_2) : null,
      ovP1: overlayPoints && overlayCurve ? interpModerationAtTheta(overlayCurve, overlayPoints.theta_1) : null,
      ovP2: overlayPoints && overlayCurve ? interpModerationAtTheta(overlayCurve, overlayPoints.theta_2) : null,
    };
  }, [curve, overlayCurve, points, overlayPoints, activeView, svgH, logMin, logMax, yMin, yMax]);

  const {
    pathKinf,
    pathTarget,
    pathOverlay,
    pathOverlayTarget,
    pathP,
    pathF,
    pathPNL,
    pathPF,
    pathOvP,
    pathOvF,
    pathOvPF,
    p1,
    p2,
    ovP1,
    ovP2,
  } = staticPaths;

  const peakX = points ? xMap(points.theta_peak) : null;

  const hoverPt = hoverTheta !== null && curve.length > 0 ? interpModerationAtTheta(curve, hoverTheta) : null;
  const hoverOvPt =
    hoverTheta !== null && overlayCurve && overlayCurve.length > 0
      ? interpModerationAtTheta(overlayCurve, hoverTheta)
      : null;

  const probePt = hoverPt ?? (selectedBranch === 'theta_1' ? p1 : p2) ?? p1 ?? curve[0] ?? null;
  const probeLabel = hoverPt !== null ? 'sonda' : selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂';
  const probeThetaDisplay =
    hoverPt !== null
      ? hoverPt.theta
      : points
        ? selectedBranch === 'theta_1'
          ? points.theta_1
          : points.theta_2
        : probePt?.theta ?? 0;
  // In hover (o senza punto operativo duale) valuta sempre U e Th allo stesso theta
  const probeOvAtSameTheta =
    hoverPt !== null
      ? hoverOvPt
      : overlayCurve && overlayCurve.length > 0 && probePt
        ? interpModerationAtTheta(overlayCurve, probeThetaDisplay)
        : null;
  const showDualOpSummary =
    hoverPt === null &&
    activeView === 'kinf' &&
    Boolean(overlayCurve) &&
    Boolean(points) &&
    Boolean(overlayPoints);

  // Calcolo posizioni anti-collisione per le etichette θ₁ (U), θ₁ (Th) e θ₂
  const opLabels = useMemo(() => {
    const minY = pad.top + 22;
    const maxY = svgH - pad.bottom - 10;
    const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
    const isOverlay = Boolean(overlayCurve);

    const p1Pos =
      points && p1
        ? (() => {
            const px = xMap(points.theta_1);
            const py = yMap(p1.target_curve);
            // Zona libera sotto la linea di soglia K_T/P_NL a destra del punto θ₁
            const placeLeft = W - pad.right - px < 110;
            return {
              px,
              py,
              lx: placeLeft ? px - 11 : px + 11,
              ly: clampY(py + 19),
              anchor: placeLeft ? ('end' as const) : ('start' as const),
            };
          })()
        : null;

    const ovP1Pos =
      overlayPoints && ovP1
        ? (() => {
            const px = xMap(overlayPoints.theta_1);
            const py = yMap(ovP1.target_curve);
            const placeLeft = px - pad.left >= 88;
            return {
              px,
              py,
              lx: placeLeft ? px - 10 : px + 10,
              ly: clampY(placeLeft ? py - 12 : py + 19),
              anchor: placeLeft ? ('end' as const) : ('start' as const),
            };
          })()
        : null;

    const p2Pos =
      points && p2
        ? (() => {
            const px = xMap(points.theta_2);
            const py = yMap(p2.target_curve);
            const ovRightOfPrimary = Boolean(isOverlay && overlayPoints && overlayPoints.theta_2 >= points.theta_2);
            const placeLeft = ovRightOfPrimary || W - pad.right - px < (isOverlay ? 104 : 84);
            return {
              px,
              py,
              lx: placeLeft ? px - 11 : px + 11,
              ly: clampY(ovRightOfPrimary ? py + 19 : placeLeft ? py + 19 : py - 11),
              anchor: placeLeft ? ('end' as const) : ('start' as const),
            };
          })()
        : null;

    const ovP2Pos =
      isOverlay && overlayPoints && ovP2
        ? (() => {
            const px = xMap(overlayPoints.theta_2);
            const py = yMap(ovP2.target_curve);
            const placeLeft = W - pad.right - px < 104;
            return {
              px,
              py,
              lx: placeLeft ? px - 10 : px + 10,
              ly: clampY(placeLeft ? py - 12 : py - 11),
              anchor: placeLeft ? ('end' as const) : ('start' as const),
            };
          })()
        : null;

    // Anti-collisione θ₁ primario vs θ₁ overlay:
    // sinistra (tipicamente θ₁ Th) a sinistra/alto, destra (tipicamente θ₁ U) sotto-destra nella zona libera sotto la soglia
    if (p1Pos && ovP1Pos) {
      const leftNode = p1Pos.px <= ovP1Pos.px ? p1Pos : ovP1Pos;
      const rightNode = p1Pos.px <= ovP1Pos.px ? ovP1Pos : p1Pos;
      if (leftNode.px - pad.left >= 84) {
        leftNode.anchor = 'end';
        leftNode.lx = leftNode.px - 10;
        leftNode.ly = clampY(leftNode.py - 12);
      } else {
        leftNode.anchor = 'start';
        leftNode.lx = leftNode.px + 10;
        leftNode.ly = clampY(leftNode.py - 14);
      }
      if (W - pad.right - rightNode.px >= 106) {
        rightNode.anchor = 'start';
        rightNode.lx = rightNode.px + 11;
        rightNode.ly = clampY(rightNode.py + 19);
      } else {
        rightNode.anchor = 'end';
        rightNode.lx = rightNode.px - 11;
        rightNode.ly = clampY(rightNode.py + 19);
      }
      if (leftNode.anchor === rightNode.anchor && Math.abs(leftNode.ly - rightNode.ly) < 22) {
        rightNode.ly = clampY(leftNode.ly + 22);
      }
    }

    // Sfalsa θ₂ rispetto a θ₁ (e θ₁ overlay) quando i due badge rischiano di toccarsi
    if (p2Pos && p1Pos) {
      const dx12 = Math.abs(p2Pos.px - p1Pos.px);
      const facingInside = p1Pos.anchor === 'start' && p2Pos.anchor === 'end';
      if (facingInside && dx12 < 230 && Math.abs(p2Pos.ly - p1Pos.ly) < 20) {
        // Stagger verticale pulito dentro l'arco: θ₁(U) subito sotto la soglia, θ₂(U) una riga più in basso
        p2Pos.ly = clampY(p1Pos.ly + 20);
      } else if (dx12 < 120) {
        if (p1Pos.px - pad.left >= 84 && W - pad.right - p2Pos.px >= 84) {
          p1Pos.anchor = 'end';
          p1Pos.lx = p1Pos.px - 11;
          p2Pos.anchor = 'start';
          p2Pos.lx = p2Pos.px + 11;
        } else if (Math.abs(p2Pos.ly - p1Pos.ly) < 22) {
          p2Pos.ly = clampY(p1Pos.ly - 22 >= minY ? p1Pos.ly - 22 : p1Pos.ly + 22);
        }
      }
    }
    if (p2Pos && ovP1Pos && Math.abs(p2Pos.px - ovP1Pos.px) < 115 && Math.abs(p2Pos.ly - ovP1Pos.ly) < 22) {
      p2Pos.ly = clampY(ovP1Pos.ly - 22 >= minY ? ovP1Pos.ly - 22 : ovP1Pos.ly + 22);
    }
    if (p2Pos && ovP2Pos && p2Pos.anchor === ovP2Pos.anchor && Math.abs(p2Pos.ly - ovP2Pos.ly) < 22) {
      ovP2Pos.ly = clampY(p2Pos.ly - 22 >= minY ? p2Pos.ly - 22 : p2Pos.ly + 22);
    }

    return { p1Pos, ovP1Pos, p2Pos, ovP2Pos };
  }, [points, p1, p2, overlayPoints, ovP1, ovP2, overlayCurve, svgH, logMin, logMax, yMin, yMax]);

  const moderationProbeBar = probePt ? (
    <div className="chart-probe-bar is-overlay mono" role="status" aria-live="polite" data-probe-bar="moderation">
      {showDualOpSummary && points && overlayPoints ? (
        <>
          <span style={{ color: cycleColor, fontWeight: 700 }}>
            {selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂'}({cycle === 'U_Pu' ? 'U' : 'Th'}) ={' '}
            {(selectedBranch === 'theta_1' ? points.theta_1 : points.theta_2).toFixed(2)}
          </span>
          <span className="probe-sep">·</span>
          <span style={{ color: ovColor, fontWeight: 700 }}>
            {selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂'}({overlayCycle === 'U_Pu' ? 'U' : 'Th'}) ={' '}
            {(selectedBranch === 'theta_1' ? overlayPoints.theta_1 : overlayPoints.theta_2).toFixed(2)}
          </span>
          <span className="probe-sep">·</span>
          <span style={{ color: THEME.semantic.boron, fontWeight: 700 }}>
            Soglia: {probePt.target_curve.toFixed(3)}
          </span>
        </>
      ) : activeView === 'factors' && hoverPt === null && overlayCurve && ovP1 ? (() => {
        const ovRef = (selectedBranch === 'theta_1' ? ovP1 : ovP2) ?? ovP1;
        const brTag = selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂';
        const pTag = cycle === 'U_Pu' ? 'U' : 'Th';
        const oTag = overlayCycle === 'U_Pu' ? 'U' : 'Th';
        return (
          <>
            <span style={{ color: cycleColor, fontWeight: 700 }}>
              {pTag}({brTag}): p={(probePt.p ?? 0).toFixed(3)} f={(probePt.f ?? 0).toFixed(3)} p·f={((probePt.p ?? 0) * (probePt.f ?? 0)).toFixed(3)}
            </span>
            <span className="probe-sep">·</span>
            <span style={{ color: ovColor, fontWeight: 700 }}>
              {oTag}({brTag}): p={(ovRef.p ?? 0).toFixed(3)} f={(ovRef.f ?? 0).toFixed(3)} p·f={((ovRef.p ?? 0) * (ovRef.f ?? 0)).toFixed(3)}
            </span>
          </>
        );
      })() : (
        <>
          <span className="probe-time">
            θ = {probeThetaDisplay.toFixed(2)}
            {hoverPt === null && (
              <>
                {' '}
                <span className="probe-tag">{probeLabel}</span>
              </>
            )}
          </span>
          <span className="probe-sep">·</span>
          {activeView === 'factors' ? (
            overlayCurve && probeOvAtSameTheta ? (
              <>
                <span style={{ color: cycleColor, fontWeight: 700 }}>
                  {cycle === 'U_Pu' ? 'U' : 'Th'}: p={(probePt.p ?? 0).toFixed(3)} f={(probePt.f ?? 0).toFixed(3)} p·f={((probePt.p ?? 0) * (probePt.f ?? 0)).toFixed(3)}
                </span>
                <span className="probe-sep">·</span>
                <span style={{ color: ovColor, fontWeight: 700 }}>
                  {overlayCycle === 'U_Pu' ? 'U' : 'Th'}: p={(probeOvAtSameTheta.p ?? 0).toFixed(3)} f={(probeOvAtSameTheta.f ?? 0).toFixed(3)} p·f={((probeOvAtSameTheta.p ?? 0) * (probeOvAtSameTheta.f ?? 0)).toFixed(3)}
                </span>
              </>
            ) : (
              <>
                <span style={{ color: THEME.semantic.boron, fontWeight: 700 }}>
                  p = {(probePt.p ?? 0).toFixed(3)}
                </span>
                <span className="probe-sep">·</span>
                <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
                  f = {(probePt.f ?? 0).toFixed(3)}
                </span>
                <span className="probe-sep">·</span>
                <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
                  p·f = {((probePt.p ?? 0) * (probePt.f ?? 0)).toFixed(3)}
                </span>
                <span className="probe-sep">·</span>
                <span style={{ color: THEME.semantic.safe, fontWeight: 700 }}>
                  P<sub>NL</sub> = {(probePt.P_NL ?? 1).toFixed(4)}
                </span>
              </>
            )
          ) : (
            <>
              <span style={{ color: cycleColor, fontWeight: 700 }}>
                k<sub>∞</sub>({cycle === 'U_Pu' ? 'U' : 'Th'}): {probePt.k_inf.toFixed(3)}
              </span>
              {probeOvAtSameTheta && (
                <>
                  <span className="probe-sep">·</span>
                  <span style={{ color: ovColor, fontWeight: 700 }}>
                    k<sub>∞</sub>({overlayCycle === 'U_Pu' ? 'U' : 'Th'}): {probeOvAtSameTheta.k_inf.toFixed(3)}
                  </span>
                </>
              )}
              <span className="probe-sep">·</span>
              <span style={{ color: THEME.semantic.boron, fontWeight: 700 }}>
                Soglia: {probePt.target_curve.toFixed(3)}
              </span>
            </>
          )}
        </>
      )}
    </div>
  ) : undefined;

  const legendItems: LegendItem[] =
    activeView === 'factors'
      ? overlayCurve
        ? [
            {
              label: <MathFormula latex="p(\theta)" />,
              color: THEME.semantic.boron,
              active: showFactorP,
              onClick: () => setShowFactorP((v) => !v),
              title: 'Mostra/nascondi p(θ): probabilità di sfuggire alle catture risonanti del fertile durante il rallentamento',
            },
            {
              label: <MathFormula latex="f(\theta)" />,
              color: THEME.semantic.sky,
              active: showFactorF,
              onClick: () => setShowFactorF((v) => !v),
              title: 'Mostra/nascondi f(θ): fattore di utilizzazione termica (assorbimenti nel combustibile / assorbimenti totali)',
            },
            {
              label: (
                <>
                  <MathFormula latex="p\cdot f" /> (U)
                </>
              ),
              color: THEME.semantic.uranium,
              title: 'Prodotto p(θ)·f(θ) Uranio: fissa il picco di moltiplicazione',
            },
            {
              label: (
                <>
                  <MathFormula latex="p\cdot f" /> (Th)
                </>
              ),
              color: THEME.semantic.thorium,
              dashed: true,
              title: 'Prodotto p(θ)·f(θ) Torio',
            },
            {
              label: <MathFormula latex="P_{\mathrm{NL}}" />,
              color: THEME.semantic.safe,
              dashed: true,
              active: showFactorPNL,
              onClick: () => setShowFactorPNL((v) => !v),
              title: 'Mostra/nascondi probabilità di non fuga dal nocciolo finito (~99.95% a 33.85 m³)',
            },
          ]
        : [
            {
              label: <MathFormula latex="p(\theta)" />,
              color: THEME.semantic.boron,
              active: showFactorP,
              onClick: () => setShowFactorP((v) => !v),
              title: 'Mostra/nascondi p(θ): probabilità di sfuggire alle risonanze',
            },
            {
              label: <MathFormula latex="f(\theta)" />,
              color: THEME.semantic.uranium,
              active: showFactorF,
              onClick: () => setShowFactorF((v) => !v),
              title: 'Mostra/nascondi f(θ): fattore di utilizzazione termica',
            },
            {
              label: <MathFormula latex="P_{\mathrm{NL}}(\theta)" />,
              color: THEME.semantic.safe,
              dashed: true,
              active: showFactorPNL,
              onClick: () => setShowFactorPNL((v) => !v),
              title: 'Mostra/nascondi probabilità di non fuga dal nocciolo finito (~99.95%)',
            },
            {
              label: <MathFormula latex="p(\theta)\cdot f(\theta)" />,
              color: THEME.semantic.thorium,
              title: 'Prodotto p(θ)·f(θ): curva risultante che fissa il massimo di reattività',
            },
          ]
      : [
          {
            label: (
              <>
                <MathFormula latex="k_\infty(\theta)" /> {cycle === 'U_Pu' ? 'Uranio' : 'Torio'}
              </>
            ),
            color: cycleColor,
            dashed: cycle !== 'U_Pu',
          },
          ...(overlayCurve
            ? [
                {
                  label: (
                    <>
                      <MathFormula latex="k_\infty(\theta)" /> {overlayCycle === 'U_Pu' ? 'Uranio' : 'Torio'}
                    </>
                  ),
                  color: ovColor,
                  dashed: overlayCycle !== 'U_Pu',
                },
              ]
            : []),
          {
            label: (
              <>
                Soglia <MathFormula latex="K_T / P_{\mathrm{NL}}(\theta)" />
              </>
            ),
            color: THEME.semantic.boron,
            dashed: true,
          },
        ];

  const headerControls =
    hasFactors && !hideViewToggle ? (
      <SegmentedControl<'kinf' | 'factors'>
        ariaLabel="Vista curva di moderazione"
        value={activeView}
        onChange={setChartView}
        options={[
          { value: 'kinf', label: <span className="chem-sub">k<sub>∞</sub>(θ)</span> },
          { value: 'factors', label: '4 Fattori' },
        ]}
      />
    ) : undefined;

  const zoomPointOverlay =
    activeView === 'kinf' && points ? (
      <button
        type="button"
        className={`chart-overlay-btn ${isZoomed ? 'is-active' : ''}`}
        aria-pressed={isZoomed}
        onClick={() => setZoomPoint((z) => !z)}
        title={
          isZoomed
            ? 'Torna alla vista intera della curva di moderazione'
            : `Ingrandisci attorno al punto operativo ${selectedBranch === 'theta_1' ? 'θ₁' : 'θ₂'} per osservare variazioni di reattività, arricchimento e ΔT`
        }
      >
        {isZoomed ? <ZoomOut size={12} aria-hidden="true" /> : <ZoomIn size={12} aria-hidden="true" />}
        <span>{isZoomed ? 'Vista intera' : selectedBranch === 'theta_1' ? 'Zoom θ₁' : 'Zoom θ₂'}</span>
      </button>
    ) : undefined;

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideTitle={hideTitle}
      hideFigureCaption={hideFigureCaption}
      hideExpandButton={hideExpandButton}
      headerControls={headerControls}
      overlayTopLeft={zoomPointOverlay}
      overlayProbe={moderationProbeBar}
      modalControls={modalControls}
      title={
        activeView === 'factors' ? (
          <>
            Fattori della Formula Critica (<MathFormula latex="p, f, P_{\mathrm{NL}}" />)
          </>
        ) : (
          <>
            Criticità &amp; Moderazione <MathFormula latex="k_\infty(\theta)" />
            {overlayCurve ? ' (Sovrapposizione U + Th)' : ''}
          </>
        )
      }
      compact={compact}
      legendItems={legendItems}
      explanation={
        activeView === 'factors' ? (
          <span>
            Al crescere di <MathFormula latex="\theta" />, cresce <MathFormula latex="p(\theta)" /> (meno catture in risonanza) ma cala <MathFormula latex="f(\theta)" /> (più assorbimento dell&apos;acqua); il prodotto <MathFormula latex="p\cdot f" /> fissa il picco.
          </span>
        ) : (
          <span>
            Le intersezioni con <MathFormula latex="K_T / P_{\mathrm{NL}}(\theta)" /> fissano <MathFormula latex="\theta_1" /> (sotto-moderato, stabile a <MathFormula latex="\Delta T\uparrow" />) e <MathFormula latex="\theta_2" /> (sovra-moderato, instabile).
          </span>
        )
      }
    >
      <svg
        ref={setSvgEl}
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          cursor: 'crosshair',
          touchAction: 'pan-y',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        role="img"
        aria-label={
          activeView === 'factors'
            ? 'Grafico dei quattro fattori p(θ), f(θ), p·f e P_NL(θ) al variare del rapporto di moderazione θ'
            : `Grafico di criticità k_inf(θ) e K_T/P_NL(θ)${overlayCurve ? ' con confronto sovrapposto Uranio e Torio' : ''}`
        }
        {...makeTouchProbeHandlers<number>({
          resolveValue: (e) => {
            const sx = getSvgX(e, W);
            const frac = (sx - pad.left) / plotW;
            return frac >= 0 && frac <= 1 ? Math.pow(10, logMin + frac * (logMax - logMin)) : null;
          },
          onChange: setHoverTheta,
        })}
      >
        <defs>
          <clipPath id={`plotClip-${uid}`}>
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
          <filter id={`glowM-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={CHART_PRESETS.line.glowStdDev} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {peakX !== null && (() => {
          const clampedPeakX = Math.max(pad.left, Math.min(W - pad.right, peakX));
          const topDataY = pad.top;
          const bandLabelY = pad.top - 7;
          const leftSpan = clampedPeakX - pad.left;
          const rightSpan = W - pad.right - clampedPeakX;
          const leftText =
            leftSpan >= 146
              ? '← Sotto-moderata (stabile)'
              : leftSpan >= 104
                ? '← Sotto-mod. (stab.)'
                : '← Stabile';
          const rightText =
            rightSpan >= 156
              ? 'Sovra-moderata (instabile) →'
              : rightSpan >= 112
                ? 'Sovra-mod. (instab.) →'
                : 'Instabile →';
          const leftX = leftSpan >= 158 ? pad.left + leftSpan / 2 : pad.left + 6;
          const leftAnchor: 'start' | 'middle' = leftSpan >= 158 ? 'middle' : 'start';
          const rightX = rightSpan >= 168 ? clampedPeakX + rightSpan / 2 : W - pad.right - 6;
          const rightAnchor: 'end' | 'middle' = rightSpan >= 168 ? 'middle' : 'end';
          return (
            <>
              <rect
                x={pad.left}
                y={topDataY}
                width={Math.max(0, leftSpan)}
                height={Math.max(0, svgH - pad.bottom - topDataY)}
                fill={CHART_PRESETS.colors.underModFill}
              />
              {peakX > pad.left + 2 && peakX < W - pad.right - 2 && (
                <line x1={peakX} y1={topDataY} x2={peakX} y2={svgH - pad.bottom} stroke={CHART_PRESETS.grid.baselineStroke} strokeDasharray="4 4" />
              )}
              {leftSpan >= 58 && (
                <text
                  x={leftX}
                  y={bandLabelY}
                  textAnchor={leftAnchor}
                  fill={THEME.semantic.safe}
                  fontSize={CHART_STYLE.fontSizes.badge}
                  fontWeight={600}
                  fontFamily={CHART_STYLE.fonts.sans}
                >
                  {leftText}
                </text>
              )}
              {rightSpan >= 68 && (
                <text
                  x={rightX}
                  y={bandLabelY}
                  textAnchor={rightAnchor}
                  fill={THEME.semantic.alert}
                  fontSize={CHART_STYLE.fontSizes.badge}
                  fontWeight={600}
                  fontFamily={CHART_STYLE.fonts.sans}
                >
                  {rightText}
                </text>
              )}
            </>
          );
        })()}

        {yTicks.map((y) => (
          <g key={y}>
            <line
              x1={pad.left}
              y1={yMap(y)}
              x2={W - pad.right}
              y2={yMap(y)}
              stroke={Math.abs(y - 1.0) < 1e-6 ? CHART_PRESETS.grid.baselineStroke : CHART_PRESETS.grid.stroke}
              strokeDasharray={Math.abs(y - 1.0) < 1e-6 ? undefined : CHART_PRESETS.grid.dash}
            />
            <text x={pad.left - 11} y={yMap(y) + 4} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
              {isZoomed ? y.toFixed(2) : y.toFixed(1)}
            </text>
          </g>
        ))}

        {xTicks.map((th) => (
          <g key={th}>
            <line x1={xMap(th)} y1={pad.top} x2={xMap(th)} y2={svgH - pad.bottom} stroke={CHART_PRESETS.grid.stroke} strokeOpacity={CHART_PRESETS.grid.verticalOpacity} />
            <text x={xMap(th)} y={svgH - pad.bottom + 16} textAnchor="middle" fill={CHART_STYLE.colors.textMuted} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
              {th}
            </text>
          </g>
        ))}

        {activeView === 'factors' ? (
          <>
            <g clipPath={`url(#plotClip-${uid})`}>
              {showFactorPNL && (
                <path d={pathPNL} fill="none" stroke={THEME.semantic.safe} strokeWidth={CHART_PRESETS.line.referenceWidth} strokeDasharray={CHART_PRESETS.line.referenceDash} />
              )}
              {showFactorP && (
                <path d={pathP} fill="none" stroke={THEME.semantic.boron} strokeWidth={overlayCurve ? 1.8 : 2.2} strokeOpacity={overlayCurve ? 0.85 : 1} />
              )}
              {showFactorF && (
                <path d={pathF} fill="none" stroke={overlayCurve ? THEME.semantic.sky : THEME.semantic.uranium} strokeWidth={overlayCurve ? 1.8 : 2.2} strokeOpacity={overlayCurve ? 0.85 : 1} />
              )}
              {showFactorP && pathOvP && (
                <path d={pathOvP} fill="none" stroke={THEME.semantic.boron} strokeWidth={1.6} strokeOpacity={0.62} strokeDasharray="5 4" />
              )}
              {showFactorF && pathOvF && (
                <path d={pathOvF} fill="none" stroke={THEME.semantic.sky} strokeWidth={1.6} strokeOpacity={0.62} strokeDasharray="5 4" />
              )}
              <path
                d={pathPF}
                fill="none"
                stroke={overlayCurve ? cycleColor : THEME.semantic.thorium}
                strokeWidth={CHART_PRESETS.line.primaryWidth}
                strokeDasharray={overlayCurve && cycle === 'Th_U' ? CHART_PRESETS.line.secondaryDash : undefined}
                filter={`url(#glowM-${uid})`}
              />
              {pathOvPF && (
                <path
                  d={pathOvPF}
                  fill="none"
                  stroke={ovColor}
                  strokeWidth={CHART_PRESETS.line.secondaryWidth}
                  strokeDasharray={overlayCycle === 'Th_U' ? CHART_PRESETS.line.secondaryDash : undefined}
                  filter={`url(#glowM-${uid})`}
                />
              )}
            </g>

            {points && p1 && (() => {
              const px = xMap(points.theta_1);
              const py = yMap((p1.p ?? 0) * (p1.f ?? 0));
              const placeRight = overlayCurve ? cycle === 'U_Pu' : px - pad.left < 78;
              const pfColor = overlayCurve ? cycleColor : THEME.semantic.thorium;
              const pTag = cycle === 'U_Pu' ? 'U' : 'Th';
              return (
                <g>
                  <line x1={px} y1={yMap(1.0)} x2={px} y2={svgH - pad.bottom} stroke={pfColor} strokeWidth={1.2} strokeDasharray="3 3" strokeOpacity={0.55} />
                  <circle cx={px} cy={py} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={pfColor} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={px} cy={py} r={CHART_PRESETS.marker.innerR} fill={pfColor} />
                  <text
                    x={placeRight ? px + 10 : px - 10}
                    y={overlayCurve && cycle === 'U_Pu' ? py + 15 : py - 7}
                    textAnchor={placeRight ? 'start' : 'end'}
                    fill={overlayCurve ? pfColor : CHART_STYLE.colors.textPrimary}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                    paintOrder="stroke"
                    stroke={CHART_STYLE.colors.bg}
                    strokeWidth={3.5}
                    strokeLinejoin="round"
                  >
                    θ<tspan dy="2.5" fontSize={CHART_STYLE.fontSizes.sub}>1</tspan><tspan dy="-2.5">{overlayCurve ? ` (${pTag})` : ''} = {points.theta_1.toFixed(2)}</tspan>
                  </text>
                </g>
              );
            })()}

            {overlayCurve && overlayPoints && ovP1 && (() => {
              const px = xMap(overlayPoints.theta_1);
              const py = yMap((ovP1.p ?? 0) * (ovP1.f ?? 0));
              const placeRight = overlayCycle === 'U_Pu' ? true : px - pad.left < 88;
              const oTag = overlayCycle === 'U_Pu' ? 'U' : 'Th';
              return (
                <g>
                  <line x1={px} y1={yMap(1.0)} x2={px} y2={svgH - pad.bottom} stroke={ovColor} strokeWidth={1.2} strokeDasharray="3 3" strokeOpacity={0.45} />
                  <circle cx={px} cy={py} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={ovColor} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={px} cy={py} r={CHART_PRESETS.marker.innerR} fill={ovColor} />
                  <text
                    x={placeRight ? px + 10 : px - 10}
                    y={overlayCycle === 'U_Pu' ? py + 15 : py - 8}
                    textAnchor={placeRight ? 'start' : 'end'}
                    fill={ovColor}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                    paintOrder="stroke"
                    stroke={CHART_STYLE.colors.bg}
                    strokeWidth={3.5}
                    strokeLinejoin="round"
                  >
                    θ<tspan dy="2.5" fontSize={CHART_STYLE.fontSizes.sub}>1</tspan><tspan dy="-2.5"> ({oTag}) = {overlayPoints.theta_1.toFixed(2)}</tspan>
                  </text>
                </g>
              );
            })()}

            {points && p2 && (() => {
              const px = xMap(points.theta_2);
              if (px > W - pad.right + 1) return null;
              const py = yMap((p2.p ?? 0) * (p2.f ?? 0));
              const placeLeft = W - pad.right - px < 84;
              const pTag = cycle === 'U_Pu' ? 'U' : 'Th';
              return (
                <g>
                  <line x1={px} y1={yMap(1.0)} x2={px} y2={svgH - pad.bottom} stroke={THEME.semantic.alert} strokeWidth={1.2} strokeDasharray="3 3" strokeOpacity={0.55} />
                  <polygon
                    points={`${px},${py - 5} ${px + 5},${py} ${px},${py + 5} ${px - 5},${py}`}
                    fill={CHART_STYLE.colors.bg}
                    stroke={THEME.semantic.alert}
                    strokeWidth={2.0}
                  />
                  <text
                    x={placeLeft ? px - 10 : px + 10}
                    y={py - 7}
                    textAnchor={placeLeft ? 'end' : 'start'}
                    fill={CHART_PRESETS.colors.alertText}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                    paintOrder="stroke"
                    stroke={CHART_STYLE.colors.bg}
                    strokeWidth={3.5}
                    strokeLinejoin="round"
                  >
                    θ<tspan dy="2.5" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan><tspan dy="-2.5">{overlayCurve ? ` (${pTag})` : ''} = {points.theta_2.toFixed(1)}</tspan>
                  </text>
                </g>
              );
            })()}

            {hoverPt && (() => {
              const hx = xMap(hoverPt.theta);
              const pf = (hoverPt.p ?? 0) * (hoverPt.f ?? 0);
              const pfCol = overlayCurve ? cycleColor : THEME.semantic.thorium;
              const ovPf = hoverOvPt ? (hoverOvPt.p ?? 0) * (hoverOvPt.f ?? 0) : null;
              return (
                <g>
                  <line
                    x1={hx}
                    y1={pad.top}
                    x2={hx}
                    y2={svgH - pad.bottom}
                    stroke={CHART_PRESETS.crosshair.stroke}
                    strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
                    strokeOpacity={CHART_PRESETS.crosshair.strokeOpacity}
                    strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
                  />
                  <g clipPath={`url(#plotClip-${uid})`}>
                    {showFactorP && (
                      <>
                        <circle cx={hx} cy={yMapRaw(hoverPt.p ?? 0)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.boron} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                        <circle cx={hx} cy={yMapRaw(hoverPt.p ?? 0)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.boron} />
                      </>
                    )}
                    {showFactorF && (
                      <>
                        <circle cx={hx} cy={yMapRaw(hoverPt.f ?? 0)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={overlayCurve ? THEME.semantic.sky : THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                        <circle cx={hx} cy={yMapRaw(hoverPt.f ?? 0)} r={CHART_PRESETS.marker.innerR} fill={overlayCurve ? THEME.semantic.sky : THEME.semantic.uranium} />
                      </>
                    )}
                    {showFactorPNL && (
                      <>
                        <circle cx={hx} cy={yMapRaw(hoverPt.P_NL ?? 1)} r={CHART_PRESETS.marker.outerR - 0.5} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.safe} strokeWidth={1.6} />
                        <circle cx={hx} cy={yMapRaw(hoverPt.P_NL ?? 1)} r={1.6} fill={THEME.semantic.safe} />
                      </>
                    )}
                    <circle cx={hx} cy={yMapRaw(pf)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={pfCol} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                    <circle cx={hx} cy={yMapRaw(pf)} r={CHART_PRESETS.marker.innerR} fill={pfCol} />
                    {ovPf !== null && (
                      <>
                        <circle cx={hx} cy={yMapRaw(ovPf)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={ovColor} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                        <circle cx={hx} cy={yMapRaw(ovPf)} r={CHART_PRESETS.marker.innerR} fill={ovColor} />
                      </>
                    )}
                  </g>
                </g>
              );
            })()}
          </>
        ) : (
          <>
            <g clipPath={`url(#plotClip-${uid})`}>
              <path d={pathTarget} fill="none" stroke={THEME.semantic.boron} strokeWidth={CHART_PRESETS.line.referenceWidth} strokeDasharray={CHART_PRESETS.line.referenceDash} />
              {pathOverlayTarget && (
                <path d={pathOverlayTarget} fill="none" stroke={CHART_PRESETS.colors.boronSoftStroke} strokeWidth={1.5} strokeOpacity={0.5} strokeDasharray="3 4" />
              )}

              <path d={pathKinf} fill="none" stroke={cycleColor} strokeWidth={CHART_PRESETS.line.primaryWidth} strokeDasharray={cycleDash} filter={`url(#glowM-${uid})`} />
              {cycle === 'U_Pu' && (
                <path d={pathKinf} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />
              )}

              {pathOverlay && (
                <>
                  <path d={pathOverlay} fill="none" stroke={ovColor} strokeWidth={CHART_PRESETS.line.secondaryWidth} strokeDasharray={ovDash} filter={`url(#glowM-${uid})`} />
                  {overlayCycle === 'U_Pu' && (
                    <path d={pathOverlay} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />
                  )}
                </>
              )}
            </g>

            {points && opLabels.p1Pos && opLabels.p1Pos.px >= pad.left - 2 && opLabels.p1Pos.px <= W - pad.right + 2 && (() => {
              const suffix = `${overlayCurve ? ` (${cycle === 'U_Pu' ? 'U' : 'Th'})` : ''} = ${points.theta_1.toFixed(2)}`;
              const badgeW = Math.max(58, (2 + suffix.length) * 6.3 + 10);
              const badgeX = opLabels.p1Pos.anchor === 'start' ? opLabels.p1Pos.lx - 5 : opLabels.p1Pos.lx - badgeW + 5;
              const isPerturbedHere = Boolean(perturbation && selectedBranch === 'theta_1');
              return (
                <g>
                  <line x1={opLabels.p1Pos.px} y1={opLabels.p1Pos.py} x2={opLabels.p1Pos.px} y2={svgH - pad.bottom} stroke={cycleColor} strokeWidth={1} strokeDasharray="3 3" strokeOpacity={0.25} />
                  {selectedBranch === 'theta_1' && !isPerturbedHere && (
                    <circle cx={opLabels.p1Pos.px} cy={opLabels.p1Pos.py} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={cycleColor} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  )}
                  <circle cx={opLabels.p1Pos.px} cy={opLabels.p1Pos.py} r={6.6} fill={CHART_STYLE.colors.bg} fillOpacity={0.85} />
                  <circle
                    cx={opLabels.p1Pos.px}
                    cy={opLabels.p1Pos.py}
                    r={CHART_PRESETS.marker.outerR}
                    fill={CHART_STYLE.colors.bg}
                    stroke={cycleColor}
                    strokeWidth={isPerturbedHere ? 1.8 : CHART_PRESETS.marker.strokeWidth}
                    strokeDasharray={isPerturbedHere ? '2.5 2' : undefined}
                    opacity={isPerturbedHere ? 0.85 : 1}
                  />
                  {!isPerturbedHere && <circle cx={opLabels.p1Pos.px} cy={opLabels.p1Pos.py} r={CHART_PRESETS.marker.innerR} fill={cycleColor} />}
                  <rect
                    x={badgeX}
                    y={opLabels.p1Pos.ly - 11.5}
                    width={badgeW}
                    height={16}
                    rx={4}
                    fill="#080E1AE6"
                    stroke={`${cycleColor}66`}
                    strokeWidth={0.85}
                  />
                  <text
                    x={opLabels.p1Pos.lx}
                    y={opLabels.p1Pos.ly}
                    textAnchor={opLabels.p1Pos.anchor}
                    fill={CHART_STYLE.colors.textPrimary}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                  >
                    θ<tspan dy="2.2" fontSize={CHART_STYLE.fontSizes.sub}>1</tspan><tspan dy="-2.2">{suffix}</tspan>
                  </text>
                </g>
              );
            })()}

            {overlayPoints && opLabels.ovP1Pos && opLabels.ovP1Pos.px >= pad.left - 2 && opLabels.ovP1Pos.px <= W - pad.right + 2 && (() => {
              const suffix = ` (${overlayCycle === 'U_Pu' ? 'U' : 'Th'}) = ${overlayPoints.theta_1.toFixed(2)}`;
              const badgeW = Math.max(66, (2 + suffix.length) * 6.3 + 10);
              const badgeX = opLabels.ovP1Pos.anchor === 'start' ? opLabels.ovP1Pos.lx - 5 : opLabels.ovP1Pos.lx - badgeW + 5;
              const isPerturbedHere = Boolean(overlayPerturbation && selectedBranch === 'theta_1');
              return (
                <g>
                  <line x1={opLabels.ovP1Pos.px} y1={opLabels.ovP1Pos.py} x2={opLabels.ovP1Pos.px} y2={svgH - pad.bottom} stroke={ovColor} strokeWidth={1} strokeDasharray="3 3" strokeOpacity={0.2} />
                  {selectedBranch === 'theta_1' && !isPerturbedHere && (
                    <circle cx={opLabels.ovP1Pos.px} cy={opLabels.ovP1Pos.py} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={ovColor} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={0.65} className="pulse-ring-svg" />
                  )}
                  <circle cx={opLabels.ovP1Pos.px} cy={opLabels.ovP1Pos.py} r={6.4} fill={CHART_STYLE.colors.bg} fillOpacity={0.85} />
                  <circle cx={opLabels.ovP1Pos.px} cy={opLabels.ovP1Pos.py} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={ovColor} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  {!isPerturbedHere && <circle cx={opLabels.ovP1Pos.px} cy={opLabels.ovP1Pos.py} r={CHART_PRESETS.marker.innerR} fill={ovColor} />}
                  <rect
                    x={badgeX}
                    y={opLabels.ovP1Pos.ly - 11.5}
                    width={badgeW}
                    height={16}
                    rx={4}
                    fill="#080E1AE6"
                    stroke={`${ovColor}66`}
                    strokeWidth={0.85}
                  />
                  <text
                    x={opLabels.ovP1Pos.lx}
                    y={opLabels.ovP1Pos.ly}
                    textAnchor={opLabels.ovP1Pos.anchor}
                    fill={ovColor}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                  >
                    θ<tspan dy="2.2" fontSize={CHART_STYLE.fontSizes.sub}>1</tspan><tspan dy="-2.2">{suffix}</tspan>
                  </text>
                </g>
              );
            })()}

            {overlayPoints && opLabels.ovP2Pos && opLabels.ovP2Pos.px >= pad.left - 2 && opLabels.ovP2Pos.px <= W - pad.right + 2 && (() => {
              const suffix = ` (${overlayCycle === 'U_Pu' ? 'U' : 'Th'}) = ${overlayPoints.theta_2.toFixed(1)}`;
              const badgeW = Math.max(66, (2 + suffix.length) * 6.3 + 10);
              const badgeX =
                opLabels.ovP2Pos.anchor === 'start' ? opLabels.ovP2Pos.lx - 5 : opLabels.ovP2Pos.lx - badgeW + 5;
              return (
                <g>
                  <line
                    x1={opLabels.ovP2Pos.px}
                    y1={opLabels.ovP2Pos.py}
                    x2={opLabels.ovP2Pos.px}
                    y2={svgH - pad.bottom}
                    stroke={ovColor}
                    strokeWidth={1}
                    strokeDasharray="3 3"
                    strokeOpacity={0.2}
                  />
                  <polygon
                    points={`${opLabels.ovP2Pos.px},${opLabels.ovP2Pos.py - 6.8} ${opLabels.ovP2Pos.px + 6.8},${opLabels.ovP2Pos.py} ${opLabels.ovP2Pos.px},${opLabels.ovP2Pos.py + 6.8} ${opLabels.ovP2Pos.px - 6.8},${opLabels.ovP2Pos.py}`}
                    fill={CHART_STYLE.colors.bg}
                    fillOpacity={0.85}
                  />
                  <polygon
                    points={`${opLabels.ovP2Pos.px},${opLabels.ovP2Pos.py - 4.8} ${opLabels.ovP2Pos.px + 4.8},${opLabels.ovP2Pos.py} ${opLabels.ovP2Pos.px},${opLabels.ovP2Pos.py + 4.8} ${opLabels.ovP2Pos.px - 4.8},${opLabels.ovP2Pos.py}`}
                    fill={CHART_STYLE.colors.bg}
                    stroke={ovColor}
                    strokeWidth={1.8}
                    opacity={0.95}
                  />
                  <rect
                    x={badgeX}
                    y={opLabels.ovP2Pos.ly - 11.5}
                    width={badgeW}
                    height={16}
                    rx={4}
                    fill="#080E1AE6"
                    stroke={`${ovColor}66`}
                    strokeWidth={0.85}
                  />
                  <text
                    x={opLabels.ovP2Pos.lx}
                    y={opLabels.ovP2Pos.ly}
                    textAnchor={opLabels.ovP2Pos.anchor}
                    fill={ovColor}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                  >
                    θ<tspan dy="2.2" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan><tspan dy="-2.2">{suffix}</tspan>
                  </text>
                </g>
              );
            })()}

            {points && opLabels.p2Pos && opLabels.p2Pos.px >= pad.left - 2 && opLabels.p2Pos.px <= W - pad.right + 2 && (() => {
              const suffix = `${overlayCurve ? ` (${cycle === 'U_Pu' ? 'U' : 'Th'})` : ''} = ${points.theta_2.toFixed(1)}`;
              const badgeW = Math.max(58, (2 + suffix.length) * 6.3 + 10);
              const badgeX = opLabels.p2Pos.anchor === 'start' ? opLabels.p2Pos.lx - 5 : opLabels.p2Pos.lx - badgeW + 5;
              const isPerturbedHere = Boolean(perturbation && selectedBranch === 'theta_2');
              return (
                <g>
                  <line x1={opLabels.p2Pos.px} y1={opLabels.p2Pos.py} x2={opLabels.p2Pos.px} y2={svgH - pad.bottom} stroke={THEME.semantic.alert} strokeWidth={1} strokeDasharray="3 3" strokeOpacity={0.25} />
                  {selectedBranch === 'theta_2' && !isPerturbedHere && (
                    <circle cx={opLabels.p2Pos.px} cy={opLabels.p2Pos.py} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.alert} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  )}
                  <polygon
                    points={`${opLabels.p2Pos.px},${opLabels.p2Pos.py - 7.4} ${opLabels.p2Pos.px + 7.4},${opLabels.p2Pos.py} ${opLabels.p2Pos.px},${opLabels.p2Pos.py + 7.4} ${opLabels.p2Pos.px - 7.4},${opLabels.p2Pos.py}`}
                    fill={CHART_STYLE.colors.bg}
                    fillOpacity={0.85}
                  />
                  <polygon
                    points={`${opLabels.p2Pos.px},${opLabels.p2Pos.py - 5.4} ${opLabels.p2Pos.px + 5.4},${opLabels.p2Pos.py} ${opLabels.p2Pos.px},${opLabels.p2Pos.py + 5.4} ${opLabels.p2Pos.px - 5.4},${opLabels.p2Pos.py}`}
                    fill={CHART_STYLE.colors.bg}
                    stroke={THEME.semantic.alert}
                    strokeWidth={2.0}
                    strokeDasharray={isPerturbedHere ? '2.5 2' : undefined}
                  />
                  {!isPerturbedHere && <circle cx={opLabels.p2Pos.px} cy={opLabels.p2Pos.py} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.alert} />}
                  <rect
                    x={badgeX}
                    y={opLabels.p2Pos.ly - 11.5}
                    width={badgeW}
                    height={16}
                    rx={4}
                    fill="#080E1AE6"
                    stroke={`${THEME.semantic.alert}66`}
                    strokeWidth={0.85}
                  />
                  <text
                    x={opLabels.p2Pos.lx}
                    y={opLabels.p2Pos.ly}
                    textAnchor={opLabels.p2Pos.anchor}
                    fill={CHART_PRESETS.colors.alertText}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                  >
                    θ<tspan dy="2.2" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan><tspan dy="-2.2">{suffix}</tspan>
                  </text>
                </g>
              );
            })()}

            {perturbation && curve.length > 0 && (() => {
              const ptBefore = interpModerationAtTheta(curve, perturbation.theta_before);
              const ptAfter = interpModerationAtTheta(curve, perturbation.theta_after);
              if (!ptBefore || !ptAfter) return null;
              const x1 = xMap(perturbation.theta_before);
              const y1 = yMapRaw(ptBefore.k_inf);
              const x2 = xMap(perturbation.theta_after);
              const y2 = yMapRaw(ptAfter.k_inf);
              const dx = x2 - x1;
              const dy = y2 - y1;
              const dist = Math.hypot(dx, dy);
              const col = perturbation.is_stable ? THEME.semantic.safe : THEME.semantic.alert;
              const ux = dist > 0.1 ? dx / dist : -1;
              const uy = dist > 0.1 ? dy / dist : 0;
              const nx = -uy;
              const ny = ux;
              const showSharpArrow = dist >= 16;
              const tipX = x2 - ux * 4.8;
              const tipY = y2 - uy * 4.8;
              const headLen = 7.2;
              const headHalfW = 3.4;
              const baseX = tipX - ux * headLen;
              const baseY = tipY - uy * headLen;
              const dirGlyph = dy > 1.2 ? '↙' : dy < -1.2 ? '↖' : '←';
              const tagText = `${dirGlyph} ${perturbation.delta_rho_pcm > 0 ? '+' : ''}${perturbation.delta_rho_pcm.toFixed(0)} pcm`;
              const tagW = Math.max(76, tagText.length * 6.2 + 12);
              // Posiziona il badge Δρ dal lato libero (sinistra/sopra per θ₁, sinistra/sopra per θ₂) senza toccare θ₁/θ₂
              const preferLeft = x2 - pad.left >= tagW + 18;
              const tagX = preferLeft
                ? Math.max(pad.left + 4, x2 - 14 - tagW)
                : Math.min(W - pad.right - tagW - 4, x2 + 14);
              const rawTagY = perturbation.is_stable ? y2 - 18 : y2 - 22;
              const tagY = Math.max(pad.top + 4, Math.min(svgH - pad.bottom - 20, rawTagY));
              const leaderEndX = preferLeft ? tagX + tagW : tagX;
              const leaderEndY = tagY + 8.5;
              return (
                <g>
                  <g clipPath={`url(#plotClip-${uid})`}>
                    {showSharpArrow ? (
                      <>
                        <line
                          x1={x1 + ux * 5.2}
                          y1={y1 + uy * 5.2}
                          x2={baseX}
                          y2={baseY}
                          stroke={col}
                          strokeWidth={2.2}
                          strokeLinecap="round"
                        />
                        <polygon
                          points={`${tipX},${tipY} ${baseX + nx * headHalfW},${baseY + ny * headHalfW} ${baseX - nx * headHalfW},${baseY - ny * headHalfW}`}
                          fill={col}
                        />
                      </>
                    ) : (
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={2.1} strokeLinecap="round" />
                    )}
                    <circle cx={x2} cy={y2} r={showSharpArrow ? 5.6 : 4.8} fill={CHART_STYLE.colors.bg} />
                    <circle cx={x2} cy={y2} r={showSharpArrow ? 4.0 : 3.4} fill={col} />
                    <circle cx={x2} cy={y2} r={1.3} fill="#F8FAFC" />
                  </g>
                  <line
                    x1={x2}
                    y1={y2}
                    x2={leaderEndX}
                    y2={leaderEndY}
                    stroke={col}
                    strokeWidth={0.95}
                    strokeOpacity={0.65}
                    strokeDasharray="2 2"
                  />
                  <rect
                    x={tagX}
                    y={tagY}
                    width={tagW}
                    height={17}
                    rx={4.5}
                    fill="#080E1AF0"
                    stroke={col}
                    strokeWidth={0.95}
                  />
                  <text
                    x={tagX + tagW / 2}
                    y={tagY + 11.8}
                    textAnchor="middle"
                    fill={col}
                    fontSize={CHART_STYLE.fontSizes.badge}
                    fontWeight={700}
                    fontFamily={CHART_STYLE.fonts.mono}
                  >
                    {tagText}
                  </text>
                </g>
              );
            })()}
            {overlayPerturbation && overlayCurve && overlayCurve.length > 0 && (() => {
              const ptBefore = interpModerationAtTheta(overlayCurve, overlayPerturbation.theta_before);
              const ptAfter = interpModerationAtTheta(overlayCurve, overlayPerturbation.theta_after);
              if (!ptBefore || !ptAfter) return null;
              const x1 = xMap(overlayPerturbation.theta_before);
              const y1 = yMapRaw(ptBefore.k_inf);
              const x2 = xMap(overlayPerturbation.theta_after);
              const y2 = yMapRaw(ptAfter.k_inf);
              const dx = x2 - x1;
              const dy = y2 - y1;
              const dist = Math.hypot(dx, dy);
              const col = overlayPerturbation.is_stable ? THEME.semantic.thorium : THEME.semantic.alert;
              const ux = dist > 0.1 ? dx / dist : -1;
              const uy = dist > 0.1 ? dy / dist : 0;
              const nx = -uy;
              const ny = ux;
              const showSharpArrow = dist >= 16;
              const tipX = x2 - ux * 4.5;
              const tipY = y2 - uy * 4.5;
              const baseX = tipX - ux * 6.5;
              const baseY = tipY - uy * 6.5;
              return (
                <g clipPath={`url(#plotClip-${uid})`}>
                  {showSharpArrow ? (
                    <>
                      <line
                        x1={x1 + ux * 5}
                        y1={y1 + uy * 5}
                        x2={baseX}
                        y2={baseY}
                        stroke={col}
                        strokeWidth={2.0}
                        strokeDasharray="4 2"
                        strokeLinecap="round"
                      />
                      <polygon
                        points={`${tipX},${tipY} ${baseX + nx * 3.1},${baseY + ny * 3.1} ${baseX - nx * 3.1},${baseY - ny * 3.1}`}
                        fill={col}
                      />
                    </>
                  ) : (
                    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={col} strokeWidth={1.9} strokeDasharray="3 2" strokeLinecap="round" />
                  )}
                  <circle cx={x2} cy={y2} r={4.6} fill={CHART_STYLE.colors.bg} />
                  <circle cx={x2} cy={y2} r={3.2} fill={col} />
                </g>
              );
            })()}

            {hoverPt && (
              <g>
                <line
                  x1={xMap(hoverPt.theta)}
                  y1={pad.top}
                  x2={xMap(hoverPt.theta)}
                  y2={svgH - pad.bottom}
                  stroke={CHART_PRESETS.crosshair.stroke}
                  strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
                  strokeOpacity={CHART_PRESETS.crosshair.strokeOpacity}
                  strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
                />
                <g clipPath={`url(#plotClip-${uid})`}>
                  <circle cx={xMap(hoverPt.theta)} cy={yMapRaw(hoverPt.k_inf)} r={3.8} fill={CHART_STYLE.colors.bg} stroke={cycleColor} strokeWidth={1.8} opacity={0.92} />
                  <circle cx={xMap(hoverPt.theta)} cy={yMapRaw(hoverPt.k_inf)} r={1.6} fill={cycleColor} />
                  {hoverOvPt && (
                    <>
                      <circle cx={xMap(hoverOvPt.theta)} cy={yMapRaw(hoverOvPt.k_inf)} r={3.8} fill={CHART_STYLE.colors.bg} stroke={ovColor} strokeWidth={1.8} opacity={0.92} />
                      <circle cx={xMap(hoverOvPt.theta)} cy={yMapRaw(hoverOvPt.k_inf)} r={1.6} fill={ovColor} />
                    </>
                  )}
                </g>
              </g>
            )}
          </>
        )}

        <text x={CHART_PRESETS.axis.yTitleX} y={pad.top + plotH / 2} transform={`rotate(-90 ${CHART_PRESETS.axis.yTitleX} ${pad.top + plotH / 2})`} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          {activeView === 'factors' ? (
            <>
              Fattori p, f, P<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>NL</tspan><tspan dy="-2"> [0–1]</tspan>
            </>
          ) : (
            <>
              Fattore k<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>∞</tspan><tspan dy="-2">(θ) / Soglia</tspan>
            </>
          )}
        </text>
        <text x={pad.left + plotW / 2} y={svgH - 10} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Rapporto di moderazione θ = N<tspan dy="3" fontSize={CHART_STYLE.fontSizes.sub}>M</tspan><tspan dy="-3"> / N</tspan><tspan dy="3" fontSize={CHART_STYLE.fontSizes.sub}>F</tspan><tspan dy="-3"> (scala logaritmica)</tspan>
        </text>
      </svg>
    </ChartShell>
  );
};

/** 3. Grafico Cap. 3: Burnup animato progressivo e cliccabile */
export const BurnupChart: React.FC<{
  cycle: CycleType;
  history: BurnupPoint[];
  currentDay: number;
  tStarDays: number;
  onScrubDay?: (day: number) => void;
  figureLabel?: string;
  compact?: boolean;
  hideTitle?: boolean;
  hideFigureCaption?: boolean;
  hideExpandButton?: boolean;
  tall?: boolean;
  modalControls?: React.ReactNode;
}> = ({
  cycle,
  history,
  currentDay,
  tStarDays,
  onScrubDay,
  figureLabel="Grafico interattivo",
  compact = false,
  hideTitle = false,
  hideFigureCaption = false,
  hideExpandButton = false,
  tall = false,
  modalControls,
}) => {
  const uid = useId().replace(/:/g, '');
  const [dragging, setDragging] = useState(false);
  const scrubRef = useRef(createDirectionalScrubState());
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = tall ? 500 : H;
  const pad = CHART_STYLE.padding;
  const plotW = W - pad.left - pad.right;
  const plotH = svgH - pad.top - pad.bottom;

  const staticBurn = useMemo(() => {
    if (history.length < 2) return null;
    const maxDayLocal = Math.max(tStarDays, history[history.length - 1].t_days, 30);
    const rawMaxPhi = Math.max(...history.map((h) => h.phi_bar));
    const rawMinPhi = Math.min(...history.map((h) => h.phi_bar));
    const b10Scale = niceTicks(0, Math.max(history[0].B10_ppm, 1), 4.5);
    const nIntervals = Math.max(2, b10Scale.ticks.length - 1);
    const phiScale = alignNiceScale((rawMinPhi * 0.94) / 1e13, (rawMaxPhi * 1.04) / 1e13, nIntervals);
    const minPhiLocal = phiScale.min * 1e13;
    const maxPhiLocal = phiScale.max * 1e13;
    const maxB10Local = b10Scale.max;
    const maxKeffLocal = Math.max(history[0].k_eff, 1.06);
    const dayTicksLocal = buildNiceDayTicks(maxDayLocal);

    const xMapL = (d: number) => pad.left + (Math.min(maxDayLocal, Math.max(0, d)) / maxDayLocal) * plotW;
    const yNormL = (v: number, lo: number, hi: number) =>
      pad.top + (1 - Math.max(0, Math.min(1, (v - lo) / Math.max(hi - lo, 1e-9)))) * plotH;

    const pPhiFull = history
      .map((h, i) => `${i === 0 ? 'M' : 'L'}${xMapL(h.t_days).toFixed(1)},${yNormL(h.phi_bar, minPhiLocal, maxPhiLocal).toFixed(1)}`)
      .join(' ');
    const pB10Full = history
      .map((h, i) => `${i === 0 ? 'M' : 'L'}${xMapL(h.t_days).toFixed(1)},${yNormL(h.B10_ppm, 0, maxB10Local).toFixed(1)}`)
      .join(' ');
    const pKeff = history
      .map((h, i) => `${i === 0 ? 'M' : 'L'}${xMapL(h.t_days).toFixed(1)},${yNormL(h.k_eff, 1.0, maxKeffLocal).toFixed(1)}`)
      .join(' ');

    return {
      maxDay: maxDayLocal,
      b10Scale,
      phiScale,
      minPhi: minPhiLocal,
      maxPhi: maxPhiLocal,
      maxB10: maxB10Local,
      dayTicks: dayTicksLocal,
      pathPhiFull: pPhiFull,
      pathB10Full: pB10Full,
      pathKeff: pKeff,
    };
  }, [history, tStarDays, svgH]);

  if (!staticBurn) return null;

  const { maxDay, b10Scale, phiScale, minPhi, maxPhi, maxB10, dayTicks, pathPhiFull, pathB10Full, pathKeff } =
    staticBurn;

  const xMap = (d: number) => pad.left + (Math.min(maxDay, Math.max(0, d)) / maxDay) * plotW;
  const yNorm = (v: number, lo: number, hi: number) =>
    pad.top + (1 - Math.max(0, Math.min(1, (v - lo) / Math.max(hi - lo, 1e-9)))) * plotH;

  const cycleColor = cycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
  const cycleDash = cycle === 'U_Pu' ? undefined : CHART_PRESETS.line.secondaryDash;

  const interpState = (d: number) => {
    let i = 0;
    while (i < history.length - 2 && history[i + 1].t_days < d) i++;
    const a = history[i];
    const b = history[Math.min(history.length - 1, i + 1)];
    const f = b.t_days > a.t_days ? Math.max(0, Math.min(1, (d - a.t_days) / (b.t_days - a.t_days))) : 0;
    return {
      phi_bar: a.phi_bar + f * (b.phi_bar - a.phi_bar),
      B10_ppm: a.B10_ppm + f * (b.B10_ppm - a.B10_ppm),
      N_1: a.N_1 + f * (b.N_1 - a.N_1),
      k_eff: a.k_eff + f * (b.k_eff - a.k_eff),
    };
  };

  const fullCurveOpacity = currentDay <= 0.5 ? 0.85 : 0.46;
  const keffOpacity = currentDay <= 0.5 ? 0.60 : 0.45;

  const curVals = interpState(currentDay);
  const activePts = history.filter((h) => h.t_days <= currentDay);
  const curPt: BurnupPoint = { ...history[0], t_days: currentDay, ...curVals };
  const progPts = activePts.length > 0 ? [...activePts, curPt] : [history[0], curPt];

  const pathPhiActive = progPts
    .map((h, i) => `${i === 0 ? 'M' : 'L'}${xMap(h.t_days).toFixed(1)},${yNorm(h.phi_bar, minPhi, maxPhi).toFixed(1)}`)
    .join(' ');
  const areaPhiActive = `${pathPhiActive} L${xMap(currentDay).toFixed(1)},${(svgH - pad.bottom).toFixed(1)} L${xMap(0).toFixed(1)},${(svgH - pad.bottom).toFixed(1)} Z`;

  const pathB10Active = progPts
    .map((h, i) => `${i === 0 ? 'M' : 'L'}${xMap(h.t_days).toFixed(1)},${yNorm(h.B10_ppm, 0, maxB10).toFixed(1)}`)
    .join(' ');

  const wStart = xMap(182.6);
  const wEnd = xMap(Math.min(maxDay, 365.25));
  const curX = xMap(currentDay);
  const phiY = yNorm(curVals.phi_bar, minPhi, maxPhi);
  const b10Y = yNorm(curVals.B10_ppm, 0, maxB10);
  const eolReached = currentDay >= tStarDays * 0.97;
  const showHoverProbe = hoverDay !== null && !dragging && Math.abs(hoverDay - currentDay) > maxDay * 0.004;
  const hoverVals = hoverDay !== null ? interpState(hoverDay) : null;
  const probeDay = hoverDay ?? currentDay;
  const probeVals = hoverVals ?? curVals;

  const dayFromPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const sx = getSvgX(e, W);
    const frac = Math.max(0, Math.min(1, (sx - pad.left) / plotW));
    return frac * maxDay;
  };

  const burnupProbeBar = (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="burnup">
      <span className="probe-time">
        t = {Math.round(probeDay)} gg{showHoverProbe ? ' (sonda)' : ''}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: cycleColor, fontWeight: 700 }}>
        <span className="sym-bar">Φ</span> = {(probeVals.phi_bar / 1e13).toFixed(2)}e13
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: CHART_PRESETS.colors.boronText, fontWeight: 700 }}>
        <sup>10</sup>B = {probeVals.B10_ppm.toFixed(1)} ppm
      </span>
      <span className="probe-sep">·</span>
      <span>
        k<sub>eff</sub> = {probeVals.k_eff.toFixed(4)}
      </span>
    </div>
  );

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideTitle={hideTitle}
      hideFigureCaption={hideFigureCaption}
      hideExpandButton={hideExpandButton}
      probeBar={burnupProbeBar}
      modalControls={modalControls}
      title={
        <>
          Evoluzione Burnup <MathFormula latex="0 \to t^*" /> ({cycle === 'U_Pu' ? 'Uranio' : 'Torio'})
        </>
      }
      compact={compact}
      legendItems={[
        {
          label: (
            <>
              Flusso <MathFormula latex="\bar{\Phi}(t) \uparrow" /> (<MathFormula latex="P" /> costante)
            </>
          ),
          color: cycleColor,
          dashed: cycle !== 'U_Pu',
        },
        {
          label: (
            <>
              Veleno <MathFormula latex="^{10}\mathrm{B}(t) \to 0\;\mathrm{ppm}" />
            </>
          ),
          color: THEME.semantic.boron,
          dotted: true,
        },
        {
          label: (
            <>
              <MathFormula latex="k_{\mathrm{eff}}" /> senza boro <MathFormula latex="\to 1" />
            </>
          ),
          color: CHART_STYLE.colors.textMuted,
          dashed: true,
        },
      ]}
      explanation={
        <span>
          A potenza costante (<MathFormula latex="3000\;\mathrm{MW}_{\mathrm{th}}" />), il flusso <MathFormula latex="\bar{\Phi}(t)" /> cresce al calare del fissile mentre il boro <MathFormula latex="^{10}\mathrm{B}" /> viene diluito fino a <MathFormula latex={`t^* = ${tStarDays.toFixed(1)}\\;\\mathrm{gg}`} />.
        </span>
      }
    >
      <svg
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          cursor: onScrubDay ? 'ew-resize' : 'crosshair',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          touchAction: 'pan-y',
        }}
        role="img"
        aria-label="Evoluzione temporale animata di k_eff, flusso medio Φ̄(t) e concentrazione di boro ¹⁰B da t=0 a t*"
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const d = dayFromPointer(e);
          if (e.pointerType !== 'touch') {
            if (!onScrubDay) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            scrubRef.current = {
              pointerId: e.pointerId,
              pointerType: e.pointerType,
              startX: e.clientX,
              startY: e.clientY,
              mode: 'scrubbing',
            };
            setDragging(true);
            onScrubDay(d);
            return;
          }
          // Su touch: non blocchiamo subito lo scroll verticale; decidiamo al primo movimento o al tap
          scrubRef.current = {
            pointerId: e.pointerId,
            pointerType: 'touch',
            startX: e.clientX,
            startY: e.clientY,
            mode: 'pending',
          };
          setHoverDay(d);
        }}
        onPointerMove={(e) => {
          const st = scrubRef.current;
          if (e.pointerType === 'touch') {
            if (st.pointerId !== e.pointerId) return;
            if (st.mode === 'scrolling') return;
            if (st.mode === 'pending') {
              const dx = Math.abs(e.clientX - st.startX);
              const dy = Math.abs(e.clientY - st.startY);
              if (dy > 8 && dy > dx * 1.15) {
                st.mode = 'scrolling';
                return;
              }
              if (dx > 8 && dx >= dy) {
                st.mode = 'scrubbing';
                setDragging(true);
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              } else {
                return;
              }
            }
            if (st.mode === 'scrubbing') {
              const d = dayFromPointer(e);
              setHoverDay(d);
              if (onScrubDay) onScrubDay(d);
            }
            return;
          }
          const d = dayFromPointer(e);
          setHoverDay(d);
          if (dragging && onScrubDay) onScrubDay(d);
        }}
        onPointerUp={(e) => {
          const st = scrubRef.current;
          if (e.pointerType === 'touch' && st.pointerId === e.pointerId && st.mode === 'pending') {
            // Tap pulito su touch: sposta direttamente la timeline al giorno toccato
            const d = dayFromPointer(e);
            setHoverDay(d);
            if (onScrubDay) onScrubDay(d);
          }
          try {
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          } catch {
            // ignore
          }
          scrubRef.current.mode = 'idle';
          scrubRef.current.pointerId = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          scrubRef.current.mode = 'idle';
          scrubRef.current.pointerId = null;
          setDragging(false);
        }}
        onLostPointerCapture={() => {
          scrubRef.current.mode = 'idle';
          scrubRef.current.pointerId = null;
          setDragging(false);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'touch') return;
          if (!dragging) {
            setHoverDay(null);
          }
        }}
      >
        <defs>
          <clipPath id={`clipBurn-${uid}`}>
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
          <linearGradient id={`gradPhi-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={cycleColor} stopOpacity="0.24" />
            <stop offset="100%" stopColor={cycleColor} stopOpacity="0.01" />
          </linearGradient>
          <filter id={`glowB-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={CHART_PRESETS.line.glowStdDev} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {maxDay >= 183 && (
          <>
            <rect x={wStart} y={pad.top} width={Math.max(0, wEnd - wStart)} height={plotH} fill={CHART_PRESETS.targetBand.fill} />
            <line
              x1={wStart}
              y1={pad.top}
              x2={wStart}
              y2={svgH - pad.bottom}
              stroke={CHART_PRESETS.targetBand.stroke}
              strokeOpacity={CHART_PRESETS.targetBand.strokeOpacity}
              strokeDasharray={CHART_PRESETS.targetBand.strokeDash}
            />
            <text x={(wStart + wEnd) / 2} y={pad.top + 14} textAnchor="middle" fill={THEME.semantic.safe} fontSize={CHART_STYLE.fontSizes.badge} fontWeight={600} fontFamily={CHART_STYLE.fonts.sans}>
              Target 6–12 mesi
            </text>
          </>
        )}

        {b10Scale.ticks.map((bVal, idx) => {
          const y = yNorm(bVal, b10Scale.min, b10Scale.max);
          const phi13 = phiScale.ticks[idx];
          return (
            <g key={`b10-${bVal}`}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke={CHART_PRESETS.grid.stroke} strokeDasharray={CHART_PRESETS.grid.dash} />
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fill={THEME.semantic.boron} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
                {Number.isInteger(bVal) ? bVal.toFixed(0) : bVal.toFixed(1)}
              </text>
              {phi13 !== undefined && (
                <text
                  x={W - pad.right + 8}
                  y={y + 4}
                  textAnchor="start"
                  fill={cycleColor}
                  fontSize={CHART_STYLE.fontSizes.tick}
                  fontFamily={CHART_STYLE.fonts.mono}
                >
                  {phiScale.step < 0.5 ? phi13.toFixed(2) : phi13.toFixed(1)}
                </text>
              )}
            </g>
          );
        })}

        {dayTicks.map((d, idx, arr) => {
          const isEndRight = idx === arr.length - 1 && xMap(d) + 24 >= W - pad.right;
          const anchor = idx === 0 ? 'start' : isEndRight ? 'end' : 'middle';
          return (
            <g key={d}>
              <line x1={xMap(d)} y1={pad.top} x2={xMap(d)} y2={svgH - pad.bottom} stroke={CHART_PRESETS.grid.stroke} strokeOpacity={CHART_PRESETS.grid.verticalOpacity} />
              <text
                x={idx === 0 ? xMap(d) + 4 : xMap(d)}
                y={svgH - pad.bottom + 17}
                textAnchor={anchor}
                fill={CHART_STYLE.colors.textMuted}
                fontSize={CHART_STYLE.fontSizes.tick}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                {d} gg
              </text>
            </g>
          );
        })}

        <g clipPath={`url(#clipBurn-${uid})`}>
          <path d={pathKeff} fill="none" stroke={CHART_STYLE.colors.textMuted} strokeWidth={CHART_PRESETS.line.referenceWidth} strokeOpacity={keffOpacity} strokeDasharray={CHART_PRESETS.line.referenceDash} />
          <path d={pathPhiFull} fill="none" stroke={cycleColor} strokeWidth={2.0} strokeOpacity={fullCurveOpacity} strokeDasharray={cycleDash} />
          <path d={pathB10Full} fill="none" stroke={THEME.semantic.boron} strokeWidth={2.0} strokeOpacity={fullCurveOpacity} strokeDasharray={CHART_PRESETS.line.boronDash} />

          <path d={areaPhiActive} fill={`url(#gradPhi-${uid})`} />
          <path d={pathPhiActive} fill="none" stroke={cycleColor} strokeWidth={CHART_PRESETS.line.primaryWidth} strokeDasharray={cycleDash} filter={`url(#glowB-${uid})`} />
          {cycle === 'U_Pu' && (
            <path d={pathPhiActive} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />
          )}
          <path d={pathB10Active} fill="none" stroke={THEME.semantic.boron} strokeWidth={CHART_PRESETS.line.secondaryWidth} strokeDasharray={CHART_PRESETS.line.boronDash} filter={`url(#glowB-${uid})`} />
        </g>

        <line x1={xMap(tStarDays)} y1={pad.top} x2={xMap(tStarDays)} y2={svgH - pad.bottom} stroke={eolReached ? THEME.semantic.safe : CHART_STYLE.colors.border} strokeWidth={eolReached ? 2 : 1} strokeDasharray="3 3" />
        {eolReached && (
          <circle cx={xMap(tStarDays)} cy={yNorm(0, 0, maxB10)} r={11} fill={THEME.semantic.safe} fillOpacity={0.35} className="svg-eol-glow" />
        )}

        {/* Linea di scrub (tempo attivo currentDay) */}
        <line
          x1={curX}
          y1={pad.top}
          x2={curX}
          y2={svgH - pad.bottom}
          stroke={CHART_STYLE.colors.textPrimary}
          strokeWidth={1.3}
          strokeOpacity={0.65}
          strokeDasharray="4 4"
        />

        <circle cx={curX} cy={phiY} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={cycleColor} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
        <circle cx={curX} cy={phiY} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={cycleColor} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
        <circle cx={curX} cy={phiY} r={CHART_PRESETS.marker.innerR} fill={cycleColor} />

        <circle cx={curX} cy={b10Y} r={8.5} fill={THEME.semantic.boron} fillOpacity={0.2} />
        <circle cx={curX} cy={b10Y} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.boron} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
        <circle cx={curX} cy={b10Y} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.boron} />

        {onScrubDay && (() => {
          const pillW = 74;
          const pillX = Math.max(pad.left + 6, Math.min(W - pad.right - pillW, curX - pillW / 2));
          return (
            <g style={{ cursor: 'ew-resize' }}>
              <rect
                x={pillX}
                y={pad.top - 21}
                width={pillW}
                height={16}
                rx={8}
                fill={CHART_STYLE.colors.surface}
                stroke={dragging ? THEME.semantic.uranium : CHART_PRESETS.colors.scrubBorderIdle}
                strokeWidth={1.1}
              />
              <text
                x={pillX + pillW / 2}
                y={pad.top - 10}
                textAnchor="middle"
                fill={CHART_STYLE.colors.textPrimary}
                fontSize={CHART_STYLE.fontSizes.sub}
                fontWeight={600}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                ◂ {Math.round(currentDay)} gg ▸
              </text>
            </g>
          );
        })()}

        {/* Sonda hover leggera separata dallo scrub (non sposta mai la pillola) */}
        {showHoverProbe && hoverDay !== null && hoverVals && (() => {
          const hx = xMap(hoverDay);
          return (
            <g>
              <line
                x1={hx}
                y1={pad.top}
                x2={hx}
                y2={svgH - pad.bottom}
                stroke={CHART_PRESETS.crosshair.stroke}
                strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
                strokeOpacity={0.45}
                strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
              />
              <circle cx={hx} cy={yNorm(hoverVals.phi_bar, minPhi, maxPhi)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={cycleColor} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
              <circle cx={hx} cy={yNorm(hoverVals.phi_bar, minPhi, maxPhi)} r={CHART_PRESETS.marker.innerR} fill={cycleColor} />
              <circle cx={hx} cy={yNorm(hoverVals.B10_ppm, 0, maxB10)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.boron} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
              <circle cx={hx} cy={yNorm(hoverVals.B10_ppm, 0, maxB10)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.boron} />
            </g>
          );
        })()}

        <text x={CHART_PRESETS.axis.yTitleX} y={pad.top + plotH / 2} transform={`rotate(-90 ${CHART_PRESETS.axis.yTitleX} ${pad.top + plotH / 2})`} textAnchor="middle" fill={THEME.semantic.boron} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          <tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>10</tspan>B [ppm]
        </text>
        <text x={W - 14} y={pad.top + plotH / 2} transform={`rotate(90 ${W - 14} ${pad.top + plotH / 2})`} textAnchor="middle" fill={cycleColor} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Φ̄ [10<tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>13</tspan> n/cm<tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan>s]
        </text>
        <text x={pad.left + plotW / 2} y={svgH - 10} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Tempo t [giorni] — fine ciclo t* = {tStarDays.toFixed(1)} gg ({(tStarDays / DAYS_PER_MONTH).toFixed(2)} mesi)
        </text>
      </svg>
    </ChartShell>
  );
};

export type ComparisonMetric = 'k_eff' | 'B10_ppm' | 'phi_bar' | 'fissile_pct' | 'breeding_pct';

/** 4. Grafico Cap. 4 & Virtual Lab: Confronto animato e sovrapposto U vs Th con stile 100% unificato */
export const ComparisonOverlayChart: React.FC<{
  uHistory: BurnupPoint[];
  thHistory: BurnupPoint[];
  metric: ComparisonMetric;
  currentDay?: number;
  onScrubDay?: (day: number) => void;
  figureLabel?: string;
  title?: React.ReactNode;
  headerControls?: React.ReactNode;
  subHeaderControls?: React.ReactNode;
  modalControls?: React.ReactNode;
  hideTitle?: boolean;
  hideFigureCaption?: boolean;
  hideExpandButton?: boolean;
  tall?: boolean;
  compact?: boolean;
}> = ({
  uHistory,
  thHistory,
  metric,
  currentDay,
  onScrubDay,
  figureLabel="Grafico interattivo",
  title = 'Confronto Sovrapposto Ciclo Uranio vs Torio',
  headerControls,
  subHeaderControls,
  modalControls,
  hideTitle = false,
  hideFigureCaption = false,
  hideExpandButton = false,
  tall = false,
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const scrubRef = useRef(createDirectionalScrubState());
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = useResponsiveSvgHeight(svgEl, W, tall ? 500 : H, 260, 520);
  const pad = { ...CHART_STYLE.padding, top: 28, right: 20 };
  const plotW = W - pad.left - pad.right;
  const plotH = svgH - pad.top - pad.bottom;

  const getMetricValue = (arr: BurnupPoint[], pt: BurnupPoint): number => {
    if (metric === 'fissile_pct') {
      const n0 = arr[0]?.N_1 || 1;
      return (pt.N_1 / n0) * 100;
    }
    if (metric === 'breeding_pct') {
      const n0 = arr[0]?.N_1 || 1;
      return (pt.N_3 / n0) * 100;
    }
    return pt[metric];
  };

  const staticComp = useMemo(() => {
    if (uHistory.length < 2 && thHistory.length < 2) return null;
    const maxDayLocal = Math.max(
      uHistory[uHistory.length - 1]?.t_days ?? 0,
      thHistory[thHistory.length - 1]?.t_days ?? 0,
      30,
    );
    const allVals = [
      ...uHistory.map((h) => getMetricValue(uHistory, h)),
      ...thHistory.map((h) => getMetricValue(thHistory, h)),
    ];
    const rawMinVal =
      metric === 'k_eff'
        ? 1.0
        : metric === 'fissile_pct'
          ? Math.max(0, Math.min(...allVals) * 0.95)
          : 0;
    const maxRaw = Math.max(...allVals, metric === 'breeding_pct' ? 1 : 0);
    const yScaleLocal =
      metric === 'phi_bar'
        ? niceTicks(0, Math.max(maxRaw / 1e13, 0.5), 4.5)
        : metric === 'fissile_pct'
          ? niceTicks(rawMinVal, 100, 4.5)
          : metric === 'k_eff'
            ? niceTicks(1.0, Math.max(maxRaw, 1.02), 4.5)
            : niceTicks(rawMinVal, Math.max(maxRaw, 1), 4.5);
    const minValLocal = metric === 'phi_bar' ? yScaleLocal.min * 1e13 : yScaleLocal.min;
    const maxValLocal = metric === 'phi_bar' ? yScaleLocal.max * 1e13 : yScaleLocal.max;
    const yTicksLocal = metric === 'phi_bar' ? yScaleLocal.ticks.map((t) => t * 1e13) : yScaleLocal.ticks;
    const dayTicksLocal = buildNiceDayTicks(maxDayLocal);

    const xMapL = (d: number) => pad.left + (d / Math.max(maxDayLocal, 1)) * plotW;
    const yMapL = (v: number) =>
      pad.top + (1 - Math.max(0, Math.min(1, (v - minValLocal) / Math.max(maxValLocal - minValLocal, 1e-9)))) * plotH;

    const buildFull = (arr: BurnupPoint[]) =>
      arr
        .map((h, i) => `${i === 0 ? 'M' : 'L'}${xMapL(h.t_days).toFixed(1)},${yMapL(getMetricValue(arr, h)).toFixed(1)}`)
        .join(' ');

    return {
      maxDay: maxDayLocal,
      yScale: yScaleLocal,
      minVal: minValLocal,
      maxVal: maxValLocal,
      yTicks: yTicksLocal,
      dayTicks: dayTicksLocal,
      pathUFull: buildFull(uHistory),
      pathThFull: buildFull(thHistory),
    };
  }, [uHistory, thHistory, metric, svgH]);

  if (!staticComp) return null;

  const { maxDay, yScale, minVal, maxVal, yTicks, dayTicks, pathUFull, pathThFull } = staticComp;

  const xMap = (d: number) => pad.left + (d / Math.max(maxDay, 1)) * plotW;
  const yMap = (v: number) =>
    pad.top + (1 - Math.max(0, Math.min(1, (v - minVal) / Math.max(maxVal - minVal, 1e-9)))) * plotH;

  const interpAt = (arr: BurnupPoint[], d: number) => {
    if (arr.length === 0) return 0;
    const clamped = Math.min(d, arr[arr.length - 1].t_days);
    let i = 0;
    while (i < arr.length - 2 && arr[i + 1].t_days < clamped) i++;
    const a = arr[i];
    const b = arr[Math.min(arr.length - 1, i + 1)];
    const f = b.t_days > a.t_days ? (clamped - a.t_days) / (b.t_days - a.t_days) : 0;
    const va = getMetricValue(arr, a);
    const vb = getMetricValue(arr, b);
    return va + f * (vb - va);
  };

  const buildActivePath = (arr: BurnupPoint[], limitDay: number) => {
    if (arr.length === 0) return '';
    const sub = arr.filter((h) => h.t_days <= limitDay);
    const pts = sub.map((h) => ({ d: h.t_days, v: getMetricValue(arr, h) }));
    if (limitDay > 0) {
      const clampedD = Math.min(limitDay, arr[arr.length - 1].t_days);
      pts.push({ d: clampedD, v: interpAt(arr, clampedD) });
    }
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xMap(p.d).toFixed(1)},${yMap(p.v).toFixed(1)}`).join(' ');
  };

  const formatY = (v: number) => {
    if (metric === 'k_eff') return v.toFixed(3);
    if (metric === 'B10_ppm') return Number.isInteger(v) ? `${v.toFixed(0)}` : `${v.toFixed(1)}`;
    if (metric === 'fissile_pct' || metric === 'breeding_pct') {
      return Number.isInteger(v) ? `${v.toFixed(0)}%` : `${v.toFixed(1)}%`;
    }
    const v13 = v / 1e13;
    return yScale.step < 0.5 ? v13.toFixed(2) : v13.toFixed(1);
  };

  const formatTooltipValue = (v: number) => {
    if (metric === 'k_eff') return v.toFixed(4);
    if (metric === 'B10_ppm') return `${v.toFixed(1)} ppm`;
    if (metric === 'fissile_pct' || metric === 'breeding_pct') return `${v.toFixed(1)}%`;
    return `${(v / 1e13).toFixed(2)}e13 n/cm²s`;
  };

  const fullCurveOpacity = currentDay === undefined || currentDay <= 0.5 ? 0.85 : 0.46;

  const yAxisTitleDom: React.ReactNode =
    metric === 'k_eff' ? (
      <>
        <MathFormula latex="k_{\mathrm{eff}}" /> (senza boro)
      </>
    ) : metric === 'B10_ppm' ? (
      <>
        Veleno <MathFormula latex="^{10}\mathrm{B}" /> [ppm]
      </>
    ) : metric === 'phi_bar' ? (
      <>
        Flusso <MathFormula latex="\bar{\Phi}" /> [<MathFormula latex="10^{13}\;\mathrm{n/(cm^2\,s)}" />]
      </>
    ) : metric === 'fissile_pct' ? (
      <>
        Fissile residuo <MathFormula latex="N_1" /> [%]
      </>
    ) : (
      <>
        Breeding <MathFormula latex="N_3/N_{1,0}" /> [%]
      </>
    );

  const activeLimit = currentDay !== undefined ? currentDay : maxDay;
  const pathUActive = currentDay !== undefined ? buildActivePath(uHistory, activeLimit) : pathUFull;
  const pathThActive = currentDay !== undefined ? buildActivePath(thHistory, activeLimit) : pathThFull;

  const areaU = uHistory.length
    ? `${pathUActive} L${xMap(Math.min(activeLimit, uHistory[uHistory.length - 1].t_days)).toFixed(1)},${(svgH - pad.bottom).toFixed(1)} L${xMap(0).toFixed(1)},${(svgH - pad.bottom).toFixed(1)} Z`
    : '';
  const areaTh = thHistory.length
    ? `${pathThActive} L${xMap(Math.min(activeLimit, thHistory[thHistory.length - 1].t_days)).toFixed(1)},${(svgH - pad.bottom).toFixed(1)} L${xMap(0).toFixed(1)},${(svgH - pad.bottom).toFixed(1)} Z`
    : '';

  const uEndDay = uHistory[uHistory.length - 1]?.t_days ?? 0;
  const thEndDay = thHistory[thHistory.length - 1]?.t_days ?? 0;
  const showHoverProbe =
    hoverDay !== null &&
    !dragging &&
    (currentDay === undefined || Math.abs(hoverDay - currentDay) > maxDay * 0.004);
  const probeDay = hoverDay ?? currentDay ?? 0;
  const probeUVal = interpAt(uHistory, probeDay);
  const probeThVal = interpAt(thHistory, probeDay);
  const probeUReachedEol = probeDay > uEndDay;
  const probeThReachedEol = probeDay > thEndDay;

  const scrubUVal = currentDay !== undefined ? interpAt(uHistory, currentDay) : null;
  const scrubThVal = currentDay !== undefined ? interpAt(thHistory, currentDay) : null;

  const dayFromPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const sx = getSvgX(e, W);
    const frac = Math.max(0, Math.min(1, (sx - pad.left) / plotW));
    return frac * maxDay;
  };

  const comparisonProbeBar = (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="comparison">
      <span className="probe-time">
        t = {Math.round(probeDay)} gg{showHoverProbe ? ' (sonda)' : ''}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        {uHistory.length === 0
          ? 'U: sottocritico'
          : probeUReachedEol
            ? `U: EOL (${Math.round(uEndDay)} gg)`
            : `U: ${formatTooltipValue(probeUVal)}`}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
        {thHistory.length === 0
          ? 'Th: sottocritico'
          : probeThReachedEol
            ? `Th: EOL (${Math.round(thEndDay)} gg)`
            : `Th: ${formatTooltipValue(probeThVal)}`}
      </span>
    </div>
  );

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideTitle={hideTitle}
      hideFigureCaption={hideFigureCaption}
      hideExpandButton={hideExpandButton}
      modalControls={modalControls}
      title={title}
      headerControls={headerControls}
      subHeaderControls={subHeaderControls}
      probeBar={comparisonProbeBar}
      compact={compact}
      legendItems={[
        {
          label: (
            <>
              Ciclo Uranio (<MathFormula latex="^{235}\mathrm{U}/^{238}\mathrm{U}" />)
            </>
          ),
          color: THEME.semantic.uranium,
        },
        {
          label: (
            <>
              Ciclo Torio (<MathFormula latex="^{233}\mathrm{U}/^{232}\mathrm{Th}" />)
            </>
          ),
          color: THEME.semantic.thorium,
          dashed: true,
        },
      ]}
      explanation={
        <span>
          Confronto diretto di <span>{yAxisTitleDom}</span> a vincoli impiantistici identici: migliore economia neutronica del Torio{' '}
          <span style={{ whiteSpace: 'nowrap' }}>(<MathFormula latex={`\\eta_1 \\approx ${NOMINAL_REF.eta1_Th.toFixed(2)}`} />)</span> a fronte di un controllo <MathFormula latex="^{10}\mathrm{B}" /> più fine.
        </span>
      }
    >
      <svg
        ref={setSvgEl}
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          cursor: onScrubDay ? 'ew-resize' : 'crosshair',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          touchAction: 'pan-y',
        }}
        role="img"
        aria-label={`Confronto sovrapposto Uranio vs Torio per la grandezza ${metric}`}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const d = dayFromPointer(e);
          if (e.pointerType !== 'touch') {
            if (!onScrubDay) return;
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            scrubRef.current = {
              pointerId: e.pointerId,
              pointerType: e.pointerType,
              startX: e.clientX,
              startY: e.clientY,
              mode: 'scrubbing',
            };
            setDragging(true);
            onScrubDay(d);
            return;
          }
          scrubRef.current = {
            pointerId: e.pointerId,
            pointerType: 'touch',
            startX: e.clientX,
            startY: e.clientY,
            mode: 'pending',
          };
          setHoverDay(d);
        }}
        onPointerMove={(e) => {
          const st = scrubRef.current;
          if (e.pointerType === 'touch') {
            if (st.pointerId !== e.pointerId) return;
            if (st.mode === 'scrolling') return;
            if (st.mode === 'pending') {
              const dx = Math.abs(e.clientX - st.startX);
              const dy = Math.abs(e.clientY - st.startY);
              if (dy > 8 && dy > dx * 1.15) {
                st.mode = 'scrolling';
                return;
              }
              if (dx > 8 && dx >= dy) {
                st.mode = 'scrubbing';
                setDragging(true);
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              } else {
                return;
              }
            }
            if (st.mode === 'scrubbing') {
              const d = dayFromPointer(e);
              setHoverDay(d);
              if (onScrubDay) onScrubDay(d);
            }
            return;
          }
          const d = dayFromPointer(e);
          setHoverDay(d);
          if (dragging && onScrubDay) onScrubDay(d);
        }}
        onPointerUp={(e) => {
          const st = scrubRef.current;
          if (e.pointerType === 'touch' && st.pointerId === e.pointerId && st.mode === 'pending') {
            const d = dayFromPointer(e);
            setHoverDay(d);
            if (onScrubDay) onScrubDay(d);
          }
          try {
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          } catch {
            // ignore
          }
          scrubRef.current.mode = 'idle';
          scrubRef.current.pointerId = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          scrubRef.current.mode = 'idle';
          scrubRef.current.pointerId = null;
          setDragging(false);
        }}
        onLostPointerCapture={() => {
          scrubRef.current.mode = 'idle';
          scrubRef.current.pointerId = null;
          setDragging(false);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'touch') return;
          if (!dragging) {
            setHoverDay(null);
          }
        }}
      >
        <defs>
          <clipPath id={`clipComp-${uid}`}>
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
          <linearGradient id={`gradU-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={THEME.semantic.uranium} stopOpacity="0.18" />
            <stop offset="100%" stopColor={THEME.semantic.uranium} stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id={`gradTh-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={THEME.semantic.thorium} stopOpacity="0.16" />
            <stop offset="100%" stopColor={THEME.semantic.thorium} stopOpacity="0.01" />
          </linearGradient>
          <filter id={`glowOv-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={CHART_PRESETS.line.glowStdDev} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {yTicks.map((val) => {
          const y = yMap(val);
          return (
            <g key={`y-${val}`}>
              <line x1={pad.left} y1={y} x2={W - pad.right} y2={y} stroke={CHART_PRESETS.grid.stroke} strokeDasharray={CHART_PRESETS.grid.dash} />
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
                {formatY(val)}
              </text>
            </g>
          );
        })}

        {dayTicks.map((d, idx, arr) => {
          const isEndRight = idx === arr.length - 1 && xMap(d) + 24 >= W - pad.right;
          const anchor = idx === 0 ? 'start' : isEndRight ? 'end' : 'middle';
          return (
            <g key={d}>
              <line x1={xMap(d)} y1={pad.top} x2={xMap(d)} y2={svgH - pad.bottom} stroke={CHART_PRESETS.grid.stroke} strokeOpacity={CHART_PRESETS.grid.verticalOpacity} />
              <text
                x={idx === 0 ? xMap(d) + 4 : xMap(d)}
                y={svgH - pad.bottom + 17}
                textAnchor={anchor}
                fill={CHART_STYLE.colors.textMuted}
                fontSize={CHART_STYLE.fontSizes.tick}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                {d} gg
              </text>
            </g>
          );
        })}

        <g clipPath={`url(#clipComp-${uid})`}>
          {pathUFull && <path d={pathUFull} fill="none" stroke={THEME.semantic.uranium} strokeWidth={2.0} strokeOpacity={fullCurveOpacity} />}
          {pathThFull && <path d={pathThFull} fill="none" stroke={THEME.semantic.thorium} strokeWidth={2.0} strokeOpacity={fullCurveOpacity} strokeDasharray={CHART_PRESETS.line.secondaryDash} />}

          {areaU && <path d={areaU} fill={`url(#gradU-${uid})`} />}
          {areaTh && <path d={areaTh} fill={`url(#gradTh-${uid})`} />}

          {pathUActive && (
            <>
              <path d={pathUActive} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.line.primaryWidth} filter={`url(#glowOv-${uid})`} />
              <path d={pathUActive} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />
            </>
          )}

          {pathThActive && (
            <path d={pathThActive} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.line.secondaryWidth} strokeDasharray={CHART_PRESETS.line.secondaryDash} filter={`url(#glowOv-${uid})`} />
          )}
        </g>

        {/* Linea di scrub e pillola sempre ancorate a currentDay (mai spostate da hover passivo) */}
        {currentDay !== undefined && scrubUVal !== null && scrubThVal !== null && (() => {
          const sx = xMap(currentDay);
          const uReachedEol = currentDay > uEndDay;
          const thReachedEol = currentDay > thEndDay;
          const uCx = xMap(Math.min(currentDay, uEndDay));
          const thCx = xMap(Math.min(currentDay, thEndDay));
          const pillW = 74;
          const pillX = Math.max(pad.left + 6, Math.min(W - pad.right - pillW, sx - pillW / 2));
          return (
            <g>
              <line
                x1={sx}
                y1={pad.top}
                x2={sx}
                y2={svgH - pad.bottom}
                stroke={CHART_STYLE.colors.textPrimary}
                strokeWidth={1.3}
                strokeOpacity={0.65}
                strokeDasharray="4 4"
              />
              {uHistory.length > 0 && (
                <>
                  {!uReachedEol && (
                    <circle cx={uCx} cy={yMap(scrubUVal)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  )}
                  <circle cx={uCx} cy={yMap(scrubUVal)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={uCx} cy={yMap(scrubUVal)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.uranium} />
                </>
              )}
              {thHistory.length > 0 && (
                <>
                  {!thReachedEol && (
                    <circle cx={thCx} cy={yMap(scrubThVal)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  )}
                  <circle cx={thCx} cy={yMap(scrubThVal)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={thCx} cy={yMap(scrubThVal)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.thorium} />
                </>
              )}

              {onScrubDay && (
                <g style={{ cursor: 'ew-resize' }}>
                  <rect
                    x={pillX}
                    y={pad.top - 21}
                    width={pillW}
                    height={16}
                    rx={8}
                    fill={CHART_STYLE.colors.surface}
                    stroke={dragging ? THEME.semantic.uranium : CHART_PRESETS.colors.scrubBorderIdle}
                    strokeWidth={1.1}
                  />
                  <text
                    x={pillX + pillW / 2}
                    y={pad.top - 10}
                    textAnchor="middle"
                    fill={CHART_STYLE.colors.textPrimary}
                    fontSize={CHART_STYLE.fontSizes.sub}
                    fontWeight={600}
                    fontFamily={CHART_STYLE.fonts.mono}
                  >
                    ◂ {Math.round(currentDay)} gg ▸
                  </text>
                </g>
              )}
            </g>
          );
        })()}

        {/* Sonda hover leggera separata dallo scrub */}
        {showHoverProbe && hoverDay !== null && (() => {
          const hx = xMap(hoverDay);
          const uCx = xMap(Math.min(hoverDay, uEndDay));
          const thCx = xMap(Math.min(hoverDay, thEndDay));
          return (
            <g>
              <line
                x1={hx}
                y1={pad.top}
                x2={hx}
                y2={svgH - pad.bottom}
                stroke={CHART_PRESETS.crosshair.stroke}
                strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
                strokeOpacity={0.45}
                strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
              />
              {uHistory.length > 0 && hoverDay <= uEndDay && (
                <>
                  <circle cx={uCx} cy={yMap(probeUVal)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={uCx} cy={yMap(probeUVal)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.uranium} />
                </>
              )}
              {thHistory.length > 0 && hoverDay <= thEndDay && (
                <>
                  <circle cx={thCx} cy={yMap(probeThVal)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={thCx} cy={yMap(probeThVal)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.thorium} />
                </>
              )}
            </g>
          );
        })()}

        <text x={CHART_PRESETS.axis.yTitleX} y={pad.top + plotH / 2} transform={`rotate(-90 ${CHART_PRESETS.axis.yTitleX} ${pad.top + plotH / 2})`} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          {metric === 'k_eff' ? (
            <>
              k<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>eff</tspan><tspan dy="-2"> (senza boro)</tspan>
            </>
          ) : metric === 'B10_ppm' ? (
            <>
              Veleno <tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>10</tspan>B [ppm]
            </>
          ) : metric === 'phi_bar' ? (
            <>
              Flusso Φ̄ [10<tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>13</tspan> n/cm<tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>2</tspan>s]
            </>
          ) : metric === 'fissile_pct' ? (
            <>
              Fissile residuo N<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>1</tspan><tspan dy="-2"> [%]</tspan>
            </>
          ) : (
            <>
              Breeding N<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>3</tspan><tspan dy="-2">/N</tspan><tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>1</tspan><tspan dy="-2">(0) [%]</tspan>
            </>
          )}
        </text>
        <text x={pad.left + plotW / 2} y={svgH - 10} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Tempo di esercizio t [giorni]{onScrubDay ? ' (clicca o trascina)' : ''}
        </text>
      </svg>
    </ChartShell>
  );
};

/** 5. Grafico Cap. 4.2: Mappa parametrica t*(e) su arricchimenti LEU [4%, 20%] */
export const EnrichmentMapChart: React.FC<{
  core: CoreParameters;
  xs: PreparedCrossSections;
  rhoPcm: number;
  breeding: boolean;
  currentEU: number;
  currentETh: number;
  currentTStarUMonths: number;
  currentTStarThMonths: number;
  figureLabel?: string;
  title?: React.ReactNode;
  headerControls?: React.ReactNode;
  modalControls?: React.ReactNode;
  hideFigureCaption?: boolean;
  compact?: boolean;
}> = ({
  core,
  xs,
  rhoPcm,
  breeding,
  currentEU,
  currentETh,
  currentTStarUMonths,
  currentTStarThMonths,
  figureLabel="Grafico interattivo",
  title,
  headerControls,
  modalControls,
  hideFigureCaption = false,
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [hoverEPct, setHoverEPct] = useState<number | null>(null);
  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = useResponsiveSvgHeight(svgEl, W, H, 260, 520);
  const pad = { ...CHART_STYLE.padding, right: 32 };
  const plotW = W - pad.left - pad.right;
  const plotH = svgH - pad.top - pad.bottom;

  const eMin = 4;
  const eMax = 20;
  const eStep = 0.5;

  const grid = useMemo(() => {
    const KT = 1 / (1 - rhoPcm * 1e-5);
    const rows: Array<{ ePct: number; uMonths: number | null; thMonths: number | null }> = [];
    const steps = Math.round((eMax - eMin) / eStep);
    for (let i = 0; i <= steps; i++) {
      const ePct = Number((eMin + i * eStep).toFixed(2));
      const e = ePct / 100;
      const uPts = solveThetaOperatingPoints(core, xs, 'U_Pu', e, KT, 'janis_inf');
      const uSim = uPts
        ? runBurnupAndPoison(core, xs, 'U_Pu', e, uPts.theta_1, 'janis_inf', breeding, 1.5, 5500)
        : null;
      const thPts = solveThetaOperatingPoints(core, xs, 'Th_U', e, KT, 'janis_inf');
      const thSim = thPts
        ? runBurnupAndPoison(core, xs, 'Th_U', e, thPts.theta_1, 'janis_inf', breeding, 1.5, 5500)
        : null;
      rows.push({
        ePct,
        uMonths: uSim ? uSim.t_star_months : null,
        thMonths: thSim ? thSim.t_star_months : null,
      });
    }
    return rows;
  }, [core, xs, rhoPcm, breeding]);

  const staticMap = useMemo(() => {
    const maxMonthsRaw = Math.max(
      18,
      currentTStarUMonths,
      currentTStarThMonths,
      ...grid.map((r) => Math.max(r.uMonths ?? 0, r.thMonths ?? 0)),
    );
    const yScaleLocal = niceTicks(0, maxMonthsRaw * 1.08, 5);
    const yMaxLocal = Math.max(24, yScaleLocal.max);

    const xMapRawL = (ep: number) => pad.left + ((ep - eMin) / (eMax - eMin)) * plotW;
    const yMapRawL = (m: number) => pad.top + (1 - m / yMaxLocal) * plotH;

    const buildPathAndArea = (key: 'uMonths' | 'thMonths') => {
      const runs: Array<Array<{ x: number; y: number }>> = [];
      let curRun: Array<{ x: number; y: number }> = [];
      for (const r of grid) {
        const val = r[key];
        if (val === null) {
          if (curRun.length > 0) {
            runs.push(curRun);
            curRun = [];
          }
          continue;
        }
        curRun.push({ x: xMapRawL(r.ePct), y: yMapRawL(val) });
      }
      if (curRun.length > 0) runs.push(curRun);

      const lineParts: string[] = [];
      let firstX: number | null = null;
      let lastX: number | null = null;
      for (const run of runs) {
        const clipped = buildClippedPath(run, pad.top, svgH - pad.bottom);
        if (clipped.d) {
          lineParts.push(clipped.d);
          if (firstX === null) firstX = clipped.firstX;
          if (clipped.lastX !== null) lastX = clipped.lastX;
        }
      }
      const line = lineParts.join(' ');
      const area =
        line && firstX !== null && lastX !== null
          ? `${line} L${lastX.toFixed(1)},${(svgH - pad.bottom).toFixed(1)} L${firstX.toFixed(1)},${(svgH - pad.bottom).toFixed(1)} Z`
          : '';
      return { line, area };
    };

    const uPaths = buildPathAndArea('uMonths');
    const thPaths = buildPathAndArea('thMonths');
    return {
      yMax: yMaxLocal,
      yTicks: yScaleLocal.ticks,
      pathU: uPaths.line,
      areaU: uPaths.area,
      pathTh: thPaths.line,
      areaTh: thPaths.area,
    };
  }, [grid, currentTStarUMonths, currentTStarThMonths, svgH]);

  const { yMax, yTicks, pathU, areaU, pathTh, areaTh } = staticMap;

  const xMapRaw = (ep: number) => pad.left + ((ep - eMin) / (eMax - eMin)) * plotW;
  const yMapRaw = (m: number) => pad.top + (1 - m / yMax) * plotH;

  // Interpolazione lineare continua tra i due punti adiacenti della griglia
  const hoverRow = useMemo(() => {
    if (hoverEPct === null || grid.length === 0) return null;
    const clampedE = Math.max(eMin, Math.min(eMax, hoverEPct));
    const exactIdx = (clampedE - eMin) / eStep;
    const i0 = Math.max(0, Math.min(grid.length - 1, Math.floor(exactIdx)));
    const i1 = Math.min(grid.length - 1, i0 + 1);
    const a = grid[i0];
    const b = grid[i1];
    const f = b.ePct > a.ePct ? Math.max(0, Math.min(1, (clampedE - a.ePct) / (b.ePct - a.ePct))) : 0;
    const interpOpt = (va: number | null, vb: number | null): number | null => {
      if (va !== null && vb !== null) return va + f * (vb - va);
      if (va !== null && f < 0.5) return va;
      if (vb !== null && f >= 0.5) return vb;
      return null;
    };
    return {
      ePct: clampedE,
      uMonths: interpOpt(a.uMonths, b.uMonths),
      thMonths: interpOpt(a.thMonths, b.thMonths),
    };
  }, [grid, hoverEPct]);

  const curEUPct = currentEU * 100;
  const curEThPct = currentETh * 100;
  const uInRange = curEUPct >= eMin - 1e-6 && curEUPct <= eMax + 1e-6;
  const thInRange = curEThPct >= eMin - 1e-6 && curEThPct <= eMax + 1e-6;

  const enrichmentProbeBar = hoverRow ? (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="enrichment_map">
      <span className="probe-time">
        e = {hoverRow.ePct.toFixed(2)}% {breeding ? '(+Breed)' : '(Base)'}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        t*(U): {hoverRow.uMonths !== null ? `${hoverRow.uMonths.toFixed(2)} mesi` : 'sottocritico'}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
        t*(Th): {hoverRow.thMonths !== null ? `${hoverRow.thMonths.toFixed(2)} mesi` : 'sottocritico'}
      </span>
      {hoverRow.uMonths !== null && hoverRow.thMonths !== null && hoverRow.uMonths > 0.01 && (
        <>
          <span className="probe-sep">·</span>
          <span>Th/U: {(hoverRow.thMonths / hoverRow.uMonths).toFixed(2)}×</span>
        </>
      )}
    </div>
  ) : (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="enrichment_map">
      <span className="probe-time">
        Operativo<span className="probe-tag">{breeding ? '+Breed' : 'Base'}</span>
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        U ({curEUPct.toFixed(1)}%{!uInRange ? ' fuori mappa' : ''}): {currentTStarUMonths.toFixed(2)} mesi
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
        Th ({curEThPct.toFixed(2)}%{!thInRange ? ' fuori mappa' : ''}): {currentTStarThMonths.toFixed(2)} mesi
      </span>
    </div>
  );

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideFigureCaption={hideFigureCaption}
      headerControls={headerControls}
      probeBar={enrichmentProbeBar}
      modalControls={modalControls}
      title={
        title ?? (
          <span>
            Mappa Durata <MathFormula latex="t^*(e)" /> vs Arricchimento (<MathFormula latex={`\\rho_0 = ${rhoPcm}\\,\\text{pcm}`} />)
          </span>
        )
      }
      compact={compact}
      legendItems={[
        {
          label: (
            <>
              Ciclo Uranio (<MathFormula latex="^{235}\mathrm{U}/^{238}\mathrm{U}" />)
            </>
          ),
          color: THEME.semantic.uranium,
        },
        {
          label: (
            <>
              Ciclo Torio (<MathFormula latex="^{233}\mathrm{U}/^{232}\mathrm{Th}" />)
            </>
          ),
          color: THEME.semantic.thorium,
          dashed: true,
        },
        {
          label: 'Finestra 6–12 mesi',
          color: THEME.semantic.safe,
        },
        {
          label: 'Limite 20% (soglia IAEA LEU)',
          color: THEME.semantic.alert,
          dashed: true,
        },
      ]}
      explanation={
        <span>
          Al variare dell&apos;arricchimento <MathFormula latex="e \in [4\%, 20\%]" />, nel modello base la finestra <MathFormula latex="6\text{–}12\,\text{mesi}" /> si raggiunge tra <MathFormula latex="4.7\%" /> e <MathFormula latex="6.3\%" /> per il Torio, contro <MathFormula latex="9.4\%\text{–}12.8\%" /> per l&apos;Uranio.
        </span>
      }
    >
      <svg
        ref={setSvgEl}
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          cursor: 'crosshair',
          touchAction: 'pan-y',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        role="img"
        aria-label="Mappa parametrica durata ciclo t* in mesi rispetto all'arricchimento e per Uranio e Torio"
        {...makeTouchProbeHandlers<number>({
          resolveValue: (e) => {
            const sx = getSvgX(e, W);
            const frac = (sx - pad.left) / plotW;
            return frac >= 0 && frac <= 1 ? eMin + frac * (eMax - eMin) : null;
          },
          onChange: setHoverEPct,
        })}
      >
        <defs>
          <clipPath id={`clipMap-${uid}`}>
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
          <linearGradient id={`gradMapU-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={THEME.semantic.uranium} stopOpacity="0.18" />
            <stop offset="100%" stopColor={THEME.semantic.uranium} stopOpacity="0.01" />
          </linearGradient>
          <linearGradient id={`gradMapTh-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={THEME.semantic.thorium} stopOpacity="0.16" />
            <stop offset="100%" stopColor={THEME.semantic.thorium} stopOpacity="0.01" />
          </linearGradient>
          <filter id={`glowMap-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={CHART_PRESETS.line.glowStdDev} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Banda S4: Target 6-12 mesi */}
        <rect
          x={pad.left}
          y={yMapRaw(12)}
          width={plotW}
          height={Math.max(3, yMapRaw(6) - yMapRaw(12))}
          fill={CHART_PRESETS.targetBand.fill}
        />
        <line
          x1={pad.left}
          y1={yMapRaw(12)}
          x2={W - pad.right}
          y2={yMapRaw(12)}
          stroke={CHART_PRESETS.targetBand.stroke}
          strokeOpacity={CHART_PRESETS.targetBand.strokeOpacity}
          strokeDasharray={CHART_PRESETS.targetBand.strokeDash}
        />
        <text
          x={W - pad.right - 8}
          y={yMapRaw(12) - 5}
          textAnchor="end"
          fill={THEME.semantic.safe}
          fontSize={CHART_STYLE.fontSizes.sub}
          fontWeight={600}
          fontFamily={CHART_STYLE.fonts.sans}
        >
          Finestra 6–12 mesi
        </text>

        {yTicks.map((yv) => (
          <g key={yv}>
            <line x1={pad.left} y1={yMapRaw(yv)} x2={W - pad.right} y2={yMapRaw(yv)} stroke={CHART_PRESETS.grid.stroke} strokeDasharray={CHART_PRESETS.grid.dash} />
            <text x={pad.left - 8} y={yMapRaw(yv) + 4} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
              {yv.toFixed(0)}
            </text>
          </g>
        ))}

        {[4, 6, 8, 10, 12, 14, 16, 18, 20].map((ep) => (
          <g key={ep}>
            <line x1={xMapRaw(ep)} y1={pad.top} x2={xMapRaw(ep)} y2={svgH - pad.bottom} stroke={CHART_PRESETS.grid.stroke} strokeOpacity={CHART_PRESETS.grid.verticalOpacity} />
            <text x={xMapRaw(ep)} y={svgH - pad.bottom + 16} textAnchor="middle" fill={CHART_STYLE.colors.textMuted} fontSize={CHART_STYLE.fontSizes.tick} fontFamily={CHART_STYLE.fonts.mono}>
              {ep}%
            </text>
          </g>
        ))}

        {/* Linea verticale S1: 20% IAEA LEU (etichetta verticale nel margine destro libero, zero collisione) */}
        <line
          x1={xMapRaw(20)}
          y1={pad.top}
          x2={xMapRaw(20)}
          y2={svgH - pad.bottom}
          stroke={THEME.semantic.alert}
          strokeWidth={CHART_PRESETS.line.referenceWidth}
          strokeDasharray={CHART_PRESETS.line.referenceDash}
        />
        <text
          x={xMapRaw(20) + 15}
          y={pad.top + plotH / 2}
          transform={`rotate(-90 ${xMapRaw(20) + 15} ${pad.top + plotH / 2})`}
          textAnchor="middle"
          fill={CHART_PRESETS.colors.alertText}
          fontSize={CHART_STYLE.fontSizes.badge}
          fontWeight={700}
          fontFamily={CHART_STYLE.fonts.mono}
        >
          Limite 20% IAEA LEU
        </text>

        <g clipPath={`url(#clipMap-${uid})`}>
          {areaTh && <path d={areaTh} fill={`url(#gradMapTh-${uid})`} />}
          {areaU && <path d={areaU} fill={`url(#gradMapU-${uid})`} />}
          {pathTh && <path d={pathTh} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.line.secondaryWidth} strokeDasharray={CHART_PRESETS.line.secondaryDash} filter={`url(#glowMap-${uid})`} />}
          {pathU && <path d={pathU} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.line.primaryWidth} filter={`url(#glowMap-${uid})`} />}
          {pathU && <path d={pathU} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />}
        </g>

        {/* Marker punti operativi correnti U & Th solo se realmente dentro [4%, 20%] */}
        <g clipPath={`url(#clipMap-${uid})`}>
          {uInRange && currentTStarUMonths >= 0 && currentTStarUMonths <= yMax && (
            <>
              <circle cx={xMapRaw(curEUPct)} cy={yMapRaw(currentTStarUMonths)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
              <circle cx={xMapRaw(curEUPct)} cy={yMapRaw(currentTStarUMonths)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
              <circle cx={xMapRaw(curEUPct)} cy={yMapRaw(currentTStarUMonths)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.uranium} />
            </>
          )}
          {thInRange && currentTStarThMonths >= 0 && currentTStarThMonths <= yMax && (
            <>
              <circle cx={xMapRaw(curEThPct)} cy={yMapRaw(currentTStarThMonths)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
              <circle cx={xMapRaw(curEThPct)} cy={yMapRaw(currentTStarThMonths)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
              <circle cx={xMapRaw(curEThPct)} cy={yMapRaw(currentTStarThMonths)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.thorium} />
            </>
          )}
        </g>

        {hoverRow && (() => {
          const hx = xMapRaw(hoverRow.ePct);
          return (
            <g>
              <line
                x1={hx}
                y1={pad.top}
                x2={hx}
                y2={svgH - pad.bottom}
                stroke={CHART_PRESETS.crosshair.stroke}
                strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
                strokeOpacity={CHART_PRESETS.crosshair.strokeOpacity}
                strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
              />
              <g clipPath={`url(#clipMap-${uid})`}>
                {hoverRow.uMonths !== null && (
                  <>
                    <circle cx={hx} cy={yMapRaw(hoverRow.uMonths)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                    <circle cx={hx} cy={yMapRaw(hoverRow.uMonths)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.uranium} />
                  </>
                )}
                {hoverRow.thMonths !== null && (
                  <>
                    <circle cx={hx} cy={yMapRaw(hoverRow.thMonths)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                    <circle cx={hx} cy={yMapRaw(hoverRow.thMonths)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.thorium} />
                  </>
                )}
              </g>
            </g>
          );
        })()}

        <text x={CHART_PRESETS.axis.yTitleX} y={pad.top + plotH / 2} transform={`rotate(-90 ${CHART_PRESETS.axis.yTitleX} ${pad.top + plotH / 2})`} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Durata ciclo t* [mesi]
        </text>
        <text x={pad.left + plotW / 2} y={svgH - 10} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontSize={CHART_STYLE.fontSizes.label} fontFamily={CHART_STYLE.fonts.sans}>
          Arricchimento iniziale e [%] (limite LEU &lt; 20%)
        </text>
      </svg>
    </ChartShell>
  );
};

/** 6. Grafico Cap. 4.2: Bilancio Masse & Indicatori Chiave (Barre orizzontali accoppiate U vs Th) */
export const MassBalanceChart: React.FC<{
  uSim: BurnupResult;
  thSim: BurnupResult;
  figureLabel?: string;
  title?: React.ReactNode;
  headerControls?: React.ReactNode;
  modalControls?: React.ReactNode;
  hideFigureCaption?: boolean;
  compact?: boolean;
}> = ({
  uSim,
  thSim,
  figureLabel="Grafico interattivo",
  title,
  headerControls,
  modalControls,
  hideFigureCaption = false,
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [hoverRow, setHoverRow] = useState<number | null>(null);
  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = useResponsiveSvgHeight(svgEl, W, H, 280, 480);
  const labelW = 148;
  const valueW = 104;
  const padTop = 14;
  const padBottom = 30;
  const barAreaX = labelW;
  const barAreaW = W - labelW - valueW - 14;
  const rowH = (svgH - padTop - padBottom) / 6;

  const rows: Array<{
    key: string;
    labelType: 'heavy' | 'fiss0' | 'burned' | 'spec' | 'burnup' | 'boron';
    plainName: string;
    uVal: number;
    thVal: number;
    fmt: (v: number) => string;
  }> = [
    {
      key: 'heavy',
      labelType: 'heavy',
      plainName: 'Massa pesante',
      uVal: uSim.m_tot_0_kg / 1000,
      thVal: thSim.m_tot_0_kg / 1000,
      fmt: (v) => `${v.toFixed(2)} t`,
    },
    {
      key: 'fiss0',
      labelType: 'fiss0',
      plainName: 'Fissile iniziale',
      uVal: uSim.m_fiss_0_kg,
      thVal: thSim.m_fiss_0_kg,
      fmt: (v) => `${v.toFixed(0)} kg`,
    },
    {
      key: 'burned',
      labelType: 'burned',
      plainName: 'Fissile bruciato',
      uVal: uSim.m_fiss_burned_kg,
      thVal: thSim.m_fiss_burned_kg,
      fmt: (v) => `${v.toFixed(0)} kg`,
    },
    {
      key: 'spec',
      labelType: 'spec',
      plainName: 'Consumo specifico',
      uVal: uSim.specific_fiss_consumption_g_per_MWd,
      thVal: thSim.specific_fiss_consumption_g_per_MWd,
      fmt: (v) => `${v.toFixed(2)} g/MWd`,
    },
    {
      key: 'burnup',
      labelType: 'burnup',
      plainName: 'Burnup di scarica',
      uVal: uSim.discharge_burnup_GWd_per_tHM,
      thVal: thSim.discharge_burnup_GWd_per_tHM,
      fmt: (v) => `${v.toFixed(1)} GWd/t`,
    },
    {
      key: 'boron',
      labelType: 'boron',
      plainName: 'Boro iniziale',
      uVal: uSim.N_V_0_ppm_mass,
      thVal: thSim.N_V_0_ppm_mass,
      fmt: (v) => `${v.toFixed(1)} ppm`,
    },
  ];

  const activeRow = hoverRow !== null ? rows[hoverRow] : null;
  const massProbeBar = activeRow ? (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="mass_balance">
      <span className="probe-time">{activeRow.plainName}</span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        U: {activeRow.fmt(activeRow.uVal)}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
        Th: {activeRow.fmt(activeRow.thVal)}
      </span>
      <span className="probe-sep">·</span>
      <span>Th/U: {(activeRow.thVal / Math.max(activeRow.uVal, 1e-9)).toFixed(2)}×</span>
    </div>
  ) : (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="mass_balance">
      <span className="probe-time">Rapporto Th / U</span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.thorium, fontWeight: 700 }}>
        Carica {(thSim.m_tot_0_kg / Math.max(uSim.m_tot_0_kg, 1e-9)).toFixed(2)}×
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        Consumo {(thSim.specific_fiss_consumption_g_per_MWd / Math.max(uSim.specific_fiss_consumption_g_per_MWd, 1e-9)).toFixed(2)}×
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: CHART_PRESETS.colors.boronText, fontWeight: 700 }}>
        <sup>10</sup>B {(thSim.N_V_0_ppm_mass / Math.max(uSim.N_V_0_ppm_mass, 1e-9)).toFixed(2)}×
      </span>
    </div>
  );

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideFigureCaption={hideFigureCaption}
      headerControls={headerControls}
      probeBar={massProbeBar}
      modalControls={modalControls}
      title={title ?? 'Bilancio Masse & Indicatori Chiave (U vs Th)'}
      compact={compact}
      legendItems={[
        {
          label: (
            <>
              Ciclo Uranio (<MathFormula latex="^{235}\mathrm{U}/^{238}\mathrm{U}" />)
            </>
          ),
          color: THEME.semantic.uranium,
        },
        {
          label: (
            <>
              Ciclo Torio (<MathFormula latex="^{233}\mathrm{U}/^{232}\mathrm{Th}" />)
            </>
          ),
          color: THEME.semantic.thorium,
          dashed: true,
        },
      ]}
      explanation={
        <span>
          Barre normalizzate per riga (valori esatti a destra): il Torio riduce il consumo specifico (<MathFormula latex="\text{g/MWd}" />) ma carica più metallo pesante e richiede maggiore <MathFormula latex="^{10}\text{B}(0)" />.
        </span>
      }
    >
      <svg
        ref={setSvgEl}
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          touchAction: 'pan-y',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        role="img"
        aria-label="Bilancio comparativo a barre orizzontali su massa pesante, fissile iniziale, fissile consumato, consumo specifico, burnup e boro iniziale"
        onPointerLeave={(e) => {
          if (e.pointerType !== 'touch') setHoverRow(null);
        }}
      >
        <defs>
          <linearGradient id={`gradMassU-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={CHART_PRESETS.colors.barUStart} />
            <stop offset="100%" stopColor={THEME.semantic.uranium} />
          </linearGradient>
          <linearGradient id={`gradMassTh-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={CHART_PRESETS.colors.barThStart} />
            <stop offset="100%" stopColor={THEME.semantic.thorium} />
          </linearGradient>
          <pattern id={`hatchMassTh-${uid}`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <line x1="0" y1="0" x2="0" y2="7" stroke={THEME.bg.void} strokeWidth="2.2" strokeOpacity="0.28" />
          </pattern>
        </defs>

        {/* Griglia verticale percentuale normalizzata per riga */}
        {[0, 0.25, 0.5, 0.75, 1.0].map((frac) => {
          const gx = barAreaX + frac * barAreaW;
          return (
            <g key={frac}>
              <line
                x1={gx}
                y1={padTop}
                x2={gx}
                y2={svgH - padBottom}
                stroke={CHART_PRESETS.grid.stroke}
                strokeDasharray={frac === 0 || frac === 1 ? undefined : CHART_PRESETS.grid.dash}
                strokeOpacity={frac === 0 || frac === 1 ? 0.8 : CHART_PRESETS.grid.verticalOpacity}
              />
              <text
                x={gx}
                y={svgH - 11}
                textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
                fill={CHART_STYLE.colors.textMuted}
                fontSize={CHART_STYLE.fontSizes.sub}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                {Math.round(frac * 100)}%
              </text>
            </g>
          );
        })}

        {rows.map((r, idx) => {
          const y0 = padTop + idx * rowH;
          const rowMax = Math.max(r.uVal, r.thVal, 1e-9);
          const uW = Math.max(6, (r.uVal / rowMax) * barAreaW);
          const thW = Math.max(6, (r.thVal / rowMax) * barAreaW);
          const barH = 11;
          const pairH = barH * 2 + 5;
          const uY = y0 + (rowH - pairH) / 2;
          const thY = uY + barH + 5;
          const isHover = hoverRow === idx;

          return (
            <g
              key={r.key}
              onPointerEnter={(e) => {
                if (e.pointerType !== 'touch') setHoverRow(idx);
              }}
              onClick={() => setHoverRow((prev) => (prev === idx ? null : idx))}
              style={{ cursor: 'pointer' }}
            >
              <rect
                x={8}
                y={y0 + 2.5}
                width={W - 16}
                height={rowH - 5}
                rx={CHART_STYLE.radius}
                fill={isHover ? CHART_PRESETS.colors.rowFillHover : CHART_PRESETS.colors.rowFillIdle}
                stroke={isHover ? CHART_PRESETS.colors.scrubBorderIdle : CHART_PRESETS.colors.rowStrokeIdle}
                strokeWidth={1}
              />
              <text
                x={18}
                y={y0 + rowH / 2 + 4}
                fill={isHover ? CHART_STYLE.colors.textPrimary : CHART_STYLE.colors.textSecondary}
                fontSize={CHART_STYLE.fontSizes.badge}
                fontWeight={600}
                fontFamily={CHART_STYLE.fonts.sans}
              >
                {r.labelType === 'heavy' ? (
                  'Massa pesante [t]'
                ) : r.labelType === 'fiss0' ? (
                  'Fissile iniziale [kg]'
                ) : r.labelType === 'burned' ? (
                  'Fissile bruciato [kg]'
                ) : r.labelType === 'spec' ? (
                  'Consumo [g/MWd]'
                ) : r.labelType === 'burnup' ? (
                  'Burnup [GWd/tHM]'
                ) : (
                  <>
                    Veleno <tspan baselineShift="super" fontSize={CHART_STYLE.fontSizes.sub}>10</tspan>B(0) [ppm]
                  </>
                )}
              </text>

              <rect x={barAreaX} y={uY} width={barAreaW} height={barH} rx={3} fill={CHART_PRESETS.colors.barTrackBg} />
              <rect x={barAreaX} y={uY} width={uW} height={barH} rx={3} fill={`url(#gradMassU-${uid})`} />
              <text
                x={W - 16}
                y={uY + 9}
                textAnchor="end"
                fill={THEME.semantic.uranium}
                fontSize={CHART_STYLE.fontSizes.badge}
                fontWeight={700}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                {r.fmt(r.uVal)}
              </text>

              <rect x={barAreaX} y={thY} width={barAreaW} height={barH} rx={3} fill={CHART_PRESETS.colors.barTrackBg} />
              <rect x={barAreaX} y={thY} width={thW} height={barH} rx={3} fill={`url(#gradMassTh-${uid})`} />
              <rect x={barAreaX} y={thY} width={thW} height={barH} rx={3} fill={`url(#hatchMassTh-${uid})`} />
              <line
                x1={barAreaX + 1}
                y1={thY + 0.8}
                x2={barAreaX + thW - 1}
                y2={thY + 0.8}
                stroke={CHART_PRESETS.colors.barThEdge}
                strokeWidth={1.1}
                strokeDasharray="6 3"
                strokeOpacity={0.75}
              />
              <text
                x={W - 16}
                y={thY + 9}
                textAnchor="end"
                fill={THEME.semantic.thorium}
                fontSize={CHART_STYLE.fontSizes.badge}
                fontWeight={700}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                {r.fmt(r.thVal)}
              </text>
            </g>
          );
        })}

        <text
          x={W - 16}
          y={svgH - 11}
          textAnchor="end"
          fill={CHART_STYLE.colors.textMuted}
          fontSize={CHART_STYLE.fontSizes.sub}
          fontFamily={CHART_STYLE.fonts.sans}
        >
          scala % su max riga
        </text>
      </svg>
    </ChartShell>
  );
};

const KINETICS_STEPS_PCM = [-100, 100, 200, 300] as const;

function formatPeriodIt(periodS: number): string {
  if (!Number.isFinite(periodS)) return '∞';
  const abs = Math.abs(periodS);
  const sign = periodS < 0 ? '−' : '+';
  if (abs < 1.0) return `${sign}${(abs * 1000).toFixed(0)} ms`;
  return `${sign}${abs.toFixed(2)} s`;
}

/** 7. Grafico Cap. 4.2: Cinetica Puntiforme Inhour (beta_eff U-235 vs U-233) */
export const PointKineticsChart: React.FC<{
  figureLabel?: string;
  title?: React.ReactNode;
  headerControls?: React.ReactNode;
  modalControls?: React.ReactNode;
  hideFigureCaption?: boolean;
  compact?: boolean;
}> = ({ figureLabel="Grafico interattivo", title, headerControls, modalControls, hideFigureCaption = false, compact = false }) => {
  const uid = useId().replace(/:/g, '');
  const [svgEl, setSvgEl] = useState<SVGSVGElement | null>(null);
  const [rhoPcm, setRhoPcm] = useState<number>(200);
  const [hoverTimeS, setHoverTimeS] = useState<number | null>(null);

  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;
  const svgH = useResponsiveSvgHeight(svgEl, W, H, 260, 520);
  const pad = { ...CHART_STYLE.padding, right: 24 };
  const plotW = W - pad.left - pad.right;
  const plotH = svgH - pad.top - pad.bottom;

  const tMax = 5.0;
  const yMinLog = Math.log10(0.5);
  const yMaxLog = Math.log10(20.0);

  const uKin = useMemo(() => solvePointKineticsStep('U_Pu', rhoPcm, tMax, 120), [rhoPcm]);
  const thKin = useMemo(() => solvePointKineticsStep('Th_U', rhoPcm, tMax, 120), [rhoPcm]);

  const xMap = (t: number) => pad.left + (Math.max(0, Math.min(tMax, t)) / tMax) * plotW;
  const yMapRaw = (pr: number) => {
    const safePr = Math.max(0.05, pr);
    const norm = (Math.log10(safePr) - yMinLog) / (yMaxLog - yMinLog);
    return pad.top + (1 - norm) * plotH;
  };
  const yMap = (pr: number) => Math.max(pad.top, Math.min(svgH - pad.bottom, yMapRaw(pr)));

  const staticKin = useMemo(() => {
    const uBuilt = buildClippedPath(
      uKin.series.map((p) => ({ x: xMap(p.t_s), y: yMapRaw(p.power_ratio) })),
      pad.top,
      svgH - pad.bottom,
    );
    const thBuilt = buildClippedPath(
      thKin.series.map((p) => ({ x: xMap(p.t_s), y: yMapRaw(p.power_ratio) })),
      pad.top,
      svgH - pad.bottom,
    );
    const yBase1 = yMap(1);
    const areaULocal =
      uBuilt.d && uBuilt.firstX !== null && uBuilt.lastX !== null
        ? `${uBuilt.d} L${uBuilt.lastX.toFixed(1)},${yBase1.toFixed(1)} L${uBuilt.firstX.toFixed(1)},${yBase1.toFixed(1)} Z`
        : '';
    return { pathU: uBuilt.d, pathTh: thBuilt.d, areaU: areaULocal };
  }, [uKin.series, thKin.series, svgH]);

  const { pathU, pathTh, areaU } = staticKin;

  const thExitPt = useMemo(() => {
    const idx = thKin.series.findIndex((p) => p.power_ratio > 20.0);
    if (idx <= 0) return null;
    const prev = thKin.series[idx - 1];
    const curr = thKin.series[idx];
    const frac =
      curr.power_ratio > prev.power_ratio
        ? (Math.log10(20.0) - Math.log10(Math.max(0.5, prev.power_ratio))) /
          Math.max(1e-9, Math.log10(curr.power_ratio) - Math.log10(Math.max(0.5, prev.power_ratio)))
        : 0;
    return prev.t_s + Math.max(0, Math.min(1, frac)) * (curr.t_s - prev.t_s);
  }, [thKin.series]);

  // Interpolazione lineare continua su uKin.series e thKin.series per hover fluido al pixel
  const interpKin = (series: Array<{ t_s: number; power_ratio: number }>, t: number) => {
    if (series.length === 0) return { t_s: t, power_ratio: 1 };
    const clampedT = Math.max(0, Math.min(tMax, t));
    const exactIdx = (clampedT / tMax) * (series.length - 1);
    const i0 = Math.max(0, Math.min(series.length - 1, Math.floor(exactIdx)));
    const i1 = Math.min(series.length - 1, i0 + 1);
    const a = series[i0];
    const b = series[i1];
    const f = b.t_s > a.t_s ? Math.max(0, Math.min(1, (clampedT - a.t_s) / (b.t_s - a.t_s))) : 0;
    return {
      t_s: clampedT,
      power_ratio: a.power_ratio + f * (b.power_ratio - a.power_ratio),
    };
  };

  const hoverU = hoverTimeS !== null ? interpKin(uKin.series, hoverTimeS) : null;
  const hoverTh = hoverTimeS !== null ? interpKin(thKin.series, hoverTimeS) : null;
  const fmtPr = (v: number) => (v > 20 ? '> 20×' : `${v.toFixed(2)}×`);

  const kineticsStepControls = (
    <div className="chart-metric-bar" role="group" aria-label="Gradino di reattività in pcm">
      <span className="chart-metric-label">Gradino ρ:</span>
      <SegmentedControl<string>
        ariaLabel="Gradino di reattività in pcm"
        value={String(rhoPcm)}
        onChange={(v) => setRhoPcm(Number(v))}
        options={KINETICS_STEPS_PCM.map((val) => ({
          value: String(val),
          label: val > 0 ? `+${val} pcm` : `${val} pcm`,
        }))}
      />
    </div>
  );

  const kineticsProbeBar = hoverU && hoverTh ? (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="point_kinetics">
      <span className="probe-time">t = {hoverU.t_s.toFixed(2)} s</span>
      <span className="probe-sep">·</span>
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        P(U)/P<sub>0</sub>: {fmtPr(hoverU.power_ratio)}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: thKin.isPromptCritical && hoverTh.power_ratio > 20 ? CHART_PRESETS.colors.alertText : THEME.semantic.thorium, fontWeight: 700 }}>
        P(Th)/P<sub>0</sub>: {fmtPr(hoverTh.power_ratio)}
      </span>
    </div>
  ) : (
    <div className="chart-probe-bar mono" role="status" aria-live="polite" data-probe-bar="point_kinetics">
      <span style={{ color: THEME.semantic.uranium, fontWeight: 700 }}>
        U: {uKin.dollars.toFixed(2)} $ · T {formatPeriodIt(uKin.stablePeriodS)}
      </span>
      <span className="probe-sep">·</span>
      <span style={{ color: thKin.isPromptCritical ? CHART_PRESETS.colors.alertText : THEME.semantic.thorium, fontWeight: 700 }}>
        {thKin.isPromptCritical
          ? `Th: PRONTA (${thKin.dollars.toFixed(2)} $ · T ${formatPeriodIt(thKin.stablePeriodS)})`
          : `Th: ${thKin.dollars.toFixed(2)} $ · T ${formatPeriodIt(thKin.stablePeriodS)}`}
      </span>
    </div>
  );

  return (
    <ChartShell
      figureLabel={figureLabel}
      hideFigureCaption={hideFigureCaption}
      headerControls={headerControls}
      subHeaderControls={kineticsStepControls}
      probeBar={kineticsProbeBar}
      modalControls={modalControls}
      title={
        title ?? (
          <span>
            Transitorio Cinetico 0–5 s (<MathFormula latex="\beta_{\mathrm{eff}}" />: 650 vs 260 pcm)
          </span>
        )
      }
      compact={compact}
      legendItems={[
        {
          label: (
            <>
              Uranio <MathFormula latex="^{235}\mathrm{U}" /> (<MathFormula latex="\beta_{\mathrm{eff}} = 650\,\text{pcm}" />)
            </>
          ),
          color: THEME.semantic.uranium,
        },
        {
          label: (
            <>
              Torio <MathFormula latex="^{233}\mathrm{U}" /> (<MathFormula latex="\beta_{\mathrm{eff}} = 260\,\text{pcm}" />)
            </>
          ),
          color: THEME.semantic.thorium,
          dashed: true,
        },
      ]}
      explanation={
        <span>
          Cinetica puntiforme a 1 gruppo (<MathFormula latex="\Lambda = 2\times 10^{-5}\,\text{s}" />, <MathFormula latex="\lambda = 0.08\,\text{s}^{-1}" />) senza feedback termico: a <span className="mono">+300 pcm</span> il Torio supera <MathFormula latex="1\,\$" /> (criticità pronta).
        </span>
      }
    >
      <svg
        ref={setSvgEl}
        viewBox={`0 0 ${W} ${svgH}`}
        className="chart-svg"
        style={{
          background: CHART_STYLE.colors.bg,
          borderRadius: 10,
          border: `1px solid ${CHART_STYLE.colors.grid}`,
          cursor: 'crosshair',
          touchAction: 'pan-y',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        role="img"
        aria-label={`Risposta di potenza P(t)/P0 in cinetica puntiforme a gradino ${rhoPcm} pcm per Uranio e Torio`}
        {...makeTouchProbeHandlers<number>({
          resolveValue: (e) => {
            const sx = getSvgX(e, W);
            const frac = (sx - pad.left) / plotW;
            return frac >= 0 && frac <= 1 ? frac * tMax : null;
          },
          onChange: setHoverTimeS,
        })}
      >
        <defs>
          <clipPath id={`clipKin-${uid}`}>
            <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
          </clipPath>
          <linearGradient id={`gradKinU-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={THEME.semantic.uranium} stopOpacity="0.18" />
            <stop offset="100%" stopColor={THEME.semantic.uranium} stopOpacity="0.01" />
          </linearGradient>
          <filter id={`glowKin-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={CHART_PRESETS.line.glowStdDev} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {[0.5, 1, 2, 5, 10, 20].map((yv) => (
          <g key={yv}>
            <line
              x1={pad.left}
              y1={yMap(yv)}
              x2={W - pad.right}
              y2={yMap(yv)}
              stroke={yv === 1 ? CHART_PRESETS.grid.baselineStroke : CHART_PRESETS.grid.stroke}
              strokeDasharray={yv === 1 ? undefined : CHART_PRESETS.grid.dash}
            />
            <text
              x={pad.left - 8}
              y={yMap(yv) + 4}
              textAnchor="end"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              {yv < 1 ? yv.toFixed(1) : yv.toFixed(0)}×
            </text>
          </g>
        ))}

        {[0, 1, 2, 3, 4, 5].map((ts) => (
          <g key={ts}>
            <line x1={xMap(ts)} y1={pad.top} x2={xMap(ts)} y2={svgH - pad.bottom} stroke={CHART_PRESETS.grid.stroke} strokeOpacity={CHART_PRESETS.grid.verticalOpacity} />
            <text
              x={xMap(ts)}
              y={svgH - pad.bottom + 16}
              textAnchor="middle"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              {ts} s
            </text>
          </g>
        ))}

        <g clipPath={`url(#clipKin-${uid})`}>
          {rhoPcm > 0 && areaU && <path d={areaU} fill={`url(#gradKinU-${uid})`} />}
          <path d={pathU} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.line.primaryWidth} filter={`url(#glowKin-${uid})`} />
          <path d={pathU} fill="none" stroke={CHART_PRESETS.line.flowColor} strokeWidth={CHART_PRESETS.line.flowWidth} strokeOpacity={CHART_PRESETS.line.flowOpacity} className="svg-dash-flow" />
          <path d={pathTh} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.line.secondaryWidth} strokeDasharray={CHART_PRESETS.line.secondaryDash} filter={`url(#glowKin-${uid})`} />
        </g>

        {thKin.isPromptCritical && (
          <g>
            {thExitPt !== null && (
              <>
                <line
                  x1={xMap(thExitPt)}
                  y1={pad.top}
                  x2={xMap(thExitPt)}
                  y2={svgH - pad.bottom}
                  stroke={THEME.semantic.alert}
                  strokeWidth={1.1}
                  strokeOpacity={0.5}
                  strokeDasharray="3 3"
                />
                <circle cx={xMap(thExitPt)} cy={pad.top + 3} r={4.2} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.alert} strokeWidth={2} />
              </>
            )}
            <rect x={W - pad.right - 246} y={pad.top + 8} width={238} height={22} rx={CHART_STYLE.radius} fill={CHART_PRESETS.colors.alertBoxFill} stroke={THEME.semantic.alert} strokeWidth={1} />
            <text
              x={W - pad.right - 127}
              y={pad.top + 23}
              textAnchor="middle"
              fill={CHART_PRESETS.colors.alertText}
              fontSize={CHART_STYLE.fontSizes.badge}
              fontWeight={700}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              ↑ Th &gt; 1$: T = {formatPeriodIt(thKin.stablePeriodS)} · pronta!
            </text>
          </g>
        )}

        {hoverU && hoverTh && (() => {
          const hx = xMap(hoverU.t_s);
          return (
            <g>
              <line
                x1={hx}
                y1={pad.top}
                x2={hx}
                y2={svgH - pad.bottom}
                stroke={CHART_PRESETS.crosshair.stroke}
                strokeWidth={CHART_PRESETS.crosshair.strokeWidth}
                strokeOpacity={CHART_PRESETS.crosshair.strokeOpacity}
                strokeDasharray={CHART_PRESETS.crosshair.strokeDash}
              />
              {hoverU.power_ratio >= 0.5 && hoverU.power_ratio <= 20 && (
                <>
                  <circle cx={hx} cy={yMap(hoverU.power_ratio)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  <circle cx={hx} cy={yMap(hoverU.power_ratio)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.uranium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={hx} cy={yMap(hoverU.power_ratio)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.uranium} />
                </>
              )}
              {hoverTh.power_ratio >= 0.5 && hoverTh.power_ratio <= 20 && (
                <>
                  <circle cx={hx} cy={yMap(hoverTh.power_ratio)} r={CHART_PRESETS.marker.pulseR} fill="none" stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.pulseStrokeWidth} strokeOpacity={CHART_PRESETS.marker.pulseOpacity} className="pulse-ring-svg" />
                  <circle cx={hx} cy={yMap(hoverTh.power_ratio)} r={CHART_PRESETS.marker.outerR} fill={CHART_STYLE.colors.bg} stroke={THEME.semantic.thorium} strokeWidth={CHART_PRESETS.marker.strokeWidth} />
                  <circle cx={hx} cy={yMap(hoverTh.power_ratio)} r={CHART_PRESETS.marker.innerR} fill={THEME.semantic.thorium} />
                </>
              )}
            </g>
          );
        })()}

        <text
          x={CHART_PRESETS.axis.yTitleX}
          y={pad.top + plotH / 2}
          transform={`rotate(-90 ${CHART_PRESETS.axis.yTitleX} ${pad.top + plotH / 2})`}
          textAnchor="middle"
          fill={CHART_STYLE.colors.textSecondary}
          fontSize={CHART_STYLE.fontSizes.label}
          fontFamily={CHART_STYLE.fonts.sans}
        >
          Potenza relativa P(t) / P<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>0</tspan><tspan dy="-2"> (scala log)</tspan>
        </text>
        <text
          x={pad.left + plotW / 2}
          y={svgH - 10}
          textAnchor="middle"
          fill={CHART_STYLE.colors.textSecondary}
          fontSize={CHART_STYLE.fontSizes.label}
          fontFamily={CHART_STYLE.fonts.sans}
        >
          Tempo dopo il gradino di reattività t [s]
        </text>
      </svg>
    </ChartShell>
  );
};
