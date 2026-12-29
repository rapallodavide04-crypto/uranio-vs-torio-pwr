/**
 * Motore Fisico TypeScript — Single Source of Truth (allineato 1:1 a 03_Codice/simulatore_reattore.py)
 * Tutte le equazioni sono ancorate a:
 *  - Formulario EIN.pdf (Sez. 3, 4, 5)
 *  - Lezione 9: Progetto del reattore omogeneo.pdf
 *  - Appunti Prof. Nicolo' Abrate (Confronto ciclo U vs Th)
 */

import rawNuclearData from '../data/dati_nucleari.json';

export const N_A_AVOGADRO = 6.02214076e23; // mol^-1
export const MEV_TO_J = 1.602176634e-13;
export const BARN_TO_CM2 = 1.0e-24;
export const SEC_PER_DAY = 86400.0;
export const DAYS_PER_MONTH = 30.4375;
export const J0_1 = 2.4048255577; // primo zero di J0(x)
export const J1_NU0 = 0.5191474973; // J1(nu0)
export const F_RADIAL_CYL = J0_1 / (2.0 * J1_NU0); // ~2.3161 (picco radiale J0)
export const F_AXIAL_CYL = Math.PI / 2.0; // ~1.5708 (picco assiale cos)
export const F_TOTAL_CYL = F_RADIAL_CYL * F_AXIAL_CYL; // ~3.6381 (fattore di picco totale F_q)
export const HD_OPT_B2 = Math.PI / (Math.sqrt(2.0) * J0_1); // ~0.92373
export const HD_OPT_SV = 1.0;

export type CycleType = 'U_Pu' | 'Th_U';
export type ResonanceMode = 'janis_inf' | 'correlazione_L9';

export interface NuclideRaw {
  A_g_mol: number;
  sigma_f_0_b: number;
  sigma_c_0_b: number;
  sigma_s_b: number;
  nu?: number;
  xi: number;
  g_a_300C: number;
  g_f_300C?: number;
  I_inf_c_b?: number;
  I_inf_f_b?: number;
  a_L9?: number;
  c_L9?: number;
}

export interface CoreParameters {
  P_th_W: number;
  P_th_MW: number;
  D_cm: number;
  R_cm: number;
  H_cm: number;
  H_over_D: number;
  V_cm3: number;
  V_m3: number;
  power_density_avg_MW_m3: number;
  power_density_peak_MW_m3: number;
  S_cm2: number;
  S_over_V_cm1: number;
  B2_cm2: number;
  N_M_cm3: number;
  L_M2_cm2: number;
  E_f_J: number;
  T0_K: number;
  T_op_K: number;
  T_op_C: number;
  rho_H2O_g_cm3: number;
}

export interface PreparedFuelXS {
  sf_b: number;
  sc_b: number;
  sa_b: number;
  ss_b: number;
  nu: number;
  xi: number;
  A: number;
  I_inf_c_b: number;
  a_L9?: number;
  c_L9?: number;
}

export interface PreparedCrossSections {
  U235: PreparedFuelXS;
  U238: PreparedFuelXS;
  U233: PreparedFuelXS;
  Th232: PreparedFuelXS;
  Pu239: PreparedFuelXS;
  H2O: { sa_b: number; ss_b: number; xi_ss_b: number };
  B10: { sa_b: number; A: number };
}

export interface ReactorState {
  theta: number;
  fiss_frac: number;
  eta: number;
  p: number;
  eps: number;
  f: number;
  I_b: number;
  k_inf: number;
  L2_cm2: number;
  P_NL: number;
  k_eff: number;
  Sigma_f_cm1: number;
}

export interface OperatingPoints {
  theta_1: number;
  theta_2: number;
  theta_peak: number;
  k_eff_peak: number;
}

export interface BurnupPoint {
  t_days: number;
  t_months: number;
  k_eff: number;
  phi_bar: number;
  N_1: number;
  N_2: number;
  N_3: number;
  N_V: number;
  B10_ppm: number;
}

export interface BurnupResult {
  N_F0_cm3: number;
  m_fiss_0_kg: number;
  m_fert_0_kg: number;
  m_tot_0_kg: number;
  m_fiss_burned_kg: number;
  specific_fiss_consumption_g_per_MWd: number;
  energy_produced_MWd: number;
  discharge_burnup_GWd_per_tHM: number;
  specific_power_MW_per_tHM: number;
  t_star_days: number;
  t_star_months: number;
  hit_max_days: boolean;
  phi_0: number;
  phi_end: number;
  N_V_0_cm3: number;
  N_V_0_ppm_mass: number;
  N_3_end_cm3: number;
  history: BurnupPoint[];
}

export interface ThermalPerturbationResult {
  dT_C: number;
  rho_H2O_before: number;
  rho_H2O_after: number;
  theta_before: number;
  theta_after: number;
  k_eff_before: number;
  k_eff_after: number;
  delta_k_eff: number;
  delta_rho_pcm: number;
  alpha_T_pcm_per_K: number;
  is_stable: boolean;
}

export const NUCLEAR_DATA = rawNuclearData;

export function thermalAvgSigma(
  sigma_0_b: number,
  g: number,
  T0_K: number,
  T_op_K: number,
): number {
  return (Math.sqrt(Math.PI) / 2.0) * Math.sqrt(T0_K / T_op_K) * sigma_0_b * g;
}

/**
 * Costruisce i parametri geometrici e del moderatore.
 * Se viene passato `customHOverD` (a volume V fissato dal diametro base D_cm), ricalcola R, H, S/V e B^2
 * esattamente a parita' di volume V (usato nello slider H/D del Cap. 1).
 */
export function buildCoreParameters(options?: {
  P_th_MW?: number;
  D_cm?: number;
  customVolumeM3?: number;
  customHOverD?: number;
  dT_C?: number;
}): CoreParameters {
  const op = NUCLEAR_DATA.condizioni_operative;
  const P_th_MW = options?.P_th_MW ?? 3000.0;
  const baseD = options?.D_cm ?? 360.0;
  const dT_C = options?.dT_C ?? 0.0;

  const baseR = baseD / 2.0;
  const baseH = baseR * ((Math.sqrt(2.0) * Math.PI) / J0_1);
  const V_cm3 =
    options?.customVolumeM3 !== undefined
      ? Math.max(5.0, Math.min(120.0, options.customVolumeM3)) * 1.0e6
      : Math.PI * baseR * baseR * baseH;

  let R_cm = baseR;
  let H_cm = baseH;
  if (options?.customVolumeM3 !== undefined || options?.customHOverD !== undefined) {
    const hd = Math.max(0.25, Math.min(3.5, options?.customHOverD ?? HD_OPT_B2));
    const D_new = Math.cbrt((4.0 * V_cm3) / (Math.PI * hd));
    R_cm = D_new / 2.0;
    H_cm = hd * D_new;
  }

  const D_cm = 2.0 * R_cm;
  const S_cm2 = 2.0 * Math.PI * R_cm * R_cm + 2.0 * Math.PI * R_cm * H_cm;
  const B2_cm2 = (J0_1 / R_cm) ** 2 + (Math.PI / H_cm) ** 2;

  const T_op_C = op.T_op_C + dT_C;
  const T_op_K = Math.max(273.15, op.T_op_K + dT_C);
  // drho/dT a 300 C, 155 bar ~= -0.00210 g/(cm^3*K) (IAPWS-IF97); per T < 260 C raccorda linearmente a rho(20 C)
  const rho_H2O_g_cm3 =
    T_op_C >= 260.0
      ? Math.max(0.45, op.rho_H2O_300C_g_cm3 - 0.0021 * dT_C)
      : Math.min(
          op.rho_H2O_20C_g_cm3,
          Math.max(
            0.45,
            op.rho_H2O_20C_g_cm3 - ((op.rho_H2O_20C_g_cm3 - 0.804) * Math.max(0.0, T_op_C - 20.0)) / 240.0,
          ),
        );

  const N_M_cm3 = (rho_H2O_g_cm3 / op.M_H2O_g_mol) * N_A_AVOGADRO;
  const L_M2_cm2 =
    op.L_M2_20C_cm2 *
    (op.rho_H2O_20C_g_cm3 / rho_H2O_g_cm3) ** 2 *
    Math.sqrt(T_op_K / op.T0_K);

  return {
    P_th_W: P_th_MW * 1.0e6,
    P_th_MW,
    D_cm,
    R_cm,
    H_cm,
    H_over_D: H_cm / D_cm,
    V_cm3,
    V_m3: V_cm3 / 1.0e6,
    power_density_avg_MW_m3: P_th_MW / (V_cm3 / 1.0e6),
    power_density_peak_MW_m3: F_TOTAL_CYL * (P_th_MW / (V_cm3 / 1.0e6)),
    S_cm2,
    S_over_V_cm1: S_cm2 / V_cm3,
    B2_cm2,
    N_M_cm3,
    L_M2_cm2,
    E_f_J: op.E_fission_MeV * MEV_TO_J,
    T0_K: op.T0_K,
    T_op_K,
    T_op_C,
    rho_H2O_g_cm3,
  };
}

export function prepareCrossSections(core: CoreParameters): PreparedCrossSections {
  const T0 = core.T0_K;
  const Top = core.T_op_K;
  const nuc = NUCLEAR_DATA.nuclidi as Record<string, NuclideRaw>;

  const buildFuel = (name: string): PreparedFuelXS => {
    const d = nuc[name];
    const sf = thermalAvgSigma(d.sigma_f_0_b, d.g_f_300C ?? 1.0, T0, Top);
    let sc = thermalAvgSigma(d.sigma_c_0_b, d.g_a_300C ?? 1.0, T0, Top);
    let sa = sc;
    if (d.sigma_f_0_b > 0) {
      const sa_0 = d.sigma_f_0_b + d.sigma_c_0_b;
      sa = thermalAvgSigma(sa_0, d.g_a_300C, T0, Top);
      sc = Math.max(sa - sf, 0.0);
    }
    return {
      sf_b: sf,
      sc_b: sc,
      sa_b: sa,
      ss_b: d.sigma_s_b,
      nu: d.nu ?? 0.0,
      xi: d.xi,
      A: d.A_g_mol,
      I_inf_c_b: d.I_inf_c_b ?? 0.0,
      a_L9: d.a_L9,
      c_L9: d.c_L9,
    };
  };

  const h1 = nuc.H1;
  const o16 = nuc.O16;
  const sa_H = thermalAvgSigma(h1.sigma_c_0_b, h1.g_a_300C, T0, Top);
  const sa_O = thermalAvgSigma(o16.sigma_c_0_b, o16.g_a_300C, T0, Top);

  const b10 = nuc.B10;

  return {
    U235: buildFuel('U235'),
    U238: buildFuel('U238'),
    U233: buildFuel('U233'),
    Th232: buildFuel('Th232'),
    Pu239: buildFuel('Pu239'),
    H2O: {
      sa_b: 2.0 * sa_H + sa_O,
      ss_b: 2.0 * h1.sigma_s_b + o16.sigma_s_b,
      xi_ss_b: 2.0 * h1.xi * h1.sigma_s_b + o16.xi * o16.sigma_s_b,
    },
    B10: {
      sa_b: thermalAvgSigma(b10.sigma_c_0_b, b10.g_a_300C, T0, Top),
      A: b10.A_g_mol,
    },
  };
}

export function computeState(
  core: CoreParameters,
  xs: PreparedCrossSections,
  cycle: CycleType,
  N_1: number,
  N_2: number,
  N_3 = 0.0,
  N_V = 0.0,
  resonanceMode: ResonanceMode = 'janis_inf',
  useEpsU238 = false,
): ReactorState {
  const x1 = cycle === 'U_Pu' ? xs.U235 : xs.U233;
  const x2 = cycle === 'U_Pu' ? xs.U238 : xs.Th232;
  const x3 = cycle === 'U_Pu' ? xs.Pu239 : xs.U233;
  const xm = xs.H2O;
  const xv = xs.B10;

  const N_M = core.N_M_cm3;
  const N_F = N_1 + N_2 + N_3;
  const theta = N_M / N_F;
  const fiss_frac = (N_1 + N_3) / N_F;

  const Sigma_f = (N_1 * x1.sf_b + N_3 * x3.sf_b) * BARN_TO_CM2;
  const nu_Sigma_f = (N_1 * x1.nu * x1.sf_b + N_3 * x3.nu * x3.sf_b) * BARN_TO_CM2;
  const Sigma_a_F = (N_1 * x1.sa_b + N_2 * x2.sa_b + N_3 * x3.sa_b) * BARN_TO_CM2;
  const Sigma_a_M = N_M * xm.sa_b * BARN_TO_CM2;
  const Sigma_a_V = N_V * xv.sa_b * BARN_TO_CM2;

  const eta = nu_Sigma_f / Sigma_a_F;
  const f = Sigma_a_F / (Sigma_a_F + Sigma_a_M + Sigma_a_V);

  const sigma_s_F_eff = (N_1 * x1.ss_b + N_2 * x2.ss_b + N_3 * x3.ss_b) / N_F;
  const xi_ss_F_eff =
    (N_1 * x1.xi * x1.ss_b + N_2 * x2.xi * x2.ss_b + N_3 * x3.xi * x3.ss_b) / N_F;

  const Sigma_p_cm1 = (N_M * xm.ss_b + N_F * sigma_s_F_eff) * BARN_TO_CM2;
  const xi_Sigma_p_cm1 = (N_M * xm.xi_ss_b + N_F * xi_ss_F_eff) * BARN_TO_CM2;

  let I_b = 0.0;
  let p = 1.0;
  if (N_2 > 0) {
    const sigma_p_per_fert_b = Sigma_p_cm1 / BARN_TO_CM2 / N_2;
    if (resonanceMode === 'janis_inf') {
      I_b = x2.I_inf_c_b;
    } else {
      const I_corr = (x2.a_L9 ?? 0) * sigma_p_per_fert_b ** (x2.c_L9 ?? 0);
      I_b = Math.min(I_corr, x2.I_inf_c_b);
    }
    p = Math.exp(-(N_2 * I_b * BARN_TO_CM2) / xi_Sigma_p_cm1);
  }

  let eps = 1.0;
  if (useEpsU238 && cycle === 'U_Pu') {
    const ratio_238_M = N_2 / N_M;
    eps = (1.0 + 0.69 * ratio_238_M) / (1.0 + 0.563 * ratio_238_M);
  }

  const k_inf = eta * p * eps * f;
  const L2_cm2 = core.L_M2_cm2 * (Sigma_a_M / (Sigma_a_F + Sigma_a_M + Sigma_a_V));
  const P_NL = 1.0 / (1.0 + L2_cm2 * core.B2_cm2);
  const k_eff = k_inf * P_NL;

  return {
    theta,
    fiss_frac,
    eta,
    p,
    eps,
    f,
    I_b,
    k_inf,
    L2_cm2,
    P_NL,
    k_eff,
    Sigma_f_cm1: Sigma_f,
  };
}

/** Metodo di bisezione ad alta precisione (equivalente a brentq su funzioni monotone). */
function bisect(
  fn: (x: number) => number,
  a: number,
  b: number,
  tol = 1e-12,
  maxIter = 100,
): number {
  let lo = a;
  let hi = b;
  let fLo = fn(lo);
  for (let i = 0; i < maxIter; i++) {
    const mid = 0.5 * (lo + hi);
    const fMid = fn(mid);
    if (Math.abs(fMid) < tol || Math.abs(hi - lo) < tol * Math.max(1.0, Math.abs(mid))) {
      return mid;
    }
    if ((fLo < 0 && fMid < 0) || (fLo > 0 && fMid > 0)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

/** Soluzione analitica esatta di N_V(t) verificata in V2 contro la bisezione (< 1e-12). */
export function analyticalPoisonNV(
  core: CoreParameters,
  xs: PreparedCrossSections,
  cycle: CycleType,
  N_1: number,
  N_2: number,
  N_3: number,
  resonanceMode: ResonanceMode,
  useEpsU238 = false,
  precomputedSt0?: ReactorState,
): number {
  const st0 = precomputedSt0 ?? computeState(core, xs, cycle, N_1, N_2, N_3, 0.0, resonanceMode, useEpsU238);
  if (st0.k_eff <= 1.0) return 0.0;

  const x1 = cycle === 'U_Pu' ? xs.U235 : xs.U233;
  const x2 = cycle === 'U_Pu' ? xs.U238 : xs.Th232;
  const x3 = cycle === 'U_Pu' ? xs.Pu239 : xs.U233;
  const Sigma_a_F = (N_1 * x1.sa_b + N_2 * x2.sa_b + N_3 * x3.sa_b) * BARN_TO_CM2;
  const Sigma_a_M = core.N_M_cm3 * xs.H2O.sa_b * BARN_TO_CM2;
  const sigma_a_V = xs.B10.sa_b * BARN_TO_CM2;

  const Sigma_a_V =
    st0.eta * st0.eps * st0.p * Sigma_a_F -
    Sigma_a_F -
    Sigma_a_M * (1.0 + core.B2_cm2 * core.L_M2_cm2);
  return Math.max(Sigma_a_V / sigma_a_V, 0.0);
}

export function solveThetaOperatingPoints(
  core: CoreParameters,
  xs: PreparedCrossSections,
  cycle: CycleType,
  e: number,
  K_T: number,
  resonanceMode: ResonanceMode = 'janis_inf',
  useEpsU238 = false,
): OperatingPoints | null {
  const nPts = 900;
  const logMin = -1.3;
  const logMax = 4.0;
  let bestIdx = 0;
  let bestK = -Infinity;
  const thetas = new Float64Array(nPts);
  const kEffs = new Float64Array(nPts);

  for (let i = 0; i < nPts; i++) {
    const th = 10 ** (logMin + ((logMax - logMin) * i) / (nPts - 1));
    thetas[i] = th;
    const N_F = core.N_M_cm3 / th;
    const st = computeState(
      core,
      xs,
      cycle,
      e * N_F,
      (1.0 - e) * N_F,
      0.0,
      0.0,
      resonanceMode,
      useEpsU238,
    );
    kEffs[i] = st.k_eff;
    if (st.k_eff > bestK) {
      bestK = st.k_eff;
      bestIdx = i;
    }
  }

  const thPeak = thetas[bestIdx];
  if (bestK <= K_T || bestIdx === 0 || bestIdx === nPts - 1) return null;

  let hasLeftBelow = false;
  for (let i = 0; i <= bestIdx; i++) {
    if (kEffs[i] < K_T) {
      hasLeftBelow = true;
      break;
    }
  }
  let hasRightBelow = false;
  for (let i = bestIdx; i < nPts; i++) {
    if (kEffs[i] < K_T) {
      hasRightBelow = true;
      break;
    }
  }
  if (!hasLeftBelow || !hasRightBelow) return null;

  const obj = (th: number) => {
    const N_F = core.N_M_cm3 / th;
    return (
      computeState(
        core,
        xs,
        cycle,
        e * N_F,
        (1.0 - e) * N_F,
        0.0,
        0.0,
        resonanceMode,
        useEpsU238,
      ).k_eff - K_T
    );
  };

  const theta_1 = bisect(obj, thetas[0], thPeak, 1e-12, 100);
  const theta_2 = bisect(obj, thPeak, thetas[nPts - 1], 1e-12, 100);

  return {
    theta_1,
    theta_2,
    theta_peak: thPeak,
    k_eff_peak: bestK,
  };
}

export function generateModerationCurve(
  core: CoreParameters,
  xs: PreparedCrossSections,
  cycle: CycleType,
  e: number,
  K_T: number,
  resonanceMode: ResonanceMode = 'janis_inf',
  points = 180,
) {
  const logMin = -0.3; // 0.5
  const logMax = 3.0; // 1000
  const curve = [];
  for (let i = 0; i < points; i++) {
    const theta = 10 ** (logMin + ((logMax - logMin) * i) / (points - 1));
    const N_F = core.N_M_cm3 / theta;
    const st = computeState(core, xs, cycle, e * N_F, (1.0 - e) * N_F, 0, 0, resonanceMode);
    curve.push({
      theta,
      k_inf: st.k_inf,
      k_eff: st.k_eff,
      P_NL: st.P_NL,
      target_curve: K_T / st.P_NL,
      eta: st.eta,
      p: st.p,
      f: st.f,
    });
  }
  return curve;
}

export function runBurnupAndPoison(
  core: CoreParameters,
  xs: PreparedCrossSections,
  cycle: CycleType,
  e: number,
  theta_1: number,
  resonanceMode: ResonanceMode = 'janis_inf',
  breeding = false,
  dtDays = 1.0,
  maxDays = 3000,
  useEpsU238 = false,
): BurnupResult {
  const N_F0 = core.N_M_cm3 / theta_1;
  let N_1 = e * N_F0;
  let N_2 = (1.0 - e) * N_F0;
  let N_3 = 0.0;

  const x1 = cycle === 'U_Pu' ? xs.U235 : xs.U233;
  const x2 = cycle === 'U_Pu' ? xs.U238 : xs.Th232;
  const x3 = cycle === 'U_Pu' ? xs.Pu239 : xs.U233;

  const dt_s = dtDays * SEC_PER_DAY;
  const nSteps = Math.round(maxDays / dtDays);
  const fullHistory: BurnupPoint[] = [];
  let t_star_days = maxDays;
  let hit_max_days = true;

  for (let step = 0; step <= nSteps; step++) {
    const t_days = step * dtDays;
    const st = computeState(core, xs, cycle, N_1, N_2, N_3, 0.0, resonanceMode, useEpsU238);
    const phi_bar = core.P_th_W / (core.V_cm3 * core.E_f_J * st.Sigma_f_cm1);

    const N_V =
      st.k_eff > 1.0
        ? analyticalPoisonNV(core, xs, cycle, N_1, N_2, N_3, resonanceMode, useEpsU238, st)
        : 0.0;
    const B10_ppm = ((N_V * xs.B10.A) / (core.N_M_cm3 * NUCLEAR_DATA.condizioni_operative.M_H2O_g_mol)) * 1.0e6;

    fullHistory.push({
      t_days,
      t_months: t_days / DAYS_PER_MONTH,
      k_eff: st.k_eff,
      phi_bar,
      N_1,
      N_2,
      N_3,
      N_V,
      B10_ppm,
    });

    if (step === 0 && st.k_eff <= 1.0) {
      t_star_days = 0.0;
      hit_max_days = false;
      break;
    }

    if (st.k_eff <= 1.0 && step > 0) {
      const prev = fullHistory[fullHistory.length - 2];
      const frac = (prev.k_eff - 1.0) / (prev.k_eff - st.k_eff);
      t_star_days = prev.t_days + frac * dtDays;
      const N_1_star = prev.N_1 + frac * (N_1 - prev.N_1);
      const N_2_star = prev.N_2 + frac * (N_2 - prev.N_2);
      const N_3_star = prev.N_3 + frac * (N_3 - prev.N_3);
      const st_star = computeState(core, xs, cycle, N_1_star, N_2_star, N_3_star, 0.0, resonanceMode, useEpsU238);
      const phi_star = core.P_th_W / (core.V_cm3 * core.E_f_J * st_star.Sigma_f_cm1);
      fullHistory[fullHistory.length - 1] = {
        t_days: t_star_days,
        t_months: t_star_days / DAYS_PER_MONTH,
        k_eff: 1.0,
        phi_bar: phi_star,
        N_1: N_1_star,
        N_2: N_2_star,
        N_3: N_3_star,
        N_V: 0.0,
        B10_ppm: 0.0,
      };
      hit_max_days = false;
      break;
    }

    const sa1 = x1.sa_b * BARN_TO_CM2;
    const sc2 = x2.sc_b * BARN_TO_CM2;
    const sa3 = x3.sa_b * BARN_TO_CM2;

    const N_1_next = N_1 * Math.exp(-sa1 * phi_bar * dt_s);
    let N_2_next = N_2;
    let N_3_next = 0.0;

    if (breeding) {
      N_2_next = N_2 * Math.exp(-sc2 * phi_bar * dt_s);
      if (Math.abs(sa3 - sc2) > 1e-12 * Math.max(sa3, sc2)) {
        N_3_next =
          N_3 * Math.exp(-sa3 * phi_bar * dt_s) +
          ((sc2 * N_2) / (sa3 - sc2)) *
            (Math.exp(-sc2 * phi_bar * dt_s) - Math.exp(-sa3 * phi_bar * dt_s));
      } else {
        N_3_next = (N_3 + sc2 * phi_bar * N_2 * dt_s) * Math.exp(-sa3 * phi_bar * dt_s);
      }
    }

    N_1 = N_1_next;
    N_2 = N_2_next;
    N_3 = N_3_next;
  }

  const m_fiss_0_kg = (((e * N_F0 * core.V_cm3) / N_A_AVOGADRO) * x1.A) / 1000.0;
  const m_fert_0_kg = ((((1.0 - e) * N_F0 * core.V_cm3) / N_A_AVOGADRO) * x2.A) / 1000.0;
  const m_tot_0_kg = m_fiss_0_kg + m_fert_0_kg;

  const last = fullHistory[fullHistory.length - 1];
  const m_fiss_end_kg =
    ((((last.N_1 * x1.A + last.N_3 * x3.A) * core.V_cm3) / N_A_AVOGADRO)) / 1000.0;
  const m_fiss_burned_kg = Math.max(m_fiss_0_kg - m_fiss_end_kg, 0.0);
  const energy_produced_MWd = core.P_th_MW * t_star_days;
  const specific_fiss_consumption_g_per_MWd =
    energy_produced_MWd > 0 ? (m_fiss_burned_kg * 1000.0) / energy_produced_MWd : 0.0;

  // Sottocampionamento intelligente per grafici/UI mantenendo alta risoluzione (max ~160 punti)
  const stride = Math.max(1, Math.floor(fullHistory.length / 150));
  const sampled: BurnupPoint[] = [];
  for (let i = 0; i < fullHistory.length; i += stride) {
    sampled.push(fullHistory[i]);
  }
  if (sampled[sampled.length - 1] !== last) {
    sampled.push(last);
  }

  return {
    N_F0_cm3: N_F0,
    m_fiss_0_kg,
    m_fert_0_kg,
    m_tot_0_kg,
    m_fiss_burned_kg,
    specific_fiss_consumption_g_per_MWd,
    energy_produced_MWd,
    discharge_burnup_GWd_per_tHM: m_tot_0_kg > 0 ? energy_produced_MWd / m_tot_0_kg : 0.0,
    specific_power_MW_per_tHM: m_tot_0_kg > 0 ? (core.P_th_MW * 1000.0) / m_tot_0_kg : 0.0,
    t_star_days,
    t_star_months: t_star_days / DAYS_PER_MONTH,
    hit_max_days,
    phi_0: fullHistory[0].phi_bar,
    phi_end: last.phi_bar,
    N_V_0_cm3: fullHistory[0].N_V,
    N_V_0_ppm_mass: fullHistory[0].B10_ppm,
    N_3_end_cm3: last.N_3,
    history: sampled,
  };
}

export function simulateThermalPerturbation(
  coreBase: CoreParameters,
  cycle: CycleType,
  e: number,
  thetaRef: number,
  resonanceMode: ResonanceMode = 'janis_inf',
  dT_C = 20.0,
): ThermalPerturbationResult {
  const baseOffsetC = coreBase.T_op_C - NUCLEAR_DATA.condizioni_operative.T_op_C;
  const corePert = buildCoreParameters({
    P_th_MW: coreBase.P_th_MW,
    customVolumeM3: coreBase.V_m3,
    customHOverD: coreBase.H_over_D,
    dT_C: baseOffsetC + dT_C,
  });
  const xsBase = prepareCrossSections(coreBase);
  const xsPert = prepareCrossSections(corePert);

  const N_F = coreBase.N_M_cm3 / thetaRef;
  const N_1 = e * N_F;
  const N_2 = (1.0 - e) * N_F;

  const stBase = computeState(coreBase, xsBase, cycle, N_1, N_2, 0, 0, resonanceMode);
  const stPert = computeState(corePert, xsPert, cycle, N_1, N_2, 0, 0, resonanceMode);

  const delta_k_eff = stPert.k_eff - stBase.k_eff;
  const delta_rho_pcm = ((stPert.k_eff - stBase.k_eff) / (stPert.k_eff * stBase.k_eff)) * 1.0e5;

  const alpha_T_pcm_per_K = Math.abs(dT_C) > 1e-9 ? delta_rho_pcm / dT_C : 0;

  return {
    dT_C,
    rho_H2O_before: coreBase.rho_H2O_g_cm3,
    rho_H2O_after: corePert.rho_H2O_g_cm3,
    theta_before: stBase.theta,
    theta_after: stPert.theta,
    k_eff_before: stBase.k_eff,
    k_eff_after: stPert.k_eff,
    delta_k_eff,
    delta_rho_pcm,
    alpha_T_pcm_per_K,
    is_stable: alpha_T_pcm_per_K < 0,
  };
}

export function solveEqualDurationEnrichmentTh(
  core: CoreParameters,
  xs: PreparedCrossSections,
  targetDays: number,
  rhoPcm: number,
  resonanceMode: ResonanceMode = 'janis_inf',
  breeding = false,
): { e: number; pts: OperatingPoints; sim: BurnupResult } | null {
  const K_T = 1.0 / (1.0 - rhoPcm * 1.0e-5);
  const maxHorizon = Math.max(3000, Math.ceil(targetDays) + 50);
  const searchMaxDays = Math.min(maxHorizon, Math.max(60, Math.ceil(targetDays) + 20));
  const diff = (eVal: number) => {
    const pts = solveThetaOperatingPoints(core, xs, 'Th_U', eVal, K_T, resonanceMode);
    if (!pts) return -1e6;
    const res = runBurnupAndPoison(core, xs, 'Th_U', eVal, pts.theta_1, resonanceMode, breeding, 1.0, searchMaxDays);
    return res.t_star_days - targetDays;
  };

  let prevE: number | null = null;
  let prevVal: number | null = null;
  let lastSubcritE: number | null = null;
  const eStart = 0.015;
  const eStep = 0.005;
  const steps = Math.round((0.30 - eStart) / eStep);
  for (let i = 0; i <= steps; i++) {
    const eVal = eStart + i * eStep;
    const val = diff(eVal);
    if (val > -1e5) {
      if (prevVal === null && val > 0 && lastSubcritE !== null) {
        // Primo punto critico gia' sopra target: individua la soglia critica esatta tra lastSubcritE ed eVal
        let lo = lastSubcritE;
        let hi = eVal;
        for (let b = 0; b < 24; b++) {
          const mid = 0.5 * (lo + hi);
          if (solveThetaOperatingPoints(core, xs, 'Th_U', mid, K_T, resonanceMode)) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        const valCrit = diff(hi);
        if (valCrit > -1e5 && valCrit <= 0) {
          const eStar = bisect(diff, hi, eVal, 2e-8, 50);
          const pts = solveThetaOperatingPoints(core, xs, 'Th_U', eStar, K_T, resonanceMode)!;
          const sim = runBurnupAndPoison(core, xs, 'Th_U', eStar, pts.theta_1, resonanceMode, breeding, 1.0, maxHorizon);
          return { e: eStar, pts, sim };
        }
      }
      if (prevVal !== null && prevE !== null && prevVal <= 0 && val >= 0) {
        const eStar = bisect(diff, prevE, eVal, 2e-8, 50);
        const pts = solveThetaOperatingPoints(core, xs, 'Th_U', eStar, K_T, resonanceMode)!;
        const sim = runBurnupAndPoison(core, xs, 'Th_U', eStar, pts.theta_1, resonanceMode, breeding, 1.0, maxHorizon);
        return { e: eStar, pts, sim };
      }
      prevE = eVal;
      prevVal = val;
    } else if (prevVal === null) {
      lastSubcritE = eVal;
    }
  }
  return null;
}

/** Funzione di Bessel J0(x) (approssimazione polinomiale Abramowitz & Stegun 9.4.1/9.4.3, err < 5e-8). */
export function besselJ0(x: number): number {
  const ax = Math.abs(x);
  if (ax < 3.0) {
    const t = ax / 3.0;
    const t2 = t * t;
    return (
      1.0 -
      2.2499997 * t2 +
      1.2656208 * t2 ** 2 -
      0.3163866 * t2 ** 3 +
      0.0444479 * t2 ** 4 -
      0.0039444 * t2 ** 5 +
      0.00021 * t2 ** 6
    );
  }
  const t = 3.0 / ax;
  const f0 =
    0.79788456 -
    0.00000077 * t -
    0.0055274 * t ** 2 -
    0.00009512 * t ** 3 +
    0.00137237 * t ** 4 -
    0.00072805 * t ** 5 +
    0.00014476 * t ** 6;
  const th0 =
    ax -
    0.78539816 -
    0.04166397 * t -
    0.00003954 * t ** 2 +
    0.00262573 * t ** 3 -
    0.00054125 * t ** 4 -
    0.00029333 * t ** 5 +
    0.00013558 * t ** 6;
  return (f0 * Math.cos(th0)) / Math.sqrt(ax);
}

export interface PointKineticsPoint {
  t_s: number;
  power_ratio: number;
}

export interface PointKineticsStepResult {
  cycle: CycleType;
  rho_pcm: number;
  beta_eff: number;
  lambda_s1: number;
  Lambda_s: number;
  dollars: number;
  isPromptCritical: boolean;
  omega1_s1: number;
  omega2_s1: number;
  stablePeriodS: number;
  promptJump: number;
  series: PointKineticsPoint[];
}

/**
 * Risoluzione analitica esatta della cinetica puntiforme a 1 gruppo di precursori (equazione di Inhour)
 * per un gradino di reattività `rhoPcm` senza feedback termico accoppiato.
 */
export function solvePointKineticsStep(
  cycle: CycleType,
  rhoPcm: number,
  tMaxS = 5.0,
  samples = 120,
  Lambda_s = 2.0e-5,
  lambda_s1 = 0.08,
): PointKineticsStepResult {
  const beta_eff = cycle === 'U_Pu' ? 0.0065 : 0.0026;
  const rho = rhoPcm * 1.0e-5;
  const dollars = rho / beta_eff;
  const isPromptCritical = rho >= beta_eff;

  const series: PointKineticsPoint[] = [];
  if (Math.abs(rho) < 1e-12) {
    for (let i = 0; i <= samples; i++) {
      series.push({ t_s: (tMaxS * i) / samples, power_ratio: 1.0 });
    }
    return {
      cycle,
      rho_pcm: rhoPcm,
      beta_eff,
      lambda_s1,
      Lambda_s,
      dollars: 0,
      isPromptCritical: false,
      omega1_s1: 0,
      omega2_s1: -(beta_eff / Lambda_s + lambda_s1),
      stablePeriodS: Infinity,
      promptJump: 1.0,
      series,
    };
  }

  const a = Lambda_s;
  const b = beta_eff - rho + Lambda_s * lambda_s1;
  const c = -lambda_s1 * rho;
  const disc = Math.sqrt(Math.max(0, b * b - 4.0 * a * c));

  let omega1: number;
  let omega2: number;
  if (b >= 0) {
    omega2 = (-b - disc) / (2.0 * a);
    omega1 = c / (a * omega2);
  } else {
    omega1 = (-b + disc) / (2.0 * a);
    omega2 = c / (a * omega1);
  }

  const A1 = (rho / Lambda_s - omega2) / (omega1 - omega2);
  const A2 = 1.0 - A1;
  const stablePeriodS = Math.abs(omega1) > 1e-12 ? 1.0 / omega1 : Infinity;

  for (let i = 0; i <= samples; i++) {
    const t = (tMaxS * i) / samples;
    const pRatio =
      A1 * Math.exp(Math.min(50, omega1 * t)) +
      A2 * Math.exp(Math.min(50, omega2 * t));
    series.push({
      t_s: t,
      power_ratio: Math.max(1e-4, Math.min(1e6, pRatio)),
    });
  }

  return {
    cycle,
    rho_pcm: rhoPcm,
    beta_eff,
    lambda_s1,
    Lambda_s,
    dollars,
    isPromptCritical,
    omega1_s1: omega1,
    omega2_s1: omega2,
    stablePeriodS,
    promptJump: A1,
    series,
  };
}
