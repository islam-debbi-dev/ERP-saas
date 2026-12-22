import 'dart:async';
import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/helpers/client_changes.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/delivery/ui/order_delivery_screen.dart';
import 'package:orvynt_starter/features/payments/ui/versement_screen.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/sale_result_view.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';
import 'package:orvynt_starter/features/visits/data/visits_repository.dart';
import 'package:orvynt_starter/features/visits/logic/visit_form.dart';
import 'package:orvynt_starter/features/visits/ui/visit_sheet.dart';
import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import 'money_screens.dart';

void main() {
  setUpMoneyScreens();

  final product = Product.fromJson(productJson());

  Future<SaleBasketCubit> openSale(WidgetTester tester) async {
    await pumpScreen(
      tester,
      opener(const SaleScreen(client: client)),
      locale: 'fr',
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    final cubit = tester
        .element(
          find.byType(BasketLineTile).evaluate().isEmpty
              ? find.byType(ListView).first
              : find.byType(BasketLineTile).first,
        )
        .read<SaleBasketCubit>();
    cubit.add(product, product.unitById('u-pce')!, Decimal.one);
    await tester.runAsync(cubit.priceNow);
    await settle(tester);
    return cubit;
  }

  testWidgets('sale: lost answer, locked basket, one big retry, same body', (
    tester,
  ) async {
    servers['/sales/quick']!.lose.add(drop);
    final cubit = await openSale(tester);

    await tester.tap(find.text('Valider la vente'));
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);
    expect(
      find.textContaining('ne sera pas enregistrée deux fois'),
      findsOneWidget,
    );
    expect(find.text('Valider la vente'), findsNothing);
    expect(geo.reads, 1);

    // The basket does not move.
    final qty = cubit.state.lines.single.qty;
    await tester.tap(find.byTooltip('Plus').first, warnIfMissed: false);
    await tester.pump();
    expect(cubit.state.lines.single.qty, qty);

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expect(find.text('BL-2026-000130'), findsOneWidget);
    expect(geo.reads, 1, reason: 'no new position on the retry');
    expect(servers['/sales/quick']!.documents, 1);
    expectSameRequest('/sales/quick', 2);
    expectNoOverflow(tester);
  });

  testWidgets('sale: Back in doubt asks; staying retries', (tester) async {
    servers['/sales/quick']!.lose.add(drop);
    await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await settle(tester);

    await systemBack(tester);
    await tester.pumpAndSettle();
    expect(find.text('Quitter maintenant ?'), findsOneWidget);
    expect(find.textContaining('Mes ventes'), findsOneWidget);
    await tester.tap(find.text('Rester et réessayer'));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expectSameRequest('/sales/quick', 2);
  });

  testWidgets('sale: leaving in doubt is possible, and the client reloads', (
    tester,
  ) async {
    final changed = <String>[];
    final sub = ClientChanges.stream.listen(changed.add);
    servers['/sales/quick']!.lose.add(drop);
    await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await settle(tester);
    expect(changed, ['c1']);

    await systemBack(tester);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Quitter quand même'));
    await tester.pumpAndSettle();
    expect(find.text('open'), findsOneWidget);
    expect(find.byType(SaleScreen), findsNothing);
    // Not awaited: under the test's fake clock the cancel never completes.
    unawaited(sub.cancel());
  });

  testWidgets('versement: lost answer, retry, same body', (tester) async {
    servers['/payments']!.lose.add(
      const FakeReply.fail(DioExceptionType.receiveTimeout),
    );
    await pumpScreen(
      tester,
      opener(
        VersementScreen(
          client: BasketClient(
            id: 'c1',
            code: 'CL-001',
            name: 'Chaabane',
            balance: Decimal.parse('47.60'),
          ),
        ),
      ),
      locale: 'fr',
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await tester.enterText(find.byType(TextField).first, '10');
    await tester.tap(find.text('Enregistrer le versement'));
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);
    expect(
      find.textContaining('ne sera pas enregistré deux fois'),
      findsOneWidget,
    );

    // The amount is locked.
    await tester.enterText(find.byType(TextField).first, '99');
    await tester.pump();
    expect(find.text('99'), findsNothing);

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.text('Connexion coupée'), findsNothing);
    expect(geo.reads, 1);
    expect(servers['/payments']!.documents, 1);
    expectSameRequest('/payments', 2);
  });

  testWidgets('delivery: lost answer, no second question, same body', (
    tester,
  ) async {
    servers['/orders/o1/deliver']!.lose.add(
      const FakeReply(502, '<html>Bad gateway</html>'),
    );
    await pumpScreen(
      tester,
      opener(const OrderDeliveryScreen(orderId: 'o1')),
      locale: 'fr',
      user: livreur(),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await tester.tap(find.text('Valider la livraison'));
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Valider la livraison'),
      ),
    );
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('BL-2026-000130'), findsOneWidget);
    expect(geo.reads, 1);
    expect(servers['/orders/o1/deliver']!.documents, 1);
    expectSameRequest('/orders/o1/deliver', 2);
  });

  testWidgets('visit: a sheet closed in doubt reopens on the same request', (
    tester,
  ) async {
    servers['/visits']!.lose.add(drop);
    final draft = VisitDraft();
    VisitSaved? saved;
    await pumpScreen(
      tester,
      Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: TextButton(
              onPressed: () async {
                saved = await showVisitSheet(
                  context,
                  clientId: 'c1',
                  start: VisitStart(startedAt: DateTime.utc(2026, 12, 21, 21)),
                  docs: const VisitDocs(),
                  draft: draft,
                );
              },
              child: const Text('end'),
            ),
          ),
        ),
      ),
      locale: 'fr',
    );
    await tester.tap(find.text('end'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Fermé'));
    await tester.pumpAndSettle();
    final save = find.text('Enregistrer la visite');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);

    // Closed, then opened again: still the same visit.
    await systemBack(tester);
    await tester.pumpAndSettle();
    expect(find.text('Connexion coupée'), findsNothing);
    await tester.tap(find.text('end'));
    await tester.pumpAndSettle();
    expect(find.text('Connexion coupée'), findsOneWidget);
    final retry = find.text('Réessayer');
    await tester.ensureVisible(retry);
    await tester.tap(retry);
    await settle(tester);
    expect(saved?.id, 'visit-1');
    expect(geo.reads, 1);
    expect(servers['/visits']!.documents, 1);
    expectSameRequest('/visits', 2);
  });
}
