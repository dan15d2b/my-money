import { useState } from 'react';
import { CheckCircle2, Link2, RotateCcw, Tag, Trash2 } from 'lucide-react';
import { formatCents } from '../../core/currency';
import { getEffectiveTransactionDate } from '../../core/financeEngine';
import type { Transaction } from '../../types/finance';

interface TransactionRowProps {
  transaction: Transaction;
  displayTitle?: string;
  originalDescription?: string | null;
  sourceName: string;
  categoryName: string;
  categoryColor?: string | null;
  linkedRuleLabel?: string | null;
  todayIso: string;
  isHidden: boolean;
  onTogglePaid: (tx: Transaction) => void;
  onCategorize?: (tx: Transaction) => void;
  onLinkToBill?: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}

const MONTH_UPPER_PT = [
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
] as const;

export function TransactionRow({
  transaction,
  displayTitle,
  originalDescription,
  sourceName,
  categoryName,
  categoryColor,
  linkedRuleLabel,
  todayIso,
  isHidden,
  onTogglePaid,
  onCategorize,
  onLinkToBill,
  onDelete,
}: TransactionRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const effectiveDate = getEffectiveTransactionDate(transaction);
  const [, monthStr, dayStr] = effectiveDate.split('-');
  const monthIdx = Number.parseInt(monthStr ?? '1', 10) - 1;
  const monthAbbr = MONTH_UPPER_PT[monthIdx] ?? '';

  // Lançamentos vindos do banco (Open Finance) já aconteceram: nunca são "contas a pagar".
  const isFromBank = transaction.externalProvider === 'pluggy';
  const isOverdue =
    !isFromBank && !transaction.isPaid && effectiveDate < todayIso;
  const isDueToday =
    !isFromBank && !transaction.isPaid && effectiveDate === todayIso;

  const isPositive =
    transaction.type === 'income' ||
    (transaction.type === 'transfer' && transaction.amountCents > 0);
  const amountColor = isPositive
    ? 'var(--color-positive)'
    : transaction.type === 'card_expense' || transaction.type === 'transfer'
      ? 'var(--color-text-primary)'
      : 'var(--color-negative)';

  const signPrefix = isPositive ? '+' : '-';
  const isTransfer = transaction.type === 'transfer';
  const canCategorize = Boolean(onCategorize) && !isTransfer;
  const canLinkToBill =
    Boolean(onLinkToBill) &&
    (transaction.type === 'income' ||
      transaction.type === 'expense' ||
      (isTransfer && !transaction.cardId));
  const isUncategorized =
    canCategorize &&
    (!transaction.categoryId || categoryName === 'Indefinido');
  const effectiveCategoryLabel = isTransfer
    ? transaction.cardId
      ? 'Fatura paga'
      : 'Transferência interna'
    : categoryName;

  const statusNote = isFromBank
    ? null
    : !transaction.isPaid
      ? isOverdue
        ? 'Vencida'
        : isDueToday
          ? 'Vence hoje'
          : 'Pendente'
      : null;

  const installmentLabel =
    transaction.installmentTotal && transaction.installmentTotal > 1
      ? `${transaction.installmentCurrent}/${transaction.installmentTotal}`
      : null;

  return (
    <div className="px-4 py-3.5 transition-colors">
      <button
        type="button"
        onClick={() => {
          setExpanded((v) => !v);
          setConfirmDelete(false);
        }}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <div className="flex min-w-0 items-center gap-3">
          {/* Badge circular de data estilo extrato bancário (07 DEZ) */}
          <div
            className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-full"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            <span className="tabular-money text-xs font-bold leading-none">
              {dayStr}
            </span>
            <span className="mt-0.5 text-[9px] font-bold leading-none">
              {monthAbbr}
            </span>
          </div>

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink">
              {displayTitle || transaction.description}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted">
              {sourceName}
              {installmentLabel ? ` · ${installmentLabel}` : ''}
              {isFromBank ? ' · Banco' : ''}
              {!canCategorize ? ` · ${effectiveCategoryLabel}` : ''}
            </p>
            {statusNote && (
              <span
                className="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: isOverdue
                    ? 'var(--color-negative-soft)'
                    : 'var(--color-warning-soft)',
                  color: isOverdue
                    ? 'var(--color-negative)'
                    : 'var(--color-warning)',
                }}
              >
                {statusNote}
              </span>
            )}
          </div>
        </div>

        <span
          className={`tabular-money shrink-0 text-sm font-bold transition-[filter] duration-200 ${
            isHidden ? 'select-none blur-md' : ''
          }`}
          style={{ color: amountColor }}
        >
          {signPrefix}
          {formatCents(Math.abs(transaction.amountCents))}
        </span>
      </button>

      {/* Pílulas clicáveis em 1 toque: Categoria + Vínculo a Conta/Salário */}
      {(canCategorize || canLinkToBill) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-14">
          {canCategorize && onCategorize && (
            <button
              type="button"
              onClick={() => onCategorize(transaction)}
              className="inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-transform active:scale-95"
              style={
                isUncategorized
                  ? {
                      backgroundColor: 'var(--color-warning-soft)',
                      borderColor: 'var(--color-warning)',
                      color: 'var(--color-warning)',
                    }
                  : {
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor: 'var(--color-border-subtle)',
                      color: 'var(--color-text-secondary)',
                    }
              }
            >
              {isUncategorized ? (
                <>
                  <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Categorizar</span>
                </>
              ) : (
                <>
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: categoryColor || 'var(--color-brand)',
                    }}
                    aria-hidden="true"
                  />
                  <span>{effectiveCategoryLabel}</span>
                </>
              )}
            </button>
          )}

          {canLinkToBill && onLinkToBill && (
            <button
              type="button"
              onClick={() => onLinkToBill(transaction)}
              className="inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-transform active:scale-95"
              style={
                linkedRuleLabel
                  ? {
                      backgroundColor: 'var(--color-positive-soft)',
                      borderColor: 'var(--color-positive)',
                      color: 'var(--color-positive)',
                    }
                  : {
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor: 'var(--color-border-subtle)',
                      color: 'var(--color-text-secondary)',
                    }
              }
            >
              <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="max-w-[180px] truncate">
                {linkedRuleLabel
                  ? linkedRuleLabel
                  : isTransfer
                    ? 'Transferência interna'
                    : 'Vincular conta'}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Ações rápidas discretas ao tocar na movimentação */}
      {expanded && (
        <div className="mt-3 flex flex-col gap-2 pl-14">
          {originalDescription && (
            <p className="break-all text-[10px] leading-snug text-muted">
              Original do banco: {originalDescription}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {canCategorize && onCategorize && (
              <button
                type="button"
                onClick={() => onCategorize(transaction)}
                className="flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isUncategorized ? 'Categorizar' : 'Trocar categoria'}</span>
              </button>
            )}

            <button
              type="button"
              hidden={isFromBank}
              onClick={() => onTogglePaid(transaction)}
              className="flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-transform active:scale-95"
              style={
                transaction.isPaid
                  ? {
                      backgroundColor: 'var(--color-bg-app)',
                      color: 'var(--color-text-secondary)',
                    }
                  : {
                      backgroundColor: 'var(--color-positive-soft)',
                      color: 'var(--color-positive)',
                    }
              }
            >
              {transaction.isPaid ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Marcar pendente</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isPositive ? 'Confirmar' : 'Marcar pago'}</span>
                </>
              )}
            </button>
          </div>

          {confirmDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-9 rounded-full px-2.5 text-xs font-medium text-muted"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => onDelete(transaction)}
                className="min-h-9 rounded-full px-3 text-xs font-bold text-white"
                style={{ backgroundColor: 'var(--color-negative)' }}
              >
                Excluir
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label={`Excluir ${transaction.description}`}
              className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors active:scale-95"
              style={{ backgroundColor: 'var(--color-bg-app)' }}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
