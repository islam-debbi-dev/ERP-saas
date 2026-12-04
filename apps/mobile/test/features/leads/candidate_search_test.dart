import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/route_day_edit_screen.dart';

import '../../helpers/pump_app.dart';
import 'actions_api.dart';

/// Phase 40g task 07 (perf P3): the "Ajouter un client" search waits 300 ms
/// after the last key and needs 2 characters before it asks the API.

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  }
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

  testWidgets('typing a name sends one search, after the last key', (
    tester,
  ) async {
    final api = ActionsApi().register();
    await pumpScreen(
      tester,
      const RouteDayEditScreen(routeId: actRoute, date: actDay),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    final add = find.byKey(const Key('day-add'));
    await tester.ensureVisible(add);
    await tester.pumpAndSettle();
    await tester.tap(add);
    await _settle(tester);
    const path = '/routes/$actRoute/days/$actDay/candidates';
    // The sheet opens with the first clients.
    expect(api.sent('GET', path), hasLength(1));
    final box = find.byKey(const Key('candidate-search'));
    for (final typed in ['E', 'Ep', 'Epi', 'Epic', 'Epice']) {
      await tester.enterText(box, typed);
      await tester.pump(const Duration(milliseconds: 100));
    }
    // Still typing: nothing sent yet.
    expect(api.sent('GET', path), hasLength(1));
    await tester.pump(const Duration(milliseconds: 300));
    await _settle(tester);
    expect(api.sent('GET', path), hasLength(2));
    expect(api.sent('GET', path).last.query['search'], 'Epice');
    // One character is not enough: no call.
    await tester.enterText(box, 'E');
    await tester.pump(const Duration(milliseconds: 400));
    await _settle(tester);
    expect(api.sent('GET', path), hasLength(2));
    // Cleared: the first clients again.
    await tester.enterText(box, '');
    await tester.pump(const Duration(milliseconds: 400));
    await _settle(tester);
    expect(api.sent('GET', path), hasLength(3));
    expect(api.sent('GET', path).last.query['search'], isNull);
  });
}
