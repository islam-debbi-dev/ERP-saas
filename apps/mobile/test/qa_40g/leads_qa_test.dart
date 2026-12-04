import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';
import 'package:orvynt_starter/features/leads/ui/route_day_edit_screen.dart';
import 'package:orvynt_starter/features/leads/ui/truck_change_screen.dart';
import 'package:orvynt_starter/features/leads/ui/zone_move_screen.dart';

import '../features/leads/actions_api.dart';
import '../features/leads/lead_api.dart';
import '../features/today/field_home_test.dart' show screenText;
import '../helpers/fake_adapter.dart';
import '../helpers/pump_app.dart';

/// Phase 40g QA (task 06q): what the tests of tasks 04 and 05 do not prove
/// on the lead screens. A superviseur of another team on a member page, the
/// network down there, long Arabic names and very large amounts on the four
/// action screens, (the targets month race is in targets_race_qa_test.dart).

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

const _longAr =
    'مؤسسة الإخوة بن عبد الرحمان للتجارة بالجملة والتوزيع في ولاية المسيلة';

Object? _stress(Object? v, [String? key]) {
  if (v is Map<String, dynamic>) {
    return {for (final e in v.entries) e.key: _stress(e.value, e.key)};
  }
  if (v is List) return [for (final x in v) _stress(x, key)];
  if (v is String) {
    if (RegExp(r'^-?\d+\.\d{2}$').hasMatch(v)) return '999999999.99';
    if (RegExp(r'^-?\d+\.\d{3}$').hasMatch(v)) return '123456789.123';
    if (const {'name', 'label', 'fullName'}.contains(key)) {
      return '$_longAr $v';
    }
  }
  return v;
}

Map<String, dynamic> _sm(String key) =>
    _stress(leadSample(key)) as Map<String, dynamic>;
List<dynamic> _sl(String key) => _stress(leadSampleList(key)) as List<dynamic>;

/// Scrolls the screen's first list to its end, checking layout each step.
Future<void> _scrollAll(WidgetTester tester) async {
  for (var i = 0; i < 25; i++) {
    expectNoOverflow(tester);
    final s = find.byType(Scrollable);
    if (s.evaluate().isEmpty) break;
    await tester.drag(s.first, const Offset(0, -300));
    await tester.pumpAndSettle();
  }
  expectNoOverflow(tester);
}

void main() {
  tearDown(() => getIt.reset());

  group('member page of someone outside his team', () {
    final refused = {
      'GET /stats/members/$actSeller': forbidden,
      'GET /users/$actSeller/routes': forbidden,
    };
    for (final locale in ['ar', 'fr']) {
      testWidgets('figures and Tournées say refused, no figure ($locale)', (
        tester,
      ) async {
        ActionsApi(replies: refused).register();
        await pumpScreen(
          tester,
          const MemberScreen(userId: actSeller, period: '2027-03'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expect(screenText(tester), contains(str(locale, 'errors.FORBIDDEN')));
        expect(find.byKey(const Key('kpi-caTtc')), findsNothing);
        expectNoOverflow(tester);
        await tester.tap(find.byKey(const Key('member-tab-routes')));
        await _settle(tester);
        expect(screenText(tester), contains(str(locale, 'errors.FORBIDDEN')));
        // No day is offered for editing when nothing could be read.
        expect(
          find.byWidgetPredicate(
            (w) =>
                w.key is ValueKey<String> &&
                (w.key! as ValueKey<String>).value.startsWith('edit-day-'),
          ),
          findsNothing,
        );
        expectNoOverflow(tester);
      });
    }

    testWidgets('network down on the member page: retry, no crash', (
      tester,
    ) async {
      const down = FakeReply.fail(DioExceptionType.connectionError);
      ActionsApi(
        replies: {
          'GET /stats/members/$actSeller': down,
          'GET /users/$actSeller/routes': down,
        },
      ).register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: actSeller, period: '2027-03'),
        locale: 'fr',
        user: _lead,
      );
      await _settle(tester);
      expect(find.text('Réessayer'), findsWidgets);
      expectNoOverflow(tester);
    });
  });

  group('long Arabic names and very large amounts, ar 360', () {
    testWidgets('zone move', (tester) async {
      ActionsApi(
        replies: {
          'GET /field-zones': FakeReply(200, _sl('superviseur.zones')),
          'GET /users/$actSeller/zone-assignments': FakeReply(
            200,
            _sm('superviseur.zoneHistory'),
          ),
        },
      ).register();
      await pumpScreen(
        tester,
        const ZoneMoveScreen(userId: actSeller, name: '$_longAr SELLER 005'),
        locale: 'ar',
        user: _lead,
      );
      await _settle(tester);
      await _scrollAll(tester);
    });

    testWidgets('livreur change', (tester) async {
      ActionsApi(
        replies: {
          'GET /users/$actPre/linkable-vehicles': FakeReply(
            200,
            _sl('superviseur.linkableVehicles'),
          ),
        },
      ).register();
      await pumpScreen(
        tester,
        const TruckChangeScreen(userId: actPre, name: '$_longAr PREVENDEUR'),
        locale: 'ar',
        user: _lead,
      );
      await _settle(tester);
      await _scrollAll(tester);
    });

    testWidgets('route day edit', (tester) async {
      ActionsApi(routeDay: _sm('superviseur.routeDay')).register();
      await pumpScreen(
        tester,
        const RouteDayEditScreen(routeId: actRoute, date: actDay),
        locale: 'ar',
        user: _lead,
      );
      await _settle(tester);
      await _scrollAll(tester);
    });

    testWidgets('targets with received and remaining', (tester) async {
      final g = _sm('superviseur.targets');
      g['received'] = {
        'total': {
          'caisses': '123456789.123',
          'da': '999999999.99',
          'nbBl': '999999',
        },
      };
      g['remaining'] = {
        'total': {
          'caisses': '123456789.123',
          'da': '999999999.99',
          'nbBl': '999999',
        },
      };
      ActionsApi(targets: g).register();
      await pumpScreen(
        tester,
        const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
        locale: 'ar',
        user: _lead,
      );
      await _settle(tester);
      await _scrollAll(tester);
    });
  });
}
