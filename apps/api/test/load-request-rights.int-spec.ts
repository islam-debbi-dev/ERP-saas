import { randomUUID } from 'node:crypto';
import {
  type ApiError,
  type AuthResponse,
  ErrorCode,
  type InviteResultDto,
  Permission,
  type UserDto,
} from '@erp/shared';
import {
  bearer,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  type TestApp,
  withMobileApp,
} from './helpers';

const PASSWORD = 'Password123!';
const newPhone = (): string =>
  `0${5 + Math.floor(Math.random() * 3)}${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

interface Person {
  auth: { accessToken: string };
  user: UserDto;
  phone: string;
}

/**
 * LOAD_REQUEST (phase 48) is held by vendeurs and livreurs, not by supervisors. It is left
 * out, alone, of the rule "never touch an account that holds a right you lack".
 */
describe('LOAD_REQUEST and delegated user management (phase 48)', () => {
  let t: TestApp;
  let owner: RegisteredTenant;
  let sup: Person;
  let vendeur: Person;
  let livreur: Person;
  let seq = 0;

  const as = (who: { auth: { accessToken: string } }) => {
    const send = (method: 'post' | 'put', url: string, body: object) =>
      t
        .http()
        [method](url)
        .set(...bearer(who.auth.accessToken))
        .set('Idempotency-Key', randomUUID())
        .send(body);
    return {
      post: (url: string, body: object) => send('post', url, body),
      put: (url: string, body: object) => send('put', url, body),
    };
  };

  const staff = async (role: 'SUPERVISOR' | 'SELLER' | 'LIVREUR'): Promise<Person> => {
    const phone = newPhone();
    const { user } = (
      await as(owner)
        .post('/users/invite', {
          fullName: `${role} ${++seq}`,
          phone,
          role,
          mode: 'PASSWORD',
          password: 'Temporary1!',
        })
        .expect(201)
    ).body as InviteResultDto;
    const auth = (
      await t
        .http()
        .post('/auth/login')
        .set('X-Forwarded-For', `10.48.0.${seq}`)
        .set('X-Client-Type', 'native')
        .send({ identifier: phone, password: 'Temporary1!' })
        .expect(200)
    ).body as AuthResponse;
    await as({ auth })
      .post('/auth/password', { currentPassword: 'Temporary1!', newPassword: PASSWORD })
      .expect(200);
    return { auth, user, phone };
  };

  const setRights = (by: { auth: { accessToken: string } }, who: Person, grants: Permission[]) =>
    as(by).put(`/users/${who.user.id}/permissions`, { grants, revokes: [] });

  const rename = (who: Person, fullName: string) =>
    as(sup).put(`/users/${who.user.id}`, { fullName, phone: who.phone, role: who.user.role });

  const refusal = (res: { body: unknown }) => res.body as ApiError;

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerTenant(t, 'Droits chargement');
    await withMobileApp(t, owner);
    sup = await staff('SUPERVISOR');
    vendeur = await staff('SELLER');
    livreur = await staff('LIVREUR');
    await setRights(owner, sup, [Permission.USERS_MANAGE, Permission.USERS_VIEW]).expect(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('a supervisor with USERS_MANAGE still edits a vendeur and a livreur', async () => {
    for (const who of [vendeur, livreur]) {
      expect(who.user.permissions).toContain(Permission.LOAD_REQUEST);
      const res = await rename(who, `Renommé ${who.user.role}`).expect(200);
      expect((res.body as UserDto).fullName).toBe(`Renommé ${who.user.role}`);
      await as(sup)
        .post(`/users/${who.user.id}/reset-password`, { mode: 'PASSWORD', password: PASSWORD })
        .expect(200);
    }
  });

  it('is still refused for a user holding another right the supervisor lacks', async () => {
    for (const other of [Permission.STOCK_TRANSFER, Permission.SALARY_VIEW]) {
      await setRights(owner, vendeur, [other]).expect(200);
      const res = await rename(vendeur, 'Refusé').expect(403);
      expect(refusal(res)).toMatchObject({
        code: ErrorCode.ACCESS_ABOVE_GRANTER,
        details: { rule: 'account_not_below' },
      });
    }
    await setRights(owner, vendeur, []).expect(200);
    await rename(vendeur, 'Vendeur').expect(200);
  });

  it('cannot grant LOAD_REQUEST, which the supervisor lacks', async () => {
    const res = await setRights(sup, livreur, [Permission.LOAD_REQUEST]).expect(403);
    expect(refusal(res)).toMatchObject({
      code: ErrorCode.ACCESS_ABOVE_GRANTER,
      details: { permissions: [Permission.LOAD_REQUEST] },
    });
  });
});
