import { timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  linkPluggyItemsToUser,
  recordBankWebhookEventInFirestore,
  resolveUserUidForPluggyItem,
  type BankWebhookSignal,
} from './firebaseAdmin.js';
import { fetchPluggyItemClientUserId } from './pluggyClient.js';

export interface ParsedPluggyWebhook extends BankWebhookSignal {
  clientUserId?: string;
}

const SYNC_TRIGGER_EVENTS = new Set([
  'item/created',
  'item/updated',
  'item/login_succeeded',
  'transactions/created',
  'transactions/updated',
  'transactions/deleted',
  'item/error',
  'item/waiting_user_input',
]);

const MAX_IN_MEMORY_EVENTS = 2000;
const latestEventByItemId = new Map<string, ParsedPluggyWebhook>();

interface SseSubscriber {
  res: Response;
  itemIds: Set<string>;
}
const sseSubscribers = new Set<SseSubscriber>();

export function isPluggyWebhookSecretConfigured(): boolean {
  return Boolean(process.env.PLUGGY_WEBHOOK_SECRET?.trim());
}

export function getConfiguredWebhookPublicUrl(): string | undefined {
  const explicit = process.env.PLUGGY_WEBHOOK_URL?.trim();
  if (explicit && explicit.startsWith('https://')) {
    return explicit;
  }
  const backendBase = process.env.PUBLIC_BACKEND_URL?.trim().replace(/\/+$/, '');
  if (!backendBase || !backendBase.startsWith('https://')) {
    return undefined;
  }
  const secret = process.env.PLUGGY_WEBHOOK_SECRET?.trim();
  const url = `${backendBase}/api/pluggy/webhook`;
  return secret ? `${url}?secret=${encodeURIComponent(secret)}` : url;
}

function safeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Valida o segredo configurado em `PLUGGY_WEBHOOK_SECRET` (via cabeçalho HTTP ou query `?secret=`).
 * Se `PLUGGY_WEBHOOK_SECRET` não estiver definido, permite a entrega (com aviso no log) para não bloquear testes iniciais.
 */
export function verifyPluggyWebhookSecret(req: Request): boolean {
  const expected = process.env.PLUGGY_WEBHOOK_SECRET?.trim();
  if (!expected) {
    return true;
  }

  const candidates: string[] = [];
  const headerSecret = req.header('x-webhook-secret') ?? req.header('x-pluggy-webhook-secret');
  if (headerSecret) candidates.push(headerSecret.trim());

  const authHeader = req.header('authorization');
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    candidates.push(authHeader.slice(7).trim());
  }

  const querySecret = typeof req.query?.secret === 'string' ? req.query.secret.trim() : '';
  if (querySecret) candidates.push(querySecret);

  return candidates.some((candidate) => safeCompareStrings(candidate, expected));
}

export function parsePluggyWebhookPayload(body: unknown): ParsedPluggyWebhook | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  const dataObj =
    raw.data && typeof raw.data === 'object'
      ? (raw.data as Record<string, unknown>)
      : null;

  const event = typeof raw.event === 'string' ? raw.event.trim() : '';
  const itemId =
    typeof raw.itemId === 'string' && raw.itemId.trim()
      ? raw.itemId.trim()
      : typeof dataObj?.itemId === 'string' && dataObj.itemId.trim()
        ? dataObj.itemId.trim()
        : '';

  if (!event || !itemId) return null;

  const eventId =
    typeof raw.eventId === 'string' && raw.eventId.trim()
      ? raw.eventId.trim()
      : typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const accountId =
    typeof raw.accountId === 'string' && raw.accountId.trim()
      ? raw.accountId.trim()
      : typeof dataObj?.accountId === 'string' && dataObj.accountId.trim()
        ? dataObj.accountId.trim()
        : undefined;

  const clientUserId =
    typeof raw.clientUserId === 'string' && raw.clientUserId.trim()
      ? raw.clientUserId.trim()
      : typeof dataObj?.clientUserId === 'string' && dataObj.clientUserId.trim()
        ? dataObj.clientUserId.trim()
        : undefined;

  const rawError = raw.error;
  let errorMsg: string | undefined;
  if (typeof rawError === 'string' && rawError.trim()) {
    errorMsg = rawError.trim().slice(0, 200);
  } else if (rawError && typeof rawError === 'object') {
    const errRec = rawError as Record<string, unknown>;
    const msg =
      typeof errRec.message === 'string'
        ? errRec.message
        : typeof errRec.code === 'string'
          ? errRec.code
          : undefined;
    if (msg) errorMsg = msg.trim().slice(0, 200);
  }

  return {
    event,
    itemId,
    eventId,
    ...(accountId ? { accountId } : {}),
    ...(clientUserId ? { clientUserId } : {}),
    ...(errorMsg ? { error: errorMsg } : {}),
    receivedAt: new Date().toISOString(),
  };
}

export function isRelevantPluggyWebhookEvent(event: string): boolean {
  return SYNC_TRIGGER_EVENTS.has(event);
}

function storeInMemoryEvent(record: ParsedPluggyWebhook): void {
  if (latestEventByItemId.size >= MAX_IN_MEMORY_EVENTS) {
    const oldestKey = latestEventByItemId.keys().next().value;
    if (oldestKey) latestEventByItemId.delete(oldestKey);
  }
  latestEventByItemId.set(record.itemId, record);
}

function broadcastToSseClients(record: ParsedPluggyWebhook): void {
  const payload = `event: bank_update\ndata: ${JSON.stringify({
    itemId: record.itemId,
    event: record.event,
    eventId: record.eventId,
    receivedAt: record.receivedAt,
    ...(record.accountId ? { accountId: record.accountId } : {}),
    ...(record.error ? { error: record.error } : {}),
  })}\n\n`;

  for (const sub of sseSubscribers) {
    if (!sub.itemIds.has(record.itemId)) continue;
    try {
      sub.res.write(payload);
    } catch {
      sseSubscribers.delete(sub);
    }
  }
}

/**
 * Processa o evento de webhook em segundo plano (após o servidor já ter respondido 200 OK ao Pluggy):
 * 1) Salva no cache em memória e dispara imediatamente para clientes SSE conectados;
 * 2) Resolve o dono do `itemId` e persiste o sinal em `users/{uid}/sync/bankEvents` no Firestore (24h).
 */
export async function processPluggyWebhookEventAsync(
  record: ParsedPluggyWebhook,
): Promise<void> {
  storeInMemoryEvent(record);
  broadcastToSseClients(record);

  let targetUid: string | null = record.clientUserId ?? null;
  if (!targetUid) {
    targetUid = await resolveUserUidForPluggyItem(record.itemId);
  }
  if (!targetUid) {
    const pluggyClientUserId = await fetchPluggyItemClientUserId(record.itemId);
    if (pluggyClientUserId) {
      targetUid = pluggyClientUserId;
      await linkPluggyItemsToUser(pluggyClientUserId, [record.itemId]);
    }
  }

  if (targetUid) {
    await recordBankWebhookEventInFirestore(targetUid, record);
  }

  console.log(
    `[Pluggy Webhook] ${record.event} | item=${record.itemId} | uid=${targetUid ?? 'não-vinculado'}`,
  );
}

export function getRecentWebhookEventsForItems(
  itemIds: readonly string[],
): Record<string, BankWebhookSignal> {
  const result: Record<string, BankWebhookSignal> = {};
  for (const rawId of itemIds) {
    const id = rawId.trim();
    if (!id) continue;
    const hit = latestEventByItemId.get(id);
    if (hit) {
      result[id] = {
        event: hit.event,
        itemId: hit.itemId,
        eventId: hit.eventId,
        receivedAt: hit.receivedAt,
        ...(hit.accountId ? { accountId: hit.accountId } : {}),
        ...(hit.error ? { error: hit.error } : {}),
      };
    }
  }
  return result;
}

export function attachSseBankEventsStream(
  req: Request,
  res: Response,
  itemIds: readonly string[],
): void {
  const cleanSet = new Set(
    itemIds.map((id) => id.trim()).filter((id) => id.length >= 4 && id.length <= 120),
  );

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // Envia snapshot inicial de eventos recentes em memória (caso tenha chegado antes de abrir o stream)
  const initialEvents = getRecentWebhookEventsForItems(Array.from(cleanSet));
  res.write(`event: ready\ndata: ${JSON.stringify({ events: initialEvents })}\n\n`);

  const subscriber: SseSubscriber = { res, itemIds: cleanSet };
  sseSubscribers.add(subscriber);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      sseSubscribers.delete(subscriber);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    sseSubscribers.delete(subscriber);
  });
}
