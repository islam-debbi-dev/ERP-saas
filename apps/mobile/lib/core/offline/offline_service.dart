import 'dart:async';

import 'package:dio/dio.dart' show CancelToken;
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import '../di/dependency_injection.dart';
import '../helpers/client_changes.dart';
import '../helpers/connectivity_services.dart';
import '../helpers/shared_pref_helper.dart';
import '../models/auth_user.dart';
import '../models/erp_codes.dart';
import '../network/api_client.dart';
import '../network/api_error.dart';
import '../network/api_result.dart';
import '../session/session_cubit.dart';
import '../session/session_state.dart';
import 'day_store.dart';
import 'local_answers.dart';
import 'offline_clock.dart';
import 'offline_db.dart';
import 'offline_queue.dart';
import 'offline_rules.dart';

/// Opens the queue of the signed-in user and sends it: when the network returns, when
/// the app comes back to the front, after a password change, and every minute.
///
/// Nothing is opened while the company never switched the mode on. Switched off
/// later, what waits is still sent, but forms no longer use the queue.
class OfflineService with WidgetsBindingObserver {
  OfflineService(
    this._session,
    this._api,
    this._connectivity, {
    OfflineDb Function(AuthUser user)? openDb,
    this.probeEvery = const Duration(seconds: 10),
    this.quietFor = const Duration(seconds: 20),
  }) : _openDb =
           openDb ??
           ((u) => OfflineDb.open(tenantId: u.tenantId, userId: u.id));

  final SessionCubit _session;
  final ApiClient _api;
  final ConnectivityService _connectivity;
  final OfflineDb Function(AuthUser user) _openDb;

  /// While the network is there but nothing answers, the API is asked this often.
  final Duration probeEvery;

  /// The API is also asked when no screen had an answer from it for this long.
  final Duration quietFor;
  int _misses = 0;

  /// The open queue; null while signed out or while the mode was never on.
  final ValueNotifier<OfflineQueue?> queue = ValueNotifier(null);

  DayStore? _day;
  LocalAnswers? _answers;

  /// The downloaded day of the signed-in user; null while the mode is off.
  static DayStore? day() => activeQueue() == null ? null : _registered?._day;
  static LocalAnswers? answers() =>
      activeQueue() == null ? null : _registered?._answers;

  /// The phone's checks for the forms, with [activeQueue].
  static OfflineRules rules(OfflineQueue queue) {
    final service = _registered!;
    return OfflineRules(
      service._day!,
      queue,
      can: (p) => service._session.state.user?.can(p) ?? false,
    );
  }

  static OfflineService? get _registered =>
      getIt.isRegistered<OfflineService>() ? getIt<OfflineService>() : null;

  /// The day is downloaded again after this long, when the app is in front.
  static const _dayEvery = Duration(minutes: 30);
  DateTime? _dayTriedAt;

  /// "Préparer ma journée". Null = done.
  static Future<ApiError?> prepareDay() async {
    final service = _registered;
    final day = service?._day;
    if (service == null || day == null) return null;
    service._dayTriedAt = DateTime.now();
    // What waits first: the figures then contain it.
    await service.queue.value?.drain(force: true);
    final error = await day.download();
    service.dayChanged.value++;
    return error;
  }

  /// The day on the phone must hold what happened at [moment]. One download,
  /// and one more when an earlier one was already running; never a loop.
  static Future<void> dayAsOf(DateTime moment) async {
    bool older() => day()?.current?.downloadedAt.isBefore(moment) ?? false;
    if (!older()) return;
    await prepareDay();
    if (older()) await prepareDay();
  }

  /// Counts the downloads, for the screens that show their time.
  final ValueNotifier<int> dayChanged = ValueNotifier(0);

  /// A chargement changed the truck: the day on the phone is no longer right.
  static void truckMoved() {
    if (day()?.current != null) unawaited(prepareDay());
  }

  static ValueListenable<int>? dayChanges() => _registered?.dayChanged;

  void _refreshDay() {
    final last = _dayTriedAt;
    if (_connectivity.isOffline.value || activeQueue() == null) return;
    if (last != null && DateTime.now().difference(last) < _dayEvery) return;
    unawaited(prepareDay());
  }

  StreamSubscription<SessionState>? _sub;
  bool _passwordAsked = false;
  Timer? _timer;
  Timer? _probeTimer;
  bool _probing = false;
  String? _openFor;
  Future<void> _switching = Future.value();

  /// Who works offline (`OFFLINE_ROLES` of the API).
  static const roles = {Role.seller, Role.prevendeur, Role.livreur};
  static const _every = Duration(minutes: 1);

  /// The queue forms must use, or null: today's direct requests.
  static OfflineQueue? activeQueue() {
    final service = _registered;
    if (service == null) return null;
    final on = service._session.state.user?.offlineModeEnabled ?? false;
    return on ? service.queue.value : null;
  }

  static ValueListenable<OfflineQueue?>? listenable() => _registered?.queue;

  void start() {
    WidgetsBinding.instance.addObserver(this);
    _connectivity.isOffline.addListener(_onLink);
    ServerTimeInterceptor.onServerTime = (t) {
      unawaited(queue.value?.clock.contact(t));
    };
    _session.mayLogout = _mayLogout;
    _sub = _session.stream.listen((s) {
      _setLocal();
      _follow(s.user);
      if (_passwordAsked && s.isSignedIn) _now();
      _passwordAsked = s.status == SessionStatus.mustChangePassword;
    });
    _follow(_session.state.user);
  }

  /// One switch at a time: the queue of one user is closed before another opens.
  void _follow(AuthUser? user) => _switching = _switching
      .then((_) => _switchTo(user))
      .catchError((Object e) {
        debugPrint('OfflineService: $e');
      });

  /// The phone answers only while the mode is on.
  void _setLocal() => _api.local = activeQueue() == null ? null : _answers;

  static String _flag(AuthUser u) => 'offline_db_${u.tenantId}_${u.id}';

  Future<void> _switchTo(AuthUser? user) async {
    final wanted = user != null && roles.contains(user.role) ? user : null;
    final key = wanted == null ? null : _flag(wanted);
    if (key == _openFor && (key == null || queue.value != null)) return;
    if (_openFor != null) {
      final old = queue.value;
      queue.value = null;
      _openFor = null;
      _day = null;
      _answers = null;
      _dayTriedAt = null;
      _api.local = null;
      _timer?.cancel();
      _probeTimer?.cancel();
      await old?.close();
    }
    if (wanted == null || key == null) return;
    final known = await SharedPrefHelper.readData(key) != null;
    if (!wanted.offlineModeEnabled && !known) return;
    final opened = OfflineQueue(
      _openDb(wanted),
      _api,
      onSent: (op) => ClientChanges.changed(op.clientId),
    );
    // The user read again says so, and the app shows the password screen.
    opened.onPasswordChange = () {
      if (!_passwordAsked) unawaited(_session.refreshUser());
    };
    await opened.open();
    await SharedPrefHelper.writeData(key, '1');
    final day = DayStore(opened, _api);
    await day.load();
    _day = day;
    _answers = LocalAnswers(
      day,
      opened,
      noLink: () => _connectivity.isOffline.value,
      onTruckMoved: truckMoved,
    );
    _openFor = key;
    queue.value = opened;
    _setLocal();
    _misses = 0;
    if (_connectivity.isOffline.value) _answers!.linkIsBad();
    _timer = Timer.periodic(_every, (_) {
      unawaited(opened.drain());
      _refreshDay();
    });
    _probeTimer = Timer.periodic(probeEvery, (_) => unawaited(_probe()));
    unawaited(opened.resume());
    _refreshDay();
  }

  /// The phone does not say when the internet goes or comes back if its link stayed on
  /// (Wi-Fi, 4G without data), so ask the API. After two questions without an answer the
  /// "offline" strip shows, even on a screen that reads nothing. Once the API answers,
  /// the strip goes and what waits is sent, without a refresh by hand.
  Future<void> _probe() async {
    final q = queue.value;
    final answers = _answers;
    if (_probing || q == null || answers == null) return;
    final lost = answers.serving.value || q.unreachable;
    final asked = q.clock.device();
    if (!lost && asked.difference(answers.goodAt) < quietFor) {
      _misses = 0;
      return;
    }
    // Without any link, the connectivity service says when it returns.
    if (_connectivity.isOffline.value) return;
    final state = WidgetsBinding.instance.lifecycleState;
    if (state != null && state != AppLifecycleState.resumed) return;
    _probing = true;
    final cancel = CancelToken();
    try {
      final result = await _api
          .get<bool>(
            '/health',
            // Not the page of a captive portal.
            decode: (json) => json is Map && json['status'] == 'ok',
            cancelToken: cancel,
          )
          .timeout(
            // Slower than this, the phone's own answers are still the better ones.
            answers.wait,
            onTimeout: () {
              cancel.cancel();
              return Failure(ApiError.local(ApiErrorKind.timeout));
            },
          );
      if (!identical(q, queue.value)) return;
      switch (result) {
        case Success(data: true):
          _misses = 0;
          if (lost) {
            unawaited(_backOnline());
          } else {
            answers.linkIsGood();
          }
        // The server is there, but not well: not a lost connection.
        case Failure(:final error) when !error.isOffline:
          break;
        case _:
          // A screen had its answer meanwhile.
          if (answers.goodAt.isAfter(asked)) return;
          if (++_misses > 1 && activeQueue() != null) answers.linkIsBad();
      }
    } finally {
      _probing = false;
    }
  }

  Future<bool> _mayLogout() async =>
      (await queue.value?.unsentCount() ?? 0) == 0;

  void _onLink() {
    if (_connectivity.isOffline.value) {
      if (activeQueue() != null) _answers?.linkIsBad();
      return;
    }
    unawaited(_backOnline());
  }

  /// Sends what waits, then the home, the client lists and the client page read their
  /// figures again when what they show came from the phone.
  Future<void> _backOnline() async {
    unawaited(_session.reconnected());
    final answers = _answers;
    final q = queue.value;
    final old = answers?.serving.value ?? false;
    answers?.linkIsGood();
    if (q == null) return;
    _refreshDay();
    await q.drain(force: true);
    if (old && identical(q, queue.value)) ClientChanges.all();
  }

  void _now() {
    final q = queue.value;
    if (q == null) return;
    unawaited(q.drain(force: true));
    _refreshDay();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    if (!_connectivity.isOffline.value) unawaited(_session.resumed());
    unawaited(queue.value?.resume());
    _refreshDay();
    unawaited(_probe());
  }

  Future<void> dispose() async {
    WidgetsBinding.instance.removeObserver(this);
    _connectivity.isOffline.removeListener(_onLink);
    ServerTimeInterceptor.onServerTime = null;
    _session.mayLogout = null;
    _timer?.cancel();
    _probeTimer?.cancel();
    await _sub?.cancel();
    await _switching;
    _api.local = null;
    await queue.value?.close();
    queue.value = null;
  }
}
