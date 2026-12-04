import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import type { HomeMemberDto, HomePersonDto, HomeTargetDto } from '@erp/shared';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { CounterCard, PersonCard } from './person-card';

const LOCALES = { ar, fr } as const;
type Locale = keyof typeof LOCALES;

const target: HomeTargetDto = {
  basis: 'CA_TTC',
  objectif: '30000.00',
  realisation: '15708.00',
  percent: '52.4',
  landing: '47124.00',
  landingPercent: '157.1',
  state: 'AHEAD',
};
const noTarget: HomeTargetDto = {
  basis: null,
  objectif: null,
  realisation: null,
  percent: null,
  landing: null,
  landingPercent: null,
  state: null,
};
const member: HomeMemberDto = {
  id: 'm1',
  fullName: 'Vendeur Alpha',
  carrier: {
    kind: 'person',
    id: 'm1',
    label: 'Vendeur Alpha',
    labels: null,
    holder: 'Vendeur Alpha',
    holders: [],
  },
  role: 'SELLER',
  kind: 'member',
  target,
  visitsDone: '2',
  visitsPlanned: '8',
  visitsEstimated: false,
  activeClients: '3',
  universe: '40',
  nbBl: '5',
  daysWorked: '6',
  link: '/equipe/m1?period=2027-02',
  topProducts: [
    {
      id: 'p1',
      label: 'P1 jus',
      basis: 'CAISSES',
      objectif: '6.000',
      realisation: '5.000',
      percent: '83.3',
    },
    {
      id: 'p2',
      label: null,
      basis: 'CA_TTC',
      objectif: '2856.00',
      realisation: '0.00',
      percent: null,
    },
  ],
  moreProducts: true,
};

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
function card(person: HomePersonDto | HomeMemberDto, locale: Locale = 'fr') {
  render(
    <NextIntlClientProvider locale={locale} messages={LOCALES[locale]}>
      <PersonCard person={person} />
    </NextIntlClientProvider>,
  );
  return screen.getByTestId('person-card');
}

afterEach(cleanup);

describe.each(['fr', 'ar'] as const)('PersonCard (%s)', (locale) => {
  const { home: t, kpi: tk, roles } = LOCALES[locale];

  it.each(['AHEAD', 'ON_TRACK', 'LATE'] as const)(
    'says the state %s with a word and an icon',
    (state) => {
      const badge = within(card({ ...member, target: { ...target, state } }, locale)).getByTestId(
        'kpi-state',
      );
      expect(text(badge)).toBe(tk[`state_${state}`]);
      expect(badge.querySelector('svg')).not.toBeNull();
    },
  );

  it('shows his name, role, %, basis, figures, visits, clients, BL and days', () => {
    const el = card(member, locale);
    const row = (id: string) => text(within(el).getByTestId(id));
    expect(row('person-name')).toBe('Vendeur Alpha');
    expect(text(el)).toContain(roles.SELLER);
    expect(row('kpi-number')).toBe('52,4 %');
    expect(row('person-basis')).toBe(t.basis_CA_TTC);
    expect(row('person-done')).toContain('15 708,00 DA');
    expect(row('person-objectif')).toContain('30 000,00 DA');
    expect(row('person-landing')).toContain('157,1 %');
    expect(row('person-landing')).toContain(tk.estimated);
    expect(row('person-visits')).toBe(`${t.visits} 2 / 8`);
    expect(row('person-clients')).toBe(`${t.clients} 3 / 40`);
    expect(row('person-bl')).toBe(`${tk.m_nbBl} 5`);
    expect(row('person-days')).toBe(`${t.daysWorked} 6`);
  });

  it('names a truck first and its driver small under it (phase 41b)', () => {
    const el = card(
      {
        ...member,
        carrier: {
          kind: 'vehicle',
          id: 'v1',
          label: 'CAM-01',
          labels: null,
          holder: 'Vendeur Alpha',
          holders: [],
        },
      },
      locale,
    );
    expect(text(within(el).getByTestId('person-name'))).toBe('CAM-01');
    expect(text(within(el).getByTestId('person-holder'))).toBe('Vendeur Alpha');
  });

  it('names a post in the screen language and says "Poste vacant" when nobody holds it', () => {
    const el = card(
      {
        ...member,
        id: null,
        fullName: '',
        kind: 'team',
        carrier: {
          kind: 'post',
          id: 'z1',
          label: "Superviseur · M'Sila",
          labels: { ar: 'مشرف · المسيلة', fr: "Superviseur · M'Sila", en: "Supervisor · M'Sila" },
          holder: null,
          holders: [],
        },
      },
      locale,
    );
    expect(text(within(el).getByTestId('person-name'))).toBe(
      locale === 'ar' ? 'مشرف · المسيلة' : "Superviseur · M'Sila",
    );
    expect(text(within(el).getByTestId('person-holder'))).toBe(LOCALES[locale].stats.vacantPost);
  });

  it('says it in words when nobody is in his univers, never "3 / 0"', () => {
    const el = card({ ...member, universe: '0' }, locale);
    expect(text(within(el).getByTestId('person-clients'))).toBe(
      `${tk.m_activeClients} 3${tk.noUniverse}`,
    );
  });

  it('reads the % on the caisses when the API says so', () => {
    const el = card(
      {
        ...member,
        target: { ...target, basis: 'CAISSES', objectif: '4.000', realisation: '2.500' },
      },
      locale,
    );
    expect(text(within(el).getByTestId('person-basis'))).toBe(t.basis_CAISSES);
    expect(text(within(el).getByTestId('person-done'))).toBe(`${t.done} 2,5`);
    expect(text(within(el).getByTestId('person-objectif'))).not.toContain('DA');
  });

  it('says it in words when he has no objectif', () => {
    const el = card({ ...member, target: noTarget, topProducts: [], moreProducts: false }, locale);
    expect(text(el)).toContain(tk.noObjectif);
    expect(within(el).queryByTestId('kpi-state')).toBeNull();
    expect(within(el).queryByRole('progressbar')).toBeNull();
    expect(within(el).queryByTestId('person-products')).toBeNull();
    expect(text(el)).not.toMatch(/null|undefined|NaN/);
  });

  it('says it in words when there is no prévision yet', () => {
    const early = { ...target, landing: null, landingPercent: null, state: null };
    const el = card({ ...member, target: early }, locale);
    expect(text(el)).toContain(tk.noLanding);
    expect(within(el).queryByTestId('kpi-state')).toBeNull();
    expect(text(within(el).getByTestId('kpi-number'))).toBe('52,4 %');
  });

  it('shows his products as bars, in the order of the API, with their unit', () => {
    const el = card(member, locale);
    const products = within(el).getAllByTestId('person-product');
    expect(products).toHaveLength(2);
    expect(text(products[0]!)).toContain('P1 jus');
    expect(text(products[0]!)).toContain('83,3 %');
    expect(text(products[0]!)).toContain(`5${t.of}6 ${locale === 'fr' ? 'caisses' : 'صناديق'}`);
    expect(within(products[0]!).getByRole('progressbar').getAttribute('aria-valuenow')).toBe(
      '83.3',
    );
    // No name, no %.
    expect(text(products[1]!)).toContain(t.noName);
    expect(text(products[1]!)).toContain('0,00 DA');
    expect(within(products[1]!).queryByRole('progressbar')).toBeNull();
    expect(text(el)).toContain(t.moreProducts);
  });
});

describe('PersonCard', () => {
  it('says "estimé" on the visits and the days only where the API says so', () => {
    const visits = (el: HTMLElement) => text(within(el).getByTestId('person-visits'));
    expect(visits(card(member))).not.toContain(fr.kpi.estimated);
    cleanup();
    const el = card({ ...member, visitsEstimated: true });
    expect(visits(el)).toContain(fr.kpi.estimated);
    expect(text(within(el).getByTestId('person-days'))).toContain(fr.kpi.estimated);
  });

  it('stops the bar at 100 % and writes the real %', () => {
    const el = card({ ...member, target: { ...target, percent: '134.6' }, topProducts: [] });
    expect(within(el).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
    expect(text(within(el).getByTestId('kpi-number'))).toBe('134,6 %');
  });

  it.each([
    ['61061507.00', '61 061 507,00 DA'],
    ['1061061507.00', '1 061 061 507,00 DA'],
  ])('writes %s whole, and it cannot break in the middle', (value, shown) => {
    const el = card({ ...member, target: { ...target, realisation: value, objectif: value } });
    for (const id of ['person-done', 'person-objectif']) {
      const figure = within(el).getByTestId(id).querySelector('bdi')!;
      expect(text(figure)).toBe(shown);
      expect(figure.textContent).not.toContain(' ');
      expect(figure.className).toContain('whitespace-nowrap');
      expect(figure.getAttribute('dir')).toBe('ltr');
    }
  });

  it('has one link to his page, named after him, and nothing to click without one', () => {
    const el = card(member);
    expect(el.querySelectorAll('a, button')).toHaveLength(1);
    const link = within(el).getByRole('link', {
      name: `${fr.home.openMember} : Vendeur Alpha`,
    });
    expect(link.getAttribute('href')).toBe('/equipe/m1?period=2027-02');
    cleanup();
    expect(card({ ...member, link: null }).querySelector('a, button')).toBeNull();
  });

  it('opens the KPI page of a team, with its own words', () => {
    const { topProducts: _products, moreProducts: _more, ...person } = member;
    const el = card({
      ...person,
      kind: 'team',
      role: 'SUPERVISOR',
      link: '/statistiques/kpi/caTtc?period=2027-02&scope=team&id=m1',
    });
    expect(text(el)).toContain(fr.kpi.openDetail);
    expect(text(el)).not.toContain(fr.home.openMember);
    expect(within(el).queryByTestId('person-products')).toBeNull();
  });
});

describe.each(['fr', 'ar'] as const)('CounterCard (%s)', (locale) => {
  const t = LOCALES[locale].home;
  it.each(['ordersToAssign', 'clientsWithoutCommune'] as const)('%s', (kind) => {
    const show = (count: number) => {
      render(
        <NextIntlClientProvider locale={locale} messages={LOCALES[locale]}>
          <CounterCard kind={kind} count={count} link="/x" />
        </NextIntlClientProvider>,
      );
      return screen.getByTestId(`counter-${kind}`);
    };
    const busy = show(12);
    expect(text(within(busy).getByTestId('kpi-number'))).toBe('12');
    expect(text(busy)).toContain(t[`${kind}Help`]);
    expect(within(busy).getByRole('link').getAttribute('href')).toBe('/x');
    expect(busy.className).toContain('border-amber');
    cleanup();
    const calm = show(0);
    expect(text(calm)).toContain(t.nothingToDo);
    expect(calm.className).not.toContain('border-amber');
  });
});
