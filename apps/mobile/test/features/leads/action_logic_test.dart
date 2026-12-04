import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/features/leads/data/action_models.dart';
import 'package:orvynt_starter/features/leads/data/actions_repository.dart';
import 'package:orvynt_starter/features/leads/logic/action_logic.dart';

import '../../helpers/fake_adapter.dart';
import 'lead_api.dart';

const _seller = 'ecb8c12e-a95c-40aa-9e51-41828c46488f';
const _pre = '2150360f-c6af-4f14-bf71-2ddbdd7a33e0';
const _route = '0e97684a-9b22-45ee-9ea2-9192f2087c47';
const _family = 'c:c1a1d31c-7af2-4ca5-830c-00f5a330443f';
const _juice = 'p:af215440-cbb1-4420-8468-6977dfc02aaa';
const _water = 'p:728e686b-e278-4bce-86c2-5bf372e3ac56';

T _data<T>(ApiResult<T> r) => switch (r) {
  Success(:final data) => data,
  Failure(:final error) => throw StateError('$error'),
};

DayOverride _ov(String id, String action, [int? position]) => DayOverride(
  clientId: id,
  clientName: id,
  action: action,
  position: position,
);

void main() {
  group('models read the API answers of task 01', () {
    test('zones, zone history, linked truck', () {
      final zones = [
        for (final z in leadSampleList('superviseur.zones'))
          FieldZone.fromJson(z as Map<String, dynamic>),
      ];
      expect(zones.map((z) => z.name), ['Ville Bou Saada', "Ville M'Sila"]);
      expect(zones.first.parentZoneName, 'Zone Hodna');

      final h = ZoneHistory.fromJson(leadSample('superviseur.zoneHistory'));
      expect(h.current?.zoneName, 'Ville Bou Saada');
      expect(h.current?.validTo, isNull);
      expect(h.items, hasLength(2));
      expect(h.items.last.zoneName, "Ville M'Sila");
      expect(h.items.last.validTo, '2027-03-10T09:00:00.000Z');
      expect(h.items.first.assignedBy, 'SUPERVISOR 003');

      final linked = LinkedTruckResult.fromJson(
        leadSample('superviseur.setLinkedVehicle'),
      );
      expect(linked.userId, _pre);
      expect(linked.vehicle?.name, 'Camion 17');
      expect(linked.vehicle?.driver?.fullName, 'LIVREUR 009');
    });

    test('day overrides and candidates', () {
      final put = DayOverrides.fromJson(
        leadSample('superviseur.putRouteDayOverrides'),
      );
      expect(put.editable, isTrue);
      expect(put.overrides.single.clientName, 'Client 1');
      expect(put.overrides.single.action, 'ADD');
      expect(put.overrides.single.position, isNull);
      final c = DayCandidates.fromJson(
        leadSample('superviseur.routeDayCandidates'),
      );
      expect(c.items.map((e) => e.name), ['Client 1', 'Client 4']);
    });

    test('targets grid: columns, rows, cells as strings', () {
      final g = TargetsGrid.fromJson(leadSample('superviseur.targets'));
      expect(g.canEdit, isTrue);
      expect(g.columns.map((c) => c.kind), [
        'TOTAL',
        'FAMILY',
        'PRODUCT',
        'PRODUCT',
      ]);
      final row = memberRow(g, _seller)!;
      expect(row.fullName, 'SELLER 005');
      expect(row.cells['total']?.da, '28560.00');
      expect(row.cells['total']?.nbBl, '8');
      expect(row.cells[_juice]?.caisses, '6.000');
      expect(memberRow(g, 'someone-else'), isNull);
      expect(g.received, isEmpty);
    });

    test('a team row is never the member row', () {
      final j = leadSample('superviseur.targets');
      (j['rows'] as List<dynamic>).insert(0, {
        'id': _seller,
        'fullName': 'SELLER 005',
        'role': 'SUPERVISOR',
        'team': true,
        'group': null,
        'under': null,
        'cells': <String, dynamic>{},
      });
      expect(memberRow(TargetsGrid.fromJson(j), _seller)!.team, isFalse);
    });
  });

  group('one day edit (same rule as the web 40c editor)', () {
    test('remove a template stop adds a REMOVE, base is what was read', () {
      final read = [_ov('a', 'ADD')];
      final body = dayEditBody(read, 'x', DayEditKind.remove);
      expect(body['overrides'], [
        {'clientId': 'a', 'action': 'ADD', 'position': null},
        {'clientId': 'x', 'action': 'REMOVE', 'position': null},
      ]);
      expect(body['base'], [
        {'clientId': 'a', 'action': 'ADD', 'position': null},
      ]);
    });

    test('add a candidate goes at the end of the day', () {
      final body = dayEditBody(const [], 'c', DayEditKind.add);
      expect(body['overrides'], [
        {'clientId': 'c', 'action': 'ADD', 'position': null},
      ]);
      expect(body['base'], isEmpty);
    });

    test('removing a client added for the day deletes its ADD', () {
      final read = [_ov('a', 'ADD', 2), _ov('b', 'REMOVE')];
      final body = dayEditBody(read, 'a', DayEditKind.remove);
      expect(body['overrides'], [
        {'clientId': 'b', 'action': 'REMOVE', 'position': null},
      ]);
      expect(body['base'], hasLength(2));
    });

    test('restoring a removed stop deletes its REMOVE', () {
      final read = [_ov('b', 'REMOVE')];
      final body = dayEditBody(read, 'b', DayEditKind.restore);
      expect(body['overrides'], isEmpty);
    });
  });

  group('targets of one member', () {
    late TargetsGrid grid;
    setUp(() => grid = TargetsGrid.fromJson(leadSample('superviseur.targets')));

    test('tree: total, then the family with its products', () {
      final t = targetsTree(grid.columns);
      expect(t.total?.key, 'total');
      expect(t.roots.single.column.key, _family);
      expect(t.roots.single.children.map((c) => c.column.key), [
        _water,
        _juice,
      ]);
    });

    test('figures: DA, caisses and Nb BL on the total, caisses below', () {
      expect(figuresOf('TOTAL'), [
        TargetFigure.da,
        TargetFigure.caisses,
        TargetFigure.nbBl,
      ]);
      expect(figuresOf('FAMILY'), [TargetFigure.caisses]);
      expect(figuresOf('PRODUCT'), [TargetFigure.caisses]);
    });

    test('values: caisses 3 decimals, DA 2, Nb BL whole; comma accepted', () {
      expect(isValidTarget(TargetFigure.caisses, '12,5'), isTrue);
      expect(isValidTarget(TargetFigure.caisses, '1.2345'), isFalse);
      expect(isValidTarget(TargetFigure.da, '1 234,56'), isTrue);
      expect(isValidTarget(TargetFigure.da, '1.234'), isFalse);
      expect(isValidTarget(TargetFigure.nbBl, '8'), isTrue);
      expect(isValidTarget(TargetFigure.nbBl, '8.5'), isFalse);
      expect(isValidTarget(TargetFigure.nbBl, ''), isTrue);
      expect(isValidTarget(TargetFigure.da, 'abc'), isFalse);
      expect(cleanTarget(' 1 234,5 '), '1234.5');
    });

    test(
      'only the changed cells are sent (column order), the same value is not',
      () {
        final edits = {
          targetKey('total', TargetFigure.da): '28560', // same number
          targetKey('total', TargetFigure.nbBl): '9',
          targetKey(_juice, TargetFigure.caisses): '7',
          targetKey(_water, TargetFigure.caisses): '', // clears it
        };
        final cells = changedTargetCells(grid, _seller, edits);
        expect(cells, [
          {'userId': _seller, 'metric': 'NB_BL', 'scope': null, 'value': '9'},
          {
            'userId': _seller,
            'metric': 'CAISSES',
            'scope': {'productId': '728e686b-e278-4bce-86c2-5bf372e3ac56'},
            'value': null,
          },
          {
            'userId': _seller,
            'metric': 'CAISSES',
            'scope': {'productId': 'af215440-cbb1-4420-8468-6977dfc02aaa'},
            'value': '7',
          },
        ]);
      },
    );

    test('an invalid value is never sent and blocks the save', () {
      final edits = {targetKey('total', TargetFigure.nbBl): '2.5'};
      expect(changedTargetCells(grid, _seller, edits), isEmpty);
      expect(hasInvalidTargets(edits), isTrue);
      expect(
        hasInvalidTargets({targetKey('total', TargetFigure.nbBl): '3'}),
        isFalse,
      );
    });

    test('saved value of a cell', () {
      final row = memberRow(grid, _seller)!;
      expect(savedTarget(row, 'total', TargetFigure.da), '28560.00');
      expect(savedTarget(row, _family, TargetFigure.caisses), isNull);
    });
  });

  group('repository calls', () {
    late FakeAdapter adapter;
    late MemberActionsRepository repo;

    setUp(() {
      adapter = FakeAdapter((o) {
        final p = o.path;
        if (p == '/field-zones') {
          return FakeReply(200, leadSampleList('superviseur.zones'));
        }
        if (p.endsWith('/zone-assignment')) {
          return FakeReply(200, leadSample('superviseur.zoneAssignment'));
        }
        if (p.endsWith('/zone-assignments')) {
          return FakeReply(200, leadSample('superviseur.zoneHistory'));
        }
        if (p.endsWith('/linkable-vehicles')) {
          return FakeReply(200, leadSampleList('superviseur.linkableVehicles'));
        }
        if (p.endsWith('/linked-vehicle')) {
          return FakeReply(200, leadSample('superviseur.setLinkedVehicle'));
        }
        if (p.endsWith('/candidates')) {
          return FakeReply(200, leadSample('superviseur.routeDayCandidates'));
        }
        if (p.endsWith('/overrides') && o.method == 'GET') {
          return FakeReply(200, leadSample('superviseur.routeDayOverrides'));
        }
        if (p.endsWith('/overrides')) {
          return FakeReply(200, leadSample('superviseur.putRouteDayOverrides'));
        }
        if (p == '/targets' && o.method == 'GET') {
          return FakeReply(200, leadSample('superviseur.targets'));
        }
        if (p == '/targets') {
          return FakeReply(200, leadSample('superviseur.putTargets'));
        }
        return const FakeReply(404, {'code': 'NOT_FOUND', 'message': 'x'});
      });
      final dio = Dio()..httpClientAdapter = adapter;
      repo = MemberActionsRepository.of(ApiClient(dio: dio));
    });

    test('zone move: list, history, POST {zoneId}', () async {
      expect(_data(await repo.zones()), hasLength(2));
      expect(_data(await repo.zoneHistory(_seller)).items, hasLength(2));
      final a = _data(await repo.moveToZone(_seller, 'z-1'));
      expect(a.zoneName, 'Ville Bou Saada');
      final post = adapter.sent.firstWhere((s) => s.method == 'POST');
      expect(post.path, '/users/$_seller/zone-assignment');
      expect(post.body, {'zoneId': 'z-1'});
    });

    test('livreur change: trucks, PUT {vehicleId} or null', () async {
      final trucks = _data(await repo.linkableVehicles(_pre));
      expect(trucks.map((t) => t.driver?.fullName), [
        'SELLER 005',
        'LIVREUR 009',
      ]);
      await repo.setLinkedVehicle(_pre, trucks.last.id);
      await repo.setLinkedVehicle(_pre, null);
      final puts = adapter.sent.where((s) => s.method == 'PUT').toList();
      expect(puts.first.path, '/users/$_pre/linked-vehicle');
      expect(puts.first.body, {'vehicleId': trucks.last.id});
      expect(puts.last.body, {'vehicleId': null});
    });

    test('route day: overrides, candidates search, PUT body', () async {
      const date = '2027-03-16';
      expect(_data(await repo.dayOverrides(_route, date)).overrides, isEmpty);
      await repo.candidates(_route, date, 'Cli');
      final get = adapter.sent.last;
      expect(get.path, '/routes/$_route/days/$date/candidates');
      expect(get.query, {'search': 'Cli', 'limit': 20});
      final body = dayEditBody(const [], 'c', DayEditKind.add);
      await repo.saveDayOverrides(_route, date, body);
      final put = adapter.sent.last;
      expect(put.method, 'PUT');
      expect(put.path, '/routes/$_route/days/$date/overrides');
      expect(put.body, body);
    });

    test('targets: GET and PUT with the period', () async {
      final g = _data(await repo.targets('2027-03'));
      expect(adapter.sent.last.query, {'period': '2027-03'});
      expect(g.rows, hasLength(3));
      await repo.saveTargets('2027-03', [
        {'userId': _seller, 'metric': 'NB_BL', 'scope': null, 'value': '9'},
      ]);
      final put = adapter.sent.last;
      expect(put.method, 'PUT');
      expect(put.path, '/targets');
      expect(put.query, {'period': '2027-03'});
      expect(put.body, {
        'cells': [
          {'userId': _seller, 'metric': 'NB_BL', 'scope': null, 'value': '9'},
        ],
      });
    });
  });
}
