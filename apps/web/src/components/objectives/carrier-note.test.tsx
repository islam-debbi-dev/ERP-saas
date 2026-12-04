import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TargetsRowDto, TransferTargetsResultDto } from '@erp/shared';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import { CarrierNote } from './carrier-note';
import { TransferTargetsButton, transferredMessage } from './transfer-button';

const LOCALES = { ar, fr, en } as const;
type Locale = keyof typeof LOCALES;

const seller: TargetsRowDto = {
  id: '00000000-0000-4000-8000-0000000000a1',
  fullName: 'Vendeur Alpha',
  role: 'SELLER',
  team: false,
  group: null,
  under: null,
  on: null,
  cells: {},
};
const truck = {
  kind: 'VEHICLE' as const,
  id: '00000000-0000-4000-8000-00000000d001',
  label: 'VAN-MIX-MSILA',
};
const post = { kind: 'ZONE' as const, id: '00000000-0000-4000-8000-00000000e001', label: "M'Sila" };

const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const wrap = (node: React.ReactNode, locale: Locale) =>
  render(
    <NextIntlClientProvider locale={locale} messages={LOCALES[locale]}>
      {node}
    </NextIntlClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe.each(['fr', 'ar', 'en'] as const)('CarrierNote (%s)', (locale) => {
  const t = LOCALES[locale].objectives;

  it('says the target is on the truck, with its code', () => {
    wrap(<CarrierNote row={{ ...seller, on: truck }} />, locale);
    const note = screen.getByTestId('carrier-note');
    expect(text(note)).toBe(t.onTruck.replace('{label}', 'VAN-MIX-MSILA'));
    expect(note.querySelector('svg')).not.toBeNull();
    // 14 px or more: never the 12 px text-xs.
    expect(note.className).toContain('text-sm');
  });

  it('says the target is on the post, with its name', () => {
    wrap(<CarrierNote row={{ ...seller, role: 'SUPERVISOR', team: true, on: post }} />, locale);
    expect(text(screen.getByTestId('carrier-note'))).toBe(t.onPost.replace('{label}', "M'Sila"));
  });

  it('says a seller without a truck stays on the person', () => {
    wrap(<CarrierNote row={seller} />, locale);
    expect(text(screen.getByTestId('carrier-note'))).toBe(t.noTruck);
  });

  it('shows nothing for a line that has no note', () => {
    wrap(<CarrierNote row={{ ...seller, role: 'LIVREUR' }} />, locale);
    expect(screen.queryByTestId('carrier-note')).toBeNull();
  });
});

describe.each(['fr', 'ar', 'en'] as const)('TransferTargetsButton (%s)', (locale) => {
  const t = LOCALES[locale].objectives;

  it('asks first, then transfers; cancelling sends nothing', () => {
    const onTransfer = vi.fn();
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    wrap(<TransferTargetsButton pending={false} onTransfer={onTransfer} />, locale);
    const button = screen.getByTestId('transfer-targets');
    expect(text(button)).toBe(t.transfer);
    expect(text(screen.getByTestId('transfer-help'))).toBe(t.transferHelp);
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(t.transferConfirm);
    expect(onTransfer).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onTransfer).toHaveBeenCalledTimes(1);
  });

  it('cannot be pressed twice while it runs', () => {
    wrap(<TransferTargetsButton pending onTransfer={vi.fn()} />, locale);
    expect(screen.getByTestId<HTMLButtonElement>('transfer-targets').disabled).toBe(true);
  });
});

describe('transferredMessage', () => {
  it('gives the counts of the answer', () => {
    const res: TransferTargetsResultDto = {
      period: '2027-05',
      moved: 4,
      skipped: 1,
      withoutCarrier: 2,
    };
    expect(transferredMessage(res)).toEqual({ moved: 4, skipped: 1, withoutCarrier: 2 });
  });
});
