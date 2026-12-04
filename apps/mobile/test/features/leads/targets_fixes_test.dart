import 'dart:async';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/leads/data/actions_repository.dart';
import 'package:orvynt_starter/features/leads/data/leads_repository.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';
import 'package:orvynt_starter/features/stats/data/stats_repository.dart';
import 'package:orvynt_starter/features/team/data/team_repository.dart';

import '../../helpers/pump_app.dart';
import 'actions_api.dart';

/// Phase 40g task 07: the fixes of the targets screen found by the audits
/// (06q F1, F4, F6).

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

/// The ActionsApi, with PUT /targets held until [gate] completes.
class _SlowSave implements HttpClientAdapter {
  _SlowSave(this.api, this.gate);

  final ActionsApi api;
  final Completer<void> gate;

  /// PUT /targets calls held at the gate.
  int held = 0;

  @override
  Future<ResponseBody> fetch(
    RequestOptions o,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (o.method == 'PUT' && o.path == '/targets') {
      held++;
      await gate.future;
    }
    return api.adapter.fetch(o, requestStream, cancelFuture);
  }

  @override
  void close({bool force = false}) {}
}

void _register(HttpClientAdapter adapter) {
  final client = ApiClient(
    dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter,
  );
  getIt.registerSingleton<StatsRepository>(StatsRepository(client));
  getIt.registerSingleton<LeadsRepository>(LeadsRepository.of(client));
  getIt.registerSingleton<TeamRepository>(TeamRepository(client));
  getIt.registerSingleton<MemberActionsRepository>(
    MemberActionsRepository.of(client),
  );
}

IconButton _arrow(WidgetTester tester, String key) =>
    tester.widget<IconButton>(find.byKey(Key(key)));

void main() {
  tearDown(() => getIt.reset());

  testWidgets('the month arrows are off while a save is on its way', (
    tester,
  ) async {
    final api = ActionsApi();
    final gate = Completer<void>();
    final slow = _SlowSave(api, gate);
    _register(slow);
    await pumpScreen(
      tester,
      const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    expect(_arrow(tester, 'month-prev').onPressed, isNotNull);
    await tester.enterText(find.byKey(const Key('target-total-nbBl')), '9');
    await tester.pump();
    await tester.tap(find.byKey(const Key('targets-save')));
    for (var i = 0; i < 3; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(slow.held, 1);
    expect(_arrow(tester, 'month-prev').onPressed, isNull);
    expect(_arrow(tester, 'month-next').onPressed, isNull);
    gate.complete();
    await _settle(tester);
    expect(_arrow(tester, 'month-prev').onPressed, isNotNull);
  });

  testWidgets('Arabic Indic digits typed in a target field are saved as 0-9', (
    tester,
  ) async {
    final api = ActionsApi();
    _register(api.adapter);
    await pumpScreen(
      tester,
      const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
      user: _lead,
    );
    await _settle(tester);
    final nbBl = find.byKey(const Key('target-total-nbBl'));
    await tester.enterText(nbBl, '\u0661\u0662');
    await tester.pump();
    expect(tester.widget<TextField>(nbBl).controller!.text, '12');
    final da = find.byKey(const Key('target-total-da'));
    await tester.enterText(da, '\u06F2\u06F5\u06F0\u06F0\u06F0,\u06F5');
    await tester.pump();
    expect(tester.widget<TextField>(da).controller!.text, '25000,5');
    await tester.tap(find.byKey(const Key('targets-save')));
    await _settle(tester);
    final cells =
        (api.sent('PUT', '/targets').single.body as Map)['cells'] as List;
    expect(
      cells.map((c) => (c as Map)['value']),
      containsAll(<String>['12', '25000.5']),
    );
  });
}
