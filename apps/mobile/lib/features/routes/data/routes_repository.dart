import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import 'route_days.dart';

/// Dated routes (phase 40c, module TOURNEES): the caller's own
/// (`/me/routes`, seller and pré-vendeur, read only), and a member's for a
/// lead (`/users/:id/routes`, his team only: the API answers 403 otherwise).
class RoutesRepository {
  RoutesRepository(this._api);

  final ApiClient _api;

  /// Dates between [from] and [to] (Algiers days, both included), newest
  /// first, only those a route runs; future days have 0 visited.
  Future<ApiResult<RouteDayPage>> mine({
    required String from,
    required String to,
    String? cursor,
  }) => _api.get(
    '/me/routes',
    query: {'from': from, 'to': to, 'cursor': cursor},
    decode: (json) => RouteDayPage.fromJson(json.asMap),
  );

  /// One of the caller's days, stops in order (editable false for him).
  Future<ApiResult<RouteDayView>> myDay(String routeId, String date) =>
      _api.get(
        '/me/routes/$routeId/days/$date',
        decode: (json) => RouteDayView.fromJson(json.asMap),
      );

  /// A member's dated routes, for his superviseur or chef de zone.
  Future<ApiResult<RouteDayPage>> ofMember(
    String userId, {
    required String from,
    required String to,
    String? cursor,
  }) => _api.get(
    '/users/$userId/routes',
    query: {'from': from, 'to': to, 'cursor': cursor},
    decode: (json) => RouteDayPage.fromJson(json.asMap),
  );

  /// One day of a route for a lead (`GET /routes/:id/days/:date`): stops in
  /// order with their status; `editable` false on a past day.
  Future<ApiResult<RouteDayView>> day(String routeId, String date) => _api.get(
    '/routes/$routeId/days/$date',
    decode: (json) => RouteDayView.fromJson(json.asMap),
  );
}
