import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import type { KpiCardDto } from '@erp/shared';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import { KpiCard } from './kpi-card';

const LOCALES = { ar, en, fr } as const;
type Locale = keyof typeof LOCALES;

const ca: KpiCardDto = {
  measure: 'caTtc',
  unit: 'DA',
  value: '21420.00',
  estimated: false,
  trend: { previous: '5712.00', percent: '275.0', direction: 'up', estimated: false },
  link: null,
  objectif: '61200.00',
  outOf: null,
  percent: '35.0',
  landing: '64260.00',
  landingPercent: '105.0',
  state: 'AHEAD',
};
const noTarget = { objectif: null, landing: null, landingPercent: null, state: null } as const;
const visits: KpiCardDto = {
  ...ca,
  ...noTarget,
  measure: 'visitsDone',
  unit: 'COUNT',
  value: '6',
  outOf: { kind: 'planned', value: '8' },
  percent: '75.0',
};
const clients: KpiCardDto = {
  ...visits,
  measure: 'activeClients',
  value: '3',
  outOf: { kind: 'universe', value: '40' },
  percent: '7.5',
};

function card(dto: KpiCardDto, locale: Locale = 'fr') {
  render(
    <NextIntlClientProvider locale={locale} messages={LOCALES[locale]}>
      <KpiCard card={dto} />
    </NextIntlClientProvider>,
  );
  return screen.getByTestId(`kpi-${dto.measure}`);
}
/** The text with every kind of space made a plain one. */
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

afterEach(cleanup);

describe.each(['fr', 'ar'] as const)('KpiCard (%s)', (locale) => {
  const t = LOCALES[locale].kpi;

  it.each([
    ['AHEAD', t.state_AHEAD],
    ['ON_TRACK', t.state_ON_TRACK],
    ['LATE', t.state_LATE],
  ] as const)('says the state %s with a word and an icon', (state, word) => {
    const badge = within(card({ ...ca, state }, locale)).getByTestId('kpi-state');
    expect(text(badge)).toBe(word);
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(badge.getAttribute('data-state')).toBe(state);
  });

  it('shows the value, the objectif, the %, the prévision and the trend', () => {
    const el = card(ca, locale);
    expect(text(within(el).getByTestId('kpi-number'))).toBe('21 420,00 DA');
    expect(text(el)).toContain(t.m_caTtc);
    expect(text(within(el).getByTestId('kpi-base'))).toContain('61 200,00 DA');
    expect(text(within(el).getByTestId('kpi-percent'))).toContain('35,0 %');
    const landing = text(within(el).getByTestId('kpi-landing'));
    expect(landing).toContain('105,0 %');
    expect(landing).toContain('64 260,00 DA');
    expect(landing).toContain(t.estimated);
    const trend = text(within(el).getByTestId('kpi-trend'));
    expect(trend).toContain(t.trend_up);
    expect(trend).toContain('+275,0 %');
    expect(trend).toContain('5 712,00 DA');
  });

  it('says it in words when there is no objectif, no prévision and no comparison', () => {
    const el = card({ ...ca, ...noTarget, percent: null, trend: null }, locale);
    expect(text(el)).toContain(t.noObjectif);
    expect(text(el)).toContain(t.noLanding);
    expect(text(el)).toContain(t.noTrend);
    expect(within(el).queryByTestId('kpi-state')).toBeNull();
    expect(within(el).queryByRole('progressbar')).toBeNull();
    expect(text(el)).not.toMatch(/null|undefined|NaN/);
  });

  it('keeps the prévision without its % when there is no objectif', () => {
    const el = card(
      { ...ca, objectif: null, percent: null, landingPercent: null, state: null },
      locale,
    );
    const landing = text(within(el).getByTestId('kpi-landing'));
    expect(landing).toContain('64 260,00 DA');
    expect(landing).not.toContain('%');
  });

  it('shows the visits done over the planned ones, with no prévision', () => {
    const el = card(visits, locale);
    expect(text(within(el).getByTestId('kpi-number'))).toBe(
      `6 ${locale === 'fr' ? 'visites' : 'زيارات'}`,
    );
    expect(text(within(el).getByTestId('kpi-base'))).toBe(`${t.planned} 8`);
    expect(text(within(el).getByTestId('kpi-percent'))).toBe(`75,0 % ${t.done_planned}`);
    expect(within(el).queryByTestId('kpi-landing')).toBeNull();
    expect(text(el)).not.toContain(t.noObjectif);
  });

  it('says when no visit is planned, and when the univers is empty', () => {
    const planned = card(
      { ...visits, outOf: { kind: 'planned', value: '0' }, percent: null },
      locale,
    );
    expect(text(planned)).toContain(t.noPlanned);
    cleanup();
    const universe = card(
      { ...clients, outOf: { kind: 'universe', value: '0' }, percent: null },
      locale,
    );
    expect(text(universe)).toContain(t.noUniverse);
  });

  it('shows the active clients as a % of the univers', () => {
    const el = card(clients, locale);
    expect(text(within(el).getByTestId('kpi-base'))).toBe(`${t.universe} 40`);
    expect(text(within(el).getByTestId('kpi-percent'))).toBe(`7,5 % ${t.done_universe}`);
  });
});

describe('KpiCard', () => {
  it('stops the bar at 100 % and writes the real %', () => {
    const el = card({ ...ca, percent: '134.6' });
    const bar = within(el).getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('100%');
    expect(text(within(el).getByTestId('kpi-percent'))).toContain('134,6 %');
  });

  it('never draws a bar under 0 (more avoirs than sales)', () => {
    const el = card({ ...ca, value: '-500.00', percent: '-0.8' });
    expect((within(el).getByRole('progressbar').firstElementChild as HTMLElement).style.width).toBe(
      '0%',
    );
    expect(text(within(el).getByTestId('kpi-number'))).toBe('-500,00 DA');
  });

  it('says "estimé" on the value and on last month only where the API says so', () => {
    const plain = card({ ...visits, trend: { ...ca.trend!, previous: '2' } });
    expect(text(plain)).not.toContain(fr.kpi.estimated);
    cleanup();
    const el = card({
      ...visits,
      estimated: true,
      trend: { ...ca.trend!, previous: '2', estimated: true },
    });
    expect(text(within(el).getByTestId('kpi-value'))).toContain(fr.kpi.estimated);
    expect(text(within(el).getByTestId('kpi-trend'))).toContain(fr.kpi.estimated);
  });

  it('shows the trend without a % when last month is 0', () => {
    const el = card({
      ...ca,
      trend: { previous: '0.00', percent: null, direction: 'up', estimated: false },
    });
    const trend = text(within(el).getByTestId('kpi-trend'));
    expect(trend).toContain(fr.kpi.trend_up);
    expect(trend).toContain('0,00 DA');
    expect(trend).not.toContain('%');
  });

  it.each([
    ['61061507.00', '61 061 507,00 DA'],
    ['1061061507.00', '1 061 061 507,00 DA'],
  ])('writes %s whole, and it cannot break in the middle', (value, shown) => {
    const el = card({ ...ca, value });
    const number = within(el).getByTestId('kpi-number');
    expect(text(number)).toBe(shown);
    // Only no-break spaces between the digits.
    expect(number.textContent).not.toContain(' ');
    expect(number.querySelector('bdi')?.getAttribute('dir')).toBe('ltr');
  });

  it('drops the useless decimals of the caisses and names the unit', () => {
    const el = card({ ...ca, measure: 'caisses', unit: 'QTY', value: '7.500' });
    expect(text(within(el).getByTestId('kpi-number'))).toBe('7,5 caisses');
  });

  it.each([
    ['fr', 'visitsDone', '0', '0 visite'],
    ['fr', 'visitsDone', '1', '1 visite'],
    ['fr', 'visitsDone', '2', '2 visites'],
    ['fr', 'caisses', '1.500', '1,5 caisse'],
    ['fr', 'caisses', '7.500', '7,5 caisses'],
    ['fr', 'activeClients', '1', '1 client'],
    ['fr', 'nbBl', '1', '1 BL'],
    ['en', 'visitsDone', '1', '1 visit'],
    ['en', 'visitsDone', '0', '0 visits'],
    ['en', 'caisses', '1.000', '1 case'],
    ['en', 'caisses', '1.500', '1,5 cases'],
    ['ar', 'visitsDone', '1', '1 زيارة'],
    ['ar', 'visitsDone', '2', '2 زيارتان'],
    ['ar', 'visitsDone', '3', '3 زيارات'],
    ['ar', 'activeClients', '11', '11 زبونًا'],
    ['ar', 'activeClients', '100', '100 زبون'],
    ['ar', 'caisses', '5.000', '5 صناديق'],
  ] as const)('the unit word follows the number (%s, %s, %s)', (locale, measure, value, shown) => {
    const unit = measure === 'caisses' ? 'QTY' : 'COUNT';
    const el = card({ ...visits, measure, unit, value }, locale);
    expect(text(within(el).getByTestId('kpi-number'))).toBe(shown);
  });

  it('has one link with a short name over the whole card, and nothing to click without one', () => {
    const el = card({ ...ca, link: '/statistiques/kpi/caTtc?period=2027-02' });
    expect(el.tagName).toBe('DIV');
    expect(el.querySelectorAll('a, button')).toHaveLength(1);
    const link = within(el).getByRole('link', {
      name: `${fr.kpi.openDetail} : ${fr.kpi.m_caTtc}`,
    });
    expect(link.getAttribute('href')).toBe('/statistiques/kpi/caTtc?period=2027-02');
    // Stretched from the card itself: nothing positioned or contained in between.
    expect(link.parentElement).toBe(el);
    expect(el.className).toContain('relative');
    expect(link.className).toContain('after:inset-0');
    cleanup();
    const list = card({ ...ca, link: '/ventes?status=VALIDATED' });
    expect(text(list)).toContain(fr.kpi.openList);
    cleanup();
    const plain = card(ca);
    expect(plain.tagName).toBe('DIV');
    expect(plain.querySelector('a, button')).toBeNull();
  });
});
