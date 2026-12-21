import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/widgets/buttons/common_list_button.dart';
import 'package:orvynt_starter/core/design/app_theme_builder.dart';

void main() {
  for (final brightness in Brightness.values) {
    testWidgets('logout button follows the ${brightness.name} theme', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: buildAppTheme(brightness),
          home: Scaffold(body: CommonListButton.logout(onPressed: () {})),
        ),
      );
      final box = tester.widget<AnimatedContainer>(
        find.descendant(
          of: find.byType(CommonListButton),
          matching: find.byType(AnimatedContainer),
        ),
      );
      final page = buildAppTheme(brightness).scaffoldBackgroundColor;
      final fill = Color.alphaBlend(
        (box.decoration! as BoxDecoration).color!,
        page,
      );
      final light = fill.computeLuminance() > 0.5;
      expect(light, brightness == Brightness.light);
    });
  }
}
