import 'dotenv/config';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  AiProxyError,
  readAiConfigFromEnv,
  runBackendAiChat,
  type ChatTurn,
} from './aiProxy.js';
import {
  createPluggyConnectToken,
  isPluggyLiveConfigured,
  isPluggySandboxEnabled,
  syncPluggyItem,
} from './pluggyClient.js';

const app = express();
const PORT = Number.parseInt(process.env.PORT || '3001', 10);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

app.use(
  cors({
    origin: ALLOWED_ORIGIN === '*' ? true : ALLOWED_ORIGIN.split(','),
  }),
);
app.use(express.json({ limit: '512kb' }));

// Rate limiter leve em memória (30 req / minuto por IP)
const rateBucket = new Map<string, { count: number; resetAt: number }>();

function rateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || 'local';
  const now = Date.now();
  const entry = rateBucket.get(ip);

  if (!entry || entry.resetAt <= now) {
    rateBucket.set(ip, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }

  if (entry.count >= 30) {
    res.status(429).json({
      error: 'Muitas requisições em sequência. Aguarde alguns segundos.',
    });
    return;
  }

  entry.count += 1;
  next();
}

app.use('/api', rateLimit);

app.get('/api/health', (_req: Request, res: Response) => {
  const aiCfg = readAiConfigFromEnv();
  res.json({
    ok: true,
    service: 'my-money-backend',
    ai: {
      configured: Boolean(aiCfg.apiKey),
      provider: aiCfg.provider,
      model: aiCfg.model,
    },
    pluggy: {
      liveConfigured: isPluggyLiveConfigured(),
      sandboxEnabled: isPluggySandboxEnabled(),
    },
  });
});

app.post('/api/ai/chat', async (req: Request, res: Response) => {
  try {
    const body = req.body as {
      systemPrompt?: unknown;
      history?: unknown;
    };

    const systemPrompt =
      typeof body?.systemPrompt === 'string' ? body.systemPrompt.trim() : '';
    const rawHistory = Array.isArray(body?.history) ? body.history : [];

    const history: ChatTurn[] = rawHistory
      .filter(
        (m): m is ChatTurn =>
          Boolean(m) &&
          typeof m === 'object' &&
          ((m as ChatTurn).role === 'user' ||
            (m as ChatTurn).role === 'assistant') &&
          typeof (m as ChatTurn).content === 'string' &&
          (m as ChatTurn).content.trim().length > 0,
      )
      .slice(-16);

    if (!systemPrompt || history.length === 0) {
      res.status(400).json({
        error: 'Envie o contexto e ao menos uma mensagem para o assistente.',
      });
      return;
    }

    const result = await runBackendAiChat({ systemPrompt, history });
    res.json({
      reply: result.reply,
    });
  } catch (err: unknown) {
    if (err instanceof AiProxyError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Erro inesperado ao processar o assistente de IA.',
    });
  }
});

app.post('/api/pluggy/connect-token', async (req: Request, res: Response) => {
  try {
    const body = req.body as { itemId?: unknown; clientUserId?: unknown };
    const itemId =
      typeof body?.itemId === 'string' ? body.itemId.trim() : undefined;
    const clientUserId =
      typeof body?.clientUserId === 'string'
        ? body.clientUserId.trim()
        : undefined;
    const tokenPayload = await createPluggyConnectToken({
      itemId,
      clientUserId,
    });
    res.json(tokenPayload);
  } catch (err: unknown) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Falha ao gerar token de conexão Open Finance.',
    });
  }
});

app.post('/api/pluggy/sync', async (req: Request, res: Response) => {
  try {
    const body = req.body as { itemId?: unknown; forceRefresh?: unknown };
    const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : '';
    const forceRefresh = body?.forceRefresh === true;
    if (!itemId) {
      res.status(400).json({ error: 'Informe o itemId da conexão bancária.' });
      return;
    }

    const syncPayload = await syncPluggyItem(itemId, { forceRefresh });
    res.json(syncPayload);
  } catch (err: unknown) {
    res.status(502).json({
      error:
        err instanceof Error
          ? err.message
          : 'Falha ao sincronizar dados via Open Finance.',
    });
  }
});

app.listen(PORT, () => {
  const aiCfg = readAiConfigFromEnv();
  console.log(`[My Money Backend] Online em http://localhost:${PORT}`);
  console.log(
    `[IA] Provedor: ${aiCfg.provider} (${aiCfg.model}) | Chave configurada: ${
      aiCfg.apiKey ? 'SIM' : 'NÃO (preencha AI_API_KEY em server/.env)'
    }`,
  );
  console.log(
    `[Open Finance] Modo: ${
      isPluggyLiveConfigured()
        ? 'Pluggy Produção'
        : isPluggySandboxEnabled()
          ? 'Pluggy Sandbox (Demo)'
          : 'Desativado'
    }`,
  );
});
