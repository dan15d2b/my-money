export type BackendAiProvider =
  | 'gemini'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'openrouter';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiProxyConfig {
  provider: BackendAiProvider;
  apiKey: string;
  model: string;
}

const DEFAULT_MODELS: Record<BackendAiProvider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'google/gemini-2.5-flash',
};

const OPENAI_COMPATIBLE_URLS: Record<'openai' | 'groq' | 'openrouter', string> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

export function readAiConfigFromEnv(): AiProxyConfig {
  const rawProvider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  const provider: BackendAiProvider =
    rawProvider === 'openai' ||
    rawProvider === 'anthropic' ||
    rawProvider === 'groq' ||
    rawProvider === 'openrouter'
      ? rawProvider
      : 'gemini';

  const apiKey = (process.env.AI_API_KEY || '').trim();
  let model = (process.env.AI_MODEL || DEFAULT_MODELS[provider]).trim();
  // Migra automaticamente o modelo legado descontinuado para novas chaves Gemini
  if (provider === 'gemini' && model === 'gemini-2.5-flash') {
    model = 'gemini-3.5-flash-lite';
  }

  return { provider, apiKey, model };
}

export class AiProxyError extends Error {
  statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'AiProxyError';
    this.statusCode = statusCode;
  }
}

function mapUpstreamError(status: number, bodyText: string): AiProxyError {
  if (status === 401 || status === 403) {
    return new AiProxyError(
      'Chave de API da IA inválida ou sem permissão no servidor (verifique server/.env).',
      502,
    );
  }
  if (status === 429) {
    return new AiProxyError(
      'Limite de créditos ou requisições da API de IA atingido no momento. Tente novamente em instantes.',
      429,
    );
  }
  const snippet = bodyText.slice(0, 180).trim();
  return new AiProxyError(
    `Erro ao consultar o provedor de IA (${status})${snippet ? `: ${snippet}` : '.'}`,
    502,
  );
}

export async function runBackendAiChat(params: {
  systemPrompt: string;
  history: readonly ChatTurn[];
}): Promise<{ reply: string; provider: BackendAiProvider; model: string }> {
  const cfg = readAiConfigFromEnv();

  if (!cfg.apiKey) {
    throw new AiProxyError(
      'Assistente de IA aguardando configuração: adicione sua AI_API_KEY pré-paga em server/.env e reinicie o servidor.',
      503,
    );
  }

  if (cfg.provider === 'gemini') {
    const callGemini = async (targetModel: string) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      return fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: params.systemPrompt }],
          },
          contents: params.history.map((msg) => ({
            role: msg.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: msg.content }],
          })),
          generationConfig: {
            temperature: 0.4,
          },
        }),
      });
    };

    let usedModel = cfg.model;
    let response = await callGemini(usedModel);

    if (response.status === 404) {
      const errText = await response.text();
      const suggestedMatch = /use\s+models\/([a-zA-Z0-9._-]+)/i.exec(errText);
      const fallbackModel = suggestedMatch?.[1];
      if (fallbackModel && fallbackModel !== usedModel) {
        usedModel = fallbackModel;
        response = await callGemini(usedModel);
      } else {
        throw mapUpstreamError(404, errText);
      }
    }

    if (!response.ok) {
      throw mapUpstreamError(response.status, await response.text());
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const reply = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!reply) {
      throw new AiProxyError('O modelo de IA retornou uma resposta vazia.', 502);
    }

    return { reply, provider: cfg.provider, model: usedModel };
  }

  if (cfg.provider === 'anthropic') {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: 1024,
        system: params.systemPrompt,
        messages: params.history.map((msg) => ({
          role: msg.role,
          content: msg.content,
        })),
      }),
    });

    if (!response.ok) {
      throw mapUpstreamError(response.status, await response.text());
    }

    const data = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const reply = data.content
      ?.filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('\n')
      .trim();

    if (!reply) {
      throw new AiProxyError('O modelo de IA retornou uma resposta vazia.', 502);
    }

    return { reply, provider: cfg.provider, model: cfg.model };
  }

  // OpenAI / Groq / OpenRouter (Chat Completions)
  const baseUrl = OPENAI_COMPATIBLE_URLS[cfg.provider];
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${cfg.apiKey}`,
  };
  if (cfg.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://whatmoney.app';
    headers['X-Title'] = 'My Money';
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: cfg.model,
      temperature: 0.4,
      messages: [
        { role: 'system', content: params.systemPrompt },
        ...params.history.map((msg) => ({
          role: msg.role,
          content: msg.content,
        })),
      ],
    }),
  });

  if (!response.ok) {
    throw mapUpstreamError(response.status, await response.text());
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const reply = data.choices?.[0]?.message?.content?.trim();

  if (!reply) {
    throw new AiProxyError('O modelo de IA retornou uma resposta vazia.', 502);
  }

  return { reply, provider: cfg.provider, model: cfg.model };
}
