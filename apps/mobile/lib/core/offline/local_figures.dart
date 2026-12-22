import 'dart:convert';

import 'package:decimal/decimal.dart';

import 'day_store.dart';
import 'offline_db.dart';
import 'offline_queue.dart';

/// The downloaded figures corrected with what this phone did since: a balance, the
/// truck stock, the cash. An operation the download already contains counts once.
class LocalFigures {
  LocalFigures._(this._day, this._ops);

  final LocalDay _day;
  final List<OfflineOp> _ops;

  /// [exceptOpId] leaves out the operation being checked: it is in the queue already.
  static Future<LocalFigures> read(
    LocalDay day,
    OfflineQueue queue, {
    String? exceptOpId,
  }) async => LocalFigures._(day, [
    for (final op in await queue.recent())
      if (op.opId != exceptOpId) op,
  ]);

  static Json _body(OfflineOp op) => jsonDecode(op.body) as Json;
  static Json _display(OfflineOp op) => jsonDecode(op.display) as Json;

  static Decimal _saleDue(OfflineOp op) =>
      Decimal.parse(_display(op)['rest'] as String? ?? '0');

  Decimal balanceOf(Json client) {
    var balance = Decimal.parse(client['balance'] as String);
    for (final op in _ops) {
      if (op.clientId != client['id'] || _day.inBalances.contains(op.ref)) {
        continue;
      }
      if (op.kind == OfflineKind.sale) balance += _saleDue(op);
      if (op.kind == OfflineKind.payment) balance -= Decimal.parse(op.amount!);
    }
    return balance;
  }

  /// Base quantity by product on the truck.
  Map<String, Decimal> truckStock() {
    final truck = (_day.myDay?['vehicle'] as Json?)?['id'];
    final out = {
      for (final l in (_day.myDay?['stock'] as List<dynamic>? ?? const []))
        (l as Json)['productId'] as String: Decimal.parse(
          l['qtyBase'] as String,
        ),
    };
    for (final op in _ops) {
      if (op.kind != OfflineKind.sale || _day.inTruckStock.contains(op.ref)) {
        continue;
      }
      final body = _body(op);
      final from = body['warehouseId'];
      if (from != null && from != truck) continue;
      baseQuantities(body).forEach((id, qty) {
        out[id] = (out[id] ?? Decimal.zero) - qty;
      });
    }
    return out;
  }

  /// What a sale takes, free units included, by product in the base unit.
  static Map<String, Decimal> baseQuantities(Json saleBody) {
    final out = <String, Decimal>{};
    final lines = (saleBody['offline'] as Json)['lines'] as List<dynamic>;
    for (final l in lines.cast<Json>()) {
      final id = l['productId'] as String;
      final base =
          Decimal.parse(l['qty'] as String) *
          Decimal.parse(l['factorToBase'] as String);
      out[id] = (out[id] ?? Decimal.zero) + base;
    }
    return out;
  }

  /// Cash of this phone's operations the downloaded day does not count yet.
  ({Decimal fromSales, Decimal fromVersements}) cash() {
    var sales = Decimal.zero;
    var versements = Decimal.zero;
    for (final op in _ops) {
      if (_day.inTruckStock.contains(op.ref)) continue;
      final shown = _display(op);
      if (shown['mode'] != 'ESPECES') continue;
      if (op.kind == OfflineKind.sale) {
        sales += Decimal.parse(shown['paid'] as String? ?? '0');
      } else if (op.kind == OfflineKind.payment) {
        versements += Decimal.parse(op.amount!);
      }
    }
    return (fromSales: sales, fromVersements: versements);
  }

  /// The last document of [kind] made for [clientId] since the download.
  OfflineOp? lastOf(String kind, String clientId) {
    for (final op in _ops.reversed) {
      if (op.kind == kind &&
          op.clientId == clientId &&
          !_day.inTruckStock.contains(op.ref)) {
        return op;
      }
    }
    return null;
  }
}
