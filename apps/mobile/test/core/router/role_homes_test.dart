import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/router/tab_routes.dart';
import 'package:orvynt_starter/features/account/ui/account_screen.dart';

import '../../helpers/pump_app.dart';
import '../../features/leads/lead_api.dart';

/// The home of each field role (phase 40g) and the pré-vendeur's limits as
/// the phone shows them.
void main() {
  test('the home of each field role', () {
    expect(RoleScreens.homeFor(seller()), '/seller/today');
    expect(RoleScreens.homeFor(prevendeur()), '/prevendeur/today');
    expect(RoleScreens.homeFor(livreur()), '/livreur/deliveries');
    expect(RoleScreens.homeFor(supervisor()), '/supervisor/home');
    expect(RoleScreens.homeFor(areaManager()), '/area/home');
  });

  for (final locale in ['ar', 'fr']) {
    for (final (name, user) in [
      ('supervisor', supervisor()),
      ('areaManager', areaManager()),
    ]) {
      testWidgets('[$locale] $name lands on Accueil', (tester) async {
        final home = RoleScreens.visibleTabsFor(user).first;
        // The Accueil tab is the lead home (task 04): it reads /stats/home.
        LeadApi(
          home: name == 'supervisor' ? teamHome() : areaHome(),
        ).register();
        addTearDown(getIt.reset);
        await pumpScreen(tester, tabPage(home), locale: locale, user: user);
        final word = locale == 'ar' ? 'الرئيسية' : 'Accueil';
        expect(find.text(word), findsWidgets);
        expectNoOverflow(tester);
      });
    }
  }

  group('pré-vendeur Plus', () {
    Future<void> pumpMore(WidgetTester tester, AuthUser user) => pumpScreen(
      tester,
      Builder(
        builder: (context) => AccountScreen(menu: prevendeurMenu(context)),
      ),
      locale: 'fr',
      user: user,
    );

    testWidgets('no versement, no sale: objectives only', (tester) async {
      // A grant that slipped through changes nothing for a pré-vendeur.
      await pumpMore(
        tester,
        prevendeur(
          permissions: const [
            Permission.salesCreate,
            Permission.paymentsCreate,
            Permission.stockTransfer,
          ],
        ),
      );
      expect(find.text('Objectifs'), findsOneWidget);
      expect(find.text('Mes versements'), findsNothing);
      expect(find.text('Mes ventes'), findsNothing);
      expect(find.text('Chargements'), findsNothing);
      expectNoOverflow(tester);
    });
  });

  testWidgets('chef de zone Plus has no targets entry', (tester) async {
    await pumpScreen(
      tester,
      Builder(
        builder: (context) => AccountScreen(menu: areaManagerMenu(context)),
      ),
      locale: 'fr',
      user: areaManager(),
    );
    expect(find.text('Objectifs'), findsNothing);
    expect(find.text("Objectifs de l'équipe"), findsNothing);
    expectNoOverflow(tester);
  });
}
