export type TabId = 'inicio' | 'extrato' | 'novo' | 'cartoes' | 'planejar';

export interface NavItemConfig {
  id: TabId;
  label: string;
  ariaLabel: string;
  isPrimaryAction?: boolean;
}

export const NAV_ITEMS: readonly NavItemConfig[] = [
  {
    id: 'inicio',
    label: 'Início',
    ariaLabel: 'Ir para Visão Geral (Início)',
  },
  {
    id: 'extrato',
    label: 'Extrato',
    ariaLabel: 'Ir para Extrato e Lançamentos',
  },
  {
    id: 'novo',
    label: 'Novo',
    ariaLabel: 'Abrir Lançamento Rápido',
    isPrimaryAction: true,
  },
  {
    id: 'cartoes',
    label: 'Cartões',
    ariaLabel: 'Ir para Cartões e Contas',
  },
  {
    id: 'planejar',
    label: 'Planejar',
    ariaLabel: 'Ir para Planejamento e Metas',
  },
] as const;
