import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:drift/drift.dart';
import 'package:uuid/uuid.dart';

import '../network/api_client.dart';
import '../network/api_error.dart';
import '../network/api_result.dart';
import '../network/idempotency_key.dart';
import '../network/money_action.dart';
import 'offline_clock.dart';
import 'offline_db.dart';

/// `OfflineKind` of `packages/shared/src/schemas/offline.ts`.
class OfflineKind {
  OfflineKind._();
  static const sale = 'SALE';
  static const payment = 'PAYMENT';
  static const visit = 'VISIT';
}

/// Refusals the phone decides itself, translated like the API's codes.
class OfflineCode {
  OfflineCode._();
  static const tooOld = 'OFFLINE_UNSENT_TOO_OLD';
  static const clockBack = 'OFFLINE_CLOCK_BACK';

  /// No day downloaded in the last 24 h: nothing to sell from.
  static const dayMissing = 'OFFLINE_DAY_MISSING';

  /// The operation it depends on was refused.
  static const parentRefused = 'OFFLINE_PARENT_REFUSED';

  static ApiError error(String code) =>
      ApiError(kind: ApiErrorKind.server, code: code, apiCode: false);
}

/// The identity of an operation, sent in its `offline` field.
class OfflineIdentity {
  const OfflineIdentity({
    required this.deviceId,
    required this.seq,
    required this.ref,
    required this.capturedAt,
  });

  final String deviceId;
  final int seq;
  final String ref;
  final DateTime capturedAt;

  Map<String, dynamic> toJson() => {
    'deviceId': deviceId,
    'seq': seq,
    'ref': ref,
    'capturedAt': capturedAt.toUtc().toIso8601String(),
  };
}

/// What a form wants to record.
class OfflineDraft {
  const OfflineDraft({
    required this.kind,
    required this.path,
    required this.body,
    this.offline = const {},
    this.clientId,
    this.clientName,
    this.amount,
    this.display = const {},
  });

  final String kind;
  final String path;

  /// The request body, without `offline`. A document id made offline
  /// ([OfflineQueue.localId]) is replaced by the real one before sending.
  final Map<String, dynamic> body;

  /// More fields of `offline` (the priced lines of a sale).
  final Map<String, dynamic> offline;
  final String? clientId;
  final String? clientName;
  final String? amount;
  final Map<String, dynamic> display;
}

/// The operation of one open form: the same one across retries.
class OfflineTicket {
  String? opId;
}

sealed class OfflineOutcome {
  const OfflineOutcome();
}

/// The API recorded it within the wait.
class OfflineSent extends OfflineOutcome {
  const OfflineSent(this.op, this.json);
  final OfflineOp op;
  final Object? json;
}

/// Kept on the phone and sent in the background: the client gets a bon provisoire.
class OfflineIssued extends OfflineOutcome {
  const OfflineIssued(this.op);
  final OfflineOp op;
}

/// Not recorded anywhere: the form can be corrected.
class OfflineRefused extends OfflineOutcome {
  const OfflineRefused(this.error);
  final ApiError error;
}

/// No answer, and the bon may not be issued: only the same operation again.
class OfflineUnknown extends OfflineOutcome {
  const OfflineUnknown(this.error);
  final ApiError error;
}

/// Every sale, versement and visit of this phone (phase 47): written first, then
/// sent, until the API confirms it. The API records one `ref` once, so sending an
/// operation again is always safe.
class OfflineQueue {
  OfflineQueue(
    this.db,
    this._api, {
    OfflineClock? clock,
    this.answerWait = const Duration(seconds: 6),
    this.inProgressWait = const Duration(seconds: 2),
    this.onSent,
  }) : clock = clock ?? OfflineClock(db);

  final OfflineDb db;
  final ApiClient _api;
  final OfflineClock clock;

  /// How long the vendeur waits for an answer.
  final Duration answerWait;
  final Duration inProgressWait;

  /// An operation was recorded by the API (screens reload the client).
  void Function(OfflineOp op)? onSent;

  /// The API wants a new password before it takes anything.
  void Function()? onPasswordChange;

  /// An operation unsent for this long blocks new sales.
  static const maxUnsent = Duration(hours: 20);
  static const issuedHeader = 'X-Offline-Issued';
  static const noteRequired = 'GEO_NOTE_REQUIRED';
  static const _passwordChange = 'PASSWORD_CHANGE_REQUIRED';

  /// Refusals about the company or the account, not about the operation: they end
  /// without anyone touching the phone.
  static const _accountCodes = [
    'SUBSCRIPTION_SUSPENDED',
    'FEATURE_NOT_IN_PLAN',
    'OFFLINE_NOT_ALLOWED',
  ];

  /// After this many failures of the API on one operation, a person must know.
  static const problemTries = 5;
  static const _localPrefix = 'local:';
  static const _alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  static const _uuid = Uuid();

  late String deviceId;
  late String prefix;
  bool _closed = false;

  /// The operations a form is waiting on.
  final Set<String> _inForm = {};
  final Map<String, Future<_Report>> _inFlight = {};
  Future<void>? _draining;
  bool _again = false;
  DateTime? _pauseUntil;
  int _failures = 0;

  /// The id screens use for a document that has none yet.
  static String localId(String opId) => '$_localPrefix$opId';
  static bool isLocalId(String? id) => id?.startsWith(_localPrefix) ?? false;

  Future<void> open() async {
    await db.transaction(() async {
      deviceId = await db.readMeta('deviceId') ?? _uuid.v4();
      prefix = await db.readMeta('prefix') ?? newPrefix();
      await db.writeMeta('deviceId', deviceId);
      await db.writeMeta('prefix', prefix);
    });
    await clock.load();
  }

  /// Another phone has these characters. Numbers go on: only new references change.
  Future<void> changePrefix() async {
    prefix = newPrefix();
    await db.writeMeta('prefix', prefix);
  }

  static String newPrefix() {
    final random = Random.secure();
    return [
      for (var i = 0; i < 4; i++) _alphabet[random.nextInt(_alphabet.length)],
    ].join();
  }

  Future<void> close() async {
    _closed = true;
    await Future.wait(_inFlight.values.toList());
    await db.close();
  }

  // ------------------------------------------------------------- reads

  Future<OfflineOp?> find(String opId) => (db.select(
    db.offlineOps,
  )..where((o) => o.opId.equals(opId))).getSingleOrNull();

  Stream<OfflineOp?> watch(String opId) => (db.select(
    db.offlineOps,
  )..where((o) => o.opId.equals(opId))).watchSingleOrNull();

  /// Newest first; those that still need something stay whatever their age.
  Stream<List<OfflineOp>> watchSince(DateTime since) =>
      (db.select(db.offlineOps)
            ..where(
              (o) =>
                  o.createdAtMs.isBiggerOrEqualValue(
                    since.millisecondsSinceEpoch,
                  ) |
                  o.state.equalsValue(OfflineOpState.sent).not(),
            )
            ..orderBy([(o) => OrderingTerm.desc(o.localId)]))
          .watch();

  Selectable<OfflineOp> _waiting() => db.select(db.offlineOps)
    ..where((o) => o.state.equalsValue(OfflineOpState.waiting))
    ..orderBy([(o) => OrderingTerm.asc(o.localId)]);

  Future<List<OfflineOp>> waiting() => _waiting().get();

  /// What only this phone knows: not sent, or refused without the office being told.
  Future<int> unsentCount() async =>
      (await waiting()).length + (await _unreported()).length;

  Future<List<OfflineOp>> _unreported() =>
      (db.select(db.offlineOps)..where(
            (o) =>
                o.state.equalsValue(OfflineOpState.refused) &
                o.issued &
                o.reported.not(),
          ))
          .get();

  /// What this phone did lately, oldest first: the goods, or the money, changed hands.
  /// (The API lists the recorded references of the last 7 days.)
  Future<List<OfflineOp>> recent() {
    final since = clock.device().subtract(const Duration(days: 6));
    return (db.select(db.offlineOps)
          ..where(
            (o) =>
                (o.issued | o.state.equalsValue(OfflineOpState.refused).not()) &
                (o.createdAtMs.isBiggerOrEqualValue(
                      since.millisecondsSinceEpoch,
                    ) |
                    o.state.equalsValue(OfflineOpState.sent).not()),
          )
          ..orderBy([(o) => OrderingTerm.asc(o.localId)]))
        .get();
  }

  /// It waits because the API keeps failing on it, not for the network.
  static bool hasProblem(OfflineOp op) =>
      op.state == OfflineOpState.waiting && op.serverErrors >= problemTries;

  /// One with a problem does not count: the vendeur can do nothing about it.
  Future<bool> tooOldUnsent() async {
    final limit = clock.device().subtract(maxUnsent).millisecondsSinceEpoch;
    return (await waiting()).any(
      (o) =>
          o.kind != OfflineKind.visit &&
          o.createdAtMs < limit &&
          !hasProblem(o),
    );
  }

  // ------------------------------------------------------------- one form

  /// Writes the operation, sends it, and waits at most [answerWait]. Without an answer
  /// it becomes an issued bon, unless [whyNotIssue] gives the reason it may not.
  /// [ticket] keeps the operation across retries of the same form.
  Future<OfflineOutcome> submit(
    OfflineTicket ticket,
    OfflineDraft Function() draft, {
    Future<ApiError?> Function(OfflineOp op)? whyNotIssue,
    Future<String?> Function(ApiError error)? askGeoNote,
  }) async {
    if (ticket.opId == null) {
      final blocked = await _whyNotStart(draft);
      if (blocked != null) return OfflineRefused(blocked);
      ticket.opId = (await _enqueue(draft())).opId;
    }
    final opId = ticket.opId!;
    _inForm.add(opId);
    try {
      return await _follow(ticket, opId, whyNotIssue, askGeoNote);
    } finally {
      _inForm.remove(opId);
    }
  }

  Future<OfflineOutcome> _follow(
    OfflineTicket ticket,
    String opId,
    Future<ApiError?> Function(OfflineOp op)? whyNotIssue,
    Future<String?> Function(ApiError error)? askGeoNote,
  ) async {
    for (var notes = 0; ; notes++) {
      final report = await _firstOf(opId);
      switch (report.end) {
        case _End.sent:
          final op = (await find(opId))!;
          return OfflineSent(op, jsonDecode(op.resultBody ?? 'null'));
        case _End.refused:
          final error = report.error!;
          final op = await find(opId);
          if (op != null && op.issued) return OfflineIssued(op);
          if (error.code == noteRequired &&
              askGeoNote != null &&
              notes < MoneyActionRunner.maxNotes) {
            final note = (await askGeoNote(error))?.trim() ?? '';
            if (note.isNotEmpty) {
              await _addGeoNote(opId, note);
              continue;
            }
          }
          await release(opId);
          ticket.opId = null;
          return OfflineRefused(error);
        case _End.noAnswer:
          final kept = (await find(opId))!;
          final reason = kept.state == OfflineOpState.waiting
              ? await whyNotIssue?.call(kept)
              : null;
          // It may be on its way with this body: only an untouched one takes a note.
          final untouched = !kept.doubt && !_inFlight.containsKey(opId);
          final wantsNote = reason?.code == noteRequired;
          if (wantsNote && untouched && askGeoNote != null) {
            if (notes < MoneyActionRunner.maxNotes) {
              final note = (await askGeoNote(reason!))?.trim() ?? '';
              if (note.isNotEmpty) {
                await _addGeoNote(opId, note);
                continue;
              }
            }
          }
          if (reason == null || (wantsNote && !untouched)) {
            final op = await _issue(opId);
            // The answer came while the reasons were checked.
            if (op.state != OfflineOpState.waiting) continue;
            unawaited(drain(force: true));
            return OfflineIssued(op);
          }
          final op = await find(opId);
          if (op != null &&
              op.state == OfflineOpState.waiting &&
              !op.doubt &&
              !_inFlight.containsKey(opId)) {
            // It never left the phone: nothing to wait for.
            await release(opId);
            ticket.opId = null;
            return OfflineRefused(reason);
          }
          return OfflineUnknown(report.error ?? reason);
      }
    }
  }

  Future<ApiError?> _whyNotStart(OfflineDraft Function() draft) async {
    if (clock.wentBack) return OfflineCode.error(OfflineCode.clockBack);
    if (draft().kind != OfflineKind.sale || !await tooOldUnsent()) return null;
    await drain(force: true).timeout(answerWait, onTimeout: () {});
    return await tooOldUnsent() ? OfflineCode.error(OfflineCode.tooOld) : null;
  }

  Future<_Report> _firstOf(String opId) => Future.any([
    _send(opId),
    Future.delayed(answerWait, () => const _Report(_End.noAnswer)),
  ]);

  Future<OfflineOp> _enqueue(OfflineDraft draft) => db.transaction(() async {
    final free = _freeSeqs(await db.readMeta('freeSeqs'));
    final int seq;
    if (free.isNotEmpty) {
      seq = free.removeAt(0);
      await db.writeMeta('freeSeqs', jsonEncode(free));
    } else {
      seq = int.parse(await db.readMeta('lastSeq') ?? '0') + 1;
      await db.writeMeta('lastSeq', '$seq');
    }
    final identity = OfflineIdentity(
      deviceId: deviceId,
      seq: seq,
      ref: 'HL-$prefix-${'$seq'.padLeft(6, '0')}',
      capturedAt: clock.now(),
    );
    final body = {
      ...draft.body,
      'offline': {...identity.toJson(), ...draft.offline},
    };
    final opId = _uuid.v4();
    await db
        .into(db.offlineOps)
        .insert(
          OfflineOpsCompanion.insert(
            opId: opId,
            seq: seq,
            ref: identity.ref,
            kind: draft.kind,
            path: draft.path,
            idempotencyKey: _uuid.v4(),
            body: jsonEncode(body),
            dependsOn: Value(_parentsOf(draft.body)),
            capturedAtMs: identity.capturedAt.millisecondsSinceEpoch,
            createdAtMs: clock.device().millisecondsSinceEpoch,
            clientId: Value(draft.clientId),
            clientName: Value(draft.clientName),
            amount: Value(draft.amount),
            display: Value(jsonEncode(draft.display)),
          ),
        );
    await clock.tick();
    return (await find(opId))!;
  });

  static List<int> _freeSeqs(String? raw) => raw == null
      ? []
      : [for (final n in jsonDecode(raw) as List<dynamic>) n as int];

  static String? _parentsOf(Map<String, dynamic> body) {
    final ids = {
      for (final v in body.values)
        if (v is String && isLocalId(v)) v.substring(_localPrefix.length),
    };
    return ids.isEmpty ? null : ids.join(',');
  }

  /// Marks the bon as given, **before** it is shown.
  Future<OfflineOp> _issue(String opId) async {
    await (db.update(db.offlineOps)..where(
          (o) =>
              o.opId.equals(opId) & o.state.equalsValue(OfflineOpState.waiting),
        ))
        .write(const OfflineOpsCompanion(issued: Value(true)));
    return (await find(opId))!;
  }

  Future<void> _addGeoNote(String opId, String note) async {
    final op = (await find(opId))!;
    final body = jsonDecode(op.body) as Map<String, dynamic>;
    final geo = body['geo'];
    body['geo'] = {if (geo is Map) ...geo, 'note': note};
    await _write(
      opId,
      OfflineOpsCompanion(
        body: Value(jsonEncode(body)),
        state: const Value(OfflineOpState.waiting),
        errorCode: const Value(null),
        errorMessage: const Value(null),
      ),
    );
  }

  /// Forgets an operation the API refused before any bon was given. Its number was
  /// never recorded, so the next operation takes it: the office sees no hole.
  Future<void> release(String opId) => db.transaction(() async {
    final op = await find(opId);
    if (op == null || op.issued || op.state == OfflineOpState.sent) return;
    await (db.delete(db.offlineOps)..where((o) => o.opId.equals(opId))).go();
    final free = _freeSeqs(await db.readMeta('freeSeqs'))
      ..add(op.seq)
      ..sort();
    await db.writeMeta('freeSeqs', jsonEncode(free));
  });

  // ------------------------------------------------------------- sending

  /// The last sending got no answer at all: something waits for the network.
  bool get unreachable => _unreachable;
  bool _unreachable = false;

  /// Sends what waits, oldest first. An operation that waits for another, a refused
  /// one, or one the API fails on does not stop the rest; a lost connection does.
  Future<void> drain({bool force = false}) {
    if (_closed) return Future.value();
    final pause = _pauseUntil;
    if (!force && pause != null && clock.device().isBefore(pause)) {
      return Future.value();
    }
    // A round that is running may have passed the newest operation already.
    if (_draining != null) _again = _again || force;
    return _draining ??= _rounds().whenComplete(() => _draining = null);
  }

  Future<void> _rounds() async {
    do {
      _again = false;
      await _drain();
    } while (_again && !_closed);
  }

  Future<void> _drain() async {
    var failed = false;
    for (final op in await waiting()) {
      if (_closed) return;
      final report = await _send(op.opId);
      if (report.end != _End.noAnswer || report.blocked) continue;
      if (report.error?.code == _passwordChange) onPasswordChange?.call();
      if (!_failedOnThisOne(report.error)) return _slowDown(report.error);
      failed = true;
    }
    for (final op in await _unreported()) {
      if (_closed) return;
      final error = await _report(op);
      if (error == null) continue;
      if (!_failedOnThisOne(error)) return _slowDown(error);
      failed = true;
    }
    if (failed) return _slowDown();
    _unreachable = false;
    _failures = 0;
    _pauseUntil = null;
  }

  /// The API works, but not for this operation: the next ones may pass.
  static bool _failedOnThisOne(ApiError? error) =>
      error != null && error.fromApi && error.code == 'INTERNAL_ERROR';

  /// The app starts or comes back to the front: what was refused for the company is
  /// tried again, then what waits. It stays "to check" until the API accepts it.
  Future<void> resume() async {
    if (_closed) return;
    final refused =
        await (db.select(db.offlineOps)
              ..where(
                (o) =>
                    o.state.equalsValue(OfflineOpState.refused) &
                    o.issued &
                    o.errorCode.isIn(_accountCodes),
              )
              ..orderBy([(o) => OrderingTerm.asc(o.localId)]))
            .get();
    for (final op in refused) {
      if (_closed) return;
      final report = await _send(op.opId, again: true);
      if (report.end == _End.noAnswer && !_failedOnThisOne(report.error)) break;
    }
    await drain(force: true);
  }

  /// 1, 2, then 4 minutes at most between automatic tries when the API answers that
  /// it cannot. Always 1 when nothing answers: the network may be back any moment, and
  /// the phone does not say so when its link stayed on.
  void _slowDown([ApiError? error]) {
    final unreachable = error != null && !error.fromApi;
    _unreachable = unreachable;
    final pause = _pauseUntil;
    // Forced tries during a pause do not make it longer.
    if (pause != null && clock.device().isBefore(pause)) return;
    final minutes = unreachable ? 1 : 1 << min(_failures++, 2);
    _pauseUntil = clock.device().add(Duration(seconds: minutes * 60 - 5));
  }

  /// "Renvoyer" on a refused operation, once the office fixed the reason.
  Future<void> retryRefused(String opId) async {
    await (db.update(db.offlineOps)..where(
          (o) =>
              o.opId.equals(opId) & o.state.equalsValue(OfflineOpState.refused),
        ))
        .write(const OfflineOpsCompanion(state: Value(OfflineOpState.waiting)));
    await drain(force: true);
  }

  /// [again]: a refused operation too.
  Future<_Report> _send(String opId, {bool again = false}) =>
      _inFlight[opId] ??= _sendNow(opId, again).whenComplete(() {
        _inFlight.remove(opId);
      });

  Future<_Report> _sendNow(String opId, bool again) async {
    var renewed = false;
    var inProgress = 0;
    while (true) {
      final op = await find(opId);
      if (op == null) return const _Report(_End.noAnswer, blocked: true);
      if (op.state == OfflineOpState.sent) return const _Report(_End.sent);
      if (op.state == OfflineOpState.refused && !again) {
        return _Report(_End.refused, error: _errorOf(op));
      }
      final body = await _readyBody(op);
      if (body == null) {
        // An open form first gives its bon.
        final held = !op.issued && _inForm.contains(opId);
        if (held || !await _refuseWithParent(op)) {
          return const _Report(_End.noAnswer, blocked: true);
        }
        return _Report(
          _End.refused,
          error: OfflineCode.error(OfflineCode.parentRefused),
        );
      }

      final result = await _api.post<Object?>(
        op.path,
        data: body,
        idempotencyKey: IdempotencyKey(op.idempotencyKey),
        headers: op.issued ? const {issuedHeader: '1'} : null,
        decode: (json) => json,
      );
      if (result case Success(
        :final data,
      ) when _documentOf(op.kind, data) != null) {
        await _markSent(op, data);
        return const _Report(_End.sent);
      }
      final error = switch (result) {
        Failure(:final error) => error,
        // A 2xx page of a captive portal: the API never saw it.
        Success() => ApiError.unexpected('Not an answer of the API'),
      };
      if (error.code == 'IDEMPOTENCY_KEY_REUSED' && !renewed) {
        // The ref protects against a double: a new key gets the real answer.
        renewed = true;
        await _write(
          opId,
          OfflineOpsCompanion(idempotencyKey: Value(_uuid.v4())),
        );
        continue;
      }
      if (error.code == 'IDEMPOTENCY_REQUEST_IN_PROGRESS' &&
          inProgress++ < MoneyActionRunner.maxInProgress) {
        await _write(opId, const OfflineOpsCompanion(doubt: Value(true)));
        await Future<void>.delayed(inProgressWait);
        continue;
      }
      if (_isRefusal(op, error)) {
        final now = (await find(opId))!;
        // Refused as a plain request, but the client got his bon meanwhile.
        if (now.issued && !op.issued) continue;
        await _write(
          opId,
          OfflineOpsCompanion(
            state: const Value(OfflineOpState.refused),
            attempts: Value(op.attempts + 1),
            errorCode: Value(error.code),
            errorMessage: Value(error.message),
            serverErrors: const Value(0),
            // The same refusal as before: the office knows it.
            reported: Value(
              op.state == OfflineOpState.refused &&
                  op.reported &&
                  op.errorCode == error.code,
            ),
          ),
        );
        return _Report(_End.refused, error: error);
      }
      await _write(
        opId,
        OfflineOpsCompanion(
          attempts: Value(op.attempts + 1),
          serverErrors: Value(
            op.serverErrors + (_failedOnThisOne(error) ? 1 : 0),
          ),
          // Never connected, or stopped at the door: it cannot be saved. Anything
          // else may be.
          doubt: Value(
            op.doubt ||
                (error.kind != ApiErrorKind.offline &&
                    error.code != _passwordChange),
          ),
        ),
      );
      return _Report(_End.noAnswer, error: error);
    }
  }

  /// A clear no of the API to this operation.
  static bool _isRefusal(OfflineOp op, ApiError error) {
    final status = error.statusCode ?? 0;
    if (!error.fromApi || status >= 500 || status == 401 || status == 429) {
      return false;
    }
    if (error.code == _passwordChange) return false;
    if (op.issued) return error.code != 'IDEMPOTENCY_REQUEST_IN_PROGRESS';
    return doubtOf(error, wasInDoubt: op.doubt) == MoneyDoubt.none;
  }

  /// The body with the real ids, or null while a document it needs is not sent.
  Future<Map<String, dynamic>?> _readyBody(OfflineOp op) async {
    final body = jsonDecode(op.body) as Map<String, dynamic>;
    final parents = op.dependsOn;
    if (parents == null) return body;
    final real = <String, String>{};
    for (final parentId in parents.split(',')) {
      final id = (await find(parentId))?.resultId;
      if (id == null) return null;
      real[localId(parentId)] = id;
    }
    return {for (final e in body.entries) e.key: real[e.value] ?? e.value};
  }

  /// Refuses [op] when an operation it depends on is refused; the office is told like
  /// for any other. [_markSent] of that operation puts it back.
  Future<bool> _refuseWithParent(OfflineOp op) => db.transaction(() async {
    for (final parentId in op.dependsOn!.split(',')) {
      final parent = await find(parentId);
      if (parent?.state != OfflineOpState.refused) continue;
      await _write(
        op.opId,
        OfflineOpsCompanion(
          state: const Value(OfflineOpState.refused),
          errorCode: const Value(OfflineCode.parentRefused),
          errorMessage: Value('${parent!.ref}: ${parent.errorCode}'),
        ),
      );
      return true;
    }
    return false;
  });

  /// What was refused only because of [opId] waits again.
  Future<void> _freeChildren(String opId) async {
    final children =
        await (db.select(db.offlineOps)..where(
              (o) =>
                  o.state.equalsValue(OfflineOpState.refused) &
                  o.errorCode.equals(OfflineCode.parentRefused),
            ))
            .get();
    for (final child in children) {
      if (!child.dependsOn!.split(',').contains(opId)) continue;
      await _write(
        child.opId,
        const OfflineOpsCompanion(
          state: Value(OfflineOpState.waiting),
          errorCode: Value(null),
          errorMessage: Value(null),
        ),
      );
      // The round that is running did not see it.
      _again = true;
    }
  }

  static ({String id, String? number})? _documentOf(String kind, Object? json) {
    if (json is! Map) return null;
    final doc = kind == OfflineKind.sale ? json['sale'] : json;
    if (doc is! Map || doc['id'] is! String) return null;
    return (id: doc['id'] as String, number: doc['number'] as String?);
  }

  Future<void> _markSent(OfflineOp op, Object? json) async {
    final document = _documentOf(op.kind, json)!;
    await db.transaction(() async {
      await _write(
        op.opId,
        OfflineOpsCompanion(
          state: const Value(OfflineOpState.sent),
          attempts: Value(op.attempts + 1),
          resultId: Value(document.id),
          resultNumber: Value(document.number),
          resultBody: Value(jsonEncode(json)),
          sentAtMs: Value(clock.device().millisecondsSinceEpoch),
          errorCode: const Value(null),
          errorMessage: const Value(null),
        ),
      );
      await _freeChildren(op.opId);
    });
    final sent = await find(op.opId);
    if (sent != null) onSent?.call(sent);
  }

  /// Tells the office about a refusal; the error when it must be tried again.
  Future<ApiError?> _report(OfflineOp op) async {
    final body = jsonDecode(op.body) as Map<String, dynamic>;
    final offline = body['offline'] as Map<String, dynamic>;
    final result = await _api.post<Object?>(
      '/offline-operations/rejected',
      data: {
        for (final k in ['deviceId', 'seq', 'ref', 'capturedAt']) k: offline[k],
        'kind': op.kind,
        'code': op.errorCode,
        'message': op.errorMessage ?? '',
        'body': body,
      },
      decode: (json) => json,
    );
    if (result case Failure(:final error) when !_reportRefused(error)) {
      return error;
    }
    await _write(op.opId, const OfflineOpsCompanion(reported: Value(true)));
    return null;
  }

  /// The report itself is refused: sending it again changes nothing.
  static bool _reportRefused(ApiError error) =>
      error.fromApi &&
      error.code != _passwordChange &&
      const {400, 403, 409, 413, 422}.contains(error.statusCode);

  static ApiError _errorOf(OfflineOp op) => ApiError(
    kind: ApiErrorKind.server,
    code: op.errorCode ?? 'UNKNOWN',
    message: op.errorMessage ?? '',
  );

  Future<void> _write(String opId, OfflineOpsCompanion values) => (db.update(
    db.offlineOps,
  )..where((o) => o.opId.equals(opId))).write(values);
}

enum _End { sent, refused, noAnswer }

class _Report {
  const _Report(this.end, {this.error, this.blocked = false});
  final _End end;
  final ApiError? error;

  /// It waits for another operation: says nothing about the network.
  final bool blocked;
}
