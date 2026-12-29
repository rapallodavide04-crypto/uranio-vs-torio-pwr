import React from 'react';

interface IsoProps {
  mass: number | string;
  el: string;
}

/** Renderizza un nuclide con numero di massa in apice tipografico nitido (es. ²³⁵U -> <sup>235</sup>U). */
export const Iso: React.FC<IsoProps> = ({ mass, el }) => (
  <span className="chem-iso">
    <sup>{mass}</sup>
    {el}
  </span>
);

const TOKEN_REGEX =
  /(\^\{(?:235|238|233)\}U|\^\{232\}Th|\^\{239\}Pu|\^\{10\}B|\^\{1\}H|\^\{16\}O|\^\{135\}Xe|²³⁵U|²³⁸U|²³³U|²³²Th|²³⁹Pu|¹⁰B|¹H|¹⁶O|¹³⁵Xe|U-235|U-238|U-233|Th-232|Pu-239|B-10|H-1|O-16|Xe-135|H_2O|H₂O|UO_2|UO₂|ThO_2|ThO₂|k_eff|kₑff|β_eff|α_T|α_M|ρ_0|ρ₀|ρ_netta|ρ_H2O|ρ_H₂O|K_T|N_F0|N_F|N_1|N_3|N_M|N_V|N_i|N_UO2|N_UO₂|N_ThO2|N_ThO₂|L_M\^2|θ_1|θ₁|θ_2|θ₂|σ_a|σₐ|σ_f|σf|σ_c|σc|σ_s|σs|I∞,c|I∞,f|I_∞|I∞|gₐ|E₀|P_NL|GWd_th|MW_th|B²|t\*)/g;

/**
 * Converte automaticamente simboli chimici/fisici (inclusi apici e pedici)
 * in nodi JSX tipograficamente corretti, eliminando underscore grezzi.
 */
export const RichPhysicsText: React.FC<{ text: string }> = ({ text }) => {
  const parts = text.split(TOKEN_REGEX);
  return (
    <>
      {parts.map((part, idx) => {
        if (!part) return null;
        switch (part) {
          case '^{235}U':
          case '²³⁵U':
          case 'U-235':
            return <Iso key={idx} mass={235} el="U" />;
          case '^{238}U':
          case '²³⁸U':
          case 'U-238':
            return <Iso key={idx} mass={238} el="U" />;
          case '^{233}U':
          case '²³³U':
          case 'U-233':
            return <Iso key={idx} mass={233} el="U" />;
          case '^{232}Th':
          case '²³²Th':
          case 'Th-232':
            return <Iso key={idx} mass={232} el="Th" />;
          case '^{239}Pu':
          case '²³⁹Pu':
          case 'Pu-239':
            return <Iso key={idx} mass={239} el="Pu" />;
          case '^{10}B':
          case '¹⁰B':
          case 'B-10':
            return <Iso key={idx} mass={10} el="B" />;
          case '^{1}H':
          case '¹H':
          case 'H-1':
            return <Iso key={idx} mass={1} el="H" />;
          case '^{16}O':
          case '¹⁶O':
          case 'O-16':
            return <Iso key={idx} mass={16} el="O" />;
          case '^{135}Xe':
          case '¹³⁵Xe':
          case 'Xe-135':
            return <Iso key={idx} mass={135} el="Xe" />;
          case 'H_2O':
          case 'H₂O':
            return (
              <span key={idx} className="chem-sub">
                H<sub>2</sub>O
              </span>
            );
          case 'UO_2':
          case 'UO₂':
            return (
              <span key={idx} className="chem-sub">
                UO<sub>2</sub>
              </span>
            );
          case 'ThO_2':
          case 'ThO₂':
            return (
              <span key={idx} className="chem-sub">
                ThO<sub>2</sub>
              </span>
            );
          case 'k_eff':
          case 'kₑff':
            return (
              <span key={idx} className="chem-sub">
                k<sub>eff</sub>
              </span>
            );
          case 'β_eff':
            return (
              <span key={idx} className="chem-sub">
                β<sub>eff</sub>
              </span>
            );
          case 'α_T':
            return (
              <span key={idx} className="chem-sub">
                α<sub>T</sub>
              </span>
            );
          case 'α_M':
            return (
              <span key={idx} className="chem-sub">
                α<sub>M</sub>
              </span>
            );
          case 'ρ_0':
          case 'ρ₀':
            return (
              <span key={idx} className="chem-sub">
                ρ<sub>0</sub>
              </span>
            );
          case 'ρ_netta':
            return (
              <span key={idx} className="chem-sub">
                ρ<sub>netta</sub>
              </span>
            );
          case 'ρ_H2O':
          case 'ρ_H₂O':
            return (
              <span key={idx} className="chem-sub">
                ρ<sub>H<sub>2</sub>O</sub>
              </span>
            );
          case 'K_T':
            return (
              <span key={idx} className="chem-sub">
                K<sub>T</sub>
              </span>
            );
          case 'N_F0':
            return (
              <span key={idx} className="chem-sub">
                N<sub>F0</sub>
              </span>
            );
          case 'N_F':
            return (
              <span key={idx} className="chem-sub">
                N<sub>F</sub>
              </span>
            );
          case 'N_1':
            return (
              <span key={idx} className="chem-sub">
                N<sub>1</sub>
              </span>
            );
          case 'N_3':
            return (
              <span key={idx} className="chem-sub">
                N<sub>3</sub>
              </span>
            );
          case 'N_M':
            return (
              <span key={idx} className="chem-sub">
                N<sub>M</sub>
              </span>
            );
          case 'N_V':
            return (
              <span key={idx} className="chem-sub">
                N<sub>V</sub>
              </span>
            );
          case 'N_i':
            return (
              <span key={idx} className="chem-sub">
                N<sub>i</sub>
              </span>
            );
          case 'N_UO2':
          case 'N_UO₂':
            return (
              <span key={idx} className="chem-sub">
                N<sub>UO<sub>2</sub></sub>
              </span>
            );
          case 'N_ThO2':
          case 'N_ThO₂':
            return (
              <span key={idx} className="chem-sub">
                N<sub>ThO<sub>2</sub></sub>
              </span>
            );
          case 'L_M^2':
            return (
              <span key={idx} className="chem-sub chem-sup">
                L<sub>M</sub>
                <sup>2</sup>
              </span>
            );
          case 'θ_1':
          case 'θ₁':
            return (
              <span key={idx} className="chem-sub">
                θ<sub>1</sub>
              </span>
            );
          case 'θ_2':
          case 'θ₂':
            return (
              <span key={idx} className="chem-sub">
                θ<sub>2</sub>
              </span>
            );
          case 'σ_a':
          case 'σₐ':
            return (
              <span key={idx} className="chem-sub">
                σ<sub>a</sub>
              </span>
            );
          case 'σ_f':
          case 'σf':
            return (
              <span key={idx} className="chem-sub">
                σ<sub>f</sub>
              </span>
            );
          case 'σ_c':
          case 'σc':
            return (
              <span key={idx} className="chem-sub">
                σ<sub>c</sub>
              </span>
            );
          case 'σ_s':
          case 'σs':
            return (
              <span key={idx} className="chem-sub">
                σ<sub>s</sub>
              </span>
            );
          case 'I∞,c':
            return (
              <span key={idx} className="chem-sub">
                I<sub>∞,c</sub>
              </span>
            );
          case 'I∞,f':
            return (
              <span key={idx} className="chem-sub">
                I<sub>∞,f</sub>
              </span>
            );
          case 'I_∞':
          case 'I∞':
            return (
              <span key={idx} className="chem-sub">
                I<sub>∞</sub>
              </span>
            );
          case 'gₐ':
            return (
              <span key={idx} className="chem-sub">
                g<sub>a</sub>
              </span>
            );
          case 'E₀':
            return (
              <span key={idx} className="chem-sub">
                E<sub>0</sub>
              </span>
            );
          case 'P_NL':
            return (
              <span key={idx} className="chem-sub">
                P<sub>NL</sub>
              </span>
            );
          case 'GWd_th':
            return (
              <span key={idx} className="chem-sub">
                GWd<sub>th</sub>
              </span>
            );
          case 'MW_th':
            return (
              <span key={idx} className="chem-sub">
                MW<sub>th</sub>
              </span>
            );
          case 'B²':
            return (
              <span key={idx} className="chem-sup">
                B<sup>2</sup>
              </span>
            );
          case 't*':
            return (
              <span key={idx} className="chem-sup">
                t<sup>*</sup>
              </span>
            );
          default:
            return <React.Fragment key={idx}>{part}</React.Fragment>;
        }
      })}
    </>
  );
};
