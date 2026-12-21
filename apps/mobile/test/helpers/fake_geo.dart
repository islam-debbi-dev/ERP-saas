import 'package:orvynt_starter/core/geo/geo_fix.dart';
import 'package:orvynt_starter/core/geo/geo_service.dart';

/// A granted location that moves a little at every read, like a real phone:
/// a retry that read the position again would send another body.
class MovingGeo implements GeoService {
  int reads = 0;

  @override
  Future<GeoAccess> access() async => GeoAccess.granted;

  @override
  Future<bool> request() async => true;

  @override
  Future<GeoFix?> capture({
    Duration timeout = const Duration(seconds: 10),
  }) async {
    reads++;
    return GeoFix(
      lat: 35.7 + reads / 1000,
      lng: 4.5 + reads / 1000,
      accuracyM: 10.0 + reads,
      capturedAt: DateTime.utc(2026, 12, 21, 22, reads),
    );
  }

  @override
  Future<void> openSettings() async {}
}
