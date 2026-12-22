import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AdminTenantDetail,
  RecordSubscriptionPaymentInput,
  SubscriptionPaymentInfo,
  SubscriptionPreview,
} from '@erp/shared';
import { PaymentsList } from '@/components/billing/subscription-page';
import messages from '@/messages/fr.json';
import { PaymentDialog } from './admin-tenant-page';
import { OfferPreviewDialog } from './offer-preview-dialog';

const hooks = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock('@/lib/admin', () => ({
  useRecordPayment: () => ({ mutate: hooks.record, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

const show = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="fr" messages={messages} timeZone="Africa/Algiers">
      {ui}
    </NextIntlClientProvider>,
  );

const previewWith = (prorata: SubscriptionPreview['prorata']): SubscriptionPreview => {
  const price = { yearlyPrice: '40000.00', priceIsCustom: false, priceBreakdown: null };
  const quantity = { before: 1, after: 1, used: 1, belowUsage: false };
  return {
    edition: { before: 'DISTRIBUTION', after: 'DISTRIBUTION' },
    price: { before: price, after: price },
    quantities: { vehicles: quantity, warehouses: quantity, officeUsers: quantity },
    modules: { before: [], after: [], gained: [], lost: [] },
    prorata,
  };
};
const dialog = (prorata: SubscriptionPreview['prorata']) =>
  show(
    <OfferPreviewDialog
      preview={previewWith(prorata)}
      pending={false}
      onConfirm={() => {}}
      onClose={() => {}}
    />,
  );
// The amount uses narrow no-break spaces: compare with plain ones.
const due = () => screen.queryByTestId('prorata-due')?.textContent?.replace(/\s/g, ' ');

const until = '2027-10-21T23:00:00.000Z'; // 22/10/2027 in Algiers

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('OfferPreviewDialog prorata', () => {
  it('says what is owed now, for 10 months, up to the Algiers date', () => {
    dialog({ months: 10, days: 0, amount: '30000.00', until });
    expect(due()).toBe("À payer maintenant : 30 000,00 DA (10 mois jusqu'au 22/10/2027)");
  });

  it('shows the leftover days only from 10 days', () => {
    dialog({ months: 5, days: 15, amount: '8250.00', until });
    expect(due()).toContain('(5 mois + 15 jours ');
    cleanup();
    dialog({ months: 5, days: 9, amount: '7500.00', until });
    expect(due()).toContain('(5 mois jusqu');
  });

  it('shows nothing without a prorata or with a zero amount', () => {
    dialog(null);
    expect(due()).toBeUndefined();
    cleanup();
    dialog({ months: 0, days: 3, amount: '0.00', until });
    expect(due()).toBeUndefined();
  });
});

describe('PaymentDialog', () => {
  const company = { id: 't1', name: 'Société', yearlyPrice: '36000.00' } as AdminTenantDetail;
  const sent = () =>
    hooks.record.mock.calls[0]![0] as { body: RecordSubscriptionPaymentInput; key: string };
  const submit = () =>
    fireEvent.click(screen.getByRole('button', { name: messages.admin.recordPayment }));

  it('PRORATA: prefilled, editable, no months field or months sent', () => {
    show(
      <PaymentDialog
        d={company}
        open
        onOpenChange={() => {}}
        prorata={{ months: 10, days: 0, amount: '30000.00', until }}
      />,
    );
    expect(screen.queryByLabelText(messages.admin.months)).toBeNull();
    const amount = screen.getByLabelText<HTMLInputElement>(messages.admin.amount);
    expect(amount.value).toBe('30000.00');
    fireEvent.change(amount, { target: { value: '25000' } });
    submit();
    const { body, key } = sent();
    expect(body).toEqual({
      amount: '25000',
      method: 'BARIDIMOB',
      kind: 'PRORATA',
      reference: null,
    });
    expect(key).toBeTruthy();
  });

  const active = {
    ...company,
    status: 'ACTIVE',
    isFree: false,
    currentPeriodEnd: '2999-01-01T00:00:00.000Z',
  } as AdminTenantDetail;

  it('the general dialog can record a PRORATA: typed amount, no suggestion, no months', () => {
    show(<PaymentDialog d={active} open onOpenChange={() => {}} />);
    const kind = screen.getByLabelText<HTMLSelectElement>(messages.admin.paymentKind);
    expect(kind.value).toBe('RENEWAL');
    const amount = screen.getByLabelText<HTMLInputElement>(messages.admin.amount);
    fireEvent.change(amount, { target: { value: '99' } });
    fireEvent.change(kind, { target: { value: 'PRORATA' } });
    expect(amount.value).toBe('');
    expect(amount.placeholder).toBe('');
    expect(screen.queryByLabelText(messages.admin.months)).toBeNull();
    fireEvent.change(amount, { target: { value: '5000' } });
    submit();
    expect(sent().body).toEqual({
      amount: '5000',
      method: 'BARIDIMOB',
      kind: 'PRORATA',
      reference: null,
    });
  });

  it('offers no kind choice on a trial, a free company or an ended period', () => {
    for (const patch of [
      { status: 'TRIAL' },
      { isFree: true },
      { currentPeriodEnd: '2000-01-01T00:00:00.000Z' },
    ]) {
      show(
        <PaymentDialog
          d={{ ...active, ...patch } as AdminTenantDetail}
          open
          onOpenChange={() => {}}
        />,
      );
      expect(screen.queryByLabelText(messages.admin.paymentKind)).toBeNull();
      cleanup();
    }
  });

  it('RENEWAL, as before: the months are sent', () => {
    show(<PaymentDialog d={company} open onOpenChange={() => {}} />);
    expect(screen.getByLabelText(messages.admin.months)).toBeTruthy();
    submit();
    expect(sent().body).toMatchObject({
      kind: 'RENEWAL',
      months: 12,
      amount: '36000.00',
    });
  });
});

describe('PaymentsList kinds', () => {
  const payment: SubscriptionPaymentInfo = {
    id: 'p1',
    amount: '30000.00',
    method: 'ESPECES',
    reference: null,
    kind: 'PRORATA',
    months: 0,
    periodFrom: '2026-12-22T10:00:00.000Z',
    periodTo: until,
    createdAt: '2026-12-22T10:00:00.000Z',
    cancelledAt: null,
    cancelReason: null,
  };

  it('marks a PRORATA row with a badge and no months', () => {
    show(<PaymentsList payments={[payment]} />);
    expect(screen.getByText(messages.billing.prorata)).toBeTruthy();
    expect(screen.queryByText(/\(0 mois\)/)).toBeNull();
  });

  it('leaves a RENEWAL row as before', () => {
    show(<PaymentsList payments={[{ ...payment, kind: 'RENEWAL', months: 12 }]} />);
    expect(screen.queryByText(messages.billing.prorata)).toBeNull();
    expect(screen.getByText('(12 mois)')).toBeTruthy();
  });
});
