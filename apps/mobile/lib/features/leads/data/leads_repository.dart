import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import '../../routes/data/route_days.dart';
import '../../routes/data/routes_repository.dart';
import '../../today/data/models/today.dart';
import '../../today/logic/field_home.dart';
import 'lead_models.dart';

/// What the superviseur and the chef de zone read besides `/stats/home` and
/// `/stats/members/:id` (StatsRepository): the team tree, the clients
/// without a commune, a member's dated routes and their days. The API keeps
/// each call to the lead's own team or area.
class LeadsRepository {
  LeadsRepository(this._api, this._routes);

  LeadsRepository.of(ApiClient api) : this(api, RoutesRepository(api));

  final ApiClient _api;
  final RoutesRepository _routes;

  /// Pages of `/users/:id/routes` read at most; 15 days fit in one.
  static const maxPages = 3;

  /// `GET /users/team` (module SALES_FORCE): the lead at the root.
  Future<ApiResult<List<TeamNode>>> teamTree() => _api.get(
    '/users/team',
    decode: (json) => [for (final n in json.asList) TeamNode.fromJson(n.asMap)],
  );

  /// `GET /clients/without-commune`: those of his team, by name.
  Future<ApiResult<NoCommunePage>> clientsWithoutCommune({String? cursor}) =>
      _api.get(
        '/clients/without-commune',
        query: {'limit': 50, 'cursor': cursor},
        decode: (json) => NoCommunePage.fromJson(json.asMap),
      );

  /// The API's own day (`GET /me/today`, any signed in user with TOURNEES):
  /// "today" of a member page whose figures did not load.
  Future<ApiResult<String>> apiDay() =>
      _api.get('/me/today', decode: (json) => Today.fromJson(json.asMap).day);

  /// A member's route days from 7 days before [today] (the API's day) to 7
  /// after, newest first, only the dates a route runs.
  Future<ApiResult<List<RouteDay>>> memberDays(
    String userId,
    String today,
  ) async {
    final out = <RouteDay>[];
    String? cursor;
    for (var page = 0; page < maxPages; page++) {
      final r = await _routes.ofMember(
        userId,
        from: DateStrip.from(today),
        to: DateStrip.to(today),
        cursor: cursor,
      );
      switch (r) {
        case Failure(:final error):
          return Failure(error);
        case Success(:final data):
          out.addAll(data.items);
          cursor = data.nextCursor;
      }
      if (cursor == null) break;
    }
    return Success(out);
  }

  /// The stops of each route of [day] (`GET /routes/:id/days/:date`).
  Future<ApiResult<List<RouteDayView>>> stopsOf(RouteDay day) async {
    final results = await Future.wait([
      for (final r in day.routes) _routes.day(r.id, day.date),
    ]);
    final out = <RouteDayView>[];
    for (final r in results) {
      switch (r) {
        case Failure(:final error):
          return Failure(error);
        case Success(:final data):
          out.add(data);
      }
    }
    return Success(out);
  }
}
