import 'dart:convert';
import 'dart:io';

import 'package:decimal/decimal.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:orvynt_starter/core/pricing/basket_pricer.dart';

/// Every golden vector comes from the real TypeScript `priceBasket`
/// (`pnpm --filter @erp/shared vectors:pricing`); the phone must match it to the centime.
void main() {
  final file = File('test/fixtures/pricing-vectors.json');
  final cases =
      (jsonDecode(file.readAsStringSync()) as Map<String, dynamic>)['cases']
          as List<dynamic>;

  test('the vectors file is not empty', () {
    expect(cases.length, greaterThanOrEqualTo(240));
  });

  group('pricing vectors', () {
    for (final raw in cases) {
      final c = raw as Map<String, dynamic>;
      test(c['name'] as String, () {
        final input = BasketInput.fromJson(c['input'] as Map<String, dynamic>);
        final expected = c['expected'] as Map<String, dynamic>;
        if (expected['ok'] == false) {
          final err = expected['error'] as Map<String, dynamic>;
          expect(
            () => priceBasket(input),
            throwsA(
              isA<BasketPricingException>()
                  .having((e) => e.code, 'code', err['code'])
                  .having((e) => e.rule, 'rule', err['rule'])
                  .having((e) => e.productId, 'productId', err['productId'])
                  .having((e) => e.unitId, 'unitId', err['unitId']),
            ),
          );
          return;
        }
        final want = expected['preview'] as Map<String, dynamic>;
        final got = priceBasket(input);
        Decimal d(Object? v) => Decimal.parse(v! as String);
        expect(got.assujettiTva, want['assujettiTva']);
        expect(got.totalHt, d(want['totalHt']));
        expect(got.totalTva, d(want['totalTva']));
        expect(got.totalTtc, d(want['totalTtc']));
        final lines = want['lines'] as List<dynamic>;
        expect(got.lines.length, lines.length);
        for (var i = 0; i < lines.length; i++) {
          final w = lines[i] as Map<String, dynamic>;
          final g = got.lines[i];
          final at = 'line ${i + 1}';
          expect(g.position, w['position'], reason: at);
          expect(g.productId, w['productId'], reason: at);
          expect(g.unitId, w['unitId'], reason: at);
          expect(g.designation, w['designation'], reason: at);
          expect(g.unitCode, w['unitCode'], reason: at);
          expect(g.unitName, w['unitName'], reason: at);
          expect(g.qty, d(w['qty']), reason: at);
          expect(g.factorToBase, d(w['factorToBase']), reason: at);
          expect(
            g.listPriceHt,
            w['listPriceHt'] == null ? null : d(w['listPriceHt']),
            reason: at,
          );
          expect(g.unitPriceHt, d(w['unitPriceHt']), reason: at);
          expect(g.discountPct, d(w['discountPct']), reason: at);
          expect(g.tvaRate, d(w['tvaRate']), reason: at);
          expect(g.lineHt, d(w['lineHt']), reason: at);
          expect(g.isFree, w['isFree'], reason: at);
          final promo = w['promotion'] as Map<String, dynamic>?;
          expect(g.promotion?.id, promo?['id'], reason: at);
          expect(g.promotion?.name, promo?['name'], reason: at);
          expect(g.freeOfPosition, w['freeOfPosition'], reason: at);
          expect(g.inputIndex, w['inputIndex'], reason: at);
        }
      });
    }
  });
}
