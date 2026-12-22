import { z } from 'zod';
import { Role } from '../enums';
import { ACTIVITIES, Activity, type Edition, type Feature } from '../features';
import { type Permission } from '../permissions';

export const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email());
const email = emailField;
// Argon2 has no length limit, but cap it so a huge body can't burn CPU.
export const passwordField = z.string().min(8).max(128);
const password = passwordField;

export const registerSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  fullName: z.string().trim().min(2).max(120),
  email,
  password,
  /** Picks the edition of the trial. Older clients send nothing: grossiste. */
  activity: z.enum(ACTIVITIES as [Activity, ...Activity[]]).default(Activity.GROSSISTE),
  deviceName: z.string().trim().max(100).optional(),
  /** Referral code of a partner (`/inscription?ref=CODE`). A wrong one is ignored. */
  partnerCode: z.string().trim().max(40).optional(),
  /** Access code asked when the server sets SIGNUP_CODE (sign-up closed to the public). */
  signupCode: z.string().trim().max(200).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

/**
 * Login with an email or a phone number. `email` is the field older clients send;
 * it is read as the identifier.
 */
export const loginSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254).optional(),
    email: z.string().trim().min(1).max(254).optional(),
    password: z.string().min(1).max(128),
    deviceName: z.string().trim().max(100).optional(),
  })
  .refine((v) => v.identifier !== undefined || v.email !== undefined, {
    message: 'required',
    path: ['identifier'],
  })
  .transform(({ identifier, email: legacy, ...rest }) => ({
    ...rest,
    identifier: (identifier ?? legacy ?? '').toLowerCase(),
  }));
export type LoginInput = z.infer<typeof loginSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * Native clients send the refresh token in the body; the web uses the httpOnly cookie
 * and may send no body at all.
 */
export const refreshSchema = z
  .object({
    refreshToken: z.string().min(1).max(512).optional(),
  })
  .optional();
export type RefreshInput = z.infer<typeof refreshSchema>;

/** Where a session was opened (stored on the session, phase 39 A1). */
export const SessionClientType = {
  WEB: 'WEB',
  NATIVE: 'NATIVE',
} as const;
export type SessionClientType = (typeof SessionClientType)[keyof typeof SessionClientType];

/**
 * Roles whose phone logins need the MOBILE_APP module and take a seat of the plan's
 * maxMobileSellers (phase 39 A1). The magasinier is not counted (owner's decision).
 */
export const MOBILE_SEAT_ROLES: readonly Role[] = [
  Role.SELLER,
  Role.LIVREUR,
  Role.SUPERVISOR,
  // Phase 40b: the chef de zone takes a seat like the supervisor (owner, 2026-11-28).
  Role.AREA_MANAGER,
  Role.PREVENDEUR,
];

export interface AuthUser {
  id: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: Role;
  tenantId: string;
  tenantName: string;
  /** Role defaults plus grants minus revokes (the OWNER has them all). */
  permissions: Permission[];
  /** The company's edition and its effective modules (phase 13b), read on every call. */
  edition: Edition;
  features: Feature[];
  /**
   * Dépôts this user works in (OPERATE) and whose figures he sees (OPERATE ∪ VIEW_STATS),
   * phase 24. null = all (owner, VIEW_ALL_WAREHOUSES, or MULTI_UNIT off).
   */
  warehouseIds: string[] | null;
  statsWarehouseIds: string[] | null;
  /** The user's employee file (phase 31): "Mon pointage" only shows with one. */
  employeeId: string | null;
  /** The company lets the app work without a connection (phase 47). */
  offlineModeEnabled?: boolean;
  /** Set by a temporary password: every other route answers PASSWORD_CHANGE_REQUIRED. */
  mustChangePassword: boolean;
  /** A super-admin viewing the company read-only (phase 13). */
  impersonating?: boolean;
}

export interface AuthResponse {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  user: AuthUser;
  /** Only for native clients (`X-Client-Type: native`); the web gets an httpOnly cookie. */
  refreshToken?: string;
}

export interface SessionInfo {
  id: string;
  deviceName: string | null;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}
