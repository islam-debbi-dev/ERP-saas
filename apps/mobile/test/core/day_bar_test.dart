import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/widgets/day_bar.dart';

import '../helpers/pump_app.dart';

/// M-08: in Arabic the arrows mirror once, so they point outward.
void main() {
  for (final locale in ['ar', 'fr']) {
    testWidgets('[$locale] previous is the left arrow, next the right one', (
      tester,
    ) async {
      await pumpScreen(
        tester,
        Scaffold(
          body: DayBar(label: 'x', onPrevious: () {}, onNext: () {}),
        ),
        locale: locale,
      );
      final icons = tester.widgetList<Icon>(find.byType(Icon)).toList();
      expect(icons.map((i) => i.icon), [
        Icons.chevron_left_rounded,
        Icons.chevron_right_rounded,
      ]);
      // Flutter flips them by itself right to left.
      expect(icons.every((i) => i.icon!.matchTextDirection), isTrue);
    });
  }
}
