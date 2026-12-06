import { describe, expect, it } from 'vitest';
import {
  deduplicateImportedItems,
  parseCsvStatement,
  parseOfxStatement,
  parseStatementFile,
} from '../statementParser';

describe('statementParser.ts — Importador OFX/CSV e Deduplicação por import_hash', () => {
  it('faz parse de CSV brasileiro (;) com valores em centavos inteiros e ignora 100% das duplicatas na 2ª importação', () => {
    const csv = [
      'Data;Descrição;Valor',
      '02/05/2026;Padaria Central;-24,90',
      '02/05/2026;Padaria Central;-24,90', // 2ª compra legítima no mesmo dia
      '05/05/2026;Salário;5.800,00',
    ].join('\n');

    const firstParse = parseCsvStatement(csv, 'acc:nubank');
    expect(firstParse.items).toHaveLength(3);
    expect(firstParse.items[0].date).toBe('2026-05-02');
    expect(firstParse.items[0].amountCents).toBe(2490);
    expect(firstParse.items[0].direction).toBe('expense');
    expect(firstParse.items[2].amountCents).toBe(580000);
    expect(firstParse.items[2].direction).toBe('income');

    // As duas compras iguais no mesmo dia têm hashes distintos (#1 e #2)
    expect(firstParse.items[0].importHash).not.toBe(firstParse.items[1].importHash);

    // 1ª importação (banco vazio): 3 novos, 0 duplicados
    const firstDedup = deduplicateImportedItems(firstParse.items, new Set());
    expect(firstDedup.newCount).toBe(3);
    expect(firstDedup.duplicateCount).toBe(0);

    // Simula persistência dos hashes no SQLite e importa o MESMO CSV pela 2ª vez
    const persistedHashes = new Set(firstParse.items.map((i) => i.importHash));
    const secondParse = parseCsvStatement(csv, 'acc:nubank');
    const secondDedup = deduplicateImportedItems(secondParse.items, persistedHashes);

    expect(secondDedup.newCount).toBe(0);
    expect(secondDedup.duplicateCount).toBe(3);
  });

  it('faz parse de arquivo OFX bancário (SGML sem tags de fechamento)', () => {
    const ofx = `
OFXHEADER:100
<OFX>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKTRANLIST>
          <STMTTRN>
            <TRNTYPE>DEBIT
            <DTPOSTED>20260510120000[-3:BRT]
            <TRNAMT>-149.90
            <MEMO>SUPERMERCADO CENTRAL
          </STMTTRN>
          <STMTTRN>
            <TRNTYPE>CREDIT
            <DTPOSTED>20260511
            <TRNAMT>350.00
            <NAME>PIX RECEBIDO
          </STMTTRN>
        </BANKTRANLIST>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

    const parsed = parseStatementFile('extrato.ofx', ofx, 'acc:itau');
    expect(parsed.format).toBe('ofx');
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0]).toMatchObject({
      date: '2026-05-10',
      description: 'SUPERMERCADO CENTRAL',
      amountCents: 14990,
      direction: 'expense',
    });
    expect(parsed.items[1]).toMatchObject({
      date: '2026-05-11',
      description: 'PIX RECEBIDO',
      amountCents: 35000,
      direction: 'income',
    });

    // Reimportar o mesmo OFX gera 100% de duplicatas
    const saved = new Set(parsed.items.map((i) => i.importHash));
    const reparse = parseOfxStatement(ofx, 'acc:itau');
    const dedup = deduplicateImportedItems(reparse.items, saved);
    expect(dedup.newCount).toBe(0);
    expect(dedup.duplicateCount).toBe(2);
  });
});
