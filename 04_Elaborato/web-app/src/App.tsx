import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { AppMode, TopBar } from './components/TopBar';
import { SidebarNav, CHAPTERS } from './components/SidebarNav';
import { RichPhysicsText } from './components/ChemFormula';
import { getActiveViewportScale, initViewportScale } from './utils/viewportScale';
import { Chapter0Hero } from './sections/Chapter0Hero';
import { Chapter1Geometry } from './sections/Chapter1Geometry';
import { Chapter2Criticality } from './sections/Chapter2Criticality';
import { Chapter3Burnup } from './sections/Chapter3Burnup';
import { Chapter4Comparison } from './sections/Chapter4Comparison';
import { Chapter5Transparency } from './sections/Chapter5Transparency';
import { VirtualLabModal } from './sections/VirtualLabModal';
import { NuclearAtlasPage } from './sections/NuclearAtlasPage';
import { Reactors3DPage } from './sections/Reactors3DPage';

const VLAB_OPEN_STORAGE_KEY = 'reactor_vlab_open';
const APP_MODE_STORAGE_KEY = 'reactor_app_mode';
const ACTIVE_CHAPTER_STORAGE_KEY = 'reactor_active_chapter';

export const App: React.FC = () => {
  const [activeChapter, setActiveChapter] = useState<string>(() => {
    try {
      const saved = window.sessionStorage.getItem(ACTIVE_CHAPTER_STORAGE_KEY);
      if (saved && CHAPTERS.some((c) => c.id === saved)) return saved;
    } catch {
      // ignore storage error
    }
    return 'cap-0';
  });
  const [appMode, setAppMode] = useState<AppMode>(() => {
    try {
      const savedMode = window.sessionStorage.getItem(APP_MODE_STORAGE_KEY);
      if (savedMode === 'presentation' || savedMode === 'reactors' || savedMode === 'vlab' || savedMode === 'atlas') {
        return savedMode;
      }
      return window.sessionStorage.getItem(VLAB_OPEN_STORAGE_KEY) === '1' ? 'vlab' : 'presentation';
    } catch {
      return 'presentation';
    }
  });
  const virtualLabOpen = appMode === 'vlab';
  const isPresentation = appMode === 'presentation';
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  });

  const [isPrintingAll, setIsPrintingAll] = useState<boolean>(false);
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);

  const handleChangeAppMode = useCallback((mode: AppMode) => {
    setMobileNavOpen(false);
    setAppMode(mode);
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(ACTIVE_CHAPTER_STORAGE_KEY, activeChapter);
    } catch {
      // ignore storage error
    }
  }, [activeChapter]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(APP_MODE_STORAGE_KEY, appMode);
      window.sessionStorage.setItem(VLAB_OPEN_STORAGE_KEY, virtualLabOpen ? '1' : '0');
    } catch {
      // ignore storage error
    }
  }, [appMode, virtualLabOpen]);

  useEffect(() => {
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
  }, [reducedMotion]);

  useLayoutEffect(() => {
    return initViewportScale();
  }, []);

  const jumpTo = useCallback((id: string) => {
    setActiveChapter(id);
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'auto' });
  }, []);


  // Accessibilita' navigazione presentazione da tastiera (PageUp / PageDown / Alt+Frecce)
  useEffect(() => {
    if (!isPresentation) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const idx = CHAPTERS.findIndex((c) => c.id === activeChapter);
      if (idx < 0) return;

      if (e.key === 'PageDown' || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        const next = CHAPTERS[Math.min(CHAPTERS.length - 1, idx + 1)];
        jumpTo(next.id);
      } else if (e.key === 'PageUp' || (e.altKey && e.key === 'ArrowUp')) {
        e.preventDefault();
        const prev = CHAPTERS[Math.max(0, idx - 1)];
        jumpTo(prev.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPresentation, activeChapter, jumpTo]);

  // Transizione fluida allo stato espanso quando si apre una tendina <details> dentro la singola sezione
  useEffect(() => {
    if (!isPresentation) return;
    const container = document.getElementById('main-content');
    if (!container) return;

    let rafOuter = 0;
    let rafInner = 0;

    const onClick = (e: MouseEvent) => {
      const summary = (e.target as HTMLElement | null)?.closest('summary');
      const details = summary?.parentElement;
      if (
        !(details instanceof HTMLDetailsElement) ||
        !details.matches('.chapter-section details.collapsible-box') ||
        details.closest('.grid-asymmetric')
      ) {
        return;
      }

      const wasOpen = details.open;
      window.cancelAnimationFrame(rafOuter);
      window.cancelAnimationFrame(rafInner);

      rafOuter = window.requestAnimationFrame(() => {
        rafInner = window.requestAnimationFrame(() => {
          const isScaled = document.documentElement.classList.contains('is-viewport-scaled');
          const behavior: ScrollBehavior = reducedMotion ? 'auto' : 'smooth';
          if (isScaled) {
            const scale = getActiveViewportScale();
            if (!wasOpen && details.open) {
              const rect = details.getBoundingClientRect();
              const containerRect = container.getBoundingClientRect();
              const targetY = Math.max(0, Math.round((rect.top - containerRect.top) / scale + container.scrollTop - 12));
              container.scrollTo({ top: targetY, behavior });
            } else if (wasOpen && !details.open) {
              container.scrollTo({ top: 0, behavior });
            }
            return;
          }
          const topbarH = document.querySelector<HTMLElement>('.topbar')?.getBoundingClientRect().height ?? 64;
          if (!wasOpen && details.open) {
            const rect = details.getBoundingClientRect();
            const targetY = Math.max(0, Math.round(rect.top + window.scrollY - topbarH - 12));
            window.scrollTo({ top: targetY, behavior });
          } else if (wasOpen && !details.open) {
            window.scrollTo({ top: 0, behavior });
          }
        });
      });
    };

    container.addEventListener('click', onClick);
    return () => {
      window.cancelAnimationFrame(rafOuter);
      window.cancelAnimationFrame(rafInner);
      container.removeEventListener('click', onClick);
    };
  }, [isPresentation, reducedMotion]);

  useEffect(() => {
    if (!isPresentation) return;
    const openDetailsForPrint = () => {
      setIsPrintingAll(true);
      window.requestAnimationFrame(() => {
        document.querySelectorAll<HTMLDetailsElement>('#main-content details.collapsible-box').forEach((el) => {
          if (!el.open) {
            el.dataset.printAutoOpen = '1';
            el.open = true;
          }
        });
      });
    };
    const cleanupDetailsAfterPrint = () => {
      document
        .querySelectorAll<HTMLDetailsElement>('#main-content details.collapsible-box[data-print-auto-open="1"]')
        .forEach((el) => {
          delete el.dataset.printAutoOpen;
          el.open = false;
        });
      setIsPrintingAll(false);
    };
    const onNativeBeforePrint = () => {
      window.dispatchEvent(new Event('reactor:prepare-print'));
    };
    const onNativeAfterPrint = () => {
      window.dispatchEvent(new Event('reactor:cleanup-print'));
    };
    window.addEventListener('beforeprint', onNativeBeforePrint);
    window.addEventListener('afterprint', onNativeAfterPrint);
    window.addEventListener('reactor:prepare-print', openDetailsForPrint);
    window.addEventListener('reactor:cleanup-print', cleanupDetailsAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onNativeBeforePrint);
      window.removeEventListener('afterprint', onNativeAfterPrint);
      window.removeEventListener('reactor:prepare-print', openDetailsForPrint);
      window.removeEventListener('reactor:cleanup-print', cleanupDetailsAfterPrint);
    };
  }, [isPresentation]);

  const activeChapterIdx = Math.max(
    0,
    CHAPTERS.findIndex((c) => c.id === activeChapter),
  );
  const prevChapter = activeChapterIdx > 0 ? CHAPTERS[activeChapterIdx - 1] : null;
  const nextChapter = activeChapterIdx < CHAPTERS.length - 1 ? CHAPTERS[activeChapterIdx + 1] : null;
  const currentChapterMeta = CHAPTERS[activeChapterIdx] ?? CHAPTERS[0];

  return (
    <div className="viewport-outer">
      <div className="viewport-stage-box">
        <div className="viewport-stage">
          <a href="#main-content" className="skip-link">
            Salta al contenuto principale
          </a>

          <TopBar
            appMode={appMode}
            onChangeAppMode={handleChangeAppMode}
            reducedMotion={reducedMotion}
            onToggleReducedMotion={() => setReducedMotion((v) => !v)}
            showMobileMenuBtn={isPresentation}
            mobileNavOpen={mobileNavOpen}
            onToggleMobileNav={() => setMobileNavOpen((v) => !v)}
          />

      {appMode === 'reactors' ? (
        <main id="main-content" tabIndex={-1}>
          <Reactors3DPage reducedMotion={reducedMotion} />
        </main>
      ) : appMode === 'vlab' ? (
        <main id="main-content" tabIndex={-1}>
          <VirtualLabModal
            open={virtualLabOpen}
            onClose={() => handleChangeAppMode('presentation')}
            reducedMotion={reducedMotion}
          />
        </main>
      ) : appMode === 'atlas' ? (
        <main id="main-content" tabIndex={-1}>
          <NuclearAtlasPage reducedMotion={reducedMotion} />
        </main>
      ) : (
        <div className="app-shell">
          <SidebarNav
            activeId={activeChapter}
            onJump={jumpTo}
            mobileOpen={mobileNavOpen}
            onCloseMobile={() => setMobileNavOpen(false)}
          />

          <main
            id="main-content"
            className="main-content"
            data-presentation-mode="single-section"
            tabIndex={-1}
          >
            {(isPrintingAll || activeChapter === 'cap-0') && (
              <Chapter0Hero
                onStartJourney={() => jumpTo('cap-1')}
                onJumpChapter={jumpTo}
                onOpenReactors={() => handleChangeAppMode('reactors')}
                onOpenVirtualLab={() => handleChangeAppMode('vlab')}
                onOpenNuclearAtlas={() => handleChangeAppMode('atlas')}
              />
            )}
            {(isPrintingAll || activeChapter === 'cap-1') && (
              <Chapter1Geometry
                reducedMotion={reducedMotion}
                onOpenNuclearAtlas={() => handleChangeAppMode('atlas')}
                onJumpChapter={jumpTo}
              />
            )}
            {(isPrintingAll || activeChapter === 'cap-2') && (
              <Chapter2Criticality reducedMotion={reducedMotion} />
            )}
            {(isPrintingAll || activeChapter === 'cap-3') && (
              <Chapter3Burnup reducedMotion={reducedMotion} />
            )}
            {(isPrintingAll || activeChapter === 'cap-4' || activeChapter === 'cap-4b') && (
              <Chapter4Comparison
                reducedMotion={reducedMotion}
                activeSection={isPrintingAll ? 'all' : activeChapter === 'cap-4' ? 'cap-4' : 'cap-4b'}
              />
            )}
            {(isPrintingAll || activeChapter === 'cap-5' || activeChapter === 'cap-6') && (
              <Chapter5Transparency
                activeSection={isPrintingAll ? 'all' : activeChapter === 'cap-5' ? 'cap-5' : 'cap-6'}
              />
            )}

            {/* Barra discreta di navigazione tra singole sezioni, sincronizzata con SidebarNav e ‹ 02 / 08 › */}
            {!isPrintingAll && (
              <nav className="section-nav-footer no-print" aria-label="Navigazione tra sezioni">
                <button
                  type="button"
                  className="section-nav-btn"
                  disabled={!prevChapter}
                  onClick={() => prevChapter && jumpTo(prevChapter.id)}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>
                    Sezione precedente
                    {prevChapter ? (
                      <>
                        {' '}· <RichPhysicsText text={prevChapter.title} />
                      </>
                    ) : null}
                  </span>
                </button>

                <span className="section-nav-indicator">
                  <span className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {String(activeChapterIdx + 1).padStart(2, '0')} / {String(CHAPTERS.length).padStart(2, '0')}
                  </span>
                  <span>
                    <RichPhysicsText text={currentChapterMeta.title} />
                  </span>
                </span>

                <button
                  type="button"
                  className="section-nav-btn"
                  disabled={!nextChapter}
                  onClick={() => nextChapter && jumpTo(nextChapter.id)}
                >
                  <span>
                    Sezione successiva
                    {nextChapter ? (
                      <>
                        {' '}· <RichPhysicsText text={nextChapter.title} />
                      </>
                    ) : null}
                  </span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </nav>
            )}

            <footer
              style={{
                maxWidth: 1680,
                margin: '0 auto',
                padding: '14px 32px 26px',
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
                fontSize: '0.78rem',
                color: '#94A3B8',
              }}
            >
              <div>
                Politecnico di Torino · Prova Finale in Elementi di Ingegneria Nucleare · Candidato: Davide Rapallo - 324486 · Relatore Prof. N. Abrate, Correlatrice Prof.ssa S. Dulla
              </div>
              <div>
                Reattore Omogeneo 3000 <span className="chem-sub">MW<sub>th</sub></span> · Dati nucleari estratti da JANIS (ENDF/B-VIII.0)
              </div>
            </footer>
          </main>
        </div>
      )}
        </div>
      </div>
    </div>
  );
};

export default App;
