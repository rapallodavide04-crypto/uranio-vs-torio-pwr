/**
 * Script di Controverifica V7 — Parita' Numerica Python <-> TypeScript (< 1e-6)
 * Confronta il motore TypeScript della Web App contro `verification_report.json`
 * generato da `03_Codice/verifica_fisica.py`.
 */

import report from '../data/verification_report.json';
import {
  buildCoreParameters,
  prepareCrossSections,
  solveThetaOperatingPoints,
  runBurnupAndPoison,
  simulateThermalPerturbation,
  solveEqualDurationEnrichmentTh,
  CycleType,
} from './reactorEngine';

const TOL = 1e-6;
let maxRelErr = 0;
let failures = 0;

function checkNear(label: string, actual: number, expected: number, tol = TOL) {
  const denom = Math.max(Math.abs(expected), 1e-12);
  const relErr = Math.abs(actual - expected) / denom;
  if (relErr > maxRelErr) maxRelErr = relErr;
  if (relErr > tol) {
    console.error(`[FAIL] ${label}: TS=${actual} vs PY=${expected} (relErr=${relErr.toExponential(2)})`);
    failures++;
  }
}

const core = buildCoreParameters({ P_th_MW: 3000.0, D_cm: 360.0 });
const xs = prepareCrossSections(core);

checkNear('core.H_cm', core.H_cm, report.design_point.H_cm);
checkNear('core.V_m3', core.V_m3, report.design_point.V_m3);
checkNear('core.B2_cm2', core.B2_cm2, report.design_point.B2_cm2);
checkNear('core.N_M_cm3', core.N_M_cm3, report.design_point.N_M_cm3);
checkNear('core.L_M2_cm2', core.L_M2_cm2, report.design_point.L_M2_cm2);

for (const [key, bench] of Object.entries(report.benchmarks)) {
  const cycle = bench.cycle as CycleType;
  const pts = solveThetaOperatingPoints(core, xs, cycle, bench.e, bench.K_T, 'janis_inf');
  if (!pts) {
    console.error(`[FAIL] ${key}: solveThetaOperatingPoints returned null`);
    failures++;
    continue;
  }
  checkNear(`${key}.theta_1`, pts.theta_1, bench.theta_1);
  checkNear(`${key}.theta_2`, pts.theta_2, bench.theta_2);

  const sim = runBurnupAndPoison(core, xs, cycle, bench.e, pts.theta_1, 'janis_inf', bench.breeding, 1.0, 3000);
  checkNear(`${key}.N_F0_cm3`, sim.N_F0_cm3, bench.N_F0_cm3);
  checkNear(`${key}.m_fiss_0_kg`, sim.m_fiss_0_kg, bench.m_fiss_0_kg);
  checkNear(`${key}.m_tot_0_kg`, sim.m_tot_0_kg, bench.m_tot_0_kg);
  checkNear(`${key}.t_star_days`, sim.t_star_days, bench.t_star_days);
  checkNear(`${key}.phi_0`, sim.phi_0, bench.phi_0);
  checkNear(`${key}.phi_end`, sim.phi_end, bench.phi_end);
  checkNear(`${key}.N_V_0_ppm_mass`, sim.N_V_0_ppm_mass, bench.N_V_0_ppm_mass);
  if (bench.breeding && typeof bench.N_3_end_cm3 === 'number') {
    checkNear(`${key}.N_3_end_cm3`, sim.N_3_end_cm3, bench.N_3_end_cm3);
  }
}

// Verifica perturbazione termica V4
const uBench = report.benchmarks.janis_inf_U_Pu_breed0;
const pertU1 = simulateThermalPerturbation(core, 'U_Pu', uBench.e, uBench.theta_1, 'janis_inf', 20.0);
const pertU2 = simulateThermalPerturbation(core, 'U_Pu', uBench.e, uBench.theta_2, 'janis_inf', 20.0);
checkNear('pert_U_theta1.delta_rho_pcm', pertU1.delta_rho_pcm, report.thermal_perturbations.U_Pu_theta1.delta_rho_pcm);
checkNear('pert_U_theta2.delta_rho_pcm', pertU2.delta_rho_pcm, report.thermal_perturbations.U_Pu_theta2.delta_rho_pcm);

// Verifica confronto pari durata t*
const eqTh = solveEqualDurationEnrichmentTh(core, xs, uBench.t_star_days, uBench.rho_pcm, 'janis_inf', false);
if (eqTh && report.equal_duration_comparison.Th_U_matched) {
  checkNear('equal_t_star.e_Th', eqTh.e, report.equal_duration_comparison.Th_U_matched.e, TOL);
  checkNear('equal_t_star.t_star_days', eqTh.sim.t_star_days, report.equal_duration_comparison.Th_U_matched.t_star_days, TOL);
}

const verbose = process.argv.includes('--verbose');
if (failures === 0 && !verbose) {
  console.log(`PASS V7 (maxRelErr=${maxRelErr.toExponential(3)} < ${TOL})`);
} else {
  console.log(`V7 ${failures === 0 ? 'PASS' : 'FAIL'} (maxRelErr=${maxRelErr.toExponential(3)}, failures=${failures}, threshold=${TOL})`);
}

if (failures > 0) {
  process.exit(1);
}
