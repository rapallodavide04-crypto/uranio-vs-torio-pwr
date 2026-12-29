import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { besselJ0, CycleType, F_AXIAL_CYL, F_RADIAL_CYL, HD_OPT_B2, J0_1 } from '../physics/reactorEngine';
import {
  computeDirectionalLeakageShares,
  computeMacroTransportParams,
  NEUTRON_FAST_ENERGY_EV,
  NEUTRON_THERMAL_ENERGY_EV,
  neutronSpeedKmSFromEnergyEv,
  SPECIES_COLORS_3D,
} from '../physics/neutronics3DModel';
import { CHART_STYLE, THEME } from '../design/tokens';
import { Iso } from './ChemFormula';
import type { NeutronKinematicsSample } from './ReactorCore3D';

export interface NeutronKineticsPanelProps {
  cycle: CycleType;
  samples: NeutronKinematicsSample[];
  isSingleMode: boolean;
  hOverD?: number;
  fluxIntensity?: number;
  phiBar?: number;
  theta?: number;
  enrichment?: number;
  boronPpm?: number;
}

type ScaleMode = 'log' | 'linear';

const SVG_W = 360;
const SVG_H = 166;
const PAD = { top: 16, right: 12, bottom: 20, left: 46 };
const PLOT_W = SVG_W - PAD.left - PAD.right;
const PLOT_H = SVG_H - PAD.top - PAD.bottom;

function formatEnergyIt(ev: number): string {
  if (ev >= 1e6) return `${(ev / 1e6).toFixed(2)} MeV`;
  if (ev >= 1e3) return `${(ev / 1e3).toFixed(1)} keV`;
  if (ev >= 1) return `${ev.toFixed(1)} eV`;
  return `${ev.toFixed(3)} eV`;
}

function formatSpeedKmS(kms: number): string {
  if (kms >= 1000) return `${Math.round(kms).toLocaleString('it-IT')} km/s`;
  if (kms >= 10) return `${kms.toFixed(0)} km/s`;
  return `${kms.toFixed(2)} km/s`;
}

function markerColorForEvent(ev?: NeutronKinematicsSample['eventMarker']): string {
  if (ev === 'fission' || ev === 'birth') return SPECIES_COLORS_3D.neutronFast;
  if (ev === 'boron') return SPECIES_COLORS_3D.boron10;
  if (ev === 'leakage') return SPECIES_COLORS_3D.neutronLeak;
  if (ev === 'capture') return SPECIES_COLORS_3D.radiativeCapture;
  return '#E0F2FE';
}

function regimeMetaForSample(regime: NeutronKinematicsSample['regime']): { label: React.ReactNode; color: string } {
  switch (regime) {
    case 'fast':
      return { label: 'Veloce · 2 MeV', color: SPECIES_COLORS_3D.neutronFast };
    case 'slowing':
      return { label: 'Rallentamento', color: '#FDE047' };
    case 'thermal':
      return { label: 'Termico', color: SPECIES_COLORS_3D.neutronThermal };
    case 'fission':
      return { label: 'Fissione', color: SPECIES_COLORS_3D.neutronFast };
    case 'boron':
      return { label: <>Cattura <Iso mass={10} el="B" /></>, color: SPECIES_COLORS_3D.boron10 };
    case 'capture':
      return { label: 'Cattura', color: '#CBD5E1' };
    case 'leakage':
      return { label: 'Fuga', color: SPECIES_COLORS_3D.neutronLeak };
  }
}

export const NeutronKineticsPanel: React.FC<NeutronKineticsPanelProps> = ({
  cycle,
  samples,
  isSingleMode,
  hOverD = 0.9237,
  fluxIntensity,
  phiBar,
  theta,
  enrichment,
  boronPpm,
}) => {
  const uid = useId().replace(/:/g, '');
  const [scaleMode, setScaleMode] = useState<ScaleMode>('log');
  const [legendOpen, setLegendOpen] = useState<boolean>(!isSingleMode);
  const helmholtzBoxRef = useRef<HTMLDivElement | null>(null);
  const [helmholtzSize, setHelmholtzSize] = useState<{ w: number; h: number }>({ w: 360, h: 126 });
  const [helmholtzHoverS, setHelmholtzHoverS] = useState<number | null>(null);

  useEffect(() => {
    setLegendOpen(!isSingleMode);
  }, [isSingleMode]);

  useEffect(() => {
    const el = helmholtzBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const applyDims = (w: number, h: number) => {
      if (w > 120 && h > 70) {
        const nextW = Math.round(w);
        const nextH = Math.max(94, Math.min(170, Math.round(h)));
        setHelmholtzSize((prev) => (Math.abs(prev.w - nextW) > 2 || Math.abs(prev.h - nextH) > 2 ? { w: nextW, h: nextH } : prev));
      }
    };
    applyDims(el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      applyDims(cr?.width || el.clientWidth, cr?.height || el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [isSingleMode]);

  const macroTransport = useMemo(
    () =>
      computeMacroTransportParams({
        cycle,
        theta,
        enrichment,
        boronPpm,
      }),
    [cycle, theta, enrichment, boronPpm],
  );

  const latest = samples[samples.length - 1] ?? {
    simTime: 0,
    energyEv: NEUTRON_FAST_ENERGY_EV,
    speedKmS: neutronSpeedKmSFromEnergyEv(NEUTRON_FAST_ENERGY_EV),
    regime: 'fast' as const,
    isSingleMode,
    swarmFastRatio: 0.25,
    swarmMeanSpeedKmS: 4800,
    activeNeutronCount: 160,
  };

  const { radialShare } = computeDirectionalLeakageShares(hOverD);
  const radPct = Math.round(radialShare * 100);
  const axPct = 100 - radPct;
  const fastRatio = Math.max(0, Math.min(1, latest.swarmFastRatio));
  const thermalPct = Math.round((1 - fastRatio) * 100);
  const fastPct = 100 - thermalPct;

  const {
    j0W,
    j0H,
    j0LinePath,
    j0AreaPath,
    cosLinePath,
    j0MeanY,
    j0HalfY,
    j0PlotTop,
    j0PlotBot,
    j0PlotLeft,
    j0PlotRight,
    j0CenterX,
  } = useMemo(() => {
    const w = helmholtzSize.w;
    const h = helmholtzSize.h;
    const pl = 28;
    const pr = 10;
    const pt = 20;
    const pb = 20;
    const pw = Math.max(120, w - pl - pr);
    const ph = Math.max(58, h - pt - pb);
    const ptsJ0: string[] = [];
    const ptsCos: string[] = [];
    const steps = 80;
    // Confronto diretto su coordinata normalizzata s in [-1, +1]: radiale J0(nu0|s|) vs assiale cos(pi*s/2)
    for (let i = 0; i <= steps; i++) {
      const s = -1 + (2 * i) / steps;
      const absS = Math.abs(s);
      const valJ0 = Math.max(0, besselJ0(J0_1 * absS));
      const valCos = Math.max(0, Math.cos((Math.PI / 2) * absS));
      const x = pl + ((s + 1) / 2) * pw;
      const yJ0 = pt + ph * (1 - valJ0);
      const yCos = pt + ph * (1 - valCos);
      ptsJ0.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${yJ0.toFixed(1)}`);
      ptsCos.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${yCos.toFixed(1)}`);
    }
    const lineJ0 = ptsJ0.join(' ');
    const lineCos = ptsCos.join(' ');
    const areaJ0 = `${lineJ0} L${(pl + pw).toFixed(1)},${(pt + ph).toFixed(1)} L${pl.toFixed(1)},${(pt + ph).toFixed(1)} Z`;
    const meanVal = 1 / F_RADIAL_CYL; // 0.43176
    const meanY = pt + ph * (1 - meanVal);
    const halfY = pt + ph * 0.5;
    return {
      j0W: w,
      j0H: h,
      j0LinePath: lineJ0,
      j0AreaPath: areaJ0,
      cosLinePath: lineCos,
      j0MeanY: meanY,
      j0HalfY: halfY,
      j0PlotTop: pt,
      j0PlotBot: pt + ph,
      j0PlotLeft: pl,
      j0PlotRight: pl + pw,
      j0CenterX: pl + pw / 2,
    };
  }, [helmholtzSize.w, helmholtzSize.h]);

  const hoverProbe = useMemo(() => {
    if (helmholtzHoverS === null) return null;
    const s = Math.max(-1, Math.min(1, helmholtzHoverS));
    const absS = Math.abs(s);
    const valJ0 = Math.max(0, besselJ0(J0_1 * absS));
    const valCos = Math.max(0, Math.cos((Math.PI / 2) * absS));
    const pw = j0PlotRight - j0PlotLeft;
    const ph = j0PlotBot - j0PlotTop;
    return {
      absS,
      valJ0,
      valCos,
      x: j0PlotLeft + ((s + 1) / 2) * pw,
      yJ0: j0PlotTop + ph * (1 - valJ0),
      yCos: j0PlotTop + ph * (1 - valCos),
    };
  }, [helmholtzHoverS, j0PlotLeft, j0PlotRight, j0PlotTop, j0PlotBot]);

  const { energyPoints, speedPoints, energyAreaPath, speedAreaPath, eventDotsE, eventDotsV, birthMarkers, lastE, lastV } = useMemo(() => {
    const list = samples.length > 0 ? samples : [latest];
    const tMax = list[list.length - 1].simTime;
    const tMinRaw = list[0].simTime;
    const WINDOW_SPAN = 4.8;
    const elapsed = Math.max(0, tMax - tMinRaw);
    const span = WINDOW_SPAN;
    const tStart = elapsed < WINDOW_SPAN ? tMinRaw : tMax - WINDOW_SPAN;

    const mapX = (tVal: number) => PAD.left + Math.max(0, Math.min(1, (tVal - tStart) / span)) * PLOT_W;

    const logEMin = -2; // 0.01 eV
    const logEMax = 7; // 10 MeV
    const linEMax = 2.2e6;

    const mapYEnergy = (eVal: number) => {
      if (scaleMode === 'log') {
        const lg = Math.log10(Math.max(1e-2, Math.min(1e7, eVal)));
        const norm = (lg - logEMin) / (logEMax - logEMin);
        return PAD.top + PLOT_H * (1 - norm);
      }
      const norm = Math.max(0, Math.min(1, eVal / linEMax));
      return PAD.top + PLOT_H * (1 - norm);
    };

    const logVMin = 0; // 1 km/s
    const logVMax = Math.log10(30000);
    const linVMax = 22000;

    const mapYSpeed = (vVal: number) => {
      if (scaleMode === 'log') {
        const lg = Math.log10(Math.max(1, Math.min(30000, vVal)));
        const norm = (lg - logVMin) / (logVMax - logVMin);
        return PAD.top + PLOT_H * (1 - norm);
      }
      const norm = Math.max(0, Math.min(1, vVal / linVMax));
      return PAD.top + PLOT_H * (1 - norm);
    };

    const ptsE: string[] = [];
    const ptsV: string[] = [];
    const dotsE: Array<{ x: number; y: number; color: string }> = [];
    const dotsV: Array<{ x: number; y: number; color: string }> = [];
    const births: Array<{ x: number; showLabel: boolean }> = [];
    let firstX = PAD.left;
    let endE = { x: PAD.left, y: mapYEnergy(latest.energyEv) };
    let endV = { x: PAD.left, y: mapYSpeed(latest.speedKmS) };

    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.simTime < tStart - 0.05) continue;
      const x = list.length === 1 ? PAD.left + 8 : mapX(s.simTime);
      if (ptsE.length === 0) firstX = x;
      const ye = mapYEnergy(s.energyEv);
      const yv = mapYSpeed(s.speedKmS);
      ptsE.push(`${x.toFixed(1)},${ye.toFixed(1)}`);
      ptsV.push(`${x.toFixed(1)},${yv.toFixed(1)}`);
      const isRebirth =
        i > 0 &&
        (s.eventMarker === 'birth' || (s.energyEv >= 1.2e6 && list[i - 1].energyEv < 5e5));
      if (isRebirth) {
        const lastB = births[births.length - 1];
        const showLabel = !lastB || x - lastB.x > 84;
        births.push({ x, showLabel });
      }
      if (s.eventMarker) {
        const c = markerColorForEvent(s.eventMarker);
        dotsE.push({ x, y: ye, color: c });
        dotsV.push({ x, y: yv, color: c });
      }
      endE = { x, y: ye };
      endV = { x, y: yv };
    }

    const baseY = (PAD.top + PLOT_H).toFixed(1);
    const areaE =
      ptsE.length > 1
        ? `M${ptsE[0]} ${ptsE.slice(1).map((p) => `L${p}`).join(' ')} L${endE.x.toFixed(1)},${baseY} L${firstX.toFixed(1)},${baseY} Z`
        : '';
    const areaV =
      ptsV.length > 1
        ? `M${ptsV[0]} ${ptsV.slice(1).map((p) => `L${p}`).join(' ')} L${endV.x.toFixed(1)},${baseY} L${firstX.toFixed(1)},${baseY} Z`
        : '';

    return {
      energyPoints: ptsE.join(' '),
      speedPoints: ptsV.join(' '),
      energyAreaPath: areaE,
      speedAreaPath: areaV,
      eventDotsE: dotsE,
      eventDotsV: dotsV,
      birthMarkers: births,
      lastE: endE,
      lastV: endV,
    };
  }, [samples, latest, scaleMode]);

  const mapGuideEnergy = (eVal: number) => {
    if (scaleMode === 'log') {
      const norm = (Math.log10(eVal) + 2) / 9;
      return PAD.top + PLOT_H * (1 - norm);
    }
    const norm = Math.max(0, Math.min(1, eVal / 2.2e6));
    return PAD.top + PLOT_H * (1 - norm);
  };

  const mapGuideSpeed = (vVal: number) => {
    if (scaleMode === 'log') {
      const norm = Math.log10(vVal) / Math.log10(30000);
      return PAD.top + PLOT_H * (1 - norm);
    }
    const norm = Math.max(0, Math.min(1, vVal / 22000));
    return PAD.top + PLOT_H * (1 - norm);
  };

  const energyGuides =
    scaleMode === 'log'
      ? [
          { val: 2e6, label: '2 MeV', color: SPECIES_COLORS_3D.neutronFast },
          { val: 1e3, label: '1 keV', color: THEME.text.muted },
          { val: 1, label: '1 eV', color: THEME.text.muted },
          { val: NEUTRON_THERMAL_ENERGY_EV, label: '0.05 eV', color: SPECIES_COLORS_3D.neutronThermal },
        ]
      : [
          { val: 2e6, label: '2 MeV', color: SPECIES_COLORS_3D.neutronFast },
          { val: 1e6, label: '1 MeV', color: THEME.text.muted },
          { val: 0, label: '0 eV', color: SPECIES_COLORS_3D.neutronThermal },
        ];

  const speedGuides =
    scaleMode === 'log'
      ? [
          { val: 19560, label: '19.6k', color: SPECIES_COLORS_3D.neutronFast },
          { val: 300, label: '300', color: THEME.text.muted },
          { val: 3.1, label: '3.1 km/s', color: SPECIES_COLORS_3D.neutronThermal },
        ]
      : [
          { val: 19560, label: '19.6k', color: SPECIES_COLORS_3D.neutronFast },
          { val: 10000, label: '10k', color: THEME.text.muted },
          { val: 0, label: '0', color: SPECIES_COLORS_3D.neutronThermal },
        ];

  const scaleCaption =
    scaleMode === 'log' ? (
      <>
        Rallentamento in 3–4 urti visivi (~18 urti reali su <Iso mass={1} el="H" /> in H<sub>2</sub>O,{' '}
        <span style={{ whiteSpace: 'nowrap' }}>
          ξ<sub>H</sub> = 1)
        </span>{' '}
        · Scala log<sub>10</sub>
      </>
    ) : (
      <>
        Rallentamento in 3–4 urti visivi (~18 urti reali su <Iso mass={1} el="H" /> in H<sub>2</sub>O,{' '}
        <span style={{ whiteSpace: 'nowrap' }}>
          ξ<sub>H</sub> = 1)
        </span>{' '}
        · Scala lineare su <Iso mass={1} el="H" />
      </>
    );

  const isOptimalHD = Math.abs(hOverD - HD_OPT_B2) < 0.01;
  const cycleAccent = cycle === 'U_Pu' ? SPECIES_COLORS_3D.neutronThermal : SPECIES_COLORS_3D.fissionHeavy;

  return (
    <aside
      className="reactors-kinetics-panel"
      aria-label={isSingleMode ? 'Grafici cinetica neutronica e legenda specie' : 'Diagnostica macroscopica del nocciolo e legenda specie'}
    >
      {!isSingleMode ? (
        <>
          <div className="kinetics-header">
            <div className="kinetics-title-wrap">
              <strong className="kinetics-title">Stato del Nocciolo</strong>
            </div>
            {(boronPpm !== undefined || phiBar !== undefined || fluxIntensity !== undefined) && (
              <span className="mono" style={{ fontSize: '0.72rem', color: CHART_STYLE.colors.textMuted }}>
                {boronPpm !== undefined ? (
                  <>
                    <Iso mass={10} el="B" /> {boronPpm.toFixed(1)} ppm
                  </>
                ) : null}
                {boronPpm !== undefined && (phiBar !== undefined || fluxIntensity !== undefined) ? ' · ' : ''}
                {phiBar !== undefined ? (
                  <>
                    <span className="sym-bar">Φ</span> = {(phiBar / 1e13).toFixed(2)}e13
                  </>
                ) : fluxIntensity !== undefined ? (
                  <>
                    Φ/Φ<sub>0</sub> {fluxIntensity.toFixed(2)}×
                  </>
                ) : null}
              </span>
            )}
          </div>

          <div className="kinetics-kpi-row">
            <div className="kinetics-kpi-box">
              <span className="kinetics-kpi-label">Termici nello sciame</span>
              <span className="kinetics-kpi-val mono" style={{ color: SPECIES_COLORS_3D.neutronThermal }}>
                {thermalPct}%
              </span>
              <span className="kinetics-kpi-sub mono">{latest.activeNeutronCount} neutroni attivi</span>
            </div>
            <div className="kinetics-kpi-box">
              <span className="kinetics-kpi-label">Fughe Rad. / Ass.</span>
              <span className="kinetics-kpi-val mono" style={{ color: SPECIES_COLORS_3D.neutronLeak }}>
                {radPct}% / {axPct}%
              </span>
              <span className="kinetics-kpi-sub mono">H/D = {hOverD.toFixed(3)}</span>
            </div>
          </div>

          <div className="kinetics-charts-stack is-macro">
            {/* Card 1: Popolazione Energetica dello Sciame */}
            <div className="kinetics-chart-card is-compact">
              <div className="kinetics-chart-head">
                <span>Popolazione Sciame</span>
                <span className="mono">
                  <span className="sym-bar">v</span>
                  <sub>sciame</sub> = {formatSpeedKmS(latest.swarmMeanSpeedKmS)} · v<sub>th</sub> = 3.1 km/s
                </span>
              </div>
              <div className="kinetics-bar-track" role="img" aria-label={`Spettro sciame: ${fastPct}% veloci, ${thermalPct}% termici`}>
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${fastPct}%`, background: SPECIES_COLORS_3D.neutronFast }}
                />
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${thermalPct}%`, background: SPECIES_COLORS_3D.neutronThermal }}
                />
              </div>
              <div className="kinetics-bar-legend">
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: SPECIES_COLORS_3D.neutronFast }}>●</span> Veloci (~2 MeV → keV)
                  </span>
                  <strong className="mono" style={{ color: SPECIES_COLORS_3D.neutronFast }}>{fastPct}%</strong>
                </div>
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: SPECIES_COLORS_3D.neutronThermal }}>●</span> Termici (~0.05 eV · 300 °C)
                  </span>
                  <strong className="mono" style={{ color: SPECIES_COLORS_3D.neutronThermal }}>{thermalPct}%</strong>
                </div>
              </div>
            </div>

            {/* Card 2: Canali d'Urto Termico (JANIS Sigma_x / Sigma_t) */}
            <div className="kinetics-chart-card is-compact">
              <div className="kinetics-chart-head">
                <span>
                  Canali d&apos;Urto Termico (JANIS Σ<sub>x</sub>/Σ<sub>t</sub>)
                </span>
                <span className="mono">λ = {macroTransport.lambdaThermalCm.toFixed(2)} cm</span>
              </div>
              <div
                className="kinetics-bar-track"
                role="img"
                aria-label={`Canali termici JANIS: Scattering ${(macroTransport.pScatter * 100).toFixed(1)}%, Fissione ${(macroTransport.pFission * 100).toFixed(1)}%, Cattura ${(macroTransport.pCapture * 100).toFixed(1)}%, Boro ${(macroTransport.pBoron * 100).toFixed(1)}%`}
              >
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${macroTransport.pScatter * 100}%`, background: '#38BDF8' }}
                />
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${macroTransport.pFission * 100}%`, background: cycleAccent }}
                />
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${macroTransport.pCapture * 100}%`, background: '#94A3B8' }}
                />
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${macroTransport.pBoron * 100}%`, background: SPECIES_COLORS_3D.boron10 }}
                />
              </div>
              <div className="kinetics-channels-grid">
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: '#38BDF8' }}>●</span> Scattering
                  </span>
                  <strong className="mono" style={{ color: '#38BDF8' }}>
                    {(macroTransport.pScatter * 100).toFixed(1)}%
                  </strong>
                </div>
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: cycleAccent }}>●</span> Fissione
                  </span>
                  <strong className="mono" style={{ color: cycleAccent }}>
                    {(macroTransport.pFission * 100).toFixed(1)}%
                  </strong>
                </div>
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: '#94A3B8' }}>●</span> Cattura
                  </span>
                  <strong className="mono" style={{ color: '#CBD5E1' }}>
                    {(macroTransport.pCapture * 100).toFixed(1)}%
                  </strong>
                </div>
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: SPECIES_COLORS_3D.boron10 }}>●</span> <Iso mass={10} el="B" />
                  </span>
                  <strong className="mono" style={{ color: SPECIES_COLORS_3D.boron10 }}>
                    {(macroTransport.pBoron * 100).toFixed(1)}%
                  </strong>
                </div>
              </div>
            </div>

            {/* Card 3: Bilancio Geometrico di Helmholtz */}
            <div className="kinetics-chart-card is-helmholtz">
              <div className="kinetics-chart-head">
                <span>Bilancio Geometrico di Helmholtz</span>
                <span className="mono">{isOptimalHD ? 'ottimo B²' : `H/D = ${hOverD.toFixed(2)}`}</span>
              </div>
              <div
                className="kinetics-bar-track"
                role="img"
                aria-label={`Ripartizione fughe: ${radPct}% radiale, ${axPct}% assiale`}
              >
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${radPct}%`, background: SPECIES_COLORS_3D.neutronLeak }}
                />
                <div
                  className="kinetics-bar-seg"
                  style={{ width: `${axPct}%`, background: '#F59E0B' }}
                />
              </div>
              <div className="kinetics-bar-legend">
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: SPECIES_COLORS_3D.neutronLeak }}>●</span> Fuga radiale{' '}
                    <span className="mono">
                      B<sub>r</sub><sup>2</sup>/B<sup>2</sup>
                    </span>
                  </span>
                  <strong className="mono" style={{ color: SPECIES_COLORS_3D.neutronLeak }}>{radPct}%</strong>
                </div>
                <div className="kinetics-bar-item">
                  <span>
                    <span style={{ color: '#F59E0B' }}>●</span> Fuga assiale{' '}
                    <span className="mono">
                      B<sub>z</sub><sup>2</sup>/B<sup>2</sup>
                    </span>
                  </span>
                  <strong className="mono" style={{ color: '#F59E0B' }}>{axPct}%</strong>
                </div>
              </div>
              <div className="kinetics-helmholtz-box" ref={helmholtzBoxRef}>
                <svg
                  viewBox={`0 0 ${j0W} ${j0H}`}
                  className="kinetics-helmholtz-svg"
                  style={{ touchAction: 'pan-y', userSelect: 'none', WebkitUserSelect: 'none' }}
                  role="img"
                  aria-label="Profili analitici di Helmholtz: radiale J0 e assiale coseno su coordinata normalizzata"
                  onPointerDown={(e) => {
                    if (e.pointerType !== 'touch') return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const xSvg = ((e.clientX - rect.left) / rect.width) * j0W;
                    const s = ((xSvg - j0PlotLeft) / Math.max(1, j0PlotRight - j0PlotLeft)) * 2 - 1;
                    setHelmholtzHoverS(Math.max(-1, Math.min(1, s)));
                  }}
                  onPointerMove={(e) => {
                    if (e.pointerType === 'touch' && e.buttons === 0 && e.pressure === 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const xSvg = ((e.clientX - rect.left) / rect.width) * j0W;
                    const s = ((xSvg - j0PlotLeft) / Math.max(1, j0PlotRight - j0PlotLeft)) * 2 - 1;
                    setHelmholtzHoverS(Math.max(-1, Math.min(1, s)));
                  }}
                  onPointerLeave={(e) => {
                    if (e.pointerType !== 'touch') setHelmholtzHoverS(null);
                  }}
                >
                  <defs>
                    <linearGradient id={`gradJ0-${uid}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={cycleAccent} stopOpacity="0.28" />
                      <stop offset="100%" stopColor={cycleAccent} stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  {/* Intestazione pulita full-width: legenda doppia curva o sonda live */}
                  {hoverProbe ? (
                    <>
                      <text x={j0PlotLeft} y={13} textAnchor="start" fill={CHART_STYLE.colors.textPrimary} fontFamily={CHART_STYLE.fonts.mono} fontSize={10.2} fontWeight={600}>
                        |s| = {hoverProbe.absS.toFixed(2)}
                      </text>
                      <text x={j0PlotRight} y={13} textAnchor="end" fontFamily={CHART_STYLE.fonts.mono} fontSize={10.2} fontWeight={600}>
                        <tspan fill={cycleAccent}>J</tspan>
                        <tspan fill={cycleAccent} dy="1.8" fontSize={7.8}>0</tspan>
                        <tspan fill={cycleAccent} dy="-1.8"> {hoverProbe.valJ0.toFixed(2)}</tspan>
                        <tspan fill="#64748B"> · </tspan>
                        <tspan fill="#F59E0B">cos {hoverProbe.valCos.toFixed(2)}</tspan>
                      </text>
                    </>
                  ) : (
                    <>
                      <text x={j0PlotLeft} y={13} textAnchor="start" fontFamily={CHART_STYLE.fonts.sans} fontSize={10.5} fontWeight={600}>
                        <tspan fill={cycleAccent}>— J</tspan>
                        <tspan fill={cycleAccent} dy="2" fontSize={8}>0</tspan>
                        <tspan fill={cycleAccent} dy="-2">(r)</tspan>
                        <tspan fill="#64748B">  </tspan>
                        <tspan fill="#F59E0B">-- cos(z)</tspan>
                      </text>
                      <text x={j0PlotRight} y={13} textAnchor="end" fill="#94A3B8" fontFamily={CHART_STYLE.fonts.mono} fontSize={10}>
                        F<tspan dy="1.8" fontSize={7.8}>r</tspan><tspan dy="-1.8"> {F_RADIAL_CYL.toFixed(2)} · F</tspan><tspan dy="1.8" fontSize={7.8}>z</tspan><tspan dy="-1.8"> {F_AXIAL_CYL.toFixed(2)}</tspan>
                      </text>
                    </>
                  )}

                  <rect
                    x={j0PlotLeft}
                    y={j0PlotTop}
                    width={j0PlotRight - j0PlotLeft}
                    height={j0PlotBot - j0PlotTop}
                    rx={6}
                    fill={CHART_STYLE.colors.bg}
                    stroke={CHART_STYLE.colors.grid}
                  />
                  {/* Griglia leggera (0.5 e asse centrale 0) */}
                  <line
                    x1={j0PlotLeft}
                    y1={j0HalfY}
                    x2={j0PlotRight}
                    y2={j0HalfY}
                    stroke={CHART_STYLE.colors.grid}
                    strokeOpacity={0.5}
                    strokeWidth={0.8}
                  />
                  <line
                    x1={j0CenterX}
                    y1={j0PlotTop}
                    x2={j0CenterX}
                    y2={j0PlotBot}
                    stroke={CHART_STYLE.colors.grid}
                    strokeOpacity={0.75}
                    strokeWidth={0.9}
                    strokeDasharray="3 3"
                  />
                  <path d={j0AreaPath} fill={`url(#gradJ0-${uid})`} />
                  {/* Media radiale 1/F_r = 0.432 */}
                  <line
                    x1={j0PlotLeft}
                    y1={j0MeanY}
                    x2={j0PlotRight}
                    y2={j0MeanY}
                    stroke="#94A3B8"
                    strokeOpacity={0.75}
                    strokeWidth={1.1}
                    strokeDasharray="4 3"
                  />
                  {/* Profilo assiale cos(pi*z/H) */}
                  <path d={cosLinePath} fill="none" stroke="#F59E0B" strokeWidth={1.8} strokeDasharray="5 3" strokeOpacity={0.9} strokeLinecap="round" />
                  {/* Profilo radiale J0 */}
                  <path d={j0LinePath} fill="none" stroke={cycleAccent} strokeWidth={2.4} strokeLinecap="round" />
                  {/* Sonda hover interattiva o marker centro/bordi */}
                  {hoverProbe ? (
                    <>
                      <line
                        x1={hoverProbe.x}
                        y1={j0PlotTop}
                        x2={hoverProbe.x}
                        y2={j0PlotBot}
                        stroke="#CBD5E1"
                        strokeOpacity={0.55}
                        strokeWidth={1}
                        strokeDasharray="2 2"
                      />
                      <circle cx={hoverProbe.x} cy={hoverProbe.yCos} r={3.4} fill={CHART_STYLE.colors.bg} stroke="#F59E0B" strokeWidth={1.8} />
                      <circle cx={hoverProbe.x} cy={hoverProbe.yJ0} r={3.8} fill={CHART_STYLE.colors.bg} stroke={cycleAccent} strokeWidth={2} />
                    </>
                  ) : (
                    <>
                      <circle cx={j0CenterX} cy={j0PlotTop} r={3.8} fill={CHART_STYLE.colors.bg} stroke={cycleAccent} strokeWidth={2} />
                      <circle cx={j0PlotLeft} cy={j0PlotBot} r={2.8} fill={CHART_STYLE.colors.bg} stroke="#94A3B8" strokeWidth={1.5} />
                      <circle cx={j0PlotRight} cy={j0PlotBot} r={2.8} fill={CHART_STYLE.colors.bg} stroke="#94A3B8" strokeWidth={1.5} />
                    </>
                  )}
                  {/* Etichette asse Y */}
                  <text x={j0PlotLeft - 5} y={j0PlotTop + 4} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontFamily={CHART_STYLE.fonts.mono} fontSize={9.8}>
                    1.0
                  </text>
                  <text x={j0PlotLeft - 5} y={j0HalfY + 3.5} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontFamily={CHART_STYLE.fonts.mono} fontSize={9.8}>
                    0.5
                  </text>
                  <text x={j0PlotLeft - 5} y={j0PlotBot + 2} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontFamily={CHART_STYLE.fonts.mono} fontSize={9.8}>
                    0
                  </text>
                  {/* Etichette asse X */}
                  <text x={j0PlotLeft} y={j0H - 4} textAnchor="start" fill={CHART_STYLE.colors.textMuted} fontFamily={CHART_STYLE.fonts.mono} fontSize={9.8}>
                    −1 (bordo)
                  </text>
                  <text x={j0CenterX} y={j0H - 4} textAnchor="middle" fill={CHART_STYLE.colors.textSecondary} fontFamily={CHART_STYLE.fonts.mono} fontSize={9.8} fontWeight={600}>
                    0 (asse)
                  </text>
                  <text x={j0PlotRight} y={j0H - 4} textAnchor="end" fill={CHART_STYLE.colors.textMuted} fontFamily={CHART_STYLE.fonts.mono} fontSize={9.8}>
                    +1 (bordo)
                  </text>
                </svg>
              </div>
            </div>
          </div>

          <div className="kinetics-macro-hint">
            Attiva <strong>1n · Segui Neutrone</strong> per tracciare E(t) e v(t)
          </div>
        </>
      ) : (
        <>
          <div className="kinetics-header">
            <div className="kinetics-title-wrap" style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <strong className="kinetics-title">Cinetica Neutronica</strong>
              {(() => {
                const rm = regimeMetaForSample(latest.regime);
                return (
                  <span
                    className="mono"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: '0.67rem',
                      padding: '1px 6px',
                      borderRadius: 999,
                      border: `1px solid ${rm.color}55`,
                      background: `${rm.color}18`,
                      color: rm.color,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <span style={{ fontSize: '0.58rem' }}>●</span>
                    {rm.label}
                  </span>
                );
              })()}
            </div>

            <div className="kinetics-scale-seg" role="group" aria-label="Scala asse verticale">
              <button
                type="button"
                className={`reactors-pill-btn ${scaleMode === 'log' ? 'active' : ''}`}
                aria-pressed={scaleMode === 'log'}
                onClick={() => setScaleMode('log')}
                title="Scala logaritmica in base 10"
              >
                Log<sub>10</sub>
              </button>
              <button
                type="button"
                className={`reactors-pill-btn ${scaleMode === 'linear' ? 'active' : ''}`}
                aria-pressed={scaleMode === 'linear'}
                onClick={() => setScaleMode('linear')}
                title="Scala lineare"
              >
                Lineare
              </button>
            </div>
          </div>

          <div className="kinetics-scale-note">{scaleCaption}</div>

          <div className="kinetics-kpi-row">
            <div className="kinetics-kpi-box">
              <span className="kinetics-kpi-label">Energia neutrone</span>
              <span className="kinetics-kpi-val mono" style={{ color: SPECIES_COLORS_3D.neutronFast }}>
                {formatEnergyIt(latest.energyEv)}
              </span>
            </div>
            <div className="kinetics-kpi-box">
              <span className="kinetics-kpi-label">Velocità neutrone</span>
              <span className="kinetics-kpi-val mono" style={{ color: SPECIES_COLORS_3D.neutronThermal }}>
                {formatSpeedKmS(latest.speedKmS)}
              </span>
            </div>
          </div>

          <div className="kinetics-charts-stack">
            {/* Grafico 1: Energia cinetica E(t) */}
            <div className="kinetics-chart-card">
              <div className="kinetics-chart-head">
                <span>Energia cinetica E(t)</span>
                <span className="mono">
                  {scaleMode === 'log' ? (
                    <>Scala log<sub>10</sub> [eV]</>
                  ) : (
                    'Scala lineare [MeV]'
                  )}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="kinetics-svg"
                role="img"
                aria-label={`Grafico energia neutronica in ${scaleMode === 'log' ? 'scala logaritmica' : 'scala lineare'}`}
              >
                <defs>
                  <linearGradient id={`gradKinE-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SPECIES_COLORS_3D.neutronFast} stopOpacity="0.22" />
                    <stop offset="100%" stopColor={SPECIES_COLORS_3D.neutronFast} stopOpacity="0.01" />
                  </linearGradient>
                  <filter id={`glowKinE-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="2.0" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
                <rect
                  x={PAD.left}
                  y={PAD.top}
                  width={PLOT_W}
                  height={PLOT_H}
                  rx={CHART_STYLE.radius}
                  fill={CHART_STYLE.colors.bg}
                  stroke={CHART_STYLE.colors.grid}
                />
                {energyGuides.map((g) => {
                  const gy = mapGuideEnergy(g.val);
                  return (
                    <g key={g.label}>
                      <line
                        x1={PAD.left}
                        y1={gy}
                        x2={PAD.left + PLOT_W}
                        y2={gy}
                        stroke={g.color}
                        strokeOpacity={0.34}
                        strokeDasharray="3 3"
                      />
                      <text
                        x={PAD.left - 5}
                        y={gy + 3}
                        textAnchor="end"
                        fill={CHART_STYLE.colors.textMuted}
                        fontFamily={CHART_STYLE.fonts.mono}
                        fontSize={CHART_STYLE.fontSizes.sub}
                      >
                        {g.label}
                      </text>
                    </g>
                  );
                })}
                {birthMarkers.map((bm, idx) => (
                  <g key={`bm-e-${idx}`}>
                    <line
                      x1={bm.x}
                      y1={PAD.top}
                      x2={bm.x}
                      y2={PAD.top + PLOT_H}
                      stroke={SPECIES_COLORS_3D.neutronFast}
                      strokeOpacity={scaleMode === 'linear' ? 0.55 : 0.36}
                      strokeWidth={1}
                      strokeDasharray="3 3"
                    />
                    {bm.showLabel && (
                      <text
                        x={bm.x > PAD.left + PLOT_W - 76 ? bm.x - 4 : bm.x + 4}
                        y={PAD.top + 10}
                        textAnchor={bm.x > PAD.left + PLOT_W - 76 ? 'end' : 'start'}
                        fill={SPECIES_COLORS_3D.neutronFast}
                        fontFamily={CHART_STYLE.fonts.mono}
                        fontSize={CHART_STYLE.fontSizes.sub}
                      >
                        Nuovo n
                      </text>
                    )}
                  </g>
                ))}
                {samples.length > 1 && energyAreaPath && (
                  <path d={energyAreaPath} fill={`url(#gradKinE-${uid})`} />
                )}
                {samples.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={SPECIES_COLORS_3D.neutronFast}
                    strokeWidth={2.6}
                    strokeLinejoin="round"
                    filter={`url(#glowKinE-${uid})`}
                    points={energyPoints}
                  />
                )}
                {eventDotsE.map((d, idx) => (
                  <circle
                    key={`ee-${idx}`}
                    cx={d.x}
                    cy={d.y}
                    r={2.5}
                    fill={d.color}
                    stroke={CHART_STYLE.colors.bg}
                    strokeWidth={0.8}
                  />
                ))}
                <circle cx={lastE.x} cy={lastE.y} r={4.5} fill={CHART_STYLE.colors.bg} stroke={SPECIES_COLORS_3D.neutronFast} strokeWidth={2.1} />
                <circle cx={lastE.x} cy={lastE.y} r={1.5} fill={SPECIES_COLORS_3D.neutronFast} />
                <text
                  x={PAD.left + PLOT_W}
                  y={SVG_H - 5}
                  textAnchor="end"
                  fill={CHART_STYLE.colors.textMuted}
                  fontFamily={CHART_STYLE.fonts.sans}
                  fontSize={CHART_STYLE.fontSizes.sub}
                >
                  tempo simulato →
                </text>
              </svg>
            </div>

            {/* Grafico 2: Velocità v(t) */}
            <div className="kinetics-chart-card">
              <div className="kinetics-chart-head">
                <span>Velocità v(t)</span>
                <span className="mono">
                  {scaleMode === 'log' ? (
                    <>Scala log<sub>10</sub> [km/s]</>
                  ) : (
                    'Scala lineare [km/s]'
                  )}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="kinetics-svg"
                role="img"
                aria-label={`Grafico velocità neutronica in ${scaleMode === 'log' ? 'scala logaritmica' : 'scala lineare'}`}
              >
                <defs>
                  <linearGradient id={`gradKinV-${uid}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SPECIES_COLORS_3D.neutronThermal} stopOpacity="0.22" />
                    <stop offset="100%" stopColor={SPECIES_COLORS_3D.neutronThermal} stopOpacity="0.01" />
                  </linearGradient>
                  <filter id={`glowKinV-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="2.0" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
                <rect
                  x={PAD.left}
                  y={PAD.top}
                  width={PLOT_W}
                  height={PLOT_H}
                  rx={CHART_STYLE.radius}
                  fill={CHART_STYLE.colors.bg}
                  stroke={CHART_STYLE.colors.grid}
                />
                {speedGuides.map((g) => {
                  const gy = mapGuideSpeed(g.val);
                  return (
                    <g key={g.label}>
                      <line
                        x1={PAD.left}
                        y1={gy}
                        x2={PAD.left + PLOT_W}
                        y2={gy}
                        stroke={g.color}
                        strokeOpacity={0.34}
                        strokeDasharray="3 3"
                      />
                      <text
                        x={PAD.left - 5}
                        y={gy + 3}
                        textAnchor="end"
                        fill={CHART_STYLE.colors.textMuted}
                        fontFamily={CHART_STYLE.fonts.mono}
                        fontSize={CHART_STYLE.fontSizes.sub}
                      >
                        {g.label}
                      </text>
                    </g>
                  );
                })}
                {birthMarkers.map((bm, idx) => (
                  <line
                    key={`bm-v-${idx}`}
                    x1={bm.x}
                    y1={PAD.top}
                    x2={bm.x}
                    y2={PAD.top + PLOT_H}
                    stroke={SPECIES_COLORS_3D.neutronFast}
                    strokeOpacity={scaleMode === 'linear' ? 0.45 : 0.32}
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                ))}
                {samples.length > 1 && speedAreaPath && (
                  <path d={speedAreaPath} fill={`url(#gradKinV-${uid})`} />
                )}
                {samples.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={SPECIES_COLORS_3D.neutronThermal}
                    strokeWidth={2.6}
                    strokeLinejoin="round"
                    filter={`url(#glowKinV-${uid})`}
                    points={speedPoints}
                  />
                )}
                {eventDotsV.map((d, idx) => (
                  <circle
                    key={`ev-${idx}`}
                    cx={d.x}
                    cy={d.y}
                    r={2.5}
                    fill={d.color}
                    stroke={CHART_STYLE.colors.bg}
                    strokeWidth={0.8}
                  />
                ))}
                <circle cx={lastV.x} cy={lastV.y} r={4.5} fill={CHART_STYLE.colors.bg} stroke={SPECIES_COLORS_3D.neutronThermal} strokeWidth={2.1} />
                <circle cx={lastV.x} cy={lastV.y} r={1.5} fill={SPECIES_COLORS_3D.neutronThermal} />
                <text
                  x={PAD.left + PLOT_W}
                  y={SVG_H - 5}
                  textAnchor="end"
                  fill={CHART_STYLE.colors.textMuted}
                  fontFamily={CHART_STYLE.fonts.sans}
                  fontSize={CHART_STYLE.fontSizes.sub}
                >
                  v = √(2E / m<tspan dy="2" fontSize={CHART_STYLE.fontSizes.sub}>n</tspan><tspan dy="-2">)</tspan>
                </text>
              </svg>
            </div>
          </div>
        </>
      )}

      {/* Legenda Completa Specie (richiudibile; chiusa di default in 1n per +30% altezza ai grafici) */}
      <div className="kinetics-legend-card" aria-label="Legenda colori specie nel reattore">
        <button
          type="button"
          className="kinetics-legend-toggle"
          aria-expanded={legendOpen}
          onClick={() => setLegendOpen((o) => !o)}
        >
          <span className="kinetics-legend-title" style={{ marginBottom: 0 }}>
            Legenda Specie (CPK + Nucleare)
          </span>
          <ChevronDown
            size={14}
            aria-hidden="true"
            style={{
              transform: legendOpen ? 'rotate(180deg)' : 'rotate(0deg)',
              transition: 'transform 0.16s ease',
              color: 'var(--text-muted)',
            }}
          />
        </button>
        {legendOpen && (
          <div className="kinetics-legend-grid" style={{ marginTop: 4 }}>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.neutronFast }}>●</span>
              <span>Neutrone veloce</span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.neutronThermal }}>●</span>
              <span>Neutrone termico</span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.neutronLeak }}>●</span>
              <span>Neutrone in fuga</span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.boron10 }}>●</span>
              <span>Boro <Iso mass={10} el="B" /></span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.oxygen }}>●</span>
              <span>Ossigeno <Iso mass={16} el="O" /></span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.hydrogen }}>●</span>
              <span>Idrogeno <Iso mass={1} el="H" /></span>
            </div>
            <div className="kinetics-legend-item">
              <span
                className="kinetics-swatch"
                style={{ color: cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium235 : SPECIES_COLORS_3D.uranium233 }}
              >
                ●
              </span>
              <span>
                Uranio {cycle === 'U_Pu' ? <Iso mass={235} el="U" /> : <Iso mass={233} el="U" />}
              </span>
            </div>
            <div className="kinetics-legend-item">
              <span
                className="kinetics-swatch"
                style={{ color: cycle === 'U_Pu' ? SPECIES_COLORS_3D.plutonium239 : SPECIES_COLORS_3D.uranium233Bred }}
              >
                ◆
              </span>
              <span>
                {cycle === 'U_Pu' ? (
                  <>Plutonio <Iso mass={239} el="Pu" /></>
                ) : (
                  <><Iso mass={233} el="U" /> generato</>
                )}
              </span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.fissionHeavy }}>●</span>
              <span>Frammento pesante</span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.fissionLight }}>●</span>
              <span>Frammento leggero</span>
            </div>
            <div className="kinetics-legend-item">
              <span
                className="kinetics-swatch"
                style={{ color: cycle === 'U_Pu' ? SPECIES_COLORS_3D.uranium238 : SPECIES_COLORS_3D.thorium232 }}
              >
                ●
              </span>
              <span>
                Fertile {cycle === 'U_Pu' ? <Iso mass={238} el="U" /> : <Iso mass={232} el="Th" />}
              </span>
            </div>
            <div className="kinetics-legend-item">
              <span className="kinetics-swatch" style={{ color: SPECIES_COLORS_3D.radiativeCapture }}>●</span>
              <span>Cattura radiativa</span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
