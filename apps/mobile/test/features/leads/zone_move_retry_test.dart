import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/zone_move_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import 'actions_api.dart';
import 'lead_api.dart';

/// Phase 40g task 07 (QA F2, app part): a zone move that failed (a lost
/// answer of a move the server may have done) reads the zones and the
/// history again, so the screen shows where he really is.

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  }
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await _settle(tester);
}

final _lead = supervisor(
  features: const [
    Feature.mobileApp,
    Feature.tournees,
    Feature.salesForce,
    Feature.distributionStats,
  ],
);

void main() {
  tearDown(() => getIt.reset());

  testWidgets('a timed out move reads zones and history again', (tester) async {
    // The server did the move, the answer was lost: the history read
    // after it says he is in Ville M'Sila now.
    final moved = leadSample('superviseur.zoneHistory');
    (moved['current'] as Map<String, dynamic>)['zone'] = {
      'id': zoneMsila,
      'name': "Ville M'Sila",
      'deleted': false,
    };
    final api = ActionsApi(
      replies: {
        'POST /users/$actSeller/zone-assignment': const FakeReply.fail(
          DioExceptionType.receiveTimeout,
        ),
        'GET /users/$actSeller/zone-assignments': [
          FakeReply(200, leadSample('superviseur.zoneHistory')),
          FakeReply(200, moved),
        ],
      },
    ).register();
    await pumpScreen(
      tester,
      const ZoneMoveScreen(userId: actSeller, name: 'SELLER 005'),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    expect(api.sent('GET', '/field-zones'), hasLength(1));
    await _tap(tester, find.byKey(const Key('zone-$zoneMsila')));
    await _tap(tester, find.byKey(const Key('zone-move')));
    await _tap(tester, find.byKey(const Key('confirm-ok')));
    expect(find.byKey(const Key('action-error')), findsOneWidget);
    expect(api.sent('GET', '/field-zones'), hasLength(2));
    expect(api.sent('GET', '/users/$actSeller/zone-assignments'), hasLength(2));
    // He is in that zone now: it is not picked any more, a second tap
    // sends nothing.
    await _tap(tester, find.byKey(const Key('zone-move')));
    expect(find.byKey(const Key('confirm-ok')), findsNothing);
    expect(api.sent('POST'), hasLength(1));
  });
}
