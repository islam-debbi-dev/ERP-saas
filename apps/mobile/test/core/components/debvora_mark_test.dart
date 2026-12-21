import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/logo/debvora_logo.dart';
import 'package:orvynt_starter/core/design/app_theme_builder.dart';

void main() {
  for (final brightness in Brightness.values) {
    testWidgets('the mark renders in ${brightness.name}', (tester) async {
      final theme = buildAppTheme(brightness);
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: const Center(child: DebvoraMark(size: 120)),
        ),
      );
      // Loading the asset is real async work.
      await tester.runAsync(
        () => vg.loadPicture(const SvgAssetLoader(DebvoraMark.asset), null),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(tester.getSize(find.byType(SvgPicture)), const Size(120, 120));
      final expected = brightness == Brightness.dark
          ? Colors.white
          : theme.colorScheme.primary;
      expect(
        tester.widget<SvgPicture>(find.byType(SvgPicture)).colorFilter,
        ColorFilter.mode(expected, BlendMode.srcIn),
      );
    });
  }
}
