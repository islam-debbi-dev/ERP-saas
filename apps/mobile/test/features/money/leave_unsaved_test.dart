import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/delivery/logic/delivery_cubit.dart';
import 'package:orvynt_starter/features/delivery/ui/order_delivery_screen.dart';
import 'package:orvynt_starter/features/payments/ui/versement_screen.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';

import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import 'money_screens.dart';

/// M-03: Back on a money form with unsaved work asks "Quitter sans
/// enregistrer ?"; the default keeps the form. An untouched form closes.

/// The dialog is up, its default (autofocus) is [stay], and it names the
/// work.
void expectAsked(WidgetTester tester, String stay, String message) {
  expect(find.text('Quitter sans enregistrer ?'), findsOneWidget);
  expect(find.textContaining(message), findsOneWidget);
  final button = tester.widget<FilledButton>(
    find.byKey(const Key('stay-unsaved')),
  );
  expect(button.autofocus, isTrue, reason: 'the safe choice is the default');
  expect(
    find.descendant(
      of: find.byKey(const Key('stay-unsaved')),
      matching: find.text(stay),
    ),
    findsOneWidget,
  );
}

/// Back, keep the form; Back again, leave: the opener shows again.
Future<void> stayThenLeave(
  WidgetTester tester, {
  required Finder onForm,
  required String stay,
  required String message,
}) async {
  await systemBack(tester);
  expectAsked(tester, stay, message);
  await tester.tap(find.byKey(const Key('stay-unsaved')));
  await tester.pumpAndSettle();
  expect(find.byType(AlertDialog), findsNothing);
  expect(onForm, findsWidgets, reason: 'staying keeps the form');

  // A tap outside the dialog keeps the form too.
  await systemBack(tester);
  await tester.tapAt(const Offset(4, 4));
  await tester.pumpAndSettle();
  expect(onForm, findsWidgets);

  await systemBack(tester);
  await tester.tap(find.byKey(const Key('leave-unsaved')));
  await tester.pumpAndSettle();
  expect(find.text('open'), findsOneWidget, reason: 'leaving closes it');
}

void main() {
  setUpMoneyScreens();

  final product = Product.fromJson(productJson());
  const client = BasketClient(id: 'c1', code: 'CL-001', name: 'Chaabane');

  Future<void> open(WidgetTester tester, Widget screen) async {
    await pumpScreen(tester, opener(screen), locale: 'fr', user: livreur());
    await tester.tap(find.text('open'));
    await settle(tester);
  }

  group('sale', () {
    testWidgets('empty basket: Back closes at once', (tester) async {
      await open(tester, const SaleScreen(client: client));
      await systemBack(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('open'), findsOneWidget);
    });

    testWidgets('a product chosen: Back asks, "Continuer la vente" first', (
      tester,
    ) async {
      await open(tester, const SaleScreen(client: client));
      final cubit = tester
          .element(find.byType(ListView).first)
          .read<SaleBasketCubit>();
      cubit.add(product, product.unitById('u-pce')!, Decimal.one);
      await tester.runAsync(cubit.priceNow);
      await settle(tester);
      await stayThenLeave(
        tester,
        onForm: find.text('Valider la vente'),
        stay: 'Continuer la vente',
        message: 'Les produits choisis seront perdus',
      );
      expect(posts('/sales/quick'), isEmpty);
    });

    testWidgets('commande: the dialog names the commande', (tester) async {
      await open(
        tester,
        const SaleScreen(client: client, mode: SaleMode.order),
      );
      final cubit = tester
          .element(find.byType(ListView).first)
          .read<SaleBasketCubit>();
      cubit.add(product, product.unitById('u-pce')!, Decimal.one);
      await tester.runAsync(cubit.priceNow);
      await settle(tester);
      await systemBack(tester);
      expectAsked(
        tester,
        'Continuer la commande',
        "La commande n'est pas enregistrée",
      );
    });
  });

  group('versement', () {
    Widget screen() => VersementScreen(
      client: BasketClient(
        id: 'c1',
        code: 'CL-001',
        name: 'Chaabane',
        balance: Decimal.parse('47.60'),
      ),
    );

    testWidgets('nothing typed: Back closes at once', (tester) async {
      await open(tester, screen());
      await systemBack(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('open'), findsOneWidget);
    });

    testWidgets('an amount typed: Back asks, the amount stays', (tester) async {
      await open(tester, screen());
      await tester.enterText(find.byType(TextField).first, '10');
      await tester.pump();
      await stayThenLeave(
        tester,
        onForm: find.text('Enregistrer le versement'),
        stay: 'Continuer le versement',
        message: 'Le montant saisi sera perdu',
      );
      expect(posts('/payments'), isEmpty);
    });

    testWidgets('an amount typed then cleared: Back closes', (tester) async {
      await open(tester, screen());
      await tester.enterText(find.byType(TextField).first, '10');
      await tester.pump();
      await tester.enterText(find.byType(TextField).first, '');
      await tester.pump();
      await systemBack(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('open'), findsOneWidget);
    });
  });

  group('delivery', () {
    testWidgets('as ordered: Back closes at once', (tester) async {
      await open(tester, const OrderDeliveryScreen(orderId: 'o1'));
      await systemBack(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('open'), findsOneWidget);
    });

    for (final change in ['quantity', 'payment']) {
      testWidgets('a $change changed: Back asks', (tester) async {
        await open(tester, const OrderDeliveryScreen(orderId: 'o1'));
        final cubit = tester
            .element(find.text('Valider la livraison'))
            .read<DeliveryCubit>();
        if (change == 'quantity') {
          cubit.decrement(cubit.state.form!.paidLines.first);
        } else {
          cubit.setPaid(Decimal.fromInt(100));
        }
        await tester.pumpAndSettle();
        await stayThenLeave(
          tester,
          onForm: find.text('Valider la livraison'),
          stay: 'Continuer la livraison',
          message: 'Les changements seront perdus',
        );
        expect(posts('/orders/o1/deliver'), isEmpty);
      });
    }
  });

  for (final (locale, title, stay) in [
    ('ar', 'الخروج دون حفظ؟', 'متابعة البيع'),
    ('en', 'Leave without saving?', 'Continue the sale'),
  ]) {
    testWidgets('[$locale] the same choices', (tester) async {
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
      await systemBack(tester);
      expect(find.text(title), findsOneWidget);
      expect(find.text(stay), findsOneWidget);
      expectNoOverflow(tester);
    });
  }
}
