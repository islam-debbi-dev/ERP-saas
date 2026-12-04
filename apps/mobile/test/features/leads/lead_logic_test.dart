import 'dart:convert';
import 'dart:io';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/features/leads/data/lead_models.dart';
import 'package:orvynt_starter/features/leads/data/leads_repository.dart';
import 'package:orvynt_starter/features/leads/logic/lead_logic.dart';
import 'package:orvynt_starter/features/stats/data/stats_models.dart';

import '../../helpers/fake_adapter.dart';

/// Phase 40g task 04: the superviseur and chef de zone homes. The month,
/// the web links mapped to app screens, the communes drawn on the map, the
/// chef de zone's team tree and the calls of the leads' repository.
final Map<String, dynamic> _samples =
    jsonDecode(File('test/fixtures/phase40g_samples.json').readAsStringSync())
        as Map<String, dynamic>;

Object? _response(String key) =>
    jsonDecode(jsonEncode((_samples[key] as Map<String, dynamic>)['response']));

T _ok<T>(ApiResult<T> r) => switch (r) {
  Success(:final data) => data,
  Failure(:final error) => throw StateError('failed: ${error.code}'),
};

(LeadsRepository, FakeAdapter) _repo(FakeReply Function(RequestOptions) h) {
  final adapter = FakeAdapter(h);
  final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
    ..httpClientAdapter = adapter;
  return (LeadsRepository.of(ApiClient(dio: dio)), adapter);
}

Map<String, dynamic> _node(
  String id,
  String role, {
  bool active = true,
  List<Map<String, dynamic>> members = const [],
}) => {
  'id': id,
  'fullName': 'Name $id',
  'role': role,
  'active': active,
  'members': members,
};

void main() {
  group('LeadMonth', () {
    test('the month of a day, previous and next across the year', () {
      expect(LeadMonth.of('2027-03-10'), '2027-03');
      expect(LeadMonth.previous('2027-03'), '2027-02');
      expect(LeadMonth.previous('2027-01'), '2026-12');
      expect(LeadMonth.next('2026-12'), '2027-01');
      expect(LeadMonth.next('2027-03'), '2027-04');
    });

    test('no month after the current one', () {
      expect(LeadMonth.canGoNext('2027-02', '2027-03'), isTrue);
      expect(LeadMonth.canGoNext('2027-03', '2027-03'), isFalse);
      expect(LeadMonth.canGoNext('2026-12', '2027-03'), isTrue);
    });

    test('month number for its name, year apart', () {
      expect(LeadMonth.monthNumber('2027-03'), '03');
      expect(LeadMonth.year('2027-03'), '2027');
    });
  });

  group('web links mapped to app screens (never called)', () {
    test('the two counters and a member page', () {
      expect(
        mapLeadLink('/commandes?aAssigner=1'),
        const LeadLink(LeadLinkKind.ordersToAssign),
      );
      expect(
        mapLeadLink('/clients/sans-commune'),
        const LeadLink(LeadLinkKind.clientsWithoutCommune),
      );
      expect(
        mapLeadLink(
          '/equipe/ecb8c12e-a95c-40aa-9e51-41828c46488f?period=2027-03',
        ),
        const LeadLink(
          LeadLinkKind.member,
          id: 'ecb8c12e-a95c-40aa-9e51-41828c46488f',
        ),
      );
    });

    test('a link the app has no screen for maps to nothing', () {
      expect(mapLeadLink(null), isNull);
      expect(mapLeadLink('/statistiques/kpi/caTtc?period=2027-03'), isNull);
      expect(mapLeadLink('/equipe/'), isNull);
    });

    // Task 07 (security F1): the id becomes a router path and an API path,
    // so only a UUID is taken; anything else is not tappable.
    test('a member link whose id is not a UUID maps to nothing', () {
      for (final link in [
        '/equipe/ecb8c12e?period=2027-03',
        '/equipe/x%3Fperiod%3D1990-01',
        '/equipe/..%2F..%2Fusers',
        '/equipe/ecb8c12e-a95c-40aa-9e51-41828c46488f%2F..',
        '/equipe/ecb8c12e-a95c-40aa-9e51-41828c46488fx',
      ]) {
        expect(mapLeadLink(link), isNull, reason: link);
      }
    });
  });

  test('only communes with a point are drawn on the map', () {
    final home = StatsHome.fromJson(
      _response('chefDeZone.home')! as Map<String, dynamic>,
    );
    final without = HomeCommune(
      code: 2802,
      label: 'Sans point',
      current: Decimal.parse('10.00'),
      previous: Decimal.parse('5.00'),
    );
    final all = [...home.communes, without];
    expect(communesOnMap(all).map((c) => c.code), [2801]);
    expect(all.map((c) => c.code), [2801, 2802]);
  });

  group('team tree of the chef de zone', () {
    test('his superviseurs with their sellers and pré-vendeurs', () {
      final tree = [
        TeamNode.fromJson(
          _node(
            'area',
            'AREA_MANAGER',
            members: [
              _node(
                'sup-a',
                'SUPERVISOR',
                members: [
                  _node('s1', 'SELLER'),
                  _node('p1', 'PREVENDEUR'),
                  _node('l1', 'LIVREUR'),
                  _node('old', 'SELLER', active: false),
                ],
              ),
              _node('sup-b', 'SUPERVISOR'),
              _node('s2', 'SELLER'),
            ],
          ),
        ),
      ];
      final groups = leadTeamGroups(tree, selfId: 'area');
      expect(groups.map((g) => g.lead?.id), ['sup-a', 'sup-b', null]);
      expect(groups[0].members.map((m) => m.id), ['s1', 'p1']);
      expect(groups[1].members, isEmpty);
      expect(groups[2].members.map((m) => m.id), ['s2']);
    });

    test('no one directly under him: no group without a superviseur', () {
      final tree = [
        TeamNode.fromJson(
          _node(
            'area',
            'AREA_MANAGER',
            members: [
              _node('sup-a', 'SUPERVISOR', members: [_node('s1', 'SELLER')]),
            ],
          ),
        ),
      ];
      final groups = leadTeamGroups(tree, selfId: 'area');
      expect(groups.map((g) => g.lead?.id), ['sup-a']);
    });
  });

  group('LeadsRepository', () {
    test('GET /users/team: the tree', () async {
      final (repo, adapter) = _repo(
        (_) => FakeReply(200, [
          _node('area', 'AREA_MANAGER', members: [_node('s', 'SUPERVISOR')]),
        ]),
      );
      final tree = _ok(await repo.teamTree());
      expect(adapter.sent.single.path, '/users/team');
      expect(tree.single.members.single.role, 'SUPERVISOR');
    });

    test('GET /clients/without-commune: total and a page', () async {
      final (repo, adapter) = _repo(
        (_) => const FakeReply(200, {
          'total': 3,
          'items': [
            {
              'id': 'c1',
              'code': 'C001',
              'name': 'Épicerie Sans Commune',
              'phone': '0550 00 00 00',
            },
          ],
          'nextCursor': 'c1',
        }),
      );
      final page = _ok(await repo.clientsWithoutCommune());
      expect(adapter.sent.single.path, '/clients/without-commune');
      expect(adapter.sent.single.query['limit'], 50);
      expect(page.total, 3);
      expect(page.items.single.name, 'Épicerie Sans Commune');
      expect(page.nextCursor, 'c1');
    });

    test('a member\'s days: 7 back and 7 ahead of the API day', () async {
      final (repo, adapter) = _repo(
        (_) => FakeReply(200, _response('superviseur.memberRoutes')),
      );
      final days = _ok(await repo.memberDays('u1', '2027-03-10'));
      final sent = adapter.sent.single;
      expect(sent.path, '/users/u1/routes');
      expect(sent.query['from'], '2027-03-03');
      expect(sent.query['to'], '2027-03-17');
      expect(days.first.date, '2027-03-17');
    });

    test('a member\'s day: GET /routes/:id/days/:date per route', () async {
      final memberRoutes = _response('superviseur.memberRoutes');
      final (repo, adapter) = _repo((o) {
        if (o.path.startsWith('/users/')) return FakeReply(200, memberRoutes);
        return FakeReply(200, _response('superviseur.routeDay'));
      });
      final list = _ok(await repo.memberDays('u1', '2027-03-10'));
      final views = _ok(await repo.stopsOf(list.first));
      expect(adapter.sent.last.path, startsWith('/routes/'));
      expect(adapter.sent.last.path, endsWith('/days/2027-03-17'));
      expect(views, hasLength(1));
    });
  });
}
