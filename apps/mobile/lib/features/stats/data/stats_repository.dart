import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import 'stats_models.dart';

/// The figures of phases 40e and 40f (module DISTRIBUTION_STATS). Whose
/// figures is decided by the API (`ScopeService.objectivesSubject`): a
/// seller or pré-vendeur reads himself only, a lead his team tree.
class StatsRepository {
  StatsRepository(this._api);

  final ApiClient _api;

  /// The month follow-up of the caller's natural scope (`period` =
  /// `YYYY-MM`): totals with reste à faire par jour, products, families.
  Future<ApiResult<ObjectivesStats>> objectives(String period) => _api.get(
    '/stats/objectives',
    query: {'period': period},
    decode: (json) => ObjectivesStats.fromJson(json.asMap),
  );

  /// A member page: his cards with their states, products and families.
  Future<ApiResult<MemberStats>> member(String userId, String period) =>
      _api.get(
        '/stats/members/$userId',
        query: {'period': period},
        decode: (json) => MemberStats.fromJson(json.asMap),
      );

  /// The superviseur's team home or the chef de zone's area home.
  Future<ApiResult<StatsHome>> home(String period) => _api.get(
    '/stats/home',
    query: {'period': period},
    decode: (json) => StatsHome.fromJson(json.asMap),
  );
}
