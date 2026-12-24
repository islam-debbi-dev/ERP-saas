import 'dart:async';

import 'package:decimal/decimal.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/helpers/money.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/money_action.dart';
import '../../team/logic/team_cubits.dart' show noGeoRunner;
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';

/// What the requester changed since the magasinier opened the request.
class RequestChanges {
  const RequestChanges({
    this.added = const {},
    this.changed = const {},
    this.removed = const [],
  });

  /// Product ids.
  final Set<String> added;

  /// The line as it was, by product id.
  final Map<String, LoadRequestDetailLine> changed;

  /// Designations.
  final List<String> removed;

  bool get isEmpty => added.isEmpty && changed.isEmpty && removed.isEmpty;

  static RequestChanges between(
    LoadRequestDetail before,
    LoadRequestDetail after,
  ) {
    final old = {for (final l in before.lines) l.productId: l};
    final now = {for (final l in after.lines) l.productId};
    return RequestChanges(
      added: {
        for (final l in after.lines)
          if (!old.containsKey(l.productId)) l.productId,
      },
      changed: {
        for (final l in after.lines)
          if (old[l.productId] case final was?
              when was.unitId != l.unitId || was.qty != l.qty)
            l.productId: was,
      },
      removed: [
        for (final l in before.lines)
          if (!now.contains(l.productId)) l.designation,
      ],
    );
  }
}

class LoadRequestDecisionState {
  const LoadRequestDecisionState({
    this.loading = true,
    this.loadError,
    this.request,
    this.quantities = const {},
    this.decimalUnits = const {},
    this.busy = false,
    this.error,
    this.doubt = MoneyDoubt.none,
    this.changes = const RequestChanges(),
    this.notPending = false,
    this.shortProduct,
    this.accepted,
    this.refused = false,
  });

  final bool loading;
  final ApiError? loadError;
  final LoadRequestDetail? request;

  /// To load, per product, in the asked unit.
  final Map<String, Decimal> quantities;

  /// Unit codes counted with decimals.
  final Set<String> decimalUnits;
  final bool busy;
  final ApiError? error;
  final MoneyDoubt doubt;
  final RequestChanges changes;

  /// Someone handled or cancelled it: [request] is its final state.
  final bool notPending;

  /// The designation a STOCK_INSUFFICIENT names.
  final String? shortProduct;
  final LoadRequestAnswer? accepted;
  final bool refused;

  bool get locked => doubt != MoneyDoubt.none;
  bool get _open =>
      !busy && doubt != MoneyDoubt.check && request?.isPending == true;
  bool get canAccept => _open && quantities.values.any((q) => q > Decimal.zero);
  bool get canRefuse => _open;

  LoadRequestDecisionState copyWith({
    bool? loading,
    ApiError? loadError,
    bool clearLoadError = false,
    LoadRequestDetail? request,
    Map<String, Decimal>? quantities,
    Set<String>? decimalUnits,
    bool? busy,
    ApiError? error,
    bool clearError = false,
    MoneyDoubt? doubt,
    RequestChanges? changes,
    bool? notPending,
    String? shortProduct,
    LoadRequestAnswer? accepted,
    bool? refused,
  }) => LoadRequestDecisionState(
    loading: loading ?? this.loading,
    loadError: clearLoadError ? null : (loadError ?? this.loadError),
    request: request ?? this.request,
    quantities: quantities ?? this.quantities,
    decimalUnits: decimalUnits ?? this.decimalUnits,
    busy: busy ?? this.busy,
    error: clearError ? null : (error ?? this.error),
    doubt: doubt ?? this.doubt,
    changes: changes ?? this.changes,
    notPending: notPending ?? this.notPending,
    shortProduct: clearError ? null : (shortProduct ?? this.shortProduct),
    accepted: accepted ?? this.accepted,
    refused: refused ?? this.refused,
  );
}

/// The magasinier's answer to one request.
class LoadRequestDecisionCubit extends Cubit<LoadRequestDecisionState> {
  LoadRequestDecisionCubit(
    this._repo, {
    required this.requestId,
    required this._onDecided,
    MoneyActionRunner? runner,
  }) : _runner = runner ?? noGeoRunner,
       super(const LoadRequestDecisionState());

  final LoadRequestsRepository _repo;
  final String requestId;

  /// Reads the pending list and number again.
  final Future<void> Function() _onDecided;
  final MoneyActionRunner _runner;
  MoneyRequest _accept = MoneyRequest();
  MoneyRequest _refuse = MoneyRequest();

  /// The refusal is the send waiting for its retry.
  bool get refusing => _refuse.inDoubt;

  /// The first version on screen: changes are shown against it.
  LoadRequestDetail? _first;

  Future<void> load() async {
    emit(state.copyWith(loading: true, clearLoadError: true));
    final units = await _repo.decimalUnits();
    if (isClosed) return;
    // Without the units, whole numbers only.
    if (units case Success(:final data)) {
      emit(state.copyWith(decimalUnits: data));
    }
    await _reload();
  }

  /// After a server error that may have saved: reads the request again.
  Future<void> recheck() async {
    if (state.doubt != MoneyDoubt.check || state.busy) return;
    emit(state.copyWith(busy: true, clearError: true));
    final error = await _reload();
    if (isClosed) return;
    if (error != null) {
      emit(state.copyWith(busy: false, error: error));
      return;
    }
    _accept = MoneyRequest();
    _refuse = MoneyRequest();
    final handled = state.request?.isPending != true;
    emit(
      state.copyWith(
        busy: false,
        doubt: MoneyDoubt.none,
        notPending: handled ? true : null,
      ),
    );
    if (handled) unawaited(_onDecided());
  }

  /// The error of the read, or null.
  Future<ApiError?> _reload() async {
    final result = await _repo.get(requestId);
    if (isClosed) return null;
    switch (result) {
      case Failure(:final error):
        emit(state.copyWith(loading: false, loadError: error));
        return error;
      case Success(:final data):
        final first = _first ??= data;
        final before = state.request;
        final quantities = {
          for (final l in data.lines)
            l.productId: _kept(before, l) ?? l.loadedQty ?? l.qty,
        };
        emit(
          state.copyWith(
            loading: false,
            clearLoadError: true,
            request: data,
            quantities: quantities,
            changes: data.version == first.version
                ? const RequestChanges()
                : RequestChanges.between(first, data),
          ),
        );
        return null;
    }
  }

  /// What was typed stays on a line the requester did not move.
  Decimal? _kept(LoadRequestDetail? before, LoadRequestDetailLine line) {
    if (before == null || line.loadedQty != null) return null;
    final same = before.lines.any(
      (l) =>
          l.productId == line.productId &&
          l.unitId == line.unitId &&
          l.qty == line.qty,
    );
    return same ? state.quantities[line.productId] : null;
  }

  LoadRequestDetailLine? _line(String productId) =>
      state.request?.lines.where((l) => l.productId == productId).firstOrNull;

  Decimal _rounded(LoadRequestDetailLine line, Decimal qty) {
    if (qty <= Decimal.zero) return Decimal.zero;
    return state.decimalUnits.contains(line.unitCode)
        ? qty.floor(scale: Qty.decimals)
        : qty.floor();
  }

  void set(String productId, Decimal qty) {
    final line = _line(productId);
    if (line == null || state.locked) return;
    emit(
      state.copyWith(
        quantities: {...state.quantities, productId: _rounded(line, qty)},
        clearError: true,
      ),
    );
  }

  void step(String productId, int by) {
    final now = state.quantities[productId];
    if (now != null) set(productId, now + Decimal.fromInt(by));
  }

  /// "Mettre le disponible".
  void useAvailable(String productId) {
    final line = _line(productId);
    if (line == null) return;
    set(
      productId,
      (line.available / line.factorToBase).toDecimal(
        scaleOnInfinitePrecision: Qty.decimals,
      ),
    );
  }

  Future<bool> accept() async {
    final request = state.request;
    if (!state.canAccept || _refuse.inDoubt) return false;
    emit(state.copyWith(busy: true, clearError: true));
    final result = await _runner.send(
      _accept,
      () => {
        'version': request!.version,
        'lines': [
          for (final l in request.lines)
            {
              'productId': l.productId,
              'qty': Qty.toApi(state.quantities[l.productId]!),
            },
        ],
      },
      (key, body) => _repo.accept(requestId, body, key: key),
    );
    if (isClosed) return false;
    switch (result) {
      case Failure(:final error):
        return _failed(error, _accept.doubt);
      case Success(:final data):
        emit(
          state.copyWith(
            busy: false,
            doubt: MoneyDoubt.none,
            request: data.request,
            accepted: data,
          ),
        );
        unawaited(_onDecided());
        return true;
    }
  }

  Future<bool> refuse([String? reason]) async {
    final request = state.request;
    if (!state.canRefuse || _accept.inDoubt) return false;
    emit(state.copyWith(busy: true, clearError: true));
    final typed = reason?.trim() ?? '';
    final result = await _runner.send(
      _refuse,
      () => {
        'version': request!.version,
        if (typed.isNotEmpty) 'reason': typed,
      },
      (key, body) => _repo.refuse(requestId, body, key: key),
    );
    if (isClosed) return false;
    switch (result) {
      case Failure(:final error):
        return _failed(error, _refuse.doubt);
      case Success(:final data):
        emit(
          state.copyWith(
            busy: false,
            doubt: MoneyDoubt.none,
            request: data,
            refused: true,
          ),
        );
        unawaited(_onDecided());
        return true;
    }
  }

  Future<bool> _failed(ApiError error, MoneyDoubt doubt) async {
    final moved = error.code == 'LOAD_REQUEST_CHANGED';
    final handled = error.code == 'LOAD_REQUEST_NOT_PENDING';
    // Short stock: the available numbers are read again.
    if (moved || handled || error.code == 'STOCK_INSUFFICIENT') {
      await _reload();
      if (isClosed) return false;
      if (handled) unawaited(_onDecided());
    }
    final product = error.code == 'STOCK_INSUFFICIENT'
        ? error.detail('productId')
        : null;
    emit(
      state.copyWith(
        busy: false,
        error: error,
        doubt: doubt,
        notPending: handled ? true : null,
        shortProduct: product is String ? _line(product)?.designation : null,
      ),
    );
    return false;
  }
}
