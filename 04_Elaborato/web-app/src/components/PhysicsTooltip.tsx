import React, { useState, useRef, useEffect, useLayoutEffect, useId, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { GLOSSARY } from '../data/glossary';
import { MathFormula } from './MathFormula';

interface PhysicsTooltipProps {
  termKey: keyof typeof GLOSSARY;
  label?: React.ReactNode;
  children?: React.ReactNode;
}

const TOP_SAFE = 68;
const EDGE_MARGIN = 12;

export const PhysicsTooltip: React.FC<PhysicsTooltipProps> = ({ termKey, label, children }) => {
  const entry = GLOSSARY[termKey];
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: TOP_SAFE, left: EDGE_MARGIN });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const tooltipId = useId();

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const popRect = popoverRef.current?.getBoundingClientRect();
    const popW = popRect && popRect.width > 0 ? popRect.width : Math.min(320, window.innerWidth - EDGE_MARGIN * 2);
    const popH = popRect && popRect.height > 0 ? popRect.height : 190;
    const offset = 10;
    const bottomSafe = window.innerHeight - EDGE_MARGIN;

    const topSafe = document.documentElement.classList.contains('is-viewport-scaled') ? EDGE_MARGIN : TOP_SAFE;
    if (rect.bottom < topSafe || rect.top > window.innerHeight || (rect.width === 0 && rect.height === 0)) {
      setOpen(false);
      setPinned(false);
      return;
    }
    const spaceAbove = rect.top - topSafe;
    const spaceBelow = bottomSafe - rect.bottom;
    const spaceRight = window.innerWidth - rect.right - EDGE_MARGIN;
    const spaceLeft = rect.left - EDGE_MARGIN;

    let left = rect.left + rect.width / 2 - popW / 2;
    let top: number;

    if (spaceAbove >= popH + offset) {
      top = rect.top - popH - offset;
    } else if (spaceBelow >= popH + offset) {
      top = rect.bottom + offset;
    } else if (spaceRight >= popW + offset) {
      left = rect.right + offset;
      top = rect.top + rect.height / 2 - popH / 2;
    } else if (spaceLeft >= popW + offset) {
      left = rect.left - popW - offset;
      top = rect.top + rect.height / 2 - popH / 2;
    } else {
      top = spaceAbove >= spaceBelow ? rect.top - popH - offset : rect.bottom + offset;
    }

    const maxTop = Math.max(topSafe, window.innerHeight - popH - EDGE_MARGIN);
    const maxLeft = Math.max(EDGE_MARGIN, window.innerWidth - popW - EDGE_MARGIN);
    top = Math.max(topSafe, Math.min(maxTop, top));
    left = Math.max(EDGE_MARGIN, Math.min(maxLeft, left));

    setCoords((prev) =>
      Math.abs(prev.top - top) < 0.5 && Math.abs(prev.left - left) < 0.5 ? prev : { top, left },
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [open, updatePosition, termKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setPinned(false);
      setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [open, updatePosition]);

  if (!entry) return <>{label ?? children ?? termKey}</>;

  const popoverNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            id={tooltipId}
            role="tooltip"
            className="tooltip-popover"
            style={{ top: `${coords.top}px`, left: `${coords.left}px`, zIndex: 9999, pointerEvents: 'none' }}
          >
            <div className="tooltip-header">
              <strong className="tooltip-title">
                <MathFormula latex={entry.symbolLatex} />
                <span className="tooltip-title-sep" aria-hidden="true">·</span>
                <span>{entry.name}</span>
              </strong>
              <span className="tooltip-unit-pill">{entry.unit}</span>
            </div>
            <div className="tooltip-formula-box">
              <MathFormula latex={entry.formulaLatex} katexDisplay />
            </div>
            <div className="tooltip-definition">{entry.definition}</div>
            <div className="tooltip-source">Fonte: {entry.sourceRef}</div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="tooltip-trigger"
        aria-describedby={open ? tooltipId : undefined}
        aria-expanded={open}
        onMouseEnter={() => {
          setOpen(true);
        }}
        onMouseLeave={() => {
          if (!pinned) setOpen(false);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onBlur={() => {
          if (!pinned) setOpen(false);
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const next = !pinned;
          setPinned(next);
          setOpen(next);
        }}
      >
        {label ?? children ?? <MathFormula latex={entry.symbolLatex} />}
        <span className="tooltip-hint-icon" aria-hidden="true" />
      </button>

      {popoverNode}
    </>
  );
};
