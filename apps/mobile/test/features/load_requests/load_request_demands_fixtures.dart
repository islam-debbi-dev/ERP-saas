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
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/router/role_screens.dart';
import 'package:orvynt_starter/core/router/tab_badges.dart';
import 'package:orvynt_starter/core/router/tab_routes.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/theme/app_theme_dark.dart';
import 'package:orvynt_starter/core/theme/app_theme_light.dart';
import 'package:orvynt_starter/core/theme/cubit/theme_cubit.dart';
import 'package:orvynt_starter/features/assistant/data/assistant_models.dart';
import 'package:orvynt_starter/features/assistant/logic/assistant_status_cubit.dart';
import 'package:orvynt_starter/features/load_requests/data/load_requests_repository.dart';
import 'package:orvynt_starter/features/load_requests/logic/pending_requests_cubit.dart';
import 'package:orvynt_starter/features/main_screen/ui/main_screen.dart';
import 'package:orvynt_starter/features/stock_transfers/data/stock_transfers_repository.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import '../stock_transfers/transfer_fixtures.dart'
    show summaryJson, transferJson, warehousesJson;
import 'load_request_fixtures.dart';

class Link extends ConnectivityService {
  @override
  Future<void> init({VoidCallback? onReconnect}) async {}
}

AuthUser keeper({
  String role = Role.storekeeper,
  List<String> permissions = const [Permission.stockTransfer],
}) => person(
  role: role,
  permissions: permissions,
  features: const [Feature.mobileApp, Feature.warehouses, Feature.tournees],
);

/// A row of `GET /load-requests`.
Json requestRow(
  String id, {
  String status = 'PENDING',
  String truck = 'Hyundai HD35',
  String name = 'Karim',
  int lines = 2,
  Duration age = const Duration(minutes: 20),
}) {
  final at = DateTime.now().toUtc().subtract(age).toIso8601String();
  return {
    'id': id,
    'status': status,
    'truck': {'id': 'v1', 'name': truck, 'code': 'CAM-01'},
    'requester': {'id': 'u9', 'fullName': name},
    'createdAt': at,
    'updatedAt': at,
    'version': 1,
    'lineCount': lines,
    'decidedAt': status == 'PENDING' ? null : at,
  };
}

/// The request after it was handled.
Json handledDetail(
  String status, {
  String? loadedA = '10.000',
  String? loadedB = '5.000',
  String? reason,
}) => {
  ...detailJson(
    status: status,
    lines: [
      {...detailLine('a'), 'loadedQty': status == 'ACCEPTED' ? loadedA : null},
      {
        ...detailLine('b', qty: '5.000'),
        'loadedQty': status == 'ACCEPTED' ? loadedB : null,
      },
    ],
  ),
  'decidedAt': '2026-12-20T09:00:00.000Z',
  'refuseReason': reason,
  'transfer': status == 'ACCEPTED'
      ? {'id': 't9', 'number': 'TR-2026-000040', 'status': 'VALIDATED'}
      : null,
};

/// The API of one test.
class Depot {
  List<Json> pending = [requestRow('r1')];
  List<Json> handled = [];
  String? nextHandled;
  Json detail = detailJson();
  bool offline = false;
  bool listDown = false;
  List<Json> day = [];
  FakeReply Function(RequestOptions o)? write;

  late final api = FakeApi((o) {
    if (offline) return const FakeReply.fail(DioExceptionType.connectionError);
    if (o.method != 'GET') return write!(o);
    final query = o.queryParameters;
    switch (o.path) {
      case '/load-requests/count':
        return FakeReply(200, {'pending': pending.length});
      case '/load-requests':
        if (listDown) {
          return const FakeReply(500, {'code': 'INTERNAL_ERROR'});
        }
        if (query['status'] == 'PENDING') {
          return FakeReply(200, page(pending));
        }
        return query['cursor'] == null
            ? FakeReply(200, page(handled, nextHandled))
            : FakeReply(200, page([requestRow('old', status: 'REFUSED')]));
      case '/load-requests/r1':
        return FakeReply(200, detail);
      case '/units':
        return const FakeReply(200, [
          {'code': 'CRT', 'allowsDecimal': false},
          {'code': 'PCE', 'allowsDecimal': false},
          {'code': 'KG', 'allowsDecimal': true},
        ]);
      case '/warehouses':
        return FakeReply(200, warehousesJson());
      case '/stock-transfers':
        return FakeReply(200, page(query['status'] == 'DRAFT' ? [] : day));
      case '/stock-transfers/t9':
        return FakeReply(200, transferJson());
    }
    return const FakeReply(404, {'code': 'NOT_FOUND'});
  });

  int reads(String path, [String? status]) => api
      .of(path, 'GET')
      .where((r) => status == null || r.query['status'] == status)
      .length;

  /// Accept and the lists move on.
  void decided(Json result) {
    detail = result;
    pending = [];
    handled = [requestRow('r1', status: result['status'] as String)];
    day = [summaryJson(id: 't9', number: 'TR-2026-000040')];
  }

  void register(AuthUser user, TestSession session) {
    final link = Link();
    final cubit = PendingRequestsCubit(
      api.repo,
      session,
      offline: link.isOffline,
    );
    getIt
      ..registerSingleton<ConnectivityService>(link)
      ..registerSingleton<LoadRequestsRepository>(api.repo)
      ..registerSingleton<StockTransfersRepository>(
        StockTransfersRepository(api.client),
      )
      ..registerSingleton<PendingRequestsCubit>(cubit);
    addTearDown(cubit.close);
    addTearDown(TabBadges.reset);
  }
}

/// The real shell and routes of [user], on [location].
Future<GoRouter> pumpShell(
  WidgetTester tester,
  Depot depot, {
  AuthUser? user,
  String locale = 'fr',
  ThemeMode theme = ThemeMode.light,
  String? location,
  double ratio = 1,
}) async {
  final who = user ?? keeper();
  final session = TestSession(who);
  depot.register(who, session);
  rootBundle.clear();
  tester.view.physicalSize = phone360 * ratio;
  tester.view.devicePixelRatio = ratio;
  addTearDown(tester.view.reset);
  final tabs = RoleScreens.tabs[who.role]!;
  final router = GoRouter(
    navigatorKey: rootNavigatorKey,
    initialLocation: location ?? tabs.first.path,
    routes: [
      StatefulShellRoute.indexedStack(
        builder: (_, _, shell) =>
            MainScreen(role: who.role, navigationShell: shell),
        branches: [
          for (final tab in tabs)
            StatefulShellBranch(
              routes: [
                GoRoute(
                  path: tab.path,
                  builder: (_, _) => tab.path == '/storekeeper/loads'
                      ? tabPage(tab)
                      : Scaffold(body: Text('stub:${tab.path}')),
                  routes:
                      tab.path == '/storekeeper/loads' ||
                          tab.path.endsWith('/truck') ||
                          tab.path == '/supervisor/more'
                      ? tabSubRoutes(tab)
                      : const [],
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
        BlocProvider<SessionCubit>(create: (_) => session),
        BlocProvider(create: (_) => ThemeCubit(theme)),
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
