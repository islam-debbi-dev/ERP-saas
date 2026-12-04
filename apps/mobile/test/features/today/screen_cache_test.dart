import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/lead_home_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';
import 'package:orvynt_starter/features/leads/ui/route_day_edit_screen.dart';
import 'package:orvynt_starter/features/today/ui/today_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import '../leads/actions_api.dart';
import '../leads/lead_api.dart';
import 'field_home_test.dart';

/// Phase 40g task 07 (perf P4 and P9): a day's stops already read, and a
/// lead home month already read, are kept for the life of the screen. Pull
/// to refresh (and, on the member page, a day edit) reads them again.

const _route = '069c86bb-f6fb-4c92-b80f-0ebabacd7bd2';

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  }
}

Future<void> _pick(WidgetTester tester, String date) async {
  final f = find.byKey(Key('strip-$date'));
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await _settle(tester);
}

/// Pulls the list [list] down (its RefreshIndicator's own callback).
Future<void> _pull(WidgetTester tester, Finder list) async {
  final r = tester.widget<RefreshIndicator>(
    find.ancestor(of: list, matching: find.byType(RefreshIndicator)).first,
  );
  await tester.runAsync(r.onRefresh);
  await _settle(tester);
}

int _count(FakeAdapter a, String path, [String? period]) => a.sent
    .where(
      (s) => s.path == path && (period == null || s.query['period'] == period),
    )
    .length;

final _lead = supervisor(
  permissions: const [Permission.targetsView, Permission.targetsEdit],
  features: const [
    Feature.mobileApp,
    Feature.tournees,
    Feature.salesForce,
    Feature.incentives,
    Feature.distributionStats,
  ],
);

void main() {
  tearDown(() => getIt.reset());

  testWidgets('field home: a date read once is not read again; pull to '
      'refresh reads it again', (tester) async {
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
    await _settle(tester);
    const past = '/me/routes/$_route/days/2027-03-09';
    await _pick(tester, '2027-03-09');
    await _pick(tester, '2027-03-16');
    await _pick(tester, '2027-03-09');
    expect(_count(api.adapter, past), 1);
    expect(find.byKey(const Key('day-stop')), findsNWidgets(3));
    await _pull(tester, find.byKey(const Key('day-list')));
    expect(_count(api.adapter, past), 2);
  });

  testWidgets('member page: a date read once is kept until a day edit', (
    tester,
  ) async {
    final api = ActionsApi().register();
    await pumpScreen(
      tester,
      const MemberScreen(userId: actSeller, period: '2027-03', initialTab: 1),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    const future = '/routes/$_route/days/2027-03-16';
    await _pick(tester, '2027-03-16');
    await _pick(tester, '2027-03-09');
    await _pick(tester, '2027-03-16');
    expect(_count(api.adapter, future), 1);
    // A day edit (opened, then back) reads the day again.
    await tester.tap(find.byKey(const Key('edit-day-$_route-2027-03-16')));
    await _settle(tester);
    final before = _count(api.adapter, future);
    Navigator.of(tester.element(find.byType(RouteDayEditScreen))).pop();
    await _settle(tester);
    expect(_count(api.adapter, future), before + 1);
    // So does a pull on the day.
    await _pull(tester, find.byKey(const Key('day-list')));
    expect(_count(api.adapter, future), before + 2);
  });

  testWidgets('lead home: a month read once is not read again; pull to '
      'refresh reads it again', (tester) async {
    final api = LeadApi(home: teamHome()).register();
    await pumpScreen(
      tester,
      const LeadHomeScreen(initialPeriod: '2027-03'),
      locale: 'fr',
      user: supervisor(),
      size: const Size(360, 3000),
    );
    await _settle(tester);
    await tester.tap(find.byKey(const Key('month-prev')));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('month-next')));
    await _settle(tester);
    expect(_count(api.adapter, '/stats/home', '2027-03'), 1);
    expect(_count(api.adapter, '/stats/home', '2027-02'), 1);
    await _pull(tester, find.byKey(const Key('lead-home-list')));
    expect(_count(api.adapter, '/stats/home', '2027-03'), 2);
  });
}
