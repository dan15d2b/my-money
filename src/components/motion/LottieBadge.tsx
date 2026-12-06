import { useEffect, useState } from 'react';
import Lottie from 'lottie-react';

interface LottieBadgeProps {
  animationData: object;
  loop?: boolean;
  size?: number;
  className?: string;
  ariaLabel?: string;
}

export function LottieBadge({
  animationData,
  loop = false,
  size = 44,
  className = '',
  ariaLabel,
}: LottieBadgeProps) {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);

    const listener = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', listener);
    return () => mq.removeEventListener('change', listener);
  }, []);

  return (
    <div
      className={`shrink-0 ${className}`}
      style={{ width: size, height: size }}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
    >
      <Lottie
        animationData={animationData}
        loop={reducedMotion ? false : loop}
        autoplay={!reducedMotion}
        style={{ width: size, height: size }}
      />
    </div>
  );
}
