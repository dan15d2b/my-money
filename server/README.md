# What' Money — Micro-Backend Unificado (IA + Open Finance Brasil)

Este servidor leve protege 100% das suas chaves pré-pagas fora do aplicativo Android/Web:

- **`POST /api/ai/chat`** — Proxy do Agente Financeiro usando a **sua única API pré-paga** configurada em `server/.env` (o cliente nunca vê chaves ou seletores de LLM).
- **`POST /api/pluggy/connect-token`** — Gera o token seguro do Pluggy Connect (Open Finance Brasil, regulado pelo Banco Central — o app nunca toca na senha do banco).
- **`POST /api/pluggy/sync`** — Sincroniza contas, limites de cheque especial, cartões de crédito e lançamentos automáticos.

## Como configurar localmente

1. Copie `.env.example` para `.env`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Preencha sua chave pré-paga de IA em `server/.env`:
   ```env
   AI_PROVIDER=gemini
   AI_API_KEY=SUA_CHAVE_AQUI
   AI_MODEL=gemini-2.5-flash
   ```
   *(Também suporta `openai`, `anthropic`, `groq` ou `openrouter`.)*
3. *(Opcional)* Para bancos reais via Open Finance Brasil, crie uma conta em [dashboard.pluggy.ai](https://dashboard.pluggy.ai) e preencha `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET`. Enquanto estiverem vazios com `PLUGGY_SANDBOX=true`, o modo **Sandbox** permite testar o fluxo completo imediatamente.
4. Inicie o servidor:
   ```powershell
   npm install
   npm run dev
   ```

## Deploy em produção (Render, Railway ou Fly.io)

- Comando de build: `npm run build`
- Comando de start: `npm start`
- Defina a URL publicada no app mobile via variável `VITE_BACKEND_URL=https://sua-api.onrender.com`.
