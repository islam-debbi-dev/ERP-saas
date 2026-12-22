import '../network/api_error.dart';
import '../network/money_action.dart';
import 'offline_db.dart';
import 'offline_queue.dart';

/// Where a form stands after a send through the queue.
class OfflineFormEnd<T> {
  const OfflineFormEnd({
    this.result,
    this.issued,
    this.error,
    this.doubt = MoneyDoubt.none,
  });

  /// The API's document, or the phone's own version of it when [issued].
  final T? result;
  final OfflineOp? issued;
  final ApiError? error;
  final MoneyDoubt doubt;
}

/// Turns an outcome of the queue into what a form shows.
OfflineFormEnd<T> formEnd<T>(
  OfflineOutcome outcome, {
  required T Function(Object? json) decode,
  required T Function(OfflineOp op) provisional,
}) => switch (outcome) {
  OfflineSent(:final json) => OfflineFormEnd(result: decode(json)),
  OfflineIssued(:final op) => OfflineFormEnd(
    result: provisional(op),
    issued: op,
  ),
  OfflineRefused(:final error) => OfflineFormEnd(error: error),
  OfflineUnknown(:final error) => OfflineFormEnd(
    error: error,
    doubt: MoneyDoubt.unknown,
  ),
};
