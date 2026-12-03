'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { HomeCommuneDto } from '@erp/shared';
import { ClientsMap } from '@/components/geo/clients-map-lazy';
import { COMMUNE_LEVELS, CommuneLevelBadge, LEVEL_LOOK } from './commune-level';
import { CommuneFigures, useCommuneName } from './commune-list';

/**
 * A point may be one client's own position. At this zoom a tile covers about 16 km, so the
 * addresses of the tiles asked to the tile server do not tell where it is.
 */
const MAX_ZOOM = 11;

/**
 * The communes of the area on the phase 35 map (phase 40f). Only those with a point are
 * drawn. The list under the map has every figure, for the keyboard and screen readers too.
 */
export function CommuneMap({ communes }: { communes: HomeCommuneDto[] }) {
  const t = useTranslations('home');
  const name = useCommuneName();
  const [selected, setSelected] = useState<string | null>(null);
  const drawn = communes.filter((c) => c.point !== null);
  const listOnly = communes.length - drawn.length;
  const open = drawn.find((c) => String(c.code) === selected);
  const levels = COMMUNE_LEVELS.filter((l) => drawn.some((c) => (c.level ?? 'NONE') === l));
  if (drawn.length === 0) {
    return (
      <p data-testid="map-empty" className="text-base text-muted-foreground">
        {t('mapEmpty')}
      </p>
    );
  }
  return (
    <div className="min-w-0 space-y-3" data-testid="commune-map">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-base" data-testid="map-legend">
        {levels.map((l) => (
          <li key={l} className="flex items-center gap-2">
            <span
              aria-hidden
              className="inline-flex size-6 items-center justify-center rounded-full text-sm font-bold text-white"
              style={{ background: LEVEL_LOOK[l].color }}
            >
              {LEVEL_LOOK[l].sign}
            </span>
            {t(`level_${l}`)}
          </li>
        ))}
      </ul>
      <ClientsMap
        className="h-72 w-full md:h-96"
        points={drawn.map((c) => ({
          id: String(c.code),
          lat: c.point!.lat,
          lng: c.point!.lng,
          state: 'normal',
          sign: {
            text: LEVEL_LOOK[c.level ?? 'NONE'].sign,
            color: LEVEL_LOOK[c.level ?? 'NONE'].color,
          },
          title: `${name(c)}, ${t(`level_${c.level ?? 'NONE'}`)}`,
        }))}
        selectedId={selected}
        onSelect={setSelected}
        fitKey={drawn.map((c) => c.code).join(',')}
        maxZoom={MAX_ZOOM}
      />
      <div aria-live="polite" data-testid="map-selected">
        {open ? (
          <div className="space-y-2 rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 text-lg font-semibold break-words">
                <bdi>{name(open)}</bdi>
              </p>
              <CommuneLevelBadge level={open.level} />
            </div>
            <CommuneFigures commune={open} />
          </div>
        ) : (
          <p className="text-base text-muted-foreground">{t('mapHint')}</p>
        )}
      </div>
      {listOnly > 0 ? (
        <p data-testid="map-list-only" className="text-base text-muted-foreground">
          {t('mapListOnly', { count: listOnly })}
        </p>
      ) : null}
    </div>
  );
}
