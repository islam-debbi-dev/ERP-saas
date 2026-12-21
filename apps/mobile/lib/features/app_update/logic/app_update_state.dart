import 'package:equatable/equatable.dart';

import '../data/app_update_info.dart';

sealed class AppUpdateState extends Equatable {
  const AppUpdateState();

  @override
  List<Object?> get props => [];
}

final class AppUpdateNone extends AppUpdateState {
  const AppUpdateNone();
}

/// A newer version exists; the user may keep working.
final class AppUpdateOptional extends AppUpdateState {
  const AppUpdateOptional(this.info);

  final AppUpdateInfo info;

  @override
  List<Object?> get props => [info];
}

/// This version is no longer supported: nothing else is usable.
final class AppUpdateRequired extends AppUpdateState {
  const AppUpdateRequired(this.info);

  final AppUpdateInfo info;

  @override
  List<Object?> get props => [info];
}
