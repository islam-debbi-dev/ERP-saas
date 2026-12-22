import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/fr.json';
import { RegisterForm } from './register-form';

const state = vi.hoisted(() => ({ query: '', request: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ register: vi.fn() }) }));
vi.mock('@/lib/api-client', () => ({ api: { request: state.request } }));
vi.mock('@/components/shared/brand-mark', () => ({ BrandMark: () => null }));

const show = (query: string) => {
  state.query = query;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="fr" messages={messages}>
        <RegisterForm />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
};
const submit = () => screen.getByRole('button', { name: messages.auth.register });

afterEach(() => {
  cleanup();
  state.request.mockReset();
  window.sessionStorage.clear();
});

describe('sign-up page referral', () => {
  it('shows the partner name for a valid code', async () => {
    state.request.mockResolvedValue({ name: 'Karim Partenaire' });
    show('ref=ABC234');
    expect(await screen.findByText('Karim Partenaire')).not.toBeNull();
    expect(state.request).toHaveBeenCalledWith('/auth/referrals/ABC234');
  });

  it('shows it again after a reload without ?ref', async () => {
    window.sessionStorage.setItem('erp_partner_ref', 'ABC234');
    state.request.mockResolvedValue({ name: 'Karim Partenaire' });
    show('');
    expect(await screen.findByText('Karim Partenaire')).not.toBeNull();
  });

  it('shows nothing for a 404 and keeps the form usable', async () => {
    state.request.mockRejectedValue(new Error('NOT_FOUND'));
    show('ref=NOPE99');
    await waitFor(() => expect(state.request).toHaveBeenCalled());
    expect(screen.queryByText(/Recommandé par/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(submit().hasAttribute('disabled')).toBe(false);
  });
});
