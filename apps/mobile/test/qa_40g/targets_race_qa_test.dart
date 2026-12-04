import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/algiers_day.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/leads/data/actions_repository.dart';
import 'package:orvynt_starter/features/leads/data/leads_repository.dart';
import 'package:orvynt_starter/features/leads/logic/lead_logic.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';
import 'package:orvynt_starter/features/stats/data/stats_repository.dart';
import 'package:orvynt_starter/features/team/data/team_repository.dart';

import '../features/leads/actions_api.dart';
import '../features/leads/lead_api.dart';
import '../helpers/fake_adapter.dart';
import '../helpers/pump_app.dart';

/// Phase 40g QA (task 06q), red until the fix of task 07 (stale answers are
/// dropped). MemberTargetsScreen._load did not check that the answer is still
/// for the month on screen: the month bar stays tappable while a month
/// loads, so a slow answer of the month he left replaces the fields of the
/// month he picked (figures of one month under the name of another, and a
/// save then compares the typed values with the wrong month).

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  }
}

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

/// The ActionsApi answers, with GET /targets of [slow] held until [gate]
/// completes: a month answer that arrives after the user moved on.
class _Gated implements HttpClientAdapter {
  _Gated(this.inner, this.slow, this.gate);

  final FakeAdapter inner;
  final String slow;
  final Completer<void> gate;

  @override
  Future<ResponseBody> fetch(
    RequestOptions o,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (o.method == 'GET' &&
        o.path == '/targets' &&
        o.queryParameters['period'] == slow) {
      await gate.future;
    }
    return inner.fetch(o, requestStream, cancelFuture);
  }

  @override
  void close({bool force = false}) {}
}

Map<String, dynamic> _gridOf(String period, String da) {
  final g = leadSample('superviseur.targets');
  g['period'] = period;
  for (final r in g['rows'] as List<dynamic>) {
    final row = r as Map<String, dynamic>;
    if (row['id'] == actSeller) {
      ((row['cells'] as Map<String, dynamic>)['total']
              as Map<String, dynamic>)['da'] =
          da;
    }
  }
  return g;
}

void main() {
  tearDown(() => getIt.reset());

  testWidgets('targets: a late answer of the month he left never shows '
      'under the month he picked', (tester) async {
    // Months around the phone's own (the picker's limit comes from it).
    final now = LeadMonth.of(AlgiersDay.of());
    final before = LeadMonth.previous(now);
    final gate = Completer<void>();
    final api = ActionsApi();
    final slow = _gridOf(now, '28560.00');
    final shown = _gridOf(before, '11111.00');
    final inner = FakeAdapter((o) {
      if (o.path == '/targets' && o.method == 'GET') {
        return FakeReply(
          200,
          o.queryParameters['period'] == now ? slow : shown,
        );
      }
      return api.adapter.handler(o);
    });
    final client = ApiClient(
      dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
        ..httpClientAdapter = _Gated(inner, now, gate),
    );
    getIt.registerSingleton<StatsRepository>(StatsRepository(client));
    getIt.registerSingleton<LeadsRepository>(LeadsRepository.of(client));
    getIt.registerSingleton<TeamRepository>(TeamRepository(client));
    getIt.registerSingleton<MemberActionsRepository>(
      MemberActionsRepository.of(client),
    );

    await pumpScreen(
      tester,
      MemberTargetsScreen(userId: actSeller, period: before),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    final da = find.byKey(const Key('target-total-da'));
    expect(tester.widget<TextField>(da).controller!.text, '11111');
    // He moves to the next month; its answer is slow (still loading).
    await tester.tap(find.byTooltip(str('fr', 'lead.next_month')));
    for (var i = 0; i < 3; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 50));
    }
    // He comes back before it answers: his month shows again.
    await tester.tap(find.byTooltip(str('fr', 'lead.previous_month')));
    await _settle(tester);
    expect(tester.widget<TextField>(da).controller!.text, '11111');
    // Now the answer of the month he left arrives.
    gate.complete();
    await _settle(tester);
    expect(
      tester.widget<TextField>(da).controller!.text,
      '11111',
      reason: 'the month bar says $before: its fields must hold $before',
    );
  });
}
