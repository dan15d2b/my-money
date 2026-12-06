import { useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP);

interface StaggerGroupProps {
  triggerKey: string;
  children: ReactNode;
  className?: string;
}

export function StaggerGroup({
  triggerKey,
  children,
  className = '',
}: StaggerGroupProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const root = containerRef.current;
      if (!root) return;

      const items = root.querySelectorAll('[data-stagger-item]');
      if (items.length === 0) return;

      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (prefersReducedMotion) {
        gsap.set(items, { opacity: 1, y: 0 });
        return;
      }

      gsap.fromTo(
        items,
        { opacity: 0, y: 10 },
        {
          opacity: 1,
          y: 0,
          duration: 0.28,
          stagger: 0.04,
          ease: 'power2.out',
          clearProps: 'transform',
        },
      );
    },
    { scope: containerRef, dependencies: [triggerKey] },
  );

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}
