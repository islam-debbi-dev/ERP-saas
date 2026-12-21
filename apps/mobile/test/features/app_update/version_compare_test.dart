import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/app_update/data/version_compare.dart';

void main() {
  test('compares numbers, not text', () {
    expect(isOlderVersion('1.9.0', '1.10.0'), isTrue);
    expect(isOlderVersion('1.10.0', '1.9.0'), isFalse);
    expect(isOlderVersion('1.99.99', '2.0.0'), isTrue);
  });

  test('equal versions are not older', () {
    expect(isOlderVersion('1.1.0', '1.1.0'), isFalse);
    expect(isOlderVersion('1.1.0+3', '1.1.0+9'), isFalse);
  });

  test('a missing part is 0', () {
    expect(isOlderVersion('1.1', '1.1.0'), isFalse);
    expect(isOlderVersion('1', '1.0.1'), isTrue);
    expect(isOlderVersion('1.0.1', '1.1'), isTrue);
  });

  test('an unreadable version is never older', () {
    for (final bad in ['', 'abc', '1..0', '1.2.x', 'v1.2.3', '1.-1.0']) {
      expect(isOlderVersion(bad, '9.9.9'), isFalse, reason: bad);
      expect(isOlderVersion('0.0.1', bad), isFalse, reason: bad);
    }
  });
}
