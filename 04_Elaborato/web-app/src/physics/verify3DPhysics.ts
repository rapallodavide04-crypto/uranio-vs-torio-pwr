/**
 * Controverifica Fisica e Matematica dei Modelli 3D (P1-P8)
 * Eseguibile via `npm run verify:3d` (o `npm run verify:all`).
 * Verifica che ogni animazione 3D e fallback 2D sia ancorata a invarianti fisici reali, non puramente decorativa.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  besselJ0,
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
  solvePointKineticsStep,
  solveThetaOperatingPoints,
} from './reactorEngine';
import {
  compute3DVisualState,
  computeAsymmetricFissionSplit,
  computeCoreSpeciesVisualRadii,
  computeCylinderScale,
  computeDirectionalLeakageShares,
  computeMacroTransportParams,
  computeMicroCellVisualState,
  computeNeutronEnergyAfterFastStep,
  computeThermalMultiplier,
  createDeterministicRng,
  deflectForwardProton,
  halton,
  MACRO_FAST_SPEED_3D,
  MACRO_THERMAL_SPEED_3D,
  mapAbsoluteFluxToVisualIntensity,
  mapBoronPpmToVisualFraction,
  mapFissileDensityToVisualFraction,
  MICRO_FAST_SPEED_3D,
  MICRO_THERMAL_SPEED_3D,
  NEUTRON_FAST_ENERGY_EV,
  NEUTRON_THERMAL_ENERGY_EV,
  neutronSpeedKmSFromEnergyEv,
  NOMINAL_POWER_MW,
  NOMINAL_RHO_H2O,
  NOMINAL_VOLUME_M3,
  sampleExpFreeFlight,
  sampleHelmholtzPoint,
  sampleIsotropicDir,
  samplePromptFissionNeutrons,
  SIGMA_GEOM_NEUTRON_B,
  SPECIES_COLORS_3D,
} from './neutronics3DModel';
import {
  ATLAS_NUCLIDE_MAP,
  ATLAS_NUCLIDES,
  BARN_TO_FM2,
  crossSectionRadiusFm,
  generateNucleonCluster,
} from './nuclearAtlasModel';
import { NUCLIDE_COLORS, PARTICLE_PALETTE } from '../design/particlePalette';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');

interface Physics3DCheck {
  id: string;
  title: string;
  passed: boolean;
  metric: string;
  detail: string;
}

function run3DChecks(): Physics3DCheck[] {
  // P1: Conservazione volume cilindrico al variare di H/D
  const refVol = computeCylinderScale(HD_OPT_B2).relativeVolume;
  let maxVolRelErr = 0;
  for (let i = 0; i <= 20; i++) {
    const hd = 0.45 + ((2.0 - 0.45) * i) / 20;
    const sc = computeCylinderScale(hd);
    const err = Math.abs(sc.relativeVolume - refVol) / refVol;
    if (err > maxVolRelErr) maxVolRelErr = err;
  }
  const p1Passed = maxVolRelErr < 1e-12;

  // P2: Campionamento Monte Carlo esatto di p(r,z) propto r*J0(nu0*r)*cos(pi*z/2)
  const rng = createDeterministicRng(20261129);
  const N = 25000;
  let sumR = 0;
  let sumAbsZ = 0;
  for (let i = 0; i < N; i++) {
    const pt = sampleHelmholtzPoint(rng);
    sumR += pt.r;
    sumAbsZ += Math.abs(pt.y);
  }
  const meanR = sumR / N;
  const meanAbsZ = sumAbsZ / N;

  // Integrale numerico di riferimento su r in [0,1]
  const steps = 2000;
  let numR = 0;
  let denR = 0;
  for (let k = 0; k < steps; k++) {
    const r = (k + 0.5) / steps;
    const w = r * Math.max(0, besselJ0(J0_1 * r));
    numR += r * w;
    denR += w;
  }
  const exactMeanR = numR / denR;
  const exactMeanAbsZ = 1.0 - 2.0 / Math.PI; // (int_0^1 y cos(pi*y/2) dy) / (int_0^1 cos(pi*y/2) dy) = 1 - 2/pi

  const errR = Math.abs(meanR - exactMeanR) / exactMeanR;
  const errZ = Math.abs(meanAbsZ - exactMeanAbsZ) / exactMeanAbsZ;
  const p2Passed = errR < 0.015 && errZ < 0.015;

  // P3: Coerenza Burnup a potenza costante P = 3000 MW_th:
  // Rateo fissione COSTANTE, flusso neutronico crescente, boro 10B decrescente fino a 0 a t*
  const core = buildCoreParameters({ P_th_MW: 3000, D_cm: 360 });
  const xs = prepareCrossSections(core);
  const e = 0.12;
  const KT = 1.0 / (1.0 - 5000 * 1e-5);
  const pts = solveThetaOperatingPoints(core, xs, 'U_Pu', e, KT, 'janis_inf')!;
  const burnup = runBurnupAndPoison(core, xs, 'U_Pu', e, pts.theta_1, 'janis_inf', false, 1.0, 2000);
  const stBOL = computeState(core, xs, 'U_Pu', burnup.history[0].N_1, burnup.history[0].N_2, 0, burnup.history[0].N_V);
  const realLeak = 1.0 - stBOL.P_NL;

  const visStates = [0, Math.floor(burnup.history.length / 2), burnup.history.length - 1].map((idx) => {
    const h = burnup.history[idx];
    return compute3DVisualState({
      fluxIntensity: h.phi_bar / burnup.phi_0,
      boronFraction: burnup.N_V_0_ppm_mass > 0 ? h.B10_ppm / burnup.N_V_0_ppm_mass : 0,
      thermalDeltaRho: 0,
      breedingFraction: 0,
      realLeakageFraction: realLeak,
    });
  });

  const fissionConst =
    visStates[0].fissionRateCount === visStates[1].fissionRateCount &&
    visStates[1].fissionRateCount === visStates[2].fissionRateCount;
  const neutronsIncrease =
    visStates[0].neutronCount < visStates[1].neutronCount &&
    visStates[1].neutronCount < visStates[2].neutronCount;
  const boronToZero =
    visStates[0].boronCount > visStates[1].boronCount && visStates[2].boronCount === 0;
  const p3Passed = fissionConst && neutronsIncrease && boronToZero;

  // P4: Fughe neutroniche 1 - P_NL minime a H/D = 0.924 e crescenti altrove
  const leakAt = (hd: number) => {
    const c = buildCoreParameters({ P_th_MW: 3000, D_cm: 360, customHOverD: hd });
    const x = prepareCrossSections(c);
    const N_F0 = c.N_M_cm3 / pts.theta_1;
    const st = computeState(c, x, 'U_Pu', e * N_F0, (1 - e) * N_F0, 0, burnup.N_V_0_cm3);
    return 1.0 - st.P_NL;
  };
  const lFlat = leakAt(0.5);
  const lOpt = leakAt(HD_OPT_B2);
  const lSV = leakAt(1.0);
  const lTall = leakAt(1.8);
  const vOptLeak = compute3DVisualState({
    fluxIntensity: 1,
    boronFraction: 0.5,
    thermalDeltaRho: 0,
    breedingFraction: 0,
    realLeakageFraction: lOpt,
  }).leakageDisplayProb;
  const vTallLeak = compute3DVisualState({
    fluxIntensity: 1,
    boronFraction: 0.5,
    thermalDeltaRho: 0,
    breedingFraction: 0,
    realLeakageFraction: lTall,
  }).leakageDisplayProb;
  const p4Passed = lOpt < lFlat && lOpt < lSV && lSV < lTall && vOptLeak < vTallLeak;

  // P5: Risposta dinamica perturbazione termica +20 °C (theta_1 smorza vs theta_2 diverge)
  const pert1 = simulateThermalPerturbation(core, 'U_Pu', e, pts.theta_1, 'janis_inf', 20.0);
  const pert2 = simulateThermalPerturbation(core, 'U_Pu', e, pts.theta_2, 'janis_inf', 20.0);
  const vPert1 = compute3DVisualState({
    fluxIntensity: 1.0,
    boronFraction: 0.5,
    thermalDeltaRho: pert1.delta_rho_pcm,
    breedingFraction: 0,
    realLeakageFraction: realLeak,
  });
  const vPert2 = compute3DVisualState({
    fluxIntensity: 1.0,
    boronFraction: 0.5,
    thermalDeltaRho: pert2.delta_rho_pcm,
    breedingFraction: 0,
    realLeakageFraction: realLeak,
  });
  const p5Passed =
    vPert1.thermalMultiplier < 1.0 &&
    vPert2.thermalMultiplier > 1.0 &&
    vPert1.fissionRateCount < vPert2.fissionRateCount;

  // P6: Cinematica condivisa scattering elastico su 1H (E[mu_lab] = 2/3) & isotropia sferica
  const kinRng = createDeterministicRng(20261201);
  const NK = 30000;
  const tmpDir = { x: 0, y: 0, z: 0 };
  const inDir = { x: 0.4, y: 0.7, z: Math.sqrt(1 - 0.16 - 0.49) };
  const outDir = { x: 0, y: 0, z: 0 };
  let isoSumX = 0;
  let isoSumY = 0;
  let isoSumZ = 0;
  let maxIsoNormErr = 0;
  let muSum = 0;
  let maxDeflectNormErr = 0;
  let allMuForward = true;
  let mfpSum = 0;
  const testMfp = 0.22;

  for (let i = 0; i < NK; i++) {
    sampleIsotropicDir(tmpDir, kinRng);
    isoSumX += tmpDir.x;
    isoSumY += tmpDir.y;
    isoSumZ += tmpDir.z;
    const isoNormErr = Math.abs(Math.hypot(tmpDir.x, tmpDir.y, tmpDir.z) - 1.0);
    if (isoNormErr > maxIsoNormErr) maxIsoNormErr = isoNormErr;

    const mu = deflectForwardProton(inDir, outDir, kinRng);
    if (mu < 0) allMuForward = false;
    const dot = inDir.x * outDir.x + inDir.y * outDir.y + inDir.z * outDir.z;
    muSum += dot;
    const dNormErr = Math.abs(Math.hypot(outDir.x, outDir.y, outDir.z) - 1.0);
    if (dNormErr > maxDeflectNormErr) maxDeflectNormErr = dNormErr;

    mfpSum += sampleExpFreeFlight(testMfp, kinRng);
  }
  const isoMeanMag = Math.hypot(isoSumX / NK, isoSumY / NK, isoSumZ / NK);
  const meanMu = muSum / NK;
  const meanMfp = mfpSum / NK;
  const p6Passed =
    maxIsoNormErr < 1e-12 &&
    isoMeanMag < 0.02 &&
    allMuForward &&
    maxDeflectNormErr < 1e-12 &&
    Math.abs(meanMu - 2 / 3) < 0.015 &&
    Math.abs(meanMfp - testMfp) / testMfp < 0.02;

  // P7: Micro-cella 4 fattori (p, f, Delta T = +20 °C) & continuita' termica
  const corePert = buildCoreParameters({ P_th_MW: 3000, D_cm: 360, dT_C: 20.0 });
  const xsPert = prepareCrossSections(corePert);
  const nf1 = core.N_M_cm3 / pts.theta_1;
  const nf2 = core.N_M_cm3 / pts.theta_2;
  const st1Nom = computeState(core, xs, 'U_Pu', e * nf1, (1 - e) * nf1, 0, 0, 'janis_inf');
  const st2Nom = computeState(core, xs, 'U_Pu', e * nf2, (1 - e) * nf2, 0, 0, 'janis_inf');
  const st1Pert = computeState(corePert, xsPert, 'U_Pu', e * nf1, (1 - e) * nf1, 0, 0, 'janis_inf');
  const st2Pert = computeState(corePert, xsPert, 'U_Pu', e * nf2, (1 - e) * nf2, 0, 0, 'janis_inf');

  const micro1 = computeMicroCellVisualState({
    theta: st1Nom.theta,
    resonanceMode: 'janis_inf',
    cycle: 'U_Pu',
    thermalDeltaRho: 0,
    resonanceEscapeP: st1Nom.p,
    thermalUtilizationF: st1Nom.f,
    effectiveI: st1Nom.I_b,
  });
  const micro2 = computeMicroCellVisualState({
    theta: st2Nom.theta,
    resonanceMode: 'janis_inf',
    cycle: 'U_Pu',
    thermalDeltaRho: 0,
    resonanceEscapeP: st2Nom.p,
    thermalUtilizationF: st2Nom.f,
    effectiveI: st2Nom.I_b,
  });
  const micro1Pert = computeMicroCellVisualState({
    theta: st1Pert.theta,
    resonanceMode: 'janis_inf',
    cycle: 'U_Pu',
    thermalDeltaRho: pert1.delta_rho_pcm,
    resonanceEscapeP: st1Pert.p,
    thermalUtilizationF: st1Pert.f,
    effectiveI: st1Pert.I_b,
  });
  const micro2Pert = computeMicroCellVisualState({
    theta: st2Pert.theta,
    resonanceMode: 'janis_inf',
    cycle: 'U_Pu',
    thermalDeltaRho: pert2.delta_rho_pcm,
    resonanceEscapeP: st2Pert.p,
    thermalUtilizationF: st2Pert.f,
    effectiveI: st2Pert.I_b,
  });

  const thermalSmooth =
    Math.abs(computeThermalMultiplier(151) - computeThermalMultiplier(149)) < 0.01 &&
    Math.abs(computeThermalMultiplier(-149) - computeThermalMultiplier(-151)) < 0.01;
  const p7Passed =
    micro1.resonantCaptureProb > micro2.resonantCaptureProb &&
    micro2.waterCaptureProb > micro1.waterCaptureProb &&
    micro1Pert.resonantCaptureProb > micro1.resonantCaptureProb &&
    micro1Pert.activeNeutrons < micro1.activeNeutrons &&
    micro2Pert.waterCaptureProb < micro2.waterCaptureProb &&
    micro2Pert.activeH2O < micro2.activeH2O &&
    micro2Pert.activeNeutrons > micro2.activeNeutrons &&
    thermalSmooth;

  return [
    {
      id: 'P1',
      title: 'Conservazione volume 3D al variare di H/D',
      passed: p1Passed,
      metric: `err. rel. max = ${maxVolRelErr.toExponential(2)}`,
      detail: 'V ∝ R²·H invariato su tutto l’intervallo H/D ∈ [0.45, 2.0]',
    },
    {
      id: 'P2',
      title: 'Campionamento Monte Carlo da r·J₀(ν₀r/R)·cos(πz/H)',
      passed: p2Passed,
      metric: `⟨r⟩=${meanR.toFixed(4)} (rif ${exactMeanR.toFixed(4)}), ⟨|z|⟩=${meanAbsZ.toFixed(4)} (rif ${exactMeanAbsZ.toFixed(4)})`,
      detail: `N = ${N} campioni stocastici; scarto r=${(errR * 100).toFixed(2)}%, z=${(errZ * 100).toFixed(2)}% (< 1.5%)`,
    },
    {
      id: 'P3',
      title: 'Invarianza rateo fissioni a P costante & drenaggio ¹⁰B → 0',
      passed: p3Passed,
      metric: `Fissioni=${visStates[0].fissionRateCount} cost., Neutroni ${visStates[0].neutronCount}→${visStates[2].neutronCount}, Boro ${visStates[0].boronCount}→${visStates[2].boronCount}`,
      detail: 'Σ_f·Φ̄ = P/(V·E_f) costante; popolazione neutronica ↑ con Φ̄(t), ¹⁰B = 0 a t*',
    },
    {
      id: 'P4',
      title: 'Minimo fughe (1 − P_NL) al buckling ottimale B²',
      passed: p4Passed,
      metric: `1−P_NL: ${(lOpt * 100).toFixed(3)}% @0.924 < ${(lSV * 100).toFixed(3)}% @1.0 < ${(lTall * 100).toFixed(3)}% @1.8`,
      detail: 'Le scie di fuga corallo scalano monotonicamente con 1 − P_NL = L²B²/(1 + L²B²)',
    },
    {
      id: 'P5',
      title: 'Risposta termica ΔT = +20 °C (θ₁ stabile vs θ₂ divergente)',
      passed: p5Passed,
      metric: `mul(θ₁)=${vPert1.thermalMultiplier.toFixed(2)} (${vPert1.fissionRateCount} ev) vs mul(θ₂)=${vPert2.thermalMultiplier.toFixed(2)} (${vPert2.fissionRateCount} ev)`,
      detail: 'Feedback negativo su θ₁ smorza la cascata; feedback positivo su θ₂ la amplifica',
    },
    {
      id: 'P6',
      title: 'Cinematica condivisa scattering elastico su ¹H & isotropia',
      passed: p6Passed,
      metric: `⟨μ_lab⟩=${meanMu.toFixed(4)} (rif ${(2 / 3).toFixed(4)}), ⟨λ⟩=${meanMfp.toFixed(4)} (rif ${testMfp}), |⟨u⟩|=${isoMeanMag.toFixed(4)}`,
      detail: `N = ${NK} collisioni su ¹H: deviazione in avanti √u, volo libero esponenziale e isotropia unitaria`,
    },
    {
      id: 'P7',
      title: 'Micro-cella 4 fattori (p, f, ΔT = +20 °C) & continuità termica',
      passed: p7Passed,
      metric: `P_res: θ₁=${micro1.resonantCaptureProb.toFixed(2)}→${micro1Pert.resonantCaptureProb.toFixed(2)} | P_H2O: θ₂=${micro2.waterCaptureProb.toFixed(2)}→${micro2Pert.waterCaptureProb.toFixed(2)}`,
      detail: 'In θ₁ cresce 1−p e cala il flusso; in θ₂ calano H₂O e catture parassite 1−f facendo divergere la cascata',
    },
    ...((): Physics3DCheck[] => {
      // P8: Distribuzione statica 2D: boro 10B uniforme Halton 2D & breeding Helmholtz
      const M = 64;
      const hx: number[] = [];
      const hy: number[] = [];
      const quad = [0, 0, 0, 0];
      let sumX = 0;
      let sumY = 0;
      for (let i = 0; i < M; i++) {
        const x = halton(i + 1, 2);
        const y = halton(i + 1, 3);
        hx.push(x);
        hy.push(y);
        sumX += x;
        sumY += y;
        const qIdx = (x >= 0.5 ? 1 : 0) + (y >= 0.5 ? 2 : 0);
        quad[qIdx]++;
      }
      const mx = sumX / M;
      const my = sumY / M;
      let cov = 0;
      let vx = 0;
      let vy = 0;
      for (let i = 0; i < M; i++) {
        const dx = hx[i] - mx;
        const dy = hy[i] - my;
        cov += dx * dy;
        vx += dx * dx;
        vy += dy * dy;
      }
      const corrXY = cov / Math.sqrt(vx * vy);
      const quadOk = quad.every((q) => q >= 12 && q <= 20);

      const B = 400;
      const breedRng = createDeterministicRng(20261201);
      let sumAbsXProj = 0;
      for (let i = 0; i < B; i++) {
        const pt = sampleHelmholtzPoint(breedRng);
        sumAbsXProj += Math.abs(pt.r * Math.cos(pt.ang));
      }
      const meanAbsXProj = sumAbsXProj / B;
      const p8Passed = quadOk && Math.abs(corrXY) < 0.15 && meanAbsXProj < 0.42;

      return [
        {
          id: 'P8',
          title: 'Distribuzione statica 2D: ¹⁰B uniforme (Halton 2D) & breeding Helmholtz',
          passed: p8Passed,
          metric: `quad=[${quad.join(',')}], corr=${corrXY.toFixed(3)}, ⟨|x_breed|⟩=${meanAbsXProj.toFixed(3)} (< 0.42)`,
          detail: 'Halton (2,3) elimina le bande diagonali del boro; i nuclei di breeding si concentrano al centro J₀·cos',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P9: Fissione asimmetrica (conservazione massa & q.d.m.), molteplicità nu JANIS & velocità shiftate
      const F_N = 20000;
      const rngU = createDeterministicRng(20261211);
      const rngTh = createDeterministicRng(20261212);
      let sumNuU = 0;
      let sumNuTh = 0;
      for (let i = 0; i < F_N; i++) {
        sumNuU += samplePromptFissionNeutrons('U_Pu', rngU);
        sumNuTh += samplePromptFissionNeutrons('Th_U', rngTh);
      }
      const meanNuU = sumNuU / F_N;
      const meanNuTh = sumNuTh / F_N;
      const refNuU = NUCLEAR_DATA.nuclidi.U235.nu;
      const refNuTh = NUCLEAR_DATA.nuclidi.U233.nu;

      const splitU2 = computeAsymmetricFissionSplit('U_Pu', 2);
      const splitU3 = computeAsymmetricFissionSplit('U_Pu', 3);
      const splitTh2 = computeAsymmetricFissionSplit('Th_U', 2);
      const massOk =
        splitU2.lightA + splitU2.heavyA + 2 === splitU2.parentCompoundA &&
        splitU3.lightA + splitU3.heavyA + 3 === splitU3.parentCompoundA &&
        splitTh2.lightA + splitTh2.heavyA + 2 === splitTh2.parentCompoundA;
      const momOk =
        Math.abs(splitU2.lightA * splitU2.speedRatioLOverH - splitU2.heavyA) < 1e-12 &&
        Math.abs(splitTh2.lightA * splitTh2.speedRatioLOverH - splitTh2.heavyA) < 1e-12;
      const speedsOk =
        MACRO_FAST_SPEED_3D < 1.0 &&
        MACRO_THERMAL_SPEED_3D < MACRO_FAST_SPEED_3D &&
        MICRO_FAST_SPEED_3D < 1.0 &&
        MICRO_THERMAL_SPEED_3D < MICRO_FAST_SPEED_3D;

      const p9Passed =
        Math.abs(meanNuU - refNuU) < 0.02 &&
        Math.abs(meanNuTh - refNuTh) < 0.02 &&
        massOk &&
        momOk &&
        speedsOk;

      return [
        {
          id: 'P9',
          title: 'Fissione asimmetrica (ν JANIS, massa & q.d.m.) e velocità shiftate',
          passed: p9Passed,
          metric: `⟨ν_U⟩=${meanNuU.toFixed(3)} (rif ${refNuU}), ⟨ν_Th⟩=${meanNuTh.toFixed(3)} (rif ${refNuTh}), v_L/v_H=${splitU2.speedRatioLOverH.toFixed(2)}`,
          detail: 'Campionamento stocastico ν∈{2,3} fedele a JANIS, A_L+A_H+ν=A* e velocità rallentate in modo uniforme',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P10: Atlante nucleare 3D: raggi fisici R=r0*A^(1/3), cluster Z+N, parità JANIS & inversioni quantistiche
      const countOk = ATLAS_NUCLIDES.length === 9;
      let geomErrMax = 0;
      let sigmaInvErrMax = 0;
      let clusterOk = true;
      let janisOk = true;

      for (let i = 0; i < ATLAS_NUCLIDES.length; i++) {
        const sp = ATLAS_NUCLIDES[i];
        if (sp.Z + sp.N !== sp.A_int) clusterOk = false;

        const expectedGeom = (Math.PI * sp.R_phys_fm * sp.R_phys_fm) / BARN_TO_FM2;
        geomErrMax = Math.max(geomErrMax, Math.abs(sp.sigma_geom_b - expectedGeom) / expectedGeom);

        if (sp.sigma_a_0_b > 0) {
          const rSig = crossSectionRadiusFm(sp.sigma_a_0_b);
          const areaBack = (Math.PI * rSig * rSig) / BARN_TO_FM2;
          sigmaInvErrMax = Math.max(sigmaInvErrMax, Math.abs(areaBack - sp.sigma_a_0_b) / sp.sigma_a_0_b);
        }

        const cluster = generateNucleonCluster(sp.Z, sp.N, sp.R_phys_fm, 20261201 + i * 97);
        const pCount = cluster.filter((c) => c.isProton).length;
        const nCount = cluster.filter((c) => !c.isProton).length;
        const maxR = cluster.reduce((acc, c) => Math.max(acc, Math.hypot(c.x, c.y, c.z)), 0);
        if (cluster.length !== sp.A_int || pCount !== sp.Z || nCount !== sp.N || maxR > sp.R_phys_fm + 1e-6) {
          clusterOk = false;
        }

        if (sp.id !== 'n') {
          const raw = NUCLEAR_DATA.nuclidi[sp.id];
          if (Math.abs(sp.sigma_s_b - raw.sigma_s_b) > 1e-12 || Math.abs(sp.sigma_c_0_b - raw.sigma_c_0_b) > 1e-12) {
            janisOk = false;
          }
        }
      }

      const b10 = ATLAS_NUCLIDE_MAP.B10;
      const o16 = ATLAS_NUCLIDE_MAP.O16;
      const u235 = ATLAS_NUCLIDE_MAP.U235;
      const u238 = ATLAS_NUCLIDE_MAP.U238;
      const transparentO16Ok = crossSectionRadiusFm(o16.sigma_a_0_b) < o16.R_phys_fm;
      const quantumInversionsOk =
        b10.R_phys_fm < u235.R_phys_fm &&
        b10.sigma_a_0_b > 5.0 * u235.sigma_a_0_b &&
        Math.abs(u235.R_phys_fm - u238.R_phys_fm) / u235.R_phys_fm < 0.01 &&
        u235.sigma_a_0_b > 200.0 * u238.sigma_a_0_b &&
        transparentO16Ok;

      const p10Passed =
        countOk &&
        clusterOk &&
        janisOk &&
        geomErrMax < 1e-12 &&
        sigmaInvErrMax < 1e-12 &&
        quantumInversionsOk;

      return [
        {
          id: 'P10',
          title: 'Atlante 3D Nuclei vs Sezioni d’Urto JANIS (raggi fm, cluster Z+N, area σ)',
          passed: p10Passed,
          metric: `9 specie, maxErr(σ)=${sigmaInvErrMax.toExponential(1)}, ¹⁰B/²³⁵U σ=${(b10.sigma_a_0_b / u235.sigma_a_0_b).toFixed(2)}× (R=${(b10.R_phys_fm / u235.R_phys_fm).toFixed(2)}×), r_σ(¹⁶O)=${crossSectionRadiusFm(o16.sigma_a_0_b).toFixed(3)}<${o16.R_phys_fm.toFixed(2)} fm`,
          detail: 'Cluster 3D esatti (Z protoni + N neutroni in R_phys), parità JANIS, r_σ(¹⁶O) < R e inversione quantistica ¹⁰B vs ²³⁵U vs ²³⁸U',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P11: Scale fisiche comuni (boro ppm, flusso assoluto, densita' fissile), ripartizione fughe H/D & stato sottocritico
      const b0 = mapBoronPpmToVisualFraction(0);
      const b10 = mapBoronPpmToVisualFraction(10);
      const b63 = mapBoronPpmToVisualFraction(62.9);
      const b96 = mapBoronPpmToVisualFraction(95.7);
      const b221 = mapBoronPpmToVisualFraction(221);
      const boronMonoOk = b0 === 0 && b0 < b10 && b10 < b63 && b63 < b96 && b96 < b221 && b221 < 1.0;

      const fTh12 = mapAbsoluteFluxToVisualIntensity(7.55e12);
      const fTh6 = mapAbsoluteFluxToVisualIntensity(1.97e13);
      const fU12 = mapAbsoluteFluxToVisualIntensity(2.90e13);
      const fUEol = mapAbsoluteFluxToVisualIntensity(4.31e13);
      const fluxMonoOk = fTh12 < fTh6 && fTh6 < fU12 && fU12 < fUEol;

      const nUEol = mapFissileDensityToVisualFraction(1.85e20);
      const nUBol = mapFissileDensityToVisualFraction(2.76e20);
      const nTh6 = mapFissileDensityToVisualFraction(4.14e20);
      const nTh12 = mapFissileDensityToVisualFraction(1.08e21);
      const fissMonoOk = nUEol < nUBol && nUBol < nTh6 && nTh6 < nTh12;

      const shFlat = computeDirectionalLeakageShares(0.45);
      const shOpt = computeDirectionalLeakageShares(HD_OPT_B2);
      const shTall = computeDirectionalLeakageShares(1.7);
      const leakShareOk =
        shFlat.axialShare > shFlat.radialShare &&
        Math.abs(shOpt.radialShare - 2 / 3) < 0.01 &&
        shTall.radialShare > shTall.axialShare;

      const visCrit = compute3DVisualState({
        fluxIntensity: fU12,
        boronFraction: b63,
        thermalDeltaRho: 0,
        breedingFraction: 0,
        realLeakageFraction: realLeak,
      });
      const visSub = compute3DVisualState({
        fluxIntensity: fU12,
        boronFraction: 0,
        thermalDeltaRho: 0,
        breedingFraction: 0,
        realLeakageFraction: realLeak,
        isSubcritical: true,
      });
      const subOk =
        visSub.neutronCount < visCrit.neutronCount &&
        visSub.fissionRateCount < visCrit.fissionRateCount;

      const p11Passed = boronMonoOk && fluxMonoOk && fissMonoOk && leakShareOk && subOk;

      return [
        {
          id: 'P11',
          title: 'Scale fisiche assolute 3D (¹⁰B ppm, Φ̄, N₁), direzionalità fughe H/D & sottocriticità',
          passed: p11Passed,
          metric: `¹⁰B=[${b10.toFixed(2)},${b63.toFixed(2)},${b96.toFixed(2)},${b221.toFixed(2)}], Φ=[${fTh12.toFixed(2)},${fU12.toFixed(2)},${fUEol.toFixed(2)}], radShare@opt=${shOpt.radialShare.toFixed(3)}`,
          detail: 'Ogni variazione parametrica (e, ρ₀, U vs Th, H/D, sottocriticità) produce risposta fisica monotona sulle particelle 3D già a t = 0',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P12: Dimensionamento completo JANIS per TUTTE le specie (Macro/Micro/Scarti/Breeding/Neutrone) & P, V, T dinamici
      const rU = computeCoreSpeciesVisualRadii('U_Pu');
      const rTh = computeCoreSpeciesVisualRadii('Th_U');

      const orderUOk =
        rU.rPoisonXe135 > rU.rBoron &&
        rU.rBoron > rU.rBreeding &&
        rU.rBreeding > rU.rFissile &&
        rU.rFissile > rU.rWaterMol &&
        rU.rWaterMol > rU.rHydrogen &&
        rU.rHydrogen > rU.rFertile &&
        rU.rFertile > rU.rOxygen &&
        rU.rOxygen > rU.rNeutron &&
        SIGMA_GEOM_NEUTRON_B > 0;

      const orderThOk =
        rTh.rPoisonXe135 > rTh.rBoron &&
        rTh.rBoron > rTh.rFissile &&
        Math.abs(rTh.rFissile - rTh.rBreeding) < 1e-12 &&
        rTh.rFissile > rTh.rWaterMol &&
        rTh.rWaterMol > rTh.rHydrogen &&
        rTh.rHydrogen > rTh.rFertile &&
        rTh.rFertile > rTh.rOxygen &&
        rTh.rOxygen > rTh.rNeutron;

      // Controllo su tutte le coppie di prodotti di fissione (U & Th, nu=2,3)
      let fragsOk = true;
      const fragRng = createDeterministicRng(20261215);
      for (const cyc of ['U_Pu', 'Th_U'] as const) {
        const rCyc = cyc === 'U_Pu' ? rU : rTh;
        for (const nuVal of [2, 3] as const) {
          for (let k = 0; k < 8; k++) {
            const sp = computeAsymmetricFissionSplit(cyc, nuVal, fragRng);
            const lightOk = sp.lightSceneR > rCyc.rNeutron && sp.lightSceneR < rCyc.rBoron;
            const heavyOk = sp.isPoisonHeavy
              ? sp.heavySceneR > rCyc.rBoron
              : sp.heavySceneR > rCyc.rNeutron && sp.heavySceneR < rCyc.rBoron;
            if (!lightOk || !heavyOk) fragsOk = false;
          }
        }
      }

      // Parametri impianto P, V, T liberi
      const customCore = buildCoreParameters({ P_th_MW: 4500, customVolumeM3: 20.0, dT_C: 15.0 });
      const customScale = computeCylinderScale(HD_OPT_B2, 20.0 / NOMINAL_VOLUME_M3);
      const nomScale = computeCylinderScale(HD_OPT_B2, 1.0);
      const volScaleErr = Math.abs(customScale.relativeVolume / nomScale.relativeVolume - 20.0 / NOMINAL_VOLUME_M3);
      const corePvtOk =
        Math.abs(customCore.V_m3 - 20.0) < 1e-9 &&
        Math.abs(customCore.T_op_C - 315.0) < 1e-9 &&
        customCore.rho_H2O_g_cm3 < NOMINAL_RHO_H2O &&
        volScaleErr < 1e-12;

      const visLowPd = compute3DVisualState({
        fluxIntensity: 1.0,
        boronFraction: 0.5,
        thermalDeltaRho: 0,
        breedingFraction: 0,
        realLeakageFraction: realLeak,
        powerDensityFactor: 0.5,
      });
      const visHighPd = compute3DVisualState({
        fluxIntensity: 1.0,
        boronFraction: 0.5,
        thermalDeltaRho: 0,
        breedingFraction: 0,
        realLeakageFraction: realLeak,
        powerDensityFactor: 4500 / 20.0 / (NOMINAL_POWER_MW / NOMINAL_VOLUME_M3),
      });
      const pdVisOk = visLowPd.fissionRateCount < visHighPd.fissionRateCount;

      const mLowE = computeMicroCellVisualState({
        theta: 10,
        resonanceMode: 'janis_inf',
        cycle: 'U_Pu',
        thermalDeltaRho: 0,
        enrichment: 0.05,
        waterDensityRatio: 1.05,
        powerDensityFactor: 0.6,
      });
      const mHighE = computeMicroCellVisualState({
        theta: 10,
        resonanceMode: 'janis_inf',
        cycle: 'U_Pu',
        thermalDeltaRho: 0,
        enrichment: 0.20,
        waterDensityRatio: 0.85,
        powerDensityFactor: 1.8,
      });
      const microDynOk =
        mLowE.activeFissile < mHighE.activeFissile &&
        mLowE.activeH2O > mHighE.activeH2O &&
        mLowE.activeNeutrons < mHighE.activeNeutrons;

      const customBase = buildCoreParameters({ P_th_MW: 3000, customVolumeM3: 20.0, dT_C: -20.0 });
      const customPert = simulateThermalPerturbation(customBase, 'U_Pu', 0.12, pts.theta_1, 'janis_inf', 20.0);
      const pertPreservesOk =
        Math.abs(customBase.V_m3 - 20.0) < 1e-9 &&
        Math.abs(customPert.rho_H2O_after - NOMINAL_RHO_H2O) < 1e-9;

      const p12Passed = orderUOk && orderThOk && fragsOk && corePvtOk && pdVisOk && microDynOk && pertPreservesOk;

      return [
        {
          id: 'P12',
          title: 'Ordinamento JANIS completo (¹⁰B > ²³⁹Pu > ²³⁵U > H₂O > ¹H > ²³⁸U > ¹⁶O > n) & Impianto P, V, T',
          passed: p12Passed,
          metric: `r(¹⁰B)=${rU.rBoron.toFixed(4)} > r(²³⁹Pu)=${rU.rBreeding.toFixed(4)} > r(²³⁵U)=${rU.rFissile.toFixed(4)} > r(n)=${rU.rNeutron.toFixed(4)}, fisP/V=${visLowPd.fissionRateCount}→${visHighPd.fissionRateCount}`,
          detail: 'Tutte le specie (Macro, Micro, Scarti, Breeding Pu-239/U-233, Neutrone) scalano da JANIS e rispondono dinamicamente a P, V, T ed e',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P13: Cinetica energia/velocità neutronica E -> v = sqrt(2E/m_n) & unicità cromatica specie 3D
      const vFast = neutronSpeedKmSFromEnergyEv(NEUTRON_FAST_ENERGY_EV);
      const vTherm = neutronSpeedKmSFromEnergyEv(NEUTRON_THERMAL_ENERGY_EV);
      const eStep1 = computeNeutronEnergyAfterFastStep(NEUTRON_FAST_ENERGY_EV, 0.67, 2);
      const eStep2 = computeNeutronEnergyAfterFastStep(eStep1, 0.55, 1);
      const eStep3 = computeNeutronEnergyAfterFastStep(eStep2, 0.72, 0);

      const speedRangeOk =
        vFast >= 19500 &&
        vFast <= 19620 &&
        vTherm >= 3.05 &&
        vTherm <= 3.10;
      const energyMonotoneOk =
        eStep1 < NEUTRON_FAST_ENERGY_EV &&
        eStep2 < eStep1 &&
        eStep2 > NEUTRON_THERMAL_ENERGY_EV &&
        Math.abs(eStep3 - NEUTRON_THERMAL_ENERGY_EV) < 1e-12;

      const mainColors = [
        PARTICLE_PALETTE.oxygen16,
        PARTICLE_PALETTE.hydrogen1,
        PARTICLE_PALETTE.uranium235,
        PARTICLE_PALETTE.uranium238,
        PARTICLE_PALETTE.uranium233,
        PARTICLE_PALETTE.thorium232,
        PARTICLE_PALETTE.boron10,
        PARTICLE_PALETTE.plutonium239,
        PARTICLE_PALETTE.neutronFast,
        PARTICLE_PALETTE.neutronThermal,
        PARTICLE_PALETTE.neutronLeak,
        PARTICLE_PALETTE.fissionHeavy,
        PARTICLE_PALETTE.fissionLight,
        PARTICLE_PALETTE.poisonXe135,
      ].map((c) => c.toLowerCase());
      const uniqueColorsOk = new Set(mainColors).size === mainColors.length;

      const paletteParityOk =
        ATLAS_NUCLIDES.every((nSpec) => nSpec.accentHex === NUCLIDE_COLORS[nSpec.id]) &&
        ATLAS_NUCLIDE_MAP.n.accentHex === SPECIES_COLORS_3D.neutronFast &&
        ATLAS_NUCLIDE_MAP.H1.accentHex === SPECIES_COLORS_3D.hydrogen &&
        ATLAS_NUCLIDE_MAP.O16.accentHex === SPECIES_COLORS_3D.oxygen &&
        ATLAS_NUCLIDE_MAP.B10.accentHex === SPECIES_COLORS_3D.boron10 &&
        ATLAS_NUCLIDE_MAP.U235.accentHex === SPECIES_COLORS_3D.uranium235 &&
        ATLAS_NUCLIDE_MAP.U238.accentHex === SPECIES_COLORS_3D.uranium238 &&
        ATLAS_NUCLIDE_MAP.U233.accentHex === SPECIES_COLORS_3D.uranium233 &&
        ATLAS_NUCLIDE_MAP.Th232.accentHex === SPECIES_COLORS_3D.thorium232 &&
        ATLAS_NUCLIDE_MAP.Pu239.accentHex === SPECIES_COLORS_3D.plutonium239;

      const p13Passed = speedRangeOk && energyMonotoneOk && uniqueColorsOk && paletteParityOk;
      return [
        {
          id: 'P13',
          title: 'Cinetica neutronica E ↔ v (2 MeV → 0.049 eV) & palette unica condivisa',
          passed: p13Passed,
          metric: `v(2MeV)=${vFast.toFixed(0)} km/s, v(th)=${vTherm.toFixed(2)} km/s, colori=${new Set(mainColors).size}/${mainColors.length}, parity=${paletteParityOk}`,
          detail: 'Relazione fisica v = √(2E/m_n), rallentamento monotono su ¹H fino a 300 °C e Single Source of Truth cromatica tra Reattore 3D e Atlante',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P14: Trasporto macroscopico 3D derivato direttamente da Sigma_x / Sigma_t (reactorEngine + JANIS)
      const ptsTh = solveThetaOperatingPoints(core, xs, 'Th_U', 0.12, KT, 'janis_inf')!;
      const simThBol = runBurnupAndPoison(core, xs, 'Th_U', 0.12, ptsTh.theta_1, 'janis_inf', false, 1.0, 2000);

      const tUBol = computeMacroTransportParams({
        cycle: 'U_Pu',
        theta: pts.theta_1,
        enrichment: 0.12,
        boronPpm: burnup.N_V_0_ppm_mass,
        fissileRemaining: 1.0,
        waterDensityRatio: 1.0,
      });
      const tUEol = computeMacroTransportParams({
        cycle: 'U_Pu',
        theta: pts.theta_1,
        enrichment: 0.12,
        boronPpm: 0.0,
        fissileRemaining: 0.65,
        waterDensityRatio: 1.0,
      });
      const tThBol = computeMacroTransportParams({
        cycle: 'Th_U',
        theta: ptsTh.theta_1,
        enrichment: 0.12,
        boronPpm: simThBol.N_V_0_ppm_mass,
        fissileRemaining: 1.0,
        waterDensityRatio: 1.0,
      });
      const tHot = computeMacroTransportParams({
        cycle: 'U_Pu',
        theta: pts.theta_1,
        enrichment: 0.12,
        boronPpm: burnup.N_V_0_ppm_mass,
        fissileRemaining: 1.0,
        waterDensityRatio: 0.94,
      });

      const normOk = [tUBol, tUEol, tThBol, tHot].every((tr) => {
        const sum = tr.pScatter + tr.pFission + tr.pCapture + tr.pBoron;
        return (
          Math.abs(sum - 1.0) < 1e-12 &&
          tr.pScatter > 0 &&
          tr.pFission > 0 &&
          tr.pCapture > 0 &&
          tr.pBoron >= 0
        );
      });

      const mfpRatioExactOk = [tUBol, tUEol, tThBol, tHot].every((tr) => {
        const realRatio = tr.lambdaFastCm / tr.lambdaThermalCm;
        const visRatio = tr.mfpFast / tr.mfpThermal;
        return tr.lambdaFastCm > 3.0 * tr.lambdaThermalCm && Math.abs(visRatio - realRatio) < 1e-9;
      });

      const cycleDiffOk =
        tUBol.pScatter > tThBol.pScatter &&
        tThBol.pFission > tUBol.pFission &&
        tUBol.lambdaThermalCm > tThBol.lambdaThermalCm;

      const uBoronAbsShare = tUBol.pBoron / (tUBol.pFission + tUBol.pCapture + tUBol.pBoron);
      const thBoronAbsShare = tThBol.pBoron / (tThBol.pFission + tThBol.pCapture + tThBol.pBoron);
      const boronOk =
        tUEol.pBoron === 0 &&
        tUBol.pBoron > 0 &&
        Math.abs(uBoronAbsShare - 0.05) < 0.002 &&
        Math.abs(thBoronAbsShare - 0.05) < 0.002;

      const thermalScalingOk =
        tHot.lambdaFastCm > tUBol.lambdaFastCm && tHot.thermalSpeedFactor > 1.0;

      const p14Passed = normOk && mfpRatioExactOk && cycleDiffOk && boronOk && thermalScalingOk;
      return [
        {
          id: 'P14',
          title: 'Trasporto macroscopico JANIS (Σx/Σt, λfast/λth esatto & dipendenza U vs Th / B10 / T)',
          passed: p14Passed,
          metric: `U: Psc=${(tUBol.pScatter * 100).toFixed(1)}%, Pf=${(tUBol.pFission * 100).toFixed(1)}%, λ=${tUBol.lambdaThermalCm.toFixed(2)}/${tUBol.lambdaFastCm.toFixed(2)}cm (${(tUBol.lambdaFastCm / tUBol.lambdaThermalCm).toFixed(2)}×) | Th: Psc=${(tThBol.pScatter * 100).toFixed(1)}%, Pf=${(tThBol.pFission * 100).toFixed(1)}%, λ=${tThBol.lambdaThermalCm.toFixed(2)}/${tThBol.lambdaFastCm.toFixed(2)}cm`,
          detail: 'Zero probabilità hardcoded: ogni canale d’urto termico e rapporto λ_fast/λ_th deriva dalle Σ macroscopiche JANIS',
        },
      ];
    })(),
    ...((): Physics3DCheck[] => {
      // P15: Fattori di picco cilindro (J0*cos), burnup specifico GWd/tHM & cinetica puntiforme Inhour (beta_eff U vs Th)
      const peakFactorsOk =
        Math.abs(F_RADIAL_CYL - 2.3161) < 0.001 &&
        Math.abs(F_AXIAL_CYL - Math.PI / 2) < 1e-12 &&
        Math.abs(F_TOTAL_CYL - F_RADIAL_CYL * F_AXIAL_CYL) < 1e-12 &&
        Math.abs(core.power_density_avg_MW_m3 - 3000 / core.V_m3) < 1e-9 &&
        Math.abs(core.power_density_peak_MW_m3 - F_TOTAL_CYL * core.power_density_avg_MW_m3) < 1e-9;

      const burnupMetricsOk =
        Math.abs(burnup.discharge_burnup_GWd_per_tHM - burnup.energy_produced_MWd / burnup.m_tot_0_kg) < 1e-12 &&
        Math.abs(burnup.specific_power_MW_per_tHM - (core.P_th_MW * 1000) / burnup.m_tot_0_kg) < 1e-12 &&
        burnup.discharge_burnup_GWd_per_tHM > 30 &&
        burnup.discharge_burnup_GWd_per_tHM < 33;

      const kinU0 = solvePointKineticsStep('U_Pu', 0);
      const kinTh0 = solvePointKineticsStep('Th_U', 0);
      const zeroSteadyOk =
        kinU0.series.every((pt) => Math.abs(pt.power_ratio - 1.0) < 1e-12) &&
        kinTh0.series.every((pt) => Math.abs(pt.power_ratio - 1.0) < 1e-12);

      const kinU300 = solvePointKineticsStep('U_Pu', 300);
      const kinTh300 = solvePointKineticsStep('Th_U', 300);
      const promptDiffOk =
        !kinU300.isPromptCritical &&
        kinU300.dollars < 0.5 &&
        kinU300.series[kinU300.series.length - 1].power_ratio > 1.0 &&
        kinU300.series[kinU300.series.length - 1].power_ratio < 5.0 &&
        kinTh300.isPromptCritical &&
        kinTh300.dollars > 1.0 &&
        kinTh300.series[kinTh300.series.length - 1].power_ratio > 100;

      const p15Passed = peakFactorsOk && burnupMetricsOk && zeroSteadyOk && promptDiffOk;
      return [
        {
          id: 'P15',
          title: 'Fattori di picco (Fq=3.64), burnup GWd/tHM & cinetica puntiforme Inhour (β_eff U vs Th)',
          passed: p15Passed,
          metric: `Fq=${F_TOTAL_CYL.toFixed(2)}, q̄'''=${core.power_density_avg_MW_m3.toFixed(1)}→q'''max=${core.power_density_peak_MW_m3.toFixed(1)} MW/m³, BU=${burnup.discharge_burnup_GWd_per_tHM.toFixed(1)} GWd/tHM | +300 pcm: U=${kinU300.dollars.toFixed(2)}$ vs Th=${kinTh300.dollars.toFixed(2)}$ (pronta)`,
          detail: 'Costanti analitiche J0·cos, metriche industriali GWd/tHM & MW/tHM e divergenza pronta di ²³³U (+300 pcm > 260 pcm)',
        },
      ];
    })(),
  ];
}

const checks = run3DChecks();
const allPassed = checks.every((c) => c.passed);

const report = {
  generated_at: new Date().toISOString(),
  all_passed: allPassed,
  checks,
};

fs.writeFileSync(path.join(DATA_DIR, 'physics3d_verification_report.json'), JSON.stringify(report, null, 2), 'utf8');

const verbose = process.argv.includes('--verbose');
const passCount = checks.filter((c) => c.passed).length;
if (allPassed && !verbose) {
  console.log(`PASS P1-P${checks.length} (${passCount}/${checks.length})`);
} else {
  console.log(`3D PHYSICS ${allPassed ? 'PASS' : 'FAIL'} (${passCount}/${checks.length})`);
  for (const c of checks) {
    if (!c.passed || verbose) {
      console.log(`  [${c.passed ? 'PASS' : 'FAIL'}] ${c.id} - ${c.title}: ${c.metric}`);
    }
  }
}

if (!allPassed) {
  process.exit(1);
}
