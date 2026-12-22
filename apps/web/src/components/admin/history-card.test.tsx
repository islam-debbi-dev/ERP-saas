import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/fr.json';
import { HistoryCard } from './history-card';

const rows = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('@/lib/admin', () => ({
  useTenantHistory: () => ({
    data: { pages: [{ items: rows.items }] },
    isError: false,
    isPending: false,
    hasNextPage: false,
  }),
}));

const row = (action: string) => ({
  id: action,
  action,
  createdAt: '2026-12-22T07:00:00.000Z',
  adminName: null,
  detail: null,
});
const show = (...actions: string[]) => {
  rows.items = actions.map(row);
  render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <HistoryCard id="t1" />
    </NextIntlClientProvider>,
  );
};
afterEach(cleanup);

describe('history card labels', () => {
  it('shows the label of PARTNER_ASSIGNED, not the code', () => {
    show('PARTNER_ASSIGNED');
    expect(screen.getByText(messages.admin.actions.PARTNER_ASSIGNED)).not.toBeNull();
    expect(screen.queryByText('PARTNER_ASSIGNED')).toBeNull();
  });

  it('falls back to the raw code for an unknown action', () => {
    show('SOMETHING_NEW');
    expect(screen.getByText('SOMETHING_NEW')).not.toBeNull();
  });
});
