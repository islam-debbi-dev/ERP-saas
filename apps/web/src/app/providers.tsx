'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { Direction } from 'radix-ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { ApiError } from '@/lib/api-client';
import { AuthProvider } from '@/lib/auth';

const isStatsBusy = (err: unknown): boolean => err instanceof ApiError && err.code === 'STATS_BUSY';

export function Providers({ dir, children }: { dir: 'rtl' | 'ltr'; children: React.ReactNode }) {
  const t = useTranslations('common');
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            // Retrying a 4xx never helps; retry network/5xx once. A full statistics
            // queue (503 STATS_BUSY) is retried twice, 5 s apart, and says so.
            retry: (count, err) => {
              if (isStatsBusy(err)) {
                if (count >= 2) return false;
                toast.info(t('statsBusyRetrying'), { id: 'stats-busy', duration: 5000 });
                return true;
              }
              return (
                count < 1 && !(err instanceof ApiError && err.status >= 400 && err.status < 500)
              );
            },
            retryDelay: (attempt, err) =>
              isStatsBusy(err) ? 5000 : Math.min(1000 * 2 ** attempt, 30_000),
          },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <Direction.Provider dir={dir}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>{children}</AuthProvider>
          <Toaster
            richColors
            position="top-center"
            dir={dir}
            containerAriaLabel={t('notifications')}
          />
        </QueryClientProvider>
      </ThemeProvider>
    </Direction.Provider>
  );
}
