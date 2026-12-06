# CLAUDE.md — PROTOCOLO RIGOROSO DE EXECUÇÃO (LEITURA OBRIGATÓRIA)

> **ATENÇÃO AGENTE (GOOGLE ANTIGRAVITY):**
> Velocidade NÃO é o objetivo aqui. **Qualidade comercial, segurança rigorosa e obediência exata ao roteiro são obrigatórias.**
> Você está ESTRITAMENTE PROIBIDO de pular fases, adiantar código de fases futuras, simplificar telas para terminar rápido ou alterar regras definidas nestes arquivos.

---

## 1. CLÁUSULAS PÉTREAS (IMUTÁVEIS — NÃO PODEM SER VIOLADAS)

1. **DINHEIRO SEMPRE EM CENTAVOS:** Jamais usar números decimais (`float`) para cálculos ou armazenamento financeiro. Todo valor é armazenado e calculado em `amount_cents` (inteiro) e formatado como `R$` apenas na exibição (`Intl.NumberFormat('pt-BR')`).
2. **SEGURANÇA INEGOCIÁVEL:** Nunca pedir senhas bancárias. Nunca armazenar PINs, chaves de criptografia ou dados sensíveis em `localStorage` puro. No modo navegador (`npm run dev`), usar adaptador local de desenvolvimento; no Android (`Capacitor.isNativePlatform() === true`), usar obrigatoriamente SQLCipher + Android Keystore.
3. **ZERO ATALHOS E ZERO PLACEHOLDERS:** É proibido deixar `// TODO`, `// implementar depois`, botões que não executam nada ao clicar ou valores estáticos falsos quando a fase exigir dados vindos do banco.
4. **FIDELIDADE TOTAL AO DESIGN SYSTEM:** Seguir rigorosamente o `SKILL_DESIGN.md` (incluindo suporte completo a Modo Escuro e Modo Claro, hierarquia visual, espaçamentos e área mínima de toque mobile).
5. **PREVIEW SEMPRE FUNCIONANDO:** Ao final de toda fase, `npx tsc --noEmit`, `npm run build` e `npm run dev` DEVEM rodar sem erros, garantindo visualização imediata no navegador (modo celular `390x844`).
6. **USO CORRETO DAS SKILLS E BIBLIOTECAS:** Aplicar as boas práticas das seguintes referências técnicas:
   - **React Bits** (`https://reactbits.dev/`) — componentes interativos e microdetalhes visuais.
   - **GSAP Skills** (`https://github.com/greensock/gsap-skills`) — transições e animações com limpeza correta (`useGSAP` / `gsap.context()`).
   - **LottieFiles Motion Design Skill** (`https://github.com/lottiefiles/motion-design-skill`) — feedback animado de ações, entrada suave de cards/modais e ilustrações de tela vazia.
   - **img2threejs** (`https://github.com/img2threejs/img2threejs`) — apenas para o componente opcional de Cartão de Crédito 3D (com fallback 2D leve para aparelhos simples).
7. **ISOLAMENTO DE FASES APROVADAS:** Não modificar arquivos de fases já aprovadas pelo usuário sem antes explicar o motivo e pedir autorização explícita.

---

## 2. PROTOCOLO DE EXECUÇÃO TRAVADA (STOP GATES)

Em TODA fase, execute obrigatoriamente estes 4 passos na ordem exata:

### Passo A — Plano Antes do Código (Obrigatório)
Antes de criar ou editar qualquer arquivo, apresente no chat:
1. Qual fase exata será executada.
2. Lista completa dos arquivos que serão criados ou alterados.
3. O que entra nesta fase e o que **fica de fora** (para fases seguintes).
4. **PARE e aguarde o usuário aprovar o plano** antes de escrever código.

### Passo B — Execução Cirúrgica
Implemente exatamente o plano aprovado. Não adicione recursos extras não pedidos, não antecipe fases futuras e não corte recursos previstos na fase atual.

### Passo C — Auto-Auditoria Obrigatória
Antes de responder ao usuário, verifique e reporte no chat:
- [ ] `npx tsc --noEmit` passou com 0 erros?
- [ ] `npm run build` passou com 0 erros?
- [ ] A tela funciona bem em `390x844` (sem corte lateral ou botões sobrepostos)?
- [ ] A tela funciona corretamente tanto no **Modo Escuro** quanto no **Modo Claro**?
- [ ] Todos os botões visíveis na tela respondem a cliques reais?

### Passo D — TRAVA DE PARADA (STOP GATE)
Encerre sempre com:
1. Resumo direto do que foi construído.
2. **Roteiro de Teste Visual:** passo a passo simples (em linguagem clara) do que o usuário deve clicar no navegador (`http://localhost:5173`) para validar que tudo funciona.
3. A frase final exata:
   > **"AGUARDANDO SUA APROVAÇÃO — teste no navegador e digite 'APROVADO' para liberar a próxima fase, ou me diga o que ajustar."**

> **REGRA DE OURO:** Enquanto o usuário não digitar explicitamente **"APROVADO"**, é proibido iniciar o planejamento ou o código da próxima fase.

---

## 3. ROTEIRO FECHADO DE FASES (NÃO PULAR, NÃO FUNDIR)

### FASE 0 — Alicerce, Tema (Escuro/Claro) e Navegação Base
- Criar projeto Vite + React + TypeScript + Tailwind CSS v4 + Capacitor (Android).
- Criar estrutura de pastas exata do `ARQUITETURA.md`.
- Configurar fontes, tokens CSS de Modo Escuro e Modo Claro (`SKILL_DESIGN.md`), alternador de tema e barra de navegação inferior fixa com 5 abas (`Início`, `Extrato`, `+`, `Cartões`, `Planejar`).
- **Critério de Aceite:** Abre em `localhost:5173` em formato celular, troca entre as abas e alterna entre Tema Escuro e Tema Claro sem erros no console.

### FASE 1 — Banco de Dados Local + Motor Financeiro
- Implementar `schema.sql` e o adaptador híbrido (`DatabaseAdapter`: persistência local no navegador para preview e pronto para SQLite nativo no Android).
- Implementar `currency.ts` e `financeEngine.ts` (Saldo Livre Real, separação de Cheque Especial, motor de parcelamento por data de fechamento e cálculo de projeção diária).
- Criar dados de demonstração opcionais (`seed.ts`) acionáveis por botão em Configurações.
- **Critério de Aceite:** Dados sobrevivem ao recarregar a página (`F5`) e todos os cálculos do motor passam em testes automatizados.

### FASE 2 — Camada Comercial (Freemium + 7 Dias Grátis + Modo Proprietário)
- Implementar `EntitlementService` (`TRIAL_ACTIVE`, `FREE`, `PRO`, `OWNER_DEV`).
- Criar componente `<ProGate>` (bloqueia visualmente recursos Pro quando o trial expira, sem apagar dados do usuário) e a tela de apresentação do plano Pro.
- Adicionar chave de simulação temporária nas Configurações (modo dev) para testar o app como `Trial`, `Free` e `Pro`.
- **Critério de Aceite:** Alternar entre `Free` e `Pro` no simulador bloqueia e libera corretamente os recursos marcados.

### FASE 3 — Tela Início (Dashboard Completo)
- Construir a visão geral completa: seletor de mês, botão olho (ocultar valores), linha do tempo (`Inicial -> Atual -> Previsto`), destaque de **Saldo Livre Real**, grid de 4 mini-cards (`Receitas`, `Pagas`, `A Pagar`, `Saldo Atual`), alerta de pendências (vencidas/hoje), gráfico **Realizado vs. Previsto** e card de **Insights**.
- Aplicar contadores animados (React Bits), entrada escalonada suave (GSAP) e estados vazios/feedback (Lottie).
- **Critério de Aceite:** Mudar o mês atualiza todos os cards e gráficos; botão olho aplica blur em todos os números.

### FASE 4 — Lançamento Rápido (Calculadora) + Tela Extrato
- Criar modal acionado pelo `+` com 3 abas (`Despesa`, `Desp. Cartão`, `Receita`) e teclado numérico estilo calculadora.
- Incluir toggles: `Efetivada`, `Fixa`, `Parcelada (Nx)`, `Essencial` e `Lembrete`.
- Criar tela **Extrato** com busca, filtros (conta, cartão, categoria, pago/pendente) e botão rápido para dar baixa em contas pendentes.
- **Critério de Aceite:** Lançar uma compra em 3x no cartão gera automaticamente as 3 parcelas nos meses seguintes e atualiza o Dashboard na hora.

### FASE 5 — Contas (Cheque Especial) e Cartões de Crédito
- Tela/Seção **Contas:** Saldo real de cada conta separado do limite de Cheque Especial; aviso visual claro quando o saldo ficar negativo (mostrando limite usado e estimativa de juros).
- Tela **Cartões:** Cartão visual interativo (com opção 3D leve via `img2threejs` + fallback 2D), barra de limite usado/disponível, navegação por faturas atuais e futuras, e botão **Pagar Fatura**.
- **Critério de Aceite:** Pagar fatura debita o valor da conta bancária selecionada e marca a fatura como paga sem duplicar despesas.

### FASE 6 — Planejamento, Metas e Importador OFX/CSV
- Checklist interativo de **Contas Fixas do Mês**.
- Gráfico comparativo **Planejado vs. Real** por categoria.
- Módulo de **Metas e Reserva de Emergência** (meta, guardado no mês, acumulado, faltante).
- **Importador OFX/CSV** 100% local com pré-visualização, deduplicação por `import_hash` e proteção via `<ProGate>`.
- **Critério de Aceite:** Importar o mesmo arquivo duas vezes seguidas ignora 100% das duplicatas.

### FASE 7 — Blindagem Android, Google Play Billing e Build APK/AAB
- Ativar SQLCipher (AES-256) com chave no Android Keystore.
- Ativar Biometria Nativa + PIN de fallback + Privacy Screen (`FLAG_SECURE`) + auto-bloqueio.
- Configurar `android:allowBackup="false"`, ProGuard/R8 e exportação/importação de backup criptografado.
- Conectar `EntitlementService` à estrutura de **Google Play Billing** (pronta para IDs de produto da Play Console).
- Sincronizar com Android Studio (`npx cap sync android`) e validar build no Emulador Android.

---

## 4. REGRA DE DÚVIDA
Sempre que surgir qualquer ambiguidade sobre regra financeira ou comportamento de tela, **PARE e faça no máximo 2 perguntas objetivas em linguagem simples** antes de programar.