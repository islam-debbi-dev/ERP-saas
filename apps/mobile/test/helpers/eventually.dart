/// Waits until [done] is true, at most 5 s: a fixed delay is too short when the
/// whole suite keeps the machine busy. The `expect` that follows still decides.
Future<void> eventually(bool Function() done) async {
  final clock = Stopwatch()..start();
  while (!done() && clock.elapsed < const Duration(seconds: 5)) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
}
