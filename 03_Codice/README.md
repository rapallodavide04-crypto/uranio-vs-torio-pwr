# 03_Codice

Implementazione Python del modello neutronico di riferimento (reattore omogeneo cilindrico ad acqua leggera, $3000\,\text{MW}_{\text{th}}$):

- `simulatore_reattore.py` — Geometria cilindrica e buckling $B^2(H/D)$, formula dei 4 fattori $k_\infty(\theta)$, probabilità di non fuga $P_{\text{NL}}(\theta)$, burnup a potenza costante con controllo al $^{10}\text{B}$, perturbazione termica $\Delta T$ e cinetica puntiforme (equazione Inhour).
- `verifica_fisica.py` — Suite di verifica indipendente sui bilanci neutronici, conservazione dei nuclei, convergenza numerica e limiti fisici.
- `verification_report.json` — Report numerico di riferimento usato per verificare la parità (`< 1e-6`) con il motore TypeScript della Web App 3D.

```bash
pip install numpy scipy
python 03_Codice/simulatore_reattore.py
python 03_Codice/verifica_fisica.py
```
