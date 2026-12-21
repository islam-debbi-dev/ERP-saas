import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_screenutil/flutter_screenutil.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/design/app_theme_builder.dart';
import 'package:orvynt_starter/features/main_screen/ui/widgets/custom_bottom_navigation.dart';

/// WCAG 2.x contrast ratio of two opaque colours.
double _contrast(Color a, Color b) {
  final la = a.computeLuminance();
  final lb = b.computeLuminance();
  return (math.max(la, lb) + 0.05) / (math.min(la, lb) + 0.05);
}

void _expectReadable(Color fg, Color bg, String what) =>
    expect(_contrast(fg, bg), greaterThanOrEqualTo(4.5), reason: what);

void main() {
  for (final brightness in Brightness.values) {
    group(brightness.name, () {
      test('brand and text colours are readable', () {
        final theme = buildAppTheme(brightness);
        final scheme = theme.colorScheme;
        final page = theme.scaffoldBackgroundColor;
        final card = theme.cardTheme.color!;

        _expectReadable(scheme.onPrimary, scheme.primary, 'onPrimary');
        _expectReadable(scheme.primary, page, 'primary on page');
        _expectReadable(scheme.primary, card, 'primary on card');
        _expectReadable(scheme.onSurface, page, 'onSurface on page');
        _expectReadable(scheme.onSurfaceVariant, page, 'muted on page');
        _expectReadable(scheme.onSurfaceVariant, card, 'muted on card');
      });

      testWidgets('bottom bar words are readable', (tester) async {
        await tester.pumpWidget(
          ScreenUtilInit(
            designSize: const Size(360, 800),
            builder: (context, _) => MaterialApp(
              theme: buildAppTheme(brightness),
              home: Scaffold(
                bottomNavigationBar: CustomBottomNavigation(
                  items: const [
                    NavItem(icon: Icons.home, label: 'one'),
                    NavItem(icon: Icons.person, label: 'two'),
                  ],
                  currentIndex: 0,
                  onItemTapped: (_) {},
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        final bar = tester
            .widgetList<DecoratedBox>(
              find.descendant(
                of: find.byType(CustomBottomNavigation),
                matching: find.byType(DecoratedBox),
              ),
            )
            .first;
        final barColor = (bar.decoration as BoxDecoration).color!;
        final inactive = tester.widget<Text>(find.text('two')).style!.color!;
        _expectReadable(inactive, barColor, 'inactive tab on bar');

        final pill = tester.widget<Material>(
          find
              .ancestor(of: find.text('one'), matching: find.byType(Material))
              .first,
        );
        final active = tester.widget<Text>(find.text('one')).style!.color!;
        _expectReadable(active, pill.color!, 'active tab on its pill');
      });

      testWidgets('selected chips use onPrimary', (tester) async {
        final theme = buildAppTheme(brightness);
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: Scaffold(
              body: Column(
                children: [
                  ChoiceChip(
                    label: const Text('choice'),
                    selected: true,
                    onSelected: (_) {},
                  ),
                  FilterChip(
                    label: const Text('filter'),
                    selected: true,
                    onSelected: (_) {},
                  ),
                ],
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        for (final label in ['choice', 'filter']) {
          final style = DefaultTextStyle.of(
            tester.element(find.text(label)),
          ).style;
          expect(style.color, theme.colorScheme.onPrimary, reason: label);
        }
      });
    });
  }
}
