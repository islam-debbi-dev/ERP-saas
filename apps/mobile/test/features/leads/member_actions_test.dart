import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/member_actions_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';
import 'package:orvynt_starter/features/leads/ui/route_day_edit_screen.dart';
import 'package:orvynt_starter/features/leads/ui/truck_change_screen.dart';
import 'package:orvynt_starter/features/leads/ui/zone_move_screen.dart';
import 'package:orvynt_starter/features/team/data/team_members.dart';
import 'package:orvynt_starter/core/models/json_converters.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import '../today/field_home_test.dart' show screenText;
import 'actions_api.dart';
import 'lead_api.dart';

/// Phase 40g task 05: the superviseur's four actions on a member, at 360 x
/// 640 in Arabic and French, each with its happy path and its refusal.

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();
  }
}

/// Scrolls the screen's list until [f] is built, then onto the screen.
Future<void> _reach(WidgetTester tester, Finder f) async {
  if (f.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      f,
      200,
      scrollable: find.byType(Scrollable).first,
    );
  }
  await tester.ensureVisible(f);
}

Future<void> _tap(WidgetTester tester, Finder f) async {
  await _reach(tester, f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await _settle(tester);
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

const _truck17 = LinkedVehicle(
  id: '8501a64d-e277-4761-a242-d2af36c7f19e',
  name: 'Camion 17',
  driver: UserRef(
    id: '87724e93-26c4-4b90-9fdd-34a82074de8c',
    fullName: 'LIVREUR 009',
  ),
);

Map<String, dynamic> _pastDay() {
  final d = leadSample('superviseur.routeDay');
  d['date'] = '2027-03-09';
  d['editable'] = false;
  return d;
}

Map<String, dynamic> _grid({bool canEdit = true, bool withReceived = false}) {
  final g = leadSample('superviseur.targets');
  g['canEdit'] = canEdit;
  if (withReceived) {
    g['received'] = {
      'total': {'caisses': '40.000', 'da': '100000.00', 'nbBl': '30'},
    };
    g['remaining'] = {
      'total': {'caisses': '18.000', 'da': '71440.00', 'nbBl': '22'},
    };
  }
  return g;
}

void main() {
  tearDown(() => getIt.reset());

  for (final locale in ['ar', 'fr']) {
    group('actions list ($locale)', () {
      testWidgets('a vendeur: zone, route day, targets; no livreur', (
        tester,
      ) async {
        ActionsApi().register();
        await pumpScreen(
          tester,
          const MemberActionsScreen(userId: actSeller),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(screenText(tester), contains('SELLER 005'));
        expect(find.byKey(const Key('action-zone')), findsOneWidget);
        expect(find.byKey(const Key('action-route-day')), findsOneWidget);
        expect(find.byKey(const Key('action-targets')), findsOneWidget);
        expect(find.byKey(const Key('action-livreur')), findsNothing);
      });

      testWidgets('a pré-vendeur also gets the livreur change', (tester) async {
        ActionsApi().register();
        await pumpScreen(
          tester,
          const MemberActionsScreen(userId: actPre),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(find.byKey(const Key('action-livreur')), findsOneWidget);
        // His truck and its driver are on the tile.
        final text = screenText(tester);
        expect(text, contains('Camion 17'));
        expect(text, contains('LIVREUR 009'));
      });

      testWidgets('someone outside the team: no action', (tester) async {
        ActionsApi().register();
        await pumpScreen(
          tester,
          const MemberActionsScreen(userId: 'not-mine'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expect(find.byKey(const Key('action-not-in-team')), findsOneWidget);
        expect(find.byKey(const Key('action-zone')), findsNothing);
      });

      testWidgets('rights the lead lacks hide their actions', (tester) async {
        ActionsApi().register();
        await pumpScreen(
          tester,
          const MemberActionsScreen(userId: actPre),
          locale: locale,
          user: supervisor(
            features: const [Feature.mobileApp, Feature.tournees],
          ),
        );
        await _settle(tester);
        expect(find.byKey(const Key('action-zone')), findsNothing);
        expect(find.byKey(const Key('action-targets')), findsNothing);
        expect(find.byKey(const Key('action-livreur')), findsOneWidget);
      });
    });

    group('zone move ($locale)', () {
      testWidgets('current zone, last moves, confirm, POST, refreshed', (
        tester,
      ) async {
        final api = ActionsApi().register();
        await pumpScreen(
          tester,
          const ZoneMoveScreen(userId: actSeller, name: 'SELLER 005'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(
          find.descendant(
            of: find.byKey(const Key('zone-current')),
            matching: find.textContaining('Ville Bou Saada'),
          ),
          findsOneWidget,
        );
        expect(find.byKey(const Key('zone-history')), findsOneWidget);
        // The current zone cannot be picked again; nothing picked yet.
        final move = find.byKey(const Key('zone-move'));
        await _tap(tester, move);
        expect(api.sent('POST'), isEmpty);

        await _tap(tester, find.byKey(const Key('zone-$zoneMsila')));
        await _tap(tester, move);
        // The dialog says the move applies at once.
        expect(find.byType(AlertDialog), findsOneWidget);
        expect(
          screenText(tester),
          contains(
            str(locale, 'action.zone_confirm', {
              'name': 'SELLER 005',
              'zone': "Ville M'Sila",
            }),
          ),
        );
        expectNoOverflow(tester);
        await _tap(tester, find.byKey(const Key('confirm-ok')));
        final post = api.sent('POST').single;
        expect(post.path, '/users/$actSeller/zone-assignment');
        expect(post.body, {'zoneId': zoneMsila});
        expect(post.headers.containsKey('Idempotency-Key'), isFalse);
        expect(find.byType(SnackBar), findsOneWidget);
        // History read again after the save.
        expect(api.sent('GET', '/users/$actSeller/zone-assignments').length, 2);
        expectNoOverflow(tester);
      });

      testWidgets('refused: the API message in the user language', (
        tester,
      ) async {
        ActionsApi(
          replies: {'POST /users/$actSeller/zone-assignment': forbidden},
        ).register();
        await pumpScreen(
          tester,
          const ZoneMoveScreen(userId: actSeller, name: 'SELLER 005'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        await _tap(tester, find.byKey(const Key('zone-$zoneMsila')));
        await _tap(tester, find.byKey(const Key('zone-move')));
        await _tap(tester, find.byKey(const Key('confirm-ok')));
        expect(find.byKey(const Key('action-error')), findsOneWidget);
        expect(screenText(tester), contains(str(locale, 'errors.FORBIDDEN')));
        expectNoOverflow(tester);
      });
    });

    group('livreur change ($locale)', () {
      testWidgets('trucks with their driver, the note, confirm, PUT', (
        tester,
      ) async {
        final api = ActionsApi().register();
        await pumpScreen(
          tester,
          const TruckChangeScreen(
            userId: actPre,
            name: 'PREVENDEUR 007',
            current: _truck17,
          ),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        final text = screenText(tester);
        expect(text, contains(str(locale, 'action.livreur_note')));
        expect(text, contains('SELLER 005'));
        expect(text, contains('LIVREUR 009'));
        await _tap(tester, find.byKey(const Key('truck-$truck16')));
        await _tap(tester, find.byKey(const Key('livreur-save')));
        expect(find.byType(AlertDialog), findsOneWidget);
        await _tap(tester, find.byKey(const Key('confirm-ok')));
        final put = api.sent('PUT').single;
        expect(put.path, '/users/$actPre/linked-vehicle');
        expect(put.body, {'vehicleId': truck16});
        expect(find.byType(SnackBar), findsOneWidget);
        // The current truck is now the API's answer.
        expect(
          find.descendant(
            of: find.byKey(const Key('livreur-current')),
            matching: find.textContaining('Camion 16'),
          ),
          findsOneWidget,
        );
        expectNoOverflow(tester);
      });

      testWidgets('no truck: PUT null', (tester) async {
        final api = ActionsApi().register();
        await pumpScreen(
          tester,
          const TruckChangeScreen(
            userId: actPre,
            name: 'PREVENDEUR 007',
            current: _truck17,
          ),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        await _tap(tester, find.byKey(const Key('truck-none')));
        await _tap(tester, find.byKey(const Key('livreur-save')));
        await _tap(tester, find.byKey(const Key('confirm-ok')));
        expect(api.sent('PUT').single.body, {'vehicleId': null});
      });

      testWidgets('refused (403): message shown, nothing changed', (
        tester,
      ) async {
        ActionsApi(
          replies: {'PUT /users/$actPre/linked-vehicle': forbidden},
        ).register();
        await pumpScreen(
          tester,
          const TruckChangeScreen(
            userId: actPre,
            name: 'PREVENDEUR 007',
            current: _truck17,
          ),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        await _tap(tester, find.byKey(const Key('truck-$truck16')));
        await _tap(tester, find.byKey(const Key('livreur-save')));
        await _tap(tester, find.byKey(const Key('confirm-ok')));
        expect(find.byKey(const Key('action-error')), findsOneWidget);
        expect(screenText(tester), contains(str(locale, 'errors.FORBIDDEN')));
        expect(
          find.descendant(
            of: find.byKey(const Key('livreur-current')),
            matching: find.textContaining('Camion 17'),
          ),
          findsOneWidget,
        );
        expectNoOverflow(tester);
      });
    });

    group('route day ($locale)', () {
      testWidgets('remove a stop, add a candidate: PUT with base', (
        tester,
      ) async {
        final api = ActionsApi().register();
        await pumpScreen(
          tester,
          const RouteDayEditScreen(routeId: actRoute, date: actDay),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(find.byKey(const Key('day-past-note')), findsNothing);
        await _tap(
          tester,
          find.byKey(
            const Key('day-remove-b663a486-648c-4048-83e4-ee2fce30b25f'),
          ),
        );
        final put = api.sent('PUT').single;
        expect(put.path, '/routes/$actRoute/days/$actDay/overrides');
        expect(put.body, {
          'overrides': [
            {
              'clientId': 'b663a486-648c-4048-83e4-ee2fce30b25f',
              'action': 'REMOVE',
              'position': null,
            },
          ],
          'base': <Object?>[],
        });
        expect(find.byType(SnackBar), findsOneWidget);
        // The day and its changes are read again.
        expect(
          api.sent('GET', '/routes/$actRoute/days/$actDay').length,
          greaterThanOrEqualTo(2),
        );

        await _tap(tester, find.byKey(const Key('day-add')));
        await tester.enterText(
          find.byKey(const Key('candidate-search')),
          'Client',
        );
        await _settle(tester);
        expectNoOverflow(tester);
        await _tap(
          tester,
          find.byKey(
            const Key('candidate-6e75ab6a-5ece-4a68-a56e-bfb511677a1a'),
          ),
        );
        final add = api.sent('PUT').last;
        final overrides = (add.body as Map<String, dynamic>)['overrides'];
        expect(
          overrides,
          anyElement(
            equals({
              'clientId': '6e75ab6a-5ece-4a68-a56e-bfb511677a1a',
              'action': 'ADD',
              'position': null,
            }),
          ),
        );
        expect(add.headers.containsKey('Idempotency-Key'), isFalse);
        expectNoOverflow(tester);
      });

      testWidgets('a past day: no edit button, read only note', (tester) async {
        ActionsApi(routeDay: _pastDay()).register();
        await pumpScreen(
          tester,
          const RouteDayEditScreen(routeId: actRoute, date: '2027-03-09'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(find.byKey(const Key('day-past-note')), findsOneWidget);
        expect(find.byKey(const Key('day-add')), findsNothing);
        expect(
          find.byKey(
            const Key('day-remove-b663a486-648c-4048-83e4-ee2fce30b25f'),
          ),
          findsNothing,
        );
      });

      testWidgets('409 ROUTE_DAY_PAST: its message, the day read again', (
        tester,
      ) async {
        final api = ActionsApi(
          replies: {
            'PUT /routes/$actRoute/days/$actDay/overrides': const FakeReply(
              409,
              {
                'code': 'ROUTE_DAY_PAST',
                'message': 'A past day cannot be changed',
              },
            ),
          },
        ).register();
        await pumpScreen(
          tester,
          const RouteDayEditScreen(routeId: actRoute, date: actDay),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        await _tap(
          tester,
          find.byKey(
            const Key('day-remove-b663a486-648c-4048-83e4-ee2fce30b25f'),
          ),
        );
        expect(
          screenText(tester),
          contains(str(locale, 'errors.ROUTE_DAY_PAST')),
        );
        expect(
          api.sent('GET', '/routes/$actRoute/days/$actDay').length,
          greaterThanOrEqualTo(2),
        );
        expectNoOverflow(tester);
      });

      testWidgets('refused (403) on the day: error state', (tester) async {
        ActionsApi(
          replies: {'GET /routes/$actRoute/days/$actDay': forbidden},
        ).register();
        await pumpScreen(
          tester,
          const RouteDayEditScreen(routeId: actRoute, date: actDay),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expect(screenText(tester), contains(str(locale, 'errors.FORBIDDEN')));
        expectNoOverflow(tester);
      });
    });

    group('targets of one member ($locale)', () {
      testWidgets('totals, then families, products: only changed cells sent', (
        tester,
      ) async {
        final api = ActionsApi(targets: _grid(withReceived: true)).register();
        await pumpScreen(
          tester,
          const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        final text = screenText(tester);
        expect(text, contains('SELLER 005'));
        // Received and remaining as the API sent them.
        expect(find.byKey(const Key('received-total-da')), findsOneWidget);
        expect(find.byKey(const Key('remaining-total-da')), findsOneWidget);
        expect(text, contains('71 440,00'));
        final nbBl = find.byKey(const Key('target-total-nbBl'));
        expect(tester.widget<TextField>(nbBl).controller!.text, '8');
        await tester.enterText(nbBl, '9');
        // A product under its family.
        await _tap(
          tester,
          find.byKey(
            const Key('toggle-c:c1a1d31c-7af2-4ca5-830c-00f5a330443f'),
          ),
        );
        final juice = find.byKey(const Key('target-$juiceKey-caisses'));
        await _reach(tester, juice);
        await tester.enterText(juice, '7');
        await tester.pumpAndSettle();
        await _tap(tester, find.byKey(const Key('targets-save')));
        final put = api.sent('PUT', '/targets').single;
        expect(put.query, {'period': '2027-03'});
        expect(put.body, {
          'cells': [
            {
              'userId': actSeller,
              'metric': 'NB_BL',
              'scope': null,
              'value': '9',
            },
            {
              'userId': actSeller,
              'metric': 'CAISSES',
              'scope': {'productId': 'af215440-cbb1-4420-8468-6977dfc02aaa'},
              'value': '7',
            },
          ],
        });
        expect(find.byType(SnackBar), findsOneWidget);
        expect(api.sent('GET', '/targets').length, 2);
        expectNoOverflow(tester);
      });

      testWidgets('Nb BL refuses decimals: no save', (tester) async {
        final api = ActionsApi().register();
        await pumpScreen(
          tester,
          const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        final nbBl = find.byKey(const Key('target-total-nbBl'));
        await tester.enterText(nbBl, '8,5');
        await tester.pumpAndSettle();
        // The field takes digits only.
        expect(tester.widget<TextField>(nbBl).controller!.text, '85');
        final da = find.byKey(const Key('target-total-da'));
        await tester.enterText(da, '1,234');
        await tester.pumpAndSettle();
        expect(
          screenText(tester),
          contains(str(locale, 'action.targets_invalid_da')),
        );
        await _tap(tester, find.byKey(const Key('targets-save')));
        expect(api.sent('PUT'), isEmpty);
        expectNoOverflow(tester);
      });

      testWidgets('409 TARGETS_CHANGED: reloaded, says someone else saved', (
        tester,
      ) async {
        final api = ActionsApi(
          replies: {
            'PUT /targets': const FakeReply(409, {
              'code': 'TARGETS_CHANGED',
              'message': 'x',
            }),
          },
        ).register();
        await pumpScreen(
          tester,
          const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        final nbBl = find.byKey(const Key('target-total-nbBl'));
        await tester.enterText(nbBl, '9');
        await _tap(tester, find.byKey(const Key('targets-save')));
        expect(api.sent('GET', '/targets').length, 2);
        expect(
          screenText(tester),
          contains(str(locale, 'action.targets_changed')),
        );
        // The typed value is gone: the screen shows what is saved now.
        expect(tester.widget<TextField>(nbBl).controller!.text, '8');
        expectNoOverflow(tester);
      });

      testWidgets('canEdit false: read only, no save', (tester) async {
        ActionsApi(targets: _grid(canEdit: false)).register();
        await pumpScreen(
          tester,
          const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(find.byKey(const Key('targets-readonly')), findsOneWidget);
        expect(find.byKey(const Key('targets-save')), findsNothing);
        expect(find.byType(TextField), findsNothing);
        expect(screenText(tester), contains('28 560,00'));
      });

      testWidgets('refused (403): error state with the message', (
        tester,
      ) async {
        ActionsApi(replies: {'GET /targets': forbidden}).register();
        await pumpScreen(
          tester,
          const MemberTargetsScreen(userId: actSeller, period: '2027-03'),
          locale: locale,
          user: _lead,
        );
        await _settle(tester);
        expect(screenText(tester), contains(str(locale, 'errors.FORBIDDEN')));
        expectNoOverflow(tester);
      });
    });
  }

  group('entry points', () {
    testWidgets('member page: the superviseur has an actions button', (
      tester,
    ) async {
      ActionsApi().register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: actSeller, period: '2027-03'),
        locale: 'fr',
        user: _lead,
      );
      await _settle(tester);
      expect(find.byKey(const Key('member-actions')), findsOneWidget);
    });

    testWidgets('member page: the chef de zone has none', (tester) async {
      ActionsApi().register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: actSeller, period: '2027-03'),
        locale: 'fr',
        user: areaManager(),
      );
      await _settle(tester);
      expect(find.byKey(const Key('member-actions')), findsNothing);
    });

    testWidgets('Tournées: edit today or later, never a past day', (
      tester,
    ) async {
      ActionsApi().register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: actSeller, period: '2027-03'),
        locale: 'ar',
        user: _lead,
      );
      await _settle(tester);
      await _tap(tester, find.byKey(const Key('member-tab-routes')));
      const route19 = '069c86bb-f6fb-4c92-b80f-0ebabacd7bd2';
      // Today (the API's day) is selected first.
      expect(
        find.byKey(const Key('edit-day-$route19-2027-03-10')),
        findsOneWidget,
      );
      await _tap(tester, find.byKey(const Key('strip-2027-03-09')));
      expect(
        find.byKey(const Key('edit-day-$route19-2027-03-09')),
        findsNothing,
      );
      expectNoOverflow(tester);
    });
  });
}
