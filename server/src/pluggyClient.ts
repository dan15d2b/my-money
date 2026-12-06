export interface PluggyAccountPayload {
  id: string;
  name: string;
  type: 'BANK' | 'CREDIT';
  subtype: string;
  balance: number; // em reais (será convertido em centavos no cliente)
  bankData?: {
    overdraftLimit?: number;
    overdraftRateMonthly?: number;
  };
  creditData?: {
    creditLimit?: number;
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

export async function createPluggyConnectToken(itemId?: string): Promise<{
  mode: 'pluggy_live' | 'pluggy_sandbox';
  connectToken: string;
  connectUrl: string;
  sandboxItemId?: string;
}> {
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
  const res = await fetch(`${PLUGGY_API_BASE}/connect_token`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': apiKey,
    },
    body: JSON.stringify(itemId ? { itemId } : {}),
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

export async function syncPluggyItem(itemId: string): Promise<PluggySyncResponse> {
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

  const accRes = await fetch(
    `${PLUGGY_API_BASE}/accounts?itemId=${encodeURIComponent(cleanItemId)}`,
    { headers },
  );
  if (!accRes.ok) {
    throw new Error(`Erro ao buscar contas no Pluggy (${accRes.status}).`);
  }

  const accJson = (await accRes.json()) as {
    results?: Array<{
      id: string;
      name: string;
      type: 'BANK' | 'CREDIT';
      subtype: string;
      balance: number;
      bankData?: { overdraftLimit?: number };
      creditData?: {
        creditLimit?: number;
        balanceCloseDate?: string;
        balanceDueDate?: string;
      };
    }>;
  };

  const accounts: PluggyAccountPayload[] = (accJson.results ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    subtype: a.subtype,
    balance: Number(a.balance ?? 0),
    bankData: a.bankData
      ? { overdraftLimit: Number(a.bankData.overdraftLimit ?? 0) }
      : undefined,
    creditData: a.creditData,
  }));

  const transactions: PluggyTransactionPayload[] = [];
  for (const acc of accounts) {
    const txRes = await fetch(
      `${PLUGGY_API_BASE}/transactions?accountId=${encodeURIComponent(acc.id)}&pageSize=100`,
      { headers },
    );
    if (!txRes.ok) continue;

    const txJson = (await txRes.json()) as {
      results?: Array<{
        id: string;
        description: string;
        amount: number;
        type: 'CREDIT' | 'DEBIT';
        date: string;
        status?: 'POSTED' | 'PENDING';
      }>;
    };

    for (const tx of txJson.results ?? []) {
      transactions.push({
        id: tx.id,
        accountId: acc.id,
        description: tx.description,
        amount: Number(tx.amount ?? 0),
        type: tx.type,
        date: tx.date,
        status: tx.status,
      });
    }
  }

  return {
    mode: 'pluggy_live',
    itemId: cleanItemId,
    institutionName: 'Open Finance Brasil (Pluggy)',
    syncedAt: new Date().toISOString(),
    accounts,
    transactions,
  };
}
