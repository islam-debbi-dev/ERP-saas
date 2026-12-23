import 'dart:convert';

import 'package:drift/drift.dart';

import '../helpers/algiers_day.dart';
import '../network/api_client.dart';
import '../network/api_error.dart';
import '../network/api_result.dart';
import '../pricing/basket_models.dart';
import 'offline_db.dart';
import 'offline_queue.dart';

typedef Json = Map<String, dynamic>;

/// The downloaded day, parsed once and kept in memory.
class LocalDay {
  LocalDay(this._raw, this.downloadedAt);

  final Map<String, Json> _raw;
  final DateTime downloadedAt;

  Json get settings => _raw[DayStore.settings]!;
  Json get day => _raw[DayStore.day]!;
  Json? get today => day['today'] as Json?;
  Json? get myDay => day['myDay'] as Json?;

  late final List<Json> products = _items(DayStore.catalog);
  late final Map<String, Json> productById = {
    for (final p in products) p['id'] as String: p,
  };
  late final List<Json> clients = _items(DayStore.clients);
  late final Map<String, Json> clientById = {
    for (final c in clients) c['id'] as String: c,
  };

  /// Operations of this phone already in the balances, and in the truck stock.
  late final Set<String> inBalances = _recorded(_raw[DayStore.clients]!);
  late final Set<String> inTruckStock = _recorded(day);

  late final bool promotionsEnabled =
      _raw[DayStore.promotions]!['enabled'] as bool;
  late final List<BasketPromotion> promotions = [
    for (final p in _items(DayStore.promotions)) BasketPromotion.fromJson(p),
  ];

  /// What the truck's dépôt sells; null = everything.
  late final Set<String>? sells = switch (day['sellsProductIds']) {
    final List<dynamic> ids => {...ids.cast<String>()},
    _ => null,
  };

  final Map<String, BasketProduct> _priced = {};

  BasketProduct? basketProduct(String id) {
    final p = productById[id];
    return p == null ? null : _priced[id] ??= _basketProduct(p);
  }

  static BasketProduct _basketProduct(Json p) {
    final units = (p['units'] as List<dynamic>).cast<Json>();
    final prices = (p['prices'] as List<dynamic>).cast<Json>();
    return BasketProduct.fromJson({
      ...p,
      'allowsDecimal': units.any(
        (u) => u['unitId'] == p['baseUnitId'] && u['allowsDecimal'] == true,
      ),
      'units': [
        for (final u in units)
          {
            ...u,
            'prices': [
              for (final x in prices)
                if (x['unitId'] == u['unitId']) x,
            ],
          },
      ],
    });
  }

  List<Json> _items(String dataset) =>
      (_raw[dataset]!['items'] as List<dynamic>).cast<Json>();

  static Set<String> _recorded(Json dataset) => {
    ...(dataset['recorded'] as List<dynamic>).cast<String>(),
  };
}

/// Downloads the day (`GET /sync/*`) and keeps it. Everything is written in one
/// transaction at the end: a cut download leaves the earlier day whole.
class DayStore {
  DayStore(this._queue, this._api);

  final OfflineQueue _queue;
  final ApiClient _api;

  static const settings = 'settings';
  static const promotions = 'promotions';
  static const catalog = 'catalog';
  static const clients = 'clients';
  static const day = 'day';
  static const _all = [settings, promotions, catalog, clients, day];

  /// Selling without a connection needs figures younger than this.
  static const maxAge = Duration(hours: 24);

  /// The data moved between two pages this many times: give up, try later.
  static const _maxRestarts = 3;

  OfflineDb get _db => _queue.db;

  LocalDay? _current;
  LocalDay? get current => _current;

  /// Enough to sell without a connection.
  bool get usable {
    final at = _current?.downloadedAt;
    return at != null && _queue.clock.now().difference(at) < maxAge;
  }

  /// "07:42", with the date when it is not today's.
  String? get label {
    final at = _current?.downloadedAt;
    if (at == null) return null;
    return AlgiersDay.of(at) == AlgiersDay.of(_queue.clock.now())
        ? AlgiersDay.time(at)
        : AlgiersDay.displayDateTime(at);
  }

  Future<void> load() async {
    final rows = {
      for (final r in await _db.select(_db.dayDatasets).get()) r.name: r,
    };
    if (!_all.every(rows.containsKey)) return;
    _current = LocalDay(
      {for (final r in rows.values) r.name: jsonDecode(r.contents) as Json},
      DateTime.fromMillisecondsSinceEpoch(
        rows[day]!.downloadedAtMs,
        isUtc: true,
      ),
    );
  }

  Future<ApiError?>? _running;

  /// Null when the whole day is on the phone.
  Future<ApiError?> download() =>
      _running ??= _download().whenComplete(() => _running = null);

  Future<ApiError?> _download() async {
    final kept = {
      for (final r in await _db.select(_db.dayDatasets).get()) r.name: r,
    };
    final at = _queue.clock.now().millisecondsSinceEpoch;
    final device = {'deviceId': _queue.deviceId};
    final fresh = <String, Json>{};
    for (final name in _all) {
      final result = await _dataset(name, kept[name]?.version, {
        if (name != settings && name != promotions) ...device,
        if (name == day) 'prefix': _queue.prefix,
      });
      switch (result) {
        case Failure(:final error):
          return error;
        case Success(:final data):
          if (data != null) fresh[name] = data;
      }
    }
    // Before the first bon of this phone, never after a reference was given twice.
    if (fresh[day]?['prefixTaken'] == true) await _queue.changePrefix();
    await _db.transaction(() async {
      for (final e in fresh.entries) {
        await _db
            .into(_db.dayDatasets)
            .insertOnConflictUpdate(
              DayDatasetsCompanion.insert(
                name: e.key,
                version: e.value['version'] as String,
                contents: jsonEncode(e.value),
                downloadedAtMs: at,
              ),
            );
      }
      await _db
          .update(_db.dayDatasets)
          .write(DayDatasetsCompanion(downloadedAtMs: Value(at)));
    });
    await load();
    return null;
  }

  /// The whole dataset; null when the phone already has this version.
  Future<ApiResult<Json?>> _dataset(
    String name,
    String? version,
    Json query,
  ) async {
    for (var tries = 0; ; tries++) {
      final first = await _api.getIfChanged(
        '/sync/$name',
        query: query,
        version: version,
      );
      if (first is Failure<Json?>) return first;
      final whole = (first as Success<Json?>).data;
      if (whole == null) return first;
      final items = [...?whole['items'] as List<dynamic>?];
      var cursor = whole['nextCursor'] as String?;
      var moved = false;
      while (cursor != null && !moved) {
        final next = await _api.getIfChanged(
          '/sync/$name',
          query: {...query, 'cursor': cursor},
        );
        switch (next) {
          case Failure():
            return next;
          case Success(:final data):
            moved = data!['version'] != whole['version'];
            items.addAll(data['items'] as List<dynamic>);
            cursor = data['nextCursor'] as String?;
        }
      }
      if (!moved) {
        return ApiResult.success({
          ...whole,
          if (whole['items'] != null) 'items': items,
        });
      }
      if (tries == _maxRestarts) {
        return ApiResult.failure(ApiError.unexpected('The data keeps moving'));
      }
    }
  }
}
