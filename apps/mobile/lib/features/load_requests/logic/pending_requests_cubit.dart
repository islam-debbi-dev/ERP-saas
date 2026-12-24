import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/models/erp_codes.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/router/tab_badges.dart';
import '../../../core/session/session_cubit.dart';
import '../../../core/session/session_state.dart';
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';
import 'visible_poller.dart';

class PendingRequestsState {
  const PendingRequestsState({
    this.count = 0,
    this.items,
    this.loading = false,
    this.error,
  });

  /// The red number.
  final int count;

  /// Null until the list was shown once.
  final List<LoadRequestSummary>? items;
  final bool loading;
  final ApiError? error;
}

/// The pending requests of the magasinier (and of a superviseur who loads).
class PendingRequestsCubit extends Cubit<PendingRequestsState> {
  PendingRequestsCubit(
    this._repo,
    this._session, {
    required ValueListenable<bool> offline,
  }) : super(const PendingRequestsState()) {
    _poller = VisiblePoller(offline: offline, onTick: _read, onBack: _read);
    _sub = _session.stream.listen(_follow);
    _follow(_session.state);
  }

  static const tabPath = '/storekeeper/loads';

  final LoadRequestsRepository _repo;
  final SessionCubit _session;
  late final VisiblePoller _poller;
  late final StreamSubscription<SessionState> _sub;

  String? _userId;
  int _generation = 0;
  bool _bar = false;
  bool _list = false;

  void _follow(SessionState session) {
    final user = session.user;
    final id =
        session.isSignedIn &&
            (user!.role == Role.storekeeper || user.role == Role.supervisor) &&
            user.can(Permission.stockTransfer) &&
            user.hasFeature(Feature.warehouses)
        ? user.id
        : null;
    if (id == _userId) return;
    _userId = id;
    _generation++;
    _poller.wanted = id != null;
    _emit(const PendingRequestsState());
    if (_poller.visible) _read();
  }

  /// The tab bar is on view.
  void barVisible(bool value) {
    final shown = value && !_bar;
    _bar = value;
    _poller.visible = _bar || _list;
    if (shown) unawaited(refresh());
  }

  /// The Demandes list is on view.
  void listVisible(bool value) {
    final shown = value && !_list;
    _list = value;
    _poller.visible = _bar || _list;
    if (shown) unawaited(refreshList());
  }

  void _read() {
    if (!_poller.visible) return;
    unawaited(_list ? refreshList() : refresh());
  }

  /// After a decision, and when the number is needed.
  Future<void> refresh() async {
    if (_list) return refreshList();
    final generation = _generation;
    if (_userId == null || isClosed) return;
    final result = await _repo.count();
    if (generation != _generation || isClosed) return;
    if (result case Success(:final data)) {
      _emit(PendingRequestsState(count: data, items: state.items));
    }
  }

  Future<void> refreshList() async {
    final generation = _generation;
    if (_userId == null || isClosed) return;
    _emit(
      PendingRequestsState(
        count: state.count,
        items: state.items,
        loading: true,
      ),
    );
    final result = await _repo.pending();
    if (generation != _generation || isClosed) return;
    _emit(switch (result) {
      Success(:final data) => PendingRequestsState(
        count: data.length,
        items: data,
      ),
      Failure(:final error) => PendingRequestsState(
        count: state.count,
        items: state.items,
        error: error,
      ),
    });
  }

  void _emit(PendingRequestsState next) {
    TabBadges.of(tabPath).value = next.count;
    emit(next);
  }

  @override
  Future<void> close() async {
    _poller.dispose();
    await _sub.cancel();
    return super.close();
  }
}
