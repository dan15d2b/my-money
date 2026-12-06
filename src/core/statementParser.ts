import { assertIntegerCents, parseInputToCents } from './currency';

export type ImportedFormat = 'csv' | 'ofx';

export interface ParsedStatementItem {
  date: string; // YYYY-MM-DD
  description: string;
  signedAmountCents: number; // positivo = entrada, negativo = saída
  direction: 'income' | 'expense';
  amountCents: number; // sempre positivo (inteiro em centavos)
  importHash: string;
}

export interface ParseStatementResult {
  format: ImportedFormat;
  items: ParsedStatementItem[];
  skippedRows: number;
  warnings: string[];
}

export interface DeduplicatedStatementItem extends ParsedStatementItem {
  isDuplicate: boolean;
}

export interface DeduplicationResult {
  items: DeduplicatedStatementItem[];
  newCount: number;
  duplicateCount: number;
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Hash determinístico síncrono (FNV-1a duplo 64-bit em hex) para import_hash,
 * funcionando de forma idêntica no navegador, Node (Vitest) e Android WebView.
 */
function deterministicHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `imp_${part1}${part2}`;
}

export function computeImportHash(params: {
  date: string;
  signedAmountCents: number;
  description: string;
  targetKey: string;
  occurrenceIndex: number;
}): string {
  assertIntegerCents(params.signedAmountCents, 'signedAmountCents');
  const canonical = [
    normalizeText(params.targetKey),
    params.date.trim(),
    String(params.signedAmountCents),
    normalizeText(params.description),
    `#${params.occurrenceIndex}`,
  ].join('|');
  return deterministicHashHex(canonical);
}

function parseFlexibleDate(raw: string): string | null {
  const cleaned = raw.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return null;

  // YYYY-MM-DD ou YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(cleaned);
  if (isoMatch) {
    const y = Number.parseInt(isoMatch[1], 10);
    const m = Number.parseInt(isoMatch[2], 10);
    const d = Number.parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY ou DD-MM-YYYY
  const brMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(cleaned);
  if (brMatch) {
    const d = Number.parseInt(brMatch[1], 10);
    const m = Number.parseInt(brMatch[2], 10);
    const y = Number.parseInt(brMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // OFX YYYYMMDD...
  const ofxMatch = /^(\d{4})(\d{2})(\d{2})/.exec(cleaned);
  if (ofxMatch) {
    const y = Number.parseInt(ofxMatch[1], 10);
    const m = Number.parseInt(ofxMatch[2], 10);
    const d = Number.parseInt(ofxMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  return null;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

function assignHashes(
  rawItems: { date: string; description: string; signedAmountCents: number }[],
  targetKey: string,
): ParsedStatementItem[] {
  const seenCounts = new Map<string, number>();

  return rawItems.map((entry) => {
    const baseKey = `${entry.date}|${entry.signedAmountCents}|${normalizeText(entry.description)}`;
    const occurrenceIndex = (seenCounts.get(baseKey) ?? 0) + 1;
    seenCounts.set(baseKey, occurrenceIndex);

    const importHash = computeImportHash({
      date: entry.date,
      signedAmountCents: entry.signedAmountCents,
      description: entry.description,
      targetKey,
      occurrenceIndex,
    });

    const direction = entry.signedAmountCents >= 0 ? 'income' : 'expense';
    return {
      date: entry.date,
      description: entry.description,
      signedAmountCents: entry.signedAmountCents,
      direction,
      amountCents: Math.abs(entry.signedAmountCents),
      importHash,
    };
  });
}

export function parseCsvStatement(
  content: string,
  targetKey: string,
): ParseStatementResult {
  const cleanContent = content.replace(/^\uFEFF/, '');
  const lines = cleanContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      format: 'csv',
      items: [],
      skippedRows: 0,
      warnings: ['Arquivo CSV vazio.'],
    };
  }

  const headerLine = lines[0];
  const semicolonCount = (headerLine.match(/;/g) ?? []).length;
  const commaCount = (headerLine.match(/,/g) ?? []).length;
  const delimiter = semicolonCount >= commaCount && semicolonCount > 0 ? ';' : ',';

  const headerCols = splitCsvLine(headerLine, delimiter).map(normalizeText);

  const dateCol = headerCols.findIndex((h) =>
    ['data', 'date', 'dt', 'vencimento', 'data lancamento', 'data movimentacao'].includes(h),
  );
  const descCol = headerCols.findIndex((h) =>
    [
      'descricao',
      'historico',
      'memo',
      'title',
      'lancamento',
      'estabelecimento',
      'nome',
      'description',
    ].includes(h),
  );
  const amountCol = headerCols.findIndex((h) =>
    ['valor', 'amount', 'quantia', 'valor (r$)', 'valor r$', 'total'].includes(h),
  );
  const debitCol = headerCols.findIndex((h) =>
    ['debito', 'saida', 'debit'].includes(h),
  );
  const creditCol = headerCols.findIndex((h) =>
    ['credito', 'entrada', 'credit'].includes(h),
  );

  const hasHeader =
    dateCol !== -1 || descCol !== -1 || amountCol !== -1 || debitCol !== -1;

  const effectiveDateCol = dateCol !== -1 ? dateCol : 0;
  const effectiveDescCol = descCol !== -1 ? descCol : 1;
  const effectiveAmountCol = amountCol !== -1 ? amountCol : 2;

  const startRow = hasHeader ? 1 : 0;
  const rawItems: { date: string; description: string; signedAmountCents: number }[] = [];
  let skippedRows = 0;

  for (let i = startRow; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i], delimiter);
    const parsedDate = parseFlexibleDate(cols[effectiveDateCol] ?? '');
    if (!parsedDate) {
      skippedRows += 1;
      continue;
    }

    const rawDesc = (cols[effectiveDescCol] ?? '').replace(/^["']|["']$/g, '').trim();
    const description = rawDesc || 'Lançamento importado';

    let signedCents = 0;
    if (debitCol !== -1 || creditCol !== -1) {
      const creditVal =
        creditCol !== -1 ? Math.abs(parseInputToCents(cols[creditCol] ?? '')) : 0;
      const debitVal =
        debitCol !== -1 ? Math.abs(parseInputToCents(cols[debitCol] ?? '')) : 0;
      signedCents = creditVal > 0 ? creditVal : -debitVal;
    } else {
      signedCents = parseInputToCents(cols[effectiveAmountCol] ?? '');
    }

    if (signedCents === 0) {
      skippedRows += 1;
      continue;
    }

    rawItems.push({
      date: parsedDate,
      description,
      signedAmountCents: signedCents,
    });
  }

  return {
    format: 'csv',
    items: assignHashes(rawItems, targetKey),
    skippedRows,
    warnings: [],
  };
}

function extractOfxTag(block: string, tagName: string): string {
  const xmlRegex = new RegExp(`<${tagName}>([^<]*)</${tagName}>`, 'i');
  const xmlMatch = xmlRegex.exec(block);
  if (xmlMatch) return xmlMatch[1].trim();

  const sgmlRegex = new RegExp(`<${tagName}>([^\\r\\n<]+)`, 'i');
  const sgmlMatch = sgmlRegex.exec(block);
  return sgmlMatch ? sgmlMatch[1].trim() : '';
}

export function parseOfxStatement(
  content: string,
  targetKey: string,
): ParseStatementResult {
  const parts = content.split(/<STMTTRN>/i).slice(1);
  const rawItems: { date: string; description: string; signedAmountCents: number }[] = [];
  let skippedRows = 0;

  for (const part of parts) {
    const endIdx = part.search(/<\/STMTTRN>/i);
    const block = endIdx >= 0 ? part.slice(0, endIdx) : part;

    const rawDate = extractOfxTag(block, 'DTPOSTED');
    const rawAmt = extractOfxTag(block, 'TRNAMT');
    const name = extractOfxTag(block, 'NAME');
    const memo = extractOfxTag(block, 'MEMO');

    const parsedDate = parseFlexibleDate(rawDate);
    const signedAmountCents = parseInputToCents(rawAmt);

    if (!parsedDate || signedAmountCents === 0) {
      skippedRows += 1;
      continue;
    }

    const description =
      memo && name && normalizeText(memo) !== normalizeText(name)
        ? `${name} - ${memo}`
        : memo || name || 'Lançamento OFX';

    rawItems.push({
      date: parsedDate,
      description,
      signedAmountCents,
    });
  }

  return {
    format: 'ofx',
    items: assignHashes(rawItems, targetKey),
    skippedRows,
    warnings:
      rawItems.length === 0 ? ['Nenhuma transação <STMTTRN> encontrada no OFX.'] : [],
  };
}

export function parseStatementFile(
  fileName: string,
  content: string,
  targetKey: string,
): ParseStatementResult {
  const lower = fileName.toLowerCase();
  const looksLikeOfx =
    lower.endsWith('.ofx') || /<OFX>|<STMTTRN>/i.test(content);

  return looksLikeOfx
    ? parseOfxStatement(content, targetKey)
    : parseCsvStatement(content, targetKey);
}

export function deduplicateImportedItems(
  items: readonly ParsedStatementItem[],
  existingImportHashes: ReadonlySet<string>,
): DeduplicationResult {
  let newCount = 0;
  let duplicateCount = 0;

  const marked: DeduplicatedStatementItem[] = items.map((item) => {
    const isDuplicate = existingImportHashes.has(item.importHash);
    if (isDuplicate) {
      duplicateCount += 1;
    } else {
      newCount += 1;
    }
    return {
      ...item,
      isDuplicate,
    };
  });

  return {
    items: marked,
    newCount,
    duplicateCount,
  };
}

export function generateSampleCsvContent(yearMonth: string): string {
  return [
    'Data;Descricao;Valor',
    `02/${yearMonth.slice(5, 7)}/${yearMonth.slice(0, 4)};Padaria Pao Quente;-34,90`,
    `05/${yearMonth.slice(5, 7)}/${yearMonth.slice(0, 4)};Farmacia Saude;-89,50`,
    `08/${yearMonth.slice(5, 7)}/${yearMonth.slice(0, 4)};Reembolso Trabalho;240,00`,
    `10/${yearMonth.slice(5, 7)}/${yearMonth.slice(0, 4)};Supermercado Bairro;-218,40`,
  ].join('\n');
}
