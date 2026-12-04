import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import '../../routes/data/route_days.dart';
import '../../routes/data/routes_repository.dart';
import '../../team/data/team_members.dart';
import 'action_models.dart';

/// The superviseur's four actions on a member (phase 40g task 05). None of
/// these endpoints takes an Idempotency-Key (they set a state, they create no
/// money or stock): a replay leaves the same zone, truck, day or targets. The
/// API keeps each call to the lead's own team and answers 403 otherwise.
class MemberActionsRepository {
  MemberActionsRepository(this._api, this._routes);

  MemberActionsRepository.of(ApiClient api) : this(api, RoutesRepository(api));

  final ApiClient _api;
  final RoutesRepository _routes;

  // ── zone move (module SALES_FORCE) ──

  /// `GET /field-zones`: the zones the lead is responsible for.
  Future<ApiResult<List<FieldZone>>> zones() => _api.get(
    '/field-zones',
    decode: (json) => [
      for (final z in json.asList) FieldZone.fromJson(z.asMap),
    ],
  );

  /// `GET /users/:id/zone-assignments`: the current zone and the last moves.
  Future<ApiResult<ZoneHistory>> zoneHistory(String userId) => _api.get(
    '/users/$userId/zone-assignments',
    query: {'limit': 10},
    decode: (json) => ZoneHistory.fromJson(json.asMap),
  );

  /// `POST /users/:id/zone-assignment {zoneId}`: applies at once.
  Future<ApiResult<ZoneAssignment>> moveToZone(String userId, String zoneId) =>
      _api.post(
        '/users/$userId/zone-assignment',
        data: {'zoneId': zoneId},
        decode: (json) => ZoneAssignment.fromJson(json.asMap),
      );

  // ── livreur of a pré-vendeur (his linked truck, 40d) ──

  /// `GET /users/:id/linkable-vehicles`: each truck with its driver.
  Future<ApiResult<List<LinkedVehicle>>> linkableVehicles(String userId) =>
      _api.get(
        '/users/$userId/linkable-vehicles',
        decode: (json) => [
          for (final v in json.asList) LinkedVehicle.fromJson(v)!,
        ],
      );

  /// `PUT /users/:id/linked-vehicle {vehicleId}`; null unlinks.
  Future<ApiResult<LinkedTruckResult>> setLinkedVehicle(
    String userId,
    String? vehicleId,
  ) => _api.put(
    '/users/$userId/linked-vehicle',
    data: {'vehicleId': vehicleId},
    decode: (json) => LinkedTruckResult.fromJson(json.asMap),
  );

  // ── one day of a route (40c) ──

  /// `GET /routes/:id/days/:date` (task 04's call).
  Future<ApiResult<RouteDayView>> routeDay(String routeId, String date) =>
      _routes.day(routeId, date);

  Future<ApiResult<DayOverrides>> dayOverrides(String routeId, String date) =>
      _api.get(
        '/routes/$routeId/days/$date/overrides',
        decode: (json) => DayOverrides.fromJson(json.asMap),
      );

  Future<ApiResult<DayCandidates>> candidates(
    String routeId,
    String date,
    String search,
  ) => _api.get(
    '/routes/$routeId/days/$date/candidates',
    query: {
      'search': search.trim().isEmpty ? null : search.trim(),
      'limit': 20,
    },
    decode: (json) => DayCandidates.fromJson(json.asMap),
  );

  /// [body] is `dayEditBody` (the whole list of the day's changes).
  Future<ApiResult<DayOverrides>> saveDayOverrides(
    String routeId,
    String date,
    Map<String, Object?> body,
  ) => _api.put(
    '/routes/$routeId/days/$date/overrides',
    data: body,
    decode: (json) => DayOverrides.fromJson(json.asMap),
  );

  // ── targets (module INCENTIVES, 40e) ──

  Future<ApiResult<TargetsGrid>> targets(String period) => _api.get(
    '/targets',
    query: {'period': period},
    decode: (json) => TargetsGrid.fromJson(json.asMap),
  );

  /// Only the changed cells (`changedTargetCells`); all or nothing.
  Future<ApiResult<void>> saveTargets(
    String period,
    List<Map<String, Object?>> cells,
  ) => _api.put(
    '/targets',
    query: {'period': period},
    data: {'cells': cells},
    decode: (_) {},
  );
}
