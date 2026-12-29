/**
 * Regole Unificate — Design System "Deep Cherenkov Dark"
 * Single Source of Truth per colori, tratteggi daltonismo-safe e tipografia
 * condivisi tra CSS, Grafici SVG e Shader 3D Three.js.
 *
 * Riferimento: REGOLE_UNIFICATE.md (Sezione 3)
 */

export const THEME = {
  bg: {
    void: '#080E1A',
    surface: '#101A2E',
    elevated: '#17243D',
    border: '#1E293B',
    borderStrong: '#334155',
  },
  text: {
    primary: '#F1F5F9', // Contrasto > 17:1 su #080E1A (WCAG AAA)
    secondary: '#CBD5E1', // Contrasto > 11.5:1 (WCAG AAA)
    muted: '#94A3B8', // Contrasto > 6.0:1 (WCAG AA+)
  },
  semantic: {
    // Palette semantica rigorosa
    sky: '#38BDF8', // Blu cielo nitido -> Slider vivi e accenti UI neutri attivi
    uranium: '#22D3EE', // Ciano Cherenkov -> Ciclo U-235/U-238 & singolo CTA primario
    uraniumSoft: 'rgba(6, 182, 212, 0.18)',
    thorium: '#F59E0B', // Ambra / Oro -> Ciclo U-233/Th-232 (linea tratteggiata)
    thoriumSoft: 'rgba(245, 158, 11, 0.18)',
    boron: '#A855F7', // Viola -> Veleno di controllo B-10 (linea punteggiata)
    boronSoft: 'rgba(168, 85, 247, 0.16)',
    alert: '#FB7185', // Rosso-Corallo -> Allarmi, IAEA S1, instabilita' theta_2, azione termica
    alertSoft: 'rgba(251, 113, 133, 0.15)',
    safe: '#10B981', // Verde smeraldo -> Stabilita' theta_1 / Soglie OK
    safeSoft: 'rgba(16, 185, 129, 0.14)',
  },
  strokes: {
    uranium: undefined as string | undefined, // Linea continua
    thorium: '8 4', // Linea tratteggiata
    boron: '2 4', // Linea punteggiata
    threshold: '4 4', // Linea di soglia / target
  },
  fonts: {
    display: "'Inter', system-ui, -apple-system, sans-serif",
    body: "'Inter', system-ui, -apple-system, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  },
} as const;

export const CHART_STYLE = {
  viewBoxWidth: 620,
  viewBoxHeight: 310,
  padding: {
    top: 24,
    right: 62,
    bottom: 44,
    left: 62,
  },
  fonts: {
    sans: THEME.fonts.body,
    mono: THEME.fonts.mono,
    display: THEME.fonts.display,
  },
  fontSizes: {
    tick: 11,
    label: 11.5,
    legend: 11,
    badge: 10.5,
    sub: 8.5,
    gaugeValue: 13,
  },
  colors: {
    bg: THEME.bg.void,
    surface: THEME.bg.surface,
    grid: THEME.bg.border,
    border: THEME.bg.borderStrong,
    textPrimary: THEME.text.primary,
    textSecondary: THEME.text.secondary,
    textMuted: THEME.text.muted,
  },
  radius: 6,
} as const;
