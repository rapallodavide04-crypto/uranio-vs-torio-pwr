import React, { useState } from 'react';
import { ShieldCheck, AlertTriangle, Info, OctagonAlert, ChevronDown } from 'lucide-react';
import { SafetyDiagnostic } from '../physics/thresholds';
import { RichPhysicsText } from './ChemFormula';

interface SafetyBannerProps {
  diagnostics: SafetyDiagnostic[];
  compact?: boolean;
  columns?: 1 | 2;
}

export const SafetyBanner: React.FC<SafetyBannerProps> = ({
  diagnostics,
  compact = false,
  columns = 1,
}) => {
  const [expandedCode, setExpandedCode] = useState<string | null>(null);

  const orderedDiagnostics = compact
    ? [...diagnostics].sort((a, b) => {
        const rank: Record<SafetyDiagnostic['severity'], number> = {
          danger: 0,
          warning: 1,
          info: 2,
          safe: 2,
        };
        return rank[a.severity] - rank[b.severity];
      })
    : diagnostics;

  const isTwoCol = columns === 2 && orderedDiagnostics.length >= 2;
  const isOddCount = orderedDiagnostics.length % 2 === 1;
  const alertCount = orderedDiagnostics.filter((d) => d.severity === 'danger' || d.severity === 'warning').length;
  const spanFirstAlert = isTwoCol && isOddCount && alertCount % 2 === 1 && (orderedDiagnostics[0]?.severity === 'danger' || orderedDiagnostics[0]?.severity === 'warning');
  const spanLastItem = isTwoCol && isOddCount && !spanFirstAlert;

  const iconFor = (sev: SafetyDiagnostic['severity']) => {
    switch (sev) {
      case 'safe':
        return <ShieldCheck size={15} color="#10B981" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />;
      case 'info':
        return <Info size={15} color="#A855F7" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />;
      case 'warning':
        return <AlertTriangle size={15} color="#F59E0B" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />;
      case 'danger':
        return <OctagonAlert size={15} color="#FB7185" aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />;
    }
  };

  return (
    <div
      className={`safety-list ${isTwoCol ? 'safety-grid-2' : ''}`}
      role="region"
      aria-label="Stato soglie di sicurezza e vincoli fisici"
    >
      {orderedDiagnostics.map((d, idx) => {
        const isOpen = !compact || expandedCode === d.code;
        const shouldSpan =
          (spanFirstAlert && idx === 0) ||
          (spanLastItem && idx === orderedDiagnostics.length - 1);
        return (
          <div
            key={`${d.code}-${d.title}`}
            className={`safety-item ${d.severity} ${shouldSpan ? 'safety-item-span' : ''}`}
            role={d.severity === 'danger' ? 'alert' : 'status'}
          >
            {iconFor(d.severity)}
            <div style={{ minWidth: 0, flex: 1 }}>
              {compact ? (
                <button
                  type="button"
                  className="safety-accordion-trigger"
                  onClick={() => setExpandedCode((prev) => (prev === d.code ? null : d.code))}
                  aria-expanded={isOpen}
                  aria-label={`Mostra dettagli soglia ${d.code}: ${d.title}`}
                >
                  <span className="safety-trigger-title">
                    <span className={`safety-code-pill mono ${d.severity}`}>{d.code}</span>
                    <span><RichPhysicsText text={d.title} /></span>
                  </span>
                  <ChevronDown
                    size={14}
                    style={{
                      flexShrink: 0,
                      color: '#94A3B8',
                      transform: isOpen ? 'rotate(180deg)' : 'none',
                      transition: 'transform 0.15s',
                    }}
                    aria-hidden="true"
                  />
                </button>
              ) : (
                <div className="safety-trigger-title" style={{ fontSize: '0.82rem' }}>
                  <span className={`safety-code-pill mono ${d.severity}`}>{d.code}</span>
                  <span><RichPhysicsText text={d.title} /></span>
                </div>
              )}

              {isOpen && (
                <div className="safety-detail-body">
                  <div style={{ color: '#CBD5E1', fontSize: '0.78rem', lineHeight: 1.38 }}>
                    <RichPhysicsText text={d.message} />
                  </div>
                  <div style={{ color: '#94A3B8', fontSize: '0.72rem', marginTop: 3, lineHeight: 1.35 }}>
                    Fisica: <RichPhysicsText text={d.physicsNote} />
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
