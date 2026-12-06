import { Calculator } from 'lucide-react';
import { EmptyTabShell } from '../../components/ui/EmptyTabShell';

export function QuickAddTab() {
  return (
    <EmptyTabShell
      icon={Calculator}
      title="Lançamento Rápido (+)"
      subtitle="Registro ágil com teclado estilo calculadora pensado para uso com uma só mão."
      phaseLabel="Fase 4"
      highlights={[
        '3 abas: Despesa, Desp. Cartão e Receita',
        'Calculadora numérica integrada com valores em centavos inteiros',
        'Opções de Efetivada, Fixa, Parcelada (Nx), Essencial e Lembrete',
      ]}
    />
  );
}
