import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeoInput } from '@erp/shared';
import type * as Geo from '@/lib/geo';
import { ApiError } from '@/lib/api-client';
import messages from '@/messages/fr.json';
import { isGeoCancelled, useGeoSubmit } from './use-geo-submit';

const geo = vi.hoisted(() => ({
  capture: vi.fn<() => Promise<GeoInput | null>>(),
  permission: vi.fn<() => Promise<PermissionState | null>>(),
}));
vi.mock('@/lib/geo', async (original) => ({
  ...(await original<typeof Geo>()),
  useGeoCaptureOn: () => true,
  capturePosition: geo.capture,
  positionPermission: geo.permission,
}));

const HERE: GeoInput = {
  lat: 36.75,
  lng: 3.05,
  accuracyM: 12,
  isMocked: false,
  capturedAt: '2026-12-22T10:00:00.000Z',
};
const refusal = (code: string) =>
  new ApiError(409, code, '', { status: 'NO_SIGNAL', distanceM: null });

const send = vi.fn<(g: GeoInput | undefined) => Promise<string>>();

/** A form with something typed in it, saved through the hook. */
function Form() {
  const { run, dialog } = useGeoSubmit();
  const [amount, setAmount] = useState('');
  const [outcome, setOutcome] = useState('');
  return (
    <>
      <input aria-label="amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <button
        onClick={() =>
          void run(send).then(setOutcome, (e: unknown) =>
            setOutcome(isGeoCancelled(e) ? 'cancelled' : `failed ${(e as ApiError).code}`),
          )
        }
      >
        save
      </button>
      <output>{outcome}</output>
      {dialog}
    </>
  );
}

const t = messages.geo;
const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

function submit() {
  render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <Form />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('amount'), { target: { value: '1500' } });
  fireEvent.click(screen.getByText('save'));
}
const outcome = () => document.querySelector('output')!.textContent;
const typed = () => document.querySelector<HTMLInputElement>('[aria-label=amount]')!.value;

beforeEach(() => {
  geo.permission.mockResolvedValue('prompt');
  geo.capture.mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('GEO_POSITION_REQUIRED', () => {
  it('says why, then "Autoriser" reads the position again and sends with it', async () => {
    send.mockRejectedValueOnce(refusal('GEO_POSITION_REQUIRED')).mockResolvedValueOnce('saved');
    submit();
    expect(await screen.findByText(t.positionBody)).toBeTruthy();
    expect(send).toHaveBeenCalledWith(undefined);
    geo.capture.mockResolvedValue(HERE);
    await screen.findByRole('button', { name: t.positionAllow });
    tap(t.positionAllow);
    await waitFor(() => expect(outcome()).toBe('saved'));
    expect(send).toHaveBeenLastCalledWith(HERE);
    expect(send).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(t.positionBody)).toBeNull();
    expect(typed()).toBe('1500');
  });

  it('still no position: says so and sends nothing; "Réessayer" can be tapped again', async () => {
    geo.permission.mockResolvedValue('granted');
    send.mockRejectedValueOnce(refusal('GEO_POSITION_REQUIRED')).mockResolvedValueOnce('saved');
    submit();
    await screen.findByText(t.positionBody);
    tap(t.positionRetry);
    expect(await screen.findByText(t.positionNone)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.positionAllow })).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
    geo.capture.mockResolvedValue(HERE);
    tap(t.positionRetry);
    await waitFor(() => expect(outcome()).toBe('saved'));
  });

  it('blocked in the browser: explains it, no "Autoriser"', async () => {
    geo.permission.mockResolvedValue('denied');
    send.mockRejectedValueOnce(refusal('GEO_POSITION_REQUIRED'));
    submit();
    expect(await screen.findByText(t.positionDenied)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.positionAllow })).toBeNull();
    expect(screen.getByRole('button', { name: t.positionRetry })).toBeTruthy();
  });

  it('giving up keeps the form and sends nothing more', async () => {
    send.mockRejectedValueOnce(refusal('GEO_POSITION_REQUIRED'));
    submit();
    await screen.findByText(t.positionBody);
    act(() => tap(t.noteCancel));
    await waitFor(() => expect(outcome()).toBe('cancelled'));
    expect(send).toHaveBeenCalledTimes(1);
    expect(typed()).toBe('1500');
  });

  it('the new position may be far: the note is asked, and goes with that position', async () => {
    send
      .mockRejectedValueOnce(refusal('GEO_POSITION_REQUIRED'))
      .mockRejectedValueOnce(refusal('GEO_NOTE_REQUIRED'))
      .mockResolvedValueOnce('saved');
    submit();
    await screen.findByText(t.positionBody);
    geo.capture.mockResolvedValue(HERE);
    tap(t.positionRetry);
    fireEvent.change(await screen.findByLabelText(t.noteLabel), {
      target: { value: 'Au marché' },
    });
    tap(t.noteSend);
    await waitFor(() => expect(outcome()).toBe('saved'));
    expect(send).toHaveBeenLastCalledWith({ ...HERE, note: 'Au marché' });
  });
});

describe('unchanged', () => {
  it('no position and no setting: the note alone is sent', async () => {
    send.mockRejectedValueOnce(refusal('GEO_NOTE_REQUIRED')).mockResolvedValueOnce('saved');
    submit();
    fireEvent.change(await screen.findByLabelText(t.noteLabel), { target: { value: 'En cave' } });
    tap(t.noteSend);
    await waitFor(() => expect(outcome()).toBe('saved'));
    expect(send).toHaveBeenLastCalledWith({ isMocked: false, note: 'En cave' });
  });

  it('any other refusal goes to the screen', async () => {
    send.mockRejectedValueOnce(refusal('GEO_TOO_FAR'));
    submit();
    await waitFor(() => expect(outcome()).toBe('failed GEO_TOO_FAR'));
  });
});
