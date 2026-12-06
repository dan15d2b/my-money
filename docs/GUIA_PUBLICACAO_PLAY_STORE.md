# Guia Completo de Publicação — My Money (Android / Google Play Store)

Este roteiro leva o projeto pronto do seu computador até a publicação oficial na **Google Play Store** e o servidor online 24h.

---

## Etapa 1 — Publicar o Micro-Backend (`server/`) na Nuvem

O micro-backend protege sua chave pré-paga de IA (`AI_API_KEY`) e as credenciais do Pluggy fora do APK.

### Opção recomendada: Render.com (plano gratuito ou Starter)
1. Suba este repositório para um repositório **privado** no GitHub *(confirme que `server/.env` NÃO está no commit — já está protegido no `.gitignore`)*.
2. Acesse [dashboard.render.com](https://dashboard.render.com) → **New + → Blueprint** e conecte seu repositório (ele lerá automaticamente o arquivo `server/render.yaml`).
3. Preencha as variáveis secretas no painel do Render:
   - `AI_PROVIDER` = `gemini` *(ou `openai`, `anthropic`, `groq`, `openrouter`)*
   - `AI_MODEL` = `gemini-3.5-flash-lite`
   - `AI_API_KEY` = *(sua chave pré-paga)*
   - `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` = *(suas credenciais comerciais da Pluggy quando ativadas)*
   - `PLUGGY_SANDBOX` = `false` *(em produção)*
4. Após o deploy, teste `https://SUA-URL.onrender.com/api/health` no navegador e confirme `"ok": true`.

---

## Etapa 2 — Apontar o App para o Backend de Produção

Na raiz do projeto (`c:\Users\brito\Desktop\APPFinanceiro - what' money`), crie um arquivo `.env.production` (não versionado):

```env
VITE_BACKEND_URL=https://SUA-URL.onrender.com
```

> **Importante:** Não defina `VITE_OWNER_DEV=true` em `.env.production` — assim o app publicado usa o fluxo comercial normal (7 dias grátis → Free ou Pro via Google Play).

Em seguida, gere o build otimizado e sincronize com o Android:

```powershell
npm run build
npx cap sync android
```

---

## Etapa 3 — Gerar APK (Teste) e AAB Assinado (Google Play) no Android Studio

1. Instale o **Android Studio** (se ainda não estiver instalado) com **Android SDK Platform 35** e **Build-Tools**.
2. Abra a pasta `android/` no Android Studio (`File → Open → ...\APPFinanceiro - what' money\android`).
3. Aguarde o *Gradle Sync* finalizar.

### 3.1. Testar no seu celular (APK Debug ou Release)
- Conecte o celular via USB (com Depuração USB ativa) e clique em **Run (▶)**, ou vá em **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

### 3.2. Gerar o `.aab` assinado para a Google Play Store
1. No menu superior: **Build → Generate Signed App Bundle / APK**.
2. Selecione **Android App Bundle (.aab)** → **Next**.
3. Em **Key store path**, clique em **Create new...** para criar sua chave de assinatura (`whatmoney-upload.jks`).
   - **Atenção máxima:** Guarde esse arquivo `.jks` e as senhas em local seguro (cofre de senhas + backup offline). Sem ele, você não consegue atualizar o app na loja.
4. Escolha a variante **`release`** (já configurada com ProGuard/R8 `minifyEnabled true` + `shrinkResources true`).
5. O Android Studio gerará `android/app/release/app-release.aab`.

---

## Etapa 4 — Configurar Assinaturas na Google Play Console

No **Google Play Console** (`play.google.com/console`), dentro do aplicativo `com.whatmoney.app`:

1. Vá em **Monetizar → Produtos → Assinaturas** e crie os IDs exatamente como estão em `src/core/entitlements.ts`:
   - `what_money_pro_monthly` — **R$ 14,90 / mês**
   - `what_money_pro_annual` — **R$ 119,90 / ano**
2. Vá em **Produtos no app (Compra única)** e crie:
   - `what_money_pro_lifetime` — **R$ 299,90 (pagamento único)**
3. Adicione o ícone `docs/play-store-icon-512.png` na ficha da loja e hospede `docs/POLITICA_DE_PRIVACIDADE.md` em uma URL pública (ex.: GitHub Pages ou seu site) para informar na Play Console.

---

## Etapa 5 — Respostas Prontas para "Segurança dos Dados" (Data Safety) na Play Console

| Pergunta da Play Console | Resposta para o My Money |
|---|---|
| O app coleta ou compartilha dados do usuário? | **Sim (coleta mínima para recursos Pro opcionais)** / **Compartilhamento com terceiros: Não** |
| Todos os dados em trânsito são criptografados? | **Sim (HTTPS/TLS)** |
| Os usuários podem solicitar a exclusão dos dados? | **Sim** (exclusão imediata local e desinstalação) |
| Dados financeiros armazenados em nuvem própria? | **Não** — banco 100% local criptografado com SQLCipher no aparelho |
| Permissões declaradas | `USE_BIOMETRIC` (desbloqueio biométrico opcional), `INTERNET` (IA Pro e Open Finance Pro) |
| Tipo de app financeiro | Controle financeiro pessoal (**não** concede empréstimos, não faz transferências e não armazena senhas bancárias) |

---

## Checklist Final Antes de Enviar para Revisão

- [ ] Atualizar o e-mail comercial em `docs/POLITICA_DE_PRIVACIDADE.md` e publicar a URL.
- [ ] Conferir que `.env.production` aponta para `VITE_BACKEND_URL` em HTTPS e **não** contém `VITE_OWNER_DEV`.
- [ ] Rodar `npm test`, `npm run build` e `npx cap sync android` sem erros.
- [ ] Testar o `.aab` na faixa **Teste Interno** da Google Play Console em um aparelho físico Android (verificando biometria, PIN, `FLAG_SECURE`, tema automático, gráfico de rosca, IA no Planejar e compra de teste).
