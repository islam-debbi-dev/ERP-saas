import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/router/app_router.dart';
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/router/routes.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/session/session_state.dart';

import '../../helpers/pump_app.dart';

/// Phase 40g task 07 (QA F7): a path under an own tab that has no screen
/// (for example /prevendeur/more/payments) sends a signed in user to his
/// home, never to a page that shows the raw path.
void main() {
  tearDown(() => getIt.reset());

  test('signed in: his home; signed out: the login', () {
    for (final u in [prevendeur(), seller(), supervisor(), areaManager()]) {
      expect(
        unknownPathTarget(SessionState.signedIn(u)),
        RoleScreens.homeFor(u),
      );
    }
    expect(unknownPathTarget(const SessionState.signedOut()), Routes.login);
  });

  testWidgets('an unknown path under his tab lands on his home', (
    tester,
  ) async {
    final user = prevendeur();
    getIt.registerSingleton<SessionCubit>(FakeSession(user));
    final home = RoleScreens.homeFor(user);
    final router = GoRouter(
      initialLocation: home,
      routes: [
        GoRoute(path: home, builder: (_, _) => const Text('home')),
        GoRoute(path: Routes.login, builder: (_, _) => const Text('login')),
      ],
      onException: onUnknownPath,
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(MaterialApp.router(routerConfig: router));
    await tester.pumpAndSettle();
    router.go('/prevendeur/more/payments');
    await tester.pumpAndSettle();
    expect(find.text('home'), findsOneWidget);
    expect(find.text('/prevendeur/more/payments'), findsNothing);
  });
}
