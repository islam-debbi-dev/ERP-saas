import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/widgets/amount_text.dart';
import 'package:orvynt_starter/features/today/data/models/today.dart';
import 'package:orvynt_starter/features/today/ui/today_screen.dart';

import '../../helpers/pump_app.dart';
import 'field_home_test.dart';

/// Phase 40g task 07 (QA F3, phase 39 code): a 12 digit balance fits the
/// stop row at 360 dp, whole (scaled down, never cut).
void main() {
  for (final locale in ['ar', 'fr']) {
    for (final visited in [false, true]) {
      testWidgets('a 12 digit balance fits ($locale, visited $visited)', (
        tester,
      ) async {
        final json =
            (sample('vendeur.today')['stops'] as List<dynamic>).first
                as Map<String, dynamic>;
        json['balance'] = '-987654321098.76';
        json['visitedToday'] = visited;
        (json['client'] as Map<String, dynamic>)['name'] =
            'مؤسسة الإخوة بن علي للتجارة العامة والتوزيع';
        await pumpScreen(
          tester,
          Scaffold(
            body: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                StopTile(
                  index: 12,
                  stop: TodayStop.fromJson(json),
                  onTap: () {},
                ),
              ],
            ),
          ),
          locale: locale,
        );
        await tester.pumpAndSettle();
        expectNoOverflow(tester);
        // The whole amount is drawn, not cut.
        final amount = tester.widget<AmountText>(find.byType(AmountText));
        expect(amount.value.toString(), contains('987654321098.76'));
        final box = tester.getRect(find.byType(AmountText));
        final tile = tester.getRect(find.byType(StopTile));
        expect(box.left, greaterThanOrEqualTo(tile.left));
        expect(box.right, lessThanOrEqualTo(tile.right));
      });
    }
  }
}
