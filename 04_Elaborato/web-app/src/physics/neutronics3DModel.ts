/**
 * Modello Fisico 3D Verificabile — Accoppiamento diretto tra reactorEngine.ts e le scene Three.js (Macro & Micro).
 * Ogni grandezza visiva (geometria V = cost, campionamento J0*cos, rateo di fissione a P costante,
 * concentrazione omogenea di boro 10B, probabilita' di fuga 1 - P_NL, cinematica di scattering su 1H
 * e 4 fattori nella micro-cella) deriva da funzioni pure testate automaticamente da verify3DPhysics.ts (P1-P8).
 */

import {
  BARN_TO_CM2,
  besselJ0,
  buildCoreParameters,
  type CycleType,
  HD_OPT_B2,
  J0_1,
  NUCLEAR_DATA,
  prepareCrossSections,
  type ResonanceMode,
} from './reactorEngine';
import { SPECIES_COLORS_3D } from '../design/particlePalette';

export { SPECIES_COLORS_3D };

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Sequenza quasi-casuale di Halton 1D in (0, 1) per campionamento spaziale uniforme senza bande. */
export function halton(index: number, base: number): number {
  let f = 1.0;
  let r = 0.0;
  let i = Math.max(1, Math.floor(index));
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

/** PRNG deterministico Mulberry32 in [0, 1) per viste statiche e test riproducibili. */
export function createDeterministicRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const LEAKAGE_VISUAL_GAIN = 52.0; // Fattore di calibrazione visiva per fughe PWR realistiche (~2-3% a H/D ottimale)
export const REF_PHI_BAR_BOL = 2.9062470859457035e13; // Flusso medio nominale BOL Uranio (e = 12%, rho_0 = 5000 pcm, I_inf)
export const REF_BORON_PPM_FULL = 240.0; // Scala lineare comune boro 10B [ppm] (copre U ~63 ppm e Th ~221 ppm senza saturare)
export const REF_FISSILE_N1_BOL = 2.747061538481565e20; // Densita' fissile iniziale nominale BOL Uranio [at/cm^3]
export const REF_FISSILE_N1_FULL = 1.15e21; // Scala lineare comune fissile N_1 [at/cm^3] (copre U BOL/EOL e Th e=12% ~1.08e21 senza saturare)
export const NOMINAL_POWER_MW = 3000.0;
export const NOMINAL_VOLUME_M3 = 33.84922110626647;
export const NOMINAL_TEMP_C = 300.0;
export const NOMINAL_RHO_H2O = 0.720;
export const SIGMA_GEOM_NEUTRON_B = (Math.PI * 0.841 * 0.841) / 100.0; // Area geometrica fisica neutrone (r=0.841 fm)
export const MICRO_SPECIES_SCALE = 3.1; // Fattore di scala uniforme nella micro-cella rispetto al nocciolo macro
export const MAX_NEUTRONS_3D = 260;
export const BASE_FISSION_FLASHES_3D = 12;
export const MAX_FISSION_FLASHES_3D = 28;
export const MAX_BORON_3D = 80;
export const MAX_BREED_3D = 100;
export const MAX_MICRO_NEUTRONS_3D = 80;
export const MAX_MICRO_H2O_3D = 90;

export type ParticleDensityPreset = 'low' | 'normal' | 'high';

export const PARTICLE_DENSITY_MULTIPLIERS: Record<ParticleDensityPreset, number> = {
  low: 1,
  normal: 2,
  high: 3,
};

/** Costanti fisiche cinetica neutronica: v = sqrt(2 * E / m_n). */
export const NEUTRON_MASS_KG = 1.674927498e-27;
export const EV_TO_JOULES = 1.602176634e-19;
export const NEUTRON_FAST_ENERGY_EV = 2.0e6; // ~2 MeV medi da fissione
export const NEUTRON_THERMAL_ENERGY_EV = 0.04939; // k_B * T a 300 °C (573.15 K)

/** Velocita' fisica del neutrone in km/s a partire dall'energia cinetica in eV. */
export function neutronSpeedKmSFromEnergyEv(energyEv: number): number {
  const safeE = Math.max(1e-4, energyEv);
  const vMs = Math.sqrt((2.0 * safeE * EV_TO_JOULES) / NEUTRON_MASS_KG);
  return vMs / 1000.0;
}

/**
 * Aggiornamento monotono dell'energia neutronica [eV] dopo un urto di moderazione su 1H in letargia,
 * dipendente dalla deflessione (1 - mu_lab) e convergente a NEUTRON_THERMAL_ENERGY_EV a termalizzazione completata.
 */
export function computeNeutronEnergyAfterFastStep(
  currentEnergyEv: number,
  muLab: number,
  remainingFastStepsAfter: number,
): number {
  if (remainingFastStepsAfter <= 0) {
    return NEUTRON_THERMAL_ENERGY_EV;
  }
  const safeCurr = Math.max(NEUTRON_THERMAL_ENERGY_EV, currentEnergyEv);
  const lethCur = Math.log(safeCurr / NEUTRON_THERMAL_ENERGY_EV);
  const stepFrac = 0.24 + 0.34 * Math.max(0.0, Math.min(1.0, 1.0 - muLab));
  const nextLeth = lethCur * Math.max(0.08, 1.0 - stepFrac);
  const nextE = NEUTRON_THERMAL_ENERGY_EV * Math.exp(nextLeth);
  return Math.max(NEUTRON_THERMAL_ENERGY_EV * 1.15, Math.min(safeCurr * 0.92, nextE));
}

/** Velocita' visive shiftate verso il basso (1x rallentato ~50% per osservare bene urti e fissioni, e cosi' tutti gli step). */
export const MACRO_FAST_SPEED_3D = 0.92;
export const MACRO_THERMAL_SPEED_3D = 0.26;
export const MICRO_FAST_SPEED_3D = 0.92;
export const MICRO_THERMAL_SPEED_3D = 0.27;

export interface AsymmetricFissionSplit {
  parentCompoundA: number;
  nuEmitted: number;
  lightA: number;
  heavyA: number;
  /** Rapporto raggi nucleari R_H / R_L = (A_H / A_L)^(1/3) */
  radiusRatioHOverL: number;
  /** Conservazione q.d.m. |p_L| = |p_H| => v_L / v_H = A_H / A_L */
  speedRatioLOverH: number;
  energyLightMeV: number;
  energyHeavyMeV: number;
  heavySymbol: string;
  heavyZ: number;
  heavySigmaTotB: number;
  heavySceneR: number;
  heavyColorHex: string;
  lightSymbol: string;
  lightZ: number;
  lightSigmaTotB: number;
  lightSceneR: number;
  lightColorHex: string;
  isPoisonHeavy: boolean;
}

interface FissionProductPairSpec {
  heavyA: number;
  heavyEl: string;
  heavyZ: number;
  heavySigmaTotB: number;
  isPoisonHeavy?: boolean;
  lightA: number;
  lightEl: string;
  lightZ: number;
  lightSigmaTotB: number;
}

const FISSION_PRODUCT_CATALOG: Record<CycleType, Record<2 | 3, FissionProductPairSpec[]>> = {
  U_Pu: {
    2: [
      { heavyA: 140, heavyEl: 'Xe', heavyZ: 54, heavySigmaTotB: 4.2, lightA: 94, lightEl: 'Sr', lightZ: 38, lightSigmaTotB: 5.8 },
      { heavyA: 135, heavyEl: 'Xe', heavyZ: 54, heavySigmaTotB: 2.65e6, isPoisonHeavy: true, lightA: 99, lightEl: 'Sr', lightZ: 38, lightSigmaTotB: 6.2 },
      { heavyA: 137, heavyEl: 'Cs', heavyZ: 55, heavySigmaTotB: 6.1, lightA: 97, lightEl: 'Rb', lightZ: 37, lightSigmaTotB: 5.9 },
      { heavyA: 138, heavyEl: 'Ba', heavyZ: 56, heavySigmaTotB: 4.0, lightA: 96, lightEl: 'Kr', lightZ: 36, lightSigmaTotB: 5.3 },
    ],
    3: [
      { heavyA: 141, heavyEl: 'Ba', heavyZ: 56, heavySigmaTotB: 11.4, lightA: 92, lightEl: 'Kr', lightZ: 36, lightSigmaTotB: 7.8 },
      { heavyA: 144, heavyEl: 'Ba', heavyZ: 56, heavySigmaTotB: 8.5, lightA: 89, lightEl: 'Kr', lightZ: 36, lightSigmaTotB: 7.4 },
      { heavyA: 139, heavyEl: 'Xe', heavyZ: 54, heavySigmaTotB: 6.4, lightA: 94, lightEl: 'Sr', lightZ: 38, lightSigmaTotB: 5.8 },
      { heavyA: 135, heavyEl: 'I', heavyZ: 53, heavySigmaTotB: 10.6, lightA: 98, lightEl: 'Y', lightZ: 39, lightSigmaTotB: 6.7 },
    ],
  },
  Th_U: {
    2: [
      { heavyA: 137, heavyEl: 'Cs', heavyZ: 55, heavySigmaTotB: 6.1, lightA: 95, lightEl: 'Rb', lightZ: 37, lightSigmaTotB: 5.6 },
      { heavyA: 135, heavyEl: 'Xe', heavyZ: 54, heavySigmaTotB: 2.65e6, isPoisonHeavy: true, lightA: 97, lightEl: 'Sr', lightZ: 38, lightSigmaTotB: 6.0 },
      { heavyA: 134, heavyEl: 'Te', heavyZ: 52, heavySigmaTotB: 4.9, lightA: 98, lightEl: 'Zr', lightZ: 40, lightSigmaTotB: 6.8 },
    ],
    3: [
      { heavyA: 139, heavyEl: 'Ba', heavyZ: 56, heavySigmaTotB: 9.9, lightA: 92, lightEl: 'Kr', lightZ: 36, lightSigmaTotB: 7.8 },
      { heavyA: 140, heavyEl: 'Ba', heavyZ: 56, heavySigmaTotB: 8.1, lightA: 91, lightEl: 'Kr', lightZ: 36, lightSigmaTotB: 7.5 },
      { heavyA: 135, heavyEl: 'I', heavyZ: 53, heavySigmaTotB: 10.6, lightA: 96, lightEl: 'Y', lightZ: 39, lightSigmaTotB: 6.5 },
    ],
  },
};

/**
 * Scala logaritmica continua in decadi di sezione d'urto totale log10(sigma / SIGMA_GEOM_NEUTRON_B),
 * da rMin = 0.0084 (neutrone libero) fino a rMax = 0.039 su 8.1 decadi (135Xe), con tetto morbido 0.041.
 * Garantisce ordinamento stretto: 135Xe > 10B > 239Pu > 235U/233U > H2O > 1H > 238U/232Th > 16O > n.
 */
export function mapSigmaTotToSceneRadius(sigmaTotBarn: number): number {
  const rMin = 0.0084;
  const rMax = 0.039;
  const maxDecades = 8.1;
  const decades = Math.max(
    0,
    Math.log10(Math.max(SIGMA_GEOM_NEUTRON_B, sigmaTotBarn) / SIGMA_GEOM_NEUTRON_B),
  );
  const raw = rMin + ((rMax - rMin) * decades) / maxDecades;
  return Math.min(0.041, raw);
}

/**
 * Campiona il numero intero di neutroni pronti emessi per fissione (2 o 3) in modo da riprodurre esattamente
 * la molteplicita' media nu_bar da JANIS (U-235: 2.430, U-233: 2.485).
 */
export function samplePromptFissionNeutrons(
  cycle: CycleType,
  rng: () => number = Math.random,
): number {
  const nuBar =
    cycle === 'U_Pu' ? NUCLEAR_DATA.nuclidi.U235.nu : NUCLEAR_DATA.nuclidi.U233.nu;
  const floorNu = Math.floor(nuBar);
  const frac = nuBar - floorNu;
  return rng() < frac ? floorNu + 1 : floorNu;
}

/**
 * Calcola la ripartizione asimmetrica tipica dei frammenti di fissione (picco pesante Z=52..56 e picco leggero Z=36..40)
 * selezionando coppie reali JANIS con conservazione esatta di Z, massa A_L + A_H + nu = A* e q.d.m. A_L*v_L = A_H*v_H.
 */
export function computeAsymmetricFissionSplit(
  cycle: CycleType,
  nuEmitted: number,
  rng: () => number = Math.random,
): AsymmetricFissionSplit {
  const parentCompoundA = cycle === 'U_Pu' ? 236 : 234;
  const nuKey: 2 | 3 = nuEmitted >= 3 ? 3 : 2;
  const pairs = FISSION_PRODUCT_CATALOG[cycle][nuKey];
  const chosen = pairs[Math.min(pairs.length - 1, Math.floor(rng() * pairs.length))];
  const lightA = chosen ? chosen.lightA : cycle === 'U_Pu' ? 95 : 93;
  const heavyA = chosen ? chosen.heavyA : parentCompoundA - lightA - nuEmitted;
  const totalFragKeMeV = 168.0; // energia cinetica media dei due frammenti di fissione (~168 MeV su ~200 MeV)
  const energyLightMeV = (totalFragKeMeV * heavyA) / (lightA + heavyA);
  const energyHeavyMeV = (totalFragKeMeV * lightA) / (lightA + heavyA);
  const heavySigmaTotB = chosen?.heavySigmaTotB ?? 6.5;
  const lightSigmaTotB = chosen?.lightSigmaTotB ?? 6.2;
  const isPoisonHeavy = Boolean(chosen?.isPoisonHeavy);
  return {
    parentCompoundA,
    nuEmitted,
    lightA,
    heavyA,
    radiusRatioHOverL: Math.cbrt(heavyA / lightA),
    speedRatioLOverH: heavyA / lightA,
    energyLightMeV,
    energyHeavyMeV,
    heavySymbol: `${heavyA}${chosen?.heavyEl ?? 'Ba'}`,
    heavyZ: chosen?.heavyZ ?? 56,
    heavySigmaTotB,
    heavySceneR: mapSigmaTotToSceneRadius(heavySigmaTotB),
    heavyColorHex: isPoisonHeavy ? SPECIES_COLORS_3D.poisonXe135 : SPECIES_COLORS_3D.fissionHeavy,
    lightSymbol: `${lightA}${chosen?.lightEl ?? 'Kr'}`,
    lightZ: chosen?.lightZ ?? 36,
    lightSigmaTotB,
    lightSceneR: mapSigmaTotToSceneRadius(lightSigmaTotB),
    lightColorHex: SPECIES_COLORS_3D.fissionLight,
    isPoisonHeavy,
  };
}

/** Curva cinetica continua in funzione di Delta rho termico (nessun salto a gradino). */
export function computeThermalMultiplier(thermalDeltaRho: number): number {
  if (thermalDeltaRho > 0) {
    return 1.0 + 0.85 * Math.tanh(thermalDeltaRho / 650);
  }
  if (thermalDeltaRho < 0) {
    return 1.0 - 0.52 * Math.tanh(Math.abs(thermalDeltaRho) / 650);
  }
  return 1.0;
}

/** Direzione isotropa esatta sulla sfera unitaria S^2 (zero bias cubico). */
export function sampleIsotropicDir<T extends Vec3Like>(target: T, rng: () => number = Math.random): T {
  const uz = 2.0 * rng() - 1.0;
  const phi = rng() * Math.PI * 2.0;
  const rPerp = Math.sqrt(Math.max(0.0, 1.0 - uz * uz));
  target.x = rPerp * Math.cos(phi);
  target.y = uz;
  target.z = rPerp * Math.sin(phi);
  return target;
}

/** Scattering elastico isotropo nel CdM su 1H (A = 1): mu_lab = sqrt(u) in [0, 1], E[mu_lab] = 2/3. */
export function deflectForwardProton<T extends Vec3Like>(
  inDir: Readonly<Vec3Like>,
  target: T,
  rng: () => number = Math.random,
): number {
  const inLen = Math.hypot(inDir.x, inDir.y, inDir.z) || 1.0;
  const dx = inDir.x / inLen;
  const dy = inDir.y / inLen;
  const dz = inDir.z / inLen;

  const u = rng();
  const muLab = Math.sqrt(u);
  const sinTheta = Math.sqrt(Math.max(0.0, 1.0 - u));
  const phi = rng() * Math.PI * 2.0;

  let e1x: number;
  let e1y: number;
  let e1z: number;
  if (Math.abs(dy) < 0.9) {
    const inv = 1.0 / (Math.hypot(dz, dx) || 1.0);
    e1x = dz * inv;
    e1y = 0.0;
    e1z = -dx * inv;
  } else {
    const inv = 1.0 / (Math.hypot(dz, dy) || 1.0);
    e1x = 0.0;
    e1y = -dz * inv;
    e1z = dy * inv;
  }

  const e2x = dy * e1z - dz * e1y;
  const e2y = dz * e1x - dx * e1z;
  const e2z = dx * e1y - dy * e1x;

  const cPhi = Math.cos(phi) * sinTheta;
  const sPhi = Math.sin(phi) * sinTheta;

  const ox = dx * muLab + e1x * cPhi + e2x * sPhi;
  const oy = dy * muLab + e1y * cPhi + e2y * sPhi;
  const oz = dz * muLab + e1z * cPhi + e2z * sPhi;
  const oLen = Math.hypot(ox, oy, oz) || 1.0;

  target.x = ox / oLen;
  target.y = oy / oLen;
  target.z = oz / oLen;
  return muLab;
}

/** Cammino libero esponenziale (Beer-Lambert): l = -mfp * ln(u). */
export function sampleExpFreeFlight(mfp: number, rng: () => number = Math.random): number {
  return -mfp * Math.log(Math.max(1e-6, rng()));
}

export interface CylinderScale3D {
  hOverDClamped: number;
  scaleR: number;
  scaleH: number;
  /** Invariante di volume relativo: scaleR^2 * scaleH (costante al variare di H/D) */
  relativeVolume: number;
}

/**
 * Calcola i fattori di scala 3D (raggio, altezza) mantenendo rigorosamente costante il volume a parita' di volumeRatio,
 * e scalando proporzionalmente a volumeRatio^(1/3) quando il volume attivo varia.
 */
export function computeCylinderScale(hOverD: number, volumeRatio = 1.0): CylinderScale3D {
  const hd = Math.max(0.35, Math.min(2.6, hOverD));
  const volLinear = Math.cbrt(Math.max(0.25, Math.min(2.5, volumeRatio)));
  const scaleR = Math.cbrt(HD_OPT_B2 / hd) * 1.02 * volLinear;
  const scaleH = scaleR * hd;
  return {
    hOverDClamped: hd,
    scaleR,
    scaleH,
    relativeVolume: scaleR * scaleR * scaleH,
  };
}

/**
 * Campionamento Monte Carlo esatto dalla distribuzione volumetrica fondamentale di Helmholtz:
 *   p(r, theta, z) dr dtheta dz  propto  r * J0(nu0 * r) * cos(pi * z / 2) dr dtheta dz
 * con r in [0, 1], z in [-1, 1].
 * - Coordinata radiale: Rejection Sampling su p_r(r) propto r * J0(nu0 * r) (inviluppo 0.36 >= max ~ 0.336)
 * - Coordinata assiale: Inversione analitica esatta della CDF di cos(pi*y/2): y = (2/pi)*arcsin(2*u - 1)
 */
export function sampleHelmholtzPoint(rng: () => number = Math.random): {
  r: number;
  ang: number;
  y: number;
} {
  let r = 0.3;
  const envelope = 0.36;
  for (let iter = 0; iter < 64; iter++) {
    const candidate = rng();
    const pdf = candidate * Math.max(0, besselJ0(J0_1 * candidate));
    if (rng() * envelope <= pdf) {
      r = candidate;
      break;
    }
  }
  const uY = Math.max(1e-7, Math.min(1 - 1e-7, rng()));
  const y = (2.0 / Math.PI) * Math.asin(2.0 * uY - 1.0);
  const ang = rng() * Math.PI * 2.0;
  return { r, ang, y };
}

/**
 * Mappa linearmente la concentrazione di boro 10B [ppm] su una frazione visiva [0, 1] comune a tutti i cicli:
 * il rapporto visivo di particelle 10B nel nocciolo rispecchia esattamente il rapporto fisico ppm(t2)/ppm(t1).
 */
export function mapBoronPpmToVisualFraction(boronPpm: number): number {
  if (boronPpm <= 0) return 0;
  return Math.max(0, Math.min(1, boronPpm / REF_BORON_PPM_FULL));
}

/**
 * Mappa linearmente il flusso neutronico assoluto [n/(cm^2*s)] su un fattore di intensita' 3D ancorato al BOL Uranio nominale:
 * il numero visivo di neutroni scala proporzionalmente a Phi(t) / Phi_0.
 */
export function mapAbsoluteFluxToVisualIntensity(
  phiBar: number,
  refPhiBar = REF_PHI_BAR_BOL,
): number {
  if (phiBar <= 0) return 0.22;
  const ratio = phiBar / Math.max(1e-6, refPhiBar);
  return Math.max(0.22, Math.min(2.2, ratio));
}

/**
 * Mappa linearmente la densita' fissile assoluta N_1 [at/cm^3] su una frazione visiva [0, 1] comune a tutti i cicli:
 * il numero visivo di nuclei fissili rispecchia esattamente il consumo relativo N_1(t)/N_1(0) e il confronto U vs Th.
 */
export function mapFissileDensityToVisualFraction(
  n1Cm3: number,
  refN1Full = REF_FISSILE_N1_FULL,
): number {
  if (n1Cm3 <= 0) return 0;
  return Math.max(0, Math.min(1.0, n1Cm3 / Math.max(1e-6, refN1Full)));
}

/**
 * Ripartizione direzionale (radiale vs assiale) delle fughe geometriche al contorno in funzione di H/D.
 */
export function computeDirectionalLeakageShares(hOverD: number): {
  radialShare: number;
  axialShare: number;
} {
  const { scaleR, scaleH } = computeCylinderScale(hOverD);
  const br2 = (J0_1 / scaleR) ** 2;
  const bz2 = (Math.PI / (2 * scaleH)) ** 2;
  const b2 = br2 + bz2;
  return {
    radialShare: br2 / b2,
    axialShare: bz2 / b2,
  };
}

export interface Visual3DParams {
  fluxIntensity: number; // >= 0.4, scala con Phi(t)/Phi(0)
  boronFraction: number; // 0..1, scala con N_V(t)/N_V(0)
  thermalDeltaRho: number; // pcm: 0 = stazionario, <0 = stabile (theta_1), >0 = instabile (theta_2)
  breedingFraction: number; // 0..1
  realLeakageFraction: number; // 1 - P_NL (valore fisico reale in [0, 1])
  powerDensityFactor?: number; // (P/V) / (P_nom/V_nom), default 1.0
  isSubcritical?: boolean;
}

export interface Visual3DState {
  thermalMultiplier: number;
  effectiveFluxFactor: number;
  neutronCount: number;
  /**
   * Rateo di eventi di fissione visualizzati:
   * COSTANTE in esercizio stazionario a potenza specifica P/V costante (R_f = Sigma_f * Phi = P/(V*E_f) = cost),
   * scala con powerDensityFactor (P/V) e varia fuori stazionarieta' (perturbazione termica thermalDeltaRho != 0, k_eff != 1).
   */
  fissionRateCount: number;
  boronCount: number;
  breedCount: number;
  realLeakageFraction: number;
  leakageDisplayProb: number;
}

export function compute3DVisualState(params: Visual3DParams): Visual3DState {
  // Fattore cinetico continuo in caso di perturbazione termica fuori criticita'
  const thermalMultiplier = computeThermalMultiplier(params.thermalDeltaRho);
  const pdFactor = Math.max(0.35, Math.min(2.4, params.powerDensityFactor ?? 1.0));

  const clampedFlux = Math.max(0.22, Math.min(2.2, params.fluxIntensity));
  const effectiveFluxFactor = params.isSubcritical
    ? 0.2
    : Math.max(0.22, Math.min(2.4, clampedFlux * thermalMultiplier));

  // Popolazione neutronica scala proporzionalmente a Phi(t)/Phi(0) * thermalMultiplier
  const neutronCount = params.isSubcritical
    ? 18
    : Math.round(Math.max(18, Math.min(MAX_NEUTRONS_3D, 115 * effectiveFluxFactor)));

  // A potenza specifica P/V costante durante il burnup (thermalDeltaRho == 0),
  // Sigma_f(t) cala ma Phi(t) cresce esattamente dell'inverso => Sigma_f * Phi = P/(V*E_f) = COSTANTE!
  const fissionRateCount = params.isSubcritical
    ? 3
    : Math.round(
        Math.max(
          4,
          Math.min(MAX_FISSION_FLASHES_3D, BASE_FISSION_FLASHES_3D * pdFactor * thermalMultiplier),
        ),
      );

  const clampedBoron = Math.max(0, Math.min(1, params.boronFraction));
  const boronCount = Math.round(clampedBoron * MAX_BORON_3D);

  const clampedBreed = Math.max(0, Math.min(1, params.breedingFraction));
  const breedCount = Math.round(clampedBreed * MAX_BREED_3D);

  const realLeak = Math.max(0, Math.min(1, params.realLeakageFraction));
  const leakageDisplayProb = Math.max(0.015, Math.min(0.12, realLeak * LEAKAGE_VISUAL_GAIN));

  return {
    thermalMultiplier,
    effectiveFluxFactor,
    neutronCount,
    fissionRateCount,
    boronCount,
    breedCount,
    realLeakageFraction: realLeak,
    leakageDisplayProb,
  };
}

export interface MicroCellVisualParams {
  theta: number;
  resonanceMode: ResonanceMode;
  cycle: CycleType;
  thermalDeltaRho: number;
  resonanceEscapeP?: number;
  thermalUtilizationF?: number;
  effectiveI?: number;
  enrichment?: number;
  waterDensityRatio?: number;
  powerDensityFactor?: number;
}

export interface MicroCellVisualState {
  thermalMultiplier: number;
  activeNeutrons: number;
  speedMul: number;
  activeH2O: number;
  activeFissile: number;
  activeFertile: number;
  resRingScale: number;
  resonantCaptureProb: number;
  waterCaptureProb: number;
}

/**
 * Stato fisico continuo della Micro-Cella 3D (formula dei 4 fattori: eta, p, f + moderazione H2O).
 * Usa direttamente p, f e I_eff da reactorEngine.ts se forniti (con fallback analitico coerente).
 */
export function computeMicroCellVisualState(params: MicroCellVisualParams): MicroCellVisualState {
  const thermalMultiplier = computeThermalMultiplier(params.thermalDeltaRho);
  const pdFactor = Math.max(0.35, Math.min(2.4, params.powerDensityFactor ?? 1.0));
  const activeNeutrons = Math.round(
    Math.max(12, Math.min(MAX_MICRO_NEUTRONS_3D, 28 * thermalMultiplier * Math.sqrt(pdFactor))),
  );
  const speedMul = Math.max(0.52, Math.min(1.85, thermalMultiplier));

  const thetaNorm = Math.max(0.15, Math.min(1.0, Math.log10(Math.max(1.2, params.theta)) / 2.2));
  const wDens = Math.max(0.55, Math.min(1.25, params.waterDensityRatio ?? 1.0));
  // Se waterDensityRatio non è fornito esplicitamente, usa una riduzione continua (senza gradino discreto) legata a Δρ termico
  const effWaterDensity =
    params.waterDensityRatio !== undefined
      ? wDens
      : wDens * (1.0 - 0.20 * Math.tanh(Math.abs(params.thermalDeltaRho) / 450));
  const activeH2O = Math.max(
    12,
    Math.min(MAX_MICRO_H2O_3D, Math.round(MAX_MICRO_H2O_3D * thetaNorm * effWaterDensity)),
  );

  const clampedE = Math.max(0.02, Math.min(0.35, params.enrichment ?? 0.12));
  const activeFissile = Math.max(2, Math.min(18, Math.round(1 + clampedE * 66)));
  const activeFertile = Math.max(6, 28 - activeFissile);

  const resRingScale =
    params.effectiveI !== undefined && params.effectiveI > 0
      ? Math.max(0.55, Math.min(1.38, 0.52 + 0.80 * Math.sqrt(Math.min(300, params.effectiveI) / 276)))
      : params.resonanceMode === 'correlazione_L9'
        ? 0.65
        : params.cycle === 'U_Pu'
          ? 1.32
          : 0.78;

  const oneMinusP =
    params.resonanceEscapeP !== undefined
      ? Math.max(0.005, Math.min(0.95, 1.0 - params.resonanceEscapeP))
      : Math.max(0.02, Math.min(0.85, 1.0 - Math.exp((-1.9 * resRingScale) / Math.max(1.5, params.theta))));
  const resonantCaptureProb = Math.max(0.03, Math.min(0.88, oneMinusP * 1.65));

  const oneMinusF =
    params.thermalUtilizationF !== undefined
      ? Math.max(0.005, Math.min(0.95, 1.0 - params.thermalUtilizationF))
      : Math.max(0.02, Math.min(0.80, params.theta / (params.theta + 180.0)));
  const waterCaptureProb = Math.max(0.02, Math.min(0.85, oneMinusF * 1.25));

  return {
    thermalMultiplier,
    activeNeutrons,
    speedMul,
    activeH2O,
    activeFissile,
    activeFertile,
    resRingScale,
    resonantCaptureProb,
    waterCaptureProb,
  };
}

export interface CoreSpeciesVisualRadii {
  rPoisonXe135: number;
  rBoron: number;
  rBreeding: number;
  rFissile: number;
  rWaterMol: number;
  rHydrogen: number;
  rFertile: number;
  rOxygen: number;
  rNeutron: number;
  sigmaTot: {
    poisonXe135: number;
    boron: number;
    breeding: number;
    fissile: number;
    waterMol: number;
    hydrogen: number;
    fertile: number;
    oxygen: number;
    neutron: number;
  };
}

/**
 * Dimensionamento fisico coerente di TUTTE le specie nel reattore 3D (Macro & Micro) in funzione delle sezioni d'urto
 * totali JANIS (sigma_a + sigma_s, con neutrone libero ancorato alla sua area geometrica fisica pi*(0.841 fm)^2).
 * Scala log-radiale compressa ancorata a 10B: garantisce ordinamento stretto:
 *   135Xe > 10B > 239Pu >= 235U/233U > H2O > 1H > 238U/232Th > 16O > neutrone.
 */
export function computeCoreSpeciesVisualRadii(cycle: CycleType): CoreSpeciesVisualRadii {
  const n = NUCLEAR_DATA.nuclidi;
  const fiss = cycle === 'U_Pu' ? n.U235 : n.U233;
  const fert = cycle === 'U_Pu' ? n.U238 : n.Th232;
  const breed = cycle === 'U_Pu' ? n.Pu239 : n.U233;

  const sigmaXe = 2.65e6;
  const sigmaB = (n.B10.sigma_f_0_b ?? 0) + (n.B10.sigma_c_0_b ?? 0) + n.B10.sigma_s_b;
  const sigmaBreed = (breed.sigma_f_0_b ?? 0) + (breed.sigma_c_0_b ?? 0) + breed.sigma_s_b;
  const sigmaF = (fiss.sigma_f_0_b ?? 0) + (fiss.sigma_c_0_b ?? 0) + fiss.sigma_s_b;
  const sigmaH = (n.H1.sigma_f_0_b ?? 0) + (n.H1.sigma_c_0_b ?? 0) + n.H1.sigma_s_b;
  const sigmaO = (n.O16.sigma_f_0_b ?? 0) + (n.O16.sigma_c_0_b ?? 0) + n.O16.sigma_s_b;
  const sigmaWaterMol = 2 * sigmaH + sigmaO;
  const sigmaFert = (fert.sigma_f_0_b ?? 0) + (fert.sigma_c_0_b ?? 0) + fert.sigma_s_b;
  const sigmaNeutron = SIGMA_GEOM_NEUTRON_B;

  return {
    rPoisonXe135: mapSigmaTotToSceneRadius(sigmaXe),
    rBoron: mapSigmaTotToSceneRadius(sigmaB),
    rBreeding: mapSigmaTotToSceneRadius(sigmaBreed),
    rFissile: mapSigmaTotToSceneRadius(sigmaF),
    rWaterMol: mapSigmaTotToSceneRadius(sigmaWaterMol),
    rHydrogen: mapSigmaTotToSceneRadius(sigmaH),
    rFertile: mapSigmaTotToSceneRadius(sigmaFert),
    rOxygen: mapSigmaTotToSceneRadius(sigmaO),
    rNeutron: mapSigmaTotToSceneRadius(sigmaNeutron),
    sigmaTot: {
      poisonXe135: sigmaXe,
      boron: sigmaB,
      breeding: sigmaBreed,
      fissile: sigmaF,
      waterMol: sigmaWaterMol,
      hydrogen: sigmaH,
      fertile: sigmaFert,
      oxygen: sigmaO,
      neutron: sigmaNeutron,
    },
  };
}

/**
 * Sezioni d'urto medie sullo spettro veloce da fissione (~2 MeV, ENDF/B-VIII.0),
 * esplicitate separatamente perché dati_nucleari.json archivia la libreria termica/risonante.
 */
export const FAST_SIGMA_S_H1_B = 2.9;
export const FAST_SIGMA_S_O16_B = 2.0;
export const FAST_SIGMA_T_FUEL_B = 7.2;

/**
 * Fattore unico dichiarato di amplificazione spaziale per i cammini liberi medi nel nocciolo 3D
 * [unità scena / cm]: calibrato affinché mfpFast ≈ 0.19–0.24 u.s. e mfpThermal ≈ 0.029–0.039 u.s.,
 * preservando esattamente il rapporto fisico lambda_fast / lambda_th da JANIS.
 */
export const MACRO_MFP_VISUAL_SCALE = 0.048;

const NOMINAL_CORE_3D = buildCoreParameters({ P_th_MW: NOMINAL_POWER_MW, D_cm: 360.0 });
const NOMINAL_XS_3D = prepareCrossSections(NOMINAL_CORE_3D);

export interface MacroTransportInput {
  cycle: CycleType;
  theta?: number;
  enrichment?: number;
  boronPpm?: number;
  boronFraction?: number;
  fissileRemaining?: number;
  waterDensityRatio?: number;
  tempK?: number;
}

export interface MacroTransportParams {
  sigmaS: number;
  sigmaF: number;
  sigmaCPar: number;
  sigmaAV: number;
  sigmaT: number;
  sigmaTFast: number;
  pScatter: number;
  pFission: number;
  pCapture: number;
  pBoron: number;
  lambdaThermalCm: number;
  lambdaFastCm: number;
  mfpThermal: number;
  mfpFast: number;
  thermalSpeedFactor: number;
  tempK: number;
}

/**
 * Modello puro di trasporto neutronico macroscopico derivato al 100% da reactorEngine.ts + dati_nucleari.json (JANIS).
 * Restituisce probabilità normalizzate per urto termico (Sigma_x / Sigma_t), cammini liberi medi reali in cm
 * (lambda = 1 / Sigma_t) e fattore di velocità termica sqrt(T / T_nom).
 */
export function computeMacroTransportParams(params: MacroTransportInput): MacroTransportParams {
  const wDens = Math.max(0.55, Math.min(1.45, params.waterDensityRatio ?? 1.0));
  const N_M = NOMINAL_CORE_3D.N_M_cm3 * wDens;
  const theta = Math.max(0.5, params.theta ?? (params.cycle === 'U_Pu' ? 10.51 : 2.66));
  const e = Math.max(0.01, Math.min(0.95, params.enrichment ?? 0.12));
  const fissRem = Math.max(0.05, Math.min(1.2, params.fissileRemaining ?? 1.0));

  const N_F0 = N_M / theta;
  const N_1 = e * N_F0 * fissRem;
  const N_2 = (1.0 - e) * N_F0;
  const N_F = N_1 + N_2;

  const fallbackBpm =
    params.boronFraction !== undefined && params.boronFraction > 0
      ? REF_BORON_PPM_FULL * Math.max(0, Math.min(1, params.boronFraction))
      : 0.0;
  const boronPpm = Math.max(0.0, params.boronPpm ?? fallbackBpm);
  const N_V = (boronPpm * 1.0e-6 * N_M * NUCLEAR_DATA.condizioni_operative.M_H2O_g_mol) / NOMINAL_XS_3D.B10.A;

  const derivedDT = (NOMINAL_RHO_H2O - NOMINAL_RHO_H2O * wDens) / 0.0021;
  const tempK = Math.max(290.0, Math.min(700.0, params.tempK ?? NOMINAL_CORE_3D.T_op_K + derivedDT));
  const tempXsScale = Math.sqrt(NOMINAL_CORE_3D.T_op_K / tempK);
  const thermalSpeedFactor = Math.sqrt(tempK / NOMINAL_CORE_3D.T_op_K);

  const fiss = params.cycle === 'U_Pu' ? NOMINAL_XS_3D.U235 : NOMINAL_XS_3D.U233;
  const fert = params.cycle === 'U_Pu' ? NOMINAL_XS_3D.U238 : NOMINAL_XS_3D.Th232;
  const ssB10 = NUCLEAR_DATA.nuclidi.B10.sigma_s_b;

  const sigmaS = (N_M * NOMINAL_XS_3D.H2O.ss_b + N_1 * fiss.ss_b + N_2 * fert.ss_b + N_V * ssB10) * BARN_TO_CM2;
  const sigmaF = N_1 * fiss.sf_b * tempXsScale * BARN_TO_CM2;
  const sigmaCPar = (N_1 * fiss.sc_b + N_2 * fert.sc_b + N_M * NOMINAL_XS_3D.H2O.sa_b) * tempXsScale * BARN_TO_CM2;
  const sigmaAV = N_V * NOMINAL_XS_3D.B10.sa_b * tempXsScale * BARN_TO_CM2;
  const sigmaT = Math.max(1e-12, sigmaS + sigmaF + sigmaCPar + sigmaAV);

  const pScatter = sigmaS / sigmaT;
  const pFission = sigmaF / sigmaT;
  const pCapture = sigmaCPar / sigmaT;
  const pBoron = sigmaAV / sigmaT;

  const sigmaTFast = Math.max(
    1e-12,
    (N_M * (2.0 * FAST_SIGMA_S_H1_B + FAST_SIGMA_S_O16_B) + N_F * FAST_SIGMA_T_FUEL_B) * BARN_TO_CM2,
  );
  const lambdaThermalCm = 1.0 / sigmaT;
  const lambdaFastCm = 1.0 / sigmaTFast;

  const mfpThermal = Math.max(0.015, Math.min(0.55, lambdaThermalCm * MACRO_MFP_VISUAL_SCALE));
  const mfpFast = Math.max(0.015, Math.min(0.55, lambdaFastCm * MACRO_MFP_VISUAL_SCALE));

  return {
    sigmaS,
    sigmaF,
    sigmaCPar,
    sigmaAV,
    sigmaT,
    sigmaTFast,
    pScatter,
    pFission,
    pCapture,
    pBoron,
    lambdaThermalCm,
    lambdaFastCm,
    mfpThermal,
    mfpFast,
    thermalSpeedFactor,
    tempK,
  };
}

export interface VisualTerminalEventInput {
  cycle: CycleType;
  transport: MacroTransportParams;
  leakageDisplayProb: number;
  canBoron: boolean;
  canFission: boolean;
  isSubcritical?: boolean;
}

export interface VisualTerminalEventWeights {
  /** Frazione visiva di eventi terminali in fissione (~41%, coerente con 1/nu in stato critico k_eff = 1). */
  pFission: number;
  /** Frazione visiva totale di catture (~56-57%: risonanze nel fertile + catture termiche combustibile/H2O/10B). */
  pCaptureTotal: number;
  /** Quota di catture visive attribuita al veleno solubile 10B (0 se boro assente). */
  pBoronCapture: number;
  /** Quota di catture visive in risonanza/combustibile/moderatore (non boro). */
  pParasiticCapture: number;
  /** Frazione visiva di fughe dal contorno del cilindro (~2-3% a geometria PWR ottimale). */
  pLeakage: number;
  /** Probabilita' di cattura in risonanza durante il rallentamento nello sciame 3D per mantenere ~41% fissioni finali. */
  swarmResonanceCaptureProb: number;
}

/**
 * Calibra le probabilita' visive degli eventi terminali nella simulazione particellare 3D (sciame e 1n Auto)
 * sulle proporzioni fisiche reali di un reattore critico ad acqua leggera:
 *   - Fissioni: ~41% (coerente con 1/nu in stato critico k_eff = 1)
 *   - Catture (risonanze nel fertile + catture termiche combustibile/H2O/boro): ~56-57%
 *   - Fughe dal contorno del nocciolo: ~2-3%
 * Non altera i calcoli fisici di reactorEngine.ts ne' le sezioni d'urto termiche di computeMacroTransportParams.
 */
export function computeVisualTerminalEventWeights(
  input: VisualTerminalEventInput,
): VisualTerminalEventWeights {
  const nuBar =
    input.cycle === 'U_Pu' ? NUCLEAR_DATA.nuclidi.U235.nu : NUCLEAR_DATA.nuclidi.U233.nu;

  // Fuga al contorno calibrata sul ~2-3% (2.5% al buckling ottimale PWR, leggermente variabile con H/D)
  const pLeakage = input.isSubcritical
    ? 0.03
    : Math.max(0.02, Math.min(0.035, input.leakageDisplayProb));

  // In stato critico (k_eff = 1) la frazione di neutroni che induce fissione e' 1/nu (~0.411 per U-235, ~0.402 per U-233)
  const pFission = !input.canFission
    ? 0
    : input.isSubcritical
      ? 0.22
      : Math.min(1.0 - pLeakage - 0.05, 1.0 / nuBar);

  const pCaptureTotal = Math.max(0, 1.0 - pLeakage - pFission);

  const thermAbs = input.transport.pFission + input.transport.pCapture + input.transport.pBoron;
  const boronThermShare = thermAbs > 1e-12 ? input.transport.pBoron / thermAbs : 0;
  const fissGivenThermAbs = thermAbs > 1e-12 ? input.transport.pFission / thermAbs : 0;

  // Ripartizione delle catture in modalita' 1n Auto tra 10B (se presente) e catture fertili/combustibile/H2O
  const pBoronCapture =
    !input.canBoron || boronThermShare <= 1e-6
      ? 0
      : Math.min(pCaptureTotal * 0.40, Math.max(0.03, pCaptureTotal * Math.min(0.28, boronThermShare * 3.0)));
  const pParasiticCapture = Math.max(0, pCaptureTotal - pBoronCapture);

  // Probabilita' di cattura risonante (1 - p_vis) al termine del rallentamento nello sciame 3D:
  // (1 - pLeakage) * (1 - swarmResonanceCaptureProb) * fissGivenThermAbs = pFission (~41%)
  let swarmResonanceCaptureProb = 0;
  if (fissGivenThermAbs > 1e-6 && 1.0 - pLeakage > 1e-6) {
    const pResEscapeVis = pFission / ((1.0 - pLeakage) * fissGivenThermAbs);
    swarmResonanceCaptureProb = Math.max(0.0, Math.min(0.85, 1.0 - pResEscapeVis));
  }

  return {
    pFission,
    pCaptureTotal,
    pBoronCapture,
    pParasiticCapture,
    pLeakage,
    swarmResonanceCaptureProb,
  };
}
