import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

/** Services where every transaction writes money, stock or a numbered document. */
const CORE = [
  'sales/sale-workflow.service.ts',
  'sales/sales.service.ts',
  'payments/payments.service.ts',
  'purchases/supplier-payments.service.ts',
  'purchases/purchases.service.ts',
  'purchases/purchase-workflow.service.ts',
  'stock/stock-transfers.service.ts',
  'stock/inventories.service.ts',
  'stock/stock-operations.service.ts',
  'tournees/orders.service.ts',
  'treasury/treasury.service.ts',
  'expenses/expenses.service.ts',
];

/** Methods whose transaction only reads. */
const READ_ONLY = new Set(['pricePreview']);

function missingOptions(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(__dirname, '..', file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const missing: string[] = [];
  const visit = (node: ts.Node, method: string): void => {
    const inside = ts.isMethodDeclaration(node) ? node.name.getText(source) : method;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === '$transaction' &&
      node.arguments.length < 2 &&
      !READ_ONLY.has(inside)
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      missing.push(`${file}:${line + 1} ${inside}`);
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source, '');
  return missing;
}

describe('business transactions', () => {
  it('all pass their options (BUSINESS_TX or longer)', () => {
    expect(CORE.flatMap(missingOptions)).toEqual([]);
  });
});
