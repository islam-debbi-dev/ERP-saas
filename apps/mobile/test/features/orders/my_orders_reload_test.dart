import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/orders/data/repo/orders_repository.dart';
import 'package:orvynt_starter/features/orders/ui/my_orders_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';

/// M-25: Mes commandes reloads when its tab is shown again, and its empty
/// state can be pulled to refresh.

late FakeAdapter api;

/// What an inactive tab of the shell does to its page.
final shown = ValueNotifier<bool>(true);

Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump(const Duration(milliseconds: 100));
  }
  await tester.pumpAndSettle();
}

Future<void> open(WidgetTester tester) async {
  await pumpScreen(
    tester,
    ValueListenableBuilder<bool>(
      valueListenable: shown,
      builder: (_, on, child) => TickerMode(enabled: on, child: child!),
      child: const MyOrdersScreen(),
    ),
    locale: 'fr',
  );
  await settle(tester);
}

void main() {
  setUp(() {
    shown.value = true;
    api = FakeAdapter(
      (_) => const FakeReply(200, {'items': <Object>[], 'nextCursor': null}),
    );
    final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = api;
    getIt.registerSingleton<OrdersRepository>(
      OrdersRepository(ApiClient(dio: dio)),
    );
  });
  tearDown(() => getIt.reset());

  testWidgets('shown again: one reload, no loop', (tester) async {
    await open(tester);
    expect(find.text('Aucune commande'), findsOneWidget);
    expect(api.sent, hasLength(1));

    shown.value = false;
    await settle(tester);
    expect(api.sent, hasLength(1), reason: 'nothing while hidden');

    shown.value = true;
    await settle(tester);
    await settle(tester);
    expect(api.sent, hasLength(2));
  });

  testWidgets('the empty state can be pulled to refresh', (tester) async {
    await open(tester);
    await tester.fling(
      find.text('Aucune commande'),
      const Offset(0, 300),
      1000,
    );
    await settle(tester);
    expect(api.sent, hasLength(2));
  });
}
