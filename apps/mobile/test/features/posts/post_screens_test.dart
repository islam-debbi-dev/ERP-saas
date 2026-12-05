import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/lead_home_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';

import '../../helpers/pump_app.dart';
import '../leads/actions_api.dart';
import '../leads/lead_api.dart';
import '../today/field_home_test.dart' show screenText;

/// Phase 41c task 02: the superviseur and chef de zone homes, the member page
/// and the targets screen lead with the truck or the post (PostLabel), with
/// fake 41b API answers: carrier rows, a vacant post, no Top clients.
const _tall = Size(360, 9000);
const _seller = 'ecb8c12e-a95c-40aa-9e51-41828c46488f';
const _shots = String.fromEnvironment('SHOTS');

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 3; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 30)),
    );
    await tester.pumpAndSettle();
  }
}

Map<String, dynamic> _truck(String label, String? holder, String id) => {
  'kind': 'vehicle',
  'id': id,
  'label': label,
  'labels': null,
  'holder': holder,
  'holders': <dynamic>[],
};

Map<String, dynamic> _post(String fr, String ar, String? holder, String id) => {
  'kind': 'post',
  'id': id,
  'label': fr,
  'labels': {'ar': ar, 'fr': fr, 'en': fr},
  'holder': holder,
  'holders': <dynamic>[],
};

/// The superviseur's home with trucks on the member cards: a long code, a
/// truck nobody drives, a seller with no truck (person row).
Map<String, dynamic> _teamByTruck() {
  final h = teamHome();
  final m = h['members'] as List<dynamic>;
  (m[0] as Map<String, dynamic>)['carrier'] = _truck(
    'CAM-SETIF-GROS-2027-0042',
    'PREVENDEUR 007',
    't1',
  );
  (m[1] as Map<String, dynamic>)['carrier'] = _truck('CAM-02', null, 't2');
  (m[2] as Map<String, dynamic>)['carrier'] = {
    'kind': 'person',
    'id': (m[2] as Map<String, dynamic>)['id'],
    'label': 'PREVENDEUR 008',
    'labels': null,
    'holder': null,
    'holders': <dynamic>[],
  };
  return h;
}

Map<String, dynamic> _top(
  String id,
  String label,
  String? holder,
  String? pct,
) => {
  'id': id,
  'label': label,
  'holder': holder,
  'ttc': '1250000.00',
  'objectif': pct == null ? null : '2000000.00',
  'percent': pct,
};

Map<String, dynamic> _dashboardTeam() => {
  'top': {
    'products': <dynamic>[],
    'dormant': <dynamic>[],
    'trucks': [
      _top('t1', 'CAM-SETIF-GROS-2027-0042', 'PREVENDEUR 007', '62.5'),
      _top('t2', 'CAM-02', null, null),
    ],
  },
};

Map<String, dynamic> _dashboardArea() {
  final d = _dashboardTeam();
  (d['top'] as Map<String, dynamic>)['supervisorPosts'] = [
    _top('z1', 'Superviseur Sétif ville', 'SUPERVISOR 003', '80.0'),
    _top('z2', 'Superviseur Bordj', null, null),
  ];
  return d;
}

Future<void> _shot(WidgetTester tester, GlobalKey key, String name) async {
  if (_shots.isEmpty) return;
  await tester.runAsync(() async {
    final b = key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final img = await b.toImage();
    final bytes = await img.toByteData(format: ui.ImageByteFormat.png);
    File('$_shots/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
  });
}

void main() {
  tearDown(() => getIt.reset());

  group('superviseur home', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets(
        'truck cards, vacant truck, Top camions, no Top clients ($locale)',
        (tester) async {
          final api = LeadApi(
            home: _teamByTruck(),
            dashboard: _dashboardTeam(),
          ).register();
          final shot = GlobalKey();
          await pumpScreen(
            tester,
            RepaintBoundary(
              key: shot,
              child: const LeadHomeScreen(initialPeriod: '2027-03'),
            ),
            locale: locale,
            user: supervisor(),
            size: _tall,
          );
          await _settle(tester);
          expectNoOverflow(tester);
          // Default rows: carriers (no `by` sent).
          expect(api.adapter.sent.first.query.containsKey('by'), isFalse);
          final text = screenText(tester);
          // The truck code leads, the holder is the small line.
          expect(text, contains('CAM-SETIF-GROS-2027-0042'));
          expect(
            find.descendant(
              of: find.byKey(
                const Key('person-2150360f-c6af-4f14-bf71-2ddbdd7a33e0'),
              ),
              matching: find.byKey(const Key('post-holder')),
            ),
            findsOneWidget,
          );
          // The truck nobody drives says "Sans chauffeur" (a truck is not a
          // post, same rule as the web); the person row says nothing.
          expect(
            find.descendant(
              of: find.byKey(
                const Key('person-ecb8c12e-a95c-40aa-9e51-41828c46488f'),
              ),
              matching: find.byKey(const Key('post-no-driver')),
            ),
            findsOneWidget,
          );
          expect(
            find.descendant(
              of: find.byKey(
                const Key('person-ecb8c12e-a95c-40aa-9e51-41828c46488f'),
              ),
              matching: find.byKey(const Key('post-vacant')),
            ),
            findsNothing,
          );
          expect(
            find.descendant(
              of: find.byKey(
                const Key('person-be69d7e8-9f6a-4b9d-a21f-893f81da7e0a'),
              ),
              matching: find.byKey(const Key('post-vacant')),
            ),
            findsNothing,
          );
          // Top camions, in the API order, no Top clients, no supervisor posts.
          expect(api.paths, contains('/dashboard'));
          expect(find.byKey(const Key('top-truck-t1')), findsOneWidget);
          expect(find.byKey(const Key('top-truck-t2')), findsOneWidget);
          expect(
            tester.getTopLeft(find.byKey(const Key('top-truck-t1'))).dy,
            lessThan(
              tester.getTopLeft(find.byKey(const Key('top-truck-t2'))).dy,
            ),
          );
          expect(find.byKey(const Key('top-post-z1')), findsNothing);
          expect(find.byKey(const Key('top-no-objectif')), findsOneWidget);
          expect(text.toLowerCase(), isNot(contains('top clients')));
          await _shot(tester, shot, 'home-supervisor-$locale-360');
        },
      );
    }

    testWidgets('Par personne asks by=person and shows the people', (
      tester,
    ) async {
      final api = LeadApi(
        home: teamHome(),
        dashboard: _dashboardTeam(),
      ).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      await _settle(tester);
      expect(find.byKey(const Key('carrier-switch')), findsOneWidget);
      await tester.tap(find.byKey(const Key('switch-person')));
      await _settle(tester);
      expect(
        api.adapter.sent.where((s) => s.path == '/stats/home').last.query['by'],
        'person',
      );
      expect(
        find.byKey(const Key('post-title')),
        findsNWidgets(2),
      ); // the two top trucks only
      expect(screenText(tester), contains('SELLER 005'));
      // Back to trucks and posts: the first read is kept, no new `by`.
      await tester.tap(find.byKey(const Key('switch-carrier')));
      await _settle(tester);
    });

    testWidgets('the dashboard failing hides the Tops, the home stays', (
      tester,
    ) async {
      LeadApi(home: _teamByTruck()).register();
      await pumpScreen(
        tester,
        const LeadHomeScreen(initialPeriod: '2027-03'),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      await _settle(tester);
      expectNoOverflow(tester);
      expect(find.byKey(const Key('top-truck-t1')), findsNothing);
      expect(screenText(tester), contains('CAM-02'));
    });
  });

  group('chef de zone home', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets(
        'supervisor posts, Top camions and Top postes superviseur ($locale)',
        (tester) async {
          final h = areaHome();
          (h['ranking'] as List<dynamic>)[0]['carrier'] = _post(
            'Superviseur Sétif ville',
            'منصب المشرف سطيف المدينة',
            'SUPERVISOR 003',
            'z1',
          );
          (h['ranking'] as List<dynamic>).add({
            ...((h['ranking'] as List<dynamic>)[0] as Map<String, dynamic>),
            'id': null,
            'fullName': '',
            'link': null,
            'carrier': _post(
              'Superviseur Bordj',
              'منصب المشرف برج',
              null,
              'z2',
            ),
          });
          LeadApi(home: h, dashboard: _dashboardArea()).register();
          final shot = GlobalKey();
          await pumpScreen(
            tester,
            RepaintBoundary(
              key: shot,
              child: const LeadHomeScreen(initialPeriod: '2027-03'),
            ),
            locale: locale,
            user: areaManager(),
            size: _tall,
          );
          await _settle(tester);
          expectNoOverflow(tester);
          final title = locale == 'ar'
              ? 'منصب المشرف سطيف المدينة'
              : 'Superviseur Sétif ville';
          expect(screenText(tester), contains(title));
          expect(find.byKey(const Key('post-vacant')), findsWidgets);
          expect(find.byKey(const Key('top-truck-t1')), findsOneWidget);
          expect(find.byKey(const Key('top-post-z1')), findsOneWidget);
          expect(find.byKey(const Key('top-post-z2')), findsOneWidget);
          expect(
            screenText(tester).toLowerCase(),
            isNot(contains('top clients')),
          );
          await _shot(tester, shot, 'home-chef-$locale-360');
        },
      );
    }
  });

  group('member page and targets', () {
    for (final locale in ['ar', 'fr']) {
      testWidgets(
        'the member page shows the post and the truck he holds ($locale)',
        (tester) async {
          final m = leadSample('vendeur.member');
          m['holds'] = {
            'posts': [
              {
                'id': 'z1',
                'kind': 'CITY',
                'label': 'Superviseur Sétif ville',
                'labels': {
                  'ar': 'منصب المشرف سطيف المدينة',
                  'fr': 'Superviseur Sétif ville',
                  'en': 'Supervisor Setif city',
                },
                'holder': 'SELLER 005',
              },
            ],
            'truck': {
              'id': 't1',
              'label': 'CAM-SETIF-GROS-2027-0042',
              'holder': 'SELLER 005',
            },
          };
          LeadApi(member: m).register();
          final shot = GlobalKey();
          await pumpScreen(
            tester,
            RepaintBoundary(
              key: shot,
              child: const MemberScreen(userId: _seller, period: '2027-03'),
            ),
            locale: locale,
            user: supervisor(),
            size: _tall,
          );
          await _settle(tester);
          expectNoOverflow(tester);
          expect(find.byKey(const Key('member-holds')), findsOneWidget);
          final t = screenText(tester);
          expect(
            t,
            contains(
              locale == 'ar'
                  ? 'منصب المشرف سطيف المدينة'
                  : 'Superviseur Sétif ville',
            ),
          );
          expect(t, contains('CAM-SETIF-GROS-2027-0042'));
          await _shot(tester, shot, 'member-$locale-360');
        },
      );
    }

    testWidgets('a member who holds nothing has no holds block', (
      tester,
    ) async {
      LeadApi().register();
      await pumpScreen(
        tester,
        const MemberScreen(userId: _seller, period: '2027-03'),
        locale: 'fr',
        user: supervisor(),
        size: _tall,
      );
      await _settle(tester);
      expect(find.byKey(const Key('member-holds')), findsNothing);
    });

    for (final locale in ['ar', 'fr']) {
      testWidgets('the targets screen leads with the truck line ($locale)', (
        tester,
      ) async {
        final g = leadSample('superviseur.targets');
        for (final r in g['rows'] as List<dynamic>) {
          final row = r as Map<String, dynamic>;
          if (row['id'] == actSeller) {
            row['on'] = {
              'kind': 'VEHICLE',
              'id': 't1',
              'label': 'CAM-SETIF-GROS-2027-0042',
            };
          }
        }
        final api = ActionsApi(targets: g);
        final lead = supervisor(
          permissions: const [Permission.targetsView, Permission.targetsEdit],
          features: const [
            Feature.mobileApp,
            Feature.tournees,
            Feature.salesForce,
            Feature.incentives,
            Feature.distributionStats,
          ],
        );
        api.register();
        final shot = GlobalKey();
        await pumpScreen(
          tester,
          RepaintBoundary(
            key: shot,
            child: const MemberTargetsScreen(
              userId: actSeller,
              period: '2027-03',
            ),
          ),
          locale: locale,
          user: lead,
          size: const Size(360, 2400),
        );
        await _settle(tester);
        expectNoOverflow(tester);
        expect(find.byKey(const Key('targets-carrier')), findsOneWidget);
        expect(screenText(tester), contains('CAM-SETIF-GROS-2027-0042'));
        expect(screenText(tester), contains('SELLER 005'));
        await _shot(tester, shot, 'targets-$locale-360');
      });
    }
  });
}
