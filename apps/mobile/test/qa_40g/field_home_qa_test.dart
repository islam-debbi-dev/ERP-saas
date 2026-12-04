import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/today/data/field_home_repository.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/today/ui/today_screen.dart';

import '../features/today/field_home_test.dart'
    show Api, sample, screenText, statsSeller, pickDate;
import '../helpers/fake_adapter.dart';
import '../helpers/pump_app.dart';

/// Phase 40g QA (task 06q): what the tests of task 03 do not prove on the
/// vendeur and pré-vendeur home. Very large amounts and long Arabic names at
/// 360, the network down, the API day at a month or year end, a Friday.

const _longAr =
    'مؤسسة الإخوة بن عبد الرحمان للتجارة بالجملة والتوزيع في ولاية المسيلة';
const _bigDa = '999999999.99';
const _bigCaisses = '123456789.123';

/// Every money string (2 decimals) becomes a 12 digit amount, every
/// quantity (3 decimals) a 9 digit one, every name a long Arabic one.
Object? _stress(Object? v, [String? key]) {
  if (v is Map<String, dynamic>) {
    return {for (final e in v.entries) e.key: _stress(e.value, e.key)};
  }
  if (v is List) return [for (final x in v) _stress(x, key)];
  if (v is String) {
    if (RegExp(r'^-?\d+\.\d{2}$').hasMatch(v)) return _bigDa;
    if (RegExp(r'^-?\d+\.\d{3}$').hasMatch(v)) return _bigCaisses;
    if (const {'name', 'label', 'commune', 'fullName'}.contains(key)) {
      return '$_longAr $v';
    }
  }
  return v;
}

Map<String, dynamic> _s(String key) =>
    _stress(sample(key)) as Map<String, dynamic>;

/// Scrolls the home list to its end, checking for a layout error at each
/// step (a lazy list only lays out what is on screen).
Future<void> _scrollAll(
  WidgetTester tester, {
  Key key = const Key('home-list'),
}) async {
  final list = find.byKey(key);
  for (var i = 0; i < 40; i++) {
    expectNoOverflow(tester);
    await tester.drag(list, const Offset(0, -300));
    await tester.pumpAndSettle();
  }
  expectNoOverflow(tester);
}

/// The same answers on another API day (`/me/today` day and the
/// objectives' calendar), to check the month and year ends.
Api _apiOn(String day) {
  final today = sample('vendeur.today')..['day'] = day;
  final o = sample('vendeur.objectives');
  (o['calendar'] as Map<String, dynamic>)['today'] = day;
  return Api(today: today, routes: const {'items': <Object>[]}, objectives: o);
}

void main() {
  tearDown(() => getIt.reset());

  group('very large amounts and long Arabic names at 360', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('vendeur home, whole list, $locale', (tester) async {
        Api(
          today: _s('vendeur.today'),
          routes: _s('vendeur.routes'),
          objectives: _s('vendeur.objectives'),
        ).register();
        await pumpScreen(
          tester,
          const TodayScreen(),
          locale: locale,
          user: statsSeller(),
        );
        expectNoOverflow(tester);
        await _scrollAll(tester);
        // The 12 digit amount is drawn whole somewhere (never cut).
        expect(screenText(tester), isNot(contains('…')));
      });
    }

    testWidgets('pré-vendeur home, whole list, ar', (tester) async {
      Api(
        today: _s('prevendeur.today'),
        routes: _s('vendeur.routes'),
        objectives: _s('vendeur.objectives'),
      ).register();
      await pumpScreen(
        tester,
        const TodayScreen(),
        locale: 'ar',
        user: prevendeur(),
      );
      await _scrollAll(tester);
    });

    testWidgets('a past day with long names, ar', (tester) async {
      Api(
        today: _s('vendeur.today'),
        routes: _s('vendeur.routes'),
        objectives: _s('vendeur.objectives'),
      ).register();
      await pumpScreen(
        tester,
        const TodayScreen(),
        locale: 'ar',
        user: statsSeller(),
      );
      await pickDate(tester, '2027-03-09');
      await _scrollAll(tester, key: const ValueKey('2027-03-09'));
    });
  });

  group('the pré-vendeur never sees a truck, a sale or a versement', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('home, $locale', (tester) async {
        // Even if the API sent a vehicle (it does not for him today).
        Api(
          today: sample('vendeur.today'),
          routes: sample('vendeur.routes'),
          objectives: sample('vendeur.objectives'),
        ).register();
        await pumpScreen(
          tester,
          const TodayScreen(),
          locale: locale,
          user: prevendeur(),
        );
        for (var i = 0; i < 30; i++) {
          expect(find.byIcon(Icons.local_shipping_outlined), findsNothing);
          expect(find.byIcon(Icons.payments_outlined), findsNothing);
          expect(find.byIcon(Icons.point_of_sale_outlined), findsNothing);
          if (locale == 'fr') {
            final t = screenText(tester);
            expect(t, isNot(contains('Camion')));
            expect(t, isNot(contains('Versement')));
          }
          await tester.drag(
            find.byKey(const Key('home-list')),
            const Offset(0, -300),
          );
          await tester.pumpAndSettle();
        }
      });
    }
  });

  group('network down', () {
    testWidgets('offline on /me/today: the retry state, no crash', (
      tester,
    ) async {
      final adapter = FakeAdapter(
        (_) => const FakeReply.fail(DioExceptionType.connectionError),
      );
      final client = ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = adapter,
      );
      getIt.registerSingleton<TodayRepository>(TodayRepository(client));
      getIt.registerSingleton<FieldHomeRepository>(
        FieldHomeRepository.of(client),
      );
      await pumpScreen(
        tester,
        const TodayScreen(),
        locale: 'fr',
        user: statsSeller(),
      );
      expect(find.text('Réessayer'), findsOneWidget);
      expectNoOverflow(tester);
    });

    testWidgets('month fails offline, the day still shows with a retry', (
      tester,
    ) async {
      final today = sample('vendeur.today');
      final routes = sample('vendeur.routes');
      final adapter = FakeAdapter((o) {
        if (o.path == '/me/today') return FakeReply(200, today);
        if (o.path == '/me/routes') return FakeReply(200, routes);
        return const FakeReply.fail(DioExceptionType.connectionTimeout);
      });
      final client = ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = adapter,
      );
      getIt.registerSingleton<TodayRepository>(TodayRepository(client));
      getIt.registerSingleton<FieldHomeRepository>(
        FieldHomeRepository.of(client),
      );
      await pumpScreen(
        tester,
        const TodayScreen(),
        locale: 'fr',
        user: statsSeller(),
      );
      expect(screenText(tester), contains('Route 19'));
      expect(find.byKey(const Key('home-objectif')), findsNothing);
      var seen = false;
      for (var i = 0; i < 10 && !seen; i++) {
        seen = screenText(tester).contains("n'a pas pu être chargée");
        if (!seen) {
          await tester.drag(
            find.byKey(const Key('home-list')),
            const Offset(0, -300),
          );
          await tester.pumpAndSettle();
        }
      }
      expect(seen, isTrue, reason: 'the month part says it failed');
      expectNoOverflow(tester);
    });
  });

  group('the API day at a month end, a year end, a Friday', () {
    final cases = {
      '2027-02-28': ('2027-02-21', '2027-03-07', '2027-02'),
      '2026-12-31': ('2026-12-24', '2027-01-07', '2026-12'),
      '2028-02-29': ('2028-02-22', '2028-03-07', '2028-02'),
      '2027-03-01': ('2027-02-22', '2027-03-08', '2027-03'),
    };
    for (final c in cases.entries) {
      testWidgets('day ${c.key}: strip and month from the API day', (
        tester,
      ) async {
        final api = _apiOn(c.key)..register();
        await pumpScreen(
          tester,
          const TodayScreen(),
          locale: 'fr',
          user: statsSeller(),
        );
        final r = api.adapter.sent.firstWhere((x) => x.path == '/me/routes');
        expect(r.query['from'], c.value.$1);
        expect(r.query['to'], c.value.$2);
        final m = api.adapter.sent.firstWhere(
          (x) => x.path == '/stats/objectives',
        );
        expect(m.query['period'], c.value.$3);
        expect(find.byKey(Key('strip-${c.value.$1}')), findsOneWidget);
        expect(find.byKey(Key('strip-${c.value.$2}')), findsOneWidget);
        expectNoOverflow(tester);
      });
    }

    for (final locale in ['fr', 'ar']) {
      testWidgets('a Friday is named as a Friday, $locale', (tester) async {
        // 2027-03-12 is a Friday; the strip names it from the date itself.
        final api = _apiOn('2027-03-10')..register();
        await pumpScreen(
          tester,
          const TodayScreen(),
          locale: locale,
          user: statsSeller(),
        );
        expect(api.adapter.sent, isNotEmpty);
        final friday = find.byKey(const Key('strip-2027-03-12'));
        await tester.ensureVisible(friday);
        await tester.pumpAndSettle();
        final words = tester
            .widgetList<Text>(
              find.descendant(of: friday, matching: find.byType(Text)),
            )
            .map((t) => t.data ?? t.textSpan?.toPlainText() ?? '')
            .join(' ');
        expect(
          words,
          contains(locale == 'fr' ? 'ven.' : 'الجمعة'),
          reason: words,
        );
      });
    }
  });
}
