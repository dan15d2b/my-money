# ARQUITETURA.md — Aplicativo de Controle Financeiro Pessoal (Android / Google Play)

## 1. Visão Geral e Stack Tecnológica
Aplicativo financeiro **Local-First (offline-first)** voltado para controle real de fluxo de caixa, cartões de crédito, prevenção contra cheque especial e projeção futura de saldo. Projetado para uso pessoal imediato e comercialização futura na Google Play Store.

- **Interface (Frontend):** React 19 + TypeScript + Vite
- **Estilização e Componentes:** Tailwind CSS v4 + React Bits (`https://reactbits.dev/`)
- **Animações e 3D:** GSAP (`gsap-skills`), LottieFiles (`motion-design-skill`) e Three.js (`img2threejs`)
- **Empacotamento Android:** Capacitor (gera `.apk` para testes e `.aab` para publicação na Google Play)
- **Banco de Dados Local:** SQLite nativo (`@capacitor-community/sqlite`) criptografado com **SQLCipher (AES-256)**
- **Gráficos:** Recharts ou Apache ECharts

---

## 2. Arquitetura de Segurança (Padrão Comercial / Google Play)
Por lidar com informações financeiras pessoais, o aplicativo segue rigorosamente estas camadas de proteção:

1. **Zero Senhas Bancárias:** O aplicativo nunca pede, acessa ou armazena senhas de banco. Os dados entram por lançamento rápido (com calculadora) ou importação local de arquivos OFX/CSV.
2. **Criptografia em Repouso (Banco Blindado):**
   - Todo o banco SQLite no Android é criptografado com **SQLCipher (AES-256)**.
   - A chave de criptografia é gerada automaticamente no primeiro acesso e guardada exclusivamente no cofre de hardware do celular (**Android Keystore** via `capacitor-secure-storage-plugin`). Nunca escrever chaves fixas no código.
3. **Autenticação e Privacidade na Tela:**
   - Desbloqueio por **Biometria Nativa** (impressão digital ou rosto via `capacitor-native-biometric`) com alternativa de PIN (salvo apenas como hash seguro PBKDF2/Argon2).
   - **Privacy Screen (`FLAG_SECURE`):** Borra a tela quando o app vai para segundo plano (lista de apps recentes) e permite bloquear capturas de tela.
   - Bloqueio automático configurável após inatividade (padrão: 2 minutos).
4. **Proteção do Aplicativo Publicado (Release):**
   - Ofuscação de código ativada com **ProGuard / R8** no `build.gradle`.
   - `android:allowBackup="false"` no `AndroidManifest.xml` para impedir extração do banco via cabo USB/ADB.
   - Backup manual criptografado exportável pelo próprio usuário (arquivo `.finbak` protegido por senha definida por ele).

---

## 3. Modelo Comercial (Freemium + 7 Dias Grátis)
O controle de recursos liberados fica centralizado em `src/core/entitlements.ts` (`EntitlementService`), preparado para integração com **Google Play Billing** (ou RevenueCat) na Fase 7.

- **Estados do plano:**
  - `TRIAL_ACTIVE`: 7 dias iniciais com 100% dos recursos Pro liberados automaticamente.
  - `FREE`: Após o 7º dia sem assinatura. **Regra de ouro: nenhum dado já cadastrado é apagado**, apenas recursos avançados e novos cadastros acima do limite ficam bloqueados para upgrade.
  - `PRO`: Assinatura ativa (Mensal / Anual / Vitalício).
  - `OWNER_DEV`: Modo de desenvolvimento/uso pessoal controlado por variável de ambiente para uso irrestrito antes da publicação.

- **Divisão de Recursos:**
  - **Gratuito (Sempre livre):** Lançamentos manuais ilimitados, Saldo Livre Real, visão mensal básica, até 2 contas bancárias, 1 cartão de crédito, até 5 contas fixas e 1 meta.
  - **Pro (7 dias grátis + Assinatura):** Contas ilimitadas + alerta de juros de Cheque Especial, cartões ilimitados + projeção de faturas futuras + Cartão 3D, contas fixas e metas ilimitadas, gráfico de projeção futura (3, 6 e 12 meses) + Insights automáticos, Importador de Extratos OFX/CSV e Backup Criptografado.

---

## 4. Módulos Funcionais do Aplicativo

### Módulo A: Visão Geral (Dashboard)
- **Seletor de Mês (`< Mês >`)** e **Botão de Privacidade (Olho)** para esconder valores instantaneamente.
- **Linha do Tempo do Mês:** Saldo Inicial -> Saldo Atual -> Saldo Previsto para o fim do mês.
- **Card de Saldo Livre Real:** Fórmula `Saldo nas Contas - Contas Fixas Pendentes - Fatura Atual do Cartão`.
- **Resumo Rápido (4 indicadores):** Receitas, Despesas Pagas, A Pagar e Saldo Atual.
- **Alerta de Pendências:** Aviso direto de contas vencidas e contas que vencem hoje, com botão "Verificar".
- **Gráfico Realizado vs. Previsto:** Linha sólida até a data de "Hoje" e linha tracejada projetando o restante do mês, combinada com barras diárias de entradas e saídas.
- **Card de Insights:** Resumo inteligente do mês (ex.: quanto saiu em juros/cheque especial, categorias que mais consumiram o orçamento e percentual de gastos essenciais).

### Módulo B: Contas & Proteção contra Cheque Especial
- Cadastro de contas (Conta Corrente, Dinheiro/Carteira, Poupança, Reserva).
- **Separação Real vs. Limite:** Campo separado para *Limite de Cheque Especial*. O saldo exibido no painel principal nunca soma o limite bancário ao dinheiro real; se a conta ficar negativa, mostra alerta visual de uso do cheque especial e estimativa de juros.

### Módulo C: Cartões de Crédito
- Cadastro com Limite Total, Dia de Fechamento, Dia de Vencimento e Conta de pagamento padrão.
- Visualização clara de Limite Disponível vs. Fatura Atual.
- **Motor de Parcelamento:** Ao registrar uma compra em `N` parcelas, o sistema distribui automaticamente os valores nas `N` faturas futuras corretas conforme o dia de fechamento.
- Ação **Pagar Fatura:** Quita a fatura debitando da conta escolhida sem duplicar a despesa nos relatórios.

### Módulo D: Lançamento Rápido (Calculadora Integrada) & Extrato
- Modal de adição rápida acionado pelo botão `+` com 3 abas: **Despesa | Desp. Cartão | Receita**.
- **Calculadora integrada** no teclado numérico (permite digitar contas simples como `45+12,50`).
- Opções por lançamento: `Efetivada (Pago/Pendente)`, `Fixa (Recorrente)`, `Parcelada (Nx)`, `Essencial (Sim/Não)` e `Lembrete de pagamento`.
- **Extrato:** Lista cronológica com busca, filtros (conta, cartão, categoria, status) e baixa rápida de pendências.

### Módulo E: Planejamento, Contas Fixas e Metas
- **Checklist de Contas Fixas do Mês:** Lista com caixas de seleção para marcar rapidamente o que já foi pago.
- **Fluxo Planejado vs. Real:** Gráfico comparativo entre o valor planejado e o valor real gasto em categorias-chave (Luz, Água, Mercado, Alimentação, etc.).
- **Metas e Reserva de Emergência:** Valor da meta, guardado no mês, total acumulado e valor restante.

### Módulo F: Importador de Extratos (OFX / CSV)
- Importação 100% local de arquivos exportados do banco ou da fatura do cartão.
- **Deduplicação automática:** Gera uma assinatura única (`import_hash`) baseada em data + valor + descrição para nunca importar o mesmo lançamento duas vezes.

---

## 5. Modelo de Dados (SQLite)
> Todos os valores monetários são armazenados como números inteiros em **centavos (`INTEGER`)** para evitar falhas de arredondamento.

- `accounts`: `id, name, type, initial_balance_cents, overdraft_limit_cents, overdraft_rate_monthly, color, icon, archived, created_at`
- `credit_cards`: `id, name, credit_limit_cents, closing_day, due_day, default_account_id, color, created_at`
- `categories`: `id, name, type ('income'|'expense'), is_essential, icon, color, monthly_budget_cents`
- `transactions`: `id, type ('income'|'expense'|'card_expense'|'transfer'), amount_cents, description, date, due_date, is_paid, is_fixed, is_essential, account_id, card_id, category_id, installment_group_id, installment_current, installment_total, import_hash, created_at`
- `goals`: `id, name, target_amount_cents, current_amount_cents, monthly_target_cents, deadline, type, color`
- `app_settings`: `key, value` (armazena tema claro/escuro, início do trial de 7 dias, configurações de bloqueio e status de assinatura)

---

## 6. Estrutura de Pastas do Projeto
- `src/`
  - `core/`
    - `currency.ts` — Formatação e cálculos seguros em centavos
    - `financeEngine.ts` — Saldo Livre Real, faturas, parcelas e projeções
    - `entitlements.ts` — Controle de Trial (7 dias), Free, Pro e OWNER_DEV
  - `database/`
    - `schema.sql` — Definição das tabelas SQLite
    - `adapter.ts` — Abstração única (Web/IndexedDB no preview; SQLCipher no Android)
    - `seed.ts` — Dados de demonstração para testes visuais
    - `repositories/` — Consultas organizadas por módulo
  - `security/`
    - `auth.ts` — Biometria nativa + PIN
    - `privacy.ts` — Privacy Screen (FLAG_SECURE) e auto-bloqueio
    - `backup.ts` — Exportação/importação de backup criptografado
  - `components/`
    - `ui/` — Botões, inputs, modais e componentes do React Bits
    - `motion/` — Wrappers GSAP e animações Lottie
    - `charts/` — Gráficos (Realizado vs Previsto, Rosca, Barras)
    - `billing/` — Componente `<ProGate>` e tela de apresentação do plano Pro
  - `features/`
    - `dashboard/` — Tela Início
    - `transactions/` — Tela Extrato + Modal Calculadora
    - `accounts/` — Contas e Cheque Especial
    - `cards/` — Cartões, Faturas e Cartão 3D
    - `planning/` — Contas Fixas, Planejado vs Real e Metas
    - `importer/` — Importador OFX/CSV
    - `settings/` — Tema, Segurança, Backup e Assinatura
  - `App.tsx` — Raiz da aplicação