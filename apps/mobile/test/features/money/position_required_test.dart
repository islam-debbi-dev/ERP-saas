import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/geo/geo_service.dart';
import 'package:orvynt_starter/core/network/idempotency_key.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/delivery/ui/order_delivery_screen.dart';
import 'package:orvynt_starter/features/geo/ui/position_required_card.dart';
import 'package:orvynt_starter/features/payments/ui/versement_screen.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/sale_result_view.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';
import 'package:orvynt_starter/features/visits/data/visits_repository.dart';
import 'package:orvynt_starter/features/visits/logic/visit_form.dart';
import 'package:orvynt_starter/features/visits/ui/visit_sheet.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fake_geo.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import 'money_screens.dart';

/// "Position obligatoire": the API refuses a request without a position.
/// Nothing was saved and the key is free, so the screen keeps the form,
/// offers the permission and reads the position again.
void main() {
  setUpMoneyScreens();

  const refused = FakeReply(409, {
    'code': 'GEO_POSITION_REQUIRED',
    'message': 'Your company requires the position for this operation.',
    'details': {'status': 'NO_SIGNAL', 'distanceM': null},
  });
  const allow = Key('position-allow');
  const settings = Key('position-settings');
  const retry = Key('position-retry');
  final product = Product.fromJson(productJson());

  GatedGeo use(GatedGeo g) {
    getIt
      ..unregister<GeoService>()
      ..registerSingleton<GeoService>(g);
    return g;
  }

  Map<String, dynamic>? geoOf(SentRequest r) =>
      ((r.body! as Map)['geo'] as Map?)?.cast<String, dynamic>();

  /// The refused try had no position; the next one has, under the same key.
  void expectPositionAdded(String path) {
    final sent = posts(path);
    expect(sent, hasLength(2));
    expect(geoOf(sent.first)?['lat'], isNull);
    expect(geoOf(sent.last)?['lat'], isNotNull);
    expect(
      sent.last.headers[IdempotencyKey.header],
      sent.first.headers[IdempotencyKey.header],
    );
    expect(servers[path]!.documents, 1);
  }

  Future<SaleBasketCubit> openSale(
    WidgetTester tester, {
    String locale = 'fr',
  }) async {
    await pumpScreen(
      tester,
      opener(const SaleScreen(client: client)),
      locale: locale,
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    final cubit = tester
        .element(find.byType(ListView).first)
        .read<SaleBasketCubit>();
    cubit.add(product, product.unitById('u-pce')!, Decimal.one);
    await tester.runAsync(cubit.priceNow);
    await settle(tester);
    return cubit;
  }

  /// "Plus tard" on the explanation sheet: the request goes without one.
  Future<void> declineSheet(
    WidgetTester tester, {
    String later = 'Plus tard',
  }) async {
    // Not pumpAndSettle: the button's loader turns behind the sheet.
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 60));
    }
    await tester.tap(find.text(later));
    await settle(tester);
  }

  testWidgets('sale: refused, the basket stays, "Autoriser" then sends it', (
    tester,
  ) async {
    final g = use(GatedGeo(GeoAccess.askable));
    servers['/sales/quick']!.refuse.add(refused);
    final cubit = await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await declineSheet(tester);

    expect(find.textContaining('exige la position'), findsOneWidget);
    expect(find.text('Connexion coupée'), findsNothing);
    expect(find.byKey(retry), findsOneWidget);
    expect(cubit.state.lines, hasLength(1));
    expect(cubit.state.locked, isFalse);
    expect(cubit.request.frozen, isFalse);
    expectNoOverflow(tester);

    await tester.tap(find.byKey(allow));
    await settle(tester);
    expect(g.requests, 1);
    expect(find.byType(SaleResultView), findsOneWidget);
    expectPositionAdded('/sales/quick');
  });

  testWidgets('refused for good: the settings, then "Réessayer"', (
    tester,
  ) async {
    final g = use(GatedGeo(GeoAccess.askable, answer: false));
    servers['/sales/quick']!.refuse.add(refused);
    final cubit = await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await declineSheet(tester);
    await tester.tap(find.byKey(allow));
    await settle(tester);

    // Refused in the system dialog: nothing sent, only the settings help.
    expect(posts('/sales/quick'), hasLength(1));
    expect(find.byKey(allow), findsNothing);
    await tester.tap(find.byKey(settings));
    await tester.pumpAndSettle();
    expect(g.settings, 1);

    // Allowed there, back in the app: the card follows.
    g.now = GeoAccess.granted;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.byKey(settings), findsNothing);
    expect(cubit.state.lines, hasLength(1));
    await tester.tap(find.byKey(retry));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expectPositionAdded('/sales/quick');
  });

  testWidgets('no signal, twice: each try reads again, one sale at the end', (
    tester,
  ) async {
    final g = use(GatedGeo(GeoAccess.blocked));
    servers['/sales/quick']!.refuse.addAll([refused, refused]);
    await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await declineSheet(tester);
    await tester.tap(find.byKey(retry));
    await declineSheet(tester);
    expect(find.byType(PositionRequiredCard), findsOneWidget);
    g.now = GeoAccess.granted;
    await tester.tap(find.byKey(retry));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expect(posts('/sales/quick'), hasLength(3));
    expect(servers['/sales/quick']!.documents, 1);
  });

  testWidgets('after a lost answer the frozen body goes first, then a refusal '
      'frees it', (tester) async {
    final g = use(GatedGeo(GeoAccess.blocked));
    // The first try never reached the API; the second is refused.
    servers['/sales/quick']!.refuse.addAll([drop, refused]);
    final cubit = await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await declineSheet(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);

    // The position is there now, but the retry must not use it.
    g.now = GeoAccess.granted;
    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expectSameRequest('/sales/quick', 2);
    expect(g.reads, 0);
    expect(cubit.request.frozen, isFalse);

    await tester.tap(find.byKey(retry));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expect(g.reads, 1);
    expect(geoOf(posts('/sales/quick').last)?['lat'], isNotNull);
    expect(servers['/sales/quick']!.documents, 1);
  });

  testWidgets('versement: the amount stays', (tester) async {
    use(GatedGeo(GeoAccess.askable));
    servers['/payments']!.refuse.add(refused);
    await pumpScreen(
      tester,
      opener(const VersementScreen(client: client)),
      locale: 'fr',
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await tester.enterText(find.byType(TextField).first, '1500');
    await tester.tap(find.text('Enregistrer le versement'));
    await declineSheet(tester);
    expect(find.byType(PositionRequiredCard), findsOneWidget);
    expect(find.text('1500'), findsOneWidget);
    expectNoOverflow(tester);
    await tester.tap(find.byKey(allow));
    await settle(tester);
    expectPositionAdded('/payments');
    expect((posts('/payments').last.body! as Map)['amount'], contains('1500'));
  });

  testWidgets('delivery: retried without asking to confirm again', (
    tester,
  ) async {
    use(GatedGeo(GeoAccess.askable));
    servers['/orders/o1/deliver']!.refuse.add(refused);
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
    await declineSheet(tester);
    expect(find.byType(PositionRequiredCard), findsOneWidget);
    expectNoOverflow(tester);
    await tester.tap(find.byKey(allow));
    await settle(tester);
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('BL-2026-000130'), findsOneWidget);
    expectPositionAdded('/orders/o1/deliver');
  });

  testWidgets('visit: the reason stays, the next try reads a position', (
    tester,
  ) async {
    use(GatedGeo(GeoAccess.askable));
    servers['/visits']!.refuse.add(refused);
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
                  start: VisitStart(startedAt: DateTime.utc(2026, 12, 22, 9)),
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
    await declineSheet(tester);
    expect(find.byType(PositionRequiredCard), findsOneWidget);
    // The reason is still chosen.
    expect(
      tester
          .widget<ChoiceChip>(find.widgetWithText(ChoiceChip, 'Fermé'))
          .selected,
      isTrue,
    );
    expectNoOverflow(tester);
    await tester.ensureVisible(find.byKey(allow));
    await tester.tap(find.byKey(allow));
    await settle(tester);
    expect(saved?.id, 'visit-1');
    expectPositionAdded('/visits');
  });

  testWidgets('in Arabic at 360 dp', (tester) async {
    use(GatedGeo(GeoAccess.blocked));
    servers['/sales/quick']!.refuse.add(refused);
    final cubit = await openSale(tester, locale: 'ar');
    await tester.tap(find.text('تأكيد البيع'));
    await declineSheet(tester, later: 'ليس الآن');
    expect(find.textContaining('تشترط الموقع'), findsOneWidget);
    expect(find.byKey(settings), findsOneWidget);
    expect(cubit.state.lines, hasLength(1));
    expectNoOverflow(tester);
  });
}
