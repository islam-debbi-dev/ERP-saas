import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';
import 'package:orvynt_starter/features/today/logic/field_home.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import '../today/field_home_test.dart' show sample;
import 'actions_api.dart';

/// Phase 40g task 07 (06q F4 and F5): "today" on the lead screens is the
/// API's day, never the phone's clock. The phone here is far from
/// 2031-05-14, the API's day of these tests.
const _apiDay = '2031-05-14';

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

IconButton _arrow(WidgetTester tester, String key) =>
    tester.widget<IconButton>(find.byKey(Key(key)));

void main() {
  tearDown(() => getIt.reset());

  testWidgets('targets: the first month and the forward limit follow the '
      'API day the opening screen read', (tester) async {
    final api = ActionsApi().register();
    await pumpScreen(
      tester,
      const MemberTargetsScreen(userId: actSeller, today: _apiDay),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    expect(api.sent('GET', '/targets').last.query, {'period': '2031-05'});
    // Next month is allowed, not the one after.
    expect(_arrow(tester, 'month-next').onPressed, isNotNull);
    await tester.tap(find.byKey(const Key('month-next')));
    await _settle(tester);
    expect(api.sent('GET', '/targets').last.query, {'period': '2031-06'});
    expect(_arrow(tester, 'month-next').onPressed, isNull);
  });

  testWidgets('member page: when the figures fail, the routes strip is '
      "built on /me/today's day", (tester) async {
    final today = sample('vendeur.today');
    today['day'] = _apiDay;
    final api = ActionsApi(
      replies: {
        'GET /stats/members/$actSeller': const FakeReply(500, {
          'code': 'INTERNAL',
          'message': 'x',
        }),
        'GET /me/today': FakeReply(200, today),
      },
    ).register();
    await pumpScreen(
      tester,
      const MemberScreen(userId: actSeller, period: '2031-05', initialTab: 1),
      locale: 'fr',
      user: _lead,
    );
    await _settle(tester);
    final routes = api.sent('GET', '/users/$actSeller/routes');
    expect(routes, isNotEmpty);
    expect(routes.last.query['from'], DateStrip.from(_apiDay));
    expect(routes.last.query['to'], DateStrip.to(_apiDay));
    expect(find.byKey(const Key('strip-$_apiDay')), findsOneWidget);
  });
}
