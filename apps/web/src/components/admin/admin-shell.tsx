'use client';

import {
  Bot,
  Building2,
  Handshake,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Percent,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { LanguageSwitcher } from '@/components/shared/language-switcher';
import { ThemeToggle } from '@/components/shared/theme-toggle';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AdminAuthProvider, useAdminAuth } from '@/lib/admin';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/admin', label: 'dashboard', icon: LayoutDashboard },
  { href: '/admin/societes', label: 'tenants', icon: Building2 },
  { href: '/admin/partenaires', label: 'partnersLink', icon: Handshake },
  { href: '/admin/tarifs', label: 'prices', icon: Tag },
  { href: '/admin/taux-paie', label: 'rateSets', icon: Percent },
  { href: '/admin/assistant', label: 'assistantLink', icon: Bot },
] as const;

/** `/admin` is current only on itself; the others also on their sub-pages. */
const isCurrent = (pathname: string, href: string) =>
  pathname === href || (href !== '/admin' && pathname.startsWith(`${href}/`));

/** The super-admin area: its own session, its own header, no company sidebar. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <AdminAuthProvider>
      <Frame>{children}</Frame>
    </AdminAuthProvider>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const t = useTranslations();
  const { state, logout } = useAdminAuth();
  const pathname = usePathname();
  const router = useRouter();
  const onLogin = pathname === '/admin/login';

  useEffect(() => {
    if (state.status === 'anonymous' && !onLogin) router.replace('/admin/login');
    if (state.status === 'authenticated' && onLogin) router.replace('/admin');
  }, [state.status, onLogin, router]);

  const signOut = () => void logout().then(() => router.replace('/admin/login'));

  if (onLogin) {
    return (
      <div className="relative flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/30 px-4 pt-20 pb-6 md:p-10">
        <div className="absolute end-2 top-2 flex items-center gap-1 md:end-4 md:top-4">
          <LanguageSwitcher variant="ghost" showLabel />
          <ThemeToggle />
        </div>
        <main className="flex w-full max-w-md flex-col gap-6">{children}</main>
      </div>
    );
  }

  if (state.status !== 'authenticated') {
    return (
      <div
        className="flex min-h-svh items-center justify-center gap-2 text-muted-foreground"
        role="status"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {t('common.loading')}
      </div>
    );
  }

  return (
    <div className="min-h-svh bg-muted/30">
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4">
          <Link
            href="/admin"
            className="flex min-w-0 flex-1 items-center gap-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden />
            <span className="truncate">{t('admin.area')}</span>
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-11 lg:hidden"
                aria-label={t('admin.menu')}
              >
                <Menu aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {LINKS.map(({ href, label, icon: Icon }) => (
                <DropdownMenuItem key={href} asChild className="min-h-11">
                  <Link href={href} aria-current={isCurrent(pathname, href) ? 'page' : undefined}>
                    <Icon aria-hidden />
                    {t(`admin.${label}`)}
                  </Link>
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem className="min-h-11 sm:hidden" onSelect={signOut}>
                <LogOut className="rtl:rotate-180" aria-hidden />
                {t('admin.logout')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <LanguageSwitcher variant="ghost" />
          <ThemeToggle />
          <Button
            variant="ghost"
            size="icon"
            className="size-11 max-sm:hidden"
            aria-label={t('admin.logout')}
            onClick={signOut}
          >
            <LogOut className="rtl:rotate-180" aria-hidden />
          </Button>
        </div>
        <nav
          aria-label={t('admin.menu')}
          className="mx-auto hidden max-w-6xl flex-wrap gap-1 px-4 pb-1 lg:flex"
        >
          {LINKS.map(({ href, label }) => {
            const current = isCurrent(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'flex min-h-9 items-center rounded-md px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  current ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted',
                )}
              >
                {t(`admin.${label}`)}
              </Link>
            );
          })}
        </nav>
      </header>
      <main className="mx-auto flex max-w-6xl flex-col gap-6 p-4 lg:p-6">{children}</main>
    </div>
  );
}
