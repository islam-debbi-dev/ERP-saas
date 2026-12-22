import 'package:decimal/decimal.dart';

import '../../features/sales/logic/basket.dart';
import '../network/api_error.dart';

/// What the phone checks itself before it gives a bon without the API's answer: the
/// refusals the vendeur can still act on, while the client is in front of him.
class OfflineRules {
  const OfflineRules();

  /// The reason a sale may not be issued, or null.
  Future<ApiError?> whyNotSale({
    required String? clientId,
    required List<BasketLine> lines,
    required Decimal ttc,
    required Decimal paid,
    required bool hasPosition,
  }) async {
    if (clientId == null && paid < ttc) {
      return _refusal('CLIENT_REQUIRED_FOR_CREDIT');
    }
    return whyNotPosition(hasPosition: hasPosition);
  }

  /// The reason an operation may not be issued from here, or null.
  Future<ApiError?> whyNotPosition({required bool hasPosition}) async => null;

  static ApiError _refusal(String code) =>
      ApiError(kind: ApiErrorKind.server, code: code, apiCode: false);
}
