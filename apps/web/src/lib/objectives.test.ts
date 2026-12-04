import { describe, expect, it } from 'vitest';
import type { TargetsGridDto } from '@erp/shared';
import {
  carrierNote,
  cleanValue,
  columnTree,
  figuresOf,
  editKey,
  formatFigure,
  liveRemaining,
  pendingCells,
  putBody,
  visibleColumns,
} from './objectives';

const LEAD = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const FAMILY = '00000000-0000-4000-8000-00000000f001';
const PRODUCT = '00000000-0000-4000-8000-00000000c001';

const grid: TargetsGridDto = {
  period: '2026-12',
  lead: { id: LEAD, fullName: 'Chef', role: 'SUPERVISOR' },
  canEdit: true,
  columns: [
    { key: 'total', kind: 'TOTAL', scope: null, label: 'Total', parentKey: null },
    {
      key: `c:${FAMILY}`,
      kind: 'FAMILY',
      scope: { categoryId: FAMILY },
      label: 'Boissons',
      parentKey: null,
    },
    {
      key: `p:${PRODUCT}`,
      kind: 'PRODUCT',
      scope: { productId: PRODUCT },
      label: 'Eau 1.5L',
      parentKey: `c:${FAMILY}`,
    },
  ],
  rows: [
    {
      id: A,
      fullName: 'Ali',
      role: 'SELLER',
      team: false,
      group: null,
      under: null,
      on: null,
      cells: { total: { caisses: '100.000', da: '500000.00', nbBl: null } },
    },
    {
      id: B,
      fullName: 'Bob',
      role: 'SELLER',
      team: false,
      group: null,
      under: null,
      on: null,
      cells: {},
    },
  ],
  received: { total: { caisses: '300.000', da: '1000000.00', nbBl: null } },
  remaining: null,
};

describe('objectives grid model', () => {
  it('keeps what is saved when nothing was typed or the same number was typed', () => {
    const edits = new Map([
      [editKey(`u:${A}`, 'total', 'C'), '100'],
      [editKey(`u:${A}`, 'total', 'D'), '500 000,00'],
    ]);
    expect(pendingCells(grid, edits)).toEqual([]);
  });

  it('lists changed and cleared cells, and marks an invalid one without sending it', () => {
    const edits = new Map([
      [editKey(`u:${A}`, 'total', 'C'), '120,5'],
      [editKey(`u:${B}`, 'total', 'D'), ''],
      [editKey(`u:${B}`, `p:${PRODUCT}`, 'C'), '1.2345'],
      [editKey(`u:${A}`, 'total', 'D'), ''],
    ]);
    const cells = pendingCells(grid, edits);
    expect(cells.map((c) => [c.key, c.value, c.valid])).toEqual([
      [editKey(`u:${A}`, 'total', 'C'), '120.5', true],
      [editKey(`u:${B}`, `p:${PRODUCT}`, 'C'), '1.2345', false],
      [editKey(`u:${A}`, 'total', 'D'), null, true],
    ]);
  });

  it('builds the PUT body: user cells, the lead team cell, scope of the column', () => {
    const edits = new Map([
      [editKey(`u:${A}`, `p:${PRODUCT}`, 'C'), '4'],
      [editKey(`t:${LEAD}`, `c:${FAMILY}`, 'D'), '2500.5'],
    ]);
    expect(putBody(pendingCells(grid, edits)).cells).toEqual([
      { userId: A, metric: 'CAISSES', scope: { productId: PRODUCT }, value: '4' },
      { teamManagerId: LEAD, metric: 'CA_TTC', scope: { categoryId: FAMILY }, value: '2500.5' },
    ]);
  });

  it('computes the reste à répartir live, negative when over', () => {
    expect(liveRemaining(grid, new Map(), 'total', 'C')).toBe('200.000');
    const typed = new Map([[editKey(`u:${B}`, 'total', 'C'), '250']]);
    expect(liveRemaining(grid, typed, 'total', 'C')).toBe('-50.000');
    const received = new Map([[editKey(`t:${LEAD}`, 'total', 'C'), '400']]);
    expect(liveRemaining(grid, received, 'total', 'C')).toBe('300.000');
    // No received value on the column: nothing to split.
    expect(liveRemaining(grid, new Map(), `c:${FAMILY}`, 'C')).toBeNull();
    // An invalid typed value is ignored, not counted as zero or as text.
    const bad = new Map([[editKey(`u:${B}`, 'total', 'C'), 'abc']]);
    expect(liveRemaining(grid, bad, 'total', 'C')).toBe('200.000');
    expect(
      liveRemaining({ ...grid, lead: null, received: null }, new Map(), 'total', 'C'),
    ).toBeNull();
  });

  it('has the Nb BL figure on the total column only, a whole number', () => {
    expect(grid.columns.map((c) => figuresOf(c))).toEqual([
      ['C', 'D', 'N'],
      ['C', 'D'],
      ['C', 'D'],
    ]);
    const edits = new Map([
      [editKey(`u:${A}`, 'total', 'N'), '120'],
      [editKey(`u:${B}`, 'total', 'N'), '12,5'],
    ]);
    const cells = pendingCells(grid, edits);
    expect(cells.map((c) => c.valid)).toEqual([true, false]);
    expect(putBody(cells.slice(0, 1)).cells).toEqual([
      { userId: A, metric: 'NB_BL', scope: null, value: '120' },
    ]);
  });

  it('edits the company line of the company view; its reste counts no row twice', () => {
    const CHEF = '00000000-0000-4000-8000-0000000000c1';
    const row = (id: string, under: string | null, caisses: string | null) => ({
      id,
      fullName: id,
      role: 'SUPERVISOR' as const,
      team: true,
      group: null,
      under,
      on: null,
      cells: { total: { caisses, da: null, nbBl: null } },
    });
    const company: TargetsGridDto = {
      ...grid,
      lead: null,
      rows: [row(CHEF, null, '600.000'), row(A, CHEF, '400.000'), row(B, null, '100.000')],
      received: { total: { caisses: '1000.000', da: null, nbBl: '50' } },
    };
    expect(liveRemaining(company, new Map(), 'total', 'C')).toBe('300.000');
    // The chef's target typed away: his supervisor counts instead.
    const noChef = new Map([[editKey(`t:${CHEF}`, 'total', 'C'), '']]);
    expect(liveRemaining(company, noChef, 'total', 'C')).toBe('500.000');
    expect(liveRemaining(company, new Map(), 'total', 'N')).toBe('50');
    const edits = new Map([[editKey('company', 'total', 'C'), '900']]);
    expect(liveRemaining(company, edits, 'total', 'C')).toBe('200.000');
    expect(putBody(pendingCells(company, edits)).cells).toEqual([
      { company: true, metric: 'CAISSES', scope: null, value: '900' },
    ]);
    // Cleared, then nothing to split.
    const cleared = new Map([[editKey('company', 'total', 'C'), '']]);
    expect(liveRemaining(company, cleared, 'total', 'C')).toBeNull();
  });

  it('groups products under their family and opens a family on demand', () => {
    const tree = columnTree(grid.columns);
    expect(tree.total?.key).toBe('total');
    expect(tree.roots.map((n) => n.col.key)).toEqual([`c:${FAMILY}`]);
    expect(visibleColumns(tree.roots, new Set()).map((v) => v.node.col.label)).toEqual([
      'Boissons',
    ]);
    expect(
      visibleColumns(tree.roots, new Set([`c:${FAMILY}`])).map((v) => [v.node.col.label, v.depth]),
    ).toEqual([
      ['Boissons', 0],
      ['Eau 1.5L', 1],
    ]);
  });

  it('formats figures with thin spaces and a decimal comma', () => {
    expect(formatFigure('12345.5')).toBe('12 345,5');
    expect(formatFigure('200.000')).toBe('200');
    expect(formatFigure('-50.000')).toBe('-50');
    expect(formatFigure(null)).toBe('-');
    expect(formatFigure('1234.5', 2)).toBe('1 234,5');
    expect(cleanValue(' 1 234,5 ')).toBe('1234.5');
  });
});

describe('carrierNote (phase 41a): where a line target lives', () => {
  const base = grid.rows[0]!;
  const TRUCK = '00000000-0000-4000-8000-00000000d001';
  const POST = '00000000-0000-4000-8000-00000000e001';

  it('names the truck of a seller line and the post of a team line', () => {
    expect(
      carrierNote({ ...base, on: { kind: 'VEHICLE', id: TRUCK, label: 'VAN-MIX-MSILA' } }),
    ).toEqual({ key: 'onTruck', label: 'VAN-MIX-MSILA' });
    expect(
      carrierNote({
        ...base,
        role: 'SUPERVISOR',
        team: true,
        on: { kind: 'ZONE', id: POST, label: "M'Sila" },
      }),
    ).toEqual({ key: 'onPost', label: "M'Sila" });
  });

  it('says a seller or pré-vendeur without a truck, and a team without a post, stay on the person', () => {
    expect(carrierNote(base)).toEqual({ key: 'noTruck', label: null });
    expect(carrierNote({ ...base, role: 'PREVENDEUR' })).toEqual({ key: 'noTruck', label: null });
    expect(carrierNote({ ...base, role: 'SUPERVISOR', team: true })).toEqual({
      key: 'noPost',
      label: null,
    });
  });

  it('says nothing for anyone else', () => {
    expect(carrierNote({ ...base, role: 'LIVREUR' })).toBeNull();
  });
});

describe('liveRemaining with a shared truck (phase 41a)', () => {
  it('counts a truck target once when two lines are on the same truck', () => {
    const TRUCK = '00000000-0000-4000-8000-00000000d001';
    const on = { kind: 'VEHICLE' as const, id: TRUCK, label: 'VAN-1' };
    const shared: TargetsGridDto = {
      ...grid,
      rows: [
        { ...grid.rows[0]!, on },
        { ...grid.rows[1]!, on, cells: grid.rows[0]!.cells },
      ],
    };
    expect(liveRemaining(shared, new Map(), 'total', 'C')).toBe('200.000');
  });
});
