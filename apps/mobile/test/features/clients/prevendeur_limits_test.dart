import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/router/tab_routes.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/clients/ui/client_detail_screen.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/visits/logic/visit_form.dart';

import '../../helpers/pump_app.dart';
import 'clients_test.dart' show defaultApi, repoWith;

/// Phase 40g item 2: a pré-vendeur takes commandes only. No van sale, no
/// versement, anywhere, even with a grant that slipped through (the API
/// refuses both with 403 anyway).
void main() {
  setUp(() {
    final (repo, _) = repoWith(defaultApi);
    getIt.registerSingleton<ClientsRepository>(repo);
  });
  tearDown(() => getIt.reset());

  final slipped = prevendeur(
    permissions: const [
      Permission.clientsCreate,
      Permission.salesCreate,
      Permission.paymentsCreate,
      Permission.stockTransfer,
    ],
  );

  for (final locale in ['fr', 'ar']) {
    testWidgets('client screen: Commande only, $locale 360', (tester) async {
      await pumpScreen(
        tester,
        const ClientDetailScreen(
          clientId: 'c1',
          basePath: '/prevendeur/today/client/c1',
        ),
        locale: locale,
        user: slipped,
      );
      if (locale == 'fr') {
        expect(find.text('Commande'), findsOneWidget);
        expect(find.text('Vendre'), findsNothing);
        expect(find.text('Versement'), findsNothing);
      }
      expect(find.byIcon(Icons.receipt_long_outlined), findsWidgets);
      expect(find.byIcon(Icons.point_of_sale_outlined), findsNothing);
      expect(find.byIcon(Icons.payments_outlined), findsNothing);
      expectNoOverflow(tester);
    });
  }

  testWidgets('typed paths to sell or versement go back', (tester) async {
    const base = '/prevendeur/today';
    final router = GoRouter(
      navigatorKey: rootNavigatorKey,
      initialLocation: base,
      routes: [
        GoRoute(
          path: base,
          builder: (_, _) => const SizedBox(),
          routes: [clientDetailRoute(base, prefix: 'client/')],
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(
      BlocProvider<SessionCubit>(
        create: (_) => FakeSession(slipped),
        child: MaterialApp.router(routerConfig: router),
      ),
    );
    const client = BasketClient(id: 'c1', code: 'CL-001', name: 'S');
    for (final sub in ['sell', 'versement']) {
      router.go('$base/client/c1/$sub', extra: client);
      await tester.pump();
      expect(
        router.routerDelegate.currentConfiguration.uri.path,
        '$base/client/c1',
        reason: sub,
      );
    }
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pumpAndSettle();
  });

  test('a commande ends the visit as ORDER with its orderId (note A2)', () {
    final docs = const VisitDocs().merge(orderId: 'o1');
    expect(docs.suggestedOutcome, VisitOutcome.order);
    final form = VisitForm(
      clientId: 'c1',
      start: VisitStart(startedAt: DateTime.utc(2027, 3, 10, 9), routeId: 'r1'),
      docs: docs,
      outcome: docs.suggestedOutcome,
    );
    expect(form.errors, isEmpty);
    final json = form.toJson(endedAt: DateTime.utc(2027, 3, 10, 9, 5), geo: {});
    expect(json['outcome'], 'ORDER');
    expect(json['orderId'], 'o1');
    expect(json['saleId'], isNull);
    expect(json['routeId'], 'r1');
  });
}
