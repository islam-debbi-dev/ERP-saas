import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/money.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/today/data/field_home_repository.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/today/ui/today_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';

/// Phase 40g item 1: the Aujourd'hui tab of the vendeur and the pré-vendeur
/// is his home. Answers are the API samples of task 01 (seeded test data,
/// API day 2027-03-10); every figure on screen is one of their strings.
final Map<String, dynamic> samples =
    jsonDecode(File('test/fixtures/phase40g_samples.json').readAsStringSync())
        as Map<String, dynamic>;

Map<String, dynamic> sample(String key) =>
    jsonDecode(jsonEncode((samples[key] as Map<String, dynamic>)['response']))
        as Map<String, dynamic>;

/// Same answers for the pré-vendeur: his today (no truck), his routes (one
/// visit with commande today) and his month.
Map<String, dynamic> prevendeurRoutes() {
  final r = sample('vendeur.routes');
  for (final day in r['items'] as List<dynamic>) {
    final d = day as Map<String, dynamic>;
    if (d['date'] == '2027-03-10') {
      d['visited'] = 1;
      d['productive'] = 1;
    }
  }
  return r;
}

Map<String, dynamic> withoutObjectif() {
  final o = sample('vendeur.objectives');
  o['targetsAvailable'] = false;
  final totals = o['totals'] as Map<String, dynamic>;
  for (final side in ['caisses', 'da', 'factures']) {
    final f = totals[side] as Map<String, dynamic>;
    for (final k in [
      'objectif',
      'percent',
      'remainingPerDay',
      'landingPercent',
    ]) {
      f[k] = null;
    }
  }
  for (final p in o['products'] as List<dynamic>) {
    for (final side in ['caisses', 'da']) {
      final f = (p as Map<String, dynamic>)[side] as Map<String, dynamic>;
      f['objectif'] = null;
      f['percent'] = null;
      f['remainingPerDay'] = null;
    }
  }
  return o;
}

Map<String, dynamic> dayView(String date, {bool future = false}) {
  final v = sample('vendeur.routeDay');
  v['date'] = date;
  if (future) {
    for (final s in v['stops'] as List<dynamic>) {
      (s as Map<String, dynamic>)['status'] = 'NOT_VISITED';
    }
    v['visited'] = 0;
    v['productive'] = 0;
  }
  v['offPlan'] = [
    {
      'position': null,
      'client': {
        'id': 'off-1',
        'code': 'KQ99',
        'name': 'Client hors plan',
        'commune': "M'Sila",
        'communeCode': 2801,
      },
      'status': 'VISITED_SALE',
      'reason': null,
      'paymentOnly': false,
      'added': false,
      'offPlan': true,
    },
  ];
  return v;
}

class Api {
  Api({
    required this.today,
    required this.routes,
    this.objectives,
    this.todayStatus = 200,
  });

  final Map<String, dynamic> today;
  final Map<String, dynamic> routes;
  final Map<String, dynamic>? objectives;
  final int todayStatus;
  late final FakeAdapter adapter = FakeAdapter(_reply);

  FakeReply _reply(RequestOptions o) {
    final p = o.path;
    if (p == '/me/today') {
      return todayStatus == 200
          ? FakeReply(200, today)
          : FakeReply(todayStatus, {'code': 'INTERNAL', 'message': 'x'});
    }
    if (p == '/me/routes') return FakeReply(200, routes);
    if (p == '/stats/objectives') return FakeReply(200, objectives);
    final m = RegExp(
      r'^/me/routes/[^/]+/days/(\d{4}-\d{2}-\d{2})$',
    ).firstMatch(p);
    if (m != null) {
      final date = m.group(1)!;
      return FakeReply(
        200,
        dayView(date, future: date.compareTo('2027-03-10') > 0),
      );
    }
    return const FakeReply(404, {'code': 'NOT_FOUND', 'message': 'x'});
  }

  void register() {
    final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter;
    final client = ApiClient(dio: dio);
    getIt.registerSingleton<TodayRepository>(TodayRepository(client));
    getIt.registerSingleton<FieldHomeRepository>(
      FieldHomeRepository.of(client),
    );
  }
}

AuthUser statsSeller() => seller(
  features: const [
    Feature.mobileApp,
    Feature.tournees,
    Feature.warehouses,
    Feature.packaging,
    Feature.incentives,
    Feature.distributionStats,
  ],
);

/// All the text on screen, isolates removed.
String screenText(WidgetTester tester) =>
    [
          for (final w in tester.widgetList<Text>(find.byType(Text)))
            w.data ?? w.textSpan?.toPlainText() ?? '',
          for (final w in tester.widgetList<RichText>(find.byType(RichText)))
            w.text.toPlainText(),
        ]
        .join('\n')
        .replaceAll(Money.ltrIsolateStart, '')
        .replaceAll(Money.ltrIsolateEnd, '')
        // No-break and narrow spaces of the money format read as spaces.
        .replaceAll('\u00a0', ' ')
        .replaceAll('\u202f', ' ');

Future<void> scrollTo(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(
    f,
    200,
    scrollable: find
        .descendant(
          of: find.byKey(const Key('home-list')),
          matching: find.byType(Scrollable),
        )
        .first,
  );
  await tester.pumpAndSettle();
}

Future<void> pickDate(WidgetTester tester, String date) async {
  final f = find.byKey(Key('strip-$date'));
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 30)),
  );
  await tester.pumpAndSettle();
}

void main() {
  tearDown(() => getIt.reset());

  group('vendeur home', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('with an objectif, $locale 360', (tester) async {
        Api(
          today: sample('vendeur.today'),
          routes: sample('vendeur.routes'),
          objectives: sample('vendeur.objectives'),
        ).register();
        await pumpScreen(
          tester,
          const TodayScreen(),
          locale: locale,
          user: statsSeller(),
        );
        // The strip: 15 dates, today selected, its route and counts.
        expect(find.byKey(const Key('date-strip')), findsOneWidget);
        expect(
          find.byWidgetPredicate(
            (w) =>
                w.key is ValueKey<String> &&
                (w.key! as ValueKey<String>).value.startsWith('strip-'),
          ),
          findsNWidgets(15),
        );
        final todayItem = find.byKey(const Key('strip-2027-03-10'));
        expect(
          tester
              .widget<Semantics>(
                find
                    .ancestor(of: todayItem, matching: find.byType(Semantics))
                    .first,
              )
              .properties
              .selected,
          isTrue,
        );
        expect(tester.getSize(todayItem).height, greaterThanOrEqualTo(44));
        expect(tester.getSize(todayItem).width, greaterThanOrEqualTo(44));
        // A date without a route says so; one with a route has its name.
        expect(
          find.descendant(
            of: find.byKey(const Key('strip-2027-03-09')),
            matching: find.text('Route 19'),
          ),
          findsOneWidget,
        );

        // Today: truck, route, canal, communes, visits.
        final text = screenText(tester);
        expect(text, contains('Camion 16'));
        expect(text, contains('Route 19'));
        expect(text, contains('Détail'));
        expect(text, contains("M'Sila"));
        expect(find.byKey(const Key('home-visits')), findsOneWidget);

        // The month: % of the objectif (DA basis), reste à faire par jour,
        // Nb BL, per product in the API's order.
        await scrollTo(tester, find.byKey(const Key('home-objectif')));
        final month = screenText(tester);
        expect(month, contains('40,0 %'));
        expect(month, contains('901,89'));
        await scrollTo(tester, find.byKey(const Key('home-nb-bl')));
        expect(
          screenText(tester),
          contains(locale == 'fr' ? 'Factures (BL) ce mois' : ''),
        );
        await scrollTo(tester, find.byKey(const Key('home-products')));
        final products = tester
            .widgetList<Text>(find.byKey(const Key('home-product-label')))
            .map((t) => t.data)
            .toList();
        expect(products, [
          'KQ-1796347512976-10 · Jus orange',
          'KQ-1796347513071-11 · Eau 1,5 L',
        ]);
        expect(screenText(tester), contains('50,0 %'));
        expect(screenText(tester), contains('25,0 %'));

        // Phase 39 is still there: the stops of today with their balance.
        await scrollTo(tester, find.byType(StopTile).first);
        expect(find.byType(StopTile), findsWidgets);
        expectNoOverflow(tester);
      });
    }

    for (final locale in ['ar', 'fr']) {
      testWidgets('without an objectif (API null), $locale 360', (
        tester,
      ) async {
        Api(
          today: sample('vendeur.today'),
          routes: sample('vendeur.routes'),
          objectives: withoutObjectif(),
        ).register();
        await pumpScreen(
          tester,
          const TodayScreen(),
          locale: locale,
          user: statsSeller(),
        );
        await scrollTo(tester, find.byKey(const Key('home-no-objectif')));
        if (locale == 'fr') {
          expect(find.text("Pas d'objectif pour ce mois"), findsOneWidget);
        }
        expect(find.byKey(const Key('home-objectif')), findsNothing);
        await scrollTo(tester, find.byKey(const Key('home-nb-bl')));
        expect(screenText(tester), isNot(contains('40,0 %')));
        expectNoOverflow(tester);
      });
    }

    testWidgets('without DISTRIBUTION_STATS: no month, the day still shows', (
      tester,
    ) async {
      final api = Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
      )..register();
      await pumpScreen(tester, const TodayScreen(), locale: 'fr');
      expect(find.byKey(const Key('home-month')), findsNothing);
      expect(find.byType(StopTile), findsWidgets);
      expect(
        api.adapter.sent.where((r) => r.path == '/stats/objectives'),
        isEmpty,
      );
      expectNoOverflow(tester);
    });

    testWidgets('asks the API with its own day: routes ±7, month', (
      tester,
    ) async {
      final api = Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
        objectives: sample('vendeur.objectives'),
      )..register();
      await pumpScreen(
        tester,
        const TodayScreen(),
        locale: 'fr',
        user: statsSeller(),
      );
      final routes = api.adapter.sent.firstWhere((r) => r.path == '/me/routes');
      expect(routes.query['from'], '2027-03-03');
      expect(routes.query['to'], '2027-03-17');
      final month = api.adapter.sent.firstWhere(
        (r) => r.path == '/stats/objectives',
      );
      expect(month.query['period'], '2027-03');
    });

    testWidgets('an error shows the retry state', (tester) async {
      Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
        todayStatus: 500,
      ).register();
      await pumpScreen(tester, const TodayScreen(), locale: 'fr');
      expect(find.text('Réessayer'), findsOneWidget);
      expectNoOverflow(tester);
    });
  });

  group('pre-vendeur home', () {
    for (final locale in ['fr', 'ar']) {
      testWidgets(
        'commandes of today, BL of his commandes, no truck, $locale',
        (tester) async {
          Api(
            today: sample('prevendeur.today'),
            routes: prevendeurRoutes(),
            objectives: sample('vendeur.objectives'),
          ).register();
          await pumpScreen(
            tester,
            const TodayScreen(),
            locale: locale,
            user: prevendeur(),
          );
          expect(find.byKey(const Key('today-truck')), findsNothing);
          expect(find.byIcon(Icons.local_shipping_outlined), findsNothing);
          expect(screenText(tester), contains('Route 20'));
          await scrollTo(tester, find.byKey(const Key('home-orders-today')));
          if (locale == 'fr') {
            expect(
              find.text('Visites avec commande aujourd\'hui'),
              findsOneWidget,
            );
          }
          await scrollTo(tester, find.byKey(const Key('home-orders-bl')));
          if (locale == 'fr') {
            expect(find.text('BL de vos commandes ce mois'), findsOneWidget);
          }
          expect(find.byKey(const Key('home-nb-bl')), findsNothing);
          expectNoOverflow(tester);
        },
      );
    }
  });

  group('another date', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('a past day is read only, $locale 360', (tester) async {
        final opened = <String>[];
        Api(
          today: sample('vendeur.today'),
          routes: sample('vendeur.routes'),
          objectives: sample('vendeur.objectives'),
        ).register();
        await pumpScreen(
          tester,
          TodayScreen(
            onOpenClientId: (_, id) async {
              opened.add(id);
              return null;
            },
          ),
          locale: locale,
          user: statsSeller(),
        );
        await pickDate(tester, '2027-03-09');
        expect(find.byKey(const Key('day-readonly')), findsOneWidget);
        expect(find.byKey(const Key('day-stop')), findsNWidgets(3));
        // Status chips: icon and word.
        expect(find.byKey(const Key('chip-noSale')), findsOneWidget);
        expect(find.byKey(const Key('chip-sale')), findsNWidgets(2));
        expect(find.byKey(const Key('chip-offPlan')), findsOneWidget);
        if (locale == 'fr') {
          expect(find.text('Visité sans vente'), findsOneWidget);
          expect(find.text('Hors plan'), findsOneWidget);
        }
        await tester.tap(find.byKey(const Key('day-stop')).first);
        await tester.pumpAndSettle();
        expect(opened, isEmpty);
        expect(find.byType(FilledButton), findsNothing);
        expect(find.byType(StopTile), findsNothing);
        expectNoOverflow(tester);
      });
    }

    testWidgets('a future day: stops in order, tap opens the client', (
      tester,
    ) async {
      final opened = <String>[];
      Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
        objectives: sample('vendeur.objectives'),
      ).register();
      await pumpScreen(
        tester,
        TodayScreen(
          onOpenClientId: (_, id) async {
            opened.add(id);
            return null;
          },
        ),
        locale: 'fr',
        user: statsSeller(),
      );
      await pickDate(tester, '2027-03-16');
      expect(find.byKey(const Key('day-readonly')), findsNothing);
      expect(find.byKey(const Key('chip-notVisited')), findsNWidgets(2));
      expect(find.text('Non visité'), findsNWidgets(2));
      await tester.tap(find.byKey(const Key('day-stop')).first);
      await tester.pumpAndSettle();
      expect(opened, ['bdae5a9b-86b1-4a51-b6bd-26b53de25a00']);
      expectNoOverflow(tester);
    });

    testWidgets('a date without a route says so', (tester) async {
      Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
      ).register();
      await pumpScreen(tester, const TodayScreen(), locale: 'fr');
      await pickDate(tester, '2027-03-11');
      expect(find.text('Pas de route ce jour'), findsOneWidget);
      expectNoOverflow(tester);
    });
  });
}
