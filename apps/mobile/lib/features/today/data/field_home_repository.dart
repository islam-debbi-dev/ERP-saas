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
    this.monthAt,
  });

  final Today today;

  /// Only the dates a route runs, as the API sent them.
  final List<RouteDay> days;
  final bool daysFailed;

  /// Null without DISTRIBUTION_STATS, or when it failed ([monthFailed]).
  final ObjectivesStats? month;
  final bool monthFailed;

  /// When the month was last asked, on the phone's clock (local time).
  final DateTime? monthAt;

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
  FieldHomeRepository(
    this._today,
    this._routes,
    this._stats, {
    this.now = DateTime.now,
  });

  /// The phone's clock (local time): when the month was read.
  final DateTime Function() now;

  FieldHomeRepository.of(ApiClient api)
    : this(TodayRepository(api), RoutesRepository(api), StatsRepository(api));

  final TodayRepository _today;
  final RoutesRepository _routes;
  final StatsRepository _stats;

  /// Pages of `/me/routes` read at most; 15 days fit in one.
  static const maxPages = 3;

  /// The month is read again on a return from a client only when it is at
  /// least this old (perf P1: it is the heaviest call of the home).
  static const monthEvery = Duration(minutes: 10);

  /// Everything: on open and on pull to refresh.
  Future<ApiResult<FieldHome>> load({required bool withMonth}) async {
    final today = await _today.today();
    switch (today) {
      case Failure(:final error):
        return Failure(error);
      case Success(:final data):
        return Success(await _full(data, withMonth: withMonth));
    }
  }

  /// Back from a client: `/me/today` and today's `/me/routes` item; the
  /// month only when it is [monthEvery] old. A new API day reads it all.
  Future<ApiResult<FieldHome>> afterVisit(
    FieldHome previous, {
    required bool withMonth,
  }) async {
    final today = await _today.today();
    switch (today) {
      case Failure(:final error):
        return Failure(error);
      case Success(:final data):
        final day = data.day;
        if (day != previous.day) {
          return Success(await _full(data, withMonth: withMonth));
        }
        final at = previous.monthAt;
        final monthDue =
            withMonth && (at == null || !now().isBefore(at.add(monthEvery)));
        // The strip failed before: read it whole, else today's item only.
        final results = await Future.wait([
          previous.daysFailed ? _days(day) : _oneDay(day),
          if (monthDue) _month(day),
        ]);
        final fresh = results[0] as ApiResult<List<RouteDay>>;
        final days = switch (fresh) {
          Success(:final data) =>
            previous.daysFailed ? data : _withDay(previous.days, day, data),
          Failure() => previous.days,
        };
        final month = monthDue ? results[1] as _Month : null;
        return Success(
          FieldHome(
            today: data,
            days: days,
            daysFailed: fresh is Failure && previous.daysFailed,
            month: month == null
                ? previous.month
                : month.stats ?? previous.month,
            monthFailed: month == null
                ? previous.monthFailed
                : month.stats == null && previous.month == null,
            monthAt: month == null ? previous.monthAt : month.at,
          ),
        );
    }
  }

  Future<FieldHome> _full(Today data, {required bool withMonth}) async {
    final day = data.day;
    final results = await Future.wait([_days(day), if (withMonth) _month(day)]);
    final days = results[0] as ApiResult<List<RouteDay>>;
    final month = withMonth ? results[1] as _Month : null;
    return FieldHome(
      today: data,
      days: days is Success<List<RouteDay>> ? days.data : const [],
      daysFailed: days is Failure,
      month: month?.stats,
      monthFailed: month != null && month.stats == null,
      monthAt: month?.at,
    );
  }

  Future<ApiResult<List<RouteDay>>> _oneDay(String day) async {
    final r = await _routes.mine(from: day, to: day);
    return switch (r) {
      Success(:final data) => Success(data.items),
      Failure(:final error) => Failure(error),
    };
  }

  Future<_Month> _month(String day) async {
    final at = now();
    final r = await _stats.objectives(DateStrip.period(day));
    return _Month(r is Success<ObjectivesStats> ? r.data : null, at);
  }

  /// [days] with the items of [day] replaced by [fresh], newest first.
  static List<RouteDay> _withDay(
    List<RouteDay> days,
    String day,
    List<RouteDay> fresh,
  ) => [
    ...days.where((d) => d.date != day),
    ...fresh.where((d) => d.date == day),
  ]..sort((a, b) => b.date.compareTo(a.date));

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

/// One read of the month: its answer (null when it failed) and when it was
/// asked.
class _Month {
  const _Month(this.stats, this.at);

  final ObjectivesStats? stats;
  final DateTime at;
}
