import 'dart:math';

const _earthRadiusM = 6371008.8;
double _rad(double degrees) => degrees * pi / 180;

/// Great-circle distance in metres (`haversineM` of `packages/shared/src/geo.ts`).
double distanceM(double lat1, double lng1, double lat2, double lng2) {
  final h =
      pow(sin(_rad(lat2 - lat1) / 2), 2) +
      cos(_rad(lat1)) * cos(_rad(lat2)) * pow(sin(_rad(lng2 - lng1) / 2), 2);
  return 2 * _earthRadiusM * asin(min(1, sqrt(h)));
}
