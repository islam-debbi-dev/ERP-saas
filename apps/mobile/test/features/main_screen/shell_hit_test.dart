import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_screenutil/flutter_screenutil.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/connectivity_services.dart';
import 'package:orvynt_starter/core/localization/app_localizations.dart';
import 'package:orvynt_starter/core/localization/locale_cubit.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/router/tab_badges.dart';
import 'package:orvynt_starter/core/router/tab_routes.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/theme/app_theme_dark.dart';
import 'package:orvynt_starter/core/theme/app_theme_light.dart';
import 'package:orvynt_starter/core/theme/cubit/theme_cubit.dart';
import 'package:orvynt_starter/features/assistant/data/assistant_models.dart';
import 'package:orvynt_starter/features/assistant/logic/assistant_status_cubit.dart';
import 'package:orvynt_starter/features/main_screen/ui/main_screen.dart';
import 'package:orvynt_starter/features/main_screen/ui/widgets/custom_bottom_navigation.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/clients/ui/clients_screen.dart';
import 'package:orvynt_starter/features/orders/data/repo/orders_repository.dart';
import 'package:orvynt_starter/features/orders/ui/order_result_view.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import '../stock_transfers/transfer_fixtures.dart';

/// M-07 and M-24: with the real tab shell (its floating bar over the tab
/// navigator), every button a user needs at the bottom of a tab, of a sheet
/// opened from a tab, or of a page opened from a tab takes the tap: the bar
/// does not cover it.

class _FakeConnectivity extends ConnectivityService {
  @override
  Future<void> init({VoidCallback? onReconnect}) async {}
}

/// The widget a tap at the centre of [f] reaches is [f] (or inside it).
void expectHittable(WidgetTester tester, Finder f, String what) {
  expect(f, findsOneWidget, reason: what);
  final box = tester.renderObject<RenderBox>(f);
  final rect = box.localToGlobal(Offset.zero) & box.size;
  final screen = Offset.zero & tester.view.physicalSize;
  expect(
    screen.contains(rect.center),
    isTrue,
    reason: '$what is off screen at $rect',
  );
  final hit = tester.hitTestOnBinding(rect.center);
  expect(
    hit.path.any((e) => e.target == box),
    isTrue,
    reason:
        '$what at $rect is covered; the tap reaches '
        '${hit.path.take(3).map((e) => e.target.runtimeType).join(' < ')}',
  );
}

GoRouter _router(AuthUser user, String tabPath) {
  final root = GlobalKey<NavigatorState>();
  final tabs = RoleScreens.tabs[user.role]!;
  return GoRouter(
    navigatorKey: root,
    initialLocation: tabPath,
    routes: [
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) =>
            MainScreen(role: user.role, navigationShell: shell),
        branches: [
          for (final tab in tabs)
            StatefulShellBranch(
              routes: [
                GoRoute(
                  path: tab.path,
                  // The real screen of the tab under test, as in the app.
                  builder: (_, _) => tab.path == tabPath
                      ? tabPage(tab)
                      : Scaffold(body: Text('stub:${tab.path}')),
                  routes: [
                    GoRoute(
                      path: 'new',
                      parentNavigatorKey: root,
                      builder: (_, s) =>
                          Scaffold(body: Text('page:new?${s.uri.query}')),
                    ),
                    GoRoute(
                      path: ':id',
                      parentNavigatorKey: root,
                      builder: (_, s) => Scaffold(
                        body: Text('page:${s.pathParameters['id']}'),
                      ),
                    ),
                  ],
                ),
              ],
            ),
        ],
      ),
    ],
  );
}

/// The bottom system bar as the app sees it.
enum _Bars {
  /// iPhone home indicator or Android edge to edge: the bar sits over it.
  homeIndicator(24, 24),

  /// Android 3-button or gesture bar outside the app window: no padding, but
  /// a view padding (seen on a Xiaomi 23021RAA2Y).
  androidNavBar(0, 16);

  const _Bars(this.padding, this.viewPadding);
  final double padding;
  final double viewPadding;
}

Future<void> _pump(
  WidgetTester tester,
  AuthUser user,
  String tabPath, {
  required String locale,
  required Size size,
  ThemeMode theme = ThemeMode.light,
  _Bars bars = _Bars.homeIndicator,
}) async {
  rootBundle.clear();
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  tester.view.padding = FakeViewPadding(bottom: bars.padding);
  tester.view.viewPadding = FakeViewPadding(bottom: bars.viewPadding);
  addTearDown(tester.view.reset);
  final router = _router(user, tabPath);
  addTearDown(router.dispose);
  await tester.pumpWidget(
    MultiBlocProvider(
      providers: [
        BlocProvider<SessionCubit>(create: (_) => FakeSession(user)),
        BlocProvider(create: (_) => ThemeCubit(theme)),
        BlocProvider(create: (_) => LocaleCubit(Locale(locale))),
        BlocProvider(
          create: (_) => AssistantStatusCubit.seeded(
            const AssistantStatus(available: true, provider: 'GEMINI'),
          ),
        ),
      ],
      child: ScreenUtilInit(
        designSize: const Size(375, 812),
        minTextAdapt: true,
        builder: (_, _) => MaterialApp.router(
          debugShowCheckedModeBanner: false,
          theme: appThemeLight,
          darkTheme: appThemeDark,
          themeMode: theme,
          locale: Locale(locale),
          supportedLocales: const [Locale('ar'), Locale('fr'), Locale('en')],
          localizationsDelegates: const [
            AppLocalizationsDelegate(),
            GlobalMaterialLocalizations.delegate,
            GlobalWidgetsLocalizations.delegate,
            GlobalCupertinoLocalizations.delegate,
          ],
          routerConfig: router,
        ),
      ),
    ),
  );
  for (var i = 0; i < 20; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pump();
    if (find.byType(CustomBottomNavigation).evaluate().isNotEmpty) break;
  }
  await tester.pumpAndSettle();
  expect(find.byType(CustomBottomNavigation), findsOneWidget);
}

Map<String, FakeRoute> _inventoryRoutes() => {
  ...baseRoutes(),
  'GET /inventories': (_) => const FakeReply(200, [
    {
      'id': 'i1',
      'number': 'INV-2026-000004',
      'status': 'OPEN',
      'warehouseId': 'd1',
      'lineCount': 1,
      'createdAt': '2026-11-23T07:00:00.000Z',
      'validatedAt': null,
    },
  ]),
};

/// A floating button of the screen (the shell has its assistant one too).
Finder _fab(String heroTag) => find.byWidgetPredicate(
  (w) => w is FloatingActionButton && w.heroTag == heroTag,
);

/// 20 clients: enough to scroll on every size.
void _fakeClients() {
  final adapter = FakeAdapter((o) {
    if (o.method == 'GET' && o.path == '/clients') {
      return FakeReply(200, {
        'items': [
          for (var i = 1; i <= 20; i++)
            clientJson(id: 'c$i', name: 'Client numéro $i'),
        ],
        'nextCursor': null,
      });
    }
    return const FakeReply(404, {'code': 'NOT_FOUND', 'message': 'no route'});
  });
  getIt.registerSingleton<ClientsRepository>(
    ClientsRepository(
      ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = adapter,
      ),
    ),
  );
}

void _fakeOrders() {
  final adapter = FakeAdapter((o) {
    if (o.method == 'GET' && o.path == '/orders') {
      return FakeReply(200, {
        'items': [orderJson(status: 'DRAFT')],
        'nextCursor': null,
      });
    }
    if (o.method == 'GET' && o.path == '/orders/o1') {
      return FakeReply(200, orderJson(status: 'DRAFT'));
    }
    return const FakeReply(404, {'code': 'NOT_FOUND', 'message': 'no route'});
  });
  getIt.registerSingleton<OrdersRepository>(
    OrdersRepository(
      ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = adapter,
      ),
    ),
  );
}

void main() {
  setUp(() {
    getIt.registerSingleton<ConnectivityService>(_FakeConnectivity());
    TabBadges.reset();
  });
  tearDown(() => getIt.reset());

  const sizes = {'320x568': Size(320, 568), '360x640': phone360};
  for (final locale in ['ar', 'fr']) {
    for (final MapEntry(key: sizeName, value: size) in sizes.entries) {
      group('[$locale $sizeName]', () {
        testWidgets('chargements: new load, its sheet, unload the rest', (
          tester,
        ) async {
          fakeStockApi(baseRoutes());
          await _pump(
            tester,
            storekeeper(),
            '/storekeeper/loads',
            locale: locale,
            size: size,
          );
          final fab = _fab('new-load');
          expectHittable(tester, fab, 'new load button');
          await tester.tap(fab);
          await tester.pumpAndSettle();
          expectHittable(
            tester,
            find.byKey(const Key('choose-load')),
            'chargement',
          );
          final unload = find.byKey(const Key('choose-unload'));
          expectHittable(tester, unload, 'décharger le reste');
          await tester.tap(unload);
          await tester.pumpAndSettle();
          // Several trucks: the truck sheet, also above the bar.
          final truck = find.textContaining('CAM-01').last;
          expectHittable(tester, truck, 'truck choice');
          await tester.tap(truck);
          await tester.pumpAndSettle();
          expect(find.textContaining('page:new?'), findsOneWidget);
          expectNoOverflow(tester);
        });

        for (final (theme, bars) in [
          (ThemeMode.light, _Bars.homeIndicator),
          (ThemeMode.dark, _Bars.homeIndicator),
          (ThemeMode.light, _Bars.androidNavBar),
        ]) {
          testWidgets('clients (${theme.name}, ${bars.name}): round Nouveau '
              'client level with the Assistant, the last client clears both', (
            tester,
          ) async {
            _fakeClients();
            await _pump(
              tester,
              seller(),
              '/seller/clients',
              locale: locale,
              size: size,
              theme: theme,
              bars: bars,
            );
            final add = _fab('new-client');
            final assistant = _fab('assistant-fab');
            final tooltip = locale == 'ar' ? 'زبون جديد' : 'Nouveau client';
            expect(
              tester.widget<FloatingActionButton>(add).tooltip,
              tooltip,
              reason: 'screen readers still read it',
            );
            expect(find.byTooltip(tooltip), findsOneWidget);
            expect(
              find.descendant(of: add, matching: find.text(tooltip)),
              findsNothing,
              reason: 'icon only',
            );
            expect(
              find.descendant(
                of: add,
                matching: find.byIcon(Icons.person_add_alt_1_outlined),
              ),
              findsOneWidget,
            );
            final a = tester.getRect(add);
            final b = tester.getRect(assistant);
            expect(a.width, greaterThanOrEqualTo(56));
            expect(a.height, greaterThanOrEqualTo(56));
            expect(a.top, b.top, reason: 'same line: $a vs $b');
            expect(a.height, b.height, reason: 'same height');
            expect(a.overlaps(b), isFalse, reason: '$a overlaps $b');
            // The Assistant keeps its word where it fits (not at 320 dp in
            // Arabic).
            expect(
              find.descendant(
                of: assistant,
                matching: find.text(
                  locale == 'ar' ? 'اسأل المساعد' : 'Assistant',
                ),
              ),
              locale == 'ar' && size.width < 360
                  ? findsNothing
                  : findsOneWidget,
            );
            expectHittable(tester, add, 'Nouveau client');
            expectHittable(tester, assistant, 'Assistant');

            // The last client scrolls fully above both buttons.
            await tester.scrollUntilVisible(
              find.text('Client numéro 20'),
              300,
              scrollable: find
                  .descendant(
                    of: find.byType(ListView).last,
                    matching: find.byType(Scrollable),
                  )
                  .first,
            );
            await tester.drag(
              find.byType(ListView).last,
              const Offset(0, -2000),
            );
            await tester.pumpAndSettle();
            final last = tester.getRect(
              find.ancestor(
                of: find.text('Client numéro 20'),
                matching: find.byType(ClientTile),
              ),
            );
            // Scrolling hides the assistant's word; both buttons stay.
            final top = [
              tester.getRect(add).top,
              tester.getRect(assistant).top,
            ].reduce((x, y) => x < y ? x : y);
            expect(
              last.bottom,
              lessThanOrEqualTo(top),
              reason: 'last client $last under a button (top $top)',
            );
            expectNoOverflow(tester);
          });
        }

        testWidgets('inventaire: new count sheet, its start button', (
          tester,
        ) async {
          fakeStockApi(_inventoryRoutes());
          await _pump(
            tester,
            storekeeper(),
            '/storekeeper/inventory',
            locale: locale,
            size: size,
          );
          final fab = _fab('new-count');
          expectHittable(tester, fab, 'new count button');
          await tester.tap(fab);
          await tester.pumpAndSettle();
          expectHittable(
            tester,
            find.byKey(const Key('start-count')),
            'start count',
          );
          expectNoOverflow(tester);
        });

        testWidgets('pré-vendeur: an opened commande, its PDF and cancel '
            '(M-24)', (tester) async {
          _fakeOrders();
          await _pump(
            tester,
            prevendeur(),
            '/prevendeur/orders',
            locale: locale,
            size: size,
          );
          await tester.tap(find.textContaining('BC-2026-000044'));
          await tester.pumpAndSettle();
          final share = find.widgetWithIcon(
            InkWell,
            Icons.picture_as_pdf_outlined,
          );
          expectHittable(tester, share.first, 'Partager PDF');
          await tester.scrollUntilVisible(
            find.byIcon(Icons.cancel_outlined),
            200,
            scrollable: find
                .descendant(
                  of: find.byType(OrderResultView),
                  matching: find.byType(Scrollable),
                )
                .first,
          );
          await tester.pumpAndSettle();
          final cancel = find.widgetWithIcon(InkWell, Icons.cancel_outlined);
          expectHittable(tester, cancel.first, 'cancel commande');
          expectNoOverflow(tester);
        });
      });
    }
  }
}
