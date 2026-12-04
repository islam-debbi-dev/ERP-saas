import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/routes/data/routes_repository.dart';
import 'package:orvynt_starter/features/stats/data/stats_repository.dart';
import 'package:orvynt_starter/features/today/data/field_home_repository.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/today/ui/today_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import '../leads/actions_api.dart' show str;
import 'field_home_test.dart';

/// Phase 40g task 07 (perf P1, scaling C1): coming back from a client
/// reloads /me/today and today's /me/routes item only. The month
/// (/stats/objectives) is read on open, on pull to refresh, on a new month
/// and when it is 10 minutes old; the home says when it was read.

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  }
}

class _Home {
  _Home() {
    final client = ApiClient(
      dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
        ..httpClientAdapter = adapter,
    );
    getIt.registerSingleton<TodayRepository>(TodayRepository(client));
    getIt.registerSingleton<FieldHomeRepository>(
      FieldHomeRepository(
        TodayRepository(client),
        RoutesRepository(client),
        StatsRepository(client),
        now: () => now,
      ),
    );
  }

  final api = Api(
    today: sample('vendeur.today'),
    routes: sample('vendeur.routes'),
    objectives: sample('vendeur.objectives'),
  );

  /// The phone's clock (local time).
  DateTime now = DateTime(2027, 3, 10, 9, 5);

  /// The API's day from the next /me/today on, when set.
  String? nextDay;

  late final FakeAdapter adapter = FakeAdapter((o) {
    if (o.path == '/me/today' && nextDay != null) {
      final t = sample('vendeur.today');
      t['day'] = nextDay;
      return FakeReply(200, t);
    }
    if (o.path == '/stats/objectives' && nextDay != null) {
      final m = sample('vendeur.objectives');
      m['period'] = nextDay!.substring(0, 7);
      return FakeReply(200, m);
    }
    return api.adapter.handler(o);
  });

  List<SentRequest> calls(String path) => [
    for (final s in adapter.sent)
      if (s.path == path) s,
  ];
}

Future<void> _visit(WidgetTester tester, int i) async {
  final stop = find.byType(StopTile).at(i);
  await tester.ensureVisible(stop);
  await tester.pumpAndSettle();
  await tester.tap(stop);
  await _settle(tester);
}

Future<void> _open(WidgetTester tester, {String locale = 'fr'}) async {
  await pumpScreen(
    tester,
    TodayScreen(onOpenClient: (context, stop) async => null),
    locale: locale,
    user: statsSeller(),
    // Tall: every stop is built without scrolling.
    size: const Size(360, 3000),
  );
  await _settle(tester);
}

String _updated(WidgetTester tester) => tester
    .widget<Text>(find.byKey(const Key('home-month-updated')))
    .data!
    .replaceAll('\u2066', '')
    .replaceAll('\u2069', '');

void main() {
  tearDown(() => getIt.reset());

  testWidgets('3 visits: the day is read again, the month is not', (
    tester,
  ) async {
    final h = _Home();
    await _open(tester);
    expect(h.calls('/me/today'), hasLength(1));
    expect(h.calls('/me/routes'), hasLength(1));
    expect(h.calls('/stats/objectives'), hasLength(1));
    for (var i = 0; i < 3; i++) {
      h.now = h.now.add(const Duration(minutes: 3));
      await _visit(tester, i % 2);
    }
    expect(h.calls('/me/today'), hasLength(4));
    expect(h.calls('/me/routes'), hasLength(4));
    expect(h.calls('/stats/objectives'), hasLength(1));
    // After a visit /me/routes asks today only.
    for (final r in h.calls('/me/routes').skip(1)) {
      expect(r.query['from'], '2027-03-10');
      expect(r.query['to'], '2027-03-10');
    }
    // The strip still has its 15 days and the month its figures.
    expect(find.byKey(const Key('strip-2027-03-03')), findsOneWidget);
    expect(find.byKey(const Key('strip-2027-03-17')), findsOneWidget);
    expect(find.byKey(const Key('home-month')), findsOneWidget);
    expectNoOverflow(tester);
  });

  testWidgets('a return 10 minutes after the month was read reads it again', (
    tester,
  ) async {
    final h = _Home();
    await _open(tester);
    expect(_updated(tester), contains('09:05'));
    h.now = DateTime(2027, 3, 10, 9, 14, 59);
    await _visit(tester, 0);
    expect(h.calls('/stats/objectives'), hasLength(1));
    expect(_updated(tester), contains('09:05'));
    h.now = DateTime(2027, 3, 10, 9, 15);
    await _visit(tester, 1);
    expect(h.calls('/stats/objectives'), hasLength(2));
    expect(_updated(tester), contains('09:15'));
  });

  testWidgets('pull to refresh reads all three again', (tester) async {
    final h = _Home();
    await _open(tester);
    await _visit(tester, 0);
    final pull = tester.widget<RefreshIndicator>(
      find
          .ancestor(
            of: find.byKey(const Key('home-list')),
            matching: find.byType(RefreshIndicator),
          )
          .first,
    );
    await tester.runAsync(pull.onRefresh);
    await _settle(tester);
    expect(h.calls('/stats/objectives'), hasLength(2));
    // The whole strip again: 7 days back, 7 ahead.
    expect(h.calls('/me/routes').last.query['from'], '2027-03-03');
  });

  testWidgets('a new API month after a visit reads the strip and the month', (
    tester,
  ) async {
    final h = _Home();
    await _open(tester);
    h.nextDay = '2027-04-01';
    await _visit(tester, 0);
    expect(h.calls('/stats/objectives'), hasLength(2));
    expect(h.calls('/stats/objectives').last.query['period'], '2027-04');
    expect(h.calls('/me/routes').last.query['from'], '2027-03-25');
  });

  for (final locale in ['ar', 'fr', 'en']) {
    testWidgets('the month says when it was read ($locale)', (tester) async {
      _Home();
      await _open(tester, locale: locale);
      final text = str(locale, 'home.month_updated_at');
      expect(text, contains('{time}'));
      expect(_updated(tester), text.replaceAll('{time}', '09:05'));
      expectNoOverflow(tester);
    });
  }
}
