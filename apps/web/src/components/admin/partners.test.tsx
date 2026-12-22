import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminTenantDetail, SubscriptionPaymentInfo } from '@erp/shared';
import { PaymentsList } from '@/components/billing/subscription-page';
import messages from '@/messages/fr.json';
import { PartnerBalanceText } from './partner-bits';
import { TenantPartnerCard } from './tenant-partner-card';

const hooks = vi.hoisted(() => ({ assign: vi.fn() }));

vi.mock('@/lib/admin-partners', () => ({
  useAssignPartner: () => ({ mutate: hooks.assign, isPending: false }),
  useCancelPayment: () => ({ mutate: vi.fn(), isPending: false }),
  usePartners: () => ({
    data: [
      { id: 'p-1', code: 'ABC234', fullName: 'Karim', status: 'ACTIVE' },
      { id: 'p-2', code: 'XYZ789', fullName: 'Sara', status: 'ACTIVE' },
    ],
  }),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

const show = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="fr" messages={messages} timeZone="Africa/Algiers">
      {ui}
    </NextIntlClientProvider>,
  );
const flat = (el: Element | null) => el?.textContent?.replace(/\s/g, ' ');

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('PartnerBalanceText', () => {
  it('positive: the partner owes Debvora', () => {
    show(<PartnerBalanceText balance="25000.00" />);
    expect(screen.getByText(/Le partenaire doit à Debvora/)).toBeTruthy();
    expect(flat(document.body)).toContain('25 000,00 DA');
  });

  it('negative: Debvora owes the partner, shown without a minus sign', () => {
    show(<PartnerBalanceText balance="-11700.00" />);
    expect(screen.getByText(/Debvora doit au partenaire/)).toBeTruthy();
    expect(flat(document.body)).toContain('11 700,00 DA');
    expect(flat(document.body)).not.toContain('-11');
  });

  it('zero: says the account is at zero', () => {
    show(<PartnerBalanceText balance="0.00" />);
    expect(screen.getByText(messages.partners.balanceZero)).toBeTruthy();
  });

  it('never names the owner in any language string', () => {
    const text = JSON.stringify(messages.partners);
    expect(text).not.toMatch(/islam/i);
  });
});

const company = {
  id: 't-1',
  name: 'Société Test',
  partner: { id: 'p-1', code: 'ABC234', name: 'Karim', role: 'APPORT', ratePercent: '10.00' },
} as unknown as AdminTenantDetail;

describe('TenantPartnerCard', () => {
  it('shows the partner, his role and rate', () => {
    show(<TenantPartnerCard d={company} />);
    expect(flat(screen.getByTestId('tenant-partner'))).toContain('Karim (ABC234), Apport, 10 %');
  });

  it('says there is none when the company has no partner', () => {
    show(<TenantPartnerCard d={{ ...company, partner: null }} />);
    expect(screen.getByText(messages.partners.cardNone)).toBeTruthy();
    expect(screen.queryByText(messages.partners.remove)).toBeNull();
  });

  it('change: before and after are shown and the PUT carries the role and the rate', () => {
    show(<TenantPartnerCard d={company} />);
    fireEvent.click(screen.getByText(messages.partners.change));
    fireEvent.change(screen.getByLabelText(messages.partners.partnerField), {
      target: { value: 'p-2' },
    });
    fireEvent.change(screen.getByLabelText(messages.partners.roleField), {
      target: { value: 'APPORT_SUPPORT' },
    });
    const diff = flat(screen.getByTestId('assign-diff')) ?? '';
    expect(diff).toContain('Avant');
    expect(diff).toContain('Karim (ABC234), Apport, 10 %');
    expect(diff).toContain('Sara (XYZ789), Apport et support, 20 %');
    fireEvent.change(screen.getByLabelText(messages.partners.reasonField), {
      target: { value: 'Il suit ce client' },
    });
    fireEvent.click(screen.getByText(messages.partners.confirm));
    expect(hooks.assign.mock.calls[0]?.[0]).toEqual({
      partnerId: 'p-2',
      role: 'APPORT_SUPPORT',
      reason: 'Il suit ce client',
    });
  });

  it('remove: sends a null partner', () => {
    show(<TenantPartnerCard d={company} />);
    fireEvent.click(screen.getByText(messages.partners.remove));
    expect(flat(screen.getByTestId('assign-diff'))).toContain('Aucun partenaire');
    fireEvent.click(screen.getByText(messages.partners.confirm));
    expect(hooks.assign.mock.calls[0]?.[0]).toMatchObject({ partnerId: null });
  });
});

describe('PaymentsList cancelled row', () => {
  const payment: SubscriptionPaymentInfo = {
    id: 'pay-1',
    amount: '117000.00',
    method: 'ESPECES',
    reference: null,
    kind: 'RENEWAL',
    months: 12,
    periodFrom: '2026-12-22T10:00:00.000Z',
    periodTo: '2027-12-22T10:00:00.000Z',
    createdAt: '2026-12-22T10:00:00.000Z',
    cancelledAt: null,
    cancelReason: null,
  };

  it('a cancelled payment is struck through and says Annulé with its reason', () => {
    show(
      <PaymentsList
        payments={[{ ...payment, cancelledAt: '2026-12-23T10:00:00.000Z', cancelReason: 'Erreur' }]}
      />,
    );
    expect(screen.getByText('Annulé')).toBeTruthy();
    expect(screen.getByText(/Motif : Erreur/)).toBeTruthy();
    expect(document.querySelector('tr[data-cancelled="true"]')).not.toBeNull();
    expect(document.querySelectorAll('.line-through').length).toBe(2);
  });

  it('a live payment is as before, with no cancel button without onCancel', () => {
    show(<PaymentsList payments={[payment]} />);
    expect(screen.queryByText('Annulé')).toBeNull();
    expect(screen.queryByText(messages.admin.cancelPayment)).toBeNull();
  });

  it('the cancel button shows only on payments not cancelled yet', () => {
    const onCancel = vi.fn();
    show(
      <PaymentsList
        onCancel={onCancel}
        payments={[
          payment,
          {
            ...payment,
            id: 'pay-2',
            cancelledAt: '2026-12-23T10:00:00.000Z',
            cancelReason: 'x y z',
          },
        ]}
      />,
    );
    const buttons = screen.getAllByRole('button', { name: messages.admin.cancelPayment });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onCancel).toHaveBeenCalledWith(payment);
  });
});
