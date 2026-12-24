import 'package:flutter/widgets.dart';

import '../localization/tr.dart';
import 'api_error.dart';

/// Which API error codes the app translates itself, and how a failure turns
/// into text. Codes come from `packages/shared/src/errors.ts`; the strings are
/// the web's (`apps/web/src/messages/*.json` → `errors`) so both say the same.
class ErrorMessages {
  ErrorMessages._();

  /// Codes a field screen can meet, each with an `errors.<CODE>` string in
  /// ar / fr / en. Any other code shows the API's message.
  static const translatedCodes = <String>{
    'VALIDATION_FAILED',
    'INTERNAL_ERROR',
    'PAYLOAD_TOO_LARGE',
    'NOT_FOUND',
    'CONFLICT',
    'FORBIDDEN',
    'TOO_MANY_REQUESTS',
    'DB_UNAVAILABLE',
    'SERVER_BUSY',
    'UNAUTHENTICATED',
    'INVALID_CREDENTIALS',
    'TOKEN_EXPIRED',
    'INVALID_TOKEN',
    'SESSION_REVOKED',
    'SESSION_EXPIRED',
    'REFRESH_TOKEN_REUSED',
    'ACCOUNT_LOCKED',
    'PASSWORD_CHANGE_REQUIRED',
    'USER_DEACTIVATED',
    'IDEMPOTENCY_KEY_REUSED',
    'IDEMPOTENCY_REQUEST_IN_PROGRESS',
    'STOCK_INSUFFICIENT',
    'CREDIT_LIMIT_EXCEEDED',
    'CLIENT_REQUIRED_FOR_CREDIT',
    'PRICE_OVERRIDE_FORBIDDEN',
    'PRICE_MISSING',
    'SUBSCRIPTION_SUSPENDED',
    'PLAN_LIMIT_REACHED',
    'FEATURE_NOT_IN_PLAN',
    'MOBILE_SELLER_LIMIT',
    'SELLER_HAS_NO_VEHICLE',
    'SESSION_OPEN_ON_VEHICLE',
    'CASH_AFTER_CLOSING',
    'SESSION_ALREADY_CLOSED',
    'SESSION_NOT_CLOSED',
    'VEHICLE_ALREADY_ASSIGNED',
    'SELLER_NOT_ALLOWED',
    'WAREHOUSE_NOT_FOUND',
    'WAREHOUSE_INVALID',
    'ORDER_NOT_FOUND',
    'GEO_REQUEST_NOT_PENDING',
    'ORDER_NOT_CONFIRMED',
    'ORDER_ALREADY_DELIVERED',
    'ORDER_DELIVERY_QTY_INVALID',
    'ORDER_NOT_DRAFT',
    'ORDER_EMPTY',
    'SALE_EMPTY',
    // Phase 45: the date and cancel rules of a sale.
    'BACKDATE_REASON_REQUIRED',
    'DOCUMENT_DATE_NOT_ALLOWED',
    'SALE_CANCEL_DAY_PASSED',
    'GEO_NOTE_REQUIRED',
    'GEO_TOO_FAR',
    'GEO_MOCKED',
    'GEO_POSITION_REQUIRED',
    'GEO_CHANGE_NEEDS_APPROVAL',
    'TRANSFER_NOT_DRAFT',
    'TRANSFER_NOT_VALIDATED',
    'TRANSFER_EMPTY',
    'LOAD_REQUEST_NO_TRUCK',
    'LOAD_REQUEST_ALREADY_OPEN',
    'LOAD_REQUEST_NOT_PENDING',
    'LOAD_REQUEST_CHANGED',
    'LOAD_REQUEST_EMPTY',
    'PRODUCT_NOT_IN_WAREHOUSE',
    'INVENTORY_CLOSED',
    'PROMO_OVERRIDE_FORBIDDEN',
    'CLIENT_CODE_TAKEN',
    'COMMUNE_UNKNOWN',
    'COMMUNE_WILAYA_MISMATCH',
    'COMMUNE_UNDER_REVIEW',
    'PHONE_ALREADY_USED',
    'AI_QUOTA_EXCEEDED',
    'AI_RATE_LIMITED',
    'AI_DAILY_LIMIT',
    'AI_NOT_CONFIGURED',
    'AI_UNAVAILABLE',
    'AI_INVALID_KEY',
    'AI_MODEL_NOT_FOUND',
    // The superviseur's actions (phase 40g task 05).
    'ROUTE_DAY_PAST',
    'ROUTE_STOPS_CHANGED',
    'ROUTE_NOT_ON_DAY',
    'ROUTE_DAY_NOT_PLANNED',
    'ROUTE_DAY_ALREADY_PLANNED',
    'ROUTE_NOT_FOUND',
    'CLIENT_OUT_OF_ZONE',
    'TARGETS_CHANGED',
    'ZONE_OUTSIDE_SCOPE',
    // Phase 47: the offline mode (the last four are decided by the phone).
    'OFFLINE_NOT_ALLOWED',
    'OFFLINE_REF_REUSED',
    'OFFLINE_TOTAL_MISMATCH',
    'OFFLINE_PRICE_CHANGED',
    'OFFLINE_UNSENT_TOO_OLD',
    'OFFLINE_CLOCK_BACK',
    'OFFLINE_DAY_MISSING',
    'OFFLINE_PARENT_REFUSED',
  };

  /// The i18n key for [error], or null when the API's message must be shown.
  static String? keyFor(ApiError error) {
    switch (error.kind) {
      case ApiErrorKind.offline:
        return 'errors.offline';
      case ApiErrorKind.network:
        return 'errors.network';
      case ApiErrorKind.timeout:
        return 'errors.timeout';
      case ApiErrorKind.cancelled:
        return 'errors.cancelled';
      case ApiErrorKind.unknown:
        return 'errors.unknown';
      case ApiErrorKind.server:
        if (translatedCodes.contains(error.code)) return 'errors.${error.code}';
        return error.message.isEmpty ? 'errors.unknown' : null;
    }
  }
}

/// The text to show for a failed request: the translated message for a known
/// code, else the API's own message.
String apiErrorText(BuildContext context, ApiError error) {
  final key = ErrorMessages.keyFor(error);
  return key == null ? error.message : context.tr(key);
}
