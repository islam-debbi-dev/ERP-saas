import 'package:flutter/foundation.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/config/app_version.dart';
import '../../../core/network/api_result.dart';
import '../data/app_update_info.dart';
import '../data/app_update_repository.dart';
import '../data/app_update_store.dart';
import '../data/version_compare.dart';
import 'app_update_state.dart';

/// Tells whether this APK must or may be updated. It never blocks and never
/// shows an error when it cannot know: every failure ends in no update.
class AppUpdateCubit extends Cubit<AppUpdateState> {
  AppUpdateCubit(
    this._repository,
    this._store, {
    this._currentVersion = appVersion,
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now,
       super(const AppUpdateNone());

  /// At most one call per this duration, successful or not.
  static const checkEvery = Duration(hours: 6);

  final AppUpdateRepository _repository;
  final AppUpdateStore _store;
  final String _currentVersion;
  final DateTime Function() _clock;

  bool _checking = false;

  /// The version not to offer again while this process lives.
  String? _hidden;

  /// Called at start and on every return to the app.
  Future<void> check() async {
    // The update is an APK: an iPhone must never be offered it, or locked by it.
    if (defaultTargetPlatform != TargetPlatform.android) return;
    if (_checking) return;
    _checking = true;
    try {
      await _check();
    } catch (_) {
      _show(const AppUpdateNone());
    } finally {
      _checking = false;
    }
  }

  Future<void> _check() async {
    final now = _clock();
    final last = await _store.lastAttempt();
    if (last != null) {
      final since = now.difference(last);
      // Negative when the phone's clock moved backwards: call again.
      if (!since.isNegative && since < checkEvery) {
        // The saved answer keeps a required update after a restart.
        _show(await _evaluate(await _store.answer()));
        return;
      }
    }
    await _store.saveAttempt(now);
    AppUpdateInfo? info;
    try {
      final result = await _repository.fetch();
      if (result case Success(:final data)) info = data;
    } finally {
      await _store.saveAnswer(info);
    }
    _show(await _evaluate(info));
  }

  Future<AppUpdateState> _evaluate(AppUpdateInfo? info) async {
    final latest = info?.latest;
    final url = Uri.tryParse(info?.apkUrl ?? '');
    if (info == null || latest == null) return const AppUpdateNone();
    if (url == null || url.scheme != 'https' || url.host.isEmpty) {
      return const AppUpdateNone();
    }
    final min = info.minSupported;
    if (min != null && isOlderVersion(_currentVersion, min)) {
      return AppUpdateRequired(info);
    }
    if (!isOlderVersion(_currentVersion, latest)) return const AppUpdateNone();
    final dismissed = await _store.dismissedVersion();
    if (latest == dismissed || latest == _hidden) return const AppUpdateNone();
    return AppUpdateOptional(info);
  }

  /// "Later": this version is not offered again, a newer one is.
  Future<void> dismiss() async {
    final current = state;
    if (current is! AppUpdateOptional) return;
    final version = current.info.latest!;
    _hidden = version;
    _show(const AppUpdateNone());
    try {
      await _store.saveDismissedVersion(version);
    } catch (_) {
      // Not remembered after a restart, nothing worse.
    }
  }

  /// The download started: stop asking until the next launch.
  void downloadStarted() {
    final current = state;
    if (current is! AppUpdateOptional) return;
    _hidden = current.info.latest;
    _show(const AppUpdateNone());
  }

  void _show(AppUpdateState next) {
    if (!isClosed) emit(next);
  }
}
