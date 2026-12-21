import 'package:equatable/equatable.dart';

/// The answer of `GET /mobile/app-version`: each field is a string or null.
class AppUpdateInfo extends Equatable {
  const AppUpdateInfo({
    this.latest,
    this.minSupported,
    this.apkUrl,
    this.notes,
  });

  factory AppUpdateInfo.fromJson(Map<String, dynamic> json) => AppUpdateInfo(
    latest: json['latest'] as String?,
    minSupported: json['minSupported'] as String?,
    apkUrl: json['apkUrl'] as String?,
    notes: json['notes'] as String?,
  );

  /// Newest published version, `x.y.z`.
  final String? latest;

  /// Versions older than this one must update.
  final String? minSupported;

  /// Where the new APK is downloaded.
  final String? apkUrl;

  final String? notes;

  Map<String, dynamic> toJson() => {
    'latest': latest,
    'minSupported': minSupported,
    'apkUrl': apkUrl,
    'notes': notes,
  };

  @override
  List<Object?> get props => [latest, minSupported, apkUrl, notes];
}
