'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  type DelivererDto,
  Feature,
  type MeDeliveriesDto,
  type OrderDto,
  type OrderPage,
  type OrderStatus,
  type RouteDayCandidatesDto,
  type RouteDayOverridesDto,
  type RouteDayViewDto,
  type RouteDto,
  type SellerDayDto,
  type TodayDto,
  type TourneeReportDto,
  type UpdateOrderInput,
} from '@erp/shared';
import { api } from './api-client';
import { useWarehouseFilter, useWarehouseReady } from './warehouse-scope';
import { useFeature } from './auth';
import { appendWilayas, wilayaParam, withWilayas } from './wilaya-query';

export const tourneeKeys = {
  routes: ['routes'] as const,
  route: (id: string) => ['routes', id] as const,
  /** Under the route's key: saving the route also refreshes its days. */
  day: (id: string, date: string) => ['routes', id, 'days', date] as const,
  dayView: (id: string, date: string) => ['routes', id, 'days', date, 'view'] as const,
  dayOverrides: (id: string, date: string) => ['routes', id, 'days', date, 'overrides'] as const,
  dayCandidates: (id: string, date: string, search: string) =>
    ['routes', id, 'days', date, 'candidates', search] as const,
  today: ['me', 'today'] as const,
  orders: ['orders'] as const,
  orderList: (filters: OrderFilters) => ['orders', 'list', filters] as const,
  order: (id: string) => ['orders', id] as const,
  deliverers: ['orders', 'deliverers'] as const,
  sessions: (date: string) => ['seller-sessions', date] as const,
  allSessions: ['seller-sessions'] as const,
  report: (from: string, to: string, sellerId: string) =>
    ['tournees', 'report', { from, to, sellerId }] as const,
};

export interface OrderFilters {
  status?: OrderStatus;
  livreurId?: string;
  /** The truck that delivers (phase 36). */
  deliveryVehicleId?: string;
  /** "À assigner" (phase 40d): confirmed, with no livreur and no delivery truck. */
  toAssign?: boolean;
  /** Phase 41c, the wilaya filter: orders of clients of these wilayas; omitted or empty = all. */
  wilayaCodes?: readonly number[];
}

/** Routes; `wilayaCodes` (phase 41c): the routes whose truck is in these wilayas. */
export function useRoutes(wilayaCodes: readonly number[] = []) {
  const on = useFeature(Feature.TOURNEES);
  const wilayas = wilayaParam(wilayaCodes);
  return useQuery({
    queryKey: wilayas ? [...tourneeKeys.routes, 'wilayas', wilayas] : tourneeKeys.routes,
    queryFn: ({ signal }) =>
      api.request<RouteDto[]>(withWilayas('/routes', wilayaCodes), { signal }),
    enabled: on,
  });
}

export function useRoute(id: string) {
  return useQuery({
    queryKey: tourneeKeys.route(id),
    queryFn: ({ signal }) => api.request<RouteDto>(`/routes/${id}`, { signal }),
  });
}

/** The longest list of `GET .../candidates`. */
export const DAY_CANDIDATES_LIMIT = 50;

/** One day of a route, for a planner (phase 40c). */
export function useRouteDay(id: string, date: string) {
  return useQuery({
    queryKey: tourneeKeys.dayView(id, date),
    queryFn: ({ signal }) => api.request<RouteDayViewDto>(`/routes/${id}/days/${date}`, { signal }),
  });
}

export function useRouteDayOverrides(id: string, date: string, enabled: boolean) {
  return useQuery({
    queryKey: tourneeKeys.dayOverrides(id, date),
    queryFn: ({ signal }) =>
      api.request<RouteDayOverridesDto>(`/routes/${id}/days/${date}/overrides`, { signal }),
    enabled,
  });
}

/** The clients that may be added to a day: the API applies the scope and the zone. */
export function useRouteDayCandidates(id: string, date: string, search: string) {
  return useQuery({
    queryKey: tourneeKeys.dayCandidates(id, date, search),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ limit: String(DAY_CANDIDATES_LIMIT) });
      if (search) params.set('search', search);
      return api.request<RouteDayCandidatesDto>(
        `/routes/${id}/days/${date}/candidates?${params.toString()}`,
        { signal },
      );
    },
    // Who may be added changes with the day and with a seller's zone.
    staleTime: 0,
  });
}

export function useToday() {
  const on = useFeature(Feature.TOURNEES);
  return useQuery({
    queryKey: tourneeKeys.today,
    queryFn: ({ signal }) => api.request<TodayDto>('/me/today', { signal }),
    enabled: on,
  });
}

/** What the caller delivers on one date, per pré-vendeur (phase 40d). */
export function useMyDeliveries(date: string) {
  const on = useFeature(Feature.TOURNEES);
  return useQuery({
    // Under the orders key: a delivery refreshes the day.
    queryKey: [...tourneeKeys.orders, 'my-deliveries', date],
    queryFn: ({ signal }) =>
      api.request<MeDeliveriesDto>(`/me/deliveries?date=${encodeURIComponent(date)}`, { signal }),
    enabled: on,
    // Orders are confirmed and reassigned while the livreur is on the road.
    staleTime: 0,
  });
}

export function useOrderPages(filters: OrderFilters = {}) {
  const warehouseId = useWarehouseFilter();
  const ready = useWarehouseReady();
  const on = useFeature(Feature.TOURNEES);
  return useInfiniteQuery({
    queryKey: [...tourneeKeys.orderList(filters), warehouseId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (filters.status) params.set('status', filters.status);
      if (filters.livreurId) params.set('livreurId', filters.livreurId);
      if (filters.deliveryVehicleId) params.set('deliveryVehicleId', filters.deliveryVehicleId);
      if (filters.toAssign) params.set('toAssign', 'true');
      appendWilayas(params, filters.wilayaCodes);
      if (warehouseId) params.set('warehouseId', warehouseId);
      if (pageParam) params.set('cursor', pageParam);
      return api.request<OrderPage>(`/orders?${params.toString()}`, { signal });
    },
    getNextPageParam: (last) => last.nextCursor,
    enabled: on && ready,
  });
}

/** The most the API gives in one page: beyond it the count reads "100+". */
const TO_ASSIGN_COUNT_LIMIT = 100;

/** How many commandes the "À assigner" list holds, with the dépôt filter of the list. */
export function useToAssignCount(enabled: boolean) {
  const warehouseId = useWarehouseFilter();
  const ready = useWarehouseReady();
  const on = useFeature(Feature.TOURNEES);
  return useQuery({
    // Under the orders key: every order change counts again.
    queryKey: [...tourneeKeys.orders, 'to-assign-count', warehouseId],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        toAssign: 'true',
        limit: String(TO_ASSIGN_COUNT_LIMIT),
      });
      if (warehouseId) params.set('warehouseId', warehouseId);
      const page = await api.request<OrderPage>(`/orders?${params.toString()}`, { signal });
      return `${page.items.length}${page.nextCursor ? '+' : ''}`;
    },
    enabled: enabled && on && ready,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: tourneeKeys.order(id),
    queryFn: ({ signal }) => api.request<OrderDto>(`/orders/${id}`, { signal }),
  });
}

/** Livreurs and sellers an order can be put on (planners only). */
export function useDeliverers(enabled = true) {
  return useQuery({
    queryKey: tourneeKeys.deliverers,
    queryFn: ({ signal }) => api.request<DelivererDto[]>('/orders/deliverers', { signal }),
    enabled,
    staleTime: 60_000,
  });
}

/** Replaces the whole draft (header and lines). */
export function saveOrder(id: string, body: UpdateOrderInput) {
  return api.request<OrderDto>(`/orders/${id}`, { method: 'PUT', body });
}

export function useSellerDays(date: string) {
  return useQuery({
    queryKey: tourneeKeys.sessions(date),
    queryFn: ({ signal }) =>
      api.request<SellerDayDto[]>(`/seller-sessions?date=${encodeURIComponent(date)}`, { signal }),
  });
}

export function useTourneeReport(from: string, to: string, sellerId: string) {
  return useQuery({
    queryKey: tourneeKeys.report(from, to, sellerId),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ from, to });
      if (sellerId) params.set('sellerId', sellerId);
      return api.request<TourneeReportDto>(`/tournees/reports?${params.toString()}`, { signal });
    },
    enabled: from <= to,
  });
}
