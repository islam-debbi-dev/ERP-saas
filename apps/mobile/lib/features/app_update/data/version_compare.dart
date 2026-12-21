/// Whether version [a] is older than [b]: numbers compared part by part, a
/// missing part counts as 0 and the `+build` suffix is ignored. A version
/// that cannot be read is never older: an update must not block on it.
bool isOlderVersion(String a, String b) {
  final left = _parts(a);
  final right = _parts(b);
  if (left == null || right == null) return false;
  for (var i = 0; i < left.length || i < right.length; i++) {
    final x = i < left.length ? left[i] : 0;
    final y = i < right.length ? right[i] : 0;
    if (x != y) return x < y;
  }
  return false;
}

List<int>? _parts(String version) {
  final core = version.trim().split('+').first;
  final parts = core.split('.').map(int.tryParse).toList();
  if (parts.any((p) => p == null || p < 0)) return null;
  return parts.cast<int>();
}
