import React, { useMemo } from 'react';
import katex from 'katex';

interface MathFormulaProps {
  latex: string;
  displayMode?: boolean;
  katexDisplay?: boolean;
  equationNumber?: string;
  legend?: React.ReactNode;
}

export const MathFormula: React.FC<MathFormulaProps> = ({
  latex,
  displayMode = false,
  katexDisplay = false,
  equationNumber,
  legend,
}) => {
  const useDisplay = displayMode || katexDisplay;
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex, {
        displayMode: useDisplay,
        throwOnError: false,
        strict: 'ignore',
      });
    } catch {
      return latex;
    }
  }, [latex, useDisplay]);

  if (!displayMode && !equationNumber) {
    return (
      <span
        className={katexDisplay ? 'math-display-inline' : 'math-inline'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <div
      className="equation-block"
      role="region"
      aria-label={equationNumber ? `Equazione ${equationNumber}` : 'Formula matematica'}
    >
      <div className="equation-content" dangerouslySetInnerHTML={{ __html: html }} />
      {equationNumber && <div className="equation-number">({equationNumber})</div>}
      {legend && <div className="equation-legend">{legend}</div>}
    </div>
  );
};
