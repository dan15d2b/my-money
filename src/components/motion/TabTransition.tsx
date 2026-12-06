import { useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP);

interface TabTransitionProps {
  tabKey: string;
  children: ReactNode;
}

export function TabTransition({ tabKey, children }: TabTransitionProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const el = containerRef.current;
      if (!el) return;

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        gsap.set(el, { opacity: 1, y: 0 });
        return;
      }

      gsap.fromTo(
        el,
        { opacity: 0, y: 8 },
        {
          opacity: 1,
          y: 0,
          duration: 0.22,
          ease: 'power2.out',
          clearProps: 'transform',
        },
      );
    },
    { scope: containerRef, dependencies: [tabKey] },
  );

  return (
    <div ref={containerRef} className="min-h-full w-full">
      {children}
    </div>
  );
}
