import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../features/printing/ui/printer_screen.dart';
import '../../features/account/ui/help_center_screen.dart';
import '../../features/account/ui/privacy_policy_screen.dart';
import '../../features/auth/ui/change_password_screen.dart';
import '../../features/auth/ui/login_screen.dart';
import '../../features/auth/ui/refused_screen.dart';
import '../../features/main_screen/ui/main_screen.dart';
import '../../features/splash/ui/splash_screen.dart';
import '../di/dependency_injection.dart';
import '../session/session_cubit.dart';
import '../session/session_state.dart';
import 'role_screens.dart';
import 'routes.dart';
import 'tab_routes.dart';

/// Where [session] may be, given the requested [path]; null keeps the path.
/// A signed-in user only reaches his own role's visible tabs and the common
/// account screens: a deep link to another role's screen goes to his home.
String? sessionRedirect(SessionState session, String path) {
  // The splash leaves by itself once its animation and the restore are done.
  if (path == Routes.splash) return null;
  switch (session.status) {
    case SessionStatus.unknown:
      return Routes.splash;
    case SessionStatus.signedOut:
      return path == Routes.login ? null : Routes.login;
    case SessionStatus.mustChangePassword:
      return path == Routes.passwordRequired ? null : Routes.passwordRequired;
    case SessionStatus.refused:
      return path == Routes.refused ? null : Routes.refused;
    case SessionStatus.signedIn:
      final user = session.user!;
      return RoleScreens.allows(user, path) ? null : RoleScreens.homeFor(user);
  }
}

/// Where a path with no screen sends the user: a signed in user to his
/// home (a path under one of his tabs passes the redirect but may have no
/// route, for example /prevendeur/more/payments); anyone else where the
/// redirect sends them, the login at last.
String unknownPathTarget(SessionState session) =>
    session.status == SessionStatus.signedIn
    ? RoleScreens.homeFor(session.user!)
    : sessionRedirect(session, '/') ?? Routes.login;

/// The router's answer to a path with no screen: never a page showing the
/// raw path.
void onUnknownPath(
  BuildContext context,
  GoRouterState state,
  GoRouter router,
) => router.go(unknownPathTarget(getIt<SessionCubit>().state));

/// One shell per role, one branch per tab (hidden tabs keep their branch:
/// the redirect refuses them and the bottom bar does not show them).
List<RouteBase> _roleShells() => [
  for (final entry in RoleScreens.tabs.entries)
    StatefulShellRoute.indexedStack(
      builder: (_, _, shell) =>
          MainScreen(role: entry.key, navigationShell: shell),
      branches: [
        for (final tab in entry.value)
          StatefulShellBranch(
            routes: [
              GoRoute(
                path: tab.path,
                builder: (_, _) => tabPage(tab),
                routes: tabSubRoutes(tab),
              ),
            ],
          ),
      ],
    ),
];

final GoRouter appRouter = GoRouter(
  navigatorKey: rootNavigatorKey,
  initialLocation: Routes.splash,
  refreshListenable: _SessionListenable(getIt<SessionCubit>()),
  redirect: (context, state) =>
      sessionRedirect(getIt<SessionCubit>().state, state.uri.path),
  routes: [
    GoRoute(path: Routes.splash, builder: (_, _) => const LogoSplashScreen()),
    GoRoute(path: Routes.login, builder: (_, _) => const LoginScreen()),
    GoRoute(
      path: Routes.passwordRequired,
      builder: (_, _) => const ChangePasswordScreen(forced: true),
    ),
    GoRoute(
      path: Routes.refused,
      builder: (_, _) => RefusedScreen(
        refusal: getIt<SessionCubit>().state.refusal ?? Refusal.officeRole,
      ),
    ),
    GoRoute(
      path: Routes.changePassword,
      builder: (_, _) => const ChangePasswordScreen(),
    ),
    GoRoute(path: Routes.printer, builder: (_, _) => const PrinterScreen()),
    GoRoute(
      path: Routes.helpCenter,
      builder: (_, _) => const HelpCenterScreen(),
    ),
    GoRoute(
      path: Routes.privacyPolicy,
      builder: (_, _) => const PrivacyPolicyScreen(),
    ),
    ..._roleShells(),
  ],
  onException: onUnknownPath,
);

/// Re-runs the redirect when the session changes.
class _SessionListenable extends ChangeNotifier {
  _SessionListenable(SessionCubit cubit) {
    cubit.stream.listen((_) => notifyListeners());
  }
}
