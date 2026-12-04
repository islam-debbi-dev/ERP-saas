import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/leads/data/leads_repository.dart';
import 'package:orvynt_starter/features/stats/data/stats_repository.dart';
import 'package:orvynt_starter/features/team/data/team_repository.dart';

import '../../helpers/fake_adapter.dart';

/// The API answers of phase 40g task 01 (seeded test data, API day
/// 2027-03-10) for the superviseur and chef de zone screens.
final Map<String, dynamic> _samples =
    jsonDecode(File('test/fixtures/phase40g_samples.json').readAsStringSync())
        as Map<String, dynamic>;

Map<String, dynamic> leadSample(String key) =>
    jsonDecode(jsonEncode((_samples[key] as Map<String, dynamic>)['response']))
        as Map<String, dynamic>;

List<dynamic> leadSampleList(String key) =>
    jsonDecode(jsonEncode((_samples[key] as Map<String, dynamic>)['response']))
        as List<dynamic>;

/// The superviseur's home with counts to act on.
Map<String, dynamic> teamHome({int toAssign = 2, int noCommune = 3}) {
  final h = leadSample('superviseur.home');
  h['counters'] = {
    'ordersToAssign': {'count': toAssign, 'link': '/commandes?aAssigner=1'},
    'clientsWithoutCommune': {
      'count': noCommune,
      'link': '/clients/sans-commune',
    },
  };
  return h;
}

/// The chef de zone's home with a second commune that has no point (list
/// only) and a third one below last month.
Map<String, dynamic> areaHome({bool mapAvailable = true}) {
  final h = leadSample('chefDeZone.home');
  final communes = h['communes'] as List<dynamic>;
  communes.addAll([
    {
      'code': 2802,
      'label': 'Hammam Dalaa',
      'current': '5000.00',
      'previous': '4000.00',
      'percent': '125.0',
      'level': 'ABOVE',
      'point': null,
    },
    {
      'code': 2803,
      'label': 'Ouled Derradj',
      'current': '1000.00',
      'previous': '4000.00',
      'percent': '25.0',
      'level': 'BELOW',
      'point': {'lat': 35.8, 'lng': 4.7},
    },
  ]);
  h['mapAvailable'] = mapAvailable;
  return h;
}

/// Every money figure of [home] made very large (numbers never cut).
Map<String, dynamic> withLargeAmounts(Map<String, dynamic> home) {
  for (final c in home['strip'] as List<dynamic>) {
    final card = c as Map<String, dynamic>;
    if (card['unit'] == 'DA') {
      card['value'] = '987654321098.76';
      card['objectif'] = '999999999999.99';
      card['landing'] = '1234567890123.45';
      final trend = card['trend'] as Map<String, dynamic>?;
      if (trend != null) trend['previous'] = '876543210987.65';
    }
  }
  for (final m in [
    ...(home['members'] as List<dynamic>? ?? const []),
    ...(home['ranking'] as List<dynamic>? ?? const []),
  ]) {
    final t = (m as Map<String, dynamic>)['target'] as Map<String, dynamic>;
    if (t['basis'] == 'CA_TTC') {
      t['objectif'] = '999999999999.99';
      t['realisation'] = '987654321098.76';
    }
  }
  for (final c in home['communes'] as List<dynamic>? ?? const []) {
    (c as Map<String, dynamic>)['current'] = '987654321098.76';
    c['previous'] = '999999999999.99';
  }
  return home;
}

Map<String, dynamic> teamTree() => {
  'id': 'area-1',
  'fullName': 'Farid Chef de zone',
  'role': 'AREA_MANAGER',
  'active': true,
  'members': [
    {
      'id': 'sup-a',
      'fullName': 'SUPERVISOR 003',
      'role': 'SUPERVISOR',
      'active': true,
      'members': [
        {
          'id': 'ecb8c12e-a95c-40aa-9e51-41828c46488f',
          'fullName': 'SELLER 005',
          'role': 'SELLER',
          'active': true,
          'members': [],
        },
        {
          'id': '2150360f-c6af-4f14-bf71-2ddbdd7a33e0',
          'fullName': 'PREVENDEUR 007',
          'role': 'PREVENDEUR',
          'active': true,
          'members': [],
        },
        {
          'id': 'liv-1',
          'fullName': 'LIVREUR 009',
          'role': 'LIVREUR',
          'active': true,
          'members': [],
        },
      ],
    },
  ],
};

class LeadApi {
  LeadApi({
    this.home,
    this.homeStatus = 200,
    this.homeFailure,
    this.member,
    this.treeStatus = 200,
    this.dashboard,
  });

  Map<String, dynamic>? home;
  final int homeStatus;
  final DioExceptionType? homeFailure;
  Map<String, dynamic>? member;
  final int treeStatus;

  /// The answer of GET /dashboard (phase 41b `top`); 404 when null.
  Map<String, dynamic>? dashboard;
  late final FakeAdapter adapter = FakeAdapter(_reply);

  static const _error = {'code': 'INTERNAL', 'message': 'x'};

  FakeReply _reply(RequestOptions o) {
    final p = o.path;
    if (p == '/stats/home') {
      if (homeFailure != null) return FakeReply.fail(homeFailure);
      if (homeStatus != 200) return const FakeReply(500, _error);
      final h = jsonDecode(jsonEncode(home)) as Map<String, dynamic>;
      final period = o.queryParameters['period'] as String?;
      if (period != null) {
        h['period'] = period;
        (h['calendar'] as Map<String, dynamic>)['period'] = period;
      }
      return FakeReply(200, h);
    }
    if (p == '/dashboard' && dashboard != null) {
      return FakeReply(200, dashboard);
    }
    if (p.startsWith('/stats/members/')) {
      return FakeReply(200, member ?? leadSample('vendeur.member'));
    }
    if (RegExp(r'^/users/[^/]+/routes$').hasMatch(p)) {
      return FakeReply(200, leadSample('superviseur.memberRoutes'));
    }
    final day = RegExp(
      r'^/routes/[^/]+/days/(\d{4}-\d{2}-\d{2})$',
    ).firstMatch(p);
    if (day != null) {
      final v = leadSample('superviseur.routeDay');
      v['date'] = day.group(1);
      return FakeReply(200, v);
    }
    if (p == '/users/team') {
      return treeStatus == 200
          ? FakeReply(200, [teamTree()])
          : const FakeReply(403, {'code': 'FORBIDDEN', 'message': 'x'});
    }
    if (p == '/users/sellers') {
      return FakeReply(200, leadSampleList('superviseur.sellers'));
    }
    if (p == '/clients/without-commune') {
      return const FakeReply(200, {
        'total': 2,
        'items': [
          {'id': 'c1', 'code': 'C001', 'name': 'Épicerie Sans Commune'},
          {'id': 'c2', 'code': 'C002', 'name': 'Superette du Rond Point'},
        ],
        'nextCursor': null,
      });
    }
    return const FakeReply(404, {'code': 'NOT_FOUND', 'message': 'x'});
  }

  LeadApi register() {
    final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter;
    final client = ApiClient(dio: dio);
    getIt.registerSingleton<StatsRepository>(StatsRepository(client));
    getIt.registerSingleton<LeadsRepository>(LeadsRepository.of(client));
    getIt.registerSingleton<TeamRepository>(TeamRepository(client));
    return this;
  }

  List<String> get paths => [for (final s in adapter.sent) s.path];
}
