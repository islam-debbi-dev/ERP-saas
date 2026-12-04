import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/design/design.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/features/leads/ui/area_team_screen.dart';
import 'package:orvynt_starter/features/leads/ui/clients_without_commune_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';

import '../../helpers/pump_app.dart';
import '../today/field_home_test.dart' show screenText;
import 'lead_api.dart';

/// Phase 40g task 04 items 3 and 4: the member page (cards, table per
/// product, dated routes read only on past days, a way back), the chef de
/// zone's Equipe tab and the short list of clients without a commune.
const _seller = 'ecb8c12e-a95c-40aa-9e51-41828c46488f';
const _tall = Size(360, 3000);

Future<void> _settle(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 30)),
  );
  await tester.pumpAndSettle();
}

Future<void> _openRoutes(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('member-tab-routes')));
  await _settle(tester);
}

Future<void> _pick(WidgetTester tester, String date) async {
  final f = find.byKey(Key('strip-$date'));
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await _settle(tester);
}

/// A host page that pushes [child], as the router does: the member page
/// has a way back.
class _Host extends StatelessWidget {
  const _Host(this.child);

  final Widget child;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Center(
      child: TextButton(
        key: const Key('host-open'),
        onPressed: () => Navigator.of(
          context,
        ).push(MaterialPageRoute<void>(builder: (_) => child)),
        child: const Text('open'),
      ),
    ),
  );
}

void main() {
  tearDown(() => getIt.reset());

  group('member page', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('cards and the table per product ($locale)', (tester) async {
        final api = LeadApi().register();
        await pumpScreen(
          tester,
          const MemberScreen(userId: _seller, period: '2027-03'),
          locale: locale,
          user: supervisor(),
          size: _tall,
        );
        expectNoOverflow(tester);
        expect(api.paths, contains('/stats/members/$_seller'));
        expect(api.adapter.sent.first.query['period'], '2027-03');
        expect(screenText(tester), contains('SELLER 005'));
        for (final m in ['caTtc', 'caisses', 'nbBl']) {
          expect(find.byKey(Key('kpi-$m')), findsOneWidget);
        }
        expect(
          find.byKey(const Key('product-af215440-cbb1-4420-8468-6977dfc02aaa')),
          findsOneWidget,
        );
        final text = screenText(tester);
        expect(text, contains('Jus orange'));
        expect(text, contains('50,0 %'));
      });
    }

    testWidgets('dated routes: strip, past day read only, stops in order', (
      tester,
    ) async {
      final api = LeadApi().register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: _seller, period: '2027-03'),
        locale: 'fr',
        user: supervisor(),
      );
      await _openRoutes(tester);
      expectNoOverflow(tester);
      expect(api.paths, contains('/users/$_seller/routes'));
      final q = api.adapter.sent
          .lastWhere((s) => s.path == '/users/$_seller/routes')
          .query;
      expect(q['from'], '2027-03-03');
      expect(q['to'], '2027-03-17');
      // Today first, from the API's day (calendar.today).
      expect(find.byKey(const Key('date-strip')), findsOneWidget);
      expect(api.paths.last, matches(RegExp(r'^/routes/.+/days/2027-03-10$')));
      await _pick(tester, '2027-03-09');
      expect(api.paths.last, matches(RegExp(r'^/routes/.+/days/2027-03-09$')));
      expect(find.byKey(const Key('day-readonly')), findsOneWidget);
      expect(find.byKey(const Key('day-list')), findsOneWidget);
      // Nothing to tap on a stop of a lead's view.
      final tiles = find.byKey(const Key('day-stop'));
      expect(tiles, findsWidgets);
      for (final t in tester.widgetList<AppCard>(tiles)) {
        expect(t.onTap, isNull);
      }
    });

    testWidgets('a way back to the screen that opened it', (tester) async {
      LeadApi().register();
      await pumpScreen(
        tester,
        const _Host(MemberScreen(userId: _seller, period: '2027-03')),
        locale: 'ar',
        user: supervisor(),
      );
      await tester.tap(find.byKey(const Key('host-open')));
      await _settle(tester);
      expect(find.byType(MemberScreen), findsOneWidget);
      await tester.tap(find.byType(BackButton));
      await tester.pumpAndSettle();
      expect(find.byType(MemberScreen), findsNothing);
      expect(find.byKey(const Key('host-open')), findsOneWidget);
    });

    testWidgets('very large amounts at 360 never overflow (ar)', (
      tester,
    ) async {
      final m = leadSample('vendeur.member');
      for (final c in m['cards'] as List<dynamic>) {
        final card = c as Map<String, dynamic>;
        if (card['unit'] == 'DA') {
          card['value'] = '987654321098.76';
          card['objectif'] = '999999999999.99';
        }
      }
      for (final p in m['products'] as List<dynamic>) {
        final da = (p as Map<String, dynamic>)['da'] as Map<String, dynamic>;
        da['realisation'] = '987654321098.76';
        da['objectif'] = '999999999999.99';
      }
      LeadApi(member: m).register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: _seller, period: '2027-03'),
        locale: 'ar',
        user: supervisor(),
        size: _tall,
      );
      expectNoOverflow(tester);
      expect(screenText(tester), contains('987 654 321 098,76'));
    });
  });

  group('Equipe of the chef de zone', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets('his superviseurs and their members ($locale)', (
        tester,
      ) async {
        final api = LeadApi().register();
        final opened = <String>[];
        await pumpScreen(
          tester,
          AreaTeamScreen(onOpenMember: (_, id) => opened.add(id)),
          locale: locale,
          user: areaManager(),
        );
        expectNoOverflow(tester);
        expect(api.paths, contains('/users/team'));
        final text = screenText(tester);
        expect(text, contains('SUPERVISOR 003'));
        expect(text, contains('SELLER 005'));
        expect(text, contains('PREVENDEUR 007'));
        // The livreur has no member page.
        expect(text, isNot(contains('LIVREUR 009')));
        await tester.tap(find.byKey(const Key('team-member-$_seller')));
        await tester.pumpAndSettle();
        expect(opened, [_seller]);
      });
    }

    testWidgets('without the tree (module off): the flat list', (tester) async {
      final api = LeadApi(treeStatus: 403).register();
      await pumpScreen(
        tester,
        const AreaTeamScreen(),
        locale: 'fr',
        user: areaManager(),
      );
      expectNoOverflow(tester);
      expect(api.paths, contains('/users/sellers'));
      expect(api.adapter.sent.last.query['orderTakers'].toString(), 'true');
      expect(find.byKey(const Key('team-member-$_seller')), findsOneWidget);
    });
  });

  testWidgets('clients without a commune: the short list', (tester) async {
    final api = LeadApi().register();
    await pumpScreen(
      tester,
      const ClientsWithoutCommuneScreen(),
      locale: 'fr',
      user: supervisor(),
    );
    expectNoOverflow(tester);
    expect(api.paths, contains('/clients/without-commune'));
    final text = screenText(tester);
    expect(text, contains('Épicerie Sans Commune'));
    expect(text, contains('C002'));
  });
}
