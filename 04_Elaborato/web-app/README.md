# Web App 3D — Confronto Ciclo Uranio vs Torio

Applicazione web interattiva sviluppata con **React + TypeScript + Three.js + KaTeX** a supporto della Prova Finale in *Elementi di Ingegneria Nucleare* (Politecnico di Torino).

## Sezioni Principali
- **Presentazione guidata (`Cap. 00` – `Cap. 06`):** esposizione interattiva dei modelli analitici, grafici SVG con sonda live e formule KaTeX.
- **Reattori 3D:** visualizzazione WebGL del nocciolo cilindrico con distribuzione del flusso di Helmholtz $J_0 \cdot \cos$, confronto duale Uranio/Torio e modalità singolo neutrone (`1n`).
- **Virtual Lab 3D:** esplorazione parametrica libera di $H/D$, arricchimento $e$, reattività iniziale $\rho_0$, breeding, risonanze, burnup e perturbazione termica $\Delta T$.
- **Nuclei & $\sigma$:** confronto 3D tra raggi nucleari reali ($\text{fm}$) e sezioni d'urto microscopiche ENDF/B-VIII.0 ($\text{barn}$).

## Avvio e Build
```bash
npm ci
npm run dev              # Server locale (http://localhost:5173)
npm run verify:physics   # Parità numerica Python <-> TypeScript (< 1e-6)
npm run verify:3d        # Verifica invarianti fisici 3D
npm run build            # Build produzione (dist/)
npm run build:standalone # Build singolo file HTML offline
```
