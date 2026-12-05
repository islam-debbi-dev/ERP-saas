import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/stats/data/post_models.dart';

/// The carrier rows of `packages/shared/fixtures/carrier-rows.json`, the file
/// the Vitest test of packages/shared reads too: one row per kind as the API
/// sends it (`ObjectiveRowCarrierDto`). If a field is renamed on the API side
/// both tests fail, instead of the app quietly falling back to person rows.
void main() {
  final file = File('../../packages/shared/fixtures/carrier-rows.json');
  final rows =
      (jsonDecode(file.readAsStringSync()) as Map<String, dynamic>)['rows']
          as List<dynamic>;

  test('the fixture has the five rows the shared test checks', () {
    expect(rows, hasLength(5));
  });

  for (final r in rows) {
    final row = r as Map<String, dynamic>;
    final json = row['carrier'] as Map<String, dynamic>;
    final name = '${json['kind']} ${row['state']}';

    test('$name: post_models.dart reads every field of the row', () {
      final carrier = PostCarrier.fromJson(json)!;
      expect(carrier.kind, json['kind']);
      expect(carrier.id, json['id']);
      expect(carrier.label, json['label']);
      expect(carrier.holder, json['holder']);
      final labels = json['labels'] as Map<String, dynamic>?;
      if (labels == null) {
        expect(carrier.labels, isNull);
      } else {
        expect(carrier.labels!.ar, labels['ar']);
        expect(carrier.labels!.fr, labels['fr']);
        expect(carrier.labels!.en, labels['en']);
      }
    });

    test('$name: the holder state is the one of carrierHolderState', () {
      final carrier = PostCarrier.fromJson(json)!;
      final expected = switch (row['state']) {
        'held' => PostHolderState.held,
        'vacant' => PostHolderState.vacant,
        'noDriver' => PostHolderState.noDriver,
        _ => PostHolderState.none,
      };
      expect(carrier.holderState, expected);
    });
  }

  test('a person row that names a holder shows it, as carrierHolderState', () {
    const carrier = PostCarrier(
      kind: 'person',
      label: 'VAN-28',
      holder: 'Karim',
    );
    expect(carrier.holderState, PostHolderState.held);
  });
}
