import React, { useEffect, useId, useRef, useState } from 'react';
import { CHART_STYLE, THEME } from '../design/tokens';
import type { CycleType, ReactorState } from '../physics/reactorEngine';

export interface NeutronCycleWidgetProps {
  primaryCycle: CycleType;
  overlayBoth: boolean;
  primaryState: ReactorState | null;
  overlayState: ReactorState | null;
  selectedBranch: 'theta_1' | 'theta_2';
  fluxRatio: number;
  burnupFraction?: number;
  deltaRhoPcm: number | null;
  isStable: boolean | null;
  reducedMotion: boolean;
}

function clampPct(v: number, min: number, max: number): number {
  if (!Number.isFinite(v) || max <= min) return 0;
  return Math.max(4, Math.min(100, ((v - min) / (max - min)) * 100));
}

export const NeutronCycleWidget: React.FC<NeutronCycleWidgetProps> = ({
  primaryCycle,
  overlayBoth,
  primaryState,
  overlayState,
  selectedBranch,
  fluxRatio,
  burnupFraction = 0,
  deltaRhoPcm,
  isStable,
  reducedMotion,
}) => {
  const uid = useId().replace(/:/g, '');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [svgSize, setSvgSize] = useState<{ w: number; h: number }>({ w: 268, h: 126 });

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const applyDims = (w: number, h: number) => {
      if (w > 120 && h > 70) {
        const nextW = Math.round(w);
        const nextH = Math.max(104, Math.min(182, Math.round(h)));
        setSvgSize((prev) =>
          Math.abs(prev.w - nextW) > 2 || Math.abs(prev.h - nextH) > 2 ? { w: nextW, h: nextH } : prev,
        );
      }
    };
    applyDims(el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      applyDims(cr?.width || el.clientWidth, cr?.height || el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeOverlayState = overlayBoth ? overlayState : null;
  const isSubcritical = primaryState === null && activeOverlayState === null;
  const effectiveState = primaryState ?? activeOverlayState;
  const effectiveCycle: CycleType = primaryState
    ? primaryCycle
    : primaryCycle === 'U_Pu'
      ? 'Th_U'
      : 'U_Pu';
  const secondaryCycle: CycleType = primaryCycle === 'U_Pu' ? 'Th_U' : 'U_Pu';
  const effectiveColor = effectiveCycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
  const secondaryColor = secondaryCycle === 'U_Pu' ? THEME.semantic.uranium : THEME.semantic.thorium;
  const showDualOverlay = overlayBoth && primaryState !== null && activeOverlayState !== null;

  const isPerturbed = deltaRhoPcm !== null;
  const isDamping = isPerturbed && isStable === true;
  const isDiverging = isPerturbed && isStable === false;
  const speedScale = isDiverging ? 1.35 : isDamping ? 0.65 : Math.max(0.75, Math.min(1.6, fluxRatio));
  const animSec = Math.max(3.4, Math.min(7.8, 5.6 / speedScale));

  const ringColor = isSubcritical
    ? THEME.semantic.alert
    : isDiverging
      ? THEME.semantic.alert
      : isDamping
        ? THEME.semantic.safe
        : effectiveColor;

  const statusText = isSubcritical
    ? 'Sottocritico'
    : isDiverging
      ? 'Divergente'
      : isDamping
        ? 'Auto-spegnimento'
        : selectedBranch === 'theta_1'
          ? 'Critico · θ₁'
          : 'Critico · θ₂';

  const statusColor = isSubcritical
    ? THEME.semantic.alert
    : isDiverging
      ? THEME.semantic.alert
      : isDamping
        ? THEME.semantic.safe
        : selectedBranch === 'theta_2'
          ? THEME.semantic.alert
          : THEME.semantic.safe;

  const glowOpacity = isSubcritical ? 0.14 : Math.min(0.38, 0.2 + burnupFraction * 0.12 + (isDiverging ? 0.08 : 0));

  // Eccesso di reattivita' iniziale compensato dal boro: rho = (k_eff - 1) / k_eff * 1e5 [pcm]
  const excessRhoPcm =
    effectiveState && effectiveState.k_eff > 0 ? ((effectiveState.k_eff - 1) / effectiveState.k_eff) * 1e5 : null;

  const factors = [
    {
      key: 'eta',
      symbol: 'η',
      label: 'Riprod.',
      color: effectiveColor,
      val: effectiveState ? effectiveState.eta.toFixed(3) : '—',
      ovVal: showDualOverlay && overlayState ? overlayState.eta.toFixed(3) : null,
      pct: effectiveState ? clampPct(effectiveState.eta, 0, 2.4) : 0,
      ovPct: showDualOverlay && overlayState ? clampPct(overlayState.eta, 0, 2.4) : null,
    },
    {
      key: 'p',
      symbol: 'p',
      label: 'Rison.',
      color: THEME.semantic.boron,
      val: effectiveState ? effectiveState.p.toFixed(3) : '—',
      ovVal: showDualOverlay && overlayState ? overlayState.p.toFixed(3) : null,
      pct: effectiveState ? clampPct(effectiveState.p, 0, 1.0) : 0,
      ovPct: showDualOverlay && overlayState ? clampPct(overlayState.p, 0, 1.0) : null,
    },
    {
      key: 'f',
      symbol: 'f',
      label: 'Utilizz.',
      color: THEME.semantic.uranium,
      val: effectiveState ? effectiveState.f.toFixed(3) : '—',
      ovVal: showDualOverlay && overlayState ? overlayState.f.toFixed(3) : null,
      pct: effectiveState ? clampPct(effectiveState.f, 0, 1.0) : 0,
      ovPct: showDualOverlay && overlayState ? clampPct(overlayState.f, 0, 1.0) : null,
    },
    {
      key: 'pnl',
      symbol: 'Pₙₗ',
      label: 'Non fuga',
      color: THEME.semantic.safe,
      val: effectiveState ? `${(effectiveState.P_NL * 100).toFixed(2)}%` : '—',
      ovVal: showDualOverlay && overlayState ? `${(overlayState.P_NL * 100).toFixed(2)}%` : null,
      pct: effectiveState ? clampPct(effectiveState.P_NL, 0.96, 1.0) : 0,
      ovPct: showDualOverlay && overlayState ? clampPct(overlayState.P_NL, 0.96, 1.0) : null,
    },
  ];

  // Geometria elastica 1:1 col contenitore reale (zero pillarbox / francobollo)
  const w = svgSize.w;
  const h = svgSize.h;
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(58, Math.min(w * 0.34, h * 0.72));
  const ry = Math.max(34, Math.min(h * 0.36, rx * 0.62));
  const rxInner = rx * 0.81;
  const ryInner = ry * 0.78;
  const diagX = rx * 0.707;
  const diagY = ry * 0.707;

  return (
    <div
      className="card vlab-cycle-widget"
      role="region"
      aria-label="Stato live del ciclo neutronico chiuso"
    >
      <div className="vlab-cycle-head">
        <span className="vlab-section-title">Ciclo Neutronico Live</span>
        <span
          className="vlab-cycle-status"
          style={{
            color: statusColor,
            borderColor: `${statusColor}66`,
            background: `${statusColor}18`,
          }}
        >
          {statusText}
        </span>
      </div>

      {/* Stage elastico: l'anello scala in proporzione 1:1 al box disponibile senza bande vuote */}
      <div className="vlab-cycle-stage" ref={stageRef}>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="vlab-cycle-svg"
          role="img"
          aria-label={
            effectiveState
              ? `Ciclo neutronico ${statusText}: k infinito ${effectiveState.k_inf.toFixed(3)}, eccesso di reattività ${excessRhoPcm !== null ? Math.round(excessRhoPcm) : 0} pcm, flusso relativo ${fluxRatio.toFixed(2)}x`
              : 'Reattore sottocritico: ciclo neutronico non autosostenuto'
          }
        >
          <defs>
            <radialGradient id={`coreGlow-${uid}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={ringColor} stopOpacity={glowOpacity.toFixed(2)} />
              <stop offset="100%" stopColor={ringColor} stopOpacity="0.0" />
            </radialGradient>
            <filter id={`pulseGlow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <ellipse cx={cx} cy={cy} rx={rx * 0.85} ry={ry * 0.85} fill={`url(#coreGlow-${uid})`} />

          {/* Traccia base dell'anello chiuso */}
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            stroke={CHART_STYLE.colors.grid}
            strokeWidth={1.6}
          />

          {/* 4 chevron direzionali tangenti al ciclo orario (η -> p -> f -> P_NL) */}
          <g fill="none" stroke={CHART_STYLE.colors.textMuted} strokeOpacity={0.6} strokeWidth={1.35} strokeLinecap="round" strokeLinejoin="round">
            <path d={`M ${(cx + diagX - 5).toFixed(1)} ${(cy - diagY - 2.5).toFixed(1)} L ${(cx + diagX + 1.5).toFixed(1)} ${(cy - diagY + 1.5).toFixed(1)} L ${(cx + diagX - 4.5).toFixed(1)} ${(cy - diagY + 4).toFixed(1)}`} />
            <path d={`M ${(cx + diagX + 3.5).toFixed(1)} ${(cy + diagY - 4.5).toFixed(1)} L ${(cx + diagX - 1.5).toFixed(1)} ${(cy + diagY + 2).toFixed(1)} L ${(cx + diagX - 4.5).toFixed(1)} ${(cy + diagY - 4).toFixed(1)}`} />
            <path d={`M ${(cx - diagX + 5).toFixed(1)} ${(cy + diagY + 2.5).toFixed(1)} L ${(cx - diagX - 1.5).toFixed(1)} ${(cy + diagY - 1.5).toFixed(1)} L ${(cx - diagX + 4.5).toFixed(1)} ${(cy + diagY - 4).toFixed(1)}`} />
            <path d={`M ${(cx - diagX - 3.5).toFixed(1)} ${(cy - diagY + 4.5).toFixed(1)} L ${(cx - diagX + 1.5).toFixed(1)} ${(cy - diagY - 2).toFixed(1)} L ${(cx - diagX + 4.5).toFixed(1)} ${(cy - diagY + 4).toFixed(1)}`} />
          </g>

          {/* Flusso animato ciclo primario */}
          {!isSubcritical && (
            <ellipse
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill="none"
              stroke={ringColor}
              strokeWidth={2.5}
              strokeDasharray={effectiveCycle === 'Th_U' ? '9 5' : '26 14 7 14'}
              strokeLinecap="round"
              filter={`url(#pulseGlow-${uid})`}
              className={reducedMotion ? undefined : 'vlab-orbit-flow'}
              style={reducedMotion ? undefined : { animationDuration: `${animSec.toFixed(2)}s` }}
            />
          )}

          {/* Anello interno tratteggiato Torio in modalita' Overlay */}
          {showDualOverlay && (
            <ellipse
              cx={cx}
              cy={cy}
              rx={rxInner}
              ry={ryInner}
              fill="none"
              stroke={isDiverging ? THEME.semantic.alert : secondaryColor}
              strokeWidth={1.7}
              strokeDasharray="6 5"
              strokeOpacity={0.9}
              className={reducedMotion ? undefined : 'vlab-orbit-flow-rev'}
              style={reducedMotion ? undefined : { animationDuration: `${(animSec * 1.18).toFixed(2)}s` }}
            />
          )}

          {/* 4 nodi discreti del ciclo (η -> p -> f -> P_NL) */}
          <circle cx={cx} cy={cy - ry} r={3.6} fill={THEME.bg.surface} stroke={ringColor} strokeWidth={1.9} />
          <text
            x={cx}
            y={Math.max(11, cy - ry - 7)}
            textAnchor="middle"
            fill={effectiveColor}
            fontSize={11.5}
            fontWeight={700}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            η
          </text>

          <circle cx={cx + rx} cy={cy} r={3.6} fill={THEME.bg.surface} stroke={THEME.semantic.boron} strokeWidth={1.9} />
          <text
            x={cx + rx + 10}
            y={cy + 4}
            textAnchor="start"
            fill={THEME.semantic.boron}
            fontSize={11.5}
            fontWeight={700}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            p
          </text>

          <circle cx={cx} cy={cy + ry} r={3.6} fill={THEME.bg.surface} stroke={THEME.semantic.uranium} strokeWidth={1.9} />
          <text
            x={cx}
            y={Math.min(h - 3, cy + ry + 14)}
            textAnchor="middle"
            fill={THEME.semantic.uranium}
            fontSize={11.5}
            fontWeight={700}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            f
          </text>

          <circle cx={cx - rx} cy={cy} r={3.6} fill={THEME.bg.surface} stroke={THEME.semantic.safe} strokeWidth={1.9} />
          <text
            x={cx - rx - 10}
            y={cy + 4}
            textAnchor="end"
            fill={THEME.semantic.safe}
            fontSize={11}
            fontWeight={700}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            P<tspan dy="2" fontSize={8.5}>NL</tspan>
          </text>

          {/* Readout centrale nitido: k_inf + eccesso di reattivita' rho_0 (o Delta rho termico) */}
          <text
            x={cx}
            y={cy - 3}
            textAnchor="middle"
            fill={CHART_STYLE.colors.textPrimary}
            fontSize={13.5}
            fontWeight={700}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            {isSubcritical ? (
              'OFF'
            ) : deltaRhoPcm !== null ? (
              `Δρ ${deltaRhoPcm > 0 ? '+' : ''}${deltaRhoPcm.toFixed(0)} pcm`
            ) : effectiveState ? (
              <>
                k<tspan dy="2" fontSize={9.5}>∞</tspan>
                <tspan dy="-2"> = {effectiveState.k_inf.toFixed(3)}</tspan>
              </>
            ) : (
              `Φ ${fluxRatio.toFixed(2)}×`
            )}
          </text>
          <text
            x={cx}
            y={cy + 14}
            textAnchor="middle"
            fill={deltaRhoPcm !== null ? statusColor : CHART_STYLE.colors.textSecondary}
            fontSize={10.2}
            fontWeight={600}
            fontFamily={CHART_STYLE.fonts.mono}
          >
            {isSubcritical ? (
              'sottocritico'
            ) : deltaRhoPcm !== null ? (
              isDiverging ? 'ΔT +20 °C · instabile' : 'ΔT +20 °C · stabile'
            ) : excessRhoPcm !== null ? (
              <>
                ρ<tspan dy="1.8" fontSize={8}>0</tspan>
                <tspan dy="-1.8"> = {excessRhoPcm >= 0 ? '+' : ''}{Math.round(excessRhoPcm)} pcm</tspan>
              </>
            ) : (
              'bilancio live'
            )}
          </text>
        </svg>
      </div>

      {/* Telemetria live dei 4 fattori con mini-barre comparative U vs Th */}
      <div className="vlab-cycle-factors" aria-label="Valori live dei quattro fattori">
        {factors.map((item) => (
          <div key={item.key} className="vlab-cycle-factor-cell">
            <span className="vlab-cycle-factor-label">
              <span className="vlab-cycle-dot" style={{ background: item.color }} aria-hidden="true" />
              <span className="mono">{item.symbol === 'Pₙₗ' ? <>P<sub>NL</sub></> : item.symbol}</span>
              <span className="vlab-cycle-factor-name">{item.label}</span>
            </span>
            <div className="vlab-cycle-factor-vals">
              <span className="vlab-cycle-factor-val mono">{item.val}</span>
              {item.ovVal && (
                <span className="vlab-cycle-factor-ov mono">{item.ovVal}</span>
              )}
            </div>
            <div className="vlab-cycle-bars" aria-hidden="true">
              <div className="vlab-cycle-bar-track">
                <div
                  className="vlab-cycle-bar-fill"
                  style={{
                    width: `${item.pct.toFixed(1)}%`,
                    background: showDualOverlay ? effectiveColor : item.color,
                  }}
                />
              </div>
              {item.ovPct !== null && (
                <div className="vlab-cycle-bar-track">
                  <div
                    className="vlab-cycle-bar-fill"
                    style={{
                      width: `${item.ovPct.toFixed(1)}%`,
                      background: secondaryColor,
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Footer compatto con legenda anelli e rapporto flusso live */}
      <div className="vlab-cycle-footer">
        {showDualOverlay ? (
          <span className="vlab-cycle-legend">
            <span style={{ color: effectiveColor }}>— {effectiveCycle === 'U_Pu' ? 'U' : 'Th'}</span>
            <span style={{ color: secondaryColor }}>-- {secondaryCycle === 'U_Pu' ? 'U' : 'Th'}</span>
          </span>
        ) : (
          <span className="vlab-cycle-legend">
            {overlayBoth && !isSubcritical && (
              <span style={{ color: effectiveColor, marginRight: 6 }}>
                solo {effectiveCycle === 'U_Pu' ? 'U' : 'Th'} ·
              </span>
            )}
            ε = <span className="mono">{effectiveState ? (Math.abs(effectiveState.eps - 1) < 1e-6 ? '1' : effectiveState.eps.toFixed(3)) : '1'}</span>
          </span>
        )}
        <span className="vlab-cycle-flux mono">
          <span className="sym-bar">Φ</span>/Φ<sub>0</sub> {fluxRatio.toFixed(2)}×
        </span>
      </div>
    </div>
  );
};
