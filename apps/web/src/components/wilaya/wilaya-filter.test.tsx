import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import type { WilayaFilter as Filter } from '@/lib/wilaya-filter';
import { availableOptions, toggleCode, WilayaFilter } from './wilaya-filter';

vi.mock('@/lib/wilaya-filter', () => ({ useWilayaFilter: () => ({}) }));

const MESSAGES = { ar, fr, en } as const;
const filter = (over: Partial<Filter> = {}): Filter => ({
  available: [5, 16, 28],
  codes: [],
  setCodes: vi.fn(),
  show: true,
  ready: true,
  param: '',
  ...over,
});
const show = (f: Filter, locale: keyof typeof MESSAGES = 'fr') =>
  render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      <WilayaFilter filter={f} meaning="Ce que la wilaya veut dire ici" />
    </NextIntlClientProvider>,
  );

describe('WilayaFilter', () => {
  afterEach(cleanup);

  it('lists only the wilayas it is given', () => {
    const options = availableOptions([5, 28], 'fr');
    expect(options.map((o) => o.id)).toEqual(['5', '28']);
    expect(options[0]!.label).toContain('Batna');
  });

  it('toggles a wilaya in and out', () => {
    expect(toggleCode([5], 28)).toEqual([5, 28]);
    expect(toggleCode([5, 28], 5)).toEqual([28]);
  });

  it('shows the field, what the filter means and a chip per chosen wilaya', () => {
    show(filter({ codes: [28, 5] }));
    expect(screen.getByTestId('wilaya-filter')).toBeTruthy();
    expect(screen.getByText('Ce que la wilaya veut dire ici')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('says "all" with nothing chosen, in each language', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const view = show(filter(), locale);
      expect(view.container.textContent).toContain(MESSAGES[locale].wilayaFilter.all);
      view.unmount();
    }
  });

  it('shows nothing when there is no choice to make', () => {
    const view = show(filter({ show: false, available: [28] }));
    expect(view.container.innerHTML).toBe('');
  });
});
