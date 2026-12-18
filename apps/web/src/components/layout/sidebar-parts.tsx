'use client';

import { type LucideIcon, Search } from 'lucide-react';
import type * as React from 'react';
import { SidebarInput } from '@/components/ui/sidebar';

/** A section title: the fold button, a search result heading and the help heading share it. */
export const SECTION_TITLE =
  'flex h-10 w-full items-center gap-2.5 rounded-lg px-1.5 text-start text-[14.5px] leading-7 font-semibold text-sidebar-foreground max-md:h-11.5 max-md:text-[15.5px]';

/** The items under a title, on a line that starts under the middle of the title icon. */
export const NESTED_LIST = 'my-0.5 ms-5 w-auto gap-px border-s border-sidebar-border ps-2.5';

/** A lone item without a title: no line, no indent. */
export const LONE_LIST = 'my-0.5 gap-px';

/** A menu item outside the icon rail. */
export const ITEM =
  'h-8.5 gap-[9px] rounded-lg px-2.5 py-0 text-[13.5px] leading-7 text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground group-has-data-[sidebar=menu-badge]/menu-item:pe-8 max-md:h-11 max-md:text-[15px]';

/** The current page, on the rail too. */
export const ITEM_ACTIVE =
  'data-[active=true]:bg-primary/10 data-[active=true]:font-semibold data-[active=true]:text-primary data-[active=true]:hover:bg-primary/10 data-[active=true]:hover:text-primary';

export function SectionHeading({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <>
      <span
        className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
        aria-hidden
      >
        <Icon className="size-[17px]" />
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </>
  );
}

/** The page search, with a magnifier and the Ctrl K hint while the field is empty. */
export function NavSearch({
  ref,
  value,
  ...props
}: React.ComponentProps<typeof SidebarInput> & { value: string }) {
  return (
    <div className="p-3">
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <SidebarInput
          ref={ref}
          type="search"
          value={value}
          aria-keyshortcuts="Control+K Meta+K"
          className={`h-9 rounded-lg bg-muted ps-8.5 text-base max-md:h-11 md:text-[13.5px] dark:bg-muted ${value ? 'pe-3' : 'pe-14'}`}
          {...props}
        />
        {/* `dir` sits inside: on the kbd itself it would turn `end-2.5` to the other side. */}
        {value ? null : (
          <kbd
            aria-hidden
            className="pointer-events-none absolute end-2.5 top-1/2 flex h-5 -translate-y-1/2 items-center rounded border px-1.5 font-sans text-[11px] text-muted-foreground"
          >
            <span dir="ltr">Ctrl K</span>
          </kbd>
        )}
      </div>
    </div>
  );
}
