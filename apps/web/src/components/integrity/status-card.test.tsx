import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FiscalVerifyRunDto, FiscalVerifyStateDto } from '@erp/shared';
import messages from '@/messages/fr.json';
import { StatusCard } from './status-card';

const hooks = vi.hoisted(() => ({
  state: vi.fn<() => object>(),
  start: vi.fn<() => object>(),
}));

vi.mock('@/lib/fiscal', () => ({
  shortHash: (h: string | null | undefined) => (h ?? '').slice(0, 8),
  useFiscalStatus: () => ({
    isPending: false,
    isError: false,
    error: null,
    data: {
      lastClosing: null,
      closingsCount: 0,
      chains: [],
      signingEnabled: false,
      currentKey: null,
      knownKeys: [],
    },
  }),
  useVerifyState: () => hooks.state(),
  useStartVerify: () => hooks.start(),
}));

const run = (over: Partial<FiscalVerifyRunDto> = {}): FiscalVerifyRunDto => ({
  id: 'r1',
  startedAt: '2026-12-20T10:00:00.000Z',
  finishedAt: '2026-12-20T10:00:40.000Z',
  startedBy: { id: 'u1', name: 'Amine Debbi' },
  status: 'OK',
  chains: 3,
  lines: 37529,
  closings: 3011,
  firstBreak: null,
  errorCode: null,
  durationMs: 40000,
  result: null,
  ...over,
});

function show(state: FiscalVerifyStateDto | undefined, startOver: Record<string, unknown> = {}) {
  hooks.state.mockReturnValue({
    isPending: state === undefined,
    isError: false,
    error: null,
    data: state,
    dataUpdatedAt: Date.now(),
  });
  const mutate = vi.fn();
  hooks.start.mockReturnValue({ mutate, isPending: false, isError: false, ...startOver });
  render(
    <NextIntlClientProvider locale="fr" messages={messages} timeZone="Africa/Algiers">
      <StatusCard />
    </NextIntlClientProvider>,
  );
  return { mutate };
}

afterEach(cleanup);

describe('StatusCard verification', () => {
  it('shows the last stored result on load: when, who and the counts, not "pas encore vérifié"', () => {
    show({ running: null, last: run() });
    const verdict = screen.getByTestId('verdict-ok');
    expect(verdict.textContent).toContain('Dernière vérification : intègre');
    expect(verdict.textContent).toContain('par Amine Debbi');
    expect(verdict.textContent).toContain('3 chaînes');
    expect(verdict.textContent).toMatch(/37\D?529 lignes/);
    expect(verdict.textContent).toMatch(/3\D?011 clôtures/);
    expect(screen.queryByTestId('verdict-none')).toBeNull();
  });

  it('says so when nothing was ever verified', () => {
    show({ running: null, last: null });
    expect(screen.getByTestId('verdict-none').textContent).toBe('Pas encore vérifié');
  });

  it('starts a run with one click', () => {
    const { mutate } = show({ running: null, last: null });
    fireEvent.click(screen.getByRole('button', { name: 'Vérifier maintenant' }));
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('shows a running state with the elapsed time and blocks a second click, no error', () => {
    show({
      running: { startedAt: '2026-12-20T10:00:00.000Z', elapsedMs: 12_000, startedBy: null },
      last: run(),
    });
    expect(screen.getByTestId('verify-running').textContent).toContain('depuis 12 s');
    const button = screen.getByRole('button', { name: 'Vérification en cours' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a broken result with its first break', () => {
    show({
      running: null,
      last: run({
        status: 'BROKEN',
        firstBreak: {
          type: 'CHAIN_HASH',
          chain: 'BL-2026',
          seq: 2,
          ref: 'BL-2026-000002',
          expected: 'a'.repeat(64),
          stored: 'b'.repeat(64),
        },
      }),
    });
    expect(screen.getByTestId('verdict-broken').textContent).toContain('rupture détectée');
  });

  it('shows a failed run as an error, not as a verdict of intact data', () => {
    show({
      running: null,
      last: run({ status: 'FAILED', errorCode: 'FISCAL_VERIFY_FAILED', chains: 0, lines: 0 }),
    });
    expect(screen.getByTestId('verdict-failed').textContent).toContain('échec');
    expect(screen.getByRole('alert').textContent).toContain('La vérification a échoué');
  });
});
