import React from 'react';

export type SegmentedTone = 'neutral' | 'uranium' | 'thorium' | 'safe' | 'alert' | 'overlay';

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  tone?: SegmentedTone;
  title?: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string = string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  fill?: boolean;
  role?: 'group' | 'tablist';
  className?: string;
  style?: React.CSSProperties;
}

const TONE_CLASS: Record<SegmentedTone, string> = {
  neutral: 'active-neutral',
  uranium: 'active-u',
  thorium: 'active-th',
  safe: 'active-safe',
  alert: 'active-alert',
  overlay: 'active-overlay',
};

/**
 * Controllo segmentato unificato (altezza rigorosa h-8 = 32px, bottoni uniformi anche con apici/pedici).
 */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  fill = false,
  role = 'group',
  className = '',
  style,
}: SegmentedControlProps<T>) {
  const isTablist = role === 'tablist';
  const classes = ['segmented', fill ? 'segmented-fill' : '', className].filter(Boolean).join(' ');

  return (
    <div className={classes} role={role} aria-label={ariaLabel} style={style}>
      {options.map((opt) => {
        const isActive = opt.value === value;
        const activeClass = isActive ? TONE_CLASS[opt.tone ?? 'neutral'] : '';
        return (
          <button
            key={opt.value}
            type="button"
            role={isTablist ? 'tab' : undefined}
            aria-selected={isTablist ? isActive : undefined}
            aria-pressed={!isTablist ? isActive : undefined}
            className={activeClass}
            title={opt.title}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
