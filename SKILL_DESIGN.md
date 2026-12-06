# SKILL_DESIGN.md — Sistema Visual & Experiência do Usuário (Fintech Mobile)

## 1. Identidade Visual e Propósito
Visual de aplicativo financeiro comercial pronto para a Google Play: **limpo, confiável, de leitura imediata e sem poluição visual**. O usuário precisa bater o olho na tela inicial e entender em 3 segundos quanto realmente pode gastar.

- **Suporte obrigatório a 2 temas:**
  - **Modo Escuro (Dark Mode — Padrão inicial):** Visual moderno de fintech (referência de alto contraste e conforto noturno).
  - **Modo Claro (Light Mode):** Visual limpo e clássico para quem prefere fundo branco durante o dia.

---

## 2. Paleta de Cores Semântica (Padrão Intuitivo de Finanças)

### Tema Escuro (Dark Mode)
- **Fundo Principal:** `#0D1117`
- **Cards / Superfícies:** `#161B22` com borda sutil `rgba(255, 255, 255, 0.08)`
- **Modais / Menus Elevados:** `#1F2733`
- **Texto Principal:** `#F3F4F6` | **Texto Secundário:** `#9CA3AF`

### Tema Claro (Light Mode)
- **Fundo Principal:** `#F4F6F9`
- **Cards / Superfícies:** `#FFFFFF` com borda `#E5E7EB` e sombra suave
- **Modais / Menus Elevados:** `#FFFFFF`
- **Texto Principal:** `#111827` | **Texto Secundário:** `#6B7280`

### Cores da Marca e Semântica Financeira (Válidas em ambos os temas)
- **Primária da Marca (Confiança / Navegação / Botão `+`):** Azul Royal `#2563EB` (Dark: `#3B82F6`)
- **Positivo / Receita / Conta Paga / Meta Batida:** Verde Esmeralda `#10B981` (Light: `#059669`)
- **Negativo / Despesa / Conta Vencida:** Vermelho Coral `#EF4444` (Dark: `#F43F5E`)
- **Atenção / Pendente / Alerta de Cheque Especial:** Âmbar `#F59E0B`
- **Projeção Futura / Cartão de Crédito:** Índigo `#6366F1` (linha tracejada no gráfico Realizado vs. Previsto)

---

## 3. Tipografia e Legibilidade Financeira
- **Fonte Principal:** `Inter` ou `Plus Jakarta Sans` (carregada localmente ou via Google Fonts com fallback limpo).
- **Alinhamento Numérico:** Todo valor em reais (`R$`) DEVE usar `font-variant-numeric: tabular-nums` para manter casas decimais alinhadas verticalmente.
- **Hierarquia Clara:**
  - Saldo Principal: `28px–32px`, `font-bold`, destaque absoluto no topo.
  - Valores de Cards: `18px–20px`, `font-semibold`.
  - Rótulos e Datas: `12px–13px`, cor secundária.
- **Privacidade:** Botão de olho no cabeçalho aplica `blur-md` suave em todos os valores monetários com um toque.

---

## 4. Layout e Ergonomia Mobile (Android)
- **Viewport de Referência:** `390x844` (com adaptação fluida até tablets e tela desktop).
- **Área de Toque Mínima:** `48x48px` em todos os botões, toggles e ícones clicáveis (padrão Google Play / Material Design).
- **Barra de Navegação Inferior Fixa (5 itens):**
  1. `Início` (Dashboard)
  2. `Extrato` (Lançamentos e filtros)
  3. **`+`** (Botão central destacado em Azul Royal para abrir o modal de Lançamento Rápido)
  4. `Cartões` (Limites, faturas e contas)
  5. `Planejar` (Contas fixas, Planejado vs. Real e Metas)
- **Calculadora de Lançamento:** Teclado numérico grande na metade inferior do modal, pensado para uso com uma só mão.

---

## 5. Diretrizes de Animação e Bibliotecas (60fps no Android)
- **React Bits (`reactbits.dev`):**
  - *CountUp* nos saldos principais ao abrir o app ou trocar o mês.
  - *Spotlight Card* ou *Tilt Card* sutil no card de destaque do Dashboard e nos Cartões de Crédito.
- **GSAP (`gsap-skills`):**
  - Entrada escalonada rápida (`stagger: 0.04s`) nos cards do Dashboard.
  - Transição suave ao alternar meses (`< Outubro >`) ou abas.
  - Sempre limpar animações via `useGSAP` ao desmontar telas.
- **LottieFiles (`motion-design-skill`):**
  - Microanimação de check ao salvar um lançamento ou pagar uma conta.
  - Ilustrações vetoriais leves em telas vazias (ex.: "Nenhuma conta atrasada este mês").
- **img2threejs (`img2threejs`):**
  - Uso pontual na tela de **Cartões** (visualização interativa do cartão principal), com fallback 2D automático para não pesar em celulares de entrada.
- **Acessibilidade e Performance:** Respeitar `prefers-reduced-motion`, evitar sombras pesadas em listas longas e manter rolagem fluida a 60fps.