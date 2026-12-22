import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/design/app_widgets.dart';
import 'package:orvynt_starter/core/components/widgets/money_doubt.dart';
import 'package:orvynt_starter/features/auth/ui/widgets/form_error_banner.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/delivery/ui/order_delivery_screen.dart';
import 'package:orvynt_starter/features/payments/ui/versement_screen.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import 'money_screens.dart';

/// M-11: a refused save shows its reason in view, just above the save
/// button. M-15: with the number pad open the save button stays in reach,
/// "Terminé" closes the pad, and so does a tap outside.

const keyboard = 260.0;

/// The API's refusal: the plafond, with its figures (a long message).
const refusal = FakeReply(422, {
  'code': 'CREDIT_LIMIT_EXCEEDED',
  'message': 'Plafond de crédit dépassé',
  'details': {
    'balance': '190000.00',
    'limit': '200000.00',
    'projected': '230000.00',
  },
});

/// The save button: the app button of the bottom area.
Finder get save => find.descendant(
  of: find.byType(MoneyBottomArea),
  matching: find.byType(AppButton),
);

/// The number field of the form ("Montant", "Montant payé").
Finder get amountField => find.byWidgetPredicate(
  (w) =>
      w is TextField &&
      w.keyboardType.index == TextInputType.number.index &&
      w.enabled != false,
);

/// [f] is fully on screen, above the keyboard, and a tap reaches it.
void expectInReach(
  WidgetTester tester,
  Finder f,
  String what, {
  double kb = 0,
}) {
  expect(f, findsOneWidget, reason: what);
  final rect = tester.getRect(f);
  final size = tester.view.physicalSize / tester.view.devicePixelRatio;
  expect(rect.top, greaterThanOrEqualTo(0), reason: '$what $rect');
  expect(
    rect.bottom,
    lessThanOrEqualTo(size.height - kb + 0.01),
    reason: '$what $rect is under the keyboard or off screen',
  );
  final box = tester.renderObject<RenderBox>(f);
  final hit = tester.hitTestOnBinding(rect.center);
  expect(hit.path.any((e) => e.target == box), isTrue, reason: '$what hit');
}

void main() {
  setUpMoneyScreens();

  final product = Product.fromJson(productJson());
  const client = BasketClient(id: 'c1', code: 'CL-001', name: 'Chaabane');

  const sizes = {'320x568': Size(320, 568), '360x640': phone360};

  Future<void> open(
    WidgetTester tester,
    Widget screen, {
    required String locale,
    required Size size,
  }) async {
    await pumpScreen(
      tester,
      opener(screen),
      locale: locale,
      size: size,
      user: livreur(),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
  }

  Future<void> fillSale(WidgetTester tester) async {
    final cubit = tester
        .element(find.byType(ListView).first)
        .read<SaleBasketCubit>();
    cubit.add(product, product.unitById('u-pce')!, Decimal.one);
    await tester.runAsync(cubit.priceNow);
    await settle(tester);
  }

  /// Taps save; the delivery asks to confirm first.
  Future<void> tapSave(WidgetTester tester) async {
    await tester.tap(save);
    await tester.pumpAndSettle();
    final dialog = find.byType(AlertDialog);
    if (dialog.evaluate().isNotEmpty) {
      await tester.tap(
        find
            .descendant(
              of: dialog,
              matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
            )
            .last,
      );
    }
    await settle(tester);
  }

  /// Opens the number pad on the form's amount field.
  Future<void> openPad(WidgetTester tester) async {
    await tester.ensureVisible(amountField.first);
    await tester.pumpAndSettle();
    await tester.tap(amountField.first);
    await tester.pump();
    tester.view.viewInsets = const FakeViewPadding(bottom: keyboard);
    addTearDown(tester.view.resetViewInsets);
    await tester.pumpAndSettle();
    expect(tester.testTextInput.hasAnyClients, isTrue, reason: 'pad open');
  }

  final screens = <String, (Widget, String)>{
    'sale': (const SaleScreen(client: client), '/sales/quick'),
    'versement': (
      VersementScreen(
        client: BasketClient(
          id: 'c1',
          code: 'CL-001',
          name: 'Chaabane',
          balance: Decimal.parse('47.60'),
        ),
      ),
      '/payments',
    ),
    'delivery': (
      const OrderDeliveryScreen(orderId: 'o1'),
      '/orders/o1/deliver',
    ),
  };

  for (final locale in ['ar', 'fr']) {
    for (final MapEntry(key: sizeName, value: size) in sizes.entries) {
      for (final MapEntry(key: name, value: (screen, path))
          in screens.entries) {
        group('[$locale $sizeName] $name', () {
          Future<void> ready(WidgetTester tester) async {
            await open(tester, screen, locale: locale, size: size);
            if (name == 'sale') await fillSale(tester);
            if (name == 'versement') {
              await tester.enterText(amountField.first, '10');
              await tester.pump();
              FocusManager.instance.primaryFocus?.unfocus();
              await tester.pumpAndSettle();
            }
          }

          testWidgets('a refusal is in view, just above the button (M-11)', (
            tester,
          ) async {
            servers[path]!.refuse.add(refusal);
            await ready(tester);
            await tapSave(tester);
            final banner = find.byType(FormErrorBanner);
            final notice = find.byKey(const Key('money-notice'));
            expect(banner, findsOneWidget);
            expectInReach(tester, notice, 'the error');
            expectInReach(tester, save, 'the save button');
            expect(
              tester.getRect(notice).bottom,
              lessThanOrEqualTo(tester.getRect(save).top),
            );
            expect(
              tester.getRect(banner).top,
              tester.getRect(notice).top,
              reason: 'the error starts in view',
            );
            // The real message; for a sale or a delivery with the plafond
            // figures, reachable by scrolling inside the error.
            if (name != 'versement') {
              final figures = find.descendant(
                of: banner,
                matching: find.textContaining('230'),
              );
              expect(figures, findsOneWidget);
              await tester.drag(notice, const Offset(0, -400));
              await tester.pumpAndSettle();
              expect(
                tester.getRect(banner).bottom,
                lessThanOrEqualTo(tester.getRect(notice).bottom + 0.01),
                reason: 'the end of the error scrolls into view',
              );
            }
            expect(servers[path]!.documents, 0);
            expectNoOverflow(tester);

            // With the pad open, both stay in reach.
            await openPad(tester);
            expectInReach(tester, save, 'save with the pad', kb: keyboard);
            expect(find.byType(FormErrorBanner), findsOneWidget);
            expectNoOverflow(tester);
          });

          testWidgets('the number pad: save in reach, Terminé and a tap '
              'outside close it (M-15)', (tester) async {
            await ready(tester);
            await openPad(tester);
            expectInReach(tester, save, 'save with the pad', kb: keyboard);
            final done = find.byKey(const Key('keyboard-done'));
            expectInReach(tester, done, 'Terminé', kb: keyboard);
            expect(
              find.descendant(
                of: done,
                matching: find.text(locale == 'ar' ? 'تم' : 'Terminé'),
              ),
              findsOneWidget,
            );
            await tester.tap(done);
            await tester.pump();
            expect(
              tester.testTextInput.hasAnyClients,
              isFalse,
              reason: 'Terminé closes the pad',
            );

            // A tap on the app bar title (nothing to press) closes it too.
            await openPad(tester);
            await tester.tapAt(
              tester.getTopLeft(find.byType(AppBar)) + const Offset(80, 30),
            );
            await tester.pump();
            expect(
              tester.testTextInput.hasAnyClients,
              isFalse,
              reason: 'a tap outside closes the pad',
            );
            expectNoOverflow(tester);
          });
        });
      }
    }
  }
}
