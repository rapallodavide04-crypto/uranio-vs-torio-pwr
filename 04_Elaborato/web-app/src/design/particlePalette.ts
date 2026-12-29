/**
 * Single Source of Truth per i colori di tutte le particelle e nuclidi dell'applicazione
 * (Reattori 3D, Micro-cella Virtual Lab / Presentazione, Atlante Nuclei & sigma, Grafici e Legende).
 *
 * Modificando un colore qui si aggiornano automaticamente modelli fisici, scene WebGL,
 * fallback statici SVG, pannelli di cinetica e tutte le legende accanto ai modelli 3D.
 */

export type PaletteNuclideId =
  | 'n'
  | 'H1'
  | 'B10'
  | 'O16'
  | 'Th232'
  | 'U233'
  | 'U235'
  | 'U238'
  | 'Pu239';

export type PaletteCycleType = 'U_Pu' | 'Th_U';

/** Palette scientifica unificata CPK + Nucleare (unica fonte di verita'). */
export const PARTICLE_PALETTE = {
  // Neutroni
  neutronFast: '#FEF08A',
  neutronFastEmissive: '#FDE047',
  neutronFastLegend: '#FEF9C3',
  neutronThermal: '#22D3EE',
  neutronThermalEmissive: '#0891B2',
  neutronLeak: '#FB7185',
  neutronLeakEmissive: '#E11D48',

  // Moderatore H2O (convenzione CPK: Ossigeno rosso, Idrogeno bianco)
  oxygen16: '#DC2626',
  oxygen16Emissive: '#991B1B',
  hydrogen1: '#F8FAFC',
  hydrogen1Emissive: '#CBD5E1',

  // Combustibili e fertili (famiglia Uranio in spettro verde/petrolio/lime, Torio ambra-bronzo, Plutonio arancione)
  uranium235: '#10B981',
  uranium235Emissive: '#047857',
  uranium238: '#0D9488',
  uranium238Emissive: '#115E59',
  uranium233: '#84CC16',
  uranium233Emissive: '#4D7C0F',
  uranium233Bred: '#A3E635',
  uranium233BredEmissive: '#65A30D',
  thorium232: '#D97706',
  thorium232Emissive: '#92400E',
  plutonium239: '#F97316',
  plutonium239Emissive: '#C2410C',

  // Veleno di controllo
  boron10: '#A78BFA',
  boron10Emissive: '#7C3AED',

  // Prodotti di fissione, veleni e catture
  fissionHeavy: '#F59E0B',
  fissionHeavyEmissive: '#B45309',
  fissionLight: '#EC4899',
  fissionLightEmissive: '#BE185D',
  poisonXe135: '#E879F9',
  poisonXe135Emissive: '#A21CAF',
  radiativeCapture: '#94A3B8',
  resonanceCapture: '#A78BFA',

  // Nucleoni costituenti nell'Atlante Nucleare 3D
  proton: '#FB7185',
  neutronNucleon: '#CBD5E1',
} as const;

/** Colore univoco di riferimento per ciascun nuclide dell'Atlante Nuclei & sigma (e rispettive sezioni d'urto). */
export const NUCLIDE_COLORS: Record<PaletteNuclideId, string> = {
  n: PARTICLE_PALETTE.neutronFast,
  H1: PARTICLE_PALETTE.hydrogen1,
  O16: PARTICLE_PALETTE.oxygen16,
  B10: PARTICLE_PALETTE.boron10,
  U235: PARTICLE_PALETTE.uranium235,
  U238: PARTICLE_PALETTE.uranium238,
  U233: PARTICLE_PALETTE.uranium233,
  Th232: PARTICLE_PALETTE.thorium232,
  Pu239: PARTICLE_PALETTE.plutonium239,
};

/** Mappa estesa per i motori 3D del nocciolo e della micro-cella. */
export const SPECIES_COLORS_3D = {
  neutronFast: PARTICLE_PALETTE.neutronFast,
  neutronThermal: PARTICLE_PALETTE.neutronThermal,
  neutronLeak: PARTICLE_PALETTE.neutronLeak,
  oxygen: PARTICLE_PALETTE.oxygen16,
  oxygenEmissive: PARTICLE_PALETTE.oxygen16Emissive,
  hydrogen: PARTICLE_PALETTE.hydrogen1,
  hydrogenEmissive: PARTICLE_PALETTE.hydrogen1Emissive,
  uranium235: PARTICLE_PALETTE.uranium235,
  uranium235Emissive: PARTICLE_PALETTE.uranium235Emissive,
  uranium238: PARTICLE_PALETTE.uranium238,
  uranium238Emissive: PARTICLE_PALETTE.uranium238Emissive,
  uranium233: PARTICLE_PALETTE.uranium233,
  uranium233Emissive: PARTICLE_PALETTE.uranium233Emissive,
  boron10: PARTICLE_PALETTE.boron10,
  boron10Emissive: PARTICLE_PALETTE.boron10Emissive,
  plutonium239: PARTICLE_PALETTE.plutonium239,
  plutonium239Emissive: PARTICLE_PALETTE.plutonium239Emissive,
  uranium233Bred: PARTICLE_PALETTE.uranium233Bred,
  uranium233BredEmissive: PARTICLE_PALETTE.uranium233BredEmissive,
  thorium232: PARTICLE_PALETTE.thorium232,
  thorium232Emissive: PARTICLE_PALETTE.thorium232Emissive,
  fissionHeavy: PARTICLE_PALETTE.fissionHeavy,
  fissionLight: PARTICLE_PALETTE.fissionLight,
  poisonXe135: PARTICLE_PALETTE.poisonXe135,
  radiativeCapture: PARTICLE_PALETTE.radiativeCapture,
  resonanceCapture: PARTICLE_PALETTE.resonanceCapture,
} as const;

export interface CycleParticleColors {
  fissile: string;
  fissileEmissive: string;
  fertile: string;
  fertileEmissive: string;
  bred: string;
  bredEmissive: string;
}

/** Restituisce i colori di fissile, fertile e nuclide generato per il ciclo selezionato dalla Single Source of Truth. */
export function getCycleParticleColors(cycle: PaletteCycleType): CycleParticleColors {
  if (cycle === 'U_Pu') {
    return {
      fissile: PARTICLE_PALETTE.uranium235,
      fissileEmissive: PARTICLE_PALETTE.uranium235Emissive,
      fertile: PARTICLE_PALETTE.uranium238,
      fertileEmissive: PARTICLE_PALETTE.uranium238Emissive,
      bred: PARTICLE_PALETTE.plutonium239,
      bredEmissive: PARTICLE_PALETTE.plutonium239Emissive,
    };
  }
  return {
    fissile: PARTICLE_PALETTE.uranium233,
    fissileEmissive: PARTICLE_PALETTE.uranium233Emissive,
    fertile: PARTICLE_PALETTE.thorium232,
    fertileEmissive: PARTICLE_PALETTE.thorium232Emissive,
    bred: PARTICLE_PALETTE.uranium233Bred,
    bredEmissive: PARTICLE_PALETTE.uranium233BredEmissive,
  };
}
