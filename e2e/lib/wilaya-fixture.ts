/**
 * Phase 41c task 03: the posts company of `seedPosts` plus trucks in two wilayas (the filter's
 * meaning on /stock/vehicules and /tournees) and one month of figures for the truck tab.
 * Wilaya 28 (M'Sila): the truck with the plain code; wilaya 5 (Batna): the long code.
 */
import { call } from './http.ts';
import { type Posts41c, seedPosts } from './posts-fixture.ts';

export const TRUCK_WILAYAS = { alpha: 28, delta: 5 } as const;

export interface Wilaya41c extends Posts41c {
  /** The two other wilayas an owner lists: the zones, the trucks and the clients cover them. */
  token: string;
}

export async function seedWilaya(): Promise<Wilaya41c> {
  const data = await seedPosts();
  const token = data.homes.fixture.session.token;
  for (const [id, wilayaCode] of [
    [data.trucks.alpha, TRUCK_WILAYAS.alpha],
    [data.trucks.delta, TRUCK_WILAYAS.delta],
  ] as const) {
    await call(`/warehouses/${id}`, { method: 'PATCH', token, body: { wilayaCode } });
  }
  return { ...data, token };
}
