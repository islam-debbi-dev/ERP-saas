import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/router/app_router.dart'
    show sessionRedirect;
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/session/session_state.dart';

import '../helpers/pump_app.dart';

/// Phase 40g QA (task 06q): deep links of every role to the new screens,
/// and the module conditions of the new tabs. The redirect is the app's
/// only gate before the API's own refusal.
SessionState _in(AuthUser u) => SessionState.signedIn(u);

const _leadScreens = [
  '/supervisor/home',
  '/supervisor/home/member/u1',
  '/supervisor/home/member/u1?period=2027-03',
  '/supervisor/home/clients-without-commune',
  '/area/home',
  '/area/home/member/u1',
  '/area/team',
  '/area/team/u1',
];

const _truckOrVersement = [
  '/seller/truck',
  '/seller/truck/loads',
  '/seller/sell',
  '/seller/sell/new',
  '/seller/more/payments',
  '/seller/more/sales',
  '/livreur/truck',
  '/livreur/more/payments',
  '/supervisor/more/loads',
  '/storekeeper/loads',
  '/storekeeper/trucks/t1',
];

String _path(String p) => Uri.parse(p).path;

void main() {
  group('road roles never reach a lead screen', () {
    final users = {
      'seller': seller(),
      'livreur': livreur(),
      'prevendeur': prevendeur(),
      'storekeeper': storekeeper(),
    };
    for (final e in users.entries) {
      test(e.key, () {
        final home = RoleScreens.homeFor(e.value);
        for (final p in _leadScreens) {
          expect(sessionRedirect(_in(e.value), _path(p)), home, reason: p);
        }
      });
    }
  });

  test('a pré-vendeur reaches no truck, sale or versement screen', () {
    final pre = prevendeur();
    for (final p in _truckOrVersement) {
      expect(sessionRedirect(_in(pre), p), '/prevendeur/today', reason: p);
    }
    // His own tabs have no truck or sell path at all.
    for (final t in RoleScreens.allTabsFor(pre.role)) {
      expect(t.path, isNot(contains('truck')));
      expect(t.path, isNot(contains('sell')));
    }
  });

  test('a superviseur and a chef de zone stay on their own lead screens', () {
    final sup = supervisor();
    final area = areaManager();
    for (final p in _leadScreens) {
      final own = p.startsWith('/supervisor/');
      expect(
        sessionRedirect(_in(sup), _path(p)),
        own ? isNull : '/supervisor/home',
        reason: 'superviseur $p',
      );
      expect(
        sessionRedirect(_in(area), _path(p)),
        own ? '/area/home' : isNull,
        reason: 'chef de zone $p',
      );
    }
    // The chef de zone has no Commandes, Contrôles or Equipe tab of the
    // superviseur (his actions are on the web).
    for (final p in [
      '/supervisor/orders',
      '/supervisor/controls/map',
      '/supervisor/team/u1',
      '/supervisor/more/objectives',
    ]) {
      expect(sessionRedirect(_in(area), p), '/area/home', reason: p);
    }
  });

  test('without DISTRIBUTION_STATS a deep link to a home goes elsewhere', () {
    final sup = supervisor(features: const ['MOBILE_APP', 'TOURNEES']);
    expect(RoleScreens.homeFor(sup), '/supervisor/team');
    expect(sessionRedirect(_in(sup), '/supervisor/home'), '/supervisor/team');
    expect(
      sessionRedirect(_in(sup), '/supervisor/home/member/u1'),
      '/supervisor/team',
    );
    final area = areaManager(features: const ['MOBILE_APP']);
    expect(RoleScreens.homeFor(area), '/area/team');
    expect(sessionRedirect(_in(area), '/area/home/member/u1'), '/area/team');
    expect(sessionRedirect(_in(area), '/area/team/u1'), isNull);
    final pre = prevendeur(features: const ['MOBILE_APP']);
    expect(
      sessionRedirect(_in(pre), '/prevendeur/orders'),
      '/prevendeur/today',
    );
    expect(sessionRedirect(_in(pre), '/prevendeur/today'), isNull);
  });

  test('a path that only starts like a tab is not that tab', () {
    final area = areaManager();
    expect(sessionRedirect(_in(area), '/area/homeX'), '/area/home');
    expect(sessionRedirect(_in(area), '/area'), '/area/home');
    final pre = prevendeur();
    expect(sessionRedirect(_in(pre), '/prevendeur'), '/prevendeur/today');
    expect(
      sessionRedirect(_in(pre), '/prevendeur/todayX'),
      '/prevendeur/today',
    );
  });

  test('a signed out user on a new screen goes to the login', () {
    for (final p in [..._leadScreens, '/prevendeur/today']) {
      expect(
        sessionRedirect(const SessionState.signedOut(), _path(p)),
        '/login',
        reason: p,
      );
    }
  });
}
