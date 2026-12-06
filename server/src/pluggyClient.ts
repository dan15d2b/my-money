export interface PluggyAccountPayload {
  id: string;
  name: string;
  type: 'BANK' | 'CREDIT';
  subtype: string;
  balance: number; // em reais (será convertido em centavos no cliente)
  bankData?: {
    closingBalance?: number;
    automaticallyInvestedBalance?: number;
    overdraftLimit?: number;
    overdraftUsedLimit?: number;
    overdraftRateMonthly?: number;
  };
  creditData?: {
    creditLimit?: number;
    availableCreditLimit?: number;
    balanceCloseDate?: string;
    balanceDueDate?: string;
  };
}

export interface PluggyTransactionPayload {
  id: string;
  accountId: string;
  description: string;
  amount: number; // positivo = entrada ou gasto de cartão; negativo = saída em conta
  type: 'CREDIT' | 'DEBIT';
  date: string; // YYYY-MM-DD ou ISO
  status?: 'POSTED' | 'PENDING';
}

export interface PluggySyncResponse {
  mode: 'pluggy_live' | 'pluggy_sandbox';
  itemId: string;
  institutionName: string;
  itemStatus?: string;
  lastUpdatedAt?: string;
  syncedAt: string;
  accounts: PluggyAccountPayload[];
  transactions: PluggyTransactionPayload[];
}

const PLUGGY_API_BASE = 'https://api.pluggy.ai';

export function isPluggyLiveConfigured(): boolean {
  return Boolean(
    process.env.PLUGGY_CLIENT_ID?.trim() &&
      process.env.PLUGGY_CLIENT_SECRET?.trim(),
  );
}

export function isPluggySandboxEnabled(): boolean {
  if (isPluggyLiveConfigured()) return false;
  return (process.env.PLUGGY_SANDBOX ?? 'true').toLowerCase() !== 'false';
}

async function fetchPluggyApiKey(): Promise<string> {
  const clientId = process.env.PLUGGY_CLIENT_ID?.trim();
  const clientSecret = process.env.PLUGGY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Credenciais Pluggy não configuradas em server/.env.');
  }

  const res = await fetch(`${PLUGGY_API_BASE}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
  });

  if (!res.ok) {
    throw new Error(`Falha na autenticação Pluggy (${res.status}).`);
  }

  const data = (await res.json()) as { apiKey?: string };
  if (!data.apiKey) {
    throw new Error('Pluggy não retornou apiKey.');
  }
  return data.apiKey;
}

export async function createPluggyConnectToken(params?: {
  itemId?: string;
  clientUserId?: string;
}): Promise<{
  mode: 'pluggy_live' | 'pluggy_sandbox';
  connectToken: string;
  connectUrl: string;
  sandboxItemId?: string;
}> {
  const itemId = params?.itemId?.trim() || undefined;
  const clientUserId = params?.clientUserId?.trim() || undefined;

  if (!isPluggyLiveConfigured()) {
    if (!isPluggySandboxEnabled()) {
      throw new Error(
        'Open Finance não configurado. Preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET em server/.env.',
      );
    }
    return {
      mode: 'pluggy_sandbox',
      connectToken: 'sandbox-demo-connect-token',
      connectUrl: 'https://connect.pluggy.ai/?connect_token=sandbox-demo-connect-token',
      sandboxItemId: 'sandbox_banco_brasil_01',
    };
  }

  const apiKey = await fetchPluggyApiKey();
  const payload: {
    itemId?: string;
    options: {
      clientUserId?: string;
      avoidDuplicates: boolean;
    };
  } = {
    options: {
      avoidDuplicates: true,
      ...(clientUserId ? { clientUserId } : {}),
    },
  };
  if (itemId) {
    payload.itemId = itemId;
  }

  const res = await fetch(`${PLUGGY_API_BASE}/connect_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`Erro ao gerar Pluggy Connect Token (${res.status}).`);
  }

  const data = (await res.json()) as { accessToken?: string };
  if (!data.accessToken) {
    throw new Error('Pluggy não retornou accessToken.');
  }

  return {
    mode: 'pluggy_live',
    connectToken: data.accessToken,
    connectUrl: `https://connect.pluggy.ai/?connect_token=${encodeURIComponent(data.accessToken)}`,
  };
}

function buildSandboxSyncPayload(itemId: string): PluggySyncResponse {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = (d: number) => `${y}-${m}-${String(Math.min(d, 28)).padStart(2, '0')}`;

  return {
    mode: 'pluggy_sandbox',
    itemId,
    institutionName: 'Open Finance Sandbox (Conta & Cartão)',
    syncedAt: now.toISOString(),
    accounts: [
      {
        id: `pluggy_acc_checking_${itemId}`,
        name: 'Banco Inter (Open Finance)',
        type: 'BANK',
        subtype: 'CHECKING_ACCOUNT',
        balance: 2450.75,
        bankData: {
          overdraftLimit: 1500.0,
          overdraftRateMonthly: 7.9,
        },
      },
      {
        id: `pluggy_card_black_${itemId}`,
        name: 'Cartão Inter Black',
        type: 'CREDIT',
        subtype: 'CREDIT_CARD',
        balance: 0,
        creditData: {
          creditLimit: 9500.0,
          balanceCloseDate: day(5),
          balanceDueDate: day(12),
        },
      },
    ],
    transactions: [
      {
        id: `pluggy_tx_padaria_${y}${m}`,
        accountId: `pluggy_acc_checking_${itemId}`,
        description: 'Padaria Bella Paulista',
        amount: -38.9,
        type: 'DEBIT',
        date: day(3),
        status: 'POSTED',
      },
      {
        id: `pluggy_tx_posto_${y}${m}`,
        accountId: `pluggy_card_black_${itemId}`,
        description: 'Posto Ipiranga Av. Brasil',
        amount: 240.0,
        type: 'DEBIT',
        date: day(4),
        status: 'POSTED',
      },
      {
        id: `pluggy_tx_fastfood_${y}${m}`,
        accountId: `pluggy_card_black_${itemId}`,
        description: 'iFood McDonalds Express',
        amount: 74.5,
        type: 'DEBIT',
        date: day(5),
        status: 'POSTED',
      },
      {
        id: `pluggy_tx_farmacia_${y}${m}`,
        accountId: `pluggy_card_black_${itemId}`,
        description: 'Drogasil Farmácia Centro',
        amount: 112.3,
        type: 'DEBIT',
        date: day(6),
        status: 'POSTED',
      },
      {
        id: `pluggy_tx_mercado_${y}${m}`,
        accountId: `pluggy_card_black_${itemId}`,
        description: 'Supermercado Pão de Açúcar',
        amount: 329.8,
        type: 'DEBIT',
        date: day(7),
        status: 'POSTED',
      },
      {
        id: `pluggy_tx_pix_desconhecido_${y}${m}`,
        accountId: `pluggy_acc_checking_${itemId}`,
        description: 'PIX Enviado Fulano Comércio 009',
        amount: 85.0,
        type: 'DEBIT',
        date: day(8),
        status: 'POSTED',
      },
    ],
  };
}

interface RawPluggyItem {
  id?: string;
  status?: string;
  executionStatus?: string;
  lastUpdatedAt?: string;
  connector?: { name?: string };
}

interface RawPluggyTx {
  id: string;
  description: string;
  amount: number;
  type: 'CREDIT' | 'DEBIT';
  date: string;
  status?: 'POSTED' | 'PENDING';
}

async function fetchAccountTransactionsAllPages(
  accountId: string,
  headers: Record<string, string>,
): Promise<PluggyTransactionPayload[]> {
  const results: PluggyTransactionPayload[] = [];
  const seen = new Set<string>();
  const MAX_PAGES = 5;

  const pushRows = (rows: RawPluggyTx[]) => {
    for (const tx of rows) {
      if (!tx?.id || seen.has(tx.id)) continue;
      seen.add(tx.id);
      results.push({
        id: tx.id,
        accountId,
        description: tx.description,
        amount: Number(tx.amount ?? 0),
        type: tx.type,
        date: tx.date,
        status: tx.status,
      });
    }
  };

  // Tenta endpoint oficial /v2/transactions (cursor-based, até 500 por página)
  try {
    let nextPath = `/v2/transactions?accountId=${encodeURIComponent(accountId)}`;
    let v2Succeeded = false;

    for (let page = 0; page < MAX_PAGES && nextPath; page++) {
      const url = nextPath.startsWith('http')
        ? nextPath
        : `${PLUGGY_API_BASE}${nextPath.startsWith('/') ? nextPath : `/${nextPath}`}`;
      const res = await fetch(url, { headers });
      if (!res.ok) {
        if (page === 0) {
          v2Succeeded = false;
        }
        break;
      }
      v2Succeeded = true;
      const json = (await res.json()) as {
        results?: RawPluggyTx[];
        next?: string | null;
      };
      pushRows(json.results ?? []);
      nextPath = json.next ?? '';
    }

    if (v2Succeeded) {
      return results;
    }
  } catch {
    // Cai no fallback /transactions v1
  }

  // Fallback /transactions (page-based, até 500 por página)
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetch(
      `${PLUGGY_API_BASE}/transactions?accountId=${encodeURIComponent(accountId)}&pageSize=500&page=${page}`,
      { headers },
    );
    if (!res.ok) break;
    const json = (await res.json()) as {
      results?: RawPluggyTx[];
      totalPages?: number;
    };
    pushRows(json.results ?? []);
    if (!json.totalPages || page >= json.totalPages) break;
  }

  return results;
}

export async function syncPluggyItem(
  itemId: string,
  options?: { forceRefresh?: boolean },
): Promise<PluggySyncResponse> {
  const cleanItemId = itemId.trim();
  if (!cleanItemId) {
    throw new Error('Informe o itemId da conexão bancária para sincronizar.');
  }

  if (!isPluggyLiveConfigured()) {
    if (!isPluggySandboxEnabled()) {
      throw new Error(
        'Open Finance não configurado. Preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET em server/.env.',
      );
    }
    return buildSandboxSyncPayload(cleanItemId);
  }

  const apiKey = await fetchPluggyApiKey();
  const headers = { 'X-API-KEY': apiKey };
  const itemUrl = `${PLUGGY_API_BASE}/items/${encodeURIComponent(cleanItemId)}`;

  const fetchItemMeta = async (): Promise<RawPluggyItem | null> => {
    try {
      const r = await fetch(itemUrl, { headers });
      if (!r.ok) return null;
      return (await r.json()) as RawPluggyItem;
    } catch {
      return null;
    }
  };

  // Quando o usuário solicita sincronização/atualização manual, dispara PATCH /items/:id
  // para que o Pluggy busque saldo e extrato frescos direto no banco (evita cache antigo).
  if (options?.forceRefresh) {
    try {
      const patchRes = await fetch(itemUrl, {
        method: 'PATCH',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      // 200/202 = atualização iniciada; 409 = já está em UPDATING — ambos seguem para polling
      if (patchRes.ok || patchRes.status === 409) {
        const MAX_POLL_ATTEMPTS = 10; // até ~20s
        for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          const latest = await fetchItemMeta();
          if (!latest?.status || latest.status !== 'UPDATING') {
            break;
          }
        }
      }
    } catch {
      // Se PATCH falhar por MFA/rate-limit, ainda busca os dados disponíveis sem travar
    }
  }

  const itemMeta = await fetchItemMeta();
  const institutionName =
    itemMeta?.connector?.name?.trim() || 'Open Finance Brasil';
  const itemStatus = itemMeta?.status ?? undefined;
  const lastUpdatedAt = itemMeta?.lastUpdatedAt ?? undefined;

  type RawPluggyAccount = {
    id: string;
    name: string;
    marketingName?: string | null;
    type: 'BANK' | 'CREDIT';
    subtype: string;
    balance: number | null;
    bankData?: {
      closingBalance?: number | null;
      automaticallyInvestedBalance?: number | null;
      overdraftContractedLimit?: number | null;
      overdraftLimit?: number | null;
      overdraftUsedLimit?: number | null;
    } | null;
    creditData?: {
      creditLimit?: number | null;
      availableCreditLimit?: number | null;
      balanceCloseDate?: string | null;
      balanceDueDate?: string | null;
    } | null;
  };

  const toOptionalFiniteNumber = (val: unknown): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    return undefined;
  };

  const fetchRawAccounts = async (): Promise<RawPluggyAccount[]> => {
    const accRes = await fetch(
      `${PLUGGY_API_BASE}/accounts?itemId=${encodeURIComponent(cleanItemId)}`,
      { headers },
    );
    if (!accRes.ok) {
      throw new Error(`Erro ao buscar contas no Pluggy (${accRes.status}).`);
    }
    const accJson = (await accRes.json()) as { results?: RawPluggyAccount[] };
    return accJson.results ?? [];
  };

  let rawAccounts = await fetchRawAccounts();

  // Se o Pluggy ainda estiver finalizando a primeira coleta logo após 100%, aguarda 2s e tenta novamente
  if (rawAccounts.length === 0 && itemStatus === 'UPDATING') {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    rawAccounts = await fetchRawAccounts();
  }

  const accounts: PluggyAccountPayload[] = rawAccounts.map((a) => {
    const overdraftContracted = toOptionalFiniteNumber(
      a.bankData?.overdraftContractedLimit,
    );
    const overdraftLegacy = toOptionalFiniteNumber(a.bankData?.overdraftLimit);
    const overdraftLimit = overdraftContracted ?? overdraftLegacy;
    const closingBalance = toOptionalFiniteNumber(a.bankData?.closingBalance);
    const autoInvested = toOptionalFiniteNumber(
      a.bankData?.automaticallyInvestedBalance,
    );
    const overdraftUsed = toOptionalFiniteNumber(
      a.bankData?.overdraftUsedLimit,
    );

    const creditLimit = toOptionalFiniteNumber(a.creditData?.creditLimit);
    const availableCreditLimit = toOptionalFiniteNumber(
      a.creditData?.availableCreditLimit,
    );

    return {
      id: a.id,
      name: (a.marketingName?.trim() || a.name?.trim() || 'Conta Open Finance'),
      type: a.type,
      subtype: a.subtype,
      balance: toOptionalFiniteNumber(a.balance) ?? closingBalance ?? 0,
      bankData: a.bankData
        ? {
            closingBalance,
            automaticallyInvestedBalance: autoInvested,
            overdraftLimit,
            overdraftUsedLimit: overdraftUsed,
          }
        : undefined,
      creditData: a.creditData
        ? {
            creditLimit,
            availableCreditLimit,
            balanceCloseDate: a.creditData.balanceCloseDate ?? undefined,
            balanceDueDate: a.creditData.balanceDueDate ?? undefined,
          }
        : undefined,
    };
  });

  // Busca todas as páginas de transações de todas as contas EM PARALELO (muito mais rápido)
  const txPerAccount = await Promise.all(
    accounts.map((acc) => fetchAccountTransactionsAllPages(acc.id, headers)),
  );
  const transactions: PluggyTransactionPayload[] = txPerAccount.flat();

  return {
    mode: 'pluggy_live',
    itemId: cleanItemId,
    institutionName,
    itemStatus,
    lastUpdatedAt,
    syncedAt: new Date().toISOString(),
    accounts,
    transactions,
  };
}
