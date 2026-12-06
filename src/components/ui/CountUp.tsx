import { useEffect, useRef, useState } from 'react';
import { formatCents } from '../../core/currency';

interface CountUpProps {
  cents: number;
  className?: string;
  showSign?: boolean;
  hideSymbol?: boolean;
  durationMs?: number;
  isBlurred?: boolean;
  style?: React.CSSProperties;
}

export function CountUp({
  cents,
  className = '',
  showSign = false,
  hideSymbol = false,
  durationMs = 460,
  isBlurred = false,
  style,
}: CountUpProps) {
  const [displayCents, setDisplayCents] = useState(cents);
  const previousCentsRef = useRef(cents);

  useEffect(() => {
    const startValue = previousCentsRef.current;
    const endValue = cents;
    previousCentsRef.current = cents;

    if (startValue === endValue) {
      setDisplayCents(endValue);
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || durationMs <= 0) {
      setDisplayCents(endValue);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextValue = Math.round(startValue + (endValue - startValue) * eased);
      setDisplayCents(nextValue);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [cents, durationMs]);

  return (
    <span
      className={`tabular-money inline-block transition-[filter] duration-200 ${
        isBlurred ? 'select-none blur-md' : ''
      } ${className}`}
      style={style}
      aria-label={isBlurred ? 'Valor oculto' : undefined}
    >
      {formatCents(displayCents, { showSign, hideSymbol })}
    </span>
  );
}
