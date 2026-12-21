import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/design/app_text_styles.dart';
import 'package:orvynt_starter/core/design/app_theme_builder.dart';

void main() {
  test('titles, buttons and chips name the app font', () {
    const states = <WidgetState>{};
    for (final brightness in Brightness.values) {
      final theme = buildAppTheme(brightness);
      final styles = [
        theme.appBarTheme.titleTextStyle,
        theme.dialogTheme.titleTextStyle,
        theme.snackBarTheme.contentTextStyle,
        theme.chipTheme.labelStyle,
        theme.tabBarTheme.labelStyle,
        theme.filledButtonTheme.style!.textStyle!.resolve(states),
        theme.outlinedButtonTheme.style!.textStyle!.resolve(states),
        theme.textButtonTheme.style!.textStyle!.resolve(states),
      ];
      for (final style in styles) {
        expect(style!.fontFamily, AppTextStyles.fontFamily);
      }
    }
  });
}
