import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import '../di/dependency_injection.dart';
import '../helpers/client_changes.dart';
import '../helpers/connectivity_services.dart';
import '../helpers/shared_pref_helper.dart';
import '../models/auth_user.dart';
import '../models/erp_codes.dart';
import '../network/api_client.dart';
import '../session/session_cubit.dart';
import '../session/session_state.dart';
import 'offline_clock.dart';
import 'offline_db.dart';
import 'offline_queue.dart';

/// Opens the queue of the signed-in user and sends it: when the network returns, when
/// the app comes back to the front, and every minute.
///
/// Nothing is opened while the company never switched the mode on. Switched off
/// later, what waits is still sent, but forms no longer use the queue.
class OfflineService with WidgetsBindingObserver {
  OfflineService(
    this._session,
    this._api,
    this._connectivity, {
    OfflineDb Function(AuthUser user)? openDb,
  }) : _openDb =
           openDb ??
           ((u) => OfflineDb.open(tenantId: u.tenantId, userId: u.id));

  final SessionCubit _session;
  final ApiClient _api;
  final ConnectivityService _connectivity;
  final OfflineDb Function(AuthUser user) _openDb;

  /// The open queue; null while signed out or while the mode was never on.
  final ValueNotifier<OfflineQueue?> queue = ValueNotifier(null);

  StreamSubscription<SessionState>? _sub;
  Timer? _timer;
  String? _openFor;
  Future<void> _switching = Future.value();

  /// Who works offline (`OFFLINE_ROLES` of the API).
  static const roles = {Role.seller, Role.prevendeur, Role.livreur};
  static const _every = Duration(minutes: 1);

  /// The queue forms must use, or null: today's direct requests.
  static OfflineQueue? activeQueue() {
    if (!getIt.isRegistered<OfflineService>()) return null;
    final service = getIt<OfflineService>();
    final on = service._session.state.user?.offlineModeEnabled ?? false;
    return on ? service.queue.value : null;
  }

  static ValueListenable<OfflineQueue?>? listenable() =>
      getIt.isRegistered<OfflineService>()
      ? getIt<OfflineService>().queue
      : null;

  void start() {
    WidgetsBinding.instance.addObserver(this);
    _connectivity.isOffline.addListener(_onLink);
    ServerTimeInterceptor.onServerTime = (t) => queue.value?.clock.contact(t);
    _session.mayLogout = _mayLogout;
    _sub = _session.stream.listen((s) => _follow(s.user));
    _follow(_session.state.user);
  }

  /// One switch at a time: the queue of one user is closed before another opens.
  void _follow(AuthUser? user) => _switching = _switching
      .then((_) => _switchTo(user))
      .catchError((Object e) {
        debugPrint('OfflineService: $e');
      });

  static String _flag(AuthUser u) => 'offline_db_${u.tenantId}_${u.id}';

  Future<void> _switchTo(AuthUser? user) async {
    final wanted = user != null && roles.contains(user.role) ? user : null;
    final key = wanted == null ? null : _flag(wanted);
    if (key == _openFor && (key == null || queue.value != null)) return;
    if (_openFor != null) {
      final old = queue.value;
      queue.value = null;
      _openFor = null;
      _timer?.cancel();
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
    await opened.open();
    await SharedPrefHelper.writeData(key, '1');
    _openFor = key;
    queue.value = opened;
    _timer = Timer.periodic(_every, (_) => unawaited(opened.drain()));
    unawaited(opened.drain(force: true));
  }

  Future<bool> _mayLogout() async =>
      (await queue.value?.unsentCount() ?? 0) == 0;

  void _onLink() {
    if (!_connectivity.isOffline.value) _now();
  }

  void _now() {
    final q = queue.value;
    if (q != null) unawaited(q.drain(force: true));
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _now();
  }

  Future<void> dispose() async {
    WidgetsBinding.instance.removeObserver(this);
    _connectivity.isOffline.removeListener(_onLink);
    ServerTimeInterceptor.onServerTime = null;
    _session.mayLogout = null;
    _timer?.cancel();
    await _sub?.cancel();
    await _switching;
    await queue.value?.close();
    queue.value = null;
  }
}
