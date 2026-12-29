import React, { useEffect, useId, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

interface ControlSliderProps {
  label: React.ReactNode;
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  defaultValue?: number;
  accent?: 'neutral' | 'uranium' | 'thorium' | 'boron';
  hint?: string;
  decimals?: number;
  autoLoopMode?: 'pingpong' | 'loop';
  reducedMotion?: boolean;
  hideAutoPlay?: boolean;
  /** Zona ad alta precisione: allarga la corsa del mouse e rallenta l'auto-play nell'intervallo [min, max] */
  slowZone?: {
    min: number;
    max: number;
    /** Quota della traccia [0..1] riservata alla zona fine (default 0.45) */
    trackShare?: number;
    /** Fattore moltiplicativo velocità auto-play dentro la zona (default 0.22) */
    autoSpeedFactor?: number;
  };
  onChange: (val: number) => void;
}

export const ControlSlider: React.FC<ControlSliderProps> = ({
  label,
  ariaLabel,
  value,
  min,
  max,
  step,
  unit,
  defaultValue,
  accent = 'neutral',
  hint,
  decimals = 2,
  autoLoopMode = 'pingpong',
  reducedMotion,
  hideAutoPlay = false,
  slowZone,
  onChange,
}) => {
  const sliderId = useId();
  const numId = useId();

  const formatVal = (v: number) => v.toFixed(decimals);

  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  const snap = (v: number) => {
    if (step <= 0 || !Number.isFinite(step)) {
      return Number(clamp(v).toFixed(Math.max(decimals, 4)));
    }
    const rounded = Math.round((v - min) / step) * step + min;
    return Number(clamp(rounded).toFixed(Math.max(decimals, 4)));
  };

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatVal(value));
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [autoRawValue, setAutoRawValue] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const [dragRawValue, setDragRawValue] = useState<number | null>(null);

  const trackWrapRef = useRef<HTMLDivElement | null>(null);
  const rangeInputRef = useRef<HTMLInputElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; pointerId: number; grabOffsetPx: number; lastEmitted: number }>({
    active: false,
    pointerId: -1,
    grabOffsetPx: 0,
    lastEmitted: value,
  });
  const dirRef = useRef<1 | -1>(1);
  const valRef = useRef(value);
  const onChangeRef = useRef(onChange);
  valRef.current = value;
  onChangeRef.current = onChange;

  const displayValue = dragging && dragValue !== null ? dragValue : value;
  const thumbValue =
    dragging && dragRawValue !== null
      ? dragRawValue
      : autoPlaying && autoRawValue !== null
        ? autoRawValue
        : displayValue;

  const isReducedMotion =
    reducedMotion ??
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  useEffect(() => {
    if (!editing) {
      setDraft(formatVal(displayValue));
    }
  }, [displayValue, decimals, editing]);

  useEffect(() => {
    if (isReducedMotion && autoPlaying) {
      setAutoPlaying(false);
    }
  }, [isReducedMotion, autoPlaying]);

  // Mappatura lineare a tratti per la slowZone (maggiore precisione col mouse dentro la regione dei minimi)
  const validSlowZone =
    slowZone &&
    slowZone.max > slowZone.min &&
    slowZone.min >= min &&
    slowZone.max <= max &&
    (slowZone.min > min || slowZone.max < max) &&
    max > min
      ? (() => {
          const zMin = slowZone.min;
          const zMax = slowZone.max;
          const share = Math.max(0.15, Math.min(0.7, slowZone.trackShare ?? 0.45));
          const leftSpan = Math.max(0, zMin - min);
          const rightSpan = Math.max(0, max - zMax);
          const outSpan = leftSpan + rightSpan;
          const fStart = outSpan > 0 ? (leftSpan / outSpan) * (1 - share) : 0;
          const fEnd = fStart + share;
          return {
            min: zMin,
            max: zMax,
            fStart,
            fEnd,
            autoSpeedFactor: Math.max(0.08, Math.min(1, slowZone.autoSpeedFactor ?? 0.22)),
          };
        })()
      : null;

  const valToFrac = (v: number): number => {
    if (max <= min) return 0;
    const cv = clamp(v);
    if (!validSlowZone) return (cv - min) / (max - min);
    const { min: zMin, max: zMax, fStart, fEnd } = validSlowZone;
    if (cv <= zMin) return zMin > min ? ((cv - min) / (zMin - min)) * fStart : 0;
    if (cv >= zMax) return max > zMax ? fEnd + ((cv - zMax) / (max - zMax)) * (1 - fEnd) : 1;
    return fStart + ((cv - zMin) / (zMax - zMin)) * (fEnd - fStart);
  };

  const fracToVal = (f: number): number => {
    if (max <= min) return min;
    const cf = Math.max(0, Math.min(1, f));
    if (!validSlowZone) return min + cf * (max - min);
    const { min: zMin, max: zMax, fStart, fEnd } = validSlowZone;
    if (cf <= fStart) return fStart > 0 ? min + (cf / fStart) * (zMin - min) : min;
    if (cf >= fEnd) return fEnd < 1 ? zMax + ((cf - fEnd) / (1 - fEnd)) * (max - zMax) : max;
    return zMin + ((cf - fStart) / (fEnd - fStart)) * (zMax - zMin);
  };

  // Auto-play fluido basato su requestAnimationFrame + dt (~15 s per corsa completa, rallentato nella slowZone)
  useEffect(() => {
    if (!autoPlaying || isReducedMotion || max <= min) {
      setAutoRawValue(null);
      return;
    }
    const span = max - min;
    const sweepDurationS = 15.0;
    const baseSpeedPerSec = span / sweepDurationS;
    let rafId = 0;
    let lastTs = performance.now();
    let continuousVal = clamp(valRef.current);
    let lastEmitted = valRef.current;
    setAutoRawValue(continuousVal);

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;
      const inSlow =
        validSlowZone !== null && continuousVal >= validSlowZone.min && continuousVal <= validSlowZone.max;
      const effSpeed = inSlow ? baseSpeedPerSec * validSlowZone.autoSpeedFactor : baseSpeedPerSec;
      const dir = autoLoopMode === 'loop' ? 1 : dirRef.current;
      continuousVal += dir * effSpeed * dt;
      if (autoLoopMode === 'loop') {
        if (continuousVal > max) continuousVal = min + ((continuousVal - min) % span);
      } else {
        if (continuousVal >= max) {
          continuousVal = max;
          dirRef.current = -1;
        } else if (continuousVal <= min) {
          continuousVal = min;
          dirRef.current = 1;
        }
      }
      setAutoRawValue(continuousVal);
      const snapped = snap(continuousVal);
      if (Math.abs(snapped - lastEmitted) > 1e-12) {
        lastEmitted = snapped;
        onChangeRef.current(snapped);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      setAutoRawValue(null);
    };
  }, [autoPlaying, isReducedMotion, min, max, step, autoLoopMode, slowZone?.min, slowZone?.max, slowZone?.autoSpeedFactor]);

  const commitDraft = () => {
    const normalized = draft.trim().replace(',', '.');
    const parsed = Number(normalized);
    if (normalized !== '' && Number.isFinite(parsed)) {
      const next = clamp(parsed);
      onChange(next);
      setDraft(formatVal(next));
    } else {
      setDraft(formatVal(value));
    }
    setEditing(false);
  };

  const frac = valToFrac(thumbValue);
  const pct = frac * 100;

  const THUMB_R = 7;

  const rawAndSnappedFromClientX = (clientX: number, offsetPx = 0) => {
    const el = trackWrapRef.current;
    if (!el || max <= min) return { raw: value, snapped: value };
    const rect = el.getBoundingClientRect();
    const scale = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
    const thumbR = THUMB_R * scale;
    const usableW = Math.max(1, rect.width - thumbR * 2);
    const relX = clientX - offsetPx - (rect.left + thumbR);
    const nextFrac = Math.max(0, Math.min(1, relX / usableW));
    const raw = fracToVal(nextFrac);
    return { raw, snapped: snap(raw) };
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = trackWrapRef.current;
    if (!el) return;
    e.preventDefault();
    setAutoPlaying(false);
    rangeInputRef.current?.focus({ preventScroll: true });

    const rect = el.getBoundingClientRect();
    const scale = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
    const thumbR = THUMB_R * scale;
    const usableW = Math.max(1, rect.width - thumbR * 2);
    const thumbCenterX = rect.left + thumbR + frac * usableW;
    const deltaFromThumb = e.clientX - thumbCenterX;
    // Se si afferra il pallino da fermo (raggio più ampio su touch per comodità col pollice),
    // mantiene l'offset senza salti; se si clicca lontano sulla traccia, salta al punto toccato.
    const grabRadius = (e.pointerType === 'touch' ? 24 : 13) * scale;
    const grabOffsetPx = Math.abs(deltaFromThumb) <= grabRadius ? deltaFromThumb : 0;

    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      grabOffsetPx,
      lastEmitted: value,
    };
    setDragging(true);
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (grabOffsetPx === 0) {
      const { raw, snapped } = rawAndSnappedFromClientX(e.clientX, 0);
      setDragRawValue(raw);
      setDragValue(snapped);
      dragStateRef.current.lastEmitted = snapped;
      if (Math.abs(snapped - value) > 1e-12) {
        onChange(snapped);
      }
    } else {
      setDragRawValue(value);
      setDragValue(value);
    }
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragStateRef.current;
    if (!ds.active || ds.pointerId !== e.pointerId) return;
    const { raw, snapped } = rawAndSnappedFromClientX(e.clientX, ds.grabOffsetPx);
    setDragRawValue(raw);
    setDragValue(snapped);
    if (Math.abs(snapped - ds.lastEmitted) > 1e-12) {
      ds.lastEmitted = snapped;
      onChangeRef.current(snapped);
    }
  };

  const endTrackDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragStateRef.current;
    if (!ds.active || ds.pointerId !== e.pointerId) return;
    ds.active = false;
    setDragging(false);
    setDragValue(null);
    setDragRawValue(null);
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  };

  const isAtDefault =
    defaultValue === undefined ||
    Math.abs(displayValue - defaultValue) <= Math.max(step * 0.25, 0.0005);

  return (
    <div className="control-group">
      <div className="control-header">
        <label htmlFor={sliderId} className="control-label">
          {label}
        </label>
        <div className="control-input-wrap">
          <div className="control-value-pill">
            <input
              id={numId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              aria-label={`${ariaLabel} (valore numerico esatto in ${unit})`}
              className="number-input"
              value={editing ? draft : formatVal(displayValue)}
              onFocus={(e) => {
                setAutoPlaying(false);
                setEditing(true);
                setDraft(formatVal(displayValue));
                window.requestAnimationFrame(() => e.target.select());
              }}
              onChange={(e) => {
                const raw = e.target.value;
                if (/^-?[0-9]*[.,]?[0-9]*$/.test(raw)) {
                  setDraft(raw);
                  const normalized = raw.replace(',', '.');
                  if (normalized !== '' && normalized !== '-' && !normalized.endsWith('.')) {
                    const parsed = Number(normalized);
                    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
                      onChange(parsed);
                    }
                  }
                }
              }}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitDraft();
                  (e.target as HTMLInputElement).blur();
                } else if (e.key === 'Escape') {
                  setEditing(false);
                  setDraft(formatVal(value));
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <span className="unit-tag">{unit}</span>
          </div>
          {!hideAutoPlay && (
            <button
              type="button"
              className={`btn btn-sm btn-icon-auto${autoPlaying ? ' active' : ''}`}
              disabled={isReducedMotion}
              aria-pressed={autoPlaying}
              title={
                isReducedMotion
                  ? 'Animazione automatica disabilitata (Movimento ridotto attivo)'
                  : autoPlaying
                    ? `Metti in pausa variazione automatica (${ariaLabel})`
                    : `Varia automaticamente ${ariaLabel} per osservare l'effetto in tempo reale`
              }
              aria-label={`${autoPlaying ? 'Pausa' : 'Avvia'} variazione automatica per ${ariaLabel}`}
              onClick={() => setAutoPlaying((p) => !p)}
            >
              {autoPlaying ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
            </button>
          )}
          {defaultValue !== undefined && (
            <button
              type="button"
              className={`btn btn-sm btn-icon-auto control-reset-btn${isAtDefault ? ' is-hidden' : ''}`}
              tabIndex={isAtDefault ? -1 : 0}
              aria-hidden={isAtDefault}
              disabled={isAtDefault}
              title={`Ripristina valore di progetto (${defaultValue} ${unit})`}
              aria-label={`Ripristina ${ariaLabel} al valore di progetto ${defaultValue} ${unit}`}
              onClick={() => {
                setAutoPlaying(false);
                onChange(defaultValue);
              }}
            >
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={trackWrapRef}
        className={`slider-visual-wrap ${accent}${dragging ? ' is-dragging' : ''}`}
        style={
          {
            '--slider-pct': `${pct.toFixed(3)}%`,
            '--slider-frac': frac.toFixed(5),
            touchAction: 'none',
          } as React.CSSProperties
        }
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={endTrackDrag}
        onPointerCancel={endTrackDrag}
        onLostPointerCapture={endTrackDrag}
      >
        <div className="slider-visual-track" aria-hidden="true">
          {validSlowZone && (
            <div
              className="slider-slow-zone"
              style={{
                left: `calc(7px + (100% - 14px) * ${validSlowZone.fStart.toFixed(4)})`,
                width: `calc((100% - 14px) * ${(validSlowZone.fEnd - validSlowZone.fStart).toFixed(4)})`,
              }}
            />
          )}
          <div className="slider-visual-fill" />
        </div>
        <div className="slider-visual-thumb" aria-hidden="true" />
        <input
          ref={rangeInputRef}
          id={sliderId}
          type="range"
          aria-label={ariaLabel}
          className={`range-slider ${accent}`}
          value={displayValue}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            setAutoPlaying(false);
            onChange(parseFloat(e.target.value));
          }}
        />
      </div>

      {hint && <div className="control-hint">{hint}</div>}
    </div>
  );
};
