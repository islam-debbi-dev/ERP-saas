import 'dart:io' show HttpDate;

import 'package:dio/dio.dart';

import 'offline_db.dart';

/// The server's time, as far as this phone knows it: the difference measured at the
/// last contact is kept in the database and added to the phone's clock.
class OfflineClock {
  OfflineClock(this._db, {DateTime Function()? device})
    : device = device ?? DateTime.now;

  final OfflineDb _db;

  /// The phone's own clock.
  final DateTime Function() device;

  static const _offsetKey = 'clockOffsetMs';
  static const _seenKey = 'clockSeenMs';

  /// More than this behind the last time seen = someone moved the clock back.
  static const tolerance = Duration(minutes: 5);

  int _offsetMs = 0;
  int _seenMs = 0;

  Future<void> load() async {
    _offsetMs = int.tryParse(await _db.readMeta(_offsetKey) ?? '') ?? 0;
    _seenMs = int.tryParse(await _db.readMeta(_seenKey) ?? '') ?? 0;
  }

  DateTime now() => device().toUtc().add(Duration(milliseconds: _offsetMs));

  /// The phone's clock went back since the last operation or contact.
  bool get wentBack =>
      device().millisecondsSinceEpoch < _seenMs - tolerance.inMilliseconds;

  /// Remembers that the clock reached this moment.
  Future<void> tick() async {
    final ms = device().millisecondsSinceEpoch;
    if (ms <= _seenMs) return;
    _seenMs = ms;
    await _db.writeMeta(_seenKey, '$ms');
  }

  /// The API answered, with its own time ([server], one second precise).
  Future<void> contact(DateTime server) async {
    final ms = device().millisecondsSinceEpoch;
    final offset = server.millisecondsSinceEpoch - ms;
    // Within the header's precision and the travel time: the clock is right.
    _offsetMs = offset.abs() < 3000 ? 0 : offset;
    _seenMs = ms;
    await _db.writeMeta(_offsetKey, '$_offsetMs');
    await _db.writeMeta(_seenKey, '$ms');
  }
}

/// Reads the `Date` header of every answer of the API.
class ServerTimeInterceptor extends Interceptor {
  static void Function(DateTime server)? onServerTime;

  static void _read(Response<dynamic>? response) {
    final raw = response?.headers.value('date');
    if (raw == null || onServerTime == null) return;
    try {
      onServerTime!(HttpDate.parse(raw));
    } on FormatException {
      // A proxy's own idea of a date: ignored, the next answer has another.
    }
  }

  @override
  void onResponse(
    Response<dynamic> response,
    ResponseInterceptorHandler handler,
  ) {
    _read(response);
    handler.next(response);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    // Only an answer with the API's body: a captive portal has a clock too.
    final data = err.response?.data;
    if (data is Map && data['code'] is String) _read(err.response);
    handler.next(err);
  }
}
