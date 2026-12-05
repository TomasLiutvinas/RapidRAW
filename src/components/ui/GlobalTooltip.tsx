import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import Shortcut from './Shortcut';
import Text from './Text';
import { TextColors, TextVariants, TextWeights } from '../../types/typography';

// Add data-ctrl-tooltip to any element that needs on-demand help.
const CTRL_TOOLTIP = 'data-ctrl-tooltip';
const TOOLTIP_DELAY = 300;
const OFFSET = 8;
const TOOLTIP_VIEWPORT_MARGIN = 12;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

interface TooltipData {
  id: number;
  content: string;
  shortcut: string | null;
  centerX: number;
  y: number;
  isAbove: boolean;
  isHelp: boolean;
}

export default function GlobalTooltip() {
  const [tooltip, setTooltip] = useState<TooltipData | null>(null);
  const [leftOverride, setLeftOverride] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const targetRef = useRef<HTMLElement | null>(null);
  const watchIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipIdRef = useRef(0);

  useEffect(() => {
    let helpTarget: HTMLElement | null = null;
    let activeAttribute: string | null = null;
    const clearTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const stopWatch = () => {
      if (watchIntervalRef.current !== null) {
        clearInterval(watchIntervalRef.current);
        watchIntervalRef.current = null;
      }
    };

    const hide = () => {
      clearTimer();
      stopWatch();
      targetRef.current = null;
      activeAttribute = null;
      setTooltip(null);
    };

    const computePosition = (el: HTMLElement, attribute: string): TooltipData | null => {
      const content = el.getAttribute(attribute);
      const isHelp = attribute === CTRL_TOOLTIP;
      if (!content) return null;

      const rect = el.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      let y = rect.bottom + OFFSET;
      let isAbove = false;

      if (y + (isHelp ? 110 : 40) > window.innerHeight) {
        y = rect.top - OFFSET;
        isAbove = true;
      }

      tooltipIdRef.current += 1;
      return {
        id: tooltipIdRef.current,
        content,
        shortcut: el.getAttribute('data-shortcut'),
        centerX,
        y,
        isAbove,
        isHelp,
      };
    };

    const watchTarget = (attribute: string) => {
      stopWatch();
      watchIntervalRef.current = setInterval(() => {
        const el = targetRef.current;
        const content = el?.getAttribute(attribute);
        if (!el || !document.contains(el) || !content) {
          hide();
          return;
        }
        const shortcut = el.getAttribute('data-shortcut');
        setTooltip((prev) =>
          prev && (prev.content !== content || prev.shortcut !== shortcut) ? { ...prev, content, shortcut } : prev,
        );
      }, 250);
    };

    const show = (el: HTMLElement, attribute: string) => {
      hide();
      targetRef.current = el;
      activeAttribute = attribute;

      const display = () => {
        timerRef.current = null;
        const data = document.contains(el) ? computePosition(el, attribute) : null;
        if (!data) {
          hide();
          return;
        }

        setLeftOverride(null);
        setTooltip(data);
        watchTarget(attribute);
      };

      if (attribute === CTRL_TOOLTIP) {
        display();
      } else {
        timerRef.current = setTimeout(display, TOOLTIP_DELAY);
      }
    };

    const handleMouseOver = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      helpTarget = target.closest<HTMLElement>(`[${CTRL_TOOLTIP}]`);
      const attribute = e.ctrlKey && helpTarget ? CTRL_TOOLTIP : 'data-tooltip';
      const el = attribute === CTRL_TOOLTIP ? helpTarget : target.closest<HTMLElement>('[data-tooltip]');
      if ((el !== targetRef.current || attribute !== activeAttribute) && el?.getAttribute(attribute)) {
        show(el, attribute);
      }
    };

    const handleMouseOut = (e: MouseEvent) => {
      const next = e.relatedTarget;
      if (helpTarget && (!(next instanceof Node) || !helpTarget.contains(next))) helpTarget = null;

      const current = targetRef.current;
      if (!current) return;

      const from = e.target as HTMLElement;
      const to = e.relatedTarget as HTMLElement | null;

      const leaving = from === current || current.contains(from);
      const staying = to !== null && current.contains(to);

      if (leaving && !staying) {
        hide();
      }
    };

    const dismiss = () => hide();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
      if (e.key === 'Control' && !e.repeat) {
        if (helpTarget && document.contains(helpTarget)) show(helpTarget, CTRL_TOOLTIP);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' && activeAttribute === CTRL_TOOLTIP) hide();
    };

    const onBlur = () => {
      helpTarget = null;
      hide();
    };

    document.addEventListener('mouseover', handleMouseOver);
    document.addEventListener('mouseout', handleMouseOut);
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('scroll', dismiss, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    return () => {
      document.removeEventListener('mouseover', handleMouseOver);
      document.removeEventListener('mouseout', handleMouseOut);
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('scroll', dismiss, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      clearTimer();
      stopWatch();
    };
  }, []);

  useLayoutEffect(() => {
    if (!tooltip) {
      if (leftOverride !== null) setLeftOverride(null);
      return;
    }

    const el = tooltipRef.current;
    if (!el) return;

    const width = el.offsetWidth;
    const minLeft = TOOLTIP_VIEWPORT_MARGIN;
    const maxLeft = Math.max(minLeft, window.innerWidth - TOOLTIP_VIEWPORT_MARGIN - width);
    const desiredLeft = tooltip.centerX - width / 2;
    const clampedLeft = clamp(desiredLeft, minLeft, maxLeft);
    // Compensate for the -50% translateX so the original animation stays identical.
    const adjustedCenterX = clampedLeft + width / 2;

    if (leftOverride !== adjustedCenterX) {
      setLeftOverride(adjustedCenterX);
    }
  }, [tooltip, leftOverride]);

  const left = leftOverride !== null ? leftOverride : (tooltip?.centerX ?? 0);

  return createPortal(
    <AnimatePresence mode="wait">
      {tooltip && (
        <motion.div
          ref={tooltipRef}
          role="tooltip"
          key={tooltip.id}
          initial={{ opacity: 0, scale: 0.9, y: tooltip.isAbove ? 5 : -5, x: '-50%' }}
          animate={{ opacity: 1, scale: 1, y: tooltip.isAbove ? -10 : 0, x: '-50%' }}
          exit={{ opacity: 0, scale: 0.9, x: '-50%' }}
          transition={{ duration: 0.15, ease: 'easeOut' }}
          style={{ top: tooltip.y, left }}
          className={clsx(
            'fixed z-10000 pointer-events-none',
            'bg-surface/95',
            'border border-text-secondary/10 shadow-xl rounded-md',
            'px-2.5 py-1.5 w-max max-w-md flex items-center gap-2',
            tooltip.isHelp ? 'w-max max-w-[min(20rem,calc(100vw-24px))] whitespace-normal' : 'whitespace-nowrap',
            tooltip.isAbove && '-translate-y-full',
          )}
        >
          <Text
            variant={TextVariants.small}
            color={TextColors.primary}
            weight={TextWeights.medium}
            className="min-w-0 wrap-break-word"
          >
            {tooltip.content}
          </Text>
          <Shortcut keys={tooltip.shortcut ?? undefined} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
