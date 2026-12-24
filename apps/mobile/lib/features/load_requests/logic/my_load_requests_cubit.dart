import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/helpers/algiers_day.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/offline/offline_service.dart';
import '../../../core/session/session_cubit.dart';
import '../../../core/session/session_state.dart';
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';
import 'visible_poller.dart';

/// The result shown under the button: the latest accepted or refused one,
/// until the next request is sent or the end (Algiers) of the day after the
/// decision.
LoadRequestItem? latestResult(LoadRequestMine mine, DateTime now) {
  if (mine.pending != null) return null;
  LoadRequestItem? latest;
  for (final r in mine.recent) {
    if (!(r.isAccepted || r.isRefused) || r.decidedAt == null) continue;
    if (latest == null || r.decidedAt!.isAfter(latest.decidedAt!)) latest = r;
  }
  if (latest == null) return null;
  final decided = latest.decidedAt!;
  // A request sent since, even cancelled, ends it.
  if (mine.recent.any((r) => r.createdAt.isAfter(decided))) return null;
  final end = AlgiersDay.startOf(
    AlgiersDay.of(decided.add(const Duration(days: 2))),
  );
  return now.isBefore(end) ? latest : null;
}

class MyLoadRequestsState {
  const MyLoadRequestsState({
    this.mine,
    this.loading = false,
    this.error,
    this.stale = false,
    this.truckVersion = 0,
  });

  final LoadRequestMine? mine;
  final bool loading;
  final ApiError? error;

  /// The last read failed: [mine] is what was read before.
  final bool stale;

  /// Goes up when a chargement was accepted or cancelled: screens read the
  /// truck again.
  final int truckVersion;
}

/// The requests of the truck the signed-in user drives. One for the app.
class MyLoadRequestsCubit extends Cubit<MyLoadRequestsState> {
  MyLoadRequestsCubit(
    this._repo,
    this._session, {
    required ValueListenable<bool> offline,
    Future<void> Function(DateTime)? dayAsOf,
    VoidCallback? truckMoved,
  }) : _dayAsOf = dayAsOf ?? OfflineService.dayAsOf,
       _truckMoved = truckMoved ?? OfflineService.truckMoved,
       super(const MyLoadRequestsState()) {
    _poller = VisiblePoller(
      offline: offline,
      onTick: () => unawaited(refresh()),
      onBack: () => unawaited(refresh()),
    );
    _sub = _session.stream.listen(_follow);
    _follow(_session.state);
  }

  final LoadRequestsRepository _repo;
  final SessionCubit _session;
  final Future<void> Function(DateTime) _dayAsOf;
  final VoidCallback _truckMoved;
  late final VisiblePoller _poller;
  late final StreamSubscription<SessionState> _sub;

  String? _userId;
  int _generation = 0;
  Future<void>? _running;
  final Set<String> _accepted = {};
  final Set<String> _undone = {};

  void _follow(SessionState session) {
    final user = session.user;
    final id =
        session.isSignedIn &&
            user!.can(Permission.loadRequest) &&
            user.hasFeature(Feature.warehouses)
        ? user.id
        : null;
    if (id == _userId) return;
    _userId = id;
    _generation++;
    _running = null;
    _accepted.clear();
    _undone.clear();
    _poller.wanted = false;
    emit(const MyLoadRequestsState());
    if (id != null) unawaited(refresh());
  }

  /// The screen says whether it is on view.
  void visible(bool value) => _poller.visible = value;

  /// Calls made while one is running share it.
  Future<void> refresh() {
    if (_userId == null || isClosed) return Future.value();
    return _running ??= _load(_generation);
  }

  /// After a write: a read that started before it is not enough.
  Future<void> changed() async {
    await _running;
    await refresh();
  }

  Future<void> _load(int generation) async {
    emit(
      MyLoadRequestsState(
        mine: state.mine,
        loading: true,
        stale: state.stale,
        truckVersion: state.truckVersion,
      ),
    );
    final result = await _repo.mine();
    if (generation != _generation || isClosed) return;
    _running = null;
    switch (result) {
      case Failure(:final error):
        emit(
          MyLoadRequestsState(
            mine: state.mine,
            error: error,
            stale: state.mine != null,
            truckVersion: state.truckVersion,
          ),
        );
      case Success(:final data):
        final accepted = data.recent.where((r) => r.isAccepted).toList();
        final news = accepted.any((r) => !_accepted.contains(r.id));
        _accepted.addAll(accepted.map((r) => r.id));
        // Its chargement was cancelled since the previous read.
        final undone = [
          for (final r in accepted)
            if (r.transferCancelled) r.id,
        ];
        final undoneNow =
            state.mine != null && undone.any((id) => !_undone.contains(id));
        _undone.addAll(undone);
        _poller.wanted =
            data.pending != null || accepted.any(_mayStillBeCancelled);
        emit(
          MyLoadRequestsState(
            mine: data,
            truckVersion: state.truckVersion + (news || undoneNow ? 1 : 0),
          ),
        );
        if (undoneNow) {
          _truckMoved();
          return;
        }
        DateTime? newest;
        for (final r in accepted) {
          final at = r.decidedAt;
          if (at != null && (newest == null || at.isAfter(newest))) newest = at;
        }
        if (newest != null) unawaited(_dayAsOf(newest));
    }
  }

  /// The screen left open must see the cancellation too.
  static bool _mayStillBeCancelled(LoadRequestItem r) =>
      !r.transferCancelled &&
      r.decidedAt != null &&
      DateTime.now().difference(r.decidedAt!) < const Duration(days: 1);

  @override
  Future<void> close() async {
    _poller.dispose();
    await _sub.cancel();
    return super.close();
  }
}
