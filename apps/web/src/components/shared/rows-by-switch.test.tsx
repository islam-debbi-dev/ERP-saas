import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { RowsBySwitch } from './rows-by-switch';

afterEach(cleanup);

describe('RowsBySwitch', () => {
  it.each([
    ['fr', fr],
    ['ar', ar],
  ] as const)('offers the default view and "Par personne" (%s)', (locale, messages) => {
    const onChange = vi.fn();
    render(
      <NextIntlClientProvider locale={locale} messages={messages}>
        <RowsBySwitch value="carrier" onChange={onChange} carrierLabel="Postes" />
      </NextIntlClientProvider>,
    );
    expect(screen.getByTestId('rows-by-carrier').getAttribute('aria-checked')).toBe('true');
    const person = screen.getByTestId('rows-by-person');
    expect(person.textContent).toBe(messages.stats.byPerson);
    fireEvent.click(person);
    expect(onChange).toHaveBeenCalledWith('person');
  });
});
