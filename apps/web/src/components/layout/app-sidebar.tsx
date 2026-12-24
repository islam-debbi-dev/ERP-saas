'use client';

import {
  ChevronDown,
  ChevronsUpDown,
  CirclePlay,
  CircleQuestionMark,
  LogOut,
  MessageCircle,
  Settings,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from '@/components/shared/brand-mark';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar';
import { useAuth } from '@/lib/auth';
import { usePendingLoadRequests } from '@/lib/load-requests';
import { useVisibleTodo } from '@/lib/todo';
import { cn } from '@/lib/utils';
import { tutorials, whatsappLink } from '@/lib/support';
import { filterNavItems } from './nav-search';
import {
  groupOfPath,
  initialOpenGroups,
  isActive,
  type NavGroup,
  type NavItem,
  showGroupTitle,
} from './navigation';
import {
  ITEM,
  ITEM_ACTIVE,
  LONE_LIST,
  NavSearch,
  NESTED_LIST,
  SECTION_TITLE,
  SectionHeading,
} from './sidebar-parts';
import { useStoredNavGroups } from './use-nav-groups';
import { useVisibleNavFooter, useVisibleNavGroups } from './use-visible-nav';

/**
 * Alt + 1…9 jumps to a module, in the order of the visible menu. Uses `code` so it works
 * with AZERTY and macOS Option.
 */
function useNavShortcuts(items: readonly NavItem[]) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const match = /^Digit([1-9])$/.exec(e.code);
      const item = match ? items[Number(match[1]) - 1] : undefined;
      if (!item) return;
      e.preventDefault();
      router.push(item.url);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, items]);
}

/**
 * Ctrl/⌘ K opens the sidebar (the sheet on a phone) and focuses the page search. Returns
 * the ref of the field, which may mount only once the sidebar has opened.
 */
function useSearchShortcut() {
  const { isMobile, setOpen, setOpenMobile } = useSidebar();
  const input = useRef<HTMLInputElement | null>(null);
  const wanted = useRef(false);

  const focusWanted = useCallback(() => {
    if (!wanted.current || !input.current) return;
    wanted.current = false;
    input.current.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // `code` too: with an Arabic keyboard layout the K key does not type "k".
      if (e.key?.toLowerCase() !== 'k' && e.code !== 'KeyK') return;
      e.preventDefault();
      wanted.current = true;
      if (isMobile) setOpenMobile(true);
      else setOpen(true);
      focusWanted();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobile, setOpen, setOpenMobile, focusWanted]);

  return useCallback(
    (element: HTMLInputElement | null) => {
      input.current = element;
      // After the sheet has moved the focus to its first control.
      if (element) setTimeout(focusWanted, 0);
    },
    [focusWanted],
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const groups = useVisibleNavGroups();
  const footer = useVisibleNavFooter();
  const items = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const shortcuts = useMemo(() => (footer ? [...items, footer] : items), [items, footer]);
  useNavShortcuts(shortcuts);
  const searchRef = useSearchShortcut();

  useEffect(() => {
    if (isMobile) setOpenMobile(false);
  }, [pathname, isMobile, setOpenMobile]);

  return (
    <Sidebar collapsible="icon" className="border-e">
      {/* Its own component: on a phone the search empties when the sheet closes. */}
      <MenuWithSearch groups={groups} searchRef={searchRef} />

      <SidebarFooter className="gap-0.5 border-t group-data-[collapsible=icon]:gap-2">
        {footer ? (
          <SidebarMenu className="px-0.5 group-data-[collapsible=icon]:px-0">
            <NavLink item={footer} className="text-sidebar-foreground" />
          </SidebarMenu>
        ) : null}
        <AccountMenu />
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}

/** The header with the page search, and under it the sections or the search results. */
function MenuWithSearch({
  groups,
  searchRef,
}: {
  groups: readonly NavGroup[];
  searchRef: (element: HTMLInputElement | null) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const { isMobile, state, setOpenMobile } = useSidebar();
  const [query, setQuery] = useState('');
  // Icons only: a desktop sidebar folded to its rail.
  const iconMode = state === 'collapsed' && !isMobile;
  const searching = !iconMode && query.trim() !== '';
  // The sections that have a match, each with its matching pages only.
  const found = searching
    ? groups
        .map((g) => ({ ...g, items: filterNavItems(g.items, query, (i) => t(`nav.${i.key}`)) }))
        .filter((g) => g.items.length > 0)
    : [];

  // Escape empties the field first. Caught on the window, before the sheet closes on it.
  useEffect(() => {
    if (!query) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!(e.target instanceof HTMLElement) || e.target.dataset.testid !== 'nav-search') return;
      e.preventDefault();
      setQuery('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [query]);

  const leaveSearch = () => {
    setQuery('');
    if (isMobile) setOpenMobile(false);
  };

  return (
    <>
      <SidebarHeader className="gap-0 p-0">
        <div className="flex h-15 items-center justify-between gap-2 border-b px-4 group-data-[collapsible=icon]:px-2">
          <Link href="/tableau-de-bord" className="flex min-w-0 items-center gap-2">
            <BrandMark />
            <div className="flex min-w-0 flex-col leading-none group-data-[collapsible=icon]:hidden">
              <span className="truncate text-base font-bold tracking-tight">{t('app.name')}</span>
              <span className="truncate text-[11px] text-muted-foreground">{t('app.tagline')}</span>
            </div>
          </Link>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 lg:hidden"
            onClick={() => setOpenMobile(false)}
            aria-label={t('common.close')}
          >
            <X aria-hidden />
          </Button>
        </div>
        {iconMode ? null : (
          <NavSearch
            ref={searchRef}
            data-testid="nav-search"
            aria-label={t('nav.searchPages')}
            placeholder={t('nav.searchPages')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const first = found[0]?.items[0];
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !first) return;
              e.preventDefault();
              leaveSearch();
              router.push(first.url);
            }}
          />
        )}
      </SidebarHeader>

      <SidebarContent
        className={cn(
          'group-data-[collapsible=icon]:overflow-x-hidden group-data-[collapsible=icon]:overflow-y-auto',
          iconMode ? 'gap-0' : 'gap-1 pt-0.5 pb-2',
        )}
      >
        <nav aria-label={t('nav.mainNavigation')} className="contents">
          {searching ? (
            <SearchResults groups={found} onOpen={leaveSearch} />
          ) : (
            <NavSections groups={groups} iconMode={iconMode} />
          )}
        </nav>
        <HelpLinks iconMode={iconMode} />
      </SidebarContent>
    </>
  );
}

/**
 * The matching pages under their section title, so the user sees where a page lives. The
 * sections are all unfolded and do not fold here.
 */
function SearchResults({ groups, onOpen }: { groups: readonly NavGroup[]; onOpen: () => void }) {
  const t = useTranslations('nav');
  if (groups.length === 0) {
    return (
      <SidebarGroup className="px-2.5 py-0">
        <p role="status" className="px-1.5 py-1 text-sm text-muted-foreground">
          {t('searchNoResult')}
        </p>
      </SidebarGroup>
    );
  }
  return groups.map((group) => (
    <SidebarGroup key={group.key} className="px-2.5 py-0">
      <div className={SECTION_TITLE} data-testid={`nav-group-${group.key}`}>
        <SectionHeading icon={group.icon} label={t(group.key)} />
      </div>
      <SidebarMenu className={NESTED_LIST}>
        {group.items.map((item) => (
          <NavLink key={item.key} item={item} onClick={onOpen} />
        ))}
      </SidebarMenu>
    </SidebarGroup>
  ));
}

/** The menu in sections that fold; on the icon rail, every item with a line between them. */
function NavSections({ groups, iconMode }: { groups: readonly NavGroup[]; iconMode: boolean }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const { isMobile } = useSidebar();
  const { state } = useAuth();
  const { stored, setGroupOpen } = useStoredNavGroups(state.user?.id);
  const current = groupOfPath(pathname);
  const open = initialOpenGroups(stored, current, isMobile);

  return groups.map((group, index) => {
    const titled = !iconMode && showGroupTitle(group);
    const links = (
      <SidebarMenu className={titled ? NESTED_LIST : iconMode ? undefined : LONE_LIST}>
        {group.items.map((item) => (
          <NavLink key={item.key} item={item} />
        ))}
      </SidebarMenu>
    );

    if (!titled) {
      return (
        <div key={group.key}>
          {iconMode && index > 0 ? <SidebarSeparator /> : null}
          <SidebarGroup className={iconMode ? 'py-1' : 'px-2.5 py-0'}>{links}</SidebarGroup>
        </div>
      );
    }

    const title = t(group.key);
    return (
      <Collapsible
        key={group.key}
        open={open[group.key]}
        // The section of the current page stays open, and keeps the user's own choice.
        onOpenChange={(next) => {
          if (group.key !== current) setGroupOpen(group.key, next);
        }}
      >
        <SidebarGroup className="px-2.5 py-0">
          <CollapsibleTrigger
            data-testid={`nav-group-${group.key}`}
            aria-label={t('toggleGroup', { group: title })}
            aria-disabled={group.key === current || undefined}
            className={cn(
              SECTION_TITLE,
              'group/trigger ring-sidebar-ring outline-hidden hover:bg-sidebar-accent focus-visible:ring-2',
            )}
          >
            <SectionHeading icon={group.icon} label={title} />
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground group-data-[state=closed]/trigger:-rotate-90 rtl:group-data-[state=closed]/trigger:rotate-90"
            />
          </CollapsibleTrigger>
          <CollapsibleContent>{links}</CollapsibleContent>
        </SidebarGroup>
      </Collapsible>
    );
  });
}

function NavLink({
  item,
  onClick,
  className,
}: {
  item: NavItem;
  onClick?: () => void;
  className?: string;
}) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const { isMobile, state } = useSidebar();
  const rail = state === 'collapsed' && !isMobile;
  const active = isActive(pathname, item.url);
  const label = t(item.key);
  const Icon = item.icon;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={label}
        className={cn(!rail && ITEM, !rail && className, ITEM_ACTIVE)}
      >
        <Link href={item.url} aria-current={active ? 'page' : undefined} onClick={onClick}>
          <Icon aria-hidden />
          <span className="truncate">{label}</span>
        </Link>
      </SidebarMenuButton>
      {item.key === 'dashboard' ? <TodoBadge /> : null}
      {item.key === 'transfers' ? <LoadRequestsBadge /> : null}
    </SidebarMenuItem>
  );
}

/** How many "À faire" items are left today (phase 33), on the Tableau de bord item. */
function TodoBadge() {
  const t = useTranslations('dashboard');
  const { count } = useVisibleTodo();
  if (count === 0) return null;
  return (
    <SidebarMenuBadge className="bg-primary text-primary-foreground peer-hover/menu-button:text-primary-foreground peer-data-[active=true]/menu-button:text-primary-foreground peer-data-[size=default]/menu-button:top-[calc(50%-var(--spacing)*2.5)]">
      <span aria-hidden className="num">
        {count > 9 ? '9+' : count}
      </span>
      <span className="sr-only">{t('todoBadge', { count })}</span>
    </SidebarMenuBadge>
  );
}

/** Loading requests waiting (phase 48), on the Chargements item. */
function LoadRequestsBadge() {
  const t = useTranslations('loadRequests');
  const count = usePendingLoadRequests();
  if (count === 0) return null;
  return (
    <SidebarMenuBadge className="bg-destructive text-destructive-foreground peer-hover/menu-button:text-destructive-foreground peer-data-[active=true]/menu-button:text-destructive-foreground peer-data-[size=default]/menu-button:top-[calc(50%-var(--spacing)*2.5)]">
      <span aria-hidden className="num">
        {count > 9 ? '9+' : count}
      </span>
      <span className="sr-only">{t('badge', { count })}</span>
    </SidebarMenuBadge>
  );
}

/** WhatsApp support and tutorial videos; each link only when it is configured. */
function HelpLinks({ iconMode }: { iconMode: boolean }) {
  const t = useTranslations('nav');
  const whatsapp = whatsappLink();
  const videos = tutorials();
  if (!whatsapp && videos.length === 0) return null;
  const links = [
    ...(whatsapp ? [{ key: 'helpWhatsapp' as const, url: whatsapp, icon: MessageCircle }] : []),
    ...videos.map((v) => ({ key: v.key, url: v.url, icon: CirclePlay })),
  ];
  return (
    <SidebarGroup className={iconMode ? 'mt-auto' : 'mt-auto px-2.5 py-0'}>
      {iconMode ? (
        <SidebarGroupLabel>{t('help')}</SidebarGroupLabel>
      ) : (
        <div className={SECTION_TITLE}>
          <SectionHeading icon={CircleQuestionMark} label={t('help')} />
        </div>
      )}
      <SidebarMenu className={iconMode ? undefined : NESTED_LIST}>
        {links.map((l) => (
          <SidebarMenuItem key={l.key}>
            <SidebarMenuButton asChild tooltip={t(l.key)} className={iconMode ? undefined : ITEM}>
              <a href={l.url} target="_blank" rel="noopener noreferrer">
                <l.icon aria-hidden />
                <span className="truncate">{t(l.key)}</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function AccountMenu() {
  const t = useTranslations();
  const { state, logout } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (state.status !== 'authenticated') return null;
  const { user } = state;
  const initial = user.fullName.trim().charAt(0).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-lg p-2 text-start transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
            aria-hidden
          >
            {initial}
          </span>
          <div className="flex min-w-0 flex-1 flex-col leading-tight group-data-[collapsible=icon]:hidden">
            <span className="truncate text-sm font-medium">{user.fullName}</span>
            <span className="truncate text-xs text-muted-foreground">
              {t(`roles.${user.role}`)} · {user.tenantName}
            </span>
          </div>
          <ChevronsUpDown
            className="size-4 shrink-0 text-muted-foreground group-data-[collapsible=icon]:hidden"
            aria-hidden
          />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" side="top" className="w-60">
        <DropdownMenuLabel className="flex flex-col">
          <span className="truncate text-sm font-medium">{user.fullName}</span>
          <span className="truncate text-xs font-normal text-muted-foreground" dir="ltr">
            {user.email}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/parametres">
            <Settings aria-hidden />
            {t('nav.settings')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={busy}
          onSelect={() => {
            setBusy(true);
            void logout()
              .then(() => router.replace('/login'))
              .finally(() => setBusy(false));
          }}
          className="text-destructive focus:text-destructive"
        >
          <LogOut aria-hidden />
          {t('nav.logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
