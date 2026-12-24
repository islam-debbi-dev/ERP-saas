import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AuditLogDto, Feature, Permission, Role, type UserDto } from '@erp/shared';
import fr from '@/messages/fr.json';
import type * as UsersLib from '@/lib/users';
import { AuditPage } from './audit-page';
import { PermissionsDialog } from './user-dialogs';

const env = vi.hoisted(() => ({
  features: [] as string[],
  save: vi.fn<(input: { body: { revokes: string[] } }) => void>(),
}));
const entry = (id: string, action: string): AuditLogDto => ({
  id,
  action,
  entity: 'LoadRequest',
  entityId: id,
  createdAt: '2026-12-24T08:00:00.000Z',
  user: null,
  before: null,
  after: null,
  deviceName: null,
  ip: null,
});

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ state: { status: 'authenticated', user: { permissions: [] } } }),
  useFeature: (f: string) => env.features.includes(f),
  useFeatures: () => env.features,
  usePermission: () => true,
}));
vi.mock('@/lib/users', async (original) => ({
  ...(await original<typeof UsersLib>()),
  useSetPermissions: () => ({ mutate: env.save, isPending: false }),
  useUsers: () => ({ data: [] }),
  useAuditFacets: () => ({
    data: { entities: ['LoadRequest'], actions: ['LOAD_REQUEST_ACCEPTED', 'SALE_CREATED'] },
  }),
  useAuditLogs: () => ({
    isError: false,
    isPending: false,
    hasNextPage: false,
    data: {
      pages: [{ items: [entry('1', 'LOAD_REQUEST_ACCEPTED'), entry('2', 'SALE_CREATED')] }],
    },
  }),
}));

afterEach(() => {
  cleanup();
  env.save.mockReset();
});

const view = (ui: React.ReactElement) =>
  render(
    <NextIntlClientProvider locale="fr" messages={fr} timeZone="Africa/Algiers">
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </NextIntlClientProvider>,
  );

const seller = {
  id: 's1',
  fullName: 'Amine',
  role: Role.SELLER,
  permissions: [Permission.LOAD_REQUEST],
} as unknown as UserDto;
const label = fr.permissions.LOAD_REQUEST.label;
const dialog = () => view(<PermissionsDialog user={seller} open onOpenChange={() => undefined} />);

describe('permission dialog', () => {
  it('lets the owner remove LOAD_REQUEST with WAREHOUSES but no MULTI_UNIT', () => {
    env.features = [Feature.WAREHOUSES];
    dialog();
    fireEvent.click(screen.getByRole('switch', { name: label }));
    fireEvent.click(screen.getByRole('button', { name: fr.users.save }));
    expect(env.save.mock.calls[0]![0].body.revokes).toContain(Permission.LOAD_REQUEST);
  });

  it('hides it without the WAREHOUSES module', () => {
    env.features = [];
    dialog();
    expect(screen.queryByRole('switch', { name: label })).toBeNull();
  });
});

describe('audit labels', () => {
  it('labels the loading request actions and keeps the code of the others', () => {
    env.features = [];
    view(<AuditPage />);
    const readable = fr.audit.actions.LOAD_REQUEST_ACCEPTED;
    // The filter option and the table cell.
    expect(screen.getAllByText(readable)).toHaveLength(2);
    expect(screen.getByRole('option', { name: 'SALE_CREATED' })).not.toBeNull();
    expect(screen.getAllByText('SALE_CREATED')).toHaveLength(2);
    fireEvent.click(screen.getByRole('cell', { name: readable }));
    expect(screen.getByRole('heading', { name: readable })).not.toBeNull();
  });
});
