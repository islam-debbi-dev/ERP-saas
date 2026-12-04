import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/features/leads/ui/lead_home_screen.dart';
import 'package:orvynt_starter/features/leads/ui/lead_widgets.dart';

import '../../helpers/pump_app.dart';
import '../today/field_home_test.dart' show screenText;
import 'lead_api.dart';

/// Phase 40g task 04 items 1, 2, 5 and 6: the Accueil of the superviseur
/// (kind team) and of the chef de zone (kind area). Every figure is the
/// API's string; the app only draws it.
const _tall = Size(360, 9000);

Future<void> _settle(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 30)),
  );
  await tester.pumpAndSettle();
}

double _top(WidgetTester tester, Finder f) => tester.getTopLeft(f).dy;

void main() {
  tearDown(() => getIt.reset());

  group('superviseur home', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('strip, members in the API order, then counters ($locale)', (
        tester,
      ) async {
        final api = LeadApi(home: teamHome()).register();
        await pumpScreen(
          tester,
          const LeadHomeScreen(initialPeriod: '2027-03'),
          locale: locale,
          user: supervisor(),
          size: _tall,
        );
        expectNoOverflow(tester);
        expect(api.paths, contains('/stats/home'));
        expect(api.adapter.sent.first.query['period'], '2027-03');
        // Strip: the five cards, full width.
        for (final m in [
          'caTtc',
          'caisses',
          'nbBl',
          'visitsDone',
          'activeClients',
        ]) {
          expect(find.byKey(Key('kpi-$m')), findsOneWidget);
        }
        final card = tester.getSize(find.byKey(const Key('kpi-caTtc')));
        expect(card.width, greaterThan(300));
        // Members: the API's order (lowest % first), never re-sorted.
        const ids = [
          'person-2150360f-c6af-4f14-bf71-2ddbdd7a33e0',
          'person-ecb8c12e-a95c-40aa-9e51-41828c46488f',
          'person-be69d7e8-9f6a-4b9d-a21f-893f81da7e0a',
        ];
        final tops = [for (final k in ids) _top(tester, find.byKey(Key(k)))];
        expect(tops, orderedEquals([...tops]..sort()));
        expect(
          _top(tester, find.byKey(const Key('kpi-activeClients'))),
          lessThan(tops.first),
        );
        // Counters after the members.
        final orders = find.byKey(const Key('counter-ordersToAssign'));
        final clients = find.byKey(const Key('counter-clientsWithoutCommune'));
        expect(_top(tester, orders), greaterThan(tops.last));
        expect(_top(tester, clients), greaterThan(tops.last));
        final text = screenText(tester);
        expect(text, contains('SELLER 005'));
        expect(text, contains('40,0 %'));
        expect(text, contains('28 560,00'));
        // A member without an objectif says so in words.
        expect(
          find.descendant(
            of: find.byKey(Key(ids[2])),
            matching: find.byKey(const Key('person-no-objectif')),
          ),
          findsOneWidget,
        );
        // The state of a member in colour and words.
        expect(
          find.descendant(
            of: find.byKey(Key(ids[1])),
            matching: find.byKey(const Key('kpi-state-LATE')),
          ),
          findsOneWidget,
        );
      });
    }

    testWidgets('a member card opens his page; counters open app screens', (
      tester,
    ) async {
      LeadApi(home: teamHome()).register();
      final opened = <String>[];
      await pumpScreen(
        tester,
        LeadHomeScreen(
          initialPeriod: '2027-03',
          onOpenMember: (_, id, _) => opened.add('member:$id'),
          onOpenOrdersToAssign: (_) => opened.add('orders'),
          onOpenClientsWithoutCommune: (_) => opened.add('clients'),
        ),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      await tester.tap(
        find.byKey(const Key('person-ecb8c12e-a95c-40aa-9e51-41828c46488f')),
      );
      await tester.tap(find.byKey(const Key('counter-ordersToAssign')));
      await tester.tap(find.byKey(const Key('counter-clientsWithoutCommune')));
      await tester.pumpAndSettle();
      expect(opened, [
        'member:ecb8c12e-a95c-40aa-9e51-41828c46488f',
        'orders',
        'clients',
      ]);
    });

    testWidgets('a counter at 0 says there is nothing to do', (tester) async {
      LeadApi(home: teamHome(toAssign: 0, noCommune: 0)).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      expect(find.text('Rien à faire.'), findsNWidgets(2));
    });

    testWidgets('no member: an empty state, not a blank', (tester) async {
      final h = teamHome()..['members'] = <Object>[];
      LeadApi(home: h).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      expect(find.text('Aucun membre'), findsOneWidget);
    });

    testWidgets('month picker: current month first, previous, no future', (
      tester,
    ) async {
      final api = LeadApi(home: teamHome()).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      expect(find.byKey(const Key('month-label')), findsOneWidget);
      expect(screenText(tester), contains('Mars 2027'));
      final next = tester.widget<IconButton>(
        find.byKey(const Key('month-next')),
      );
      expect(next.onPressed, isNull);
      await tester.tap(find.byKey(const Key('month-prev')));
      await _settle(tester);
      // The Top camions read of the dashboard (phase 41c) may come after.
      expect(
        api.adapter.sent
            .lastWhere((s) => s.path == '/stats/home')
            .query['period'],
        '2027-02',
      );
      expect(screenText(tester), contains('Février 2027'));
      final next2 = tester.widget<IconButton>(
        find.byKey(const Key('month-next')),
      );
      expect(next2.onPressed, isNotNull);
    });

    testWidgets('error: message and retry', (tester) async {
      final api = LeadApi(home: teamHome(), homeStatus: 500).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: supervisor(),
      );
      expect(find.text('Réessayer'), findsOneWidget);
      final before = api.paths.length;
      await tester.tap(find.text('Réessayer'));
      await _settle(tester);
      expect(api.paths.length, before + 1);
    });

    testWidgets('offline: the error state, no crash', (tester) async {
      LeadApi(
        home: teamHome(),
        homeFailure: DioExceptionType.connectionError,
      ).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'ar',
        user: supervisor(),
      );
      expectNoOverflow(tester);
      expect(find.byKey(const Key('lead-home-list')), findsNothing);
      expect(find.text('إعادة المحاولة'), findsOneWidget);
    });

    for (final locale in ['ar', 'fr']) {
      testWidgets('very large amounts at 360 never overflow ($locale)', (
        tester,
      ) async {
        LeadApi(home: withLargeAmounts(teamHome())).register();
        await pumpScreen(
          tester,
          const LeadHomeScreen(initialPeriod: '2027-03'),
          locale: locale,
          user: supervisor(),
          size: _tall,
        );
        expectNoOverflow(tester);
        expect(screenText(tester), contains('987 654 321 098,76'));
      });
    }
  });

  group('chef de zone home', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('strip, ranking, map and list of communes ($locale)', (
        tester,
      ) async {
        LeadApi(home: areaHome()).register();
        await pumpScreen(
          tester,
          const LeadHomeScreen(initialPeriod: '2027-03'),
          locale: locale,
          user: areaManager(),
          size: _tall,
        );
        expectNoOverflow(tester);
        expect(find.byKey(const Key('kpi-caTtc')), findsOneWidget);
        const sup = Key('ranking-1f2f5a4f-874b-4950-8f21-4925384bff58');
        expect(find.byKey(sup), findsOneWidget);
        final map = find.byKey(const Key('commune-map'));
        expect(map, findsOneWidget);
        expect(_top(tester, find.byKey(sup)), lessThan(_top(tester, map)));
        // A marker per commune with a point; 2802 has none: list only.
        expect(find.byKey(const Key('commune-marker-2801')), findsOneWidget);
        expect(find.byKey(const Key('commune-marker-2803')), findsOneWidget);
        expect(find.byKey(const Key('commune-marker-2802')), findsNothing);
        for (final code in [2801, 2802, 2803]) {
          expect(find.byKey(Key('commune-row-$code')), findsOneWidget);
        }
        expect(
          _top(tester, find.byKey(const Key('commune-row-2801'))),
          greaterThan(_top(tester, map)),
        );
        // The chips: % and level in words.
        expect(find.byKey(const Key('commune-level-ABOVE')), findsOneWidget);
        expect(find.byKey(const Key('commune-level-BELOW')), findsOneWidget);
        expect(find.byKey(const Key('commune-level-NONE')), findsOneWidget);
        expect(find.byKey(const Key('communes-help')), findsOneWidget);
        expect(find.byKey(const Key('map-list-only')), findsOneWidget);
      });
    }

    testWidgets('the communes are compared with last month, said in words', (
      tester,
    ) async {
      LeadApi(home: areaHome()).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: areaManager(),
        size: _tall,
      );
      final text = screenText(tester);
      expect(
        text,
        contains(
          'Chaque commune est comparée aux mêmes jours du mois dernier, '
          'pas à un objectif.',
        ),
      );
      expect(text, contains('125,0 %'));
      expect(text, contains('En hausse'));
      expect(text, contains('En baisse'));
      expect(text, contains("M'Sila"));
    });

    testWidgets('the full screen map: same markers, list-only commune absent', (
      tester,
    ) async {
      LeadApi(home: areaHome()).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'ar',
        user: areaManager(),
        size: _tall,
      );
      await tester.tap(find.byKey(const Key('map-open')));
      await tester.pumpAndSettle();
      expect(find.byType(CommuneMapScreen), findsOneWidget);
      expectNoOverflow(tester);
      final inFull = find.descendant(
        of: find.byType(CommuneMapScreen),
        matching: find.byKey(const Key('commune-marker-2801')),
      );
      expect(inFull, findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(CommuneMapScreen),
          matching: find.byKey(const Key('commune-marker-2802')),
        ),
        findsNothing,
      );
    });

    testWidgets('map not available for him: the list only, said', (
      tester,
    ) async {
      LeadApi(home: areaHome(mapAvailable: false)).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: areaManager(),
        size: _tall,
      );
      expect(find.byKey(const Key('commune-map')), findsNothing);
      expect(find.byKey(const Key('map-unavailable')), findsOneWidget);
      expect(find.byKey(const Key('commune-row-2802')), findsOneWidget);
    });

    testWidgets('very large amounts at 360 never overflow (ar)', (
      tester,
    ) async {
      LeadApi(home: withLargeAmounts(areaHome())).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'ar',
        user: areaManager(),
        size: _tall,
      );
      expectNoOverflow(tester);
      expect(screenText(tester), contains('987 654 321 098,76'));
    });
  });
}
