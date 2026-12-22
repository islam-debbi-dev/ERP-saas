import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/theme/app_theme_dark.dart';
import 'package:orvynt_starter/core/theme/app_theme_light.dart';

/// M-02: the system navigation bar follows the theme.
void main() {
  for (final (name, theme, icons) in [
    ('light', appThemeLight, Brightness.dark),
    ('dark', appThemeDark, Brightness.light),
  ]) {
    test('$name: the app bar style sets the navigation bar', () {
      final style = theme.appBarTheme.systemOverlayStyle!;
      expect(style.systemNavigationBarColor, theme.scaffoldBackgroundColor);
      expect(style.systemNavigationBarIconBrightness, icons);
      expect(style.statusBarIconBrightness, icons);
    });
  }
}
