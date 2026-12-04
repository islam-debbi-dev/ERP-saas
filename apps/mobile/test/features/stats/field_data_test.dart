import 'dart:convert';
import 'dart:io';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/features/delivery/data/day_deliveries.dart';
import 'package:orvynt_starter/features/routes/data/route_days.dart';
import 'package:orvynt_starter/features/routes/data/routes_repository.dart';
import 'package:orvynt_starter/features/stats/data/stats_models.dart';
import 'package:orvynt_starter/features/stats/data/stats_repository.dart';
import 'package:orvynt_starter/features/team/data/team_members.dart';
import 'package:orvynt_starter/features/team/data/team_repository.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';

import '../../helpers/fake_adapter.dart';

/// The API answers of phase 40g task 01 (seeded test data), parsed by the
/// app's repositories. Every figure stays the API's string, read as a
/// [Decimal]: nothing is computed here.
final Map<String, dynamic> _samples =
    jsonDecode(File('test/fixtures/phase40g_samples.json').readAsStringSync())
        as Map<String, dynamic>;

Object? _response(String key) =>
    (_samples[key] as Map<String, dynamic>)['response'];

Decimal d(String v) => Decimal.parse(v);

/// An [ApiClient] answering [key]'s sample, recording the requests.
(ApiClient, FakeAdapter) _api(String key) {
  final adapter = FakeAdapter((_) => FakeReply(200, _response(key)));
  final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
    ..httpClientAdapter = adapter;
  return (ApiClient(dio: dio), adapter);
}

T _ok<T>(ApiResult<T> r) => switch (r) {
  Success(:final data) => data,
  Failure(:final error) => throw StateError('failed: ${error.code}'),
};

void main() {
  test('GET /me/today: route with its canal, communes of the stops', () async {
    final (api, adapter) = _api('vendeur.today');
    final today = _ok(await TodayRepository(api).today());
    expect(adapter.sent.single.path, '/me/today');
    expect(today.day, '2027-03-10');
    expect(today.routes.single.name, 'Route 19');
    expect(today.routes.single.segment?.name, 'Détail');
    expect(today.canals, ['Détail']);
    expect(today.communes, ["M'Sila"]);
    expect(today.planned, 2);
    expect(today.visited, 2);
    expect(today.stops.first.balance, d('5712.00'));
  });

  test('GET /me/today of a pré-vendeur: no truck', () async {
    final (api, _) = _api('prevendeur.today');
    final today = _ok(await TodayRepository(api).today());
    expect(today.vehicle, isNull);
    expect(today.routes.single.name, 'Route 20');
    expect(today.visited, 0);
  });

  test('GET /me/routes: dates newest first with their counts', () async {
    final (api, adapter) = _api('vendeur.routes');
    final page = _ok(
      await RoutesRepository(api).mine(from: '2027-03-03', to: '2027-03-17'),
    );
    final sent = adapter.sent.single;
    expect(sent.path, '/me/routes');
    expect(sent.query, {'from': '2027-03-03', 'to': '2027-03-17'});
    expect(page.items.map((i) => i.date), [
      '2027-03-17',
      '2027-03-16',
      '2027-03-10',
      '2027-03-09',
      '2027-03-03',
    ]);
    final today = page.items[2];
    expect((today.planned, today.visited, today.productive), (2, 2, 1));
    expect(today.routes.single.segment?.code, 'DET');
    expect(today.routes.single.productive, 1);
    expect(page.nextCursor, isNull);
  });

  test('GET /me/routes/:id/days/:date: stops in order, read only', () async {
    final (api, adapter) = _api('vendeur.routeDay');
    final day = _ok(await RoutesRepository(api).myDay('r1', '2027-03-10'));
    expect(adapter.sent.single.path, '/me/routes/r1/days/2027-03-10');
    expect(day.editable, isFalse);
    expect(day.route.vehicle?.name, 'Camion 16');
    expect(day.route.seller, isNull);
    expect(day.stops.map((s) => s.position), [1, 2]);
    expect(day.stops.map((s) => s.status), [
      DayStopStatus.visitedNoSale,
      DayStopStatus.visitedSale,
    ]);
    expect(day.stops.first.reason, 'CLOSED');
    expect(day.stops.first.client.communeCode, 2801);
    expect(day.removed, isEmpty);
  });

  test('GET /routes/:id/days/:date of a lead: editable', () {
    final day = RouteDayView.fromJson(
      _response('superviseur.routeDay')! as Map<String, dynamic>,
    );
    expect(day.editable, isTrue);
    expect(day.route.seller?.fullName, 'PREVENDEUR 007');
    expect(day.route.vehicle, isNull);
  });

  test('GET /stats/objectives: totals with reste a faire par jour', () async {
    final (api, adapter) = _api('vendeur.objectives');
    final o = _ok(await StatsRepository(api).objectives('2027-03'));
    expect(adapter.sent.single.path, '/stats/objectives');
    expect(adapter.sent.single.query, {'period': '2027-03'});
    expect(o.scope, 'member');
    expect(o.subject?.role, 'SELLER');
    expect(o.calendar.left, 19);
    expect(o.targetsAvailable, isTrue);
    expect(o.totals.nbBl, d('2'));
    expect(o.totals.visitsDone, d('2'));
    expect(o.totals.visitsPlanned, d('8'));
    expect(o.totals.da.objectif, d('28560.00'));
    expect(o.totals.da.percent, d('40.0'));
    expect(o.totals.da.remainingPerDay, d('901.89'));
    expect(o.totals.caisses.remainingPerDay, d('0.316'));
    expect(o.totals.factures.landingPercent, d('37.5'));
    expect(o.products.length, 2);
    expect(o.products.first.caisses.percent, d('50.0'));
    expect(o.products.first.da.objectif, isNull);
    expect(o.families.single.label, 'Boissons');
  });

  test('GET /stats/members/:id: cards with their states', () async {
    final (api, adapter) = _api('vendeur.member');
    final m = _ok(await StatsRepository(api).member('u1', '2027-03'));
    expect(adapter.sent.single.path, '/stats/members/u1');
    expect(m.member.fullName, 'SELLER 005');
    expect(m.member.target.basis, 'CA_TTC');
    expect(m.member.target.state, KpiState.late);
    expect(m.member.topProducts.length, 2);
    expect(m.cards.map((c) => c.measure), [
      'caTtc',
      'caisses',
      'nbBl',
      'visitsDone',
      'activeClients',
    ]);
    final ca = m.cards.first;
    expect(ca.unit, 'DA');
    expect(ca.value, d('11424.00'));
    expect(ca.objectif, d('28560.00'));
    expect(ca.landingPercent, d('67.5'));
    expect(ca.state, KpiState.late);
    expect(ca.trend?.direction, 'up');
    expect(ca.trend?.percent, isNull);
    final visits = m.cards[3];
    expect(visits.state, isNull);
    expect(visits.objectif, isNull);
    expect(visits.outOf, KpiOutOf(kind: 'planned', value: d('8')));
    expect(m.cards[4].outOf?.kind, 'universe');
    expect(m.products.length, 2);
  });

  test('GET /stats/members/:id of a pré-vendeur: caisses basis', () {
    final m = MemberStats.fromJson(
      _response('prevendeur.member')! as Map<String, dynamic>,
    );
    expect(m.member.role, 'PREVENDEUR');
    expect(m.member.target.basis, 'CAISSES');
  });

  test('GET /stats/home of a superviseur: team kind', () async {
    final (api, adapter) = _api('superviseur.home');
    final h = _ok(await StatsRepository(api).home('2027-03'));
    expect(adapter.sent.single.path, '/stats/home');
    expect(h.isTeam, isTrue);
    expect(h.strip.length, 5);
    expect(h.members.map((m) => m.fullName), [
      'PREVENDEUR 007',
      'SELLER 005',
      'PREVENDEUR 008',
    ]);
    final none = h.members.last.target;
    expect(none.basis, isNull);
    expect(none.state, isNull);
    expect(h.ordersToAssign?.count, 0);
    expect(h.clientsWithoutCommune?.link, '/clients/sans-commune');
    expect(h.ranking, isEmpty);
  });

  test('GET /stats/home of a chef de zone: area kind', () {
    final h = StatsHome.fromJson(
      _response('chefDeZone.home')! as Map<String, dynamic>,
    );
    expect(h.isArea, isTrue);
    expect(h.subject?.role, 'AREA_MANAGER');
    expect(h.ranking.single.kind, 'team');
    expect(h.ranking.single.topProducts, isEmpty);
    final c = h.communes.single;
    expect(c.label, "M'Sila");
    expect(c.current, d('11424.00'));
    expect(c.percent, isNull);
    expect(c.level, isNull);
    expect(c.hasPoint, isTrue);
    expect(h.mapAvailable, isTrue);
    expect(h.members, isEmpty);
    expect(h.ordersToAssign, isNull);
  });

  test('GET /users/:id/routes: a member\'s dated routes', () async {
    final (api, adapter) = _api('superviseur.memberRoutes');
    final page = _ok(
      await RoutesRepository(
        api,
      ).ofMember('u1', from: '2027-03-03', to: '2027-03-17'),
    );
    expect(adapter.sent.single.path, '/users/u1/routes');
    expect(page.items.length, 5);
  });

  test('GET /users/sellers?orderTakers=true: pré-vendeurs included', () async {
    final (api, adapter) = _api('superviseur.sellers');
    final team = _ok(await TeamRepository(api).members());
    expect(adapter.sent.single.path, '/users/sellers');
    expect(adapter.sent.single.query, {'orderTakers': 'true'});
    expect(team.map((m) => m.role), [
      'PREVENDEUR',
      'PREVENDEUR',
      'SELLER',
      'SUPERVISOR',
    ]);
    final linked = team.first.linkedVehicle;
    expect(linked?.name, 'Camion 17');
    expect(linked?.driver?.fullName, 'LIVREUR 009');
    expect(team[2].linkedVehicle, isNull);
    expect(team.first, isA<TeamMember>());
  });

  test('GET /me/deliveries: groups by pré-vendeur in route order', () async {
    final (api, adapter) = _api('livreur.deliveries');
    final day = _ok(await DayDeliveriesRepository(api).day(date: '2027-03-11'));
    expect(adapter.sent.single.path, '/me/deliveries');
    expect(adapter.sent.single.query, {'date': '2027-03-11'});
    expect(day.orderCount, 3);
    expect(day.deliveredCount, 0);
    expect(day.totalTtc, d('11424.00'));
    expect(day.groups.map((g) => g.preVendeur?.fullName), [
      'PREVENDEUR 007',
      'PREVENDEUR 008',
    ]);
    final first = day.groups.first;
    expect(first.totalTtc, d('8568.00'));
    expect(first.orders.map((o) => o.position), [1, 2]);
    expect(first.orders.first.client.commune, "M'Sila");
    expect(first.orders.first.delivered, isFalse);
  });

  test('no date: the API picks today', () async {
    final (api, adapter) = _api('livreur.deliveries');
    await DayDeliveriesRepository(api).day();
    expect(adapter.sent.single.query, isEmpty);
  });

  test('an unknown state draws no state', () {
    expect(KpiState.parse('SOMETHING_NEW'), isNull);
    expect(KpiState.parse(null), isNull);
    expect(KpiState.parse('ON_TRACK'), KpiState.onTrack);
  });

  test('the bar stops at its two ends', () {
    expect(barFill(null), 0);
    expect(barFill(d('-3')), 0);
    expect(barFill(d('40.0')), closeTo(0.4, 1e-9));
    expect(barFill(d('112.5')), 1);
  });
}
