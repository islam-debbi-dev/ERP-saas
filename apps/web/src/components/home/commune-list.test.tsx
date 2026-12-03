import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import type { HomeCommuneDto } from '@erp/shared';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { CommuneList } from './commune-list';

const LOCALES = { ar, fr } as const;
type Locale = keyof typeof LOCALES;

const msila: HomeCommuneDto = {
  code: 2801,
  label: "M'Sila",
  current: '17136.00',
  previous: '5712.00',
  percent: '300.0',
  level: 'ABOVE',
  point: null,
};

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
function rows(communes: HomeCommuneDto[], locale: Locale = 'fr') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale={locale} messages={LOCALES[locale]}>
        <CommuneList communes={communes} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return screen.getAllByTestId('commune-row');
}

afterEach(cleanup);

describe.each(['fr', 'ar'] as const)('CommuneList (%s)', (locale) => {
  const t = LOCALES[locale].home;

  it.each(['ABOVE', 'NEAR', 'BELOW'] as const)('says %s with a word and an icon', (level) => {
    const badge = within(rows([{ ...msila, level }], locale)[0]!).getByTestId('commune-level');
    expect(text(badge)).toBe(t[`level_${level}`]);
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(badge.getAttribute('data-state')).toBe(level);
  });

  it('shows both amounts and the %', () => {
    const row = rows([msila], locale)[0]!;
    expect(text(within(row).getByTestId('commune-current'))).toContain('17 136,00 DA');
    const previous = text(within(row).getByTestId('commune-previous'));
    expect(previous).toContain(t.lastMonthSameDays);
    expect(previous).toContain('5 712,00 DA');
    expect(text(within(row).getByTestId('commune-percent'))).toContain('300,0 %');
  });

  it('says it in words when last month is 0, with no level and no %', () => {
    const row = rows([{ ...msila, previous: '0.00', percent: null, level: null }], locale)[0]!;
    expect(text(within(row).getByTestId('commune-level'))).toBe(t.level_NONE);
    expect(text(row)).toContain(t.noPercent);
    expect(within(row).queryByTestId('commune-percent')).toBeNull();
    expect(text(row)).not.toMatch(/null|undefined|NaN/);
  });

  it('names the group without a commune', () => {
    const row = rows([{ ...msila, code: null, label: null }], locale)[0]!;
    expect(text(row.querySelector('h3'))).toBe(t.noCommune);
  });

  it('names a commune in the language of the screen', async () => {
    rows([msila], locale);
    expect(await screen.findByText(locale === 'ar' ? /المسيلة/ : /M'Sila/)).toBeTruthy();
  });
});

describe('CommuneList', () => {
  it.each([
    ['61061507.00', '61 061 507,00 DA'],
    ['1061061507.00', '1 061 061 507,00 DA'],
  ])('writes %s whole, and it cannot break in the middle', (value, shown) => {
    const row = rows([{ ...msila, current: value, previous: value }])[0]!;
    for (const id of ['commune-current', 'commune-previous']) {
      const figure = within(row).getByTestId(id).querySelector('bdi')!;
      expect(text(figure)).toBe(shown);
      expect(figure.textContent).not.toContain(' ');
      expect(figure.className).toContain('whitespace-nowrap');
    }
  });

  it('keeps the order of the API, and shows the rest on a tap', () => {
    const many = Array.from({ length: 23 }, (_, i) => ({
      ...msila,
      code: 900000 + i,
      label: `C${i}`,
    }));
    const first = rows(many);
    expect(first).toHaveLength(20);
    expect(first.slice(0, 3).map((r) => text(r.querySelector('h3')))).toEqual(['C0', 'C1', 'C2']);
    fireEvent.click(screen.getByRole('button', { name: /23/ }));
    expect(screen.getAllByTestId('commune-row')).toHaveLength(23);
  });
});
