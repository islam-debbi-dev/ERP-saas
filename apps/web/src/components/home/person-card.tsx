'use client';

import { ClipboardList, MapPinned, Truck, UserRound, UsersRound } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { HomeMemberDto, HomePersonDto, HomeProductDto, HomeTargetBasis } from '@erp/shared';
import {
  BigNumber,
  Figure,
  FigureCard,
  FigureRow,
  KpiBar,
  KpiStateBadge,
} from '@/components/kpi/kpi-parts';
import { carrierName } from '@/components/shared/carrier-label';
import { formatStat } from '@/lib/distribution-stats';
import { kpiNumber, kpiText, unitCount } from '@/lib/kpi';

const UNIT = { CA_TTC: 'DA', CAISSES: 'QTY' } as const satisfies Record<HomeTargetBasis, string>;

/**
 * One person of a team lead (phase 40f): his % of the objectif and on which one, his best
 * products, then his visits, clients, BL and days. The whole card opens his page. Every
 * figure, percent and state comes from the API.
 */
export function PersonCard({ person }: { person: HomePersonDto | HomeMemberDto }) {
  const t = useTranslations('home');
  const tk = useTranslations('kpi');
  const tr = useTranslations('roles');
  const ts = useTranslations('stats');
  const locale = useLocale();
  const { target } = person;
  // Phase 41b: a truck or a post is the main line, its holder small under it.
  const carrier = 'carrier' in person && person.carrier.kind !== 'person' ? person.carrier : null;
  const title = carrier ? carrierName(carrier.label, carrier.labels, locale) : person.fullName;
  const holderLine = carrier
    ? (carrier.holder ?? (carrier.kind === 'post' ? ts('vacantPost') : null))
    : null;
  const count = (v: string) => kpiNumber(v, 'COUNT');
  const percent = target.percent === null ? null : formatStat(target.percent, 'PERCENT');
  const estimated = person.visitsEstimated ? (
    <span className="text-muted-foreground"> {tk('estimated')}</span>
  ) : null;
  const products = 'topProducts' in person ? person : null;
  return (
    <FigureCard
      icon={
        carrier
          ? carrier.kind === 'vehicle'
            ? Truck
            : MapPinned
          : person.kind === 'member'
            ? UserRound
            : UsersRound
      }
      label={
        <>
          <bdi data-testid="person-name" className="block text-lg leading-tight">
            {title}
          </bdi>
          {carrier ? (
            holderLine ? (
              <bdi
                data-testid="person-holder"
                className="block text-base font-normal text-muted-foreground"
              >
                {holderLine}
              </bdi>
            ) : null
          ) : person.role ? (
            <span className="text-base font-normal text-muted-foreground">{tr(person.role)}</span>
          ) : null}
        </>
      }
      name={title}
      badge={target.state ? <KpiStateBadge state={target.state} /> : null}
      link={person.link}
      linkLabel={person.kind === 'member' && !carrier ? t('openMember') : undefined}
      testId="person-card"
    >
      {target.basis && percent !== null ? (
        <div className="space-y-2" data-testid="person-target">
          <p>
            <BigNumber number={percent} />{' '}
            <span className="text-base" data-testid="person-basis">
              {t(`basis_${target.basis}`)}
            </span>
          </p>
          <KpiBar
            percent={target.percent!}
            state={target.state}
            label={`${title}, ${t(`basis_${target.basis}`)}`}
            text={percent}
          />
          <FigureRow label={t('done')} testId="person-done">
            <Figure>{kpiText(target.realisation, UNIT[target.basis])}</Figure>
          </FigureRow>
          <FigureRow label={tk('objectif')} testId="person-objectif">
            <Figure>{kpiText(target.objectif, UNIT[target.basis])}</Figure>
          </FigureRow>
          {target.landingPercent === null ? (
            <p className="text-base text-muted-foreground">{tk('noLanding')}</p>
          ) : (
            <FigureRow label={tk('landing')} testId="person-landing">
              <Figure>{formatStat(target.landingPercent, 'PERCENT')}</Figure>
              <span className="text-muted-foreground"> {tk('estimated')}</span>
            </FigureRow>
          )}
        </div>
      ) : (
        <p className="text-base text-muted-foreground">{tk('noObjectif')}</p>
      )}
      {products && products.topProducts.length > 0 ? (
        <div className="space-y-3 border-t pt-3" data-testid="person-products">
          <p className="text-base font-semibold">{t('topProducts')}</p>
          {products.topProducts.map((p) => (
            <ProductBar key={p.id} product={p} />
          ))}
          {products.moreProducts ? (
            <p className="text-base text-muted-foreground">{t('moreProducts')}</p>
          ) : null}
        </div>
      ) : null}
      <div className="space-y-1 border-t pt-3">
        <FigureRow label={t('visits')} testId="person-visits">
          <Figure>
            {count(person.visitsDone)} / {count(person.visitsPlanned)}
          </Figure>
          {estimated}
        </FigureRow>
        {Number(person.universe) > 0 ? (
          <FigureRow label={t('clients')} testId="person-clients">
            <Figure>
              {count(person.activeClients)} / {count(person.universe)}
            </Figure>
          </FigureRow>
        ) : (
          <div data-testid="person-clients">
            <FigureRow label={tk('m_activeClients')} testId="person-active-clients">
              <Figure>{count(person.activeClients)}</Figure>
            </FigureRow>
            <p className="text-base text-muted-foreground">{tk('noUniverse')}</p>
          </div>
        )}
        <FigureRow label={tk('m_nbBl')} testId="person-bl">
          <Figure>{count(person.nbBl)}</Figure>
        </FigureRow>
        <FigureRow label={t('daysWorked')} testId="person-days">
          <Figure>{count(person.daysWorked)}</Figure>
          {estimated}
        </FigureRow>
      </div>
    </FigureCard>
  );
}

function ProductBar({ product }: { product: HomeProductDto }) {
  const t = useTranslations('home');
  const name = product.label ?? t('noName');
  const percent = product.percent === null ? null : formatStat(product.percent, 'PERCENT');
  const unit = UNIT[product.basis];
  return (
    <div className="space-y-1" data-testid="person-product">
      <p className="flex items-baseline justify-between gap-3 text-base">
        <bdi className="min-w-0 break-words">{name}</bdi>
        {percent === null ? null : <Figure>{percent}</Figure>}
      </p>
      {percent === null ? null : (
        <KpiBar percent={product.percent!} state={null} label={name} text={percent} />
      )}
      <p className="flex flex-wrap gap-x-1 text-base text-muted-foreground">
        <Figure>{kpiText(product.realisation, unit)}</Figure>
        <span>{t('of')}</span>
        <span>
          <Figure>{kpiText(product.objectif, unit)}</Figure>
          {product.basis === 'CAISSES'
            ? ` ${t('caisses', { count: unitCount(product.objectif) })}`
            : null}
        </span>
      </p>
    </div>
  );
}

/** A count that waits for the lead: big, and calm when there is nothing to do. */
export function CounterCard({
  kind,
  count,
  link,
}: {
  kind: 'ordersToAssign' | 'clientsWithoutCommune';
  count: number;
  link: string;
}) {
  const t = useTranslations('home');
  return (
    <FigureCard
      icon={kind === 'ordersToAssign' ? ClipboardList : UsersRound}
      label={t(kind)}
      name={t(kind)}
      link={link}
      testId={`counter-${kind}`}
      attention={count > 0}
    >
      <p>
        <BigNumber number={kpiNumber(String(count), 'COUNT')} />
      </p>
      <p className="text-base text-muted-foreground">
        {count > 0 ? t(`${kind}Help`) : t('nothingToDo')}
      </p>
    </FigureCard>
  );
}
