import { useRef, useState, type MouseEvent } from 'react';
import { Wifi } from 'lucide-react';
import { formatCents } from '../../core/currency';
import type { CreditCard } from '../../types/finance';

interface CreditCardTilt2DProps {
  card: CreditCard;
  availableLimitCents: number;
  isHidden: boolean;
}

export function CreditCardTilt2D({
  card,
  availableLimitCents,
  isHidden,
}: CreditCardTilt2DProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rotateX: 0, rotateY: 0 });
  const [glare, setGlare] = useState({ x: 50, y: 50, opacity: 0 });

  const handleMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;

    setTilt({
      rotateX: (0.5 - py) * 12,
      rotateY: (px - 0.5) * 16,
    });
    setGlare({ x: px * 100, y: py * 100, opacity: 0.22 });
  };

  const handleMouseLeave = () => {
    setTilt({ rotateX: 0, rotateY: 0 });
    setGlare({ x: 50, y: 50, opacity: 0 });
  };

  return (
    <div style={{ perspective: '900px' }} className="mx-auto w-[92%]">
      <div
        ref={cardRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className="relative flex aspect-[1.62/1] w-full flex-col justify-between overflow-hidden rounded-2xl p-4 text-white transition-transform duration-200 ease-out"
        style={{
          transform: `rotateX(${tilt.rotateX}deg) rotateY(${tilt.rotateY}deg)`,
          background: `linear-gradient(135deg, ${card.color} 0%, #0f172a 100%)`,
          boxShadow: '0 12px 26px rgba(0, 0, 0, 0.24)',
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-200"
          style={{
            opacity: glare.opacity,
            background: `radial-gradient(circle at ${glare.x}% ${glare.y}%, rgba(255,255,255,0.6), transparent 60%)`,
          }}
        />

        <div className="relative z-10 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-medium uppercase tracking-widest text-white/70">
              Cartão de Crédito
            </p>
            <h3 className="mt-0.5 truncate text-base font-bold tracking-tight text-white">
              {card.name}
            </h3>
          </div>
          <Wifi
            className="h-4 w-4 shrink-0 rotate-90 text-white/75"
            aria-hidden="true"
          />
        </div>

        <div className="relative z-10 flex items-center gap-3">
          <div className="h-6 w-9 rounded-md border border-white/30 bg-white/15 backdrop-blur-xs" />
          <span className="text-xs font-medium tracking-[0.2em] text-white/75">
            •••• •••• ••••
          </span>
        </div>

        <div className="relative z-10 flex items-end justify-between gap-2">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-white/70">
              Limite disponível
            </p>
            <p
              className={`tabular-money text-sm font-bold text-white transition-[filter] duration-200 ${
                isHidden ? 'select-none blur-md' : ''
              }`}
            >
              {formatCents(availableLimitCents)}
            </p>
          </div>

          <div className="text-right text-[11px] text-white/80">
            <p>Fecha dia {String(card.closingDay).padStart(2, '0')}</p>
            <p className="font-semibold text-white">
              Vence dia {String(card.dueDay).padStart(2, '0')}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
