import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/helpers/money.dart';
import 'package:orvynt_starter/features/orders/data/models/order.dart';
import 'package:orvynt_starter/features/orders/ui/order_result_view.dart';

import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';

/// Phase 40g: after a commande is confirmed, the result says when and by
/// whom it will be delivered, from the OrderDto (requestedDate, livreur,
/// toAssign). The API decides both; the app only writes them.
Map<String, dynamic> confirmed({
  Map<String, dynamic>? livreur,
  Map<String, dynamic>? vehicle,
  bool toAssign = false,
  String? date = '2027-03-11',
  String status = 'CONFIRMED',
}) => {
  ...orderJson(status: status),
  'requestedDate': date,
  'livreur': livreur,
  'deliveryVehicle': vehicle,
  'toAssign': toAssign,
};

String _plain(WidgetTester tester, Key key) {
  final w = tester.widget<Text>(find.byKey(key));
  return (w.data ?? w.textSpan!.toPlainText())
      .replaceAll(Money.ltrIsolateStart, '')
      .replaceAll(Money.ltrIsolateEnd, '');
}

void main() {
  test('OrderDto decodes toAssign (false when absent)', () {
    expect(Order.fromJson(confirmed(toAssign: true)).toAssign, isTrue);
    expect(Order.fromJson(orderJson()).toAssign, isFalse);
  });

  for (final locale in ['fr', 'ar']) {
    testWidgets('with a livreur: date and name, $locale 360', (tester) async {
      final order = Order.fromJson(
        confirmed(livreur: {'id': 'l1', 'fullName': 'Samir Livreur'}),
      );
      await pumpScreen(
        tester,
        OrderResultView(order: order, onDone: () {}),
        locale: locale,
        user: prevendeur(),
      );
      final text = _plain(tester, const Key('order-delivery'));
      expect(text, contains('11/03/2027'));
      expect(text, contains('Samir Livreur'));
      if (locale == 'fr') {
        expect(text, 'Sera livrée le 11/03/2027 par Samir Livreur');
      }
      expect(find.byIcon(Icons.local_shipping_outlined), findsWidgets);
      expectNoOverflow(tester);
    });

    testWidgets('to assign, no livreur: it will be assigned, $locale 360', (
      tester,
    ) async {
      final order = Order.fromJson(confirmed(toAssign: true));
      await pumpScreen(
        tester,
        OrderResultView(order: order, onDone: () {}),
        locale: locale,
        user: prevendeur(),
      );
      final text = _plain(tester, const Key('order-delivery'));
      expect(text, contains('11/03/2027'));
      if (locale == 'fr') {
        expect(
          text,
          'Sera livrée le 11/03/2027. Le livreur sera assigné par votre superviseur.',
        );
      }
      expectNoOverflow(tester);
    });
  }

  testWidgets('a truck without a driver: delivered by the truck', (
    tester,
  ) async {
    final order = Order.fromJson(
      confirmed(vehicle: {'id': 'v1', 'code': null, 'name': 'Camion 17'}),
    );
    await pumpScreen(
      tester,
      OrderResultView(order: order, onDone: () {}),
      locale: 'fr',
      user: prevendeur(),
    );
    expect(
      _plain(tester, const Key('order-delivery')),
      'Sera livrée le 11/03/2027 par le camion Camion 17',
    );
  });

  testWidgets('no date: the livreur only', (tester) async {
    final order = Order.fromJson(
      confirmed(date: null, livreur: {'id': 'l1', 'fullName': 'Samir Livreur'}),
    );
    await pumpScreen(
      tester,
      OrderResultView(order: order, onDone: () {}),
      locale: 'fr',
      user: prevendeur(),
    );
    expect(
      _plain(tester, const Key('order-delivery')),
      'Sera livrée par Samir Livreur',
    );
  });

  testWidgets('a draft (confirm failed) says nothing about the delivery', (
    tester,
  ) async {
    final order = Order.fromJson(
      confirmed(
        status: 'DRAFT',
        livreur: {'id': 'l1', 'fullName': 'Samir Livreur'},
      ),
    );
    await pumpScreen(
      tester,
      OrderResultView(order: order, onDone: () {}),
      locale: 'fr',
      user: prevendeur(),
    );
    expect(find.byKey(const Key('order-delivery')), findsNothing);
  });
}
