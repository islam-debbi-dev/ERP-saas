import 'dart:convert';

import 'api_error.dart';
import 'api_result.dart';
import 'idempotency_key.dart';

/// What the phone knows after a money action failed.
enum MoneyDoubt {
  /// Nothing pending: nothing was sent, or the API refused it (nothing saved).
  /// The form can be corrected and sent again.
  none,

  /// The answer was lost (network cut, timeout, proxy page, unreadable
  /// answer, still in progress): it may be saved. Only a retry of the same
  /// request with the same key is allowed; the API replays it if it was.
  unknown,

  /// The API says this key went with other data, or failed in a way that may
  /// follow a saved document: the user must check the list before entering
  /// it again. No retry is offered.
  check,
}

/// One money action of a form (sale, versement, delivery, visit): its
/// Idempotency-Key and, once sent, its **frozen** body.
///
/// The first send stores the exact body (position, geo note and times
/// included). While the outcome is unknown, every retry sends that same body
/// with that same key: the API compares the whole body to the key's first
/// request, so a new position or a new `DateTime.now()` would make it refuse
/// the retry (IDEMPOTENCY_KEY_REUSED) and push the user to enter a duplicate.
///
/// In memory only: if the system kills the app, it is lost (PR, parked).
class MoneyRequest {
  MoneyRequest([IdempotencyKey? key]) : key = key ?? IdempotencyKey();

  final IdempotencyKey key;
  Map<String, dynamic>? _body;

  /// Set by [MoneyActionRunner.send] after each try.
  MoneyDoubt doubt = MoneyDoubt.none;

  /// The body sent, while it is frozen.
  Map<String, dynamic>? get body => _body;
  bool get frozen => _body != null;
  bool get inDoubt => doubt != MoneyDoubt.none;

  /// Keeps a deep copy of [body], unless one is already frozen.
  void freeze(Map<String, dynamic> body) =>
      _body ??= jsonDecode(jsonEncode(body)) as Map<String, dynamic>;

  /// The outcome is known (saved, or refused): the next send is built again
  /// from the form. The key stays (the API released it on a refusal).
  void release() {
    _body = null;
    doubt = MoneyDoubt.none;
  }

  /// The frozen body with the user's geo note added (GEO_NOTE_REQUIRED).
  void addGeoNote(String note) {
    final body = _body;
    if (body == null) return;
    final geo = body['geo'];
    _body = {
      ...body,
      'geo': {if (geo is Map) ...geo, 'note': note},
    };
  }
}

/// How sure the phone is about a failed money request. [wasInDoubt]: an
/// earlier try of the same request already ended in doubt.
MoneyDoubt doubtOf(ApiError error, {required bool wasInDoubt}) {
  if (!error.fromApi) return MoneyDoubt.unknown;
  switch (error.code) {
    case 'IDEMPOTENCY_REQUEST_IN_PROGRESS':
      return MoneyDoubt.unknown;
    case 'IDEMPOTENCY_KEY_REUSED':
      return MoneyDoubt.check;
    // The API's last net (all-exceptions.filter.ts): a 500 may follow a
    // committed transaction, and the key is released by then.
    case 'INTERNAL_ERROR':
      return MoneyDoubt.check;
  }
  // Refused before the idempotency step (session, rights, rate limit) or
  // by the server itself: says nothing about the earlier try.
  final status = error.statusCode ?? 0;
  if (wasInDoubt &&
      (status == 401 || status == 403 || status == 429 || status >= 500)) {
    return MoneyDoubt.unknown;
  }
  return MoneyDoubt.none;
}

/// Sends one money / stock action (sale, versement, visit, order...) with the
/// form's [IdempotencyKey], and handles GEO_NOTE_REQUIRED: the user types the
/// note and the **same** request goes again with the **same key** and the
/// same position (the API released the key when it refused).
///
/// [send] is for the four field writes (sale, versement, delivery, visit): it
/// freezes the body (see [MoneyRequest]). [run] is the older form for
/// requests whose body does not change between tries.
///
/// Errors are returned, never swallowed: the screen shows them.
class MoneyActionRunner {
  const MoneyActionRunner({
    required this.askGeoNote,
    this.inProgressWait = const Duration(seconds: 2),
  });

  /// Asks the user why the position is off; null = he gave up.
  final Future<String?> Function(ApiError error) askGeoNote;

  /// The pause before sending again a request the API is still processing.
  final Duration inProgressWait;

  /// At most this many notes are asked for one action.
  static const maxNotes = 2;

  /// IDEMPOTENCY_REQUEST_IN_PROGRESS: at most this many resends.
  static const maxInProgress = 3;

  Future<ApiResult<T>> run<T>(
    IdempotencyKey key,
    Future<ApiResult<T>> Function(IdempotencyKey key, String? geoNote) send, {
    String? geoNote,
  }) async {
    var note = geoNote;
    var result = await send(key, note);
    for (var i = 0; i < maxNotes; i++) {
      if (result case Failure(
        :final error,
      ) when error.code == 'GEO_NOTE_REQUIRED') {
        final typed = await askGeoNote(error);
        if (typed == null || typed.trim().isEmpty) return result;
        note = typed.trim();
        result = await send(key, note);
      } else {
        break;
      }
    }
    return result;
  }

  /// Sends [request]: its frozen body when it has one (a retry after a lost
  /// answer), else the body [build] makes now, frozen before it goes.
  /// Afterwards [MoneyRequest.doubt] says what the screen may do.
  Future<ApiResult<T>> send<T>(
    MoneyRequest request,
    Map<String, dynamic> Function() build,
    Future<ApiResult<T>> Function(IdempotencyKey key, Map<String, dynamic> body)
    post,
  ) async {
    if (!request.frozen) request.freeze(build());
    var result = await _post(request, post);
    for (var i = 0; i < maxNotes; i++) {
      if (result case Failure(
        :final error,
      ) when error.fromApi && error.code == 'GEO_NOTE_REQUIRED') {
        // Refused, nothing saved: the same key, position and times, plus
        // the note. That body is the frozen one from now on.
        request.doubt = MoneyDoubt.none;
        final typed = await askGeoNote(error);
        if (typed == null || typed.trim().isEmpty) break;
        request.addGeoNote(typed.trim());
        result = await _post(request, post);
      } else {
        break;
      }
    }
    switch (result) {
      case Success():
        request.release();
      case Failure(:final error):
        request.doubt = doubtOf(error, wasInDoubt: request.inDoubt);
        if (request.doubt == MoneyDoubt.none) request.release();
    }
    return result;
  }

  Future<ApiResult<T>> _post<T>(
    MoneyRequest request,
    Future<ApiResult<T>> Function(IdempotencyKey, Map<String, dynamic>) post,
  ) async {
    var result = await post(request.key, request.body!);
    for (var i = 0; i < maxInProgress; i++) {
      if (result case Failure(
        :final error,
      ) when error.code == 'IDEMPOTENCY_REQUEST_IN_PROGRESS') {
        request.doubt = MoneyDoubt.unknown;
        await Future<void>.delayed(inProgressWait);
        result = await post(request.key, request.body!);
      } else {
        break;
      }
    }
    return result;
  }
}
