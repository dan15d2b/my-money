import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Crown,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { ProGate } from '../../components/billing/ProGate';
import { useEntitlements } from '../../context/EntitlementContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { addCents, formatCents } from '../../core/currency';
import { computeAccountBalanceSnapshot } from '../../core/financeEngine';
import type { Account, AccountType, Transaction } from '../../types/finance';
import { AccountFormModal } from './AccountFormModal';

interface AccountsSectionProps {
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  onOpenOpenFinance?: () => void;
}

const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  checking: 'Conta Corrente',
  wallet: 'Carteira',
  savings: 'Poupança',
  reserve: 'Reserva',
};

function getAccountIcon(type: AccountType) {
  switch (type) {
    case 'wallet':
      return Wallet;
    case 'reserve':
    case 'savings':
      return PiggyBank;
    default:
      return Landmark;
  }
}

export function AccountsSection({
  accounts,
  transactions,
  onOpenOpenFinance,
}: AccountsSectionProps) {
  const { isHidden } = usePrivacy();
  const { snapshot: entitlement, checkResourceLimit, openUpgradeModal } =
    useEntitlements();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);

  const snapshots = useMemo(
    () =>
      accounts.map((acc) => ({
        account: acc,
        snapshot: computeAccountBalanceSnapshot(acc, transactions),
      })),
    [accounts, transactions],
  );

  const consolidatedRealBalanceCents = useMemo(
    () =>
      snapshots.reduce(
        (sum, item) => addCents(sum, item.snapshot.realBalanceCents),
        0,
      ),
    [snapshots],
  );

  const totalOverdraftUsedCents = useMemo(
    () =>
      snapshots.reduce(
        (sum, item) => addCents(sum, item.snapshot.overdraftUsedCents),
        0,
      ),
    [snapshots],
  );

  const handleOpenNew = () => {
    const limitCheck = checkResourceLimit('accounts', accounts.length);
    if (!limitCheck.allowed) {
      openUpgradeModal('unlimited_accounts');
      return;
    }
    setEditingAccount(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (account: Account) => {
    setEditingAccount(account);
    setIsModalOpen(true);
  };

  return (
    <div className="flex flex-col gap-3.5">
      {/* Resumo Consolidado (Anti-Ilusão) */}
      <div className="card-surface rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Saldo Real Consolidado
          </span>
          {totalOverdraftUsedCents > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{
                backgroundColor: 'var(--color-warning-soft)',
                color: 'var(--color-warning)',
              }}
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Em cheque especial
            </span>
          )}
        </div>

        <p
          className={`tabular-money mt-1.5 text-2xl font-bold transition-[filter] duration-200 ${
            isHidden ? 'select-none blur-md' : ''
          }`}
          style={{
            color:
              consolidatedRealBalanceCents >= 0
                ? 'var(--color-text-primary)'
                : 'var(--color-negative)',
          }}
        >
          {formatCents(consolidatedRealBalanceCents)}
        </p>

        <p className="mt-1 text-xs text-muted">
          O limite de Cheque Especial nunca é somado ao seu dinheiro real.
        </p>
      </div>

      {/* Lista de Contas */}
      {snapshots.length === 0 ? (
        <div className="card-surface flex flex-col items-center rounded-2xl px-5 py-8 text-center">
          <p className="text-sm font-bold text-ink">Nenhuma conta cadastrada</p>
          <p className="mt-1 text-xs text-muted">
            Adicione sua conta corrente, carteira ou reserva para acompanhar seu
            saldo real.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {snapshots.map(({ account, snapshot }) => {
            const Icon = getAccountIcon(account.type);
            const overdraftPct =
              account.overdraftLimitCents > 0
                ? Math.min(
                    100,
                    Math.round(
                      (snapshot.overdraftUsedCents * 100) /
                        account.overdraftLimitCents,
                    ),
                  )
                : 0;

            return (
              <article
                key={account.id}
                className={`card-surface rounded-2xl p-4 ${
                  snapshot.isInOverdraft ? 'border-l-4' : ''
                }`}
                style={{
                  borderLeftColor: snapshot.isInOverdraft
                    ? 'var(--color-warning)'
                    : undefined,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: `${account.color}20`,
                        color: account.color,
                      }}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-bold text-ink">
                        {account.name}
                      </h3>
                      <p className="text-xs text-muted">
                        {ACCOUNT_TYPE_LABELS[account.type]}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenEdit(account)}
                    aria-label={`Editar conta ${account.name}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted transition-colors active:scale-95"
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="mt-3 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-muted">
                    Saldo real
                  </span>
                  <span
                    className={`tabular-money text-xl font-bold transition-[filter] duration-200 ${
                      isHidden ? 'select-none blur-md' : ''
                    }`}
                    style={{
                      color:
                        snapshot.realBalanceCents >= 0
                          ? 'var(--color-text-primary)'
                          : 'var(--color-negative)',
                    }}
                  >
                    {formatCents(snapshot.realBalanceCents)}
                  </span>
                </div>

                {/* Cheque Especial (Separado do Saldo Real) */}
                {account.overdraftLimitCents > 0 && (
                  <div
                    className="mt-3 border-t pt-3"
                    style={{ borderColor: 'var(--color-border-subtle)' }}
                  >
                    {snapshot.isInOverdraft ? (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span
                            className="inline-flex items-center gap-1 font-bold"
                            style={{ color: 'var(--color-warning)' }}
                          >
                            <AlertTriangle
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Cheque especial em uso
                          </span>
                          <span
                            className={`tabular-money font-bold ${
                              isHidden ? 'select-none blur-sm' : ''
                            }`}
                            style={{ color: 'var(--color-negative)' }}
                          >
                            {formatCents(snapshot.overdraftUsedCents)} /{' '}
                            {formatCents(account.overdraftLimitCents)}
                          </span>
                        </div>

                        <div
                          className="h-2 w-full overflow-hidden rounded-full"
                          style={{ backgroundColor: 'var(--color-bg-app)' }}
                        >
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${overdraftPct}%`,
                              backgroundColor:
                                overdraftPct >= 75
                                  ? 'var(--color-negative)'
                                  : 'var(--color-warning)',
                            }}
                          />
                        </div>

                        <ProGate feature="overdraft_alerts" mode="overlay">
                          <div
                            className="rounded-xl border p-3 text-xs"
                            style={{
                              backgroundColor: 'var(--color-bg-app)',
                              borderColor: 'var(--color-border-subtle)',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-muted">
                                Juros estimados ({account.overdraftRateMonthly}% a.m.)
                              </span>
                              <span
                                className={`tabular-money font-bold ${
                                  isHidden ? 'select-none blur-sm' : ''
                                }`}
                                style={{ color: 'var(--color-warning)' }}
                              >
                                {formatCents(
                                  snapshot.estimatedMonthlyInterestCents,
                                )}
                                /mês
                              </span>
                            </div>
                            <p className="mt-1 text-muted">
                              ~
                              <strong
                                className={`tabular-money text-ink ${
                                  isHidden ? 'select-none blur-sm' : ''
                                }`}
                              >
                                {formatCents(
                                  snapshot.estimatedDailyInterestCents,
                                )}
                              </strong>
                              /dia · Disponível no limite:{' '}
                              <strong
                                className={`tabular-money text-ink ${
                                  isHidden ? 'select-none blur-sm' : ''
                                }`}
                              >
                                {formatCents(snapshot.overdraftAvailableCents)}
                              </strong>
                            </p>
                          </div>
                        </ProGate>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span>Limite cheque especial (intacto)</span>
                        <span
                          className={`tabular-money font-semibold text-ink ${
                            isHidden ? 'select-none blur-sm' : ''
                          }`}
                        >
                          {formatCents(account.overdraftLimitCents)}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Ações: Nova Conta Manual + Conexão Automática Open Finance */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={handleOpenNew}
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-transform active:scale-[0.98]"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderColor: 'var(--color-brand)',
            color: 'var(--color-brand)',
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nova Conta</span>
        </button>

        {onOpenOpenFinance && (
          <button
            type="button"
            onClick={onOpenOpenFinance}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98]"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Conectar banco (Open Finance)</span>
            {!entitlement.hasProAccess && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-bold uppercase">
                <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                Pro
              </span>
            )}
          </button>
        )}
      </div>

      <AccountFormModal
        isOpen={isModalOpen}
        editingAccount={editingAccount}
        onClose={() => setIsModalOpen(false)}
      />
    </div>
  );
}
