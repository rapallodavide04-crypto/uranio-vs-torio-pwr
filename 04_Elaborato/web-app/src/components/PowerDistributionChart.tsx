import React, { useId, useMemo, useRef, useState } from 'react';
import {
  besselJ0,
  CoreParameters,
  F_AXIAL_CYL,
  F_RADIAL_CYL,
  F_TOTAL_CYL,
  J0_1,
} from '../physics/reactorEngine';
import { CHART_STYLE, THEME } from '../design/tokens';
import { ChartShell } from './Charts';
import { SegmentedControl } from './SegmentedControl';
import { MathFormula } from './MathFormula';
import {
  createDoubleTapState,
  registerTapAndCheckDouble,
} from '../utils/touchGestures';

export interface PowerDistributionChartProps {
  core: CoreParameters;
  phiBar: number;
  compact?: boolean;
  hideFigureCaption?: boolean;
  modalControls?: React.ReactNode;
  headerControls?: React.ReactNode;
}

type PowerViewMode = 'map2d' | 'surface3d';

interface ColorStop {
  t: number;
  r: number;
  g: number;
  b: number;
  hex: string;
}

const THERMAL_STOPS: ReadonlyArray<ColorStop> = [
  { t: 0.0, r: 7, g: 11, b: 20, hex: '#070B14' },
  { t: 0.22, r: 22, g: 78, b: 99, hex: '#164E63' },
  { t: 0.46, r: 14, g: 165, b: 233, hex: '#0EA5E9' },
  { t: 0.72, r: 245, g: 158, b: 11, hex: '#F59E0B' },
  { t: 0.90, r: 254, g: 240, b: 138, hex: '#FEF08A' },
  { t: 1.0, r: 255, g: 255, b: 255, hex: '#FFFFFF' },
];

function sampleThermalRgb(tRaw: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, tRaw));
  for (let i = 0; i < THERMAL_STOPS.length - 1; i++) {
    const a = THERMAL_STOPS[i];
    const b = THERMAL_STOPS[i + 1];
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return [
        Math.round(a.r + (b.r - a.r) * f),
        Math.round(a.g + (b.g - a.g) * f),
        Math.round(a.b + (b.b - a.b) * f),
      ];
    }
  }
  const last = THERMAL_STOPS[THERMAL_STOPS.length - 1];
  return [last.r, last.g, last.b];
}

function sampleThermalCss(tRaw: number, shade = 1.0): string {
  const [r, g, b] = sampleThermalRgb(tRaw);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * shade)));
  return `rgb(${clamp(r)}, ${clamp(g)}, ${clamp(b)})`;
}

function qNorm(u: number, v: number): number {
  const rAbs = Math.min(1, Math.abs(u));
  const zAbs = Math.min(1, Math.abs(v));
  return Math.max(0, besselJ0(J0_1 * rAbs) * Math.cos((Math.PI / 2) * zAbs));
}

function solveUForLevel(level: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 26; i++) {
    const mid = 0.5 * (lo + hi);
    if (besselJ0(J0_1 * mid) >= level) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function buildContourPointsUV(level: number, nSamples = 36): Array<[number, number]> {
  const uMax = solveUForLevel(level);
  const q1: Array<[number, number]> = [];
  for (let i = 0; i <= nSamples; i++) {
    const frac = i / nSamples;
    const u = frac * uMax;
    const j0 = Math.max(level, besselJ0(J0_1 * u));
    const ratio = Math.max(-1, Math.min(1, level / j0));
    const v = (2 / Math.PI) * Math.acos(ratio);
    q1.push([u, v]);
  }
  // Chiudi nei 4 quadranti (r, z): Q1 (u+, v+) -> Q4 (u+, v-) -> Q3 (u-, v-) -> Q2 (u-, v+)
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < q1.length; i++) ring.push([q1[i][0], q1[i][1]]);
  for (let i = q1.length - 2; i >= 0; i--) ring.push([q1[i][0], -q1[i][1]]);
  for (let i = 1; i < q1.length; i++) ring.push([-q1[i][0], -q1[i][1]]);
  for (let i = q1.length - 2; i >= 1; i--) ring.push([-q1[i][0], q1[i][1]]);
  return ring;
}

function getSvgCoords(
  e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>,
  viewW: number,
  viewH: number,
): { sx: number; sy: number } {
  const rect = e.currentTarget.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return { sx: 0, sy: 0 };
  const scale = Math.min(rect.width / viewW, rect.height / viewH);
  const offsetX = (rect.width - viewW * scale) * 0.5;
  const offsetY = (rect.height - viewH * scale) * 0.5;
  return {
    sx: (e.clientX - rect.left - offsetX) / Math.max(1e-6, scale),
    sy: (e.clientY - rect.top - offsetY) / Math.max(1e-6, scale),
  };
}

/** 1b. Grafico Cap. 1: Distribuzione spaziale 2D/3D della densita' di potenza q'''(r, z) [MW/m^3] */
export const PowerDistributionChart: React.FC<PowerDistributionChartProps> = ({
  core,
  phiBar,
  compact = false,
  hideFigureCaption = false,
  modalControls,
  headerControls,
}) => {
  const uid = useId().replace(/:/g, '');
  const [viewMode, setViewMode] = useState<PowerViewMode>('map2d');
  const [hoverProbe, setHoverProbe] = useState<{ u: number; v: number } | null>(null);
  const [pinnedProbe, setPinnedProbe] = useState<{ u: number; v: number } | null>(null);
  const [azimuthDeg, setAzimuthDeg] = useState<number>(36);
  const [elevationDeg, setElevationDeg] = useState<number>(28);
  const [dragging3D, setDragging3D] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; az: number; el: number; moved: number } | null>(null);
  const doubleTap3DRef = useRef(createDoubleTapState());

  const activeProbe = pinnedProbe ?? hoverProbe;

  const W = CHART_STYLE.viewBoxWidth;
  const H = CHART_STYLE.viewBoxHeight;

  const qAvg = core.power_density_avg_MW_m3;
  const qPeak = core.power_density_peak_MW_m3;
  const avgFrac = 1 / F_TOTAL_CYL;
  const rHalf = core.R_cm;
  const hHalf = core.H_cm / 2;

  // Raster 160x120 ad alta risoluzione della sezione meridiana completa (-R..+R, -H/2..+H/2)
  const heatmapUrl = useMemo(() => {
    if (typeof document === 'undefined') return null;
    const cw = 160;
    const ch = 120;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const img = ctx.createImageData(cw, ch);
    const data = img.data;
    for (let py = 0; py < ch; py++) {
      const v = 1 - ((py + 0.5) / ch) * 2;
      for (let px = 0; px < cw; px++) {
        const u = ((px + 0.5) / cw) * 2 - 1;
        const [r, g, b] = sampleThermalRgb(qNorm(u, v));
        const idx = (py * cw + px) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    try {
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }, []);

  // Contorni analitici chiusi precomputati (20%, 40%, 60%, 80% di q'''_max)
  const contourRings = useMemo(
    () =>
      [0.2, 0.4, 0.6, 0.8].map((lvl) => ({
        level: lvl,
        ring: buildContourPointsUV(lvl, 34),
      })),
    [],
  );

  const avgContour3D = useMemo(() => buildContourPointsUV(avgFrac, 44), [avgFrac]);

  // Geometria vista 2D (box mappa + profili marginali sincronizzati + colorbar)
  const box2dX = 56;
  const box2dY = 14;
  const box2dW = 342;
  const box2dH = 194;
  const aspect = Math.max(0.42, Math.min(2.05, core.H_over_D));
  let mapW = box2dW;
  let mapH = mapW * aspect;
  if (mapH > box2dH) {
    mapH = box2dH;
    mapW = mapH / aspect;
  }
  const mapX = box2dX + (box2dW - mapW) * 0.5;
  const mapY = box2dY + (box2dH - mapH) * 0.5;

  const uToX = (u: number) => mapX + ((u + 1) * 0.5) * mapW;
  const vToY = (v: number) => mapY + ((1 - v) * 0.5) * mapH;

  const activeU = activeProbe?.u ?? 0;
  const activeV = activeProbe?.v ?? 0;
  const probeFrac = qNorm(activeU, activeV);
  const probeQ = qPeak * probeFrac;
  const probePhi = F_TOTAL_CYL * phiBar * probeFrac;
  const probeRCm = activeU * rHalf;
  const probeZCm = activeV * hHalf;

  // Profili marginali (radiale sotto la mappa, assiale a destra della mappa)
  const radPlotTop = 228;
  const radPlotH = 52;
  const radPlotBot = radPlotTop + radPlotH;
  const axPlotLeft = 414;
  const axPlotW = 84;
  const axPlotRight = axPlotLeft + axPlotW;

  const radialProfilePath = useMemo(() => {
    const pts: string[] = [];
    const nPts = 64;
    for (let i = 0; i <= nPts; i++) {
      const u = -1 + (2 * i) / nPts;
      const x = mapX + ((u + 1) * 0.5) * mapW;
      const y = radPlotBot - qNorm(u, activeV) * radPlotH;
      pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [mapX, mapW, activeV]);

  const radialCenterRefPath = useMemo(() => {
    const pts: string[] = [];
    const nPts = 64;
    for (let i = 0; i <= nPts; i++) {
      const u = -1 + (2 * i) / nPts;
      const x = mapX + ((u + 1) * 0.5) * mapW;
      const y = radPlotBot - qNorm(u, 0) * radPlotH;
      pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [mapX, mapW]);

  const axialProfilePath = useMemo(() => {
    const pts: string[] = [];
    const nPts = 64;
    for (let i = 0; i <= nPts; i++) {
      const v = 1 - (2 * i) / nPts;
      const x = axPlotLeft + qNorm(activeU, v) * axPlotW;
      const y = mapY + ((1 - v) * 0.5) * mapH;
      pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [mapY, mapH, activeU]);

  const axialCenterRefPath = useMemo(() => {
    const pts: string[] = [];
    const nPts = 64;
    for (let i = 0; i <= nPts; i++) {
      const v = 1 - (2 * i) / nPts;
      const x = axPlotLeft + qNorm(0, v) * axPlotW;
      const y = mapY + ((1 - v) * 0.5) * mapH;
      pts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [mapY, mapH]);

  // Colorbar comune a destra
  const cbX = 542;
  const cbW = 14;
  const cbTop = 18;
  const cbBot = 204;
  const cbH = cbBot - cbTop;
  const cbAvgY = cbBot - avgFrac * cbH;

  // Dati precomputati per la superficie assonometrica 3D (griglia 22x22)
  const scene3d = useMemo(() => {
    const N = 22;
    const az = (azimuthDeg * Math.PI) / 180;
    const el = (elevationDeg * Math.PI) / 180;
    const cosA = Math.cos(az);
    const sinA = Math.sin(az);
    const sinE = Math.sin(el);
    const cosE = Math.cos(el);
    const zAspect = Math.max(0.76, Math.min(1.24, Math.sqrt(core.H_over_D)));
    const scaleXY = 142;
    const scaleH = 126;
    const cx = 262;
    const cy = 206;

    const project = (u: number, v: number, w: number) => {
      const xw = u;
      const yw = v * zAspect;
      const rx = xw * cosA - yw * sinA;
      const ry = xw * sinA + yw * cosA;
      const sx = cx + rx * scaleXY;
      const sy = cy - ry * sinE * scaleXY * 0.62 - w * cosE * scaleH;
      return { sx, sy, depth: ry };
    };

    const pts: Array<Array<{ sx: number; sy: number; w: number; depth: number }>> = [];
    for (let iu = 0; iu <= N; iu++) {
      const u = -1 + (2 * iu) / N;
      const row: Array<{ sx: number; sy: number; w: number; depth: number }> = [];
      for (let iv = 0; iv <= N; iv++) {
        const v = -1 + (2 * iv) / N;
        const w = qNorm(u, v);
        const p = project(u, v, w);
        row.push({ sx: p.sx, sy: p.sy, w, depth: p.depth });
      }
      pts.push(row);
    }

    interface QuadFace {
      d: string;
      fill: string;
      depth: number;
      wAvg: number;
    }
    const belowFaces: QuadFace[] = [];
    const aboveFaces: QuadFace[] = [];

    for (let iu = 0; iu < N; iu++) {
      for (let iv = 0; iv < N; iv++) {
        const p00 = pts[iu][iv];
        const p10 = pts[iu + 1][iv];
        const p11 = pts[iu + 1][iv + 1];
        const p01 = pts[iu][iv + 1];
        const wAvg = 0.25 * (p00.w + p10.w + p11.w + p01.w);
        const depth = 0.25 * (p00.depth + p10.depth + p11.depth + p01.depth);
        // Leggera ombreggiatura direzionale dalla pendenza locale
        const dwU = (p10.w - p00.w + (p11.w - p01.w)) * 0.5;
        const dwV = (p01.w - p00.w + (p11.w - p10.w)) * 0.5;
        const shade = Math.max(0.76, Math.min(1.08, 0.96 - dwU * 0.55 * cosA + dwV * 0.45 * sinA));
        const face: QuadFace = {
          d: `M${p00.sx.toFixed(1)},${p00.sy.toFixed(1)} L${p10.sx.toFixed(1)},${p10.sy.toFixed(1)} L${p11.sx.toFixed(1)},${p11.sy.toFixed(1)} L${p01.sx.toFixed(1)},${p01.sy.toFixed(1)} Z`,
          fill: sampleThermalCss(wAvg, shade),
          depth,
          wAvg,
        };
        if (wAvg < avgFrac) belowFaces.push(face);
        else aboveFaces.push(face);
      }
    }
    // Painter's algorithm (lontano -> vicino: depth maggiore piu' distante dallo schermo)
    belowFaces.sort((a, b) => b.depth - a.depth);
    aboveFaces.sort((a, b) => b.depth - a.depth);

    const baseCorners = [
      project(-1, -1, 0),
      project(1, -1, 0),
      project(1, 1, 0),
      project(-1, 1, 0),
    ];
    const basePoly = baseCorners.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ');

    const avgPlaneCorners = [
      project(-1, -1, avgFrac),
      project(1, -1, avgFrac),
      project(1, 1, avgFrac),
      project(-1, 1, avgFrac),
    ];
    const avgPlanePoly = avgPlaneCorners.map((p) => `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`).join(' ');

    const ringProjected = avgContour3D.map(([u, v]) => project(u, v, avgFrac));
    const avgRingBackSegs: string[] = [];
    const avgRingFrontSegs: string[] = [];
    for (let i = 0; i < ringProjected.length; i++) {
      const a = ringProjected[i];
      const b = ringProjected[(i + 1) % ringProjected.length];
      const seg = `M${a.sx.toFixed(1)},${a.sy.toFixed(1)} L${b.sx.toFixed(1)},${b.sy.toFixed(1)}`;
      if (0.5 * (a.depth + b.depth) > 0) avgRingBackSegs.push(seg);
      else avgRingFrontSegs.push(seg);
    }

    const baseGridLines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let k = -0.5; k <= 0.51; k += 0.5) {
      const a = project(k, -1, 0);
      const b = project(k, 1, 0);
      baseGridLines.push({ x1: a.sx, y1: a.sy, x2: b.sx, y2: b.sy });
      const c = project(-1, k, 0);
      const d = project(1, k, 0);
      baseGridLines.push({ x1: c.sx, y1: c.sy, x2: d.sx, y2: d.sy });
    }

    const pCenterBase = project(0, 0, 0);
    const pCenterAvg = project(0, 0, avgFrac);
    const pCenterPeak = project(0, 0, 1);
    const rNeg = project(0, -1.16, 0);
    const rPos = project(0, 1.16, 0);
    const rAxisLabelPos = rNeg.depth <= rPos.depth ? rNeg : rPos;
    const zNeg = project(-1.18, 0, 0);
    const zPos = project(1.18, 0, 0);
    const zAxisLabelPos = zPos.depth <= zNeg.depth ? zPos : zNeg;

    return {
      belowFaces,
      aboveFaces,
      basePoly,
      avgPlanePoly,
      avgRingBackPath: avgRingBackSegs.join(' '),
      avgRingFrontPath: avgRingFrontSegs.join(' '),
      baseGridLines,
      pCenterBase,
      pCenterAvg,
      pCenterPeak,
      rAxisLabelPos,
      zAxisLabelPos,
    };
  }, [azimuthDeg, elevationDeg, core.H_over_D, avgFrac, avgContour3D]);

  const isCenterDefault = activeProbe === null;

  return (
    <ChartShell
      figureLabel="Grafico interattivo"
      hideFigureCaption={hideFigureCaption}
      headerControls={headerControls}
      modalControls={modalControls}
      title={
        <span>
          Densità di Potenza <MathFormula latex="q'''(r,z)" /> (Modello Helmholtz)
        </span>
      }
      compact={compact}
      legendItems={[
        {
          label: (
            <span>
              Picco <MathFormula latex={`q'''_{\\max} = ${qPeak.toFixed(1)}\\;\\text{MW/m}^3`} />
            </span>
          ),
          color: '#FEF08A',
        },
        {
          label: (
            <span>
              Media <MathFormula latex={`\\bar{q}''' = ${qAvg.toFixed(1)}\\;\\text{MW/m}^3`} /> (<MathFormula latex={`F_q = ${F_TOTAL_CYL.toFixed(2)}`} />)
            </span>
          ),
          color: THEME.semantic.uranium,
          dashed: true,
        },
        {
          label: 'Taglio radiale (z sonda)',
          color: THEME.semantic.thorium,
        },
        {
          label: 'Taglio assiale (r sonda)',
          color: THEME.semantic.uranium,
        },
      ]}
      explanation={
        <span>
          Distribuzione analitica <MathFormula latex="q'''(r,z) = q'''_{\max} J_0(\nu_0 r/R)\cos(\pi z/H)" /> con{' '}
          <MathFormula latex={`F_r = ${F_RADIAL_CYL.toFixed(2)}`} />, <MathFormula latex={`F_z = ${F_AXIAL_CYL.toFixed(2)}`} /> e{' '}
          <MathFormula latex={`F_q = ${F_TOTAL_CYL.toFixed(2)}`} />.
        </span>
      }
    >
      <div
        className="no-print power-subbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <SegmentedControl<PowerViewMode>
            ariaLabel="Modalità di visualizzazione densità di potenza"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'map2d', label: 'Mappa 2D' },
              { value: 'surface3d', label: 'Superficie 3D' },
            ]}
          />
          {viewMode === 'map2d' && pinnedProbe !== null && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setPinnedProbe(null)}
              title="Sblocca la sonda fissata nella mappa 2D"
            >
              ↺ Sblocca
            </button>
          )}
          {viewMode === 'surface3d' && (Math.round(azimuthDeg) !== 36 || Math.round(elevationDeg) !== 28) && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setAzimuthDeg(36);
                setElevationDeg(28);
              }}
              title="Ripristina vista 3D iniziale"
            >
              ↺ Reset
            </button>
          )}
        </div>
        {viewMode === 'map2d' ? (
          <div className="chart-probe-bar power-probe-bar mono" role="status" aria-live="polite" data-probe-bar="power2d">
            <span>r = {probeRCm.toFixed(0)} cm</span>
            <span className="probe-sep">·</span>
            <span>z = {probeZCm.toFixed(0)} cm</span>
            <span className="probe-sep">·</span>
            <span style={{ color: '#FEF08A', fontWeight: 700 }}>
              q&apos;&apos;&apos; = {probeQ.toFixed(1)} MW/m³ ({(probeQ / Math.max(qAvg, 1e-6)).toFixed(2)}×)
            </span>
            <span className="probe-sep">·</span>
            <span style={{ color: THEME.semantic.uranium }}>
              Φ = {probePhi.toExponential(2)} n/cm²s
            </span>
            {pinnedProbe && <span className="probe-tag">fissata</span>}
            {isCenterDefault && <span className="probe-tag">centro</span>}
          </div>
        ) : (
          <span
            className="mono"
            style={{
              fontSize: '0.72rem',
              color: THEME.text.secondary,
              whiteSpace: 'nowrap',
            }}
          >
            H/D = {core.H_over_D.toFixed(3)} · Az {Math.round(azimuthDeg)}° · El {Math.round(elevationDeg)}°
          </span>
        )}
      </div>

      {viewMode === 'map2d' ? (
        <svg
          viewBox={`0 0 ${W} ${H}`}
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
          aria-label="Mappa termica bidimensionale della densità di potenza nel nocciolo cilindrico con profili radiale e assiale sincronizzati"
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch') return;
            const { sx, sy } = getSvgCoords(e, W, H);
            if (sx >= mapX && sx <= mapX + mapW && sy >= mapY && sy <= mapY + mapH) {
              const u = Math.max(-1, Math.min(1, ((sx - mapX) / mapW) * 2 - 1));
              const v = Math.max(-1, Math.min(1, 1 - ((sy - mapY) / mapH) * 2));
              setHoverProbe({ u, v });
            }
          }}
          onPointerMove={(e) => {
            if (e.pointerType === 'touch' && e.buttons === 0 && e.pressure === 0) return;
            const { sx, sy } = getSvgCoords(e, W, H);
            if (sx >= mapX && sx <= mapX + mapW && sy >= mapY && sy <= mapY + mapH) {
              const u = ((sx - mapX) / mapW) * 2 - 1;
              const v = 1 - ((sy - mapY) / mapH) * 2;
              setHoverProbe({
                u: Math.max(-1, Math.min(1, u)),
                v: Math.max(-1, Math.min(1, v)),
              });
            } else {
              setHoverProbe(null);
            }
          }}
          onClick={(e) => {
            const { sx, sy } = getSvgCoords(e, W, H);
            if (sx >= mapX && sx <= mapX + mapW && sy >= mapY && sy <= mapY + mapH) {
              const u = Math.max(-1, Math.min(1, ((sx - mapX) / mapW) * 2 - 1));
              const v = Math.max(-1, Math.min(1, 1 - ((sy - mapY) / mapH) * 2));
              setPinnedProbe((prev) =>
                prev && Math.hypot(prev.u - u, prev.v - v) < 0.06 ? null : { u, v },
              );
            } else {
              setPinnedProbe(null);
            }
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== 'touch') setHoverProbe(null);
          }}
        >
          <defs>
            <linearGradient id={`cb-grad-${uid}`} x1="0" y1="1" x2="0" y2="0">
              {THERMAL_STOPS.map((st) => (
                <stop key={st.t} offset={`${(st.t * 100).toFixed(0)}%`} stopColor={st.hex} />
              ))}
            </linearGradient>
            <clipPath id={`map-clip-${uid}`}>
              <rect x={mapX} y={mapY} width={mapW} height={mapH} rx={2} />
            </clipPath>
          </defs>

          {/* Mappa raster continua q'''(r,z) */}
          <g clipPath={`url(#map-clip-${uid})`}>
            {heatmapUrl && (
              <image
                href={heatmapUrl}
                x={mapX}
                y={mapY}
                width={mapW}
                height={mapH}
                preserveAspectRatio="none"
              />
            )}

            {/* Isolinee analitiche chiuse di isopotenza */}
            {contourRings.map(({ level, ring }) => {
              const d =
                ring
                  .map(([u, v], idx) => `${idx === 0 ? 'M' : 'L'}${uToX(u).toFixed(1)},${vToY(v).toFixed(1)}`)
                  .join(' ') + ' Z';
              const topV = (2 / Math.PI) * Math.acos(Math.min(1, level));
              const lblY = vToY(topV);
              const showPill = !(mapH < 170 && Math.abs(level - 0.4) < 0.05);
              return (
                <g key={level}>
                  <path
                    d={d}
                    fill="none"
                    stroke={level >= 0.6 ? '#070B14' : '#E0F2FE'}
                    strokeOpacity={level >= 0.6 ? 0.55 : 0.65}
                    strokeWidth={1.1}
                  />
                  {showPill && (
                    <>
                      <rect
                        data-contour-badge="true"
                        x={uToX(0) - 16}
                        y={lblY - 6}
                        width={32}
                        height={12}
                        rx={3}
                        fill={CHART_STYLE.colors.bg}
                        fillOpacity={0.78}
                      />
                      <text
                        data-contour-badge="true"
                        x={uToX(0)}
                        y={lblY + 3}
                        textAnchor="middle"
                        fill={CHART_STYLE.colors.textPrimary}
                        fontSize={CHART_STYLE.fontSizes.sub}
                        fontFamily={CHART_STYLE.fonts.mono}
                        fontWeight={600}
                      >
                        {(level * qPeak).toFixed(0)}
                      </text>
                    </>
                  )}
                </g>
              );
            })}

            {/* Assi centrali r=0 e z=0 */}
            <line
              x1={uToX(0)}
              y1={mapY}
              x2={uToX(0)}
              y2={mapY + mapH}
              stroke="#E2E8F0"
              strokeOpacity={0.22}
              strokeDasharray="3 4"
            />
            <line
              x1={mapX}
              y1={vToY(0)}
              x2={mapX + mapW}
              y2={vToY(0)}
              stroke="#E2E8F0"
              strokeOpacity={0.22}
              strokeDasharray="3 4"
            />

            {/* Sonda a croce interattiva o marcatore neutro al centro */}
            {activeProbe ? (
              <g>
                <line
                  x1={uToX(activeU)}
                  y1={mapY}
                  x2={uToX(activeU)}
                  y2={mapY + mapH}
                  stroke={THEME.semantic.uranium}
                  strokeWidth={1.1}
                  strokeDasharray={pinnedProbe ? undefined : '3 3'}
                />
                <line
                  x1={mapX}
                  y1={vToY(activeV)}
                  x2={mapX + mapW}
                  y2={vToY(activeV)}
                  stroke={THEME.semantic.thorium}
                  strokeWidth={1.1}
                  strokeDasharray={pinnedProbe ? undefined : '3 3'}
                />
                <circle
                  cx={uToX(activeU)}
                  cy={vToY(activeV)}
                  r={4.2}
                  fill="none"
                  stroke={pinnedProbe ? '#FEF08A' : '#FFFFFF'}
                  strokeWidth={pinnedProbe ? 2.0 : 1.6}
                />
              </g>
            ) : (
              <g style={{ pointerEvents: 'none' }}>
                <circle
                  cx={uToX(0)}
                  cy={vToY(0)}
                  r={4.5}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity={0.55}
                  strokeWidth={1.2}
                />
                <circle cx={uToX(0)} cy={vToY(0)} r={1.6} fill="#FEF08A" />
              </g>
            )}
          </g>

          {/* Cornice geometria cilindrica e quote assiali sinistre */}
          <rect
            x={mapX}
            y={mapY}
            width={mapW}
            height={mapH}
            fill="none"
            stroke={CHART_STYLE.colors.border}
            strokeWidth={1.2}
            rx={2}
          />
          <text
            x={mapX - 6}
            y={mapY + 9}
            textAnchor="end"
            fill={CHART_STYLE.colors.textMuted}
            fontSize={CHART_STYLE.fontSizes.sub}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            +{hHalf.toFixed(0)}
          </text>
          <text
            x={mapX - 6}
            y={vToY(0) + 3}
            textAnchor="end"
            fill={CHART_STYLE.colors.textMuted}
            fontSize={CHART_STYLE.fontSizes.sub}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            z=0
          </text>
          <text
            x={mapX - 6}
            y={mapY + mapH - 1}
            textAnchor="end"
            fill={CHART_STYLE.colors.textMuted}
            fontSize={CHART_STYLE.fontSizes.sub}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            −{hHalf.toFixed(0)}
          </text>

          {/* Profilo marginale inferiore: taglio radiale q'''(r, z_probe) */}
          <g>
            <rect
              x={mapX}
              y={radPlotTop}
              width={mapW}
              height={radPlotH}
              fill={CHART_STYLE.colors.surface}
              fillOpacity={0.35}
              stroke={CHART_STYLE.colors.grid}
              rx={3}
            />
            <line
              x1={mapX}
              y1={radPlotBot - avgFrac * radPlotH}
              x2={mapX + mapW}
              y2={radPlotBot - avgFrac * radPlotH}
              stroke={THEME.semantic.uranium}
              strokeWidth={1.0}
              strokeDasharray="3 3"
              strokeOpacity={0.8}
            />
            {Math.abs(activeV) > 0.03 && (
              <path
                d={radialCenterRefPath}
                fill="none"
                stroke={THEME.semantic.thorium}
                strokeOpacity={0.28}
                strokeWidth={1.1}
                strokeDasharray="3 3"
              />
            )}
            <path
              d={radialProfilePath}
              fill="none"
              stroke={THEME.semantic.thorium}
              strokeWidth={1.9}
            />
            <circle
              cx={uToX(activeU)}
              cy={radPlotBot - probeFrac * radPlotH}
              r={3.2}
              fill={THEME.semantic.thorium}
              stroke={CHART_STYLE.colors.bg}
              strokeWidth={1.2}
            />
            <text
              x={mapX + 2}
              y={radPlotBot + 13}
              textAnchor="start"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              −{rHalf.toFixed(0)}
            </text>
            {mapW >= 175 ? (
              <text
                x={uToX(0)}
                y={radPlotBot + 13}
                textAnchor="middle"
                fill={CHART_STYLE.colors.textMuted}
                fontSize={CHART_STYLE.fontSizes.sub}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                r [cm] · z={probeZCm.toFixed(0)}
              </text>
            ) : (
              <text
                x={mapX + mapW + 8}
                y={radPlotBot - radPlotH * 0.5 + 4}
                textAnchor="start"
                fill={CHART_STYLE.colors.textMuted}
                fontSize={CHART_STYLE.fontSizes.sub}
                fontFamily={CHART_STYLE.fonts.mono}
              >
                r [cm] (z={probeZCm.toFixed(0)})
              </text>
            )}
            <text
              x={mapX + mapW - 2}
              y={radPlotBot + 13}
              textAnchor="end"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              +{rHalf.toFixed(0)}
            </text>
          </g>

          {/* Profilo marginale destro: taglio assiale q'''(r_probe, z) */}
          <g>
            <rect
              x={axPlotLeft}
              y={mapY}
              width={axPlotW}
              height={mapH}
              fill={CHART_STYLE.colors.surface}
              fillOpacity={0.35}
              stroke={CHART_STYLE.colors.grid}
              rx={3}
            />
            <line
              x1={axPlotLeft + avgFrac * axPlotW}
              y1={mapY}
              x2={axPlotLeft + avgFrac * axPlotW}
              y2={mapY + mapH}
              stroke={THEME.semantic.uranium}
              strokeWidth={1.0}
              strokeDasharray="3 3"
              strokeOpacity={0.8}
            />
            {Math.abs(activeU) > 0.03 && (
              <path
                d={axialCenterRefPath}
                fill="none"
                stroke={THEME.semantic.uranium}
                strokeOpacity={0.28}
                strokeWidth={1.1}
                strokeDasharray="3 3"
              />
            )}
            <path
              d={axialProfilePath}
              fill="none"
              stroke={THEME.semantic.uranium}
              strokeWidth={1.9}
            />
            <circle
              cx={axPlotLeft + probeFrac * axPlotW}
              cy={vToY(activeV)}
              r={3.2}
              fill={THEME.semantic.uranium}
              stroke={CHART_STYLE.colors.bg}
              strokeWidth={1.2}
            />
            <text
              x={axPlotLeft + axPlotW * 0.5}
              y={mapY + mapH + 13}
              textAnchor="middle"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              r={probeRCm.toFixed(0)} cm
            </text>
          </g>

          {/* Colorbar verticale a destra con media q''' evidenziata */}
          <g>
            <rect
              x={cbX}
              y={cbTop}
              width={cbW}
              height={cbH}
              fill={`url(#cb-grad-${uid})`}
              stroke={CHART_STYLE.colors.border}
              rx={2}
            />
            <line
              x1={cbX - 3}
              y1={cbAvgY}
              x2={cbX + cbW + 4}
              y2={cbAvgY}
              stroke={THEME.semantic.uranium}
              strokeWidth={2.0}
            />
            <text
              x={cbX + cbW + 7}
              y={cbTop + 8}
              textAnchor="start"
              fill="#FEF08A"
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
              fontWeight={700}
            >
              {qPeak.toFixed(0)}
            </text>
            <text
              x={cbX + cbW + 7}
              y={cbAvgY + 4}
              textAnchor="start"
              fill={THEME.semantic.uranium}
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
              fontWeight={700}
            >
              {qAvg.toFixed(1)}
            </text>
            <text
              x={cbX + cbW + 7}
              y={cbAvgY + 15}
              textAnchor="start"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.sans}
            >
              media
            </text>
            <text
              x={cbX + cbW + 7}
              y={cbBot}
              textAnchor="start"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              0
            </text>
            <text
              x={cbX + cbW * 0.5}
              y={cbBot + 16}
              textAnchor="middle"
              fill={CHART_STYLE.colors.textSecondary}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              MW/m³
            </text>
          </g>

        </svg>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="chart-svg"
          style={{
            background: CHART_STYLE.colors.bg,
            borderRadius: 10,
            border: `1px solid ${CHART_STYLE.colors.grid}`,
            cursor: dragging3D ? 'grabbing' : 'grab',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
          role="img"
          tabIndex={0}
          aria-label="Superficie assonometrica 3D della densità di potenza q'''(r,z) con piano della media volumetrica e picco Fq"
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setAzimuthDeg((az) => ((az - 10) % 360 + 360) % 360);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setAzimuthDeg((az) => (az + 10) % 360);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setElevationDeg((el) => Math.min(62, el + 6));
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setElevationDeg((el) => Math.max(10, el - 6));
            }
          }}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            dragStartRef.current = { x: e.clientX, y: e.clientY, az: azimuthDeg, el: elevationDeg, moved: 0 };
            setDragging3D(true);
          }}
          onPointerMove={(e) => {
            if (!dragStartRef.current) return;
            const dx = e.clientX - dragStartRef.current.x;
            const dy = e.clientY - dragStartRef.current.y;
            dragStartRef.current.moved = Math.max(dragStartRef.current.moved, Math.hypot(dx, dy));
            setAzimuthDeg(((dragStartRef.current.az + dx * 0.5) % 360 + 360) % 360);
            setElevationDeg(Math.max(10, Math.min(62, dragStartRef.current.el + dy * 0.35)));
          }}
          onPointerUp={(e) => {
            const moved = dragStartRef.current?.moved ?? 999;
            dragStartRef.current = null;
            setDragging3D(false);
            if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            if (e.pointerType === 'touch' && moved < 12 && registerTapAndCheckDouble(doubleTap3DRef.current, e.clientX, e.clientY)) {
              setAzimuthDeg(36);
              setElevationDeg(28);
            }
          }}
          onPointerCancel={() => {
            dragStartRef.current = null;
            setDragging3D(false);
          }}
          onLostPointerCapture={() => {
            dragStartRef.current = null;
            setDragging3D(false);
          }}
          onDoubleClick={() => {
            setAzimuthDeg(36);
            setElevationDeg(28);
          }}
        >
          <defs>
            <linearGradient id={`cb3d-grad-${uid}`} x1="0" y1="1" x2="0" y2="0">
              {THERMAL_STOPS.map((st) => (
                <stop key={st.t} offset={`${(st.t * 100).toFixed(0)}%`} stopColor={st.hex} />
              ))}
            </linearGradient>
          </defs>

          {/* Base cilindrica rettificata a quota 0 */}
          <polygon
            points={scene3d.basePoly}
            fill={CHART_STYLE.colors.surface}
            fillOpacity={0.35}
            stroke={CHART_STYLE.colors.border}
            strokeWidth={1.0}
          />
          {scene3d.baseGridLines.map((gl, idx) => (
            <line
              key={idx}
              x1={gl.x1}
              y1={gl.y1}
              x2={gl.x2}
              y2={gl.y2}
              stroke={CHART_STYLE.colors.grid}
              strokeDasharray="2 3"
            />
          ))}

          {/* Facce 3D sotto la quota della densita' media */}
          <g>
            {scene3d.belowFaces.map((f, idx) => (
              <path
                key={idx}
                d={f.d}
                fill={f.fill}
                stroke="#FFFFFF"
                strokeOpacity={0.12}
                strokeWidth={0.45}
              />
            ))}
          </g>

          {/* Piano orizzontale semitrasparente ciano a quota media q'''_bar = q'''_max / F_q */}
          <polygon
            points={scene3d.avgPlanePoly}
            fill={THEME.semantic.uranium}
            fillOpacity={0.14}
            stroke={THEME.semantic.uranium}
            strokeOpacity={0.75}
            strokeWidth={1.1}
            strokeDasharray="4 3"
          />
          {scene3d.avgRingBackPath && (
            <path
              d={scene3d.avgRingBackPath}
              fill="none"
              stroke="#ECFEFF"
              strokeOpacity={0.55}
              strokeWidth={1.0}
              strokeDasharray="3 3"
            />
          )}

          {/* Cupola centrale sopra il piano della media */}
          <g>
            {scene3d.aboveFaces.map((f, idx) => (
              <path
                key={idx}
                d={f.d}
                fill={f.fill}
                stroke="#FFFFFF"
                strokeOpacity={0.15}
                strokeWidth={0.45}
              />
            ))}
          </g>

          {/* Arco frontale nitido di intersezione piano medio / superficie */}
          {scene3d.avgRingFrontPath && (
            <path
              d={scene3d.avgRingFrontPath}
              fill="none"
              stroke="#ECFEFF"
              strokeOpacity={0.92}
              strokeWidth={1.4}
            />
          )}

          {/* Etichette assi sempre frontali sopra la cupola */}
          <text
            x={scene3d.rAxisLabelPos.sx}
            y={scene3d.rAxisLabelPos.sy}
            textAnchor="middle"
            fill={CHART_STYLE.colors.textSecondary}
            stroke={CHART_STYLE.colors.bg}
            strokeWidth={3.2}
            paintOrder="stroke"
            fontSize={CHART_STYLE.fontSizes.sub}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            r / R ∈ [−1, +1]
          </text>
          <text
            x={scene3d.zAxisLabelPos.sx}
            y={scene3d.zAxisLabelPos.sy}
            textAnchor="middle"
            fill={CHART_STYLE.colors.textSecondary}
            stroke={CHART_STYLE.colors.bg}
            strokeWidth={3.2}
            paintOrder="stroke"
            fontSize={CHART_STYLE.fontSizes.sub}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            z / (H/2)
          </text>

          {/* Quota verticale annotata: Picco F_q = 3.64x tra media e centro */}
          <line
            x1={scene3d.pCenterAvg.sx}
            y1={scene3d.pCenterAvg.sy}
            x2={scene3d.pCenterPeak.sx}
            y2={scene3d.pCenterPeak.sy}
            stroke="#FEF08A"
            strokeWidth={1.6}
            strokeDasharray="3 2"
          />
          <circle cx={scene3d.pCenterAvg.sx} cy={scene3d.pCenterAvg.sy} r={3.2} fill={THEME.semantic.uranium} />
          <circle cx={scene3d.pCenterPeak.sx} cy={scene3d.pCenterPeak.sy} r={3.8} fill="#FFFFFF" stroke="#FEF08A" strokeWidth={1.4} />

          <g transform={`translate(${Math.min(358, scene3d.pCenterPeak.sx + 18).toFixed(1)}, ${Math.max(10, scene3d.pCenterPeak.sy - 14).toFixed(1)})`}>
            <rect
              x={0}
              y={0}
              width={158}
              height={38}
              rx={CHART_STYLE.radius}
              fill={CHART_STYLE.colors.surface}
              fillOpacity={0.93}
              stroke="#FEF08A"
              strokeOpacity={0.72}
            />
            <text
              x={9}
              y={15}
              fill="#FEF08A"
              fontSize={CHART_STYLE.fontSizes.badge}
              fontFamily={CHART_STYLE.fonts.mono}
              fontWeight={700}
            >
              Picco F<tspan baselineShift="sub" fontSize={CHART_STYLE.fontSizes.sub}>q</tspan> = {F_TOTAL_CYL.toFixed(2)}×
            </text>
            <text
              x={9}
              y={30}
              fill={CHART_STYLE.colors.textSecondary}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              {qPeak.toFixed(1)} vs {qAvg.toFixed(1)} MW/m³
            </text>
          </g>

          {/* Colorbar verticale destra */}
          <g>
            <rect
              x={cbX}
              y={cbTop}
              width={cbW}
              height={cbH}
              fill={`url(#cb3d-grad-${uid})`}
              stroke={CHART_STYLE.colors.border}
              rx={2}
            />
            <line
              x1={cbX - 3}
              y1={cbAvgY}
              x2={cbX + cbW + 4}
              y2={cbAvgY}
              stroke={THEME.semantic.uranium}
              strokeWidth={2.0}
            />
            <text
              x={cbX + cbW + 7}
              y={cbTop + 8}
              textAnchor="start"
              fill="#FEF08A"
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
              fontWeight={700}
            >
              {qPeak.toFixed(0)}
            </text>
            <text
              x={cbX + cbW + 7}
              y={cbAvgY + 4}
              textAnchor="start"
              fill={THEME.semantic.uranium}
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
              fontWeight={700}
            >
              {qAvg.toFixed(1)}
            </text>
            <text
              x={cbX + cbW + 7}
              y={cbAvgY + 15}
              textAnchor="start"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.sans}
            >
              media
            </text>
            <text
              x={cbX + cbW + 7}
              y={cbBot}
              textAnchor="start"
              fill={CHART_STYLE.colors.textMuted}
              fontSize={CHART_STYLE.fontSizes.tick}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              0
            </text>
            <text
              x={cbX + cbW * 0.5}
              y={cbBot + 16}
              textAnchor="middle"
              fill={CHART_STYLE.colors.textSecondary}
              fontSize={CHART_STYLE.fontSizes.sub}
              fontFamily={CHART_STYLE.fonts.mono}
            >
              MW/m³
            </text>
          </g>
        </svg>
      )}
    </ChartShell>
  );
};
