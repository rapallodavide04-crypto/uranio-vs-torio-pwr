# Studio di Reattori di Potenza con Combustibili a Uranio e Torio

> **Prova Finale Triennale in Ingegneria Energetica** — *Elementi di Ingegneria Nucleare* (Gruppo NEMO · DENERG, Politecnico di Torino)

- **Candidato:** Davide Rapallo
- **Relatore:** Prof. Nicolò Abrate · **Correlatrice:** Prof.ssa Sandra Dulla
- **Tema:** Confronto prestazionale tra ciclo standard **Uranio** ($^{235}\text{U}/^{238}\text{U}$) e ciclo alternativo **Torio** ($^{233}\text{U}/^{232}\text{Th}$) in un reattore omogeneo ad acqua leggera a parità di potenza ($3000\,\text{MW}_{\text{th}}$), temperatura ($300^\circ\text{C}$, $155\,\text{bar}$) e geometria ($V = 33.85\,\text{m}^3$, $H/D = 0.924$), con dati nucleari **JANIS ENDF/B-VIII.0**.

---

## Deliverable Principali

| Deliverable | Percorso / Link | Descrizione |
| :--- | :--- | :--- |
| **Web App 3D Online (GitHub Pages)** | [https://rapallodavide04-crypto.github.io/uranio-vs-torio-pwr/](https://rapallodavide04-crypto.github.io/uranio-vs-torio-pwr/) | Versione interattiva accessibile direttamente dal browser |
| **Tesi PDF** | [`00_CONSEGNA/Tesi_Rapallo_Davide_Uranio_vs_Torio.pdf`](00_CONSEGNA/Tesi_Rapallo_Davide_Uranio_vs_Torio.pdf) | Relazione tecnico-scientifica completa |
| **Web App 3D Standalone** | [`00_CONSEGNA/WebApp_3D_Uranio_vs_Torio.html`](00_CONSEGNA/WebApp_3D_Uranio_vs_Torio.html) | Applicazione interattiva single-file React + Three.js + KaTeX (offline-ready) |
| **Scheda di Accesso (1 pag. PDF)** | [`00_CONSEGNA/Scheda_Accesso_Uranio_vs_Torio.pdf`](00_CONSEGNA/Scheda_Accesso_Uranio_vs_Torio.pdf) | Locandina editoriale con pulsanti cliccabili verso Tesi PDF, Web App 3D e GitHub |

---

## Risultati Chiave al Punto di Progetto ($e = 12\%$, $\rho_0 = 5000\,\text{pcm}$)

| Grandezza | Ciclo Uranio ($e = 12\%$) | Ciclo Torio (pari $e = 12\%$) | Ciclo Torio (pari $t^* = 10.47\,\text{mesi}$) |
| :--- | :---: | :---: | :---: |
| **Arricchimento $e$** | `12.0%` | `12.0%` | `5.96%` |
| **Rapporto di moderazione $\theta_1$** | `10.51` | `2.66` | `3.49` |
| **Durata del ciclo $t^*$** | `318.6 d` (`10.47 mesi`) | `1402.7 d` (`46.08 mesi`) | `318.6 d` (`10.47 mesi`) |
| **Boro iniziale $^{10}\text{B}(0)$** | `62.7 ppm` | `221.7 ppm` | `95.0 ppm` |
| **Massa pesante iniziale $M_{\text{tot}}(0)$** | `30.6 t` | `118.3 t` | `90.0 t` |
| **Margine cinetico $\beta_{\text{eff}}$** | `650 pcm` | `260 pcm` (`-60%`) | `260 pcm` (`-60%`) |

---

## Struttura del Repository

| Cartella | Contenuto |
| :--- | :--- |
| [`00_CONSEGNA/`](00_CONSEGNA/) | Tesi PDF finale e Web App 3D standalone HTML (apribile offline in qualsiasi browser). |
| [`02_Dati_JANIS/`](02_Dati_JANIS/) | Database microscopico **ENDF/B-VIII.0** (`dati_nucleari.json`: sezioni d'urto termiche, fattori di Westcott $g(T)$, integrali di risonanza). |
| [`03_Codice/`](03_Codice/) | Simulatore neutronico Python (`simulatore_reattore.py`) e suite di verifica fisica (`verifica_fisica.py`). |
| [`04_Elaborato/web-app/`](04_Elaborato/web-app/) | Codice sorgente completo della Web App 3D (React + TypeScript + Three.js + KaTeX). |

---

## Riproducibilità Locale

### Motore Fisico Python
```bash
pip install numpy scipy
python 03_Codice/simulatore_reattore.py
python 03_Codice/verifica_fisica.py
```

### Web App 3D Interattiva
```bash
cd 04_Elaborato/web-app
npm ci
npm run dev              # Server di sviluppo locale (http://localhost:5173)
npm run verify:physics   # Parità numerica Python <-> TypeScript (< 1e-6)
npm run verify:3d        # Invarianti fisici dei modelli 3D
npm run build            # Build di produzione (dist/)
npm run build:standalone # Rigenera il file HTML standalone
```
