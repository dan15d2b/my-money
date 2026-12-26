import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export interface BankWebhookSignal {
  event: string;
  itemId: string;
  eventId: string;
  accountId?: string;
  error?: string;
  receivedAt: string;
}

const PLUGGY_ITEM_LINKS_COLLECTION = 'pluggyItemLinks';

let initAttempted = false;
let adminReady = false;

function parseServiceAccountFromEnv(): ServiceAccount | null {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const rawB64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();

  let jsonText = '';
  if (rawJson) {
    jsonText = rawJson;
  } else if (rawB64) {
    try {
      jsonText = Buffer.from(rawB64, 'base64').toString('utf8');
    } catch {
      console.error('[Firebase Admin] FIREBASE_SERVICE_ACCOUNT_BASE64 inválido.');
      return null;
    }
  } else {
    return null;
  }

  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    const projectId =
      typeof parsed.project_id === 'string'
        ? parsed.project_id
        : typeof parsed.projectId === 'string'
          ? parsed.projectId
          : '';
    const clientEmail =
      typeof parsed.client_email === 'string'
        ? parsed.client_email
        : typeof parsed.clientEmail === 'string'
          ? parsed.clientEmail
          : '';
    const rawPrivateKey =
      typeof parsed.private_key === 'string'
        ? parsed.private_key
        : typeof parsed.privateKey === 'string'
          ? parsed.privateKey
          : '';
    const privateKey = rawPrivateKey.replace(/\\n/g, '\n');

    if (!projectId || !clientEmail || !privateKey) {
      console.error(
        '[Firebase Admin] JSON da conta de serviço incompleto (project_id, client_email ou private_key ausente).',
      );
      return null;
    }

    return { projectId, clientEmail, privateKey };
  } catch {
    console.error('[Firebase Admin] Erro ao interpretar JSON da conta de serviço.');
    return null;
  }
}

export function ensureFirebaseAdminInitialized(): boolean {
  if (initAttempted) return adminReady;
  initAttempted = true;

  if (getApps().length > 0) {
    adminReady = true;
    return true;
  }

  const serviceAccount = parseServiceAccountFromEnv();
  if (!serviceAccount) {
    adminReady = false;
    return false;
  }

  try {
    initializeApp({
      credential: cert(serviceAccount),
      projectId: serviceAccount.projectId,
    });
    adminReady = true;
    console.log(
      `[Firebase Admin] Conectado ao projeto ${serviceAccount.projectId} (Webhooks 24h via Firestore ativos).`,
    );
    return true;
  } catch (err) {
    console.error(
      '[Firebase Admin] Falha ao inicializar:',
      err instanceof Error ? err.message : String(err),
    );
    adminReady = false;
    return false;
  }
}

export function isFirebaseAdminConfigured(): boolean {
  return ensureFirebaseAdminInitialized();
}

export async function verifyUserIdToken(
  idToken: string,
): Promise<{ uid: string; email?: string } | null> {
  if (!ensureFirebaseAdminInitialized() || !idToken.trim()) return null;
  try {
    const decoded = await getAuth().verifyIdToken(idToken.trim());
    return {
      uid: decoded.uid,
      email: decoded.email,
    };
  } catch {
    return null;
  }
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

/**
 * Vincula os itemIds do Pluggy de um usuário autenticado ao seu UID no Firestore
 * (coleção interna `pluggyItemLinks`, inacessível para clientes) para rotear
 * webhooks 24h mesmo quando o app estiver fechado.
 */
export async function linkPluggyItemsToUser(
  uid: string,
  itemIds: readonly string[],
): Promise<number> {
  if (!ensureFirebaseAdminInitialized() || !uid.trim()) return 0;
  const cleanIds = Array.from(
    new Set(itemIds.map((id) => id.trim()).filter((id) => id.length >= 4 && id.length <= 120)),
  ).slice(0, 50);

  if (cleanIds.length === 0) return 0;

  const db = getFirestore();
  const batch = db.batch();
  const nowIso = new Date().toISOString();

  for (const itemId of cleanIds) {
    const ref = db
      .collection(PLUGGY_ITEM_LINKS_COLLECTION)
      .doc(sanitizeDocId(itemId));
    batch.set(
      ref,
      {
        uid,
        itemId,
        updatedAt: nowIso,
      },
      { merge: true },
    );
  }

  await batch.commit();
  return cleanIds.length;
}

export async function resolveUserUidForPluggyItem(
  itemId: string,
): Promise<string | null> {
  if (!ensureFirebaseAdminInitialized() || !itemId.trim()) return null;
  try {
    const db = getFirestore();
    const snap = await db
      .collection(PLUGGY_ITEM_LINKS_COLLECTION)
      .doc(sanitizeDocId(itemId))
      .get();
    if (!snap.exists) return null;
    const data = snap.data();
    return typeof data?.uid === 'string' && data.uid.trim() ? data.uid.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Grava o aviso do webhook diretamente em `users/{uid}/sync/bankEvents`.
 * O app do usuário escuta esse documento via `onSnapshot` e sincroniza
 * imediatamente apenas o banco que recebeu novidade.
 */
export async function recordBankWebhookEventInFirestore(
  uid: string,
  signal: BankWebhookSignal,
): Promise<boolean> {
  if (!ensureFirebaseAdminInitialized() || !uid.trim()) return false;
  try {
    const db = getFirestore();
    const docRef = db
      .collection('users')
      .doc(uid)
      .collection('sync')
      .doc('bankEvents');

    const itemKey = sanitizeDocId(signal.itemId);
    await docRef.set(
      {
        updatedAt: signal.receivedAt,
        lastEvent: signal.event,
        lastItemId: signal.itemId,
        items: {
          [itemKey]: {
            itemId: signal.itemId,
            event: signal.event,
            eventId: signal.eventId,
            receivedAt: signal.receivedAt,
            ...(signal.accountId ? { accountId: signal.accountId } : {}),
            ...(signal.error ? { error: signal.error } : {}),
          },
        },
      },
      { merge: true },
    );
    return true;
  } catch (err) {
    console.error(
      '[Firebase Admin] Erro ao gravar bankEvents no Firestore:',
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}
