import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { ProGate } from '../../components/billing/ProGate';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { inferCategoryFromMerchant } from '../../core/autoCategorizer';
import { formatCents } from '../../core/currency';
import {
  deduplicateImportedItems,
  generateSampleCsvContent,
  parseStatementFile,
  type DeduplicatedStatementItem,
} from '../../core/statementParser';
import {
  insertImportedTransactionsBatch,
  listImportHashes,
} from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';

interface StatementImporterSectionProps {
  accounts: readonly Account[];
  cards: readonly CreditCard[];
  categories: readonly Category[];
  yearMonth: string;
}

function createImportedTxId(index: number): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `tximp_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `tximp_${Date.now()}_${index}`;
}

export function StatementImporterSection({
  accounts,
  cards,
  categories,
  yearMonth,
}: StatementImporterSectionProps) {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const defaultTarget = accounts[0]
    ? `acc:${accounts[0].id}`
    : cards[0]
      ? `card:${cards[0].id}`
      : '';

  const [targetKey, setTargetKey] = useState(defaultTarget);
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [loadedContent, setLoadedContent] = useState<string | null>(null);
  const [existingHashes, setExistingHashes] = useState<Set<string>>(
    () => new Set(),
  );

  const [excludedHashes, setExcludedHashes] = useState<Set<string>>(
    () => new Set(),
  );
  const [rowCategories, setRowCategories] = useState<Record<string, string>>(
    {},
  );
  const [isImporting, setIsImporting] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!targetKey && defaultTarget) {
      setTargetKey(defaultTarget);
    }
  }, [targetKey, defaultTarget]);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    listImportHashes(db).then((hashes) => {
      if (!cancelled) setExistingHashes(hashes);
    });
    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  const parsedResult = useMemo(() => {
    if (!loadedContent || !loadedFileName || !targetKey) return null;
    const parsed = parseStatementFile(loadedFileName, loadedContent, targetKey);
    const dedup = deduplicateImportedItems(parsed.items, existingHashes);
    return {
      format: parsed.format,
      skippedRows: parsed.skippedRows,
      warnings: parsed.warnings,
      ...dedup,
    };
  }, [loadedContent, loadedFileName, targetKey, existingHashes]);

  // Auto-categoriza novos itens pelo nome do estabelecimento (ex.: Padaria -> Alimentação, Posto -> Combustível)
  useEffect(() => {
    if (!parsedResult) return;
    const inferred: Record<string, string> = {};
    for (const item of parsedResult.items) {
      if (item.isDuplicate) continue;
      const match = inferCategoryFromMerchant(
        item.description,
        categories,
        item.direction,
      );
      if (match.categoryId) {
        inferred[item.importHash] = match.categoryId;
      }
    }
    setRowCategories(inferred);
  }, [parsedResult, categories]);

  const selectedNewItems = useMemo<DeduplicatedStatementItem[]>(() => {
    if (!parsedResult) return [];
    return parsedResult.items.filter(
      (item) => !item.isDuplicate && !excludedHashes.has(item.importHash),
    );
  }, [parsedResult, excludedHashes]);

  const readFile = async (file: File) => {
    const text = await file.text();
    setLoadedFileName(file.name);
    setLoadedContent(text);
    setExcludedHashes(new Set());
    setRowCategories({});
    setImportFeedback(null);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void readFile(file);
    }
    // Permite selecionar exatamente o mesmo arquivo novamente para testar deduplicação
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void readFile(file);
    }
  };

  const handleDownloadSampleCsv = () => {
    const csv = generateSampleCsvContent(yearMonth);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `extrato-exemplo-${yearMonth}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const toggleItemSelection = (hash: string) => {
    setExcludedHashes((prev) => {
      const next = new Set(prev);
      if (next.has(hash)) {
        next.delete(hash);
      } else {
        next.add(hash);
      }
      return next;
    });
  };

  const handleApplyBulkCategory = (catId: string) => {
    setBulkCategoryId(catId);
    if (!parsedResult) return;
    const updated: Record<string, string> = {};
    for (const item of parsedResult.items) {
      if (!item.isDuplicate) {
        updated[item.importHash] = catId;
      }
    }
    setRowCategories(updated);
  };

  const handleImportConfirm = async () => {
    if (!isReady || isImporting || selectedNewItems.length === 0 || !targetKey) {
      return;
    }

    setIsImporting(true);
    setImportFeedback(null);

    try {
      const isCard = targetKey.startsWith('card:');
      const targetId = targetKey.slice(targetKey.indexOf(':') + 1);
      const nowIso = new Date().toISOString();

      const txs: Transaction[] = selectedNewItems.map((item, idx) => {
        const chosenCatId = rowCategories[item.importHash] || bulkCategoryId || null;
        const matchedCat = categories.find((c) => c.id === chosenCatId);

        return {
          id: createImportedTxId(idx),
          type: isCard
            ? 'card_expense'
            : item.direction === 'income'
              ? 'income'
              : 'expense',
          amountCents: item.amountCents,
          description: item.description,
          date: item.date,
          dueDate: item.date,
          isPaid: !isCard,
          isFixed: false,
          isEssential: matchedCat?.isEssential ?? true,
          accountId: isCard ? null : targetId,
          cardId: isCard ? targetId : null,
          categoryId: chosenCatId,
          installmentGroupId: null,
          installmentCurrent: null,
          installmentTotal: null,
          importHash: item.importHash,
          externalProvider: null,
          externalId: null,
          lastSyncedAt: null,
          createdAt: nowIso,
        };
      });

      await insertImportedTransactionsBatch(db, txs);
      const refreshedHashes = await listImportHashes(db);
      setExistingHashes(refreshedHashes);
      notifyDataChanged();
      setImportFeedback(
        `${txs.length} ${
          txs.length === 1 ? 'lançamento importado' : 'lançamentos importados'
        }! Se enviar o mesmo arquivo novamente, 100% das duplicatas serão ignoradas.`,
      );
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <ProGate feature="ofx_csv_importer" mode="card">
      <div className="flex flex-col gap-3.5">
        <div className="card-surface rounded-2xl p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">
                Importador Local OFX / CSV
              </h3>
              <p className="mt-0.5 text-xs text-muted">
                Leitura 100% no seu aparelho com deduplicação automática por{' '}
                <code className="text-[11px]">import_hash</code>.
              </p>
            </div>
            <FileSpreadsheet
              className="h-5 w-5 shrink-0"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
          </div>

          {/* Destino da importação */}
          <label className="mt-3 flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-muted">
              Importar para qual conta ou cartão?
            </span>
            <select
              value={targetKey}
              onChange={(e) => setTargetKey(e.target.value)}
              className="min-h-11 rounded-xl border px-3 text-xs font-medium text-ink"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
              }}
            >
              {accounts.length === 0 && cards.length === 0 && (
                <option value="">Cadastre uma conta ou cartão primeiro</option>
              )}
              {accounts.map((a) => (
                <option key={a.id} value={`acc:${a.id}`}>
                  Conta: {a.name}
                </option>
              ))}
              {cards.map((c) => (
                <option key={c.id} value={`card:${c.id}`}>
                  Cartão: {c.name}
                </option>
              ))}
            </select>
          </label>

          {/* Dropzone + seletor */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className="mt-3 flex flex-col items-center rounded-2xl border-2 border-dashed px-4 py-5 text-center transition-colors"
            style={{
              backgroundColor: isDragging
                ? 'var(--color-brand-soft)'
                : 'var(--color-bg-app)',
              borderColor: isDragging
                ? 'var(--color-brand)'
                : 'var(--color-border-strong)',
            }}
          >
            <Upload
              className="h-6 w-6"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <p className="mt-2 text-xs font-semibold text-ink">
              Arraste seu arquivo .CSV ou .OFX aqui
            </p>
            <p className="mt-0.5 text-[11px] text-muted">
              Nenhum arquivo sai do seu dispositivo
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.ofx,.txt"
              onChange={handleFileInputChange}
              className="hidden"
            />

            <div className="mt-3 flex w-full flex-col gap-2">
              <button
                type="button"
                disabled={!targetKey}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold transition-transform active:scale-[0.98] disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--color-brand)',
                  color: 'var(--color-text-on-brand)',
                }}
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>Selecionar arquivo OFX / CSV</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSampleCsv}
                className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold text-muted transition-colors active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Baixar CSV de exemplo para testar</span>
              </button>
            </div>
          </div>
        </div>

        {/* Feedback Lottie pós-importação */}
        {importFeedback && (
          <div className="card-surface flex items-center gap-3 rounded-2xl p-3.5">
            <LottieBadge
              animationData={checkCalmData}
              size={38}
              loop={false}
              ariaLabel="Importação concluída"
            />
            <p className="text-xs font-semibold text-ink">{importFeedback}</p>
          </div>
        )}

        {/* Pré-visualização + Deduplicação + Categorização em lote */}
        {parsedResult && (
          <div className="card-surface flex flex-col gap-3 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-ink">
                  {loadedFileName}
                </p>
                <p className="text-[11px] uppercase text-muted">
                  Formato {parsedResult.format} · {parsedResult.items.length}{' '}
                  detectados
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                  style={{
                    backgroundColor: 'var(--color-positive-soft)',
                    color: 'var(--color-positive)',
                  }}
                >
                  {parsedResult.newCount} novos
                </span>
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-bold"
                  style={{
                    backgroundColor: 'var(--color-warning-soft)',
                    color: 'var(--color-warning)',
                  }}
                >
                  {parsedResult.duplicateCount} duplicados
                </span>
              </div>
            </div>

            {parsedResult.newCount > 0 && categories.length > 0 && (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-muted">
                  Categorizar todos os novos em lote
                </span>
                <select
                  value={bulkCategoryId}
                  onChange={(e) => handleApplyBulkCategory(e.target.value)}
                  className="min-h-11 rounded-xl border px-3 text-xs text-ink"
                  style={{
                    backgroundColor: 'var(--color-bg-app)',
                    borderColor: 'var(--color-border-subtle)',
                  }}
                >
                  <option value="">Automático pelo local (ou Indefinido)</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {parsedResult.items.length === 0 ? (
              <p className="text-xs text-muted">
                Nenhum lançamento válido encontrado no arquivo.
              </p>
            ) : (
              <ul className="flex max-h-[280px] flex-col gap-2 overflow-y-auto pr-0.5">
                {parsedResult.items.map((item) => {
                  const isSelected =
                    !item.isDuplicate && !excludedHashes.has(item.importHash);

                  return (
                    <li
                      key={item.importHash}
                      className="flex flex-col gap-2 rounded-xl border p-2.5"
                      style={{
                        backgroundColor: 'var(--color-bg-app)',
                        borderColor: item.isDuplicate
                          ? 'var(--color-border-subtle)'
                          : 'var(--color-border-strong)',
                        opacity: item.isDuplicate ? 0.65 : 1,
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <label className="flex min-w-0 flex-1 items-start gap-2.5">
                          <input
                            type="checkbox"
                            disabled={item.isDuplicate}
                            checked={isSelected}
                            onChange={() =>
                              toggleItemSelection(item.importHash)
                            }
                            className="mt-0.5 h-4 w-4 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-ink">
                              {item.description}
                            </p>
                            <p className="text-[11px] text-muted">
                              {item.date.split('-').reverse().join('/')} ·{' '}
                              {item.isDuplicate
                                ? 'Duplicado (ignorado)'
                                : 'Novo'}
                            </p>
                          </div>
                        </label>

                        <span
                          className={`tabular-money shrink-0 text-xs font-bold ${
                            isHidden ? 'select-none blur-sm' : ''
                          }`}
                          style={{
                            color:
                              item.direction === 'income'
                                ? 'var(--color-positive)'
                                : 'var(--color-negative)',
                          }}
                        >
                          {item.direction === 'income' ? '+' : '-'}
                          {formatCents(item.amountCents)}
                        </span>
                      </div>

                      {isSelected && categories.length > 0 && (
                        <select
                          value={rowCategories[item.importHash] ?? bulkCategoryId}
                          onChange={(e) =>
                            setRowCategories((prev) => ({
                              ...prev,
                              [item.importHash]: e.target.value,
                            }))
                          }
                          aria-label={`Categoria para ${item.description}`}
                          className="h-9 rounded-lg border px-2 text-[11px] text-ink"
                          style={{
                            backgroundColor: 'var(--color-bg-surface)',
                            borderColor: 'var(--color-border-subtle)',
                          }}
                        >
                          <option value="">Indefinido</option>
                          {categories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <button
              type="button"
              disabled={isImporting || selectedNewItems.length === 0}
              onClick={() => void handleImportConfirm()}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-45"
              style={{
                backgroundColor: 'var(--color-positive)',
                color: '#FFFFFF',
              }}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                {selectedNewItems.length === 0
                  ? 'Nenhum item novo para importar'
                  : isImporting
                    ? 'Importando...'
                    : `Importar ${selectedNewItems.length} ${
                        selectedNewItems.length === 1
                          ? 'lançamento'
                          : 'lançamentos'
                      }`}
              </span>
            </button>
          </div>
        )}
      </div>
    </ProGate>
  );
}
