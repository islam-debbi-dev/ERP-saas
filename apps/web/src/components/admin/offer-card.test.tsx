import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AdminTenantDetail, DEFAULT_PACKAGE_GRID, ErrorCode } from '@erp/shared';
import { ApiError } from '@/lib/api-client';
import messages from '@/messages/fr.json';
import { OfferCard } from './offer-card';

const hooks = vi.hoisted(() => ({ preview: vi.fn(), update: vi.fn(), reprice: vi.fn() }));
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('@/lib/admin', () => ({
  useSubscriptionPreview: () => ({ mutate: hooks.preview, isPending: false }),
  useUpdateSubscription: () => ({ mutate: hooks.update, isPending: false }),
  useReprice: () => ({ mutate: hooks.reprice, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));

const company = {
  id: 't1',
  edition: { edition: 'DISTRIBUTION' },
  editions: [{ edition: 'DISTRIBUTION', grid: DEFAULT_PACKAGE_GRID }],
  quantities: {
    vehicles: { used: 0, limit: 0 },
    warehouses: { used: 1, limit: 1 },
    seats: { used: 1, limit: 3 },
  },
  storedStatus: 'ACTIVE',
  yearlyPrice: '40000.00',
  currentGridPrice: '40000.00',
  priceIsCustom: false,
  priceBreakdown: null,
  isFree: false,
} as unknown as AdminTenantDetail;

const previewOf = (yearlyPrice: string) => ({
  edition: { before: 'DISTRIBUTION', after: 'DISTRIBUTION' },
  price: {
    before: { yearlyPrice: '40000.00', priceIsCustom: false, priceBreakdown: null },
    after: { yearlyPrice, priceIsCustom: false, priceBreakdown: null },
  },
  quantities: {
    vehicles: { before: 0, after: 0, used: 0, belowUsage: false },
    warehouses: { before: 1, after: 1, used: 1, belowUsage: false },
    officeUsers: { before: 3, after: 10, used: 1, belowUsage: false },
  },
  modules: { before: [], after: [], gained: [], lost: [] },
});

// The Switch measures itself; jsdom has no ResizeObserver.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

type Callbacks = { onSuccess: (r: unknown) => void; onError: (e: unknown) => void };

function renderCard() {
  render(
    <NextIntlClientProvider locale="fr" messages={messages}>
      <OfferCard d={company} />
    </NextIntlClientProvider>,
  );
  return screen.getByLabelText<HTMLInputElement>(messages.admin.officeUsers);
}
const type = (input: HTMLInputElement, text: string) => {
  fireEvent.focus(input);
  // Keystroke by keystroke: the first replaces the selection, each next one is appended to
  // what the field then shows.
  [...text].forEach((key, i) => {
    fireEvent.change(input, { target: { value: i === 0 ? key : input.value + key } });
  });
};
const reviewButton = () => screen.getByTestId<HTMLButtonElement>('offer-review');

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('OfferCard quantities', () => {
  it('keeps what is typed: "10" stays 10 with a minimum of 3', () => {
    const input = renderCard();
    type(input, '10');
    expect(input.value).toBe('10');
    fireEvent.blur(input);
    expect(input.value).toBe('10');
  });

  it('cannot be reviewed below the minimum, and is clamped on blur', () => {
    const input = renderCard();
    type(input, '1');
    expect(input.value).toBe('1');
    expect(reviewButton().disabled).toBe(true);
    fireEvent.blur(input);
    expect(input.value).toBe('3');
  });

  it('clamps when Enter is pressed below the minimum', () => {
    const input = renderCard();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('3');
  });
});

describe('OfferCard, a price that changed since the preview', () => {
  it('sends the previewed price, says it changed and reloads the preview', () => {
    hooks.preview.mockImplementation((_body, o: Callbacks) => o.onSuccess(previewOf('75000.00')));
    hooks.update.mockImplementation((_body, o: Callbacks) =>
      o.onError(new ApiError(409, ErrorCode.CONFLICT, 'changed')),
    );
    const input = renderCard();
    type(input, '10');
    fireEvent.click(reviewButton());
    fireEvent.click(screen.getByRole('button', { name: messages.admin.confirm }));

    expect(hooks.update.mock.calls[0]![0]).toEqual({
      officeUsers: 10,
      expectedYearlyPrice: '75000.00',
    });
    expect(toasts.error).toHaveBeenCalledWith(messages.admin.priceChanged);
    expect(hooks.preview).toHaveBeenCalledTimes(2);
    expect(hooks.preview.mock.calls[1]![0]).toEqual({ officeUsers: 10 });
  });
});
