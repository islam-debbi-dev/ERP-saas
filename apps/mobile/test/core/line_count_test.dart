import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/localization/tr.dart';

import '../helpers/pump_app.dart';

/// M-17: "1 ligne" for one, and the Arabic forms.
void main() {
  for (final (locale, expected) in [
    ('fr', {0: '0 lignes', 1: '1 ligne', 2: '2 lignes', 14: '14 lignes'}),
    ('en', {1: '1 line', 2: '2 lines', 101: '101 lines'}),
    (
      'ar',
      {
        0: '0 سطر',
        1: 'سطر واحد',
        2: 'سطران',
        3: '3 أسطر',
        10: '10 أسطر',
        11: '11 سطرًا',
        100: '100 سطر',
        103: '103 أسطر',
      },
    ),
  ]) {
    testWidgets('[$locale] the line count agrees with its number', (
      tester,
    ) async {
      late BuildContext context;
      await pumpScreen(
        tester,
        Builder(
          builder: (c) {
            context = c;
            return const SizedBox.shrink();
          },
        ),
        locale: locale,
      );
      for (final MapEntry(key: n, value: text) in expected.entries) {
        expect(context.trCount('truck.line_count', n), text);
      }
      expect(
        context.trCount('transfer.back_to_form', 1),
        contains(expected[1]),
      );
    });
  }
}
