'use client';

import { useTranslations } from 'next-intl';
import type { OrderStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const t = useTranslations('orders');
  const variant =
    status === 'CONFIRMED' ? 'default' : status === 'DELIVERED' ? 'secondary' : 'outline';
  return (
    // `min-w-fit`: a page header stretches its actions on a phone, which cut the word.
    <Badge
      variant={variant}
      className={cn('min-w-fit', status === 'CANCELLED' && 'text-muted-foreground')}
      data-testid="order-status"
    >
      {t(`status${status}`)}
    </Badge>
  );
}
