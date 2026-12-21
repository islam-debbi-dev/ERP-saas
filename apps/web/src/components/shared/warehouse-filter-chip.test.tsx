import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fr from '@/messages/fr.json';
import { WarehouseFilterChip } from './warehouse-filter-chip';

const scope = vi.hoisted(() => ({
  value: {
    warehouseId: 'w1',
    setWarehouseId: vi.fn(),
    options: [
      { id: 'w1', name: 'Depot Bourdj' },
      { id: 'w2', name: 'Depot Alger' },
    ],
    show: true,
    ready: true,
  },
}));
vi.mock('@/lib/warehouse-scope', () => ({ useWarehouseScope: () => scope.value }));

function view() {
  return render(
    <NextIntlClientProvider locale="fr" messages={fr}>
      <WarehouseFilterChip />
    </NextIntlClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  scope.value = { ...scope.value, warehouseId: 'w1', show: true };
  scope.value.setWarehouseId.mockClear();
});

describe('WarehouseFilterChip', () => {
  it('names the picked dépôt and resets to all on ×', () => {
    view();
    const chip = screen.getByTestId('warehouse-filter-chip');
    expect(chip.textContent).toContain('Filtré sur : Depot Bourdj');
    // The name is bidi-isolated so the colon stays with the label in Arabic.
    expect(chip.querySelector('bdi')?.textContent).toBe('Depot Bourdj');
    fireEvent.click(screen.getByRole('button', { name: 'Afficher tous les dépôts' }));
    expect(scope.value.setWarehouseId).toHaveBeenCalledWith('');
  });

  it('is hidden on "all" and for a user without a switcher', () => {
    scope.value = { ...scope.value, warehouseId: '' };
    view();
    expect(screen.queryByTestId('warehouse-filter-chip')).toBeNull();
    cleanup();
    scope.value = { ...scope.value, warehouseId: 'w1', show: false };
    view();
    expect(screen.queryByTestId('warehouse-filter-chip')).toBeNull();
  });
});
