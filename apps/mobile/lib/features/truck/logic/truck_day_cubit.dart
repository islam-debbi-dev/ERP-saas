import 'package:flutter/foundation.dart';

import '../../../core/network/api_result.dart';
import '../../../core/offline/offline_service.dart';
import '../../../core/paging/load_cubit.dart';
import '../data/models/me_day.dart';
import '../data/truck_repository.dart';

/// "Mon camion": the day, read again after each new download of the day on the
/// phone. What is shown stays until the new figures are there.
class TruckDayCubit extends LoadCubit<MeDay> {
  TruckDayCubit(
    this._repo, {
    ValueListenable<int>? changes,
    DateTime? Function()? downloadedAt,
  }) : _changes = changes ?? OfflineService.dayChanges(),
       _downloadedAt = downloadedAt ?? _onPhone,
       super(_repo.myDay) {
    _seen = _downloadedAt();
    _changes?.addListener(_onDay);
  }

  static DateTime? _onPhone() => OfflineService.day()?.current?.downloadedAt;

  final TruckRepository _repo;
  final ValueListenable<int>? _changes;
  final DateTime? Function() _downloadedAt;
  DateTime? _seen;
  int _reads = 0;

  /// A failed download changes nothing, and two callers can share one.
  void _onDay() {
    final at = _downloadedAt();
    if (at == null || at == _seen) return;
    _seen = at;
    reload();
  }

  @override
  Future<void> load() => _read(mayDownload: true);

  /// After a download, or when one is already asked for: this read never starts
  /// another, else each would lead to the next.
  Future<void> reload() => _read(mayDownload: false);

  Future<void> _read({required bool mayDownload}) async {
    final read = ++_reads;
    emit(LoadState<MeDay>(data: state.data));
    final result = await _repo.myDay(mayDownload: mayDownload);
    // An older read that ends last must not bring old figures back.
    if (isClosed || read != _reads) return;
    emit(switch (result) {
      Success(:final data) => LoadState<MeDay>(data: data, loading: false),
      Failure(:final error) => LoadState<MeDay>(
        data: state.data,
        loading: false,
        error: error,
      ),
    });
  }

  @override
  Future<void> close() {
    _changes?.removeListener(_onDay);
    return super.close();
  }
}
