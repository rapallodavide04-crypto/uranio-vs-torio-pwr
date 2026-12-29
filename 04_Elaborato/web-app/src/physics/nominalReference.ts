/**
 * Single Source of Truth per tutti i valori nominali della tesi nella Web-App.
 * Calcolato una sola volta all'avvio direttamente da `reactorEngine.ts` (e dai report JSON di verifica)
 * così che nessun numero nominale nella prosa possa mai divergere dal simulatore fisico.
 */

import verificationReport from '../data/verification_report.json';
import physics3dReport from '../data/physics3d_verification_report.json';
import {
  analyticalPoisonNV,
  buildCoreParameters,
  computeState,
  F_AXIAL_CYL,
  F_RADIAL_CYL,
  F_TOTAL_CYL,
  HD_OPT_B2,
  J0_1,
  NUCLEAR_DATA,
  prepareCrossSections,
  runBurnupAndPoison,
  simulateThermalPerturbation,
  solveEqualDurationEnrichmentTh,
  solveThetaOperatingPoints,
  type BurnupResult,
  type CycleType,
} from './reactorEngine';
import { SAFETY_THRESHOLDS } from './thresholds';

export interface CycleNominalMetrics {
  e: number;
  theta1: number;
  theta2: number;
  N_F0_cm3: number;
  solidPct: number;
  t_star_days: number;
  t_star_months: number;
  B10_0_ppm: number;
  phi_0: number;
  phi_end: number;
  phi_ratio: number;
  m_fiss_kg: number;
  m_tot_t: number;
  cons_spec_g_MWd: number;
  burnup_GWd_tHM: number;
  spec_power_MW_tHM: number;
  eta_bol: number;
}

function summarizeCycle(
  cycle: CycleType,
  e: number,
  theta1: number,
  theta2: number,
  sim: BurnupResult,
  etaBol: number,
): CycleNominalMetrics {
  const nSolid = SAFETY_THRESHOLDS.N_SOLID_CM3[cycle];
  return {
    e,
    theta1,
    theta2,
    N_F0_cm3: sim.N_F0_cm3,
    solidPct: (sim.N_F0_cm3 / nSolid) * 100,
    t_star_days: sim.t_star_days,
    t_star_months: sim.t_star_months,
    B10_0_ppm: sim.N_V_0_ppm_mass,
    phi_0: sim.phi_0,
    phi_end: sim.phi_end,
    phi_ratio: sim.phi_0 > 0 ? sim.phi_end / sim.phi_0 : 1,
    m_fiss_kg: sim.m_fiss_0_kg,
    m_tot_t: sim.m_tot_0_kg / 1000,
    cons_spec_g_MWd: sim.specific_fiss_consumption_g_per_MWd,
    burnup_GWd_tHM: sim.discharge_burnup_GWd_per_tHM,
    spec_power_MW_tHM: sim.specific_power_MW_per_tHM,
    eta_bol: etaBol,
  };
}

/** Formatta un numero in notazione scientifica LaTeX `a.bb\times 10^{n}` */
export function formatLatexSci(value: number, decimals = 2): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const exp = Math.floor(Math.log10(Math.abs(value)));
  const mant = value / Math.pow(10, exp);
  return `${mant.toFixed(decimals)}\\times 10^{${exp}}`;
}

function computeNominalReference() {
  const op = NUCLEAR_DATA.condizioni_operative;
  const nucl = NUCLEAR_DATA.nuclidi;

  const core = buildCoreParameters({
    P_th_MW: 3000,
    D_cm: 360,
    customHOverD: HD_OPT_B2,
  });
  const xs = prepareCrossSections(core);

  const eNom = 0.12;
  const rho0Pcm = 5000;
  const KT = 1.0 / (1.0 - rho0Pcm * 1e-5);

  // Criticità e burnup nominali (I_inf JANIS)
  const uPts = solveThetaOperatingPoints(core, xs, 'U_Pu', eNom, KT, 'janis_inf')!;
  const thSamePts = solveThetaOperatingPoints(core, xs, 'Th_U', eNom, KT, 'janis_inf')!;

  const uBaseSim = runBurnupAndPoison(core, xs, 'U_Pu', eNom, uPts.theta_1, 'janis_inf', false, 1.0, 2500);
  const uBreedSim = runBurnupAndPoison(core, xs, 'U_Pu', eNom, uPts.theta_1, 'janis_inf', true, 1.0, 2500);
  const thSameBaseSim = runBurnupAndPoison(core, xs, 'Th_U', eNom, thSamePts.theta_1, 'janis_inf', false, 1.0, 2500);
  const thSameBreedSim = runBurnupAndPoison(core, xs, 'Th_U', eNom, thSamePts.theta_1, 'janis_inf', true, 1.0, 2500);

  const thMatchedBase = solveEqualDurationEnrichmentTh(core, xs, uBaseSim.t_star_days, rho0Pcm, 'janis_inf', false)!;
  const thMatchedBreed = solveEqualDurationEnrichmentTh(core, xs, uBreedSim.t_star_days, rho0Pcm, 'janis_inf', true)!;

  const uBolState = computeState(core, xs, 'U_Pu', eNom * uBaseSim.N_F0_cm3, (1 - eNom) * uBaseSim.N_F0_cm3, 0, 0, 'janis_inf');
  const thSameBolState = computeState(core, xs, 'Th_U', eNom * thSameBaseSim.N_F0_cm3, (1 - eNom) * thSameBaseSim.N_F0_cm3, 0, 0, 'janis_inf');
  const thMatchBolState = computeState(
    core,
    xs,
    'Th_U',
    thMatchedBase.e * thMatchedBase.sim.N_F0_cm3,
    (1 - thMatchedBase.e) * thMatchedBase.sim.N_F0_cm3,
    0,
    0,
    'janis_inf',
  );
  const thMatchBreedBolState = computeState(
    core,
    xs,
    'Th_U',
    thMatchedBreed.e * thMatchedBreed.sim.N_F0_cm3,
    (1 - thMatchedBreed.e) * thMatchedBreed.sim.N_F0_cm3,
    0,
    0,
    'janis_inf',
  );

  // Rese del solo nuclide fissile eta_1 = nu * sigma_f / sigma_a a 300 °C
  const eta1_U = (xs.U235.nu * xs.U235.sf_b) / xs.U235.sa_b;
  const eta1_Th = (xs.U233.nu * xs.U233.sf_b) / xs.U233.sa_b;

  // Fughe (1 - P_NL) a BOL critico con veleno 10B per H/D = 0.924 (ottimo) e H/D = 1.80
  const computeCriticalBolLeakage = (hOverD: number): number => {
    const c = buildCoreParameters({ P_th_MW: 3000, D_cm: 360, customHOverD: hOverD });
    const pts = solveThetaOperatingPoints(c, xs, 'U_Pu', eNom, KT, 'janis_inf')!;
    const nf = c.N_M_cm3 / pts.theta_1;
    const n1 = eNom * nf;
    const n2 = (1 - eNom) * nf;
    const nv = analyticalPoisonNV(c, xs, 'U_Pu', n1, n2, 0, 'janis_inf');
    const st = computeState(c, xs, 'U_Pu', n1, n2, 0, nv, 'janis_inf');
    return 1 - st.P_NL;
  };
  const leakage_opt = computeCriticalBolLeakage(HD_OPT_B2);
  const leakage_hd180 = computeCriticalBolLeakage(1.8);

  // Perturbazioni termiche ΔT = +20 °C
  const pertU1 = simulateThermalPerturbation(core, 'U_Pu', eNom, uPts.theta_1, 'janis_inf', 20.0);
  const pertU2 = simulateThermalPerturbation(core, 'U_Pu', eNom, uPts.theta_2, 'janis_inf', 20.0);
  const pertTh1 = simulateThermalPerturbation(core, 'Th_U', eNom, thSamePts.theta_1, 'janis_inf', 20.0);
  const pertTh2 = simulateThermalPerturbation(core, 'Th_U', eNom, thSamePts.theta_2, 'janis_inf', 20.0);

  // Metriche dai report JSON di verifica (V1-V6 & P1-P15)
  const v6Check = verificationReport.checks.find((c) => c.id === 'V6');
  const v6ErrMatch = v6Check?.metric.match(/err=([0-9.]+)%/);
  const dtConvErrPct = v6ErrMatch ? Number(v6ErrMatch[1]) : 0.046;

  const p2Check = physics3dReport.checks.find((c) => c.id === 'P2');
  const p2Match = p2Check?.metric.match(/⟨r⟩=([0-9.]+)\s*\(rif\s*([0-9.]+)\),\s*⟨\|z\|⟩=([0-9.]+)\s*\(rif\s*([0-9.]+)\)/);
  const mcRMean = p2Match ? Number(p2Match[1]) : 0.511;
  const mcRRef = p2Match ? Number(p2Match[2]) : 0.510;
  const mcZMean = p2Match ? Number(p2Match[3]) : 0.365;
  const mcZRef = p2Match ? Number(p2Match[4]) : 0.363;

  const maxwellFactor = (Math.sqrt(Math.PI) / 2) * Math.sqrt(core.T0_K / core.T_op_K);
  const betaU = SAFETY_THRESHOLDS.BETA_EFF_PCM.U_Pu;
  const betaTh = SAFETY_THRESHOLDS.BETA_EFF_PCM.Th_U;

  return {
    // Impianto & Geometria
    P_th_MW: core.P_th_MW,
    P_sys_bar: op.P_sys_bar,
    T_op_C: op.T_op_C,
    T_op_K: core.T_op_K,
    T0_K: core.T0_K,
    E_f_MeV: op.E_fission_MeV,
    rho_H2O_g_cm3: core.rho_H2O_g_cm3,
    rho_H2O_after_dT20: pertU1.rho_H2O_after,
    D_cm: core.D_cm,
    H_cm: core.H_cm,
    V_m3: core.V_m3,
    H_over_D_opt: HD_OPT_B2,
    B2_opt: core.B2_cm2,
    N_M_cm3: core.N_M_cm3,
    L_M2_cm2: core.L_M2_cm2,
    q_avg: core.power_density_avg_MW_m3,
    q_peak: core.power_density_peak_MW_m3,
    F_r: F_RADIAL_CYL,
    F_z: F_AXIAL_CYL,
    F_q: F_TOTAL_CYL,
    nu0: J0_1,
    maxwellFactor,

    // Dati JANIS chiave
    I_inf_U238_b: nucl.U238.I_inf_c_b,
    I_inf_Th232_b: nucl.Th232.I_inf_c_b,
    g_a_U235: nucl.U235.g_a_300C,
    g_a_U233: nucl.U233.g_a_300C,
    g_a_Pu239: nucl.Pu239.g_a_300C,
    sigma_c0_B10_b: nucl.B10.sigma_c_0_b,
    N_solid_UO2: SAFETY_THRESHOLDS.N_SOLID_CM3.U_Pu,
    N_solid_ThO2: SAFETY_THRESHOLDS.N_SOLID_CM3.Th_U,
    beta_eff_U_pcm: betaU,
    beta_eff_Th_pcm: betaTh,
    beta_reduction_pct: Math.round((1 - betaTh / betaU) * 100),

    // Punto di progetto & rese
    e_nom: eNom,
    rho_0_pcm: rho0Pcm,
    K_T_nom: KT,
    eta1_U,
    eta1_Th,

    // Cicli nominali
    U_base: summarizeCycle('U_Pu', eNom, uPts.theta_1, uPts.theta_2, uBaseSim, uBolState.eta),
    U_breed: summarizeCycle('U_Pu', eNom, uPts.theta_1, uPts.theta_2, uBreedSim, uBolState.eta),
    Th_same_e_base: summarizeCycle('Th_U', eNom, thSamePts.theta_1, thSamePts.theta_2, thSameBaseSim, thSameBolState.eta),
    Th_same_e_breed: summarizeCycle('Th_U', eNom, thSamePts.theta_1, thSamePts.theta_2, thSameBreedSim, thSameBolState.eta),
    Th_match_base: summarizeCycle(
      'Th_U',
      thMatchedBase.e,
      thMatchedBase.pts.theta_1,
      thMatchedBase.pts.theta_2,
      thMatchedBase.sim,
      thMatchBolState.eta,
    ),
    Th_match_breed: summarizeCycle(
      'Th_U',
      thMatchedBreed.e,
      thMatchedBreed.pts.theta_1,
      thMatchedBreed.pts.theta_2,
      thMatchedBreed.sim,
      thMatchBreedBolState.eta,
    ),
    eTh_match: thMatchedBase.e,

    // Fughe BOL critico con 10B
    leakage_opt_pct: leakage_opt * 100,
    leakage_hd180_pct: leakage_hd180 * 100,

    // Perturbazioni
    pertU1,
    pertU2,
    pertTh1,
    pertTh2,

    // Report di verifica (V&V + 3D)
    verification: {
      allPhysicsPassed: verificationReport.all_passed,
      all3DPassed: physics3dReport.all_passed,
      dtConvErrPct,
      parityBoundText: '< 5×10⁻⁸',
      mcRMean,
      mcRRef,
      mcZMean,
      mcZRef,
    },
  };
}

export const NOMINAL_REF = computeNominalReference();
