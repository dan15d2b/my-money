import { useEffect, useState } from 'react';
import { CreditCard as CreditCardIcon, X } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { formatCentsAsEditable } from '../../core/calculator';
import { parseInputToCents } from '../../core/currency';
import { upsertCreditCard } from '../../database/repositories';
import type { Account, CreditCard } from '../../types/finance';

interface CardFormModalProps {
  isOpen: boolean;
  editingCard: CreditCard | null;
  accounts: readonly Account[];
  onClose: () => void;
}

const CARD_COLORS = [
  '#6366F1',
  '#0EA5E9',
  '#1E293B',
  '#10B981',
  '#F43F5E',
  '#F59E0B',
] as const;

function createCardId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `card_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `card_${Date.now()}`;
}

export function CardFormModal({
  isOpen,
  editingCard,
  accounts,
  onClose,
}: CardFormModalProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();

  const [name, setName] = useState('');
  const [limitInput, setLimitInput] = useState('3000,00');
  const [closingDay, setClosingDay] = useState('5');
  const [dueDay, setDueDay] = useState('12');
  const [defaultAccountId, setDefaultAccountId] = useState('');
  const [color, setColor] = useState<string>(CARD_COLORS[0]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);

    if (editingCard) {
      setName(editingCard.name);
      setLimitInput(formatCentsAsEditable(editingCard.creditLimitCents));
      setClosingDay(String(editingCard.closingDay));
      setDueDay(String(editingCard.dueDay));
      setDefaultAccountId(editingCard.defaultAccountId ?? accounts[0]?.id ?? '');
      setColor(editingCard.color);
    } else {
      setName('');
      setLimitInput('3000,00');
      setClosingDay('5');
      setDueDay('12');
      setDefaultAccountId(accounts[0]?.id ?? '');
      setColor(CARD_COLORS[0]);
    }
  }, [isOpen, editingCard, accounts]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isReady || isSaving) return;

    const cleanName = name.trim();
    if (!cleanName) {
      setErrorMsg('Informe o nome do cartão.');
      return;
    }

    const creditLimitCents = parseInputToCents(limitInput);
    if (creditLimitCents <= 0) {
      setErrorMsg('Informe um limite maior que R$ 0,00.');
      return;
    }

    const parsedClosing = Number.parseInt(closingDay, 10);
    const parsedDue = Number.parseInt(dueDay, 10);
    if (
      !Number.isInteger(parsedClosing) ||
      parsedClosing < 1 ||
      parsedClosing > 31 ||
      !Number.isInteger(parsedDue) ||
      parsedDue < 1 ||
      parsedDue > 31
    ) {
      setErrorMsg('Dias de fechamento e vencimento devem estar entre 1 e 31.');
      return;
    }

    setIsSaving(true);
    try {
      const card: CreditCard = {
        id: editingCard?.id ?? createCardId(),
        name: cleanName,
        creditLimitCents,
        closingDay: parsedClosing,
        dueDay: parsedDue,
        defaultAccountId: defaultAccountId || null,
        color,
        externalProvider: editingCard?.externalProvider ?? null,
        externalId: editingCard?.externalId ?? null,
        lastSyncedAt: editingCard?.lastSyncedAt ?? null,
        createdAt: editingCard?.createdAt ?? new Date().toISOString(),
      };

      await upsertCreditCard(db, card);
      notifyDataChanged();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar cartão.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="card-form-title"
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
            <CreditCardIcon
              className="h-5 w-5"
              style={{ color: 'var(--color-projection)' }}
              aria-hidden="true"
            />
            <h2 id="card-form-title" className="text-base font-bold text-ink">
              {editingCard ? 'Editar Cartão' : 'Novo Cartão'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar cadastro de cartão"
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
              Nome do cartão
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Ultravioleta, Inter Black"
              className="min-h-12 rounded-xl border px-3.5 text-sm text-ink outline-none"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted">
              Limite total (R$)
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={limitInput}
              onChange={(e) => setLimitInput(e.target.value)}
              placeholder="3000,00"
              className="tabular-money min-h-12 rounded-xl border px-3.5 text-sm font-semibold text-ink outline-none"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">
                Dia de fechamento
              </span>
              <input
                type="number"
                min={1}
                max={31}
                value={closingDay}
                onChange={(e) => setClosingDay(e.target.value)}
                className="tabular-money min-h-12 rounded-xl border px-3 text-sm font-semibold text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">
                Dia de vencimento
              </span>
              <input
                type="number"
                min={1}
                max={31}
                value={dueDay}
                onChange={(e) => setDueDay(e.target.value)}
                className="tabular-money min-h-12 rounded-xl border px-3 text-sm font-semibold text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted">
              Conta padrão para pagar fatura
            </span>
            <select
              value={defaultAccountId}
              onChange={(e) => setDefaultAccountId(e.target.value)}
              className="min-h-12 rounded-xl border px-3 text-sm text-ink"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            >
              <option value="">Escolher na hora do pagamento</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </label>

          <div>
            <span className="text-xs font-semibold text-muted">
              Cor do cartão
            </span>
            <div className="mt-1.5 flex items-center gap-2">
              {CARD_COLORS.map((hex) => (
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
              : editingCard
                ? 'Salvar Alterações'
                : 'Cadastrar Cartão'}
          </button>
        </form>
      </div>
    </div>
  );
}
