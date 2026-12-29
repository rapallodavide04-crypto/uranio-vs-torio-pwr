"""
Motore di validazione fisica (Single Source of Truth) per la Prova Finale:
Confronto tra ciclo U-235/U-238 e ciclo U-233/Th-232 in reattore di potenza omogeneo.

Formule ancorate a:
- 00_Materiali_Corso/Formulario EIN.pdf (Sez. 3, 4, 5)
- 00_Materiali_Corso/Fisica_del_Reattore/9. Progetto del reattore omogeneo.pdf
- 00_Materiali_Corso/Fisica_del_Reattore/2026 05 21 EA.pdf (Esercizio 2 - breeding)
- 00_Materiali_Docente/Note Abrate - Reattore di potenza_ confronto ciclo U vs Th.pdf
"""

import json
import math
from pathlib import Path
import numpy as np
from scipy.optimize import brentq

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "02_Dati_JANIS" / "dati_nucleari.json"
OUT_PATH = Path(__file__).resolve().parent / "risultati_validazione.json"

N_A_AVOGADRO = 6.02214076e23  # mol^-1
MEV_TO_J = 1.602176634e-13
BARN_TO_CM2 = 1.0e-24
SEC_PER_DAY = 86400.0
DAYS_PER_MONTH = 30.4375
J0_1 = 2.4048255577  # primo zero di J0(x)


def load_data():
    with open(DATA_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def thermal_avg_sigma(sigma_0_b: float, g: float, T0_K: float, T_op_K: float) -> float:
    """Eq. 37 Formulario EIN: sigma_bar = (sqrt(pi)/2) * sqrt(T0/T) * sigma(E0) * g(T)."""
    return (math.sqrt(math.pi) / 2.0) * math.sqrt(T0_K / T_op_K) * sigma_0_b * g


def build_core_parameters(data, P_th_MW=3000.0, D_cm=360.0):
    """Costruisce geometria cilindrica ottimale (minimo B^2) e proprieta' del moderatore a 300 C."""
    op = data["condizioni_operative"]
    R_cm = D_cm / 2.0
    # Minimizzazione B^2 = (J0_1/R)^2 + (pi/H)^2 a volume fissato => H/R = sqrt(2)*pi/J0_1
    H_cm = R_cm * (math.sqrt(2.0) * math.pi / J0_1)
    V_cm3 = math.pi * (R_cm ** 2) * H_cm
    B2_cm2 = (J0_1 / R_cm) ** 2 + (math.pi / H_cm) ** 2

    # Densita' molecolare acqua a 300 C, 155 bar
    N_M = (op["rho_H2O_300C_g_cm3"] / op["M_H2O_g_mol"]) * N_A_AVOGADRO

    # Riscalamento area di diffusione del moderatore L_M^2 da 20 C a 300 C
    L_M2_op = (
        op["L_M2_20C_cm2"]
        * (op["rho_H2O_20C_g_cm3"] / op["rho_H2O_300C_g_cm3"]) ** 2
        * math.sqrt(op["T_op_K"] / op["T0_K"])
    )

    return {
        "P_th_W": P_th_MW * 1.0e6,
        "P_th_MW": P_th_MW,
        "D_cm": D_cm,
        "R_cm": R_cm,
        "H_cm": H_cm,
        "V_cm3": V_cm3,
        "B2_cm2": B2_cm2,
        "N_M_cm3": N_M,
        "L_M2_cm2": L_M2_op,
        "E_f_J": op["E_fission_MeV"] * MEV_TO_J,
        "T0_K": op["T0_K"],
        "T_op_K": op["T_op_K"],
    }


def prepare_cross_sections(data, core):
    """Precalcola sezioni d'urto microscopiche termiche corrette per spettro maxwelliano e Westcott."""
    T0, Top = core["T0_K"], core["T_op_K"]
    nuc = data["nuclidi"]
    xs = {}

    for name in ("U235", "U238", "U233", "Th232", "Pu239"):
        d = nuc[name]
        sf = thermal_avg_sigma(d["sigma_f_0_b"], d.get("g_f_300C", 1.0), T0, Top)
        sc = thermal_avg_sigma(d["sigma_c_0_b"], d.get("g_a_300C", 1.0), T0, Top)
        # g_a corregge l'assorbimento totale, ma per U238/Th232 sf=0 quindi sc=sa
        if d["sigma_f_0_b"] > 0:
            sa_0 = d["sigma_f_0_b"] + d["sigma_c_0_b"]
            sa = thermal_avg_sigma(sa_0, d["g_a_300C"], T0, Top)
            sc = max(sa - sf, 0.0)
        else:
            sa = sc
        xs[name] = {
            "sf_b": sf,
            "sc_b": sc,
            "sa_b": sa,
            "ss_b": d["sigma_s_b"],
            "nu": d["nu"],
            "xi": d["xi"],
            "A": d["A_g_mol"],
            "I_inf_c_b": d["I_inf_c_b"],
            "a_L9": d.get("a_L9"),
            "c_L9": d.get("c_L9"),
        }

    # Moderatore (molecola H2O = 2*H1 + 1*O16)
    h1, o16 = nuc["H1"], nuc["O16"]
    sa_H = thermal_avg_sigma(h1["sigma_c_0_b"], h1["g_a_300C"], T0, Top)
    sa_O = thermal_avg_sigma(o16["sigma_c_0_b"], o16["g_a_300C"], T0, Top)
    xs["H2O"] = {
        "sa_b": 2.0 * sa_H + sa_O,
        "ss_b": 2.0 * h1["sigma_s_b"] + o16["sigma_s_b"],
        "xi_ss_b": 2.0 * h1["xi"] * h1["sigma_s_b"] + o16["xi"] * o16["sigma_s_b"],
    }

    # Veleno B-10
    b10 = nuc["B10"]
    xs["B10"] = {
        "sa_b": thermal_avg_sigma(b10["sigma_c_0_b"], b10["g_a_300C"], T0, Top),
        "A": b10["A_g_mol"],
    }
    return xs


def compute_state(
    core,
    xs,
    cycle: str,
    N_1: float,
    N_2: float,
    N_3: float = 0.0,
    N_V: float = 0.0,
    resonance_mode: str = "correlazione_L9",
    use_eps_u238: bool = False,
):
    """
    Calcola i 4 fattori, P_NL, k_inf, k_eff e theta per qualsiasi composizione (N_1, N_2, N_3, N_V).
    cycle: 'U_Pu' (N_1=U235, N_2=U238, N_3=Pu239) oppure 'Th_U' (N_1=U233, N_2=Th232, N_3=U233_bred).
    """
    if cycle == "U_Pu":
        n1_key, n2_key, n3_key = "U235", "U238", "Pu239"
    elif cycle == "Th_U":
        n1_key, n2_key, n3_key = "U233", "Th232", "U233"
    else:
        raise ValueError(f"Ciclo non valido: {cycle}")

    N_M = core["N_M_cm3"]
    N_F = N_1 + N_2 + N_3
    theta = N_M / N_F
    fiss_frac = (N_1 + N_3) / N_F

    x1, x2, x3 = xs[n1_key], xs[n2_key], xs[n3_key]
    xm, xv = xs["H2O"], xs["B10"]

    # Sezioni d'urto macroscopiche termiche [cm^-1]
    Sigma_f = (N_1 * x1["sf_b"] + N_3 * x3["sf_b"]) * BARN_TO_CM2
    nu_Sigma_f = (N_1 * x1["nu"] * x1["sf_b"] + N_3 * x3["nu"] * x3["sf_b"]) * BARN_TO_CM2
    Sigma_a_F = (N_1 * x1["sa_b"] + N_2 * x2["sa_b"] + N_3 * x3["sa_b"]) * BARN_TO_CM2
    Sigma_a_M = N_M * xm["sa_b"] * BARN_TO_CM2
    Sigma_a_V = N_V * xv["sa_b"] * BARN_TO_CM2

    # 1. Fattore eta
    eta = nu_Sigma_f / Sigma_a_F

    # 2. Fattore di utilizzazione termica f (include eventuale veleno N_V)
    f = Sigma_a_F / (Sigma_a_F + Sigma_a_M + Sigma_a_V)

    # 3. Probabilita' di sfuggita alle risonanze p
    # Scattering potenziale [cm^-1] e potere rallentante
    sigma_s_F_eff = (N_1 * x1["ss_b"] + N_2 * x2["ss_b"] + N_3 * x3["ss_b"]) / N_F
    xi_ss_F_eff = (
        N_1 * x1["xi"] * x1["ss_b"]
        + N_2 * x2["xi"] * x2["ss_b"]
        + N_3 * x3["xi"] * x3["ss_b"]
    ) / N_F

    Sigma_p_cm1 = (N_M * xm["ss_b"] + N_F * sigma_s_F_eff) * BARN_TO_CM2
    xi_Sigma_p_cm1 = (N_M * xm["xi_ss_b"] + N_F * xi_ss_F_eff) * BARN_TO_CM2

    if N_2 > 0:
        sigma_p_per_fert_b = (Sigma_p_cm1 / BARN_TO_CM2) / N_2
        if resonance_mode == "janis_inf":
            I_b = x2["I_inf_c_b"]
        elif resonance_mode == "correlazione_L9":
            I_corr = x2["a_L9"] * (sigma_p_per_fert_b ** x2["c_L9"])
            I_b = min(I_corr, x2["I_inf_c_b"])
        else:
            raise ValueError(f"resonance_mode non valido: {resonance_mode}")
        p = math.exp(-(N_2 * I_b * BARN_TO_CM2) / xi_Sigma_p_cm1)
    else:
        I_b = 0.0
        p = 1.0

    # 4. Fattore di fissione veloce epsilon
    if use_eps_u238 and cycle == "U_Pu":
        ratio_238_M = N_2 / N_M
        eps = (1.0 + 0.690 * ratio_238_M) / (1.0 + 0.563 * ratio_238_M)
    else:
        eps = 1.0

    k_inf = eta * p * eps * f

    # Probabilita' di non fuga P_NL = 1 / (1 + L^2 * B^2), con L^2 = L_M^2 * (1 - f)
    # Nota: se e' presente veleno, (Sigma_a_M / (Sigma_a_F + Sigma_a_M + Sigma_a_V)) riduce L^2
    # Qui usiamo L^2 = L_M^2 * (Sigma_a_M / Sigma_a_tot) coerente con L^2 = D_M / Sigma_a_tot
    L2_cm2 = core["L_M2_cm2"] * (Sigma_a_M / (Sigma_a_F + Sigma_a_M + Sigma_a_V))
    P_NL = 1.0 / (1.0 + L2_cm2 * core["B2_cm2"])
    k_eff = k_inf * P_NL

    return {
        "theta": theta,
        "fiss_frac": fiss_frac,
        "eta": eta,
        "p": p,
        "eps": eps,
        "f": f,
        "I_b": I_b,
        "k_inf": k_inf,
        "L2_cm2": L2_cm2,
        "P_NL": P_NL,
        "k_eff": k_eff,
        "Sigma_f_cm1": Sigma_f,
    }


def solve_theta_operating_points(
    core, xs, cycle: str, e: float, K_T: float, resonance_mode: str, use_eps_u238: bool = False
):
    """Trova il picco di k_eff(theta) e le due intersezioni theta_1 (sotto-moderato) e theta_2 (sovra-moderato)."""
    thetas = np.logspace(-1.3, 4.0, 900)  # da 0.05 a 10000
    k_effs = []
    for th in thetas:
        N_F = core["N_M_cm3"] / th
        st = compute_state(
            core, xs, cycle, e * N_F, (1.0 - e) * N_F,
            resonance_mode=resonance_mode, use_eps_u238=use_eps_u238
        )
        k_effs.append(st["k_eff"])
    k_effs = np.array(k_effs)
    idx_peak = int(np.argmax(k_effs))
    th_peak = float(thetas[idx_peak])
    k_peak = float(k_effs[idx_peak])

    if k_peak <= K_T or idx_peak == 0 or idx_peak == len(thetas) - 1:
        return None

    left_diffs = k_effs[: idx_peak + 1] - K_T
    right_diffs = k_effs[idx_peak:] - K_T
    if not (np.any(left_diffs < 0) and np.any(right_diffs < 0)):
        return None

    def obj(th):
        N_F = core["N_M_cm3"] / th
        return (
            compute_state(
                core, xs, cycle, e * N_F, (1.0 - e) * N_F,
                resonance_mode=resonance_mode, use_eps_u238=use_eps_u238
            )["k_eff"]
            - K_T
        )

    theta_1 = brentq(obj, float(thetas[0]), th_peak)
    theta_2 = brentq(obj, th_peak, float(thetas[-1]))
    return {
        "theta_1": float(theta_1),
        "theta_2": float(theta_2),
        "theta_peak": th_peak,
        "k_eff_peak": k_peak,
    }


def run_burnup_and_poison(
    core,
    xs,
    cycle: str,
    e: float,
    theta_1: float,
    resonance_mode: str,
    breeding: bool = False,
    dt_days: float = 1.0,
    max_days: int = 1200,
    use_eps_u238: bool = False,
):
    """Esegue l'evoluzione temporale a potenza costante P fino a k_eff(t*) = 1 e calcola N_V(t)."""
    N_F0 = core["N_M_cm3"] / theta_1
    N_1 = e * N_F0
    N_2 = (1.0 - e) * N_F0
    N_3 = 0.0

    if cycle == "U_Pu":
        n1_key, n2_key, n3_key = "U235", "U238", "Pu239"
    else:
        n1_key, n2_key, n3_key = "U233", "Th232", "U233"

    x1, x2, x3 = xs[n1_key], xs[n2_key], xs[n3_key]
    dt_s = dt_days * SEC_PER_DAY
    n_steps = int(round(max_days / dt_days))
    history = []

    for step in range(n_steps + 1):
        t_days = step * dt_days
        st = compute_state(
            core, xs, cycle, N_1, N_2, N_3, N_V=0.0,
            resonance_mode=resonance_mode, use_eps_u238=use_eps_u238
        )

        # Calcolo flusso medio volumetrico da P = Phi_bar * V * Ef * Sigma_f
        phi_bar = core["P_th_W"] / (core["V_cm3"] * core["E_f_J"] * st["Sigma_f_cm1"])

        # Calcolo veleno N_V(t) per bisezione imponendo k_eff(N_V) = 1.0
        if st["k_eff"] > 1.0:
            def poison_obj(nv):
                return (
                    compute_state(
                        core, xs, cycle, N_1, N_2, N_3, N_V=nv,
                        resonance_mode=resonance_mode, use_eps_u238=use_eps_u238
                    )["k_eff"]
                    - 1.0
                )
            N_V = brentq(poison_obj, 0.0, core["N_M_cm3"])
        else:
            N_V = 0.0

        history.append({
            "t_days": t_days,
            "k_eff": st["k_eff"],
            "phi_bar": phi_bar,
            "N_1": N_1,
            "N_2": N_2,
            "N_3": N_3,
            "N_V": N_V,
        })

        if st["k_eff"] <= 1.0 and step > 0:
            # Interpolazione lineare all'istante esatto t* (k_eff(t*) = 1)
            prev = history[-2]
            frac = (prev["k_eff"] - 1.0) / (prev["k_eff"] - st["k_eff"])
            t_star_days = prev["t_days"] + frac * dt_days
            N_1_star = prev["N_1"] + frac * (N_1 - prev["N_1"])
            N_2_star = prev["N_2"] + frac * (N_2 - prev["N_2"])
            N_3_star = prev["N_3"] + frac * (N_3 - prev["N_3"])
            st_star = compute_state(
                core, xs, cycle, N_1_star, N_2_star, N_3_star, N_V=0.0,
                resonance_mode=resonance_mode, use_eps_u238=use_eps_u238
            )
            phi_star = core["P_th_W"] / (core["V_cm3"] * core["E_f_J"] * st_star["Sigma_f_cm1"])
            history[-1] = {
                "t_days": t_star_days,
                "k_eff": 1.0,
                "phi_bar": phi_star,
                "N_1": N_1_star,
                "N_2": N_2_star,
                "N_3": N_3_star,
                "N_V": 0.0,
            }
            break

        # Aggiornamento temporale su [t^m, t^{m+1}] con flusso costante phi_bar
        sa1 = x1["sa_b"] * BARN_TO_CM2
        sc2 = x2["sc_b"] * BARN_TO_CM2
        sa3 = x3["sa_b"] * BARN_TO_CM2

        N_1_next = N_1 * math.exp(-sa1 * phi_bar * dt_s)
        if breeding:
            N_2_next = N_2 * math.exp(-sc2 * phi_bar * dt_s)
            # Formula esatta Esercizio 2 (2026 05 21 EA.pdf pag. 5, lambda=0 per figlio stabile/rapido)
            if abs(sa3 - sc2) > 1e-12 * max(sa3, sc2):
                N_3_next = N_3 * math.exp(-sa3 * phi_bar * dt_s) + (
                    (sc2 * N_2) / (sa3 - sc2)
                ) * (math.exp(-sc2 * phi_bar * dt_s) - math.exp(-sa3 * phi_bar * dt_s))
            else:
                N_3_next = (N_3 + sc2 * phi_bar * N_2 * dt_s) * math.exp(-sa3 * phi_bar * dt_s)
        else:
            N_2_next = N_2
            N_3_next = 0.0

        N_1, N_2, N_3 = N_1_next, N_2_next, N_3_next
    else:
        t_star_days = float(max_days)

    # Masse iniziali [kg]
    m_fiss_0_kg = (e * N_F0 * core["V_cm3"] / N_A_AVOGADRO) * x1["A"] / 1000.0
    m_fert_0_kg = ((1.0 - e) * N_F0 * core["V_cm3"] / N_A_AVOGADRO) * x2["A"] / 1000.0
    m_tot_0_kg = m_fiss_0_kg + m_fert_0_kg
    N_V_max_ppm = (history[0]["N_V"] * xs["B10"]["A"] / (core["N_M_cm3"] * 18.015)) * 1.0e6

    return {
        "N_F0_cm3": N_F0,
        "m_fiss_0_kg": m_fiss_0_kg,
        "m_fert_0_kg": m_fert_0_kg,
        "m_tot_0_kg": m_tot_0_kg,
        "t_star_days": t_star_days,
        "t_star_months": t_star_days / DAYS_PER_MONTH,
        "phi_0": history[0]["phi_bar"],
        "phi_end": history[-1]["phi_bar"],
        "N_V_0_cm3": history[0]["N_V"],
        "N_V_0_ppm_mass": N_V_max_ppm,
        "N_3_end_cm3": history[-1]["N_3"],
        "history_sample": history[::30] + [history[-1]],
    }


def main():
    data = load_data()
    core = build_core_parameters(data, P_th_MW=3000.0, D_cm=360.0)
    xs = prepare_cross_sections(data, core)

    print("=== PARAMETRI COMUNI INVARIATI ===")
    print(f"Potenza P = {core['P_th_MW']:.0f} MWth | Cilindro: D = {core['D_cm']:.1f} cm, H = {core['H_cm']:.2f} cm, V = {core['V_cm3']/1e6:.2f} m^3")
    print(f"Buckling B^2 = {core['B2_cm2']:.4e} cm^-2 | N_M (H2O 300 C, 155 bar) = {core['N_M_cm3']:.4e} molecole/cm^3")
    print(f"L_M^2(300 C) = {core['L_M2_cm2']:.2f} cm^2\n")

    print("=== ESPLORAZIONE RAPIDA (e < 20%, rho in pcm) ===")
    for res_mode in ("janis_inf", "correlazione_L9"):
        print(f"  [{res_mode}]")
        for e in (0.10, 0.15, 0.18):
            for rho_pcm in (2000, 5000, 8000):
                K_T = 1.0 / (1.0 - rho_pcm * 1e-5)
                pu = solve_theta_operating_points(core, xs, "U_Pu", e, K_T, res_mode)
                th = solve_theta_operating_points(core, xs, "Th_U", e, K_T, res_mode)
                if pu and th:
                    su = run_burnup_and_poison(core, xs, "U_Pu", e, pu["theta_1"], res_mode, breeding=False)
                    st = run_burnup_and_poison(core, xs, "Th_U", e, th["theta_1"], res_mode, breeding=False)
                    print(
                        f"    e={e*100:4.1f}% rho={rho_pcm:4d} | "
                        f"U: th1={pu['theta_1']:5.2f} NF={su['N_F0_cm3']:.2e} M_tot={su['m_tot_0_kg']:7.0f}kg t*={su['t_star_months']:5.2f}m | "
                        f"Th: th1={th['theta_1']:5.2f} NF={st['N_F0_cm3']:.2e} M_tot={st['m_tot_0_kg']:7.0f}kg t*={st['t_star_months']:5.2f}m"
                    )
        print()

    # Punto di riferimento dettagliato (es. e = 15%, rho = 5000 pcm -> K_T = 1.05263)
    rho_pcm = 5000.0
    K_T = 1.0 / (1.0 - rho_pcm * 1e-5)
    e = 0.15

    results = {}
    for res_mode in ("janis_inf", "correlazione_L9"):
        print(f"--- DETTAGLIO {res_mode} (rho = {rho_pcm:.0f} pcm, K_T = {K_T:.5f}, e = {e*100:.1f}%) ---")
        for cycle in ("U_Pu", "Th_U"):
            pts = solve_theta_operating_points(core, xs, cycle, e, K_T, res_mode)
            if pts is None:
                print(f"  [{cycle}] Nessuna intersezione con K_T={K_T:.4f} a e={e*100:.1f}%")
                continue
            for breed in (False, True):
                sim = run_burnup_and_poison(
                    core, xs, cycle, e, pts["theta_1"], res_mode, breeding=breed
                )
                label = f"{cycle} | breeding={breed}"
                results[f"{res_mode}_{cycle}_breed{int(breed)}"] = {**pts, **sim}
                print(
                    f"  [{label:22s}] theta1={pts['theta_1']:6.2f} (theta2={pts['theta_2']:6.1f}) | "
                    f"N_F0={sim['N_F0_cm3']:.3e} | M_fiss={sim['m_fiss_0_kg']:7.1f} kg, M_tot={sim['m_tot_0_kg']:9.1f} kg | "
                    f"t*={sim['t_star_days']:6.1f} gg ({sim['t_star_months']:5.2f} mesi) | "
                    f"Phi0={sim['phi_0']:.2e} -> {sim['phi_end']:.2e} | B10_0={sim['N_V_0_ppm_mass']:.1f} ppm"
                )
        print()

    # Verifica convergenza dt = 0.5 giorni
    pts_u = solve_theta_operating_points(core, xs, "U_Pu", e, K_T, "janis_inf")
    if pts_u:
        sim_dt05 = run_burnup_and_poison(core, xs, "U_Pu", e, pts_u["theta_1"], "janis_inf", dt_days=0.5)
        print(f"Verifica convergenza passo dt (janis_inf U_Pu): dt=1.0d -> {results['janis_inf_U_Pu_breed0']['t_star_days']:.3f} gg | dt=0.5d -> {sim_dt05['t_star_days']:.3f} gg")

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump({"core": core, "results": results}, f, indent=2)


if __name__ == "__main__":
    main()
