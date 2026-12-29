import React, { useEffect } from 'react';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import { RichPhysicsText } from './ChemFormula';

export interface ChapterMeta {
  id: string;
  num: string;
  title: string;
  isSub?: boolean;
}

export const CHAPTERS: ChapterMeta[] = [
  { id: 'cap-0', num: '00', title: 'Introduzione' },
  { id: 'cap-1', num: '01', title: 'Geometria H/D' },
  { id: 'cap-2', num: '02', title: 'Criticità & θ' },
  { id: 'cap-3', num: '03', title: 'Burnup & ¹⁰B' },
  { id: 'cap-4', num: '4.1', title: 'Confronto 3D U vs Th' },
  { id: 'cap-4b', num: '4.2', title: 'Curve & Sintesi', isSub: true },
  { id: 'cap-5', num: '05', title: 'Metodologia' },
  { id: 'cap-6', num: '06', title: 'Fonti & Glossario' },
];

interface SidebarNavProps {
  activeId: string;
  onJump: (id: string) => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeId,
  onJump,
  mobileOpen = false,
  onCloseMobile,
}) => {
  useEffect(() => {
    if (!mobileOpen || !onCloseMobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, onCloseMobile]);

  const handleSelect = (id: string) => {
    onJump(id);
    onCloseMobile?.();
  };

  const activeIdx = Math.max(
    0,
    CHAPTERS.findIndex((c) => c.id === activeId),
  );
  const current = CHAPTERS[activeIdx] ?? CHAPTERS[0];
  const prevChapter = activeIdx > 0 ? CHAPTERS[activeIdx - 1] : null;
  const nextChapter = activeIdx < CHAPTERS.length - 1 ? CHAPTERS[activeIdx + 1] : null;
  const progressPct = ((activeIdx + 1) / CHAPTERS.length) * 100;

  return (
    <>
      {mobileOpen && (
        <div
          className="mobile-sidebar-backdrop no-print"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        id="mobile-chapter-drawer"
        className={`sidebar${mobileOpen ? ' is-mobile-open' : ''}`}
        aria-label="Indice della presentazione"
      >
        <div>
          <div className="sidebar-mobile-head">
            <div className="sidebar-label">Indice</div>
            {onCloseMobile && (
              <button
                type="button"
                className="sidebar-mobile-close"
                onClick={onCloseMobile}
                aria-label="Chiudi indice"
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <nav aria-label="Navigazione capitoli">
            <ul className="sidebar-list">
              {CHAPTERS.map((ch) => (
                <li key={ch.id}>
                  <button
                    type="button"
                    className={`sidebar-link${ch.isSub ? ' is-sub' : ''}${activeId === ch.id ? ' active' : ''}`}
                    aria-current={activeId === ch.id ? 'location' : undefined}
                    onClick={() => handleSelect(ch.id)}
                  >
                    <span className="sidebar-num">{ch.num}</span>
                    <span><RichPhysicsText text={ch.title} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="sidebar-footer no-print">
          <div className="sidebar-progress-track" aria-hidden="true">
            <div className="sidebar-progress-fill" style={{ width: `${progressPct.toFixed(1)}%` }} />
          </div>
          <div className="sidebar-footer-meta">
            <span className="sidebar-footer-sec">Sezione {current.num}</span>
            <span className="sidebar-footer-step mono">
              {activeIdx + 1}/{CHAPTERS.length}
            </span>
          </div>
          <div className="sidebar-pager" role="group" aria-label="Sfoglia sezioni">
            <button
              type="button"
              className="sidebar-pager-btn"
              disabled={!prevChapter}
              onClick={() => prevChapter && handleSelect(prevChapter.id)}
              aria-label={prevChapter ? `Sezione precedente: ${prevChapter.num} ${prevChapter.title}` : 'Sezione precedente'}
              title={prevChapter ? `Precedente: ${prevChapter.num} · ${prevChapter.title} (PageUp)` : 'Sei alla prima sezione'}
            >
              <ArrowLeft size={13} aria-hidden="true" />
              <span>Prec.</span>
            </button>
            <button
              type="button"
              className="sidebar-pager-btn"
              disabled={!nextChapter}
              onClick={() => nextChapter && handleSelect(nextChapter.id)}
              aria-label={nextChapter ? `Sezione successiva: ${nextChapter.num} ${nextChapter.title}` : 'Sezione successiva'}
              title={nextChapter ? `Successiva: ${nextChapter.num} · ${nextChapter.title} (PageDown)` : 'Sei all’ultima sezione'}
            >
              <span>Succ.</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
