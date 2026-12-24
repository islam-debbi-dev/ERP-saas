import 'dart:async';
import 'dart:convert';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_screenutil/flutter_screenutil.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvynt_starter/core/design/design.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/connectivity_services.dart';
import 'package:orvynt_starter/core/helpers/money.dart';
import 'package:orvynt_starter/core/localization/app_localizations.dart';
import 'package:orvynt_starter/core/localization/locale_cubit.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/router/tab_routes.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/theme/app_theme_dark.dart';
import 'package:orvynt_starter/core/theme/app_theme_light.dart';
import 'package:orvynt_starter/core/theme/cubit/theme_cubit.dart';
import 'package:orvynt_starter/features/assistant/data/assistant_models.dart';
import 'package:orvynt_starter/features/assistant/logic/assistant_status_cubit.dart';
import 'package:orvynt_starter/features/catalog/ui/product_picker_screen.dart';
import 'package:orvynt_starter/features/load_requests/data/load_requests_repository.dart';
import 'package:orvynt_starter/features/load_requests/logic/my_load_requests_cubit.dart';
import 'package:orvynt_starter/features/load_requests/ui/load_request_widgets.dart';
import 'package:orvynt_starter/features/main_screen/ui/main_screen.dart';
import 'package:orvynt_starter/features/truck/data/truck_repository.dart';
import 'package:orvynt_starter/features/truck/ui/truck_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import '../truck/truck_test.dart' show meDayJson;
import 'load_request_fixtures.dart';

class _Link extends ConnectivityService {
  @override
  Future<void> init({VoidCallback? onReconnect}) async {}
}

const _noTournees = [Feature.mobileApp, Feature.warehouses];
const _all = [Feature.mobileApp, Feature.warehouses, Feature.tournees];

AuthUser vendeur({
  String role = Role.seller,
  List<String> features = _noTournees,
  List<String> permissions = const [Permission.loadRequest],
}) => person(role: role, features: features, permissions: permissions);

/// The API of one test.
class World {
  Json mine = mineJson();
  bool offline = false;
  FakeReply Function(RequestOptions o)? write;

  late final api = FakeApi((o) {
    if (o.path == '/me/day') return FakeReply(200, meDayJson());
    if (offline) return const FakeReply.fail(DioExceptionType.connectionError);
    if (o.path == '/load-requests/mine') return FakeReply(200, mine);
    if (o.path == '/load-requests/products') {
      return FakeReply(200, page([productJson('a')]));
    }
    return write!(o);
  });

  int reads(String path) => api.of(path).length;
}

String _ago(Duration d) => DateTime.now().toUtc().subtract(d).toIso8601String();

Json _handled(
  String status, {
  String? loaded,
  String? reason,
  String? transfer,
  Duration age = const Duration(minutes: 5),
}) => {
  ...itemJson(
    'r1',
    status: status,
    createdAt: _ago(age + const Duration(hours: 1)),
    decidedAt: _ago(age),
    lines: [lineJson('a', loaded: loaded)],
  ),
  'refuseReason': reason,
  if (transfer != null)
    'transfer': {'id': 't1', 'number': 'TR-2026-000009', 'status': transfer},
};

Json _pending({String qty = '10.000'}) => itemJson(
  'r1',
  createdAt: _ago(const Duration(minutes: 20)),
  lines: [lineJson('a', qty: qty)],
);

void main() {
  late World world;

  setUp(() => world = World());
  tearDown(() => getIt.reset());

  void register(AuthUser user) {
    getIt
      ..registerSingleton<ConnectivityService>(_Link())
      ..registerSingleton<TruckRepository>(TruckRepository(world.api.client))
      ..registerSingleton<LoadRequestsRepository>(world.api.repo);
    final app = MyLoadRequestsCubit(
      world.api.repo,
      TestSession(user),
      offline: ValueNotifier(false),
      dayAsOf: (_) async {},
    );
    getIt.registerSingleton<MyLoadRequestsCubit>(app);
    addTearDown(app.close);
  }

  Future<void> card(
    WidgetTester tester, {
    AuthUser? user,
    String locale = 'fr',
    ThemeMode theme = ThemeMode.light,
  }) async {
    final who = user ?? vendeur();
    register(who);
    await pumpScreen(
      tester,
      const TruckScreen(),
      user: who,
      locale: locale,
      themeMode: theme,
    );
  }

  /// The real shell and routes, on "Mon camion".
  Future<GoRouter> app(
    WidgetTester tester, {
    AuthUser? user,
    String locale = 'fr',
  }) async {
    final who = user ?? vendeur();
    register(who);
    rootBundle.clear();
    tester.view.physicalSize = phone360;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final path = truckPathFor(who.role);
    final router = GoRouter(
      navigatorKey: rootNavigatorKey,
      initialLocation: path,
      routes: [
        StatefulShellRoute.indexedStack(
          builder: (_, _, shell) =>
              MainScreen(role: who.role, navigationShell: shell),
          branches: [
            for (final tab in RoleScreens.tabs[who.role]!)
              StatefulShellBranch(
                routes: [
                  GoRoute(
                    path: tab.path,
                    builder: (_, _) => tab.path == path
                        ? tabPage(tab)
                        : Scaffold(body: Text('stub:${tab.path}')),
                    routes: tab.path == path ? tabSubRoutes(tab) : const [],
                  ),
                ],
              ),
          ],
        ),
      ],
    );
    addTearDown(router.dispose);
    await tester.pumpWidget(
      MultiBlocProvider(
        providers: [
          BlocProvider<SessionCubit>(create: (_) => FakeSession(who)),
          BlocProvider(create: (_) => ThemeCubit(ThemeMode.light)),
          BlocProvider(create: (_) => LocaleCubit(Locale(locale))),
          BlocProvider(
            create: (_) =>
                AssistantStatusCubit.seeded(AssistantStatus.unavailable),
          ),
        ],
        child: ScreenUtilInit(
          designSize: const Size(375, 812),
          minTextAdapt: true,
          builder: (_, _) => MaterialApp.router(
            theme: appThemeLight,
            darkTheme: appThemeDark,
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
    for (var i = 0; i < 250; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
      if (find.byType(Scaffold).evaluate().isNotEmpty) break;
    }
    await tester.pumpAndSettle();
    return router;
  }

  Future<void> tap(WidgetTester tester, Finder f) async {
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  Finder button(String key) => find.byKey(Key(key));

  group('card', () {
    testWidgets('nothing pending: the request button, 56 dp', (tester) async {
      await card(tester);
      expect(find.text('Demander un chargement'), findsOneWidget);
      expect(
        tester.getSize(button('load-request-new')).height,
        greaterThanOrEqualTo(56),
      );
      expect(button('load-request-mine'), findsNothing);
      expect(button('load-request-result'), findsNothing);
      expect(world.reads('/me/day'), 0, reason: 'no TOURNEES');
      expect(find.textContaining('tournées'), findsOneWidget);
      expect(
        tester.getTopLeft(button('load-request-new')).dy,
        lessThan(tester.getTopLeft(find.textContaining('tournées')).dy),
      );
      expectNoMoney(tester);
      expectNoOverflow(tester);
    });

    testWidgets('pending: waiting, lines, time, edit and cancel', (
      tester,
    ) async {
      world.mine = mineJson(pending: _pending());
      await card(tester);
      expect(find.text('En attente'), findsOneWidget);
      expect(find.text('1 ligne · il y a 20 min'), findsOneWidget);
      expect(button('load-request-edit'), findsOneWidget);
      expect(button('load-request-cancel'), findsOneWidget);
      expect(button('load-request-new'), findsNothing);
      expectNoMoney(tester);
    });

    testWidgets('cancel asks first; a retry keeps its key', (tester) async {
      var tries = 0;
      world.write = (_) => ++tries == 1
          ? lost
          : FakeReply(200, itemJson('r1', status: 'CANCELLED'));
      world.mine = mineJson(pending: _pending());
      await card(tester);
      for (var i = 0; i < 2; i++) {
        await tap(tester, button('load-request-cancel'));
        await tap(tester, button('load-request-confirm-cancel'));
      }
      final posts = world.api.of('/load-requests/r1/cancel');
      expect(posts, hasLength(2));
      expect(
        posts[1].headers['Idempotency-Key'],
        posts[0].headers['Idempotency-Key'],
      );
    });

    testWidgets('accepted unchanged', (tester) async {
      world.mine = mineJson(
        recent: [_handled('ACCEPTED', loaded: '10.000', transfer: 'VALIDATED')],
      );
      await card(tester);
      expect(find.text('Chargé'), findsOneWidget);
      expect(find.text('Quantités modifiées'), findsNothing);
      expect(button('load-request-new'), findsOneWidget);
      expect(button('load-request-mine'), findsOneWidget);
    });

    testWidgets('accepted with changes', (tester) async {
      world.mine = mineJson(
        recent: [_handled('ACCEPTED', loaded: '8.000', transfer: 'VALIDATED')],
      );
      await card(tester);
      expect(find.text('Quantités modifiées'), findsOneWidget);
    });

    testWidgets('cancelled chargement', (tester) async {
      world.mine = mineJson(
        recent: [_handled('ACCEPTED', loaded: '10.000', transfer: 'CANCELLED')],
      );
      await card(tester);
      expect(find.text('Chargement annulé'), findsOneWidget);
      expect(find.text('Chargé'), findsNothing);
    });

    for (final reason in ['Plus de stock', null]) {
      testWidgets('refused, reason: $reason', (tester) async {
        world.mine = mineJson(recent: [_handled('REFUSED', reason: reason)]);
        await card(tester);
        expect(find.text('Refusé'), findsOneWidget);
        expect(
          find.textContaining('Motif'),
          reason == null ? findsNothing : findsOneWidget,
        );
      });
    }

    testWidgets('result hidden after the next day, history stays', (
      tester,
    ) async {
      world.mine = mineJson(
        recent: [_handled('REFUSED', age: const Duration(days: 3))],
      );
      await card(tester);
      expect(button('load-request-result'), findsNothing);
      expect(button('load-request-mine'), findsOneWidget);
    });

    testWidgets('no truck', (tester) async {
      world.mine = {
        'vehicle': null,
        'warehouse': null,
        'pending': null,
        'recent': <Object>[],
      };
      await card(tester);
      expect(find.textContaining('superviseur'), findsOneWidget);
      expect(button('load-request-new'), findsNothing);
    });

    testWidgets('offline with nothing known, then retry', (tester) async {
      world.offline = true;
      await card(tester);
      expect(find.textContaining('Il faut une connexion'), findsOneWidget);
      world.offline = false;
      await tap(tester, find.text('Réessayer'));
      expect(button('load-request-new'), findsOneWidget);
    });

    testWidgets('stale: what was read stays, with a note', (tester) async {
      world.mine = mineJson(pending: _pending());
      await card(tester);
      world.offline = true;
      unawaited(getIt<MyLoadRequestsCubit>().refresh());
      await tester.pumpAndSettle();
      expect(find.text('En attente'), findsOneWidget);
      expect(find.textContaining('Pas à jour'), findsOneWidget);
    });

    for (final (name, user) in [
      ('right off', vendeur(permissions: [], features: _all)),
      (
        'module off',
        vendeur(features: const [Feature.mobileApp, Feature.tournees]),
      ),
    ]) {
      testWidgets('$name: no card, no call', (tester) async {
        await card(tester, user: user);
        expect(button('load-request-new'), findsNothing);
        expect(world.reads('/load-requests/mine'), 0);
        expect(world.reads('/me/day'), 1);
      });
    }

    testWidgets('STOCK_TRANSFER keeps its chargement buttons, no Demandes', (
      tester,
    ) async {
      await card(
        tester,
        user: vendeur(
          features: _all,
          permissions: [Permission.loadRequest, Permission.stockTransfer],
        ),
      );
      await tester.drag(find.byType(ListView).first, const Offset(0, -1500));
      await tester.pumpAndSettle();
      expect(button('my-truck-new-load'), findsOneWidget);
      expect(find.text('Demandes'), findsNothing);
    });

    testWidgets('an accepted request reloads the truck day', (tester) async {
      world.mine = mineJson(pending: _pending());
      await card(tester, user: vendeur(features: _all));
      final before = world.reads('/me/day');
      world.mine = mineJson(recent: [_handled('ACCEPTED', loaded: '10.000')]);
      unawaited(getIt<MyLoadRequestsCubit>().refresh());
      await tester.pumpAndSettle();
      expect(world.reads('/me/day'), before + 1);
    });

    for (final locale in ['ar', 'fr']) {
      for (final (theme, scale) in [
        (ThemeMode.light, 1.3),
        (ThemeMode.dark, 1.0),
      ]) {
        testWidgets('360 x 640 $locale ${theme.name} x$scale', (tester) async {
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
          world.mine = mineJson(
            pending: _pending(),
            recent: [_handled('REFUSED', reason: 'Stock', age: Duration.zero)],
          );
          await card(tester, locale: locale, theme: theme);
          expectNoOverflow(tester);
          expectNoMoney(tester);
        });
      }
    }
  });

  group('screens', () {
    Future<void> addProduct(WidgetTester tester) async {
      await tap(tester, button('load-request-add'));
      await tap(tester, find.text('Product a'));
      await tap(
        tester,
        find.descendant(
          of: find.byType(AddProductSheet),
          matching: find.byType(AppButton),
        ),
      );
      await tap(tester, find.byIcon(Icons.checklist_rtl));
    }

    Future<void> typed(WidgetTester tester) async {
      await tap(tester, button('load-request-new'));
      await addProduct(tester);
    }

    testWidgets('new request: add, warning over stock, send', (tester) async {
      world.write = (_) => FakeReply(201, itemJson('r1'));
      await app(tester);
      await typed(tester);
      expect(find.text('Product a'), findsOneWidget);
      expect(find.textContaining('Au dépôt'), findsOneWidget);
      expect(find.textContaining('Plus que le stock'), findsNothing);
      for (var i = 0; i < 10; i++) {
        await tester.tap(find.byIcon(Icons.add_rounded));
      }
      await tester.pumpAndSettle();
      expect(find.textContaining('Plus que le stock'), findsOneWidget);
      expectNoMoney(tester);
      expectNoOverflow(tester);
      world.mine = mineJson(pending: _pending(qty: '11.000'));
      await tap(tester, button('load-request-send'));
      final post = world.api.of('/load-requests', 'POST').single;
      expect((post.body as Map)['lines'], [
        {'productId': 'a', 'unitId': 'u-crt', 'qty': '11.000'},
      ]);
      expect(find.text('En attente'), findsOneWidget);
    });

    testWidgets('lost answer: lines stay, locked, same key and body', (
      tester,
    ) async {
      var tries = 0;
      world.write = (_) => ++tries == 1 ? lost : FakeReply(201, itemJson('r1'));
      await app(tester);
      await typed(tester);
      await tap(tester, button('load-request-send'));
      expect(find.textContaining('aucun risque de doublon'), findsOneWidget);
      expect(find.text('Product a'), findsOneWidget);
      await tap(tester, button('load-request-send'));
      final posts = world.api.of('/load-requests', 'POST');
      expect(jsonEncode(posts[1].body), jsonEncode(posts[0].body));
      expect(
        posts[1].headers['Idempotency-Key'],
        posts[0].headers['Idempotency-Key'],
      );
    });

    testWidgets('server error: one button to check', (tester) async {
      world.write = (_) => const FakeReply(500, {'code': 'INTERNAL_ERROR'});
      await app(tester);
      await typed(tester);
      await tap(tester, button('load-request-send'));
      expect(button('load-request-send'), findsNothing);
      await tap(tester, find.text('Vérifier'));
      expect(button('load-request-send'), findsOneWidget);
    });

    testWidgets('leaving with typed lines asks first', (tester) async {
      await app(tester);
      await typed(tester);
      await tap(tester, find.byType(BackButton));
      expect(find.text('Quitter sans enregistrer ?'), findsOneWidget);
      await tap(tester, find.text('Rester'));
      expect(find.text('Product a'), findsOneWidget);
    });

    testWidgets('already open: the button opens the pending one', (
      tester,
    ) async {
      world.write = (_) => refused('LOAD_REQUEST_ALREADY_OPEN', {'id': 'r1'});
      await app(tester);
      await typed(tester);
      world.mine = mineJson(pending: _pending(qty: '4.000'));
      await tap(tester, button('load-request-send'));
      await tap(tester, find.text('Ouvrir la demande en attente'));
      expect(find.text('Modifier la demande'), findsOneWidget);
      expect(find.text('Enregistrer'), findsOneWidget);
    });

    testWidgets('edit, handled meanwhile: back to Mon camion', (tester) async {
      world.write = (_) => refused('LOAD_REQUEST_NOT_PENDING');
      world.mine = mineJson(pending: _pending());
      await app(tester);
      await tap(tester, button('load-request-edit'));
      world.mine = mineJson(recent: [_handled('REFUSED')]);
      await tap(tester, button('load-request-send'));
      await tap(tester, find.text('Retour à Mon camion'));
      expect(button('load-request-new'), findsOneWidget);
    });

    testWidgets('edit conflict: the new version on demand', (tester) async {
      world.write = (_) => refused('LOAD_REQUEST_CHANGED');
      world.mine = mineJson(pending: _pending());
      await app(tester);
      await tap(tester, button('load-request-edit'));
      await tap(tester, find.byIcon(Icons.add_rounded));
      world.mine = mineJson(
        pending: itemJson('r1', version: 2, lines: [lineJson('a', qty: '3')]),
      );
      await tap(tester, button('load-request-send'));
      expect(find.text('La demande a été modifiée.'), findsOneWidget);
      // What was typed stays.
      expect(find.text(Qty.format(Decimal.fromInt(11))), findsOneWidget);
      await tap(tester, find.text('Voir la nouvelle version'));
      expect(find.text(Qty.format(Decimal.fromInt(3))), findsOneWidget);
    });

    for (final locale in ['ar', 'fr']) {
      testWidgets('list and detail in $locale: a line at 0', (tester) async {
        final handled = _handled('ACCEPTED', transfer: 'VALIDATED');
        handled['lines'] = [
          lineJson('a', loaded: '8.000'),
          lineJson('b', loaded: '0.000'),
        ];
        world.mine = mineJson(recent: [handled]);
        final router = await app(tester, locale: locale);
        await tap(tester, button('load-request-mine'));
        expectNoMoney(tester);
        expectNoOverflow(tester);
        router.push('/seller/truck/requests/r1');
        await tester.pumpAndSettle();
        expect(find.textContaining('TR-2026-000009'), findsOneWidget);
        expect(find.byIcon(Icons.edit_outlined), findsOneWidget);
        if (locale == 'fr') {
          expect(find.text('Non chargé'), findsOneWidget);
          expect(find.text('Quantité modifiée'), findsOneWidget);
        }
        expectNoMoney(tester);
        expectNoOverflow(tester);
      });
    }

    testWidgets('the form in ar with large text', (tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      world.mine = mineJson(pending: _pending(qty: '40.000'));
      await app(tester, locale: 'ar');
      await tap(tester, button('load-request-edit'));
      expectNoOverflow(tester);
      expectNoMoney(tester);
    });

    testWidgets('a livreur has the same screens', (tester) async {
      await app(tester, user: vendeur(role: Role.livreur));
      await tap(tester, button('load-request-new'));
      expect(button('load-request-add'), findsOneWidget);
    });
  });

  testWidgets('reads every minute only while really on view', (tester) async {
    world.mine = mineJson(pending: _pending());
    final router = await app(tester);
    int reads() => world.reads('/load-requests/mine');
    Future<void> minute() async {
      await tester.pump(const Duration(seconds: 60));
      await tester.pumpAndSettle();
    }

    var n = reads();
    await minute();
    expect(reads(), n + 1, reason: 'on view');

    router.go('/seller/more');
    await tester.pumpAndSettle();
    n = reads();
    await minute();
    expect(reads(), n, reason: 'another tab');
    router.go('/seller/truck');
    await tester.pumpAndSettle();
    expect(reads(), n + 1, reason: 'back: at once');

    router.push('/seller/truck/requests');
    await tester.pumpAndSettle();
    n = reads();
    await minute();
    expect(reads(), n, reason: 'a page covers it');
    router.pop();
    await tester.pumpAndSettle();
    expect(reads(), n + 1);
  });
}
