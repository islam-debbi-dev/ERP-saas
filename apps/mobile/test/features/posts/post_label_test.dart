import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/leads/ui/post_label.dart';
import 'package:orvynt_starter/features/stats/data/post_models.dart';

import '../../helpers/pump_app.dart';

/// Phase 41c task 02: the PostLabel widget, big line the post or truck,
/// small muted line the holder, "Poste vacant" when nobody holds it.
const _labels = PostLabels(
  ar: 'منصب المشرف سطيف المدينة',
  fr: 'Superviseur Sétif ville',
  en: 'Supervisor Setif city',
);

void main() {
  testWidgets('a post: its name in the app language, the holder under it', (
    tester,
  ) async {
    for (final c in [
      ('ar', _labels.ar),
      ('fr', _labels.fr),
      ('en', _labels.en),
    ]) {
      await pumpScreen(
        tester,
        const Scaffold(
          body: PostLabel(
            carrier: PostCarrier(
              kind: 'post',
              label: 'Superviseur Sétif ville',
              labels: _labels,
              holder: 'Karim B.',
            ),
          ),
        ),
        locale: c.$1,
      );
      expect(find.text(c.$2), findsOneWidget);
      expect(find.text('Karim B.'), findsOneWidget);
      expect(find.byKey(const Key('post-vacant')), findsNothing);
      expectNoOverflow(tester);
    }
  });

  testWidgets('a vacant post says Poste vacant with the warning icon', (
    tester,
  ) async {
    await pumpScreen(
      tester,
      const Scaffold(
        body: PostLabel(
          carrier: PostCarrier(kind: 'post', label: 'X', labels: _labels),
        ),
      ),
      locale: 'fr',
    );
    expect(find.text('Poste vacant'), findsOneWidget);
    expect(find.byKey(const Key('post-vacant')), findsOneWidget);
    expect(find.byIcon(Icons.warning_amber_rounded), findsOneWidget);
  });

  testWidgets('a truck nobody drives says its own words, not Poste vacant', (
    tester,
  ) async {
    for (final c in [
      ('fr', 'Sans chauffeur'),
      ('en', 'No driver'),
      ('ar', 'بدون سائق'),
    ]) {
      await pumpScreen(
        tester,
        const Scaffold(
          body: PostLabel(
            carrier: PostCarrier(kind: 'vehicle', label: 'CAM-1'),
          ),
        ),
        locale: c.$1,
      );
      expect(find.text(c.$2), findsOneWidget);
      expect(find.byKey(const Key('post-no-driver')), findsOneWidget);
      expect(find.byKey(const Key('post-vacant')), findsNothing);
      expect(find.byIcon(Icons.warning_amber_rounded), findsNothing);
      expectNoOverflow(tester);
    }
  });

  testWidgets('a person row has no second line', (tester) async {
    await pumpScreen(
      tester,
      const Scaffold(
        body: PostLabel(
          carrier: PostCarrier(kind: 'person', label: 'Karim'),
        ),
      ),
      locale: 'fr',
    );
    expect(find.byKey(const Key('post-vacant')), findsNothing);
    expect(find.byKey(const Key('post-no-driver')), findsNothing);
    expect(find.byKey(const Key('post-holder')), findsNothing);
  });

  testWidgets('a long truck code wraps whole at 360 px in ar and fr', (
    tester,
  ) async {
    const code = 'CAM-SETIF-GROS-2027-LONG-CODE-0042';
    for (final l in ['ar', 'fr']) {
      await pumpScreen(
        tester,
        const Scaffold(
          body: PostLabel(
            carrier: PostCarrier(
              kind: 'vehicle',
              label: code,
              holder: 'Mohamed Amine Benali Boudiaf Larbi',
            ),
          ),
        ),
        locale: l,
      );
      expectNoOverflow(tester);
      final t = tester.widget<Text>(find.textContaining(code));
      expect(t.overflow, isNot(TextOverflow.ellipsis));
      expect(t.maxLines, isNull);
      expect(
        tester.getSize(find.byType(PostLabel)).width,
        lessThanOrEqualTo(360),
      );
      // The code is wide: it wraps on two lines or more, never cut.
      expect(find.textContaining(code), findsOneWidget);
    }
  });

  testWidgets('a person row shows the name and no vacant line', (tester) async {
    await pumpScreen(
      tester,
      const Scaffold(
        body: PostLabel(
          carrier: PostCarrier(kind: 'person', label: 'Sofiane'),
        ),
      ),
      locale: 'ar',
    );
    expect(find.text('Sofiane'), findsOneWidget);
    expect(find.byKey(const Key('post-vacant')), findsNothing);
  });
}
