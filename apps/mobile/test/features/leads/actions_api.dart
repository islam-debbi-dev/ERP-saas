import 'dart:convert';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/leads/data/actions_repository.dart';
import 'package:orvynt_starter/features/leads/data/leads_repository.dart';
import 'package:orvynt_starter/features/stats/data/stats_repository.dart';
import 'package:orvynt_starter/features/team/data/team_repository.dart';

import '../../helpers/fake_adapter.dart';
import 'lead_api.dart';

/// Ids of the task 01 samples.
const actSeller = 'ecb8c12e-a95c-40aa-9e51-41828c46488f';
const actPre = '2150360f-c6af-4f14-bf71-2ddbdd7a33e0';
const actRoute = '0e97684a-9b22-45ee-9ea2-9192f2087c47';
const actDay = '2027-03-16';
const truck16 = '14fe654a-52fe-4fc1-b423-286197f0df4d';
const zoneMsila = '23200284-95ef-401b-9dc2-9f148145f3bf';
const juiceKey = 'p:af215440-cbb1-4420-8468-6977dfc02aaa';

/// One string of the app's ar / fr / en files, `{arg}` replaced.
String str(String locale, String key, [Map<String, String> args = const {}]) {
  Object? v = jsonDecode(
    File('lib/core/localization/$locale.json').readAsStringSync(),
  );
  for (final part in key.split('.')) {
    v = (v as Map<String, dynamic>)[part];
  }
  var out = v! as String;
  args.forEach((k, a) => out = out.replaceAll('{$k}', a));
  return out;
}

const forbidden = FakeReply(403, {
  'code': 'FORBIDDEN',
  'message': 'Not your team',
});

/// A fake API for the four actions (task 01 answers). [replies] overrides
/// one call by `METHOD path`; a list there is used in order (the last one
/// stays).
class ActionsApi {
  ActionsApi({Map<String, Object>? replies, this.targets, this.routeDay})
    : replies = replies ?? {};

  final Map<String, Object> replies;

  /// The targets grid answered by GET /targets (task 01's by default).
  Map<String, dynamic>? targets;

  /// The route day answered by GET /routes/:id/days/:date.
  Map<String, dynamic>? routeDay;

  late final FakeAdapter adapter = FakeAdapter(_reply);

  FakeReply? _override(String key) {
    final r = replies[key];
    if (r is FakeReply) return r;
    if (r is List<FakeReply>) return r.length > 1 ? r.removeAt(0) : r.first;
    return null;
  }

  FakeReply _reply(RequestOptions o) {
    final p = o.path;
    final o2 = _override('${o.method} $p');
    if (o2 != null) return o2;
    if (p == '/users/sellers') {
      return FakeReply(200, leadSampleList('superviseur.sellers'));
    }
    if (p == '/field-zones') {
      return FakeReply(200, leadSampleList('superviseur.zones'));
    }
    if (p.endsWith('/zone-assignments')) {
      return FakeReply(200, leadSample('superviseur.zoneHistory'));
    }
    if (p.endsWith('/zone-assignment')) {
      return FakeReply(200, leadSample('superviseur.zoneAssignment'));
    }
    if (p.endsWith('/linkable-vehicles')) {
      return FakeReply(200, leadSampleList('superviseur.linkableVehicles'));
    }
    if (p.endsWith('/linked-vehicle')) {
      final r = leadSample('superviseur.setLinkedVehicle');
      final body = o.data as Map<String, dynamic>;
      if (body['vehicleId'] == null) r['linkedVehicle'] = null;
      if (body['vehicleId'] == truck16) {
        r['linkedVehicle'] = leadSampleList('superviseur.linkableVehicles')[0];
      }
      return FakeReply(200, r);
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
    if (RegExp(r'^/routes/[^/]+/days/[\d-]+$').hasMatch(p)) {
      return FakeReply(200, routeDay ?? leadSample('superviseur.routeDay'));
    }
    if (RegExp(r'^/users/[^/]+/routes$').hasMatch(p)) {
      return FakeReply(200, leadSample('superviseur.memberRoutes'));
    }
    if (p.startsWith('/stats/members/')) {
      return FakeReply(200, leadSample('vendeur.member'));
    }
    if (p == '/targets' && o.method == 'GET') {
      return FakeReply(200, targets ?? leadSample('superviseur.targets'));
    }
    if (p == '/targets') {
      return FakeReply(200, leadSample('superviseur.putTargets'));
    }
    return const FakeReply(404, {'code': 'NOT_FOUND', 'message': 'x'});
  }

  ActionsApi register() {
    final dio = Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = adapter;
    final client = ApiClient(dio: dio);
    getIt.registerSingleton<StatsRepository>(StatsRepository(client));
    getIt.registerSingleton<LeadsRepository>(LeadsRepository.of(client));
    getIt.registerSingleton<TeamRepository>(TeamRepository(client));
    getIt.registerSingleton<MemberActionsRepository>(
      MemberActionsRepository.of(client),
    );
    return this;
  }

  List<SentRequest> sent(String method, [String? path]) => [
    for (final s in adapter.sent)
      if (s.method == method && (path == null || s.path == path)) s,
  ];
}
