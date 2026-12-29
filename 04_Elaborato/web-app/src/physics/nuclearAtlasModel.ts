/**
 * Modello Fisico Puro dell'Atlante Nucleare 3D — Raggi Nucleari Reali (fm) vs Sezioni d'Urto JANIS (barn).
 * Tutti i dati microscopici provengono direttamente da `NUCLEAR_DATA` (`dati_nucleari.json` / JANIS)
 * e dal motore `reactorEngine.ts` (Single Source of Truth).
 */

import {
  buildCoreParameters,
  prepareCrossSections,
  NUCLEAR_DATA,
  thermalAvgSigma,
} from './reactorEngine';
import { createDeterministicRng, halton } from './neutronics3DModel';
import { NUCLIDE_COLORS } from '../design/particlePalette';

export const R0_FM = 1.25; // Raggio nucleare modello a goccia liquida: R = r0 * A^(1/3) [fm]
export const R_NUCLEON_FM = 0.841; // Raggio fisico RMS del protone/nucleone singolo (A = 1) [fm]
export const BARN_TO_FM2 = 100.0; // 1 barn = 1e-28 m^2 = 100 fm^2
export const DE_BROGLIE_THERMAL_FM = 180000.0; // lambda_th(0.0253 eV) ~= 1.80 A = 1.80e5 fm

export type AtlasNuclideId =
  | 'n'
  | 'H1'
  | 'B10'
  | 'O16'
  | 'Th232'
  | 'U233'
  | 'U235'
  | 'U238'
  | 'Pu239';

export type AtlasRole = 'neutron' | 'moderatore' | 'veleno' | 'fertile' | 'fissile';
export type AtlasChannel = 'absorption' | 'fission' | 'capture' | 'scattering' | 'resonance' | 'total';
export type AtlasSpectrum = 'E0_00253' | 'T_300C';
export type AtlasPresetId = 'b10_u235_o16' | 'u235_vs_u238' | 'u233_vs_th232' | 'h1_vs_o16' | 'all';

export interface AtlasNuclideSpec {
  id: AtlasNuclideId;
  mass: number;
  el: string;
  nameIt: string;
  Z: number;
  N: number;
  A_int: number;
  A_exact: number;
  role: AtlasRole;
  roleLabel: string;
  cycleTag: 'comune' | 'U_Pu' | 'Th_U';
  accentHex: string;
  /** Raggio fisico del nucleo in femtometri (R = r0 * A^(1/3) per A > 1, R_NUCLEON_FM per A = 1) */
  R_phys_fm: number;
  /** Area geometrica classica pi * R^2 espressa in barn (1 b = 100 fm^2) */
  sigma_geom_b: number;
  /** Dati microscopici a E0 = 0.0253 eV da JANIS */
  sigma_f_0_b: number;
  sigma_c_0_b: number;
  sigma_a_0_b: number;
  sigma_s_b: number;
  sigma_t_0_b: number;
  /** Medie maxwelliane a 300 C (573.15 K) con fattori di Westcott g(T) */
  sigma_f_300_b: number;
  sigma_c_300_b: number;
  sigma_a_300_b: number;
  sigma_t_300_b: number;
  g_a_300C: number;
  g_f_300C: number;
  nu: number;
  I_inf_c_b: number;
  I_inf_f_b: number;
  I_inf_tot_b: number;
  physicsNote: string;
}

export interface NucleonPoint {
  x: number;
  y: number;
  z: number;
  isProton: boolean;
}

export interface AtlasPresetDef {
  id: AtlasPresetId;
  label: string;
  subtitle: string;
  nuclides: AtlasNuclideId[];
}

export const ATLAS_PRESETS: AtlasPresetDef[] = [
  {
    id: 'b10_u235_o16',
    label: 'Paradosso Quantistico',
    subtitle: '¹⁰B (piccolo, 3844 b) vs ²³⁵U vs ¹⁶O (trasparente)',
    nuclides: ['n', 'B10', 'O16', 'U235'],
  },
  {
    id: 'u235_vs_u238',
    label: '²³⁵U vs ²³⁸U',
    subtitle: 'Stesso Z=92 e quasi identico raggio, ma σₐ diversa di 255×',
    nuclides: ['n', 'U235', 'U238', 'Pu239'],
  },
  {
    id: 'u233_vs_th232',
    label: 'Ciclo Torio vs Uranio',
    subtitle: 'Confronto diretto ²³³U / ²³²Th e ²³⁵U / ²³⁸U',
    nuclides: ['U235', 'U238', 'U233', 'Th232'],
  },
  {
    id: 'h1_vs_o16',
    label: 'Moderatore H₂O',
    subtitle: 'Perché i neutroni si moderano su ¹H (20.47 b) e non su ¹⁶O',
    nuclides: ['n', 'H1', 'O16', 'B10'],
  },
  {
    id: 'all',
    label: 'Tutti (9)',
    subtitle: 'Panoramica completa del neutrone e degli 8 nuclidi del reattore',
    nuclides: ['n', 'H1', 'B10', 'O16', 'Th232', 'U233', 'U235', 'U238', 'Pu239'],
  },
];

function computePhysRadiusFm(A_int: number): number {
  return A_int <= 1 ? R_NUCLEON_FM : R0_FM * Math.cbrt(A_int);
}

function computeGeomBarn(radiusFm: number): number {
  return (Math.PI * radiusFm * radiusFm) / BARN_TO_FM2;
}

/** Raggio equivalente r_sigma [fm] di un bersaglio circolare di area sigma [barn]: pi * r^2 = 100 * sigma */
export function crossSectionRadiusFm(sigma_b: number): number {
  if (sigma_b <= 0) return 0;
  return Math.sqrt((sigma_b * BARN_TO_FM2) / Math.PI);
}

/** Rapporto di amplificazione quantistica sigma / sigma_geom rispetto all'area geometrica classica pi*R^2 */
export function quantumEnhancementRatio(sigma_b: number, sigma_geom_b: number): number {
  if (sigma_geom_b <= 0 || sigma_b <= 0) return 0;
  return sigma_b / sigma_geom_b;
}

function buildAtlasCatalog(): AtlasNuclideSpec[] {
  const core = buildCoreParameters();
  const xs = prepareCrossSections(core);
  const op = NUCLEAR_DATA.condizioni_operative;
  const n = NUCLEAR_DATA.nuclidi;

  const mk300 = (
    id: 'U235' | 'U238' | 'U233' | 'Th232' | 'Pu239' | 'H1' | 'O16' | 'B10',
  ) => {
    if (id === 'U235' || id === 'U238' || id === 'U233' || id === 'Th232' || id === 'Pu239') {
      const prepared = xs[id];
      return {
        sf300: prepared.sf_b,
        sc300: prepared.sc_b,
        sa300: prepared.sa_b,
      };
    }
    const raw = n[id];
    const sa300 = thermalAvgSigma(raw.sigma_f_0_b + raw.sigma_c_0_b, raw.g_a_300C, op.T0_K, op.T_op_K);
    return {
      sf300: 0,
      sc300: sa300,
      sa300,
    };
  };

  const specFromRaw = (cfg: {
    id: Exclude<AtlasNuclideId, 'n'>;
    mass: number;
    el: string;
    nameIt: string;
    Z: number;
    N: number;
    role: AtlasRole;
    roleLabel: string;
    cycleTag: 'comune' | 'U_Pu' | 'Th_U';
    accentHex: string;
    physicsNote: string;
  }): AtlasNuclideSpec => {
    const raw = n[cfg.id];
    const A_int = cfg.Z + cfg.N;
    const R_phys_fm = computePhysRadiusFm(A_int);
    const sigma_geom_b = computeGeomBarn(R_phys_fm);
    const sf0 = raw.sigma_f_0_b ?? 0;
    const sc0 = raw.sigma_c_0_b ?? 0;
    const sa0 = sf0 + sc0;
    const ss = raw.sigma_s_b;
    const st0 = sa0 + ss;
    const m300 = mk300(cfg.id);
    const IinfC = 'I_inf_c_b' in raw && typeof raw.I_inf_c_b === 'number' ? raw.I_inf_c_b : 0;
    const IinfF = 'I_inf_f_b' in raw && typeof raw.I_inf_f_b === 'number' ? raw.I_inf_f_b : 0;
    const gF = 'g_f_300C' in raw && typeof raw.g_f_300C === 'number' ? raw.g_f_300C : 1.0;
    const nu = 'nu' in raw && typeof raw.nu === 'number' ? raw.nu : 0;

    return {
      id: cfg.id,
      mass: cfg.mass,
      el: cfg.el,
      nameIt: cfg.nameIt,
      Z: cfg.Z,
      N: cfg.N,
      A_int,
      A_exact: raw.A_g_mol,
      role: cfg.role,
      roleLabel: cfg.roleLabel,
      cycleTag: cfg.cycleTag,
      accentHex: cfg.accentHex,
      R_phys_fm,
      sigma_geom_b,
      sigma_f_0_b: sf0,
      sigma_c_0_b: sc0,
      sigma_a_0_b: sa0,
      sigma_s_b: ss,
      sigma_t_0_b: st0,
      sigma_f_300_b: m300.sf300,
      sigma_c_300_b: m300.sc300,
      sigma_a_300_b: m300.sa300,
      sigma_t_300_b: m300.sa300 + ss,
      g_a_300C: raw.g_a_300C,
      g_f_300C: gF,
      nu,
      I_inf_c_b: IinfC,
      I_inf_f_b: IinfF,
      I_inf_tot_b: IinfC + IinfF,
      physicsNote: cfg.physicsNote,
    };
  };

  const rNeutron = computePhysRadiusFm(1);
  const neutronSpec: AtlasNuclideSpec = {
    id: 'n',
    mass: 1,
    el: 'n',
    nameIt: 'Neutrone libero',
    Z: 0,
    N: 1,
    A_int: 1,
    A_exact: 1.008665,
    role: 'neutron',
    roleLabel: 'Proiettile',
    cycleTag: 'comune',
    accentHex: NUCLIDE_COLORS.n,
    R_phys_fm: rNeutron,
    sigma_geom_b: computeGeomBarn(rNeutron),
    sigma_f_0_b: 0,
    sigma_c_0_b: 0,
    sigma_a_0_b: 0,
    sigma_s_b: 0,
    sigma_t_0_b: 0,
    sigma_f_300_b: 0,
    sigma_c_300_b: 0,
    sigma_a_300_b: 0,
    sigma_t_300_b: 0,
    g_a_300C: 1,
    g_f_300C: 1,
    nu: 0,
    I_inf_c_b: 0,
    I_inf_f_b: 0,
    I_inf_tot_b: 0,
    physicsNote:
      'Riferimento fisico: raggio fisico/magnetico del nucleone ~0.84 fm, ma a E₀ = 0.0253 eV la sua onda di de Broglie misura λ ≈ 1.80 Å (180 000 fm), 23 000× più grande di un nucleo di uranio.',
  };

  return [
    neutronSpec,
    specFromRaw({
      id: 'H1',
      mass: 1,
      el: 'H',
      nameIt: 'Idrogeno-1 (protone)',
      Z: 1,
      N: 0,
      role: 'moderatore',
      roleLabel: 'Moderatore',
      cycleTag: 'comune',
      accentHex: NUCLIDE_COLORS.H1,
      physicsNote:
        'Un solo protone (ξ = 1.0): ha massa quasi uguale al neutrone e grande sezione di scattering (20.47 b), perciò termalizza i neutroni veloci in ~18 urti.',
    }),
    specFromRaw({
      id: 'B10',
      mass: 10,
      el: 'B',
      nameIt: 'Boro-10',
      Z: 5,
      N: 5,
      role: 'veleno',
      roleLabel: 'Veleno (¹⁰B)',
      cycleTag: 'comune',
      accentHex: NUCLIDE_COLORS.B10,
      physicsNote:
        'Nucleo leggero (R = 2.69 fm, area geometrica 0.23 b), ma la sua sezione d’urto 1/v vale 3844 b (~16 900× l’area fisica): pochi ppm in acqua controllano migliaia di pcm.',
    }),
    specFromRaw({
      id: 'O16',
      mass: 16,
      el: 'O',
      nameIt: 'Ossigeno-16',
      Z: 8,
      N: 8,
      role: 'moderatore',
      roleLabel: 'Moderatore H₂O',
      cycleTag: 'comune',
      accentHex: NUCLIDE_COLORS.O16,
      physicsNote:
        'Nucleo doppiamente magico (Z = 8, N = 8): è più grande di ¹⁰B, ma assorbe quasi zero (0.00019 b), rendendo l’ossigeno dell’acqua quasi trasparente ai neutroni.',
    }),
    specFromRaw({
      id: 'Th232',
      mass: 232,
      el: 'Th',
      nameIt: 'Torio-232',
      Z: 90,
      N: 142,
      role: 'fertile',
      roleLabel: 'Fertile (Th)',
      cycleTag: 'Th_U',
      accentHex: NUCLIDE_COLORS.Th232,
      physicsNote:
        'Cattura termica 2.7× superiore a ²³⁸U (7.34 b vs 2.68 b a E₀; 4.65 b vs 1.71 b a 300 °C), ma integrale di risonanza molto più basso (84.5 b vs 276 b): richiede meno moderazione θ₁ e genera ²³³U.',
    }),
    specFromRaw({
      id: 'U233',
      mass: 233,
      el: 'U',
      nameIt: 'Uranio-233',
      Z: 92,
      N: 141,
      role: 'fissile',
      roleLabel: 'Fissile (Th)',
      cycleTag: 'Th_U',
      accentHex: NUCLIDE_COLORS.U233,
      physicsNote:
        'Fissile del ciclo Torio: cattura parassita più bassa a E₀ (42.3 b vs 99.4 b di ²³⁵U) → rapporto α = σc/σf = 0.079 a E₀ (0.073 a 300 °C) e fattore di riproduzione η superiore, con I∞,f = 775 b.',
    }),
    specFromRaw({
      id: 'U235',
      mass: 235,
      el: 'U',
      nameIt: 'Uranio-235',
      Z: 92,
      N: 143,
      role: 'fissile',
      roleLabel: 'Fissile (U)',
      cycleTag: 'U_Pu',
      accentHex: NUCLIDE_COLORS.U235,
      physicsNote:
        'Unico fissile naturale: σf = 586.7 b a 0.0253 eV (314× l’area geometrica πR² = 1.87 b). Fattore di Westcott gₐ(300 °C) = 0.9376.',
    }),
    specFromRaw({
      id: 'U238',
      mass: 238,
      el: 'U',
      nameIt: 'Uranio-238',
      Z: 92,
      N: 146,
      role: 'fertile',
      roleLabel: 'Fertile (U)',
      cycleTag: 'U_Pu',
      accentHex: NUCLIDE_COLORS.U238,
      physicsNote:
        'Stesso Z = 92 di ²³⁵U e raggio maggiore solo dello 0.4%, ma numero pari di neutroni (N = 146): nessuna fissione termica, σc = 2.68 b e forte trappola risonante I∞ = 276 b.',
    }),
    specFromRaw({
      id: 'Pu239',
      mass: 239,
      el: 'Pu',
      nameIt: 'Plutonio-239',
      Z: 94,
      N: 145,
      role: 'fissile',
      roleLabel: 'Breeding (U)',
      cycleTag: 'U_Pu',
      accentHex: NUCLIDE_COLORS.Pu239,
      physicsNote:
        'Generato da cattura su ²³⁸U: possiede una risonanza a 0.296 eV che porta il fattore di Westcott a gₐ(300 °C) = 1.615, rendendo la sezione d’urto di assorbimento molto superiore alla legge ideale 1/v.',
    }),
  ];
}

export const ATLAS_NUCLIDES: AtlasNuclideSpec[] = buildAtlasCatalog();

export const ATLAS_NUCLIDE_MAP: Record<AtlasNuclideId, AtlasNuclideSpec> = ATLAS_NUCLIDES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<AtlasNuclideId, AtlasNuclideSpec>,
);

/** Restituisce true se il canale selezionato ha un dato tabulato fisico nel modello per quel nuclide. */
export function isChannelTabulated(nuc: AtlasNuclideSpec, channel: AtlasChannel): boolean {
  if (nuc.id === 'n') return false;
  if (channel === 'resonance') {
    return nuc.id !== 'H1' && nuc.id !== 'B10' && nuc.id !== 'O16';
  }
  return true;
}

/** Restituisce la sezione d'urto microscopica [barn] per il canale e lo spettro scelti. */
export function getChannelCrossSectionBarn(
  nuc: AtlasNuclideSpec,
  channel: AtlasChannel,
  spectrum: AtlasSpectrum,
): number {
  if (nuc.id === 'n') return 0;
  if (channel === 'resonance') {
    return nuc.I_inf_tot_b;
  }
  if (channel === 'scattering') {
    return nuc.sigma_s_b;
  }
  if (spectrum === 'E0_00253') {
    if (channel === 'absorption') return nuc.sigma_a_0_b;
    if (channel === 'fission') return nuc.sigma_f_0_b;
    if (channel === 'capture') return nuc.sigma_c_0_b;
    return nuc.sigma_t_0_b;
  }
  if (channel === 'absorption') return nuc.sigma_a_300_b;
  if (channel === 'fission') return nuc.sigma_f_300_b;
  if (channel === 'capture') return nuc.sigma_c_300_b;
  return nuc.sigma_t_300_b;
}

/**
 * Genera un cluster 3D compatto e deterministico di Z protoni e N neutroni dentro una sfera di raggio radiusFm.
 * - Per A = 1 restituisce un singolo nucleone all'origine.
 * - Per A > 1 usa gusci concentrici con distribuzione di Fibonacci + rilassamento leggero e mescolamento Z/N uniforme.
 */
export function generateNucleonCluster(
  Z: number,
  N: number,
  radiusFm: number,
  seed = 20261201,
): NucleonPoint[] {
  const total = Z + N;
  if (total <= 0) return [];
  if (total === 1) {
    return [{ x: 0, y: 0, z: 0, isProton: Z === 1 }];
  }

  const rng = createDeterministicRng(seed);
  const maxCenterR = Math.max(0.2, radiusFm - 0.94);

  const pts: Array<{ x: number; y: number; z: number }> = [];

  // Campionamento volumetrico 3D quasi-casuale decorrelato (Halton basi 2, 3, 5) per sfera piena compatta
  for (let i = 0; i < total; i++) {
    if (i === 0 && total >= 4) {
      pts.push({
        x: (rng() - 0.5) * 0.08 * maxCenterR,
        y: (rng() - 0.5) * 0.08 * maxCenterR,
        z: (rng() - 0.5) * 0.08 * maxCenterR,
      });
      continue;
    }
    const uR = halton(i + 1, 2);
    const uY = halton(i + 1, 3);
    const uPhi = halton(i + 1, 5);
    const r = maxCenterR * Math.cbrt(Math.max(0.005, uR)) * (0.96 + 0.06 * rng());
    const cosTheta = Math.max(-1, Math.min(1, 1 - 2 * uY + (rng() - 0.5) * 0.04));
    const sinTheta = Math.sqrt(Math.max(0, 1 - cosTheta * cosTheta));
    const phi = 2 * Math.PI * uPhi + (rng() - 0.5) * 0.14;
    pts.push({
      x: r * sinTheta * Math.cos(phi),
      y: r * cosTheta,
      z: r * sinTheta * Math.sin(phi),
    });
  }

  // Rilassamento repulsivo equilibrato fino al bordo reale maxCenterR (nessun restringimento 0.975^16!)
  const minDist = Math.min(1.94, 1.72 * Math.cbrt((radiusFm * radiusFm * radiusFm) / total));
  const minDist2 = minDist * minDist;
  for (let iter = 0; iter < 16; iter++) {
    for (let i = 0; i < total; i++) {
      const a = pts[i];
      for (let j = i + 1; j < total; j++) {
        const b = pts[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 1e-8 && d2 < minDist2) {
          const d = Math.sqrt(d2);
          const push = ((minDist - d) / d) * 0.30;
          a.x -= dx * push;
          a.y -= dy * push;
          a.z -= dz * push;
          b.x += dx * push;
          b.y += dy * push;
          b.z += dz * push;
        }
      }
      const rMag = Math.hypot(a.x, a.y, a.z);
      if (rMag > maxCenterR) {
        const clamp = maxCenterR / rMag;
        a.x *= clamp;
        a.y *= clamp;
        a.z *= clamp;
      }
    }
  }

  // Assegna esattamente Z protoni e N neutroni con distribuzione omogenea (Fisher-Yates deterministico)
  const flags: boolean[] = Array.from({ length: total }, (_, idx) => idx < Z);
  for (let i = total - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = flags[i];
    flags[i] = flags[j];
    flags[j] = tmp;
  }

  return pts.map((p, idx) => ({
    x: p.x,
    y: p.y,
    z: p.z,
    isProton: flags[idx],
  }));
}
