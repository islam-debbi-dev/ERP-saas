/**
 * Every error code the API can return in `{ code, message, details? }`.
 * The web maps them to French messages in its messages file.
 */
export const ErrorCode = {
  // Generic
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  FORBIDDEN: 'FORBIDDEN',
  /** /auth/refresh called by a page of another site. */
  ORIGIN_NOT_ALLOWED: 'ORIGIN_NOT_ALLOWED',
  /** Company sign-up is closed: the access code (SIGNUP_CODE) is missing or wrong. */
  SIGNUP_CODE_INVALID: 'SIGNUP_CODE_INVALID',
  UNSUPPORTED_CONTENT_TYPE: 'UNSUPPORTED_CONTENT_TYPE',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  DB_UNAVAILABLE: 'DB_UNAVAILABLE',
  /** A transaction expired or never started: nothing was written (503, retry later). */
  SERVER_BUSY: 'SERVER_BUSY',
  // Auth
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  SESSION_REVOKED: 'SESSION_REVOKED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  REFRESH_TOKEN_REUSED: 'REFRESH_TOKEN_REUSED',
  EMAIL_ALREADY_USED: 'EMAIL_ALREADY_USED',
  PHONE_ALREADY_USED: 'PHONE_ALREADY_USED',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  INVITATION_INVALID: 'INVITATION_INVALID',
  // Users
  LAST_OWNER: 'LAST_OWNER',
  USER_DEACTIVATED: 'USER_DEACTIVATED',
  // Tenancy
  TENANT_CONTEXT_MISSING: 'TENANT_CONTEXT_MISSING',
  // Idempotency
  IDEMPOTENCY_KEY_REQUIRED: 'IDEMPOTENCY_KEY_REQUIRED',
  IDEMPOTENCY_KEY_REUSED: 'IDEMPOTENCY_KEY_REUSED',
  IDEMPOTENCY_REQUEST_IN_PROGRESS: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
  // Catalog
  PRODUCT_NOT_FOUND: 'PRODUCT_NOT_FOUND',
  PRODUCT_MODIFIED: 'PRODUCT_MODIFIED',
  REFERENCE_ALREADY_USED: 'REFERENCE_ALREADY_USED',
  BARCODE_ALREADY_USED: 'BARCODE_ALREADY_USED',
  INVALID_PRODUCT_UNITS: 'INVALID_PRODUCT_UNITS',
  CATEGORY_NAME_TAKEN: 'CATEGORY_NAME_TAKEN',
  BRAND_NAME_TAKEN: 'BRAND_NAME_TAKEN',
  CATEGORY_TOO_DEEP: 'CATEGORY_TOO_DEEP',
  CATEGORY_NOT_EMPTY: 'CATEGORY_NOT_EMPTY',
  // Stock
  STOCK_INSUFFICIENT: 'STOCK_INSUFFICIENT',
  OPENING_ALREADY_SET: 'OPENING_ALREADY_SET',
  INVENTORY_CLOSED: 'INVENTORY_CLOSED',
  PRODUCT_ARCHIVED: 'PRODUCT_ARCHIVED',
  // Purchases
  PURCHASE_NOT_DRAFT: 'PURCHASE_NOT_DRAFT',
  PURCHASE_NOT_VALIDATED: 'PURCHASE_NOT_VALIDATED',
  PURCHASE_EMPTY: 'PURCHASE_EMPTY',
  PURCHASE_MODIFIED: 'PURCHASE_MODIFIED',
  RETURN_EXCEEDS_RECEIVED: 'RETURN_EXCEEDS_RECEIVED',
  // Supplier accounts (phase 21)
  SUPPLIER_CODE_TAKEN: 'SUPPLIER_CODE_TAKEN',
  SUPPLIER_OPENING_ALREADY_SET: 'SUPPLIER_OPENING_ALREADY_SET',
  SUPPLIER_PAYMENT_NOT_VALID: 'SUPPLIER_PAYMENT_NOT_VALID',
  // Importateur (phase 22)
  IMPORT_FILE_NOT_OPEN: 'IMPORT_FILE_NOT_OPEN',
  IMPORT_FILE_NOT_CLOSED: 'IMPORT_FILE_NOT_CLOSED',
  IMPORT_FILE_EMPTY: 'IMPORT_FILE_EMPTY',
  /** The BR belongs to a dossier: it moves with it (no detach once validated, no cancel once closed). */
  PURCHASE_IN_IMPORT_FILE: 'PURCHASE_IN_IMPORT_FILE',
  /** A BR, a payment or a cost must be in its supplier's currency. */
  CURRENCY_MISMATCH: 'CURRENCY_MISMATCH',
  /** The supplier already has entries: its currency cannot change. */
  SUPPLIER_CURRENCY_LOCKED: 'SUPPLIER_CURRENCY_LOCKED',
  /** Allocation by weight / volume needs it on every product of the dossier. */
  ALLOCATION_BASIS_MISSING: 'ALLOCATION_BASIS_MISSING',
  MANUAL_SPLIT_INVALID: 'MANUAL_SPLIT_INVALID',
  IMPORT_COST_NOT_ACTIVE: 'IMPORT_COST_NOT_ACTIVE',
  // Share links (phase 21): unknown, expired and revoked look the same.
  SHARE_LINK_INVALID: 'SHARE_LINK_INVALID',
  // Clients
  CLIENT_CODE_TAKEN: 'CLIENT_CODE_TAKEN',
  CLIENT_MODIFIED: 'CLIENT_MODIFIED',
  CLIENT_OPENING_ALREADY_SET: 'CLIENT_OPENING_ALREADY_SET',
  CREDIT_LIMIT_EXCEEDED: 'CREDIT_LIMIT_EXCEEDED',
  // Sales
  // A validated document is locked in the database (phase 45).
  DOCUMENT_LOCKED: 'DOCUMENT_LOCKED',
  // Date and cancel rules of a sale (phase 45, F2).
  BACKDATE_REASON_REQUIRED: 'BACKDATE_REASON_REQUIRED',
  DOCUMENT_DATE_NOT_ALLOWED: 'DOCUMENT_DATE_NOT_ALLOWED',
  SALE_CANCEL_DAY_PASSED: 'SALE_CANCEL_DAY_PASSED',
  SALE_NOT_DRAFT: 'SALE_NOT_DRAFT',
  SALE_NOT_VALIDATED: 'SALE_NOT_VALIDATED',
  SALE_EMPTY: 'SALE_EMPTY',
  SALE_MODIFIED: 'SALE_MODIFIED',
  SALE_INVOICED: 'SALE_INVOICED',
  INVOICE_SOURCES_INVALID: 'INVOICE_SOURCES_INVALID',
  CLIENT_REQUIRED_FOR_CREDIT: 'CLIENT_REQUIRED_FOR_CREDIT',
  PRICE_OVERRIDE_FORBIDDEN: 'PRICE_OVERRIDE_FORBIDDEN',
  PRICE_MISSING: 'PRICE_MISSING',
  RETURN_EXCEEDS_SOLD: 'RETURN_EXCEEDS_SOLD',
  // Versements
  PAYMENT_NOT_VALID: 'PAYMENT_NOT_VALID',
  PAYMENT_NOT_CHEQUE: 'PAYMENT_NOT_CHEQUE',
  PAYMENT_LINKED_TO_SALE: 'PAYMENT_LINKED_TO_SALE',
  ALLOCATION_INVALID: 'ALLOCATION_INVALID',
  // Imports
  IMPORT_FILE_INVALID: 'IMPORT_FILE_INVALID',
  IMPORT_FILE_TOO_LARGE: 'IMPORT_FILE_TOO_LARGE',
  IMPORT_TOO_MANY_ROWS: 'IMPORT_TOO_MANY_ROWS',
  IMPORT_HAS_ERRORS: 'IMPORT_HAS_ERRORS',
  IMPORT_NOT_PENDING: 'IMPORT_NOT_PENDING',
  // Subscription & super-admin
  SUBSCRIPTION_SUSPENDED: 'SUBSCRIPTION_SUSPENDED',
  IMPERSONATION_READ_ONLY: 'IMPERSONATION_READ_ONLY',
  PLAN_LIMIT_REACHED: 'PLAN_LIMIT_REACHED',
  /** A bought quantity is below what the package includes (phase 38). */
  PACKAGE_QUANTITY_INVALID: 'PACKAGE_QUANTITY_INVALID',
  FEATURE_NOT_IN_PLAN: 'FEATURE_NOT_IN_PLAN',
  /** A phone login would exceed the plan's maxMobileSellers (phase 39, A1). */
  MOBILE_SELLER_LIMIT: 'MOBILE_SELLER_LIMIT',
  ADMIN_TOTP_INVALID: 'ADMIN_TOTP_INVALID',
  // Sales force (phase 14)
  MANAGER_CYCLE: 'MANAGER_CYCLE',
  SELLER_NOT_ALLOWED: 'SELLER_NOT_ALLOWED',
  /** Only a pré-vendeur has a linked delivery truck (phase 40d). */
  NOT_A_PREVENDEUR: 'NOT_A_PREVENDEUR',
  SECTOR_NAME_TAKEN: 'SECTOR_NAME_TAKEN',
  /** Locations (phase 40a). */
  COMMUNE_UNKNOWN: 'COMMUNE_UNKNOWN',
  /** The commune is not in the wilaya sent with it. */
  COMMUNE_WILAYA_MISMATCH: 'COMMUNE_WILAYA_MISMATCH',
  /** A commune of wilayas 59 to 69, until the owner approves the review list. */
  COMMUNE_UNDER_REVIEW: 'COMMUNE_UNDER_REVIEW',
  /** Two live zones of the same kind would share a commune; details name the other zone. */
  ZONE_COMMUNE_TAKEN: 'ZONE_COMMUNE_TAKEN',
  /** A city zone has a commune its parent area does not cover. */
  ZONE_NOT_INSIDE_AREA: 'ZONE_NOT_INSIDE_AREA',
  /** A commune outside the caller's own zones. */
  ZONE_OUTSIDE_SCOPE: 'ZONE_OUTSIDE_SCOPE',
  /** The zone still has city zones or sellers assigned to it. */
  ZONE_IN_USE: 'ZONE_IN_USE',
  /** This role cannot report to that manager (a chef de zone reports to the office). */
  MANAGER_ROLE_NOT_ALLOWED: 'MANAGER_ROLE_NOT_ALLOWED',
  /** The user already holds another post of this kind (phase 41a); details name it. */
  POST_ALREADY_HELD: 'POST_ALREADY_HELD',
  // Warehouses (phase 15)
  WAREHOUSE_NOT_FOUND: 'WAREHOUSE_NOT_FOUND',
  WAREHOUSE_NAME_TAKEN: 'WAREHOUSE_NAME_TAKEN',
  WAREHOUSE_NOT_EMPTY: 'WAREHOUSE_NOT_EMPTY',
  WAREHOUSE_INVALID: 'WAREHOUSE_INVALID',
  VEHICLE_ALREADY_ASSIGNED: 'VEHICLE_ALREADY_ASSIGNED',
  TRANSFER_NOT_DRAFT: 'TRANSFER_NOT_DRAFT',
  TRANSFER_NOT_VALIDATED: 'TRANSFER_NOT_VALIDATED',
  TRANSFER_EMPTY: 'TRANSFER_EMPTY',
  // Loading requests (phase 48)
  /** The caller drives no truck, so there is nothing to ask goods for. */
  LOAD_REQUEST_NO_TRUCK: 'LOAD_REQUEST_NO_TRUCK',
  /** The truck already has a pending request; details name it. */
  LOAD_REQUEST_ALREADY_OPEN: 'LOAD_REQUEST_ALREADY_OPEN',
  /** Already accepted, refused or cancelled. */
  LOAD_REQUEST_NOT_PENDING: 'LOAD_REQUEST_NOT_PENDING',
  /** Edited since the version the caller read. */
  LOAD_REQUEST_CHANGED: 'LOAD_REQUEST_CHANGED',
  /** Every accepted quantity is 0: refuse instead. */
  LOAD_REQUEST_EMPTY: 'LOAD_REQUEST_EMPTY',
  // Dépôts as business units (phase 24)
  PRODUCT_NOT_IN_WAREHOUSE: 'PRODUCT_NOT_IN_WAREHOUSE',
  ACCESS_ABOVE_GRANTER: 'ACCESS_ABOVE_GRANTER',
  WAREHOUSE_ACCESS_INVALID: 'WAREHOUSE_ACCESS_INVALID',
  // Distribution par véhicule (phase 36)
  VEHICLE_TYPE_NOT_FOUND: 'VEHICLE_TYPE_NOT_FOUND',
  /** A live truck still has this type. */
  VEHICLE_TYPE_IN_USE: 'VEHICLE_TYPE_IN_USE',
  /** Another live dépôt, truck or vehicle type of the company has this code. */
  VEHICLE_CODE_TAKEN: 'VEHICLE_CODE_TAKEN',
  /** Type, wilaya, plate and capacity belong to trucks only. */
  VEHICLE_FIELDS_ON_DEPOT: 'VEHICLE_FIELDS_ON_DEPOT',
  /** The driver's day on this truck is still open: close it first. */
  SESSION_OPEN_ON_VEHICLE: 'SESSION_OPEN_ON_VEHICLE',
  /** The driver collected cash after his last clôture: count it (adjust the clôture) first. */
  CASH_AFTER_CLOSING: 'CASH_AFTER_CLOSING',
  /** A tournée is planned for a vehicle or for a seller. */
  ROUTE_NEEDS_OWNER: 'ROUTE_NEEDS_OWNER',
  SELLER_HAS_NO_VEHICLE: 'SELLER_HAS_NO_VEHICLE',
  // Tournées, commandes, clôture (phase 16)
  ROUTE_NOT_FOUND: 'ROUTE_NOT_FOUND',
  /** The stops changed since the list this save started from was read (phase 35). */
  ROUTE_STOPS_CHANGED: 'ROUTE_STOPS_CHANGED',
  // Dated routes (phase 40c)
  /** Under BY_ZONE, a client outside the zone of whoever does the route. */
  CLIENT_OUT_OF_ZONE: 'CLIENT_OUT_OF_ZONE',
  /** The plan of a past day is read-only. */
  ROUTE_DAY_PAST: 'ROUTE_DAY_PAST',
  /** The route does not run on that date, so the day cannot be edited. */
  ROUTE_NOT_ON_DAY: 'ROUTE_NOT_ON_DAY',
  /** A client cannot be taken off a day he is not planned on. */
  ROUTE_DAY_NOT_PLANNED: 'ROUTE_DAY_NOT_PLANNED',
  /** A client already planned that day cannot be added again. */
  ROUTE_DAY_ALREADY_PLANNED: 'ROUTE_DAY_ALREADY_PLANNED',
  VISIT_INVALID: 'VISIT_INVALID',
  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
  ORDER_NOT_DRAFT: 'ORDER_NOT_DRAFT',
  ORDER_NOT_CONFIRMED: 'ORDER_NOT_CONFIRMED',
  ORDER_ALREADY_DELIVERED: 'ORDER_ALREADY_DELIVERED',
  ORDER_EMPTY: 'ORDER_EMPTY',
  ORDER_DELIVERY_QTY_INVALID: 'ORDER_DELIVERY_QTY_INVALID',
  SESSION_ALREADY_CLOSED: 'SESSION_ALREADY_CLOSED',
  SESSION_NOT_CLOSED: 'SESSION_NOT_CLOSED',
  // Géolocalisation (phase 17)
  GEO_NOTE_REQUIRED: 'GEO_NOTE_REQUIRED',
  GEO_TOO_FAR: 'GEO_TOO_FAR',
  GEO_MOCKED: 'GEO_MOCKED',
  /** The tenant requires a position and the request has none (refused permission or no signal). */
  GEO_POSITION_REQUIRED: 'GEO_POSITION_REQUIRED',
  GEO_CHANGE_NEEDS_APPROVAL: 'GEO_CHANGE_NEEDS_APPROVAL',
  GEO_REQUEST_NOT_PENDING: 'GEO_REQUEST_NOT_PENDING',
  // Objectifs & primes (phase 18)
  /** The period's bonuses are approved: its figures (seller, targets) are frozen. */
  PERIOD_APPROVED: 'PERIOD_APPROVED',
  /** Someone else saved the same targets at the same moment (phase 40e): reload and retry. */
  TARGETS_CHANGED: 'TARGETS_CHANGED',
  INCENTIVE_PLAN_NOT_DRAFT: 'INCENTIVE_PLAN_NOT_DRAFT',
  INCENTIVE_PLAN_NOT_ACTIVE: 'INCENTIVE_PLAN_NOT_ACTIVE',
  INCENTIVE_PLAN_EMPTY: 'INCENTIVE_PLAN_EMPTY',
  INCENTIVE_RUN_APPROVED: 'INCENTIVE_RUN_APPROVED',
  INCENTIVE_RUN_NOT_PREVIEW: 'INCENTIVE_RUN_NOT_PREVIEW',
  INCENTIVE_RUN_NOT_APPROVED: 'INCENTIVE_RUN_NOT_APPROVED',
  // Promotions & emballages (phase 20)
  /** Changing free units or a promotion's remise needs PROMO_OVERRIDE. */
  PROMO_OVERRIDE_FORBIDDEN: 'PROMO_OVERRIDE_FORBIDDEN',
  PROMOTION_INVALID: 'PROMOTION_INVALID',
  /** Free lines follow their paid line: they are never returned or delivered on their own. */
  FREE_LINE_NOT_EDITABLE: 'FREE_LINE_NOT_EDITABLE',
  PACKAGING_OPENING_ALREADY_SET: 'PACKAGING_OPENING_ALREADY_SET',
  PACKAGING_TYPE_NAME_TAKEN: 'PACKAGING_TYPE_NAME_TAKEN',
  // Dépenses and rent (phase 25)
  /** Unknown, archived or out of reach: it does not exist for this user. */
  CASH_ACCOUNT_NOT_FOUND: 'CASH_ACCOUNT_NOT_FOUND',
  CASH_ACCOUNT_NAME_TAKEN: 'CASH_ACCOUNT_NAME_TAKEN',
  /** Only an empty account that is not a default can be archived. */
  CASH_ACCOUNT_NOT_EMPTY: 'CASH_ACCOUNT_NOT_EMPTY',
  CASH_ACCOUNT_IS_DEFAULT: 'CASH_ACCOUNT_IS_DEFAULT',
  CASH_ACCOUNT_NOT_CAISSE: 'CASH_ACCOUNT_NOT_CAISSE',
  CASH_ACCOUNT_MODIFIED: 'CASH_ACCOUNT_MODIFIED',
  CASH_OPENING_ALREADY_SET: 'CASH_OPENING_ALREADY_SET',
  /** A transfer takes more than the account holds. */
  CASH_INSUFFICIENT: 'CASH_INSUFFICIENT',
  CASH_TRANSFER_NOT_VALID: 'CASH_TRANSFER_NOT_VALID',
  /** A règlement made at reception is cancelled with its BR. */
  SUPPLIER_PAYMENT_LINKED_TO_PURCHASE: 'SUPPLIER_PAYMENT_LINKED_TO_PURCHASE',
  EXPENSE_NOT_VALID: 'EXPENSE_NOT_VALID',
  EXPENSE_CATEGORY_NAME_TAKEN: 'EXPENSE_CATEGORY_NAME_TAKEN',
  /** The Loyer category is used by rent payments: it is never archived. */
  EXPENSE_CATEGORY_PROTECTED: 'EXPENSE_CATEGORY_PROTECTED',
  /** A contract with a payment is never edited: close it and open a new one. */
  RENT_CONTRACT_LOCKED: 'RENT_CONTRACT_LOCKED',
  RENT_CONTRACT_CLOSED: 'RENT_CONTRACT_CLOSED',
  /** A rent payment covers whole periods of its contract, inside it. */
  RENT_PERIOD_INVALID: 'RENT_PERIOD_INVALID',
  // DRH (phase 31)
  /** This account is already linked to another employee. */
  EMPLOYEE_USER_TAKEN: 'EMPLOYEE_USER_TAKEN',
  /** The signed-in user has no employee file. */
  EMPLOYEE_NOT_LINKED: 'EMPLOYEE_NOT_LINKED',
  /** The day is outside the employee's hire and exit dates. */
  EMPLOYEE_NOT_EMPLOYED: 'EMPLOYEE_NOT_EMPLOYED',
  /** The day already has a status: replacing it is a correction. */
  ATTENDANCE_ALREADY_MARKED: 'ATTENDANCE_ALREADY_MARKED',
  ATTENDANCE_FUTURE_DAY: 'ATTENDANCE_FUTURE_DAY',
  /** Some days of the month have no status: the run cannot be approved. */
  PAYROLL_UNMARKED_DAYS: 'PAYROLL_UNMARKED_DAYS',
  /** An employee of the run has no salary on the month's last day. */
  PAYROLL_NO_SALARY: 'PAYROLL_NO_SALARY',
  /** What was left after the retenues is below zero. */
  PAYROLL_NEGATIVE_NET: 'PAYROLL_NEGATIVE_NET',
  /** The figures moved since the owner read them: he must look again before approving. */
  PAYROLL_STALE: 'PAYROLL_STALE',
  /** A live run already covers this month (or part of it). */
  PAYROLL_RUN_EXISTS: 'PAYROLL_RUN_EXISTS',
  /** The action needs a run in another status. */
  PAYROLL_RUN_STATUS: 'PAYROLL_RUN_STATUS',
  /** A run with salaries paid cannot be cancelled: use a régularisation. */
  PAYROLL_ALREADY_PAID: 'PAYROLL_ALREADY_PAID',
  /** More than what remains to pay this employee on this run. */
  PAYROLL_OVERPAYMENT: 'PAYROLL_OVERPAYMENT',
  /** No rate set covers this month. */
  PAYROLL_NO_RATE_SET: 'PAYROLL_NO_RATE_SET',
  /** The owner has neither his own rates nor accepted the platform's for this run. */
  PAYROLL_RATES_NOT_CONFIRMED: 'PAYROLL_RATES_NOT_CONFIRMED',
  /** Self check-in is off for this company. */
  SELF_CHECK_IN_DISABLED: 'SELF_CHECK_IN_DISABLED',
  /** Check-out without a check-in, or a second check-in. */
  CHECK_IN_STATE_INVALID: 'CHECK_IN_STATE_INVALID',
  /** This employee already has a solde initial: correct it with an ADJUST. */
  LEAVE_OPENING_EXISTS: 'LEAVE_OPENING_EXISTS',
  LEAVE_NOT_PENDING: 'LEAVE_NOT_PENDING',
  LEAVE_NOT_APPROVED: 'LEAVE_NOT_APPROVED',
  /** The dates overlap another pending or approved leave. */
  LEAVE_OVERLAP: 'LEAVE_OVERLAP',
  /** The range has no working day: nothing to take. */
  LEAVE_NO_WORKING_DAY: 'LEAVE_NO_WORKING_DAY',
  PUBLIC_HOLIDAY_TAKEN: 'PUBLIC_HOLIDAY_TAKEN',
  // Assistant (phase 30)
  /** No provider applies to this company, or the assistant is switched off. */
  AI_NOT_CONFIGURED: 'AI_NOT_CONFIGURED',
  /** The provider failed. Its own message never reaches the user. */
  AI_UNAVAILABLE: 'AI_UNAVAILABLE',
  AI_INVALID_KEY: 'AI_INVALID_KEY',
  AI_MODEL_NOT_FOUND: 'AI_MODEL_NOT_FOUND',
  AI_RATE_LIMITED: 'AI_RATE_LIMITED',
  /** The company used its questions of the month; details carry the reset date. */
  AI_QUOTA_EXCEEDED: 'AI_QUOTA_EXCEEDED',
  /** This user asked his 100 questions of the day. */
  AI_DAILY_LIMIT: 'AI_DAILY_LIMIT',
  /** SaaS mode: the super-admin has not allowed this company to use its own key. */
  AI_TENANT_KEY_NOT_ALLOWED: 'AI_TENANT_KEY_NOT_ALLOWED',
  /** A new provider or base URL needs the key entered again; a first save needs one too. */
  AI_KEY_REQUIRED: 'AI_KEY_REQUIRED',
  /** SaaS mode: a company's base URL must be https and must not reach a private address. */
  AI_BASE_URL_NOT_ALLOWED: 'AI_BASE_URL_NOT_ALLOWED',
  /** SECRETS_ENCRYPTION_KEY is missing or wrong on the server. */
  SECRETS_KEY_UNAVAILABLE: 'SECRETS_KEY_UNAVAILABLE',
  /** Statistics (phase 37): the view cannot apply this filter; details name it. */
  STATS_FILTER_NOT_APPLICABLE: 'STATS_FILTER_NOT_APPLICABLE',
  /** A client segment with this code already exists. */
  CLIENT_SEGMENT_CODE_TAKEN: 'CLIENT_SEGMENT_CODE_TAKEN',
  /** This day is already a holiday of the company (phase 40e). */
  HOLIDAY_DATE_TAKEN: 'HOLIDAY_DATE_TAKEN',
  /** The work calendar has no working day in the year ahead: no delivery date can be found. */
  CALENDAR_NO_WORKING_DAY: 'CALENDAR_NO_WORKING_DAY',
  /** The product's caisse unit is not one of its live units (phase 40e). */
  STATS_UNIT_NOT_ON_PRODUCT: 'STATS_UNIT_NOT_ON_PRODUCT',
  /** Too many statistics requests at once: this one waited too long (503, retry later). */
  STATS_BUSY: 'STATS_BUSY',
  /** A fiscal verification run ended on an error (stored on the run, never an HTTP answer). */
  FISCAL_VERIFY_FAILED: 'FISCAL_VERIFY_FAILED',
  /** The period of a fiscal export: real dates, from before to, at most 13 months. */
  FISCAL_EXPORT_PERIOD_INVALID: 'FISCAL_EXPORT_PERIOD_INVALID',
  /** Another fiscal export of this company is running. */
  FISCAL_EXPORT_BUSY: 'FISCAL_EXPORT_BUSY',
  /** The object store of the fiscal archives cannot be read (503, retry later). */
  FISCAL_ARCHIVE_UNAVAILABLE: 'FISCAL_ARCHIVE_UNAVAILABLE',
  /** Partners (phase 46). */
  PARTNER_NOT_FOUND: 'PARTNER_NOT_FOUND',
  PARTNER_SUSPENDED: 'PARTNER_SUSPENDED',
  /** The partner holds too much money or has held it too long: he must hand it over first. */
  PARTNER_SETTLEMENT_BLOCKED: 'PARTNER_SETTLEMENT_BLOCKED',
  PARTNER_FIELD_FORBIDDEN: 'PARTNER_FIELD_FORBIDDEN',
  PARTNER_HOLD_OPEN: 'PARTNER_HOLD_OPEN',
  /** This subscription payment was already cancelled. */
  PAYMENT_ALREADY_CANCELLED: 'PAYMENT_ALREADY_CANCELLED',
  /** Only the latest renewal (or a prorata) can be cancelled. */
  PAYMENT_CANCEL_NOT_LATEST: 'PAYMENT_CANCEL_NOT_LATEST',
  /** Offline operations (phase 47): only the app of a field user, in a company that uses them. */
  OFFLINE_NOT_ALLOWED: 'OFFLINE_NOT_ALLOWED',
  /** This HL reference was already recorded with other contents. */
  OFFLINE_REF_REUSED: 'OFFLINE_REF_REUSED',
  /** The total of the bon is not the total of its own lines. */
  OFFLINE_TOTAL_MISMATCH: 'OFFLINE_TOTAL_MISMATCH',
  /** Prices changed since the phone's data, and the bon was not given yet: price it again. */
  OFFLINE_PRICE_CHANGED: 'OFFLINE_PRICE_CHANGED',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Shape of every error body returned by the API. */
export interface ApiError {
  code: ErrorCode;
  message: string;
  details?: unknown;
  /** Same id as the request's log lines (and the X-Request-Id header). */
  requestId?: string;
}

/** Header carrying the idempotency key on POSTs with money or stock effects. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';
/** Header native clients (Flutter) send to receive the refresh token in the body. */
export const CLIENT_TYPE_HEADER = 'X-Client-Type';
/** Value of CLIENT_TYPE_HEADER sent by the phone app. */
export const CLIENT_TYPE_NATIVE = 'native';
