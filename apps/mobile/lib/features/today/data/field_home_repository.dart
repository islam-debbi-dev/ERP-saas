import '../../../core/network/api_client.dart';
import '../../../core/network/api_result.dart';
import '../../routes/data/route_days.dart';
import '../../routes/data/routes_repository.dart';
import '../../stats/data/stats_models.dart';
import '../../stats/data/stats_repository.dart';
import '../logic/field_home.dart';
import 'models/today.dart';
import 'repo/today_repository.dart';

/// The field home of a vendeur or pré-vendeur (phase 40g, note A1): today
/// (`/me/today`), the strip's dated routes (`/me/routes`, the API day ±7)
/// and the month (`/stats/objectives`). Today is needed; the other two are
/// shown when they load, and say so when they do not.
class FieldHome {
  const FieldHome({
    required this.today,
    this.days = const [],
    this.daysFailed = false,
    this.month,
    this.monthFailed = false,
  });

  final Today today;

  /// Only the dates a route runs, as the API sent them.
  final List<RouteDay> days;
  final bool daysFailed;

  /// Null without DISTRIBUTION_STATS, or when it failed ([monthFailed]).
  final ObjectivesStats? month;
  final bool monthFailed;

  /// The API's own day.
  String get day => today.day;

  /// Today's item of `/me/routes` (planned / visited / productive).
  RouteDay? get todayRoute {
    for (final d in days) {
      if (d.date == today.day) return d;
    }
    return null;
  }
}

class FieldHomeRepository {
  FieldHomeRepository(this._today, this._routes, this._stats);

  FieldHomeRepository.of(ApiClient api)
    : this(TodayRepository(api), RoutesRepository(api), StatsRepository(api));

  final TodayRepository _today;
  final RoutesRepository _routes;
  final StatsRepository _stats;

  /// Pages of `/me/routes` read at most; 15 days fit in one.
  static const maxPages = 3;

  Future<ApiResult<FieldHome>> load({required bool withMonth}) async {
    final today = await _today.today();
    switch (today) {
      case Failure(:final error):
        return Failure(error);
      case Success(:final data):
        final day = data.day;
        final results = await Future.wait([
          _days(day),
          if (withMonth) _stats.objectives(DateStrip.period(day)),
        ]);
        final days = results[0] as ApiResult<List<RouteDay>>;
        final month = withMonth
            ? results[1] as ApiResult<ObjectivesStats>
            : null;
        return Success(
          FieldHome(
            today: data,
            days: days is Success<List<RouteDay>> ? days.data : const [],
            daysFailed: days is Failure,
            month: month is Success<ObjectivesStats> ? month.data : null,
            monthFailed: month is Failure,
          ),
        );
    }
  }

  Future<ApiResult<List<RouteDay>>> _days(String day) async {
    final out = <RouteDay>[];
    String? cursor;
    for (var page = 0; page < maxPages; page++) {
      final r = await _routes.mine(
        from: DateStrip.from(day),
        to: DateStrip.to(day),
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

  /// The stops of each route of [day] (one call per route), read only for
  /// the seller (`editable` false).
  Future<ApiResult<List<RouteDayView>>> stopsOf(RouteDay day) async {
    final results = await Future.wait([
      for (final r in day.routes) _routes.myDay(r.id, day.date),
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
