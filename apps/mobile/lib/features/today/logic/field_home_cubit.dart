import 'dart:async';

import '../../../core/helpers/client_changes.dart';
import '../../../core/network/api_result.dart';
import '../../../core/paging/load_cubit.dart';
import '../data/field_home_repository.dart';

/// The field home's state: [load] reads everything (open, pull to refresh,
/// retry); [afterVisit] is the light read of a return from a client.
class FieldHomeCubit extends LoadCubit<FieldHome> {
  FieldHomeCubit(FieldHomeRepository repo, {required bool withMonth})
    : _repo = repo,
      _withMonth = withMonth,
      super(() => repo.load(withMonth: withMonth)) {
    // A money action on a client of the day: the stops' balances change.
    _changes = ClientChanges.stream.listen((_) => load());
  }

  late final StreamSubscription<String> _changes;

  @override
  Future<void> close() {
    _changes.cancel();
    return super.close();
  }

  final FieldHomeRepository _repo;
  final bool _withMonth;

  Future<void> afterVisit() async {
    final previous = state.data;
    if (previous == null) return load();
    emit(LoadState<FieldHome>(data: previous));
    final result = await _repo.afterVisit(previous, withMonth: _withMonth);
    if (isClosed) return;
    switch (result) {
      case Success(:final data):
        emit(LoadState<FieldHome>(data: data, loading: false));
      case Failure(:final error):
        emit(
          LoadState<FieldHome>(data: state.data, loading: false, error: error),
        );
    }
  }
}
