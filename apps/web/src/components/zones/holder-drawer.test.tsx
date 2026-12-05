import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode, Role, ZoneKind, type ZoneDto, type ZoneHolderHistoryDto } from '@erp/shared';
import { ApiError } from '@/lib/api-client';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { HolderDrawer } from './holder-drawer';

const MESSAGES = { ar, fr } as const;
type Locale = keyof typeof MESSAGES;

interface Change {
  userId: string | null;
  reason: string | null;
  idempotencyKey: string;
}
const mutate =
  vi.fn<(input: Change, options: { onSuccess: (r: { movedUserIds: string[] }) => void }) => void>();
let changeState: { error: unknown; isPending: boolean };
let history: ZoneHolderHistoryDto[];
vi.mock('@/lib/zones', () => ({
  useZoneHolders: () => ({ data: history, isPending: false, isError: false }),
  useChangeZoneHolder: () => ({ mutate, ...changeState }),
}));
vi.mock('@/lib/users', () => ({
  useUsers: () => ({
    data: [
      { id: 'u1', fullName: 'Karim B.', role: Role.SUPERVISOR, active: true },
      { id: 'u2', fullName: 'Sami R.', role: Role.SUPERVISOR, active: true },
      { id: 'u3', fullName: 'Vendeur Z.', role: Role.SELLER, active: true },
      { id: 'u4', fullName: 'Ancien S.', role: Role.SUPERVISOR, active: false },
    ],
  }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const zone: ZoneDto = {
  id: 'z1',
  name: "M'Sila",
  kind: ZoneKind.CITY,
  parentZoneId: null,
  parentZoneName: null,
  wilayaCodes: [],
  communeCodes: [28001],
  responsible: { id: 'u1', fullName: 'Karim B.', role: Role.SUPERVISOR },
  holderSince: '2027-02-10T08:00:00.000Z',
  version: 1,
};

function show(locale: Locale = 'fr', canChange = true) {
  const onClose = vi.fn();
  render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      <HolderDrawer zone={zone} canChange={canChange} onClose={onClose} />
    </NextIntlClientProvider>,
  );
  return onClose;
}

beforeEach(() => {
  mutate.mockReset();
  changeState = { error: null, isPending: false };
  history = [
    {
      id: 'h2',
      holder: { id: 'u1', fullName: 'Karim B.' },
      fromAt: '2027-02-10T08:00:00.000Z',
      toAt: null,
      reason: 'Mutation',
      setBy: { id: 'o1', fullName: 'Le patron' },
    },
    {
      id: 'h1',
      holder: null,
      fromAt: '2027-01-01T08:00:00.000Z',
      toAt: '2027-02-10T08:00:00.000Z',
      reason: null,
      setBy: null,
    },
  ];
});
afterEach(cleanup);

describe('HolderDrawer', () => {
  it('lists the holdings newest first, a vacancy as Poste vacant, with the reason', () => {
    show();
    const rows = screen.getAllByTestId('holder-history-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Karim B.')).toBeTruthy();
    expect(rows[0]!.textContent).toContain('Mutation');
    expect(rows[0]!.textContent).toContain('Depuis le');
    expect(rows[1]!.textContent).toContain('Poste vacant');
    expect(rows[1]!.textContent).toContain('Du ');
    // The current holder opens the drawer as the shared label, with "depuis le" visible.
    expect(screen.getAllByTestId('post-label')[0]!.textContent).toContain('Depuis le');
  });

  it('changes the holder: the person, the reason and an Idempotency-Key', () => {
    const onClose = show();
    fireEvent.change(screen.getByLabelText('Nouveau titulaire'), { target: { value: 'u2' } });
    fireEvent.change(screen.getByLabelText('Motif (facultatif)'), {
      target: { value: '  Retour de congé ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Changer le titulaire' }));
    expect(mutate).toHaveBeenCalledTimes(1);
    const [input, options] = mutate.mock.calls[0]!;
    expect(input).toMatchObject({ userId: 'u2', reason: 'Retour de congé' });
    expect(input.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    // The success path closes the drawer.
    options.onSuccess({ movedUserIds: ['a', 'b'] });
    expect(onClose).toHaveBeenCalled();
  });

  it('offers the supervisors who are active, not a seller or someone archived; vacant is a choice', () => {
    show();
    const options = within(screen.getByLabelText('Nouveau titulaire'))
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(options[0]).toBe('Laisser le poste vacant');
    expect(options.join('|')).toContain('Karim B.');
    expect(options.join('|')).toContain('Sami R.');
    expect(options.join('|')).not.toContain('Vendeur Z.');
    expect(options.join('|')).not.toContain('Ancien S.');
  });

  it('sends null to leave the post vacant', () => {
    show();
    fireEvent.change(screen.getByLabelText('Nouveau titulaire'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Changer le titulaire' }));
    expect(mutate.mock.calls[0]![0]).toMatchObject({ userId: null, reason: null });
  });

  it('a replay keeps the key, an edited form gets a new one', () => {
    show();
    const submit = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Changer le titulaire' }));
    submit();
    submit();
    expect(mutate.mock.calls[0]![0].idempotencyKey).toBe(mutate.mock.calls[1]![0].idempotencyKey);
    fireEvent.change(screen.getByLabelText('Nouveau titulaire'), { target: { value: 'u2' } });
    submit();
    expect(mutate.mock.calls[2]![0].idempotencyKey).not.toBe(
      mutate.mock.calls[0]![0].idempotencyKey,
    );
  });

  it.each(['fr', 'ar'] as const)(
    'says POST_ALREADY_HELD in words, naming the other post (%s)',
    (locale) => {
      changeState = {
        error: new ApiError(409, ErrorCode.POST_ALREADY_HELD, 'held', { zoneName: 'Bou Saada' }),
        isPending: false,
      };
      show(locale);
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('Bou Saada');
      expect(alert.textContent).not.toContain('POST_ALREADY_HELD');
    },
  );

  it.each(['fr', 'ar'] as const)('says the users right is missing on a 403 (%s)', (locale) => {
    changeState = { error: new ApiError(403, ErrorCode.FORBIDDEN, 'no', {}), isPending: false };
    show(locale);
    expect(screen.getByRole('alert').textContent).toBe(MESSAGES[locale].posts.err_FORBIDDEN);
  });

  it('a lead only reads: history, no form, no change button', () => {
    show('fr', false);
    expect(screen.getAllByTestId('holder-history-row')).toHaveLength(2);
    expect(screen.queryByLabelText('Nouveau titulaire')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Changer le titulaire' })).toBeNull();
  });
});
