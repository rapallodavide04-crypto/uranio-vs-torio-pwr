/**
 * Glossario Fisico Unificato & Riferimenti al Formulario EIN
 * Alimenta sia i Tooltip immediati (hover / Enter) sia il Glossario del Capitolo 5.
 */

export interface GlossaryEntry {
  key: string;
  symbol: string;
  symbolLatex: string;
  name: string;
  unit: string;
  formulaLatex: string;
  definition: string;
  sourceRef: string;
}

export const GLOSSARY: Record<string, GlossaryEntry> = {
  theta: {
    key: 'theta',
    symbol: 'θ',
    symbolLatex: '\\theta',
    name: 'Rapporto di moderazione',
    unit: 'adimensionale (molec. H₂O / atomo pesante)',
    formulaLatex: '\\theta = \\frac{N_M}{N_F}',
    definition:
      'Rapporto tra la densità molecolare del moderatore (H₂O) e la densità atomica totale del combustibile (fissile + fertile). Determina se il nocciolo è sotto-moderato (θ₁) o sovra-moderato (θ₂).',
    sourceRef: 'Tesi — Cap. 2 (§2.1–2.3)',
  },
  B2: {
    key: 'B2',
    symbol: 'B²',
    symbolLatex: 'B^2',
    name: 'Buckling geometrico',
    unit: 'cm⁻²',
    formulaLatex: 'B^2 = \\left(\\frac{\\nu_0}{R}\\right)^2 + \\left(\\frac{\\pi}{H}\\right)^2',
    definition:
      'Autovalore geometrico dell’equazione di Helmholtz per cilindro finito omogeneo (ν₀ ≈ 2.4048, primo zero di J₀). Misura la curvatura del flusso: minore è B², minori sono le fughe neutroniche.',
    sourceRef: 'Tesi — Cap. 1 (§1.2)',
  },
  pcm: {
    key: 'pcm',
    symbol: 'pcm',
    symbolLatex: '\\text{pcm}',
    name: 'Per Cent Mille (unità di reattività)',
    unit: '1 pcm = 10⁻⁵',
    formulaLatex: '\\rho = \\frac{k_{\\text{eff}} - 1}{k_{\\text{eff}}} \\times 10^5\\;\\text{[pcm]}',
    definition:
      'Unità pratica per esprimere piccoli scostamenti del fattore di moltiplicazione effettivo dalla criticità. Ad esempio ρ₀ = 5000 pcm corrisponde a un fattore target pari a 1/(1 − 0.05) = 1.0526 ≈ 1.053.',
    sourceRef: 'Tesi — Cap. 2 (§2.1)',
  },
  gT: {
    key: 'gT',
    symbol: 'g(T)',
    symbolLatex: 'g(T)',
    name: 'Fattore di Westcott',
    unit: 'adimensionale',
    formulaLatex: '\\bar{\\sigma}_x(T) = g_x(T)\\,\\frac{\\sqrt{\\pi}}{2}\\sqrt{\\frac{T_0}{T}}\\,\\sigma_x(E_0)',
    definition:
      'Corregge lo scostamento dalla legge ideale 1/v nella media termica maxwelliana a temperatura operativa T (300 °C = 573.15 K) rispetto al valore estratto a E₀ = 0.0253 eV.',
    sourceRef: 'Tesi — Cap. 1 (§1.4) · Fattori di Westcott [1]',
  },
  PNL: {
    key: 'PNL',
    symbol: 'P(NL)',
    symbolLatex: 'P_{\\mathrm{NL}}',
    name: 'Probabilità di non fuga',
    unit: 'adimensionale (0 – 1)',
    formulaLatex: 'P_{\\mathrm{NL}}(\\theta) = \\frac{1}{1 + L^2(\\theta)\\,B^2}',
    definition:
      'Frazione di neutroni che non fuoriescono dal nocciolo finito prima di essere assorbiti. Dipende dal buckling B² e dall’area di diffusione L²(θ).',
    sourceRef: 'Tesi — Cap. 2 (§2.2)',
  },
  kinf: {
    key: 'kinf',
    symbol: 'k∞',
    symbolLatex: 'k_\\infty',
    name: 'Fattore di moltiplicazione infinito',
    unit: 'adimensionale',
    formulaLatex: 'k_\\infty(\\theta, e) = \\eta(e)\\,\\varepsilon\\,p(\\theta, e)\\,f(\\theta, e)',
    definition:
      'Rapporto tra neutroni prodotti e neutroni assorbiti in un mezzo omogeneo di estensione infinita (senza fughe), espresso tramite la formula dei quattro fattori.',
    sourceRef: 'Tesi — Cap. 2 (§2.2)',
  },
  keff: {
    key: 'keff',
    symbol: 'keff',
    symbolLatex: 'k_{\\mathrm{eff}}',
    name: 'Fattore di moltiplicazione effettivo',
    unit: 'adimensionale',
    formulaLatex: 'k_{\\mathrm{eff}} = k_\\infty \\cdot P_{\\mathrm{NL}}',
    definition:
      'Include le fughe dal nocciolo finito. Il reattore è critico se vale 1, supercritico se > 1, sottocritico se < 1.',
    sourceRef: 'Tesi — Cap. 2 (§2.1–2.2)',
  },
  eta: {
    key: 'eta',
    symbol: 'η',
    symbolLatex: '\\eta',
    name: 'Fattore di riproduzione',
    unit: 'neutroni / assorbimento nel combustibile',
    formulaLatex: '\\eta = \\frac{\\nu\\,\\Sigma_f}{\\Sigma_{a,F}}',
    definition:
      'Numero medio di neutroni di fissione generati per singolo neutrone termico assorbito nel combustibile. A 300 °C per ²³³U puro (η₁ = 2.316) è superiore a ²³⁵U (η₁ = 2.063).',
    sourceRef: 'Tesi — Cap. 2 (§2.2) e Cap. 4 (§4.2)',
  },
  p: {
    key: 'p',
    symbol: 'p',
    symbolLatex: 'p',
    name: 'Probabilità di sfuggita alle risonanze',
    unit: 'adimensionale (0 – 1)',
    formulaLatex: 'p(\\theta) = \\exp\\!\\left(-\\frac{N_{\\text{fert}}\\,I_{\\text{eff}}}{\\bar{\\xi}\\,\\Sigma_p}\\right)',
    definition:
      'Frazione di neutroni veloci che attraversano la banda delle risonanze del fertile senza venire catturati durante il rallentamento.',
    sourceRef: 'Tesi — Cap. 2 (§2.2 e §2.4)',
  },
  f: {
    key: 'f',
    symbol: 'f',
    symbolLatex: 'f',
    name: 'Fattore di utilizzazione termica',
    unit: 'adimensionale (0 – 1)',
    formulaLatex: 'f = \\frac{\\Sigma_{a,F}}{\\Sigma_{a,F} + \\Sigma_{a,M} + \\Sigma_{a,V}}',
    definition:
      'Frazione di neutroni termici assorbiti nel combustibile rispetto agli assorbimenti totali (combustibile + moderatore + eventuale veleno ¹⁰B).',
    sourceRef: 'Tesi — Cap. 2 (§2.2)',
  },
  Iinf: {
    key: 'Iinf',
    symbol: 'I∞,c',
    symbolLatex: 'I_{\\infty,c}',
    name: 'Integrale di risonanza a diluizione infinita',
    unit: 'barn (1 b = 10⁻²⁴ cm²)',
    formulaLatex: 'I_{\\infty,c} = \\int_{E_c}^{E_{\\max}} \\sigma_c(E)\\,\\frac{dE}{E}',
    definition:
      'Integrale di risonanza di cattura a diluizione infinita estratto da JANIS (276.0 b per ²³⁸U; 84.5 b per ²³²Th). Determina la ripidezza della salita di p(θ) a basso θ.',
    sourceRef: 'JANIS · ENDF/B-VIII.0 [2, 3]',
  },
  phiBar: {
    key: 'phiBar',
    symbol: 'Φ̄(t)',
    symbolLatex: '\\bar{\\Phi}(t)',
    name: 'Flusso neutronico medio volumetrico',
    unit: 'n / (cm²·s)',
    formulaLatex: '\\bar{\\Phi}(t) = \\frac{P}{V\\,E_f\\,\\Sigma_f(t)}',
    definition:
      'Media sul volume V del flusso neutronico. A potenza termica P costante cresce progressivamente durante il ciclo per compensare il consumo di fissile.',
    sourceRef: 'Tesi — Cap. 3 (§3.1–3.2)',
  },
  tStar: {
    key: 'tStar',
    symbol: 't*',
    symbolLatex: 't^*',
    name: 'Durata del ciclo di combustibile',
    unit: 'giorni / mesi',
    formulaLatex: 'k_{\\mathrm{eff}}(t^*) = 1 \\iff N_V(t^*) = 0',
    definition:
      'Tempo di esercizio a piena potenza al quale il reattore diventa critico senza veleno residuo e termina la durata utile del ciclo.',
    sourceRef: 'Tesi — Cap. 3 (§3.2–3.3)',
  },
  NV: {
    key: 'NV',
    symbol: 'NV(t)',
    symbolLatex: 'N_V(t)',
    name: 'Densità atomica del veleno (¹⁰B)',
    unit: 'at/cm³ (o ppm massiche in H₂O)',
    formulaLatex: 'k_{\\mathrm{eff}}\\big(N_F(t), N_V(t)\\big) = 1',
    definition:
      'Concentrazione di ¹⁰B disciolto nel moderatore necessaria istante per istante a compensare l’eccesso di reattività fino all’azzeramento a t*.',
    sourceRef: 'Tesi — Cap. 3 (§3.3)',
  },
  betaEff: {
    key: 'betaEff',
    symbol: 'βeff',
    symbolLatex: '\\beta_{\\mathrm{eff}}',
    name: 'Frazione effettiva di neutroni ritardati',
    unit: 'pcm (o adimensionale)',
    formulaLatex: '\\beta_{\\mathrm{eff}}(^{235}\\text{U}) \\approx 650\\,\\text{pcm}, \\quad \\beta_{\\mathrm{eff}}(^{233}\\text{U}) \\approx 260\\,\\text{pcm}',
    definition:
      'Soglia di criticità pronta: una reattività netta pari o superiore alla frazione di neutroni ritardati rende il reattore pronto-critico con periodo rapidissimo. Per questo ρ₀ è sempre compensata dal boro.',
    sourceRef: 'Tesi — Cap. 4 (§4.3) · DOE Fundamentals Handbook [5]',
  },
  e: {
    key: 'e',
    symbol: 'e',
    symbolLatex: 'e',
    name: 'Arricchimento atomico in fissile',
    unit: '% atomica (< 20% IAEA LEU)',
    formulaLatex: 'e = \\frac{N_{\\text{fiss}}}{N_{\\text{fiss}} + N_{\\text{fert}}} < 20\\%',
    definition:
      'Frazione atomica di nuclide fissile (²³⁵U o ²³³U) sugli atomi pesanti totali. La soglia IAEA LEU impone e < 20% per l’uranio a basso arricchimento, limite esteso qui al torio per confronto omogeneo.',
    sourceRef: 'IAEA Safeguards Glossary [6]',
  },
};

export const DECISION_LOG = [
  {
    id: 'D1',
    choice: 'Geometria cilindrica a minimo buckling B² (H/D ≈ 0.924, D = 360 cm, H = 332.55 cm, V = 33.85 m³)',
    alternative: 'Minimo geometrico puro S/V (H/D = 1)',
    motivation:
      'In teoria della diffusione la fuga dipende da B² tramite il fattore 1/(1 + L²B²). Minimizzare B² a volume fissato massimizza la probabilità di non fuga. Lo slider H/D nel Cap. 1 mostra comunque il confronto diretto con H/D = 1 (scarto su B² pari allo 0.27%).',
  },
  {
    id: 'D2',
    choice: 'Reattore di potenza classe PWR: P = 3000 MW termici, H₂O a 300 °C e 155 bar (ρ = 0.720 g/cm³)',
    alternative: 'Proprietà dell’acqua a condizioni ambiente (20 °C, ρ ≈ 1.0 g/cm³)',
    motivation:
      'A 300 °C servono 155 bar per evitare l’ebollizione; la riduzione di densità diminuisce la densità molecolare del moderatore del 28%, aumenta L_M^2 da 8.10 a 21.83 cm² e richiede i fattori di Westcott g(300 °C) nelle sezioni d’urto termiche.',
  },
  {
    id: 'D3',
    choice: 'Integrale di risonanza a diluizione infinita I∞,c estratto da JANIS come riferimento',
    alternative: 'Correlazione empirica di auto-schermaggio [1]',
    motivation:
      'Nel modello omogeneo la correlazione empirica spinge θ₁ = 0.533 e una densità del combustibile ≈ 4.51×10²² at/cm³, violando la densità fisica dell’UO₂ solido (2.45×10²² at/cm³). Con I∞,c da JANIS (libreria ENDF/B-VIII.0 [2, 3]) si ottiene ≈ 2.29×10²¹ at/cm³ ≪ UO₂ solido.',
  },
  {
    id: 'D4',
    choice: 'Punto di progetto di riferimento: e = 12%, ρ₀ = 5000 pcm (fattore target 1.0526 ≈ 1.053)',
    alternative: 'e = 15% o ρ₀ = 1000 pcm',
    motivation:
      'Rispetta con ampio margine la soglia IAEA (e < 20%) e colloca il ciclo Uranio a t* = 10.47 mesi, pienamente all’interno della finestra operativa di progetto di 6–12 mesi.',
  },
  {
    id: 'D5',
    choice: 'Doppia vista nel confronto U vs Th: a pari (e, ρ₀) e a pari durata del ciclo t*',
    alternative: 'Un solo criterio fisso',
    motivation:
      'A pari (e, ρ₀) si isola l’effetto diretto dei dati nucleari (I∞,c minore per Th-232 ⇒ θ₁ minore, più massa e t* più lungo); a pari t* (10.47 mesi) si dimostra che il Torio richiede metà arricchimento (e ≈ 5.96%) e minor consumo specifico di fissile per MWd.',
  },
  {
    id: 'D6',
    choice: 'Punto di lavoro sotto-moderato θ₁ invece di θ₂',
    alternative: 'Punto sovra-moderato θ₂',
    motivation:
      'In θ₁ la pendenza della curva di criticità è positiva: per ΔT = +20 °C si misura Δρ ≈ −2880 pcm (feedback intrinseco stabilizzante, α_T < 0), mentre in θ₂ si ottiene Δρ ≈ +2044 pcm (divergenza termica, α_T > 0).',
  },
  {
    id: 'D7',
    choice: 'Integrazione esponenziale esatta con Δt = 1 d + formula analitica chiusa per il boro ¹⁰B',
    alternative: 'Eulero esplicito o passo mensile',
    motivation:
      'Garantisce positività incondizionata delle densità atomiche, scarto dello 0.046% rispetto a Δt = 0.25 d e coincidenza con la bisezione entro la tolleranza numerica.',
  },
  {
    id: 'D8',
    choice: 'Design System Deep Cherenkov Dark daltonismo-safe (Ciano / Ambra / Viola) WCAG AA',
    alternative: 'Tema chiaro o codifica rosso/verde',
    motivation:
      'Contrasto superiore a 7:1 anche su proiettore in aula di laurea, nessuna informazione affidata al solo colore (tratteggi + icone + etichette) e mappatura 1:1 tra shader 3D e grandezze fisiche.',
  },
];
