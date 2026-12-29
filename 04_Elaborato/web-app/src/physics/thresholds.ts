/**
 * Soglie di Sicurezza e Limiti Fisici / Normativi — Punto B (REGOLE_UNIFICATE.md)
 * Valutazione centralizzata di ogni configurazione di reattore con diagnosi accessibile.
 */

import { CycleType, DAYS_PER_MONTH, N_A_AVOGADRO, OperatingPoints, BurnupResult } from './reactorEngine';

export const SAFETY_THRESHOLDS = {
  IAEA_LEU_MAX_E: 0.20, // S1: 20%
  BETA_EFF_PCM: {
    U_Pu: 650, // U-235 (~0.0065)
    Th_U: 260, // U-233 (~0.0026)
  } as Record<CycleType, number>,
  N_SOLID_CM3: {
    // UO2 (10.97 g/cm^3, 270.03 g/mol) e ThO2 (10.00 g/cm^3, 264.04 g/mol)
    U_Pu: (10.97 / 270.03) * N_A_AVOGADRO,
    Th_U: (10.0 / 264.04) * N_A_AVOGADRO,
  } as Record<CycleType, number>,
  CYCLE_WINDOW_MONTHS: [6, 12] as [number, number], // S4
} as const;

export type DiagnosticSeverity = 'safe' | 'info' | 'warning' | 'danger';

export interface SafetyDiagnostic {
  code: 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7';
  severity: DiagnosticSeverity;
  title: string;
  message: string;
  physicsNote: string;
}

export function evaluateSafetyDiagnostics(params: {
  cycle: CycleType;
  e: number;
  rhoPcm: number;
  points: OperatingPoints | null;
  burnup: BurnupResult | null;
  selectedBranch?: 'theta_1' | 'theta_2';
}): SafetyDiagnostic[] {
  const { cycle, e, rhoPcm, points, burnup, selectedBranch = 'theta_1' } = params;
  const diags: SafetyDiagnostic[] = [];

  // S1: Vincolo IAEA LEU (e < 20%)
  if (e >= SAFETY_THRESHOLDS.IAEA_LEU_MAX_E) {
    diags.push({
      code: 'S1',
      severity: 'danger',
      title:
        cycle === 'U_Pu'
          ? `Violazione soglia IAEA LEU (e = ${(e * 100).toFixed(1)}% ≥ 20%)`
          : `Oltre il limite di confronto del 20% (e = ${(e * 100).toFixed(1)}%)`,
      message:
        cycle === 'U_Pu'
          ? 'Arricchimento nel regime HEU (Highly Enriched Uranium), non ammesso per reattori civili di potenza.'
          : 'Supera il limite di confronto del 20% (mutuato dalla soglia IAEA LEU per l’uranio).',
      physicsNote:
        'Vincolo normativo internazionale IAEA di non proliferazione per l’uranio a basso arricchimento: mantenere rigorosamente e < 20%.',
    });
  } else {
    diags.push({
      code: 'S1',
      severity: 'safe',
      title:
        cycle === 'U_Pu'
          ? `Conforme IAEA LEU (e = ${(e * 100).toFixed(1)}% < 20%)`
          : `Entro il limite del 20% (e = ${(e * 100).toFixed(1)}%)`,
      message:
        cycle === 'U_Pu'
          ? 'Arricchimento nel limite civile a basso arricchimento.'
          : 'Arricchimento entro il limite del 20% adottato per confronto omogeneo con la soglia IAEA LEU.',
      physicsNote: 'Il limite civile LEU (< 20%) garantisce la conformità ai criteri internazionali di non proliferazione.',
    });
  }

  // S6: Esistenza soluzione critica
  if (!points) {
    diags.push({
      code: 'S6',
      severity: 'danger',
      title: 'Configurazione Sottocritica — Nessuna soluzione critica',
      message: `Il massimo di k_eff(θ) non raggiunge K_T (ρ = ${rhoPcm.toFixed(0)} pcm).`,
      physicsNote:
        'Aumentare l’arricchimento e (< 20%), ridurre ρ_0 oppure aumentare il volume del nocciolo per ridurre le fughe B².',
    });
    return diags;
  }

  // S2: Regime di moderazione
  if (selectedBranch === 'theta_2') {
    diags.push({
      code: 'S2',
      severity: 'danger',
      title: `Punto sovra-moderato θ_2 = ${points.theta_2.toFixed(1)} (INSTABILE)`,
      message:
        'A destra del picco vale ∂k_eff/∂θ < 0: un riscaldamento riduce l’assorbimento dell’acqua e amplifica la potenza.',
      physicsNote:
        'Regime progettualmente scartato per coefficiente di temperatura del moderatore positivo (α_T > 0).',
    });
  } else {
    diags.push({
      code: 'S2',
      severity: 'safe',
      title: `Punto sotto-moderato θ₁ = ${points.theta_1.toFixed(2)} (STABILE)`,
      message: 'A sinistra del picco vale ∂k_eff/∂θ > 0: sicurezza termica intrinseca passiva.',
      physicsNote:
        'Se T↑ allora ρ_H2O↓ ⇒ N_M↓ ⇒ θ↓ ⇒ k_eff↓: il reattore si autostabilizza senza interventi esterni.',
    });
  }

  // S3: Confronto con beta_eff
  const beta = SAFETY_THRESHOLDS.BETA_EFF_PCM[cycle];
  const ratioBeta = rhoPcm / beta;
  if (rhoPcm <= 0) {
    diags.push({
      code: 'S3',
      severity: 'info',
      title: 'Reattività iniziale nulla: ρ₀ = 0 pcm (nessun veleno ¹⁰B richiesto)',
      message: `Il nocciolo è esattamente critico a inizio ciclo (k_eff = 1) senza eccesso di reattività né boro solubile.`,
      physicsNote: 'Senza riserva di reattività iniziale (ρ₀ = 0), la durata del ciclo a piena potenza è nulla.',
    });
  } else {
    diags.push({
      code: 'S3',
      severity: 'info',
      title: `Compensazione cinetica obbligatoria: ρ₀ = ${rhoPcm.toFixed(0)} pcm (${ratioBeta.toFixed(1)}× β_eff)`,
      message:
        cycle === 'Th_U'
          ? `U-233 ha β_eff ≈ ${beta} pcm (−60% rispetto a U-235): il controllo con veleno ¹⁰B è indispensabile per mantenere ρ_netta = 0.`
          : `U-235 ha β_eff ≈ ${beta} pcm: l’eccesso ρ₀ è interamente compensato dal veleno ¹⁰B (k_eff = 1).`,
      physicsNote:
        'Nessun reattore opera con ρ_netta > β_eff (criticità pronta); il boro azzera la reattività istantanea a inizio ciclo.',
    });
  }

  if (burnup) {
    // S4: Finestra operativa 6-12 mesi (o S7 se satura oltre 3000 giorni)
    const [minM, maxM] = SAFETY_THRESHOLDS.CYCLE_WINDOW_MONTHS;
    if (burnup.hit_max_days) {
      diags.push({
        code: 'S7',
        severity: 'warning',
        title: `Ciclo oltre orizzonte di simulazione (> ${(burnup.t_star_days / DAYS_PER_MONTH).toFixed(0)} mesi)`,
        message: `La carica iniziale supera l’orizzonte massimo simulato (${Math.round(burnup.t_star_days)} giorni).`,
        physicsNote: 'Ridurre l’arricchimento e o la reattività iniziale ρ_0 per rientrare nella finestra 6–12 mesi.',
      });
    } else if (burnup.t_star_months >= minM && burnup.t_star_months <= maxM) {
      diags.push({
        code: 'S4',
        severity: 'safe',
        title: `Durata ciclo nel target progettuale: t* = ${burnup.t_star_months.toFixed(2)} mesi`,
        message: `Rientra pienamente nella finestra operativa di progetto (${minM}–${maxM} mesi).`,
        physicsNote: `Energia prodotta nel ciclo: ${(burnup.energy_produced_MWd / 1e3).toFixed(1)} GWd_th.`,
      });
    } else {
      diags.push({
        code: 'S4',
        severity: 'warning',
        title: `Durata ciclo t* = ${burnup.t_star_months.toFixed(2)} mesi (target: ${minM}–${maxM} mesi)`,
        message:
          burnup.t_star_months < minM
            ? 'Ciclo inferiore a 6 mesi: aumentare arricchimento e o reattività iniziale ρ_0.'
            : 'Ciclo superiore a 12 mesi (tipico del Torio a pari e per I_∞ minore): confrontare anche a pari durata t*.',
        physicsNote: 'Il confronto U vs Th nel Cap. 4 include la taratura automatica a pari t*.',
      });
    }

    // S5: Limite densità fisica solida
    const nSolid = SAFETY_THRESHOLDS.N_SOLID_CM3[cycle];
    const ratioSolid = burnup.N_F0_cm3 / nSolid;
    const oxideName = cycle === 'U_Pu' ? 'UO_2' : 'ThO_2';
    const nSolidToken = cycle === 'U_Pu' ? 'N_UO2' : 'N_ThO2';
    if (burnup.N_F0_cm3 >= nSolid) {
      diags.push({
        code: 'S5',
        severity: 'danger',
        title: `Densità fisicamente impossibile: N_F0 ≥ ${nSolidToken} (${(ratioSolid * 100).toFixed(0)}% del solido)`,
        message:
          'La densità atomica omogeneizzata supera la densità atomica di metallo pesante dell’ossido ceramico solido compatto: limite della correlazione empirica di auto-schermaggio a θ < 1.',
        physicsNote:
          'Motivazione chiave per adottare I∞,c estratto da JANIS come riferimento del modello omogeneo.',
      });
    } else {
      diags.push({
        code: 'S5',
        severity: 'safe',
        title: `Densità omogenea valida: N_F0 = ${(ratioSolid * 100).toFixed(1)}% di ${nSolidToken} solido (${oxideName})`,
        message: `N_F0 = ${burnup.N_F0_cm3.toExponential(2)} at/cm³ < ${nSolid.toExponential(2)} at/cm³.`,
        physicsNote:
          'Nel mezzo omogeneo la densità atomica media N_F0 è distribuita sull’intero volume attivo V, risultando quindi strettamente inferiore alla densità atomica di metallo pesante dell’ossido ceramico solido compatto.',
      });
    }
  }

  return diags;
}
