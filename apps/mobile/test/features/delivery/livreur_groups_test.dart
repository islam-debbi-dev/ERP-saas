import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/router/tab_badges.dart';
import 'package:orvynt_starter/features/delivery/data/day_deliveries.dart';
import 'package:orvynt_starter/features/delivery/data/deliveries_repository.dart';
import 'package:orvynt_starter/features/delivery/ui/deliveries_screen.dart';
import 'package:orvynt_starter/features/orders/data/repo/orders_repository.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import 'deliveries_test.dart' show summaryJson;

/// Phase 40g item 3: the livreur's deliveries of today grouped by
/// pré-vendeur in route order, as `GET /me/deliveries` sends them (late and
/// undated groups included). The phase 39 flow stays: an order opens the
/// delivery, the short stock warning, the map and the badge.
final Map<String, dynamic> _samples =
    jsonDecode(File('test/fixtures/phase40g_samples.json').readAsStringSync())
        as Map<String, dynamic>;

Map<String, dynamic> dayJson() {
  final d =
      jsonDecode(
            jsonEncode((_samples['livreur.deliveries'] as Map)['response']),
          )
          as Map<String, dynamic>;
  final groups = d['groups'] as List<dynamic>;
  // A late commande of PREVENDEUR 007 first, as the API puts late ones.
  final late = jsonDecode(jsonEncode(groups.first)) as Map<String, dynamic>
    ..['late'] = true
    ..['orderCount'] = 1
    ..['totalTtc'] = '1428.00';
  final lateOrder =
      (late['orders'] as List<dynamic>).first as Map<String, dynamic>
        ..['id'] = 'late-1'
        ..['number'] = 'BC-2026-000009'
        ..['requestedDate'] = '2027-03-09'
        ..['position'] = null;
  late['orders'] = [lateOrder];
  // A commande of today already delivered, at the end of 008's group.
  final g008 = groups[1] as Map<String, dynamic>;
  final done =
      jsonDecode(jsonEncode((g008['orders'] as List<dynamic>).first))
            as Map<String, dynamic>
        ..['id'] = 'done-1'
        ..['number'] = 'BC-2026-000010'
        ..['status'] = 'DELIVERED'
        ..['position'] = 2
        ..['client'] = {
          'id': 'c-done',
          'code': 'KQ20',
          'name': 'Client livre',
          'phone': null,
          'address': null,
          'commune': 'Bou Saada',
          'lat': null,
          'lng': null,
        }
        ..['deliveredAt'] = '2027-03-11T10:00:00.000Z'
        ..['sale'] = {'id': 's1', 'number': 'BL-2026-000050'};
  (g008['orders'] as List<dynamic>).add(done);
  d['groups'] = [late, ...groups];
  return d;
}

/// The board's confirmed orders: the day's ones (not the delivered one),
/// and one for a later date that is not in today's groups.
List<Map<String, dynamic>> boardOrders() => [
  {
    ...summaryJson('o1', 'c', 'Client 3', shortLines: 1),
    'id': 'b7fbb238-c515-48a7-afb1-e565776a4df1',
    'number': 'BC-2026-000001',
  },
  {
    ...summaryJson('o2', 'c', 'Client 2'),
    'id': 'c349a9d6-e997-4089-b5e8-a54fd50822ae',
    'number': 'BC-2026-000003',
  },
  {
    ...summaryJson('o3', 'c', 'Client 4'),
    'id': 'b0947726-cfdc-4ece-ab69-ffc1eadd0888',
    'number': 'BC-2026-000002',
  },
  {
    ...summaryJson('o4', 'c', 'Client 3'),
    'id': 'late-1',
    'number': 'BC-2026-000009',
  },
  summaryJson('o5', 'c-later', 'Client plus tard', requestedDate: '2027-03-14'),
];

FakeAdapter registerApi({bool dayFails = false}) {
  final adapter = FakeAdapter((o) {
    switch (o.path) {
      case '/me/deliveries':
        return dayFails
            ? const FakeReply(500, {'code': 'INTERNAL', 'message': 'x'})
            : FakeReply(200, dayJson());
      case '/me/today':
        return FakeReply(200, {
          'day': '2027-03-11',
          'weekday': 4,
          'vehicle': null,
          'routes': <Object>[],
          'stops': <Object>[],
          'planned': 0,
          'visited': 0,
        });
      default:
        return FakeReply(200, {'items': boardOrders(), 'nextCursor': null});
    }
  });
  final client = ApiClient(
    dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter,
  );
  getIt.registerSingleton<DeliveriesRepository>(
    DeliveriesRepository(
      OrdersRepository(client),
      TodayRepository(client),
      DayDeliveriesRepository(client),
    ),
  );
  return adapter;
}

List<String> headers(WidgetTester tester) => [
  for (final t in tester.widgetList<Text>(
    find.descendant(
      of: find.byType(DeliveryDayGroupHeader),
      matching: find.byKey(const Key('dgroup-title')),
    ),
  ))
    t.data!,
];

void main() {
  tearDown(() {
    getIt.reset();
    TabBadges.reset();
  });

  for (final locale in ['fr', 'ar']) {
    testWidgets('grouped by pre-vendeur in route order, $locale 360', (
      tester,
    ) async {
      final opened = <String>[];
      registerApi();
      await pumpScreen(
        tester,
        DeliveriesScreen(
          tabPath: '/livreur/deliveries',
          onOpenOrder: (_, o) async {
            opened.add(o.id);
            return null;
          },
        ),
        locale: locale,
        user: livreur(),
      );
      final list = find.byKey(const Key('deliveries-day'));
      expect(list, findsOneWidget);
      final scroll = find
          .descendant(of: list, matching: find.byType(Scrollable))
          .first;
      Future<void> reach(Finder f) async {
        await tester.scrollUntilVisible(f, 200, scrollable: scroll);
        await tester.pumpAndSettle();
      }

      // The late group first, then the pré-vendeurs as the API sent them.
      expect(find.byKey(const Key('dgroup-late')), findsOneWidget);
      if (locale == 'fr') {
        expect(find.text('En retard · PREVENDEUR 007'), findsOneWidget);
      }
      expect(find.text('PREVENDEUR 007'), findsWidgets);
      // The whole list in its order (built or not): groups as the API sent
      // them, and inside 007 Client 3 (stop 1) before Client 2 (stop 2).
      final children =
          (tester.widget<ListView>(list).childrenDelegate
                  as SliverChildListDelegate)
              .children;
      final order = [
        for (final c in children)
          if (c.key case ValueKey<String>(
            :final value,
          ) when value.startsWith('dorder-') || value.startsWith('dgroup-'))
            value,
      ];
      expect(order, [
        'dgroup-0',
        'dorder-late-1',
        'dgroup-1',
        'dorder-b7fbb238-c515-48a7-afb1-e565776a4df1',
        'dorder-c349a9d6-e997-4089-b5e8-a54fd50822ae',
        'dgroup-2',
        'dorder-b0947726-cfdc-4ece-ab69-ffc1eadd0888',
        'dorder-done-1',
      ]);
      // The short stock warning of phase 39 is still on the order.
      expect(find.byIcon(Icons.warning_amber_rounded), findsWidgets);

      await reach(find.text('PREVENDEUR 008'));
      // The delivered one says so and is not opened again.
      await reach(find.byKey(const Key('dorder-done-1')));
      expect(find.byKey(const Key('delivered-done-1')), findsOneWidget);
      await tester.tap(find.byKey(const Key('dorder-done-1')));
      await tester.pumpAndSettle();
      expect(opened, isEmpty);

      // A confirmed order for a later date is still listed.
      await reach(find.byKey(const Key('deliveries-others')));
      expect(find.text('Client plus tard'), findsOneWidget);
      expect(TabBadges.of('/livreur/deliveries').value, 5);

      // An order opens the delivery, as in phase 39.
      await reach(
        find.byKey(const Key('dorder-b0947726-cfdc-4ece-ab69-ffc1eadd0888')),
      );
      await tester.tap(
        find.byKey(const Key('dorder-b0947726-cfdc-4ece-ab69-ffc1eadd0888')),
      );
      await tester.pumpAndSettle();
      expect(opened, ['b0947726-cfdc-4ece-ab69-ffc1eadd0888']);
      expectNoOverflow(tester);
    });
  }

  testWidgets('the group titles follow the API order', (tester) async {
    registerApi();
    await pumpScreen(
      tester,
      const DeliveriesScreen(tabPath: '/livreur/deliveries'),
      locale: 'fr',
      user: livreur(),
    );
    final day = DayDeliveries.fromJson(dayJson());
    expect(day.groups.map((g) => g.late), [true, false, false]);
    expect(headers(tester).first, 'En retard · PREVENDEUR 007');
  });

  testWidgets('when /me/deliveries fails the phase 39 list stays', (
    tester,
  ) async {
    registerApi(dayFails: true);
    await pumpScreen(
      tester,
      const DeliveriesScreen(tabPath: '/livreur/deliveries'),
      locale: 'fr',
      user: livreur(),
    );
    expect(find.byKey(const Key('deliveries-day')), findsNothing);
    expect(find.byType(DeliveryTile), findsWidgets);
    expect(TabBadges.of('/livreur/deliveries').value, 5);
    expectNoOverflow(tester);
  });
}
