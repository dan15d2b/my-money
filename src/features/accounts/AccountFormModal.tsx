import { useEffect, useState } from 'react';
import { Landmark, X } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { formatCentsAsEditable } from '../../core/calculator';
import { parseInputToCents } from '../../core/currency';
import { upsertAccount } from '../../database/repositories';
import type { Account, AccountType } from '../../types/finance';

interface AccountFormModalProps {
  isOpen: boolean;
  editingAccount: Account | null;
  onClose: () => void;
}

const ACCOUNT_TYPES: readonly { id: AccountType; label: string }[] = [
  { id: 'checking', label: 'Conta Corrente' },
  { id: 'wallet', label: 'Carteira' },
  { id: 'savings', label: 'Poupança' },
  { id: 'reserve', label: 'Reserva' },
];

const ACCOUNT_COLORS = [
  '#0EA5E9',
  '#2563EB',
  '#10B981',
  '#F59E0B',
  '#6366F1',
  '#F43F5E',
] as const;

function createAccountId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `acc_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `acc_${Date.now()}`;
}

export function AccountFormModal({
  isOpen,
  editingAccount,
  onClose,
}: AccountFormModalProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [initialBalanceInput, setInitialBalanceInput] = useState('0,00');
  const [overdraftLimitInput, setOverdraftLimitInput] = useState('0,00');
  const [overdraftRateInput, setOverdraftRateInput] = useState('8,0');
  const [color, setColor] = useState<string>(ACCOUNT_COLORS[0]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);

    if (editingAccount) {
      setName(editingAccount.name);
      setType(editingAccount.type);
      setInitialBalanceInput(
        formatCentsAsEditable(editingAccount.initialBalanceCents),
      );
      setOverdraftLimitInput(
        formatCentsAsEditable(editingAccount.overdraftLimitCents),
      );
      setOverdraftRateInput(
        String(editingAccount.overdraftRateMonthly).replace('.', ','),
      );
      setColor(editingAccount.color);
    } else {
      setName('');
      setType('checking');
      setInitialBalanceInput('0,00');
      setOverdraftLimitInput('0,00');
      setOverdraftRateInput('8,0');
      setColor(ACCOUNT_COLORS[0]);
    }
  }, [isOpen, editingAccount]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isReady || isSaving) return;

    const cleanName = name.trim();
    if (!cleanName) {
      setErrorMsg('Informe o nome da conta.');
      return;
    }

    const initialBalanceCents = parseInputToCents(initialBalanceInput);
    const overdraftLimitCents = Math.max(
      0,
      parseInputToCents(overdraftLimitInput),
    );
    const parsedRate = Number.parseFloat(
      overdraftRateInput.replace(',', '.').trim(),
    );
    const overdraftRateMonthly =
      Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : 0;

    setIsSaving(true);
    try {
      const account: Account = {
        id: editingAccount?.id ?? createAccountId(),
        name: cleanName,
        type,
        initialBalanceCents,
        overdraftLimitCents,
        overdraftRateMonthly:
          overdraftLimitCents > 0 ? overdraftRateMonthly : 0,
        color,
        icon: type === 'reserve' ? 'piggy-bank' : 'landmark',
        archived: false,
        externalProvider: editingAccount?.externalProvider ?? null,
        externalId: editingAccount?.externalId ?? null,
        lastSyncedAt: editingAccount?.lastSyncedAt ?? null,
        createdAt: editingAccount?.createdAt ?? new Date().toISOString(),
      };

      await upsertAccount(db, account);
      notifyDataChanged();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar conta.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-form-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-4"
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--color-bg-elevated)',
          borderColor: 'var(--color-border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Landmark
              className="h-5 w-5"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <h2
              id="account-form-title"
              className="text-base font-bold text-ink"
            >
              {editingAccount ? 'Editar Conta' : 'Nova Conta'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar cadastro de conta"
            className="flex h-12 w-12 items-center justify-center rounded-xl text-muted"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4"
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted">
              Nome da conta
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Nubank, Itaú, Carteira"
              className="min-h-12 rounded-xl border px-3.5 text-sm text-ink outline-none"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          <div>
            <span className="text-xs font-semibold text-muted">Tipo</span>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              {ACCOUNT_TYPES.map((item) => {
                const selected = type === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setType(item.id)}
                    className="min-h-11 rounded-xl border px-2 text-xs font-semibold"
                    style={{
                      backgroundColor: selected
                        ? 'var(--color-brand-soft)'
                        : 'var(--color-bg-surface)',
                      borderColor: selected
                        ? 'var(--color-brand)'
                        : 'var(--color-border-subtle)',
                      color: selected
                        ? 'var(--color-brand)'
                        : 'var(--color-text-secondary)',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted">
              Saldo inicial real (R$)
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={initialBalanceInput}
              onChange={(e) => setInitialBalanceInput(e.target.value)}
              placeholder="0,00"
              className="tabular-money min-h-12 rounded-xl border px-3.5 text-sm font-semibold text-ink outline-none"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          <div
            className="rounded-2xl border p-3.5"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          >
            <p className="text-xs font-bold text-ink">
              Cheque Especial (separado do saldo real)
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              Regra anti-ilusão: este limite nunca é somado ao seu dinheiro real.
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-muted">
                  Limite (R$)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={overdraftLimitInput}
                  onChange={(e) => setOverdraftLimitInput(e.target.value)}
                  placeholder="0,00"
                  className="tabular-money min-h-11 rounded-xl border px-3 text-xs font-semibold text-ink"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    borderColor: 'var(--color-border-subtle)',
                  }}
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-muted">
                  Juros (% a.m.)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={overdraftRateInput}
                  onChange={(e) => setOverdraftRateInput(e.target.value)}
                  placeholder="8,0"
                  className="tabular-money min-h-11 rounded-xl border px-3 text-xs font-semibold text-ink"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    borderColor: 'var(--color-border-subtle)',
                  }}
                />
              </label>
            </div>
          </div>

          <div>
            <span className="text-xs font-semibold text-muted">Cor</span>
            <div className="mt-1.5 flex items-center gap-2">
              {ACCOUNT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  aria-label={`Cor ${hex}`}
                  className="h-10 w-10 rounded-full transition-transform active:scale-95"
                  style={{
                    backgroundColor: hex,
                    outline:
                      color === hex
                        ? '2px solid var(--color-text-primary)'
                        : 'none',
                    outlineOffset: '2px',
                  }}
                />
              ))}
            </div>
          </div>

          {errorMsg && (
            <p
              className="rounded-xl p-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--color-negative-soft)',
                color: 'var(--color-negative)',
              }}
            >
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="mt-1 flex min-h-12 w-full items-center justify-center rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-50"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            {isSaving
              ? 'Salvando...'
              : editingAccount
                ? 'Salvar Alterações'
                : 'Cadastrar Conta'}
          </button>
        </form>
      </div>
    </div>
  );
}
