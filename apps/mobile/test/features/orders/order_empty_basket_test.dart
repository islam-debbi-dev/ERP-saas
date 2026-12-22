import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';

import '../../helpers/pump_app.dart';
import '../money/money_screens.dart';

/// M-27: an empty commande basket does not speak of the truck.
void main() {
  setUpMoneyScreens();

  testWidgets('the empty commande basket has its own text', (tester) async {
    await pumpScreen(
      tester,
      opener(
        const SaleScreen(
          client: BasketClient(id: 'c1', code: 'CL-001', name: 'Chaabane'),
          mode: SaleMode.order,
        ),
      ),
      locale: 'fr',
      user: prevendeur(),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    expect(
      find.text('Ajoutez des produits par recherche ou scan.'),
      findsOneWidget,
    );
    expect(find.textContaining('camion'), findsNothing);
  });
}
