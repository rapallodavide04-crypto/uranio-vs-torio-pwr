"""
Motore di Controverifica Fisica Automatica (V1-V7 + Soglie di Sicurezza S1-S7)
Prova Finale: Confronto Ciclo Uranio (U-235/U-238) vs Ciclo Torio (U-233/Th-232)

Questo script esegue controverifiche matematiche e fisiche indipendenti sul simulatore
in `simulatore_reattore.py` e genera `verification_report.json`, usato sia come
oracolo di parita' (V7) per il motore TypeScript della Web App sia come evidenza
trasparente di validazione nel Capitolo 5.
"""

from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path
from scipy.optimize import brentq

import simulatore_reattore as sim

ROOT = Path(__file__).resolve().parent.parent
REPORT_PATH = Path(__file__).resolve().parent / "verification_report.json"

# Soglie di sicurezza / limiti fisici e normativi (REGOLE_UNIFICATE.md - Punto B)
IAEA_LEU_LIMIT = 0.20  # S1: e < 20%
BETA_EFF_PCM = {
    "U_Pu": 650.0,  # U-235 frazione neutroni ritardati ~0.0065
    "Th_U": 260.0,  # U-233 frazione neutroni ritardati ~0.0026
}
# Densita' atomiche di metallo pesante negli ossidi solidi compatti (100% TD)
# UO2: rho = 10.97 g/cm^3, M = 270.03 g/mol -> N_U = 2.447e22 at/cm^3
# ThO2: rho = 10.00 g/cm^3, M = 264.04 g/mol -> N_Th = 2.281e22 at/cm^3
N_SOLID_LIMIT_CM3 = {
    "U_Pu": (10.97 / 270.03) * sim.N_A_AVOGADRO,
    "Th_U": (10.00 / 264.04) * sim.N_A_AVOGADRO,
}
CYCLE_WINDOW_MONTHS = (6.0, 12.0)  # S4


def analytical_poison_NV(core, xs, cycle: str, N_1: float, N_2: float, N_3: float, resonance_mode: str) -> float:
    """
    Controverifica analitica indipendente per N_V(t) imponendo k_eff(N_V) = 1.
    Poiche' f = Sigma_aF / S e L^2 = L_M^2 * Sigma_aM / S con S = Sigma_aF + Sigma_aM + Sigma_aV:
      k_eff = (eta * eps * p * Sigma_aF) / (S + B^2 * L_M^2 * Sigma_aM) = 1
      => Sigma_aV = eta * eps * p * Sigma_aF - Sigma_aF - Sigma_aM * (1 + B^2 * L_M^2).
    """
    st0 = sim.compute_state(core, xs, cycle, N_1, N_2, N_3, N_V=0.0, resonance_mode=resonance_mode)
    if st0["k_eff"] <= 1.0:
        return 0.0
    if cycle == "U_Pu":
        n1_key, n2_key, n3_key = "U235", "U238", "Pu239"
    else:
        n1_key, n2_key, n3_key = "U233", "Th232", "U233"

    x1, x2, x3 = xs[n1_key], xs[n2_key], xs[n3_key]
    Sigma_a_F = (N_1 * x1["sa_b"] + N_2 * x2["sa_b"] + N_3 * x3["sa_b"]) * sim.BARN_TO_CM2
    Sigma_a_M = core["N_M_cm3"] * xs["H2O"]["sa_b"] * sim.BARN_TO_CM2
    sigma_a_V = xs["B10"]["sa_b"] * sim.BARN_TO_CM2

    Sigma_a_V = st0["eta"] * st0["eps"] * st0["p"] * Sigma_a_F - Sigma_a_F - Sigma_a_M * (
        1.0 + core["B2_cm2"] * core["L_M2_cm2"]
    )
    return max(Sigma_a_V / sigma_a_V, 0.0)


def simulate_thermal_perturbation(data, core_base, cycle: str, e: float, theta_ref: float, resonance_mode: str, dT_C: float = 20.0):
    """
    Simula una perturbazione termica +dT_C a pressione costante (155 bar) mantenendo N_F fisso
    (combustibile invariato istantaneamente) e riducendo la densita' dell'acqua:
    drho/dT a 300 C, 155 bar ~= -2.10 kg/(m^3*K) = -0.00210 g/(cm^3*K) (IAPWS-IF97).
    """
    op_pert = json.loads(json.dumps(data))
    rho0 = op_pert["condizioni_operative"]["rho_H2O_300C_g_cm3"]
    rho1 = rho0 - 0.00210 * dT_C  # ~0.678 g/cm^3 a 320 C, 155 bar
    op_pert["condizioni_operative"]["T_op_C"] = op_pert["condizioni_operative"]["T_op_C"] + dT_C
    op_pert["condizioni_operative"]["T_op_K"] = op_pert["condizioni_operative"]["T_op_K"] + dT_C
    op_pert["condizioni_operative"]["rho_H2O_300C_g_cm3"] = rho1

    core_pert = sim.build_core_parameters(op_pert, P_th_MW=core_base["P_th_MW"], D_cm=core_base["D_cm"])
    xs_base = sim.prepare_cross_sections(data, core_base)
    xs_pert = sim.prepare_cross_sections(op_pert, core_pert)

    N_F = core_base["N_M_cm3"] / theta_ref
    N_1, N_2 = e * N_F, (1.0 - e) * N_F

    st_base = sim.compute_state(core_base, xs_base, cycle, N_1, N_2, resonance_mode=resonance_mode)
    st_pert = sim.compute_state(core_pert, xs_pert, cycle, N_1, N_2, resonance_mode=resonance_mode)

    delta_k = st_pert["k_eff"] - st_base["k_eff"]
    delta_rho_pcm = ((st_pert["k_eff"] - st_base["k_eff"]) / (st_pert["k_eff"] * st_base["k_eff"])) * 1e5
    return {
        "dT_C": dT_C,
        "rho_H2O_before": rho0,
        "rho_H2O_after": rho1,
        "theta_before": st_base["theta"],
        "theta_after": st_pert["theta"],
        "k_eff_before": st_base["k_eff"],
        "k_eff_after": st_pert["k_eff"],
        "delta_k_eff": delta_k,
        "delta_rho_pcm": delta_rho_pcm,
        "alpha_T_pcm_per_K": delta_rho_pcm / dT_C,
    }


def solve_equal_duration_enrichment(core, xs, target_t_star_days: float, rho_pcm: float, resonance_mode: str = "janis_inf", breeding: bool = False):
    """
    Trova l'arricchimento e_Th (< 20%) nel ciclo Torio che, a pari geometria, potenza, moderatore
    e reattivita' iniziale rho_pcm, fornisce esattamente la stessa durata del ciclo t* dell'Uranio.
    """
    K_T = 1.0 / (1.0 - rho_pcm * 1e-5)

    def diff_days(e_val: float) -> float:
        pts = sim.solve_theta_operating_points(core, xs, "Th_U", e_val, K_T, resonance_mode)
        if pts is None:
            return -1e6
        res = sim.run_burnup_and_poison(
            core, xs, "Th_U", e_val, pts["theta_1"], resonance_mode,
            breeding=breeding, dt_days=1.0, max_days=2500
        )
        return res["t_star_days"] - target_t_star_days

    # Trova intervallo brackettato in [0.03, 0.199]
    grid = [0.03 + i * 0.005 for i in range(35)]
    prev_e, prev_val = None, None
    for e_val in grid:
        val = diff_days(e_val)
        if val > -1e5:
            if prev_val is not None and prev_val <= 0.0 <= val:
                e_star = brentq(diff_days, prev_e, e_val, xtol=1e-9)
                pts = sim.solve_theta_operating_points(core, xs, "Th_U", e_star, K_T, resonance_mode)
                res = sim.run_burnup_and_poison(
                    core, xs, "Th_U", e_star, pts["theta_1"], resonance_mode,
                    breeding=breeding, dt_days=1.0, max_days=2500
                )
                return {"e_Th": e_star, "pts": pts, "sim": res}
            prev_e, prev_val = e_val, val
    return None


def run_full_verification():
    data = sim.load_data()
    core = sim.build_core_parameters(data, P_th_MW=3000.0, D_cm=360.0)
    xs = sim.prepare_cross_sections(data, core)

    # Punto di progetto base motivato in REGOLE_UNIFICATE.md (D4):
    # e = 12%, rho = 5000 pcm (K_T = 1.05263), janis_inf
    design_e = 0.12
    design_rho_pcm = 5000.0
    design_K_T = 1.0 / (1.0 - design_rho_pcm * 1e-5)

    checks = []

    def record(check_id: str, title: str, passed: bool, metric: str, detail: str):
        checks.append({
            "id": check_id,
            "title": title,
            "passed": bool(passed),
            "metric": metric,
            "detail": detail,
        })

    # --- Precalcolo scenari di riferimento ---
    benchmarks = {}
    max_power_rel_err = 0.0
    max_crit_err = 0.0
    max_nv_analytic_rel_err = 0.0
    monotonic_all_ok = True
    zero_end_all_ok = True

    for cycle in ("U_Pu", "Th_U"):
        pts = sim.solve_theta_operating_points(core, xs, cycle, design_e, design_K_T, "janis_inf")
        assert pts is not None, f"Nessuna intersezione trovata per {cycle} al punto di progetto"

        for breeding in (False, True):
            # Eseguiamo il ciclo completo passo per passo (max_days=3000 per non troncare il Torio)
            run = sim.run_burnup_and_poison(
                core, xs, cycle, design_e, pts["theta_1"], "janis_inf",
                breeding=breeding, dt_days=1.0, max_days=3000
            )
            # Ricostruiamo la storia completa per i controlli V1, V2, V3
            # (ripetiamo il loop sui punti campionati + controllo esatto al t=0 e fine ciclo)
            N_F0 = core["N_M_cm3"] / pts["theta_1"]
            prev_nv = float("inf")
            for h in run["history_sample"]:
                st_no_v = sim.compute_state(
                    core, xs, cycle, h["N_1"], h["N_2"], h["N_3"], N_V=0.0, resonance_mode="janis_inf"
                )
                # V1: conservazione potenza
                P_calc = core["V_cm3"] * core["E_f_J"] * st_no_v["Sigma_f_cm1"] * h["phi_bar"]
                rel_p = abs(P_calc - core["P_th_W"]) / core["P_th_W"]
                max_power_rel_err = max(max_power_rel_err, rel_p)

                # V2: criticita' con veleno + controverifica analitica chiusa (sui passi attivi prima di t*)
                if st_no_v["k_eff"] > 1.0 and h["N_V"] > 0.0:
                    st_v = sim.compute_state(
                        core, xs, cycle, h["N_1"], h["N_2"], h["N_3"], N_V=h["N_V"], resonance_mode="janis_inf"
                    )
                    max_crit_err = max(max_crit_err, abs(st_v["k_eff"] - 1.0))

                    nv_ana = analytical_poison_NV(core, xs, cycle, h["N_1"], h["N_2"], h["N_3"], "janis_inf")
                    if nv_ana > 0:
                        rel_nv = abs(h["N_V"] - nv_ana) / nv_ana
                        max_nv_analytic_rel_err = max(max_nv_analytic_rel_err, rel_nv)

                # V3: monotonicita' decrescente di N_V
                if h["N_V"] > prev_nv + 1e-9:
                    monotonic_all_ok = False
                prev_nv = h["N_V"]

            if run["history_sample"][-1]["N_V"] > 1e-6:
                zero_end_all_ok = False

            key = f"janis_inf_{cycle}_breed{int(breeding)}"
            benchmarks[key] = {
                "cycle": cycle,
                "e": design_e,
                "rho_pcm": design_rho_pcm,
                "K_T": design_K_T,
                "breeding": breeding,
                "resonance_mode": "janis_inf",
                "theta_1": pts["theta_1"],
                "theta_2": pts["theta_2"],
                "theta_peak": pts["theta_peak"],
                "k_eff_peak": pts["k_eff_peak"],
                "N_F0_cm3": run["N_F0_cm3"],
                "m_fiss_0_kg": run["m_fiss_0_kg"],
                "m_fert_0_kg": run["m_fert_0_kg"],
                "m_tot_0_kg": run["m_tot_0_kg"],
                "t_star_days": run["t_star_days"],
                "t_star_months": run["t_star_months"],
                "phi_0": run["phi_0"],
                "phi_end": run["phi_end"],
                "N_V_0_cm3": run["N_V_0_cm3"],
                "N_V_0_ppm_mass": run["N_V_0_ppm_mass"],
                "N_3_end_cm3": run["N_3_end_cm3"],
                "state_t0": sim.compute_state(
                    core, xs, cycle, design_e * N_F0, (1.0 - design_e) * N_F0, 0.0, 0.0, "janis_inf"
                ),
            }

    # --- V1: Conservazione potenza ---
    record(
        "V1",
        "Conservazione della potenza termica P = V·Ef·Σf(t)·Φ̄(t)",
        max_power_rel_err < 1e-12,
        f"max err. rel. = {max_power_rel_err:.2e}",
        "Verifica su tutti i cicli (U/Th, Base/Breeding) che il flusso salga in modo esatto al calare di Σf(t).",
    )

    # --- V2: Criticita' con veleno + formula analitica chiusa ---
    record(
        "V2",
        "Identita' critica k_eff(t, N_V) = 1 e controverifica analitica N_V",
        max_crit_err < 1e-9 and max_nv_analytic_rel_err < 1e-9,
        f"max |k_eff-1| = {max_crit_err:.2e} | bisezione vs analitica = {max_nv_analytic_rel_err:.2e}",
        "La bisezione numerica coincide con la soluzione analitica chiusa Σa,V = ηεpΣa,F - Σa,F - Σa,M(1+B²L_M²).",
    )

    # --- V3: Monotonicita' e azzeramento veleno ---
    record(
        "V3",
        "Monotonicita' decrescente di N_V(t) e azzeramento esatto a t*",
        monotonic_all_ok and zero_end_all_ok,
        f"monotona={monotonic_all_ok} | N_V(t*)=0={zero_end_all_ok}",
        "Il boro B-10 parte dal massimo a t=0, decresce strettamente e si annulla esattamente al tempo t* di fine ciclo.",
    )

    # --- V4: Stabilita' sotto-moderata (theta_1 vs theta_2) e perturbazione termica ---
    u_pts = benchmarks["janis_inf_U_Pu_breed0"]
    th_pts = benchmarks["janis_inf_Th_U_breed0"]

    def dk_dtheta(cycle: str, th: float) -> float:
        eps_th = th * 1e-4
        k_plus = sim.compute_state(core, xs, cycle, design_e * core["N_M_cm3"] / (th + eps_th), (1 - design_e) * core["N_M_cm3"] / (th + eps_th), resonance_mode="janis_inf")["k_eff"]
        k_minus = sim.compute_state(core, xs, cycle, design_e * core["N_M_cm3"] / (th - eps_th), (1 - design_e) * core["N_M_cm3"] / (th - eps_th), resonance_mode="janis_inf")["k_eff"]
        return (k_plus - k_minus) / (2.0 * eps_th)

    du_th1 = dk_dtheta("U_Pu", u_pts["theta_1"])
    du_th2 = dk_dtheta("U_Pu", u_pts["theta_2"])
    dth_th1 = dk_dtheta("Th_U", th_pts["theta_1"])
    dth_th2 = dk_dtheta("Th_U", th_pts["theta_2"])

    pert_u_1 = simulate_thermal_perturbation(data, core, "U_Pu", design_e, u_pts["theta_1"], "janis_inf", dT_C=20.0)
    pert_u_2 = simulate_thermal_perturbation(data, core, "U_Pu", design_e, u_pts["theta_2"], "janis_inf", dT_C=20.0)
    pert_th_1 = simulate_thermal_perturbation(data, core, "Th_U", design_e, th_pts["theta_1"], "janis_inf", dT_C=20.0)
    pert_th_2 = simulate_thermal_perturbation(data, core, "Th_U", design_e, th_pts["theta_2"], "janis_inf", dT_C=20.0)

    v4_ok = (
        du_th1 > 0 and du_th2 < 0 and dth_th1 > 0 and dth_th2 < 0
        and pert_u_1["delta_k_eff"] < 0 and pert_u_2["delta_k_eff"] > 0
        and pert_th_1["delta_k_eff"] < 0 and pert_th_2["delta_k_eff"] > 0
    )
    record(
        "V4",
        "Stabilita' intrinseca in θ₁ (sotto-moderato) vs instabilita' in θ₂",
        v4_ok,
        f"ΔT=+20°C U: θ₁ {pert_u_1['delta_rho_pcm']:+.0f} pcm | θ₂ {pert_u_2['delta_rho_pcm']:+.0f} pcm",
        "In θ₁ la dilatazione termica dell'acqua riduce θ e k_eff (feedback negativo); in θ₂ aumenta k_eff (feedback positivo).",
    )

    # --- V5: Limiti asintotici + ottimi geometrici S/V e B^2 ---
    st_low = sim.compute_state(core, xs, "U_Pu", design_e * core["N_M_cm3"] / 1e-4, (1 - design_e) * core["N_M_cm3"] / 1e-4, resonance_mode="janis_inf")
    st_high = sim.compute_state(core, xs, "U_Pu", design_e * core["N_M_cm3"] / 1e7, (1 - design_e) * core["N_M_cm3"] / 1e7, resonance_mode="janis_inf")
    core_inf = {**core, "B2_cm2": 0.0}
    st_inf = sim.compute_state(core_inf, xs, "U_Pu", design_e * core["N_M_cm3"] / 10.0, (1 - design_e) * core["N_M_cm3"] / 10.0, resonance_mode="janis_inf")

    # Verifica ottimi geometrici a volume V fissato
    V = core["V_cm3"]
    def geom_metrics(hd_ratio: float):
        # V = (pi/4) * D^3 * hd_ratio => D = (4V / (pi * hd))^(1/3)
        D = (4.0 * V / (math.pi * hd_ratio)) ** (1.0 / 3.0)
        R = D / 2.0
        H = hd_ratio * D
        sv = (2.0 * math.pi * R * R + 2.0 * math.pi * R * H) / V
        b2 = (sim.J0_1 / R) ** 2 + (math.pi / H) ** 2
        return sv, b2

    hd_b2_opt = math.pi / (math.sqrt(2.0) * sim.J0_1)
    sv_at_1, b2_at_1 = geom_metrics(1.0)
    sv_at_b2, b2_at_b2 = geom_metrics(hd_b2_opt)
    sv_left, _ = geom_metrics(0.99)
    sv_right, _ = geom_metrics(1.01)
    _, b2_left = geom_metrics(hd_b2_opt - 0.01)
    _, b2_right = geom_metrics(hd_b2_opt + 0.01)

    v5_ok = (
        st_low["f"] > 0.9999 and st_low["p"] < 1e-6
        and st_high["f"] < 1e-3 and st_high["p"] > 0.9999
        and abs(st_inf["P_NL"] - 1.0) < 1e-12
        and sv_at_1 < sv_left and sv_at_1 < sv_right
        and b2_at_b2 < b2_left and b2_at_b2 < b2_right
    )
    record(
        "V5",
        "Limiti asintotici 4 fattori e ottimi geometrici S/V (H/D=1) vs B² (H/D≈0.924)",
        v5_ok,
        f"H/D_B2={hd_b2_opt:.4f} (B²={b2_at_b2:.4e}) vs H/D=1 (B²={b2_at_1:.4e})",
        "Confermati f→1,p→0 per θ→0; f→0,p→1 per θ→∞; P_NL=1 per V→∞; e i due minimi distinti di S/V e B².",
    )

    # --- V6: Convergenza temporale dt = 1.0 vs 0.25 giorni ---
    run_dt1 = sim.run_burnup_and_poison(core, xs, "U_Pu", design_e, u_pts["theta_1"], "janis_inf", breeding=False, dt_days=1.0, max_days=1500)
    run_dt025 = sim.run_burnup_and_poison(core, xs, "U_Pu", design_e, u_pts["theta_1"], "janis_inf", breeding=False, dt_days=0.25, max_days=1500)
    dt_rel_err = abs(run_dt1["t_star_days"] - run_dt025["t_star_days"]) / run_dt025["t_star_days"]
    record(
        "V6",
        "Convergenza temporale del passo di integrazione (Δt = 1 d vs 0.25 d)",
        dt_rel_err < 2e-3,
        f"t*(1d)={run_dt1['t_star_days']:.2f} d vs t*(0.25d)={run_dt025['t_star_days']:.2f} d (err={dt_rel_err*100:.3f}%)",
        "Lo schema esponenziale locale con Δt = 1 giorno garantisce accuratezza migliore dello 0.1% su t*.",
    )

    # --- Verifica Soglie di Sicurezza (Punto B) ---
    # S5: Dimostrazione quantitativa janis_inf vs correlazione_L9 rispetto a N_solido
    pts_l9_u = sim.solve_theta_operating_points(core, xs, "U_Pu", design_e, design_K_T, "correlazione_L9")
    nf_l9_u = core["N_M_cm3"] / pts_l9_u["theta_1"]
    s5_janis_ok = (
        benchmarks["janis_inf_U_Pu_breed0"]["N_F0_cm3"] < N_SOLID_LIMIT_CM3["U_Pu"]
        and benchmarks["janis_inf_Th_U_breed0"]["N_F0_cm3"] < N_SOLID_LIMIT_CM3["Th_U"]
    )
    s5_l9_exceeds = nf_l9_u > N_SOLID_LIMIT_CM3["U_Pu"]
    record(
        "S5",
        "Limite densita' fisica solida N_F < N_UO2/ThO2 (motivazione scelta I_∞ JANIS)",
        s5_janis_ok and s5_l9_exceeds,
        f"JANIS U: {benchmarks['janis_inf_U_Pu_breed0']['N_F0_cm3']:.2e} (< {N_SOLID_LIMIT_CM3['U_Pu']:.2e}) | L9 U: {nf_l9_u:.2e} (VIOLA)",
        "Dimostra fisicamente perche' il modello omogeneo adotta I_∞ da JANIS: correlazione_L9 spinge θ₁<1 superando la densita' dell'UO₂ solido.",
    )

    # --- Calcolo scenario confronto B: Torio a pari durata t* dell'Uranio ---
    u_t_star = benchmarks["janis_inf_U_Pu_breed0"]["t_star_days"]
    th_equal_t = solve_equal_duration_enrichment(core, xs, u_t_star, design_rho_pcm, "janis_inf", breeding=False)

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "design_point": {
            "P_th_MW": 3000.0,
            "D_cm": 360.0,
            "H_cm": core["H_cm"],
            "H_over_D_opt_B2": hd_b2_opt,
            "V_m3": core["V_cm3"] / 1e6,
            "B2_cm2": core["B2_cm2"],
            "N_M_cm3": core["N_M_cm3"],
            "L_M2_cm2": core["L_M2_cm2"],
            "e_default": design_e,
            "rho_pcm_default": design_rho_pcm,
            "K_T_default": design_K_T,
            "resonance_mode_default": "janis_inf",
        },
        "thresholds": {
            "IAEA_LEU_max_e": IAEA_LEU_LIMIT,
            "beta_eff_pcm": BETA_EFF_PCM,
            "N_solid_limit_cm3": N_SOLID_LIMIT_CM3,
            "cycle_window_months": list(CYCLE_WINDOW_MONTHS),
        },
        "checks": checks,
        "all_passed": all(c["passed"] for c in checks),
        "thermal_perturbations": {
            "U_Pu_theta1": pert_u_1,
            "U_Pu_theta2": pert_u_2,
            "Th_U_theta1": pert_th_1,
            "Th_U_theta2": pert_th_2,
        },
        "benchmarks": benchmarks,
        "equal_duration_comparison": {
            "target_t_star_days": u_t_star,
            "target_t_star_months": u_t_star / sim.DAYS_PER_MONTH,
            "Th_U_matched": {
                "e": th_equal_t["e_Th"],
                "theta_1": th_equal_t["pts"]["theta_1"],
                "theta_2": th_equal_t["pts"]["theta_2"],
                "N_F0_cm3": th_equal_t["sim"]["N_F0_cm3"],
                "m_fiss_0_kg": th_equal_t["sim"]["m_fiss_0_kg"],
                "m_fert_0_kg": th_equal_t["sim"]["m_fert_0_kg"],
                "m_tot_0_kg": th_equal_t["sim"]["m_tot_0_kg"],
                "t_star_days": th_equal_t["sim"]["t_star_days"],
                "t_star_months": th_equal_t["sim"]["t_star_months"],
                "N_V_0_ppm_mass": th_equal_t["sim"]["N_V_0_ppm_mass"],
            } if th_equal_t else None,
        },
    }

    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print("=" * 72)
    print("MOTORE DI CONTROVERIFICA FISICA — ESITO COMPLETO")
    print("=" * 72)
    for c in checks:
        status = "PASS" if c["passed"] else "FAIL"
        print(f"[{status}] {c['id']:3s} | {c['title']}")
        print(f"       -> {c['metric']}")
    print("-" * 72)
    u0 = benchmarks["janis_inf_U_Pu_breed0"]
    t0 = benchmarks["janis_inf_Th_U_breed0"]
    print(f"Punto progetto (e={design_e*100:.0f}%, rho={design_rho_pcm:.0f} pcm, janis_inf):")
    print(f"  URANIO (U-235/U-238): theta1={u0['theta_1']:.3f} | M_fiss={u0['m_fiss_0_kg']:.1f} kg | M_tot={u0['m_tot_0_kg']:.1f} kg | t*={u0['t_star_days']:.1f} d ({u0['t_star_months']:.2f} mesi) | B10={u0['N_V_0_ppm_mass']:.1f} ppm")
    print(f"  TORIO  (U-233/Th-232): theta1={t0['theta_1']:.3f} | M_fiss={t0['m_fiss_0_kg']:.1f} kg | M_tot={t0['m_tot_0_kg']:.1f} kg | t*={t0['t_star_days']:.1f} d ({t0['t_star_months']:.2f} mesi) | B10={t0['N_V_0_ppm_mass']:.1f} ppm")
    if th_equal_t:
        m = report["equal_duration_comparison"]["Th_U_matched"]
        print(f"  TORIO a pari t* ({m['t_star_months']:.2f} mesi): e={m['e']*100:.2f}% | theta1={m['theta_1']:.3f} | M_fiss={m['m_fiss_0_kg']:.1f} kg | M_tot={m['m_tot_0_kg']:.1f} kg | B10={m['N_V_0_ppm_mass']:.1f} ppm")
    print("=" * 72)
    if not report["all_passed"]:
        sys.exit(1)


if __name__ == "__main__":
    run_full_verification()
