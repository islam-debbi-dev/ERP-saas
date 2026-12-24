import 'dart:async';

import 'package:decimal/decimal.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/helpers/money.dart';
import '../../../core/models/product_unit.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/money_action.dart';
import '../../catalog/data/models/product.dart';
import '../../team/logic/team_cubits.dart' show noGeoRunner;
import '../data/load_request_models.dart';
import '../data/load_requests_repository.dart';
import 'my_load_requests_cubit.dart';

/// One product of the request being typed.
class RequestLine {
  const RequestLine({
    required this.productId,
    required this.reference,
    required this.designation,
    required this.unitId,
    required this.unitCode,
    required this.qty,
    this.product,
    this.unit,
    this.available,
    this.missing = false,
  });

  final String productId;
  final String reference;
  final String designation;
  final String unitId;
  final String unitCode;
  final Decimal qty;

  /// Null while an edited request's products are read.
  final Product? product;
  final ProductUnit? unit;

  /// In the dépôt, in the base unit.
  final Decimal? available;

  /// No longer sold there: to be removed before sending.
  final bool missing;

  Decimal get qtyBase => unit?.toBase(qty) ?? qty;
  bool get overStock => available != null && qtyBase > available!;

  factory RequestLine.of(
    Product product,
    ProductUnit unit,
    Decimal qty, {
    Decimal? available,
  }) => RequestLine(
    productId: product.id,
    reference: product.reference,
    designation: product.designation,
    unitId: unit.unitId,
    unitCode: unit.unitCode,
    qty: qty,
    product: product,
    unit: unit,
    available: available,
  );
}

class LoadRequestFormState {
  const LoadRequestFormState({
    this.lines = const [],
    this.note = '',
    this.loading = false,
    this.loadError,
    this.busy = false,
    this.error,
    this.doubt = MoneyDoubt.none,
    this.conflict = false,
    this.serverItem,
    this.saved,
    this.cancelled = false,
  });

  final List<RequestLine> lines;
  final String note;
  final bool loading;
  final ApiError? loadError;
  final bool busy;
  final ApiError? error;

  /// A create or a cancel whose answer was lost.
  final MoneyDoubt doubt;

  /// The request was changed by someone else.
  final bool conflict;

  /// What the server has, after a refusal that says it moved.
  final LoadRequestItem? serverItem;

  /// Set once sent or saved.
  final LoadRequestItem? saved;
  final bool cancelled;

  /// Nothing may be typed: a retry must send the same body.
  bool get locked => doubt != MoneyDoubt.none;

  bool get canSend =>
      !busy &&
      !loading &&
      doubt != MoneyDoubt.check &&
      lines.isNotEmpty &&
      lines.length <= LoadRequestFormCubit.maxLines &&
      lines.every((l) => !l.missing);

  LoadRequestFormState copyWith({
    List<RequestLine>? lines,
    String? note,
    bool? loading,
    ApiError? loadError,
    bool clearLoadError = false,
    bool? busy,
    ApiError? error,
    bool clearError = false,
    MoneyDoubt? doubt,
    bool? conflict,
    LoadRequestItem? serverItem,
    LoadRequestItem? saved,
    bool? cancelled,
  }) => LoadRequestFormState(
    lines: lines ?? this.lines,
    note: note ?? this.note,
    loading: loading ?? this.loading,
    loadError: clearLoadError ? null : (loadError ?? this.loadError),
    busy: busy ?? this.busy,
    error: clearError ? null : (error ?? this.error),
    doubt: doubt ?? this.doubt,
    conflict: conflict ?? this.conflict,
    serverItem: serverItem ?? this.serverItem,
    saved: saved ?? this.saved,
    cancelled: cancelled ?? this.cancelled,
  );
}

/// Creates, edits or cancels the truck's pending request.
class LoadRequestFormCubit extends Cubit<LoadRequestFormState> {
  LoadRequestFormCubit(
    this._repo,
    this._mine, {
    LoadRequestItem? editing,
    MoneyActionRunner? runner,
  }) : _editing = editing,
       _runner = runner ?? noGeoRunner,
       super(
         editing == null
             ? const LoadRequestFormState()
             : LoadRequestFormState(
                 note: editing.note ?? '',
                 lines: _bare(editing),
                 loading: true,
               ),
       );

  final LoadRequestsRepository _repo;
  final MyLoadRequestsCubit _mine;
  final MoneyActionRunner _runner;
  LoadRequestItem? _editing;
  MoneyRequest _create = MoneyRequest();
  MoneyRequest _cancel = MoneyRequest();

  /// Bodies sent by PUT whose answer never came.
  final List<Map<String, dynamic>> _unanswered = [];

  static const maxLines = 300;
  static const _pages = 10;

  bool get isEdit => _editing != null;

  int get editingVersion => _editing?.version ?? 0;

  /// Something was typed that the server does not have.
  bool get dirty {
    final editing = _editing;
    if (state.saved != null || state.cancelled) return false;
    if (editing == null) {
      return state.lines.isNotEmpty || state.note.trim().isNotEmpty;
    }
    return !_same(editing, _body());
  }

  static List<RequestLine> _bare(LoadRequestItem item) => [
    for (final l in item.lines)
      RequestLine(
        productId: l.productId,
        reference: l.reference,
        designation: l.designation,
        unitId: l.unitId,
        unitCode: l.unitCode,
        qty: l.qty,
      ),
  ];

  /// Editing: finds the units of the asked products.
  Future<void> load() async {
    final editing = _editing;
    if (editing == null) return;
    emit(state.copyWith(loading: true, clearLoadError: true));
    final wanted = {for (final l in editing.lines) l.productId};
    final found = <String, RequestProduct>{};
    String? cursor;
    for (var i = 0; i < _pages; i++) {
      final r = await _repo.products(cursor: cursor, limit: 100);
      if (isClosed) return;
      if (r case Failure(:final error)) return _loadFailed(error);
      final page = (r as Success).data;
      for (final p in page.items as List<RequestProduct>) {
        if (wanted.contains(p.product.id)) found[p.product.id] = p;
      }
      cursor = page.hasMore ? page.nextCursor as String? : null;
      if (cursor == null || found.length == wanted.length) break;
    }
    for (final l in editing.lines) {
      if (found.containsKey(l.productId)) continue;
      final r = await _repo.products(search: l.reference, limit: 100);
      if (isClosed) return;
      if (r case Failure(:final error)) return _loadFailed(error);
      for (final p in (r as Success).data.items as List<RequestProduct>) {
        if (p.product.id == l.productId) found[l.productId] = p;
      }
    }
    emit(
      state.copyWith(
        loading: false,
        lines: [for (final l in state.lines) _resolve(l, found[l.productId])],
      ),
    );
  }

  void _loadFailed(ApiError error) =>
      emit(state.copyWith(loading: false, loadError: error));

  static RequestLine _resolve(RequestLine line, RequestProduct? p) {
    final unit = p?.product.unitById(line.unitId);
    return unit == null
        ? RequestLine(
            productId: line.productId,
            reference: line.reference,
            designation: line.designation,
            unitId: line.unitId,
            unitCode: line.unitCode,
            qty: line.qty,
            missing: true,
          )
        : RequestLine.of(p!.product, unit, line.qty, available: p.available);
  }

  RequestLine? lineOf(String productId) {
    for (final l in state.lines) {
      if (l.productId == productId) return l;
    }
    return null;
  }

  Decimal takenBase(String productId) =>
      lineOf(productId)?.qtyBase ?? Decimal.zero;

  static Decimal _rounded(ProductUnit unit, Decimal qty) =>
      unit.allowsDecimal ? qty.floor(scale: Qty.decimals) : qty.floor();

  /// One line per product: the same unit adds up, another turns the line into
  /// the base unit. False when nothing was added.
  bool add(
    Product product,
    ProductUnit unit,
    Decimal qty, {
    Decimal? available,
  }) {
    if (state.locked) return false;
    var next = _rounded(unit, qty);
    if (next <= Decimal.zero) return false;
    final old = lineOf(product.id);
    var picked = unit;
    if (old == null) {
      if (state.lines.length >= maxLines) return false;
    } else if (old.unitId == unit.unitId) {
      next += old.qty;
    } else {
      final total = old.qtyBase + unit.toBase(next);
      picked = product.baseUnit ?? unit;
      next = picked.fromBase(total);
    }
    final line = RequestLine.of(
      product,
      picked,
      next,
      available: available ?? old?.available,
    );
    _edit([
      for (final l in state.lines) l.productId == product.id ? line : l,
      if (old == null) line,
    ]);
    return true;
  }

  /// A line's unit and quantity; zero or less is ignored.
  void set(String productId, ProductUnit unit, Decimal qty) {
    final old = lineOf(productId);
    final next = _rounded(unit, qty);
    if (state.locked || old?.product == null || next <= Decimal.zero) return;
    final line = RequestLine.of(
      old!.product!,
      unit,
      next,
      available: old.available,
    );
    _edit([for (final l in state.lines) l.productId == productId ? line : l]);
  }

  void step(String productId, int by) {
    final l = lineOf(productId);
    final unit = l?.unit;
    if (unit != null) set(productId, unit, l!.qty + Decimal.fromInt(by));
  }

  void remove(String productId) {
    if (state.locked) return;
    _edit([...state.lines.where((l) => l.productId != productId)]);
  }

  void setNote(String note) {
    if (!state.locked) emit(state.copyWith(note: note, clearError: true));
  }

  void _edit(List<RequestLine> lines) =>
      emit(state.copyWith(lines: lines, clearError: true));

  Map<String, dynamic> _body() => {
    if (state.note.trim().isNotEmpty) 'note': state.note.trim(),
    'lines': [
      for (final l in state.lines)
        {'productId': l.productId, 'unitId': l.unitId, 'qty': Qty.toApi(l.qty)},
    ],
  };

  Future<bool> send() async {
    if (!state.canSend) return false;
    emit(state.copyWith(busy: true, clearError: true));
    final editing = _editing;
    return editing == null ? _sendNew() : _sendEdit(editing);
  }

  Future<bool> _sendNew() async {
    final result = await _runner.send(
      _create,
      _body,
      (key, body) => _repo.create(body, key: key),
    );
    if (isClosed) return false;
    switch (result) {
      case Success(:final data):
        return _done(data);
      case Failure(:final error):
        return _failed(error, doubt: _create.doubt);
    }
  }

  Future<bool> _sendEdit(LoadRequestItem editing, {bool again = false}) async {
    final sent = _body();
    final result = await _repo.update(editing.id, {
      ...sent,
      'version': editing.version,
    });
    if (isClosed) return false;
    switch (result) {
      case Success(:final data):
        return _done(data);
      case Failure(:final error) when error.code == 'LOAD_REQUEST_CHANGED':
        // It may be one of our own tries, whose answer was lost.
        final read = await _repo.mine();
        if (isClosed) return false;
        if (read case Failure(:final error)) return _failed(error);
        final pending = (read as Success<LoadRequestMine>).data.pending;
        unawaited(_mine.changed());
        final ours =
            pending != null &&
            pending.id == editing.id &&
            pending.version == editing.version + 1 &&
            _unanswered.any((body) => _same(pending, body));
        if (ours) {
          _unanswered.clear();
          if (_same(pending, _body())) return _done(pending);
          _editing = pending;
          if (!again) return _sendEdit(pending, again: true);
        }
        emit(
          state.copyWith(
            busy: false,
            error: error,
            conflict: true,
            serverItem: pending,
          ),
        );
        return false;
      case Failure(:final error):
        if (!error.fromApi ||
            error.code == 'INTERNAL_ERROR' ||
            (error.statusCode ?? 0) >= 500) {
          _unanswered.add(sent);
        }
        return _failed(error);
    }
  }

  /// Whether [item] holds exactly the lines and note of [body].
  static bool _same(LoadRequestItem item, Map<String, dynamic> body) {
    String line(Object? p, Object? u, Decimal q) => '$p $u ${Qty.toApi(q)}';
    final typed = {
      for (final l in body['lines'] as List<dynamic>)
        line(
          (l as Map)['productId'],
          l['unitId'],
          Decimal.parse(l['qty'] as String),
        ),
    };
    final kept = {
      for (final l in item.lines) line(l.productId, l.unitId, l.qty),
    };
    return (item.note ?? '') == (body['note'] ?? '') &&
        typed.length == kept.length &&
        typed.containsAll(kept);
  }

  /// After a server error that may have saved: reads what is there.
  Future<void> recheck() async {
    if (state.doubt != MoneyDoubt.check || state.busy) return;
    final cancelling = _cancel.inDoubt;
    emit(state.copyWith(busy: true, clearError: true));
    final read = await _repo.mine();
    if (isClosed) return;
    if (read case Failure(:final error)) {
      emit(state.copyWith(busy: false, error: error));
      return;
    }
    final mine = (read as Success<LoadRequestMine>).data;
    final pending = mine.pending;
    unawaited(_mine.changed());
    if (cancelling) {
      final id = _editing!.id;
      _cancel = MoneyRequest();
      if (pending?.id == id) {
        emit(state.copyWith(busy: false, doubt: MoneyDoubt.none));
        return;
      }
      final old = mine.recent.where((r) => r.id == id).firstOrNull;
      if (old?.status == LoadRequestStatus.cancelled) {
        emit(
          state.copyWith(busy: false, doubt: MoneyDoubt.none, cancelled: true),
        );
        return;
      }
      _moved('LOAD_REQUEST_NOT_PENDING', old);
      return;
    }
    final sent = _create.body!;
    _create = MoneyRequest();
    if (pending == null) {
      emit(state.copyWith(busy: false, doubt: MoneyDoubt.none));
    } else if (_same(pending, sent)) {
      _done(pending);
    } else {
      _moved('LOAD_REQUEST_ALREADY_OPEN', pending);
    }
  }

  void _moved(String code, LoadRequestItem? server) => emit(
    state.copyWith(
      busy: false,
      doubt: MoneyDoubt.none,
      error: ApiError(kind: ApiErrorKind.server, code: code),
      serverItem: server,
    ),
  );

  bool _done(LoadRequestItem item) {
    emit(state.copyWith(busy: false, doubt: MoneyDoubt.none, saved: item));
    unawaited(_mine.changed());
    return true;
  }

  /// The typed lines stay. When the request moved, reads it again first.
  Future<bool> _failed(
    ApiError error, {
    MoneyDoubt doubt = MoneyDoubt.none,
  }) async {
    LoadRequestItem? server;
    if (error.code == 'LOAD_REQUEST_ALREADY_OPEN' ||
        error.code == 'LOAD_REQUEST_NOT_PENDING') {
      await _mine.changed();
      if (isClosed) return false;
      final mine = _mine.state.mine;
      server = error.code == 'LOAD_REQUEST_ALREADY_OPEN'
          ? mine?.pending
          : mine?.recent.where((r) => r.id == _editing?.id).firstOrNull;
    }
    emit(
      state.copyWith(
        busy: false,
        error: error,
        doubt: doubt,
        serverItem: server,
      ),
    );
    return false;
  }

  /// Replaces what was typed by the server's pending request.
  Future<void> takeServerVersion() async {
    final server = state.serverItem;
    if (server == null || !server.isPending) return;
    _editing = server;
    _unanswered.clear();
    emit(
      LoadRequestFormState(
        note: server.note ?? '',
        lines: _bare(server),
        loading: true,
      ),
    );
    await load();
  }

  /// Cancels the edited request; a retry sends the same key.
  Future<bool> cancel() async {
    final editing = _editing;
    if (editing == null || state.busy) return false;
    emit(state.copyWith(busy: true, clearError: true));
    final result = await _runner.send(
      _cancel,
      () => const {},
      (key, _) => _repo.cancel(editing.id, key: key),
    );
    if (isClosed) return false;
    switch (result) {
      case Success():
        emit(
          state.copyWith(busy: false, doubt: MoneyDoubt.none, cancelled: true),
        );
        unawaited(_mine.changed());
        return true;
      case Failure(:final error):
        return _failed(error, doubt: _cancel.doubt);
    }
  }
}
