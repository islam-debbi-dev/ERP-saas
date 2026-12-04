import 'dart:io';
import 'dart:ui' as ui;

import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/widgets/kpi_card.dart';
import 'package:orvynt_starter/features/stats/data/stats_models.dart';

import '../helpers/pump_app.dart';

/// The KPI card (phase 40f rules, 40g app form): every state, no state, the
/// missing pieces said in words, and a very large amount at 360 x 640 in
/// Arabic and French. The app's real fonts are loaded so widths are real.
///
/// With `KPI_SCREENS_OUT=<dir>` the screens are also written as PNG files.
final _out = Platform.environment['KPI_SCREENS_OUT'];

Decimal d(String v) => Decimal.parse(v);

KpiCardData _card({
  String measure = 'caTtc',
  String unit = 'DA',
  String value = '11424.00',
  String? objectif = '28560.00',
  KpiOutOf? outOf,
  String? percent = '40.0',
  String? landing = '19278.00',
  String? landingPercent = '67.5',
  KpiState? state = KpiState.late,
  KpiTrend? trend,
  bool withTrend = true,
}) => KpiCardData(
  measure: measure,
  unit: unit,
  value: d(value),
  objectif: objectif == null ? null : d(objectif),
  outOf: outOf,
  percent: percent == null ? null : d(percent),
  landing: landing == null ? null : d(landing),
  landingPercent: landingPercent == null ? null : d(landingPercent),
  state: state,
  trend:
      trend ??
      (withTrend
          ? KpiTrend(
              previous: d('10156.00'),
              percent: d('12.5'),
              direction: 'up',
            )
          : null),
);

Future<void> _loadFonts() async {
  Future<void> family(String name, List<String> files) async {
    final loader = FontLoader(name);
    for (final f in files) {
      final bytes = File(f).readAsBytesSync();
      loader.addFont(Future.value(ByteData.sublistView(bytes)));
    }
    await loader.load();
  }

  await family('Almarai', [
    'fonts/Almarai-Regular.ttf',
    'fonts/Almarai-Bold.ttf',
    'fonts/Almarai-ExtraBold.ttf',
  ]);
  final root = Platform.environment['FLUTTER_ROOT'];
  if (root != null) {
    await family('MaterialIcons', [
      '$root/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
    ]);
  }
}

const _shot = Key('shot');

Future<void> _pump(
  WidgetTester tester,
  List<KpiCardData> cards, {
  String locale = 'fr',
}) => pumpScreen(
  tester,
  Scaffold(
    body: SafeArea(
      child: SingleChildScrollView(
        child: RepaintBoundary(
          key: _shot,
          child: ColoredBox(
            color: Colors.white,
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  for (final c in cards) ...[
                    KpiCard(card: c),
                    const SizedBox(height: 12),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    ),
  ),
  locale: locale,
);

/// Writes the screen to `<KPI_SCREENS_OUT>/<name>.png` when asked.
Future<void> _png(WidgetTester tester, String name) async {
  final out = _out;
  if (out == null) return;
  final boundary = tester.renderObject<RenderRepaintBoundary>(
    find.byKey(_shot),
  );
  await tester.runAsync(() async {
    final ui.Image image = await boundary.toImage(pixelRatio: 2);
    final data = await image.toByteData(format: ui.ImageByteFormat.png);
    Directory(out).createSync(recursive: true);
    File('$out/$name.png').writeAsBytesSync(data!.buffer.asUint8List());
  });
}

bool _shown(String text) => find
    .byWidgetPredicate(
      (w) =>
          (w is Text &&
              ((w.data ?? w.textSpan?.toPlainText() ?? '').contains(text))) ||
          (w is RichText && w.text.toPlainText().contains(text)),
    )
    .evaluate()
    .isNotEmpty;

String _plain(String s) => s.replaceAll(RegExp('[\u2066-\u2069]'), '');

bool _shownPlain(String text) => find
    .byWidgetPredicate((w) {
      final t = w is Text
          ? (w.data ?? w.textSpan?.toPlainText() ?? '')
          : w is RichText
          ? w.text.toPlainText()
          : null;
      return t != null && _plain(t).contains(text);
    })
    .evaluate()
    .isNotEmpty;

void main() {
  setUpAll(_loadFonts);

  group('states', () {
    for (final (state, word, key) in [
      (KpiState.ahead, 'En avance', 'AHEAD'),
      (KpiState.onTrack, 'Dans les temps', 'ON_TRACK'),
      (KpiState.late, 'En retard', 'LATE'),
    ]) {
      testWidgets('$key: colour and word', (tester) async {
        await _pump(tester, [_card(state: state)]);
        expect(find.byKey(Key('kpi-state-$key')), findsOneWidget);
        expect(find.text(word), findsOneWidget);
        final chip = tester.widget<Container>(
          find.byKey(Key('kpi-state-$key')),
        );
        final border = (chip.decoration! as BoxDecoration).border! as Border;
        expect(
          border.top.color.toARGB32() & 0xFFFFFF,
          KpiStateChip.colorOf(state).toARGB32() & 0xFFFFFF,
        );
        // The bar takes the state's colour too.
        expect(find.byKey(const Key('kpi-bar')), findsOneWidget);
        expectNoOverflow(tester);
        await _png(tester, 'kpi-state-$key-fr');
      });
    }

    testWidgets('the card reads the API figures as they are', (tester) async {
      await _pump(tester, [_card()]);
      expect(_shownPlain('11 424,00'), isTrue);
      expect(find.text('DA'), findsOneWidget);
      expect(find.text("Chiffre d'affaires TTC"), findsOneWidget);
      expect(_shownPlain('28 560,00 DA'), isTrue);
      expect(_shownPlain('40,0 %'), isTrue);
      expect(_shown("de l'objectif"), isTrue);
      expect(_shownPlain('67,5 %'), isTrue);
      expect(_shown('estimé'), isTrue);
      expect(_shownPlain('19 278,00 DA'), isTrue);
      expect(_shown('Plus que le mois dernier, mêmes jours'), isTrue);
      expect(_shownPlain('+12,5 %'), isTrue);
      expect(_shownPlain('10 156,00 DA'), isTrue);
    });
  });

  group('no state', () {
    testWidgets('visites: done / planned, no state, no prevision', (
      tester,
    ) async {
      await _pump(tester, [
        _card(
          measure: 'visitsDone',
          unit: 'COUNT',
          value: '2',
          objectif: null,
          outOf: KpiOutOf(kind: 'planned', value: d('8')),
          percent: '25.0',
          landing: null,
          landingPercent: null,
          state: null,
        ),
        _card(
          measure: 'activeClients',
          unit: 'COUNT',
          value: '2',
          objectif: null,
          outOf: KpiOutOf(kind: 'universe', value: d('4')),
          percent: '50.0',
          landing: null,
          landingPercent: null,
          state: null,
        ),
      ]);
      expect(find.byKey(const Key('kpi-state-LATE')), findsNothing);
      expect(find.textContaining('En retard'), findsNothing);
      expect(_shownPlain('2 / 8'), isTrue);
      expect(_shown('des visites prévues'), isTrue);
      expect(_shown("des clients de l'univers"), isTrue);
      expect(_shownPlain('50,0 %'), isTrue);
      expect(find.byKey(const Key('kpi-landing')), findsNothing);
      expect(find.byKey(const Key('kpi-no-landing')), findsNothing);
      expectNoOverflow(tester);
      await _png(tester, 'kpi-no-state-visits-clients-fr');
    });

    testWidgets('first working day: objectif, no prevision, no state', (
      tester,
    ) async {
      await _pump(tester, [
        _card(
          measure: 'caisses',
          unit: 'QTY',
          value: '0.000',
          objectif: '10.000',
          percent: '0.0',
          landing: null,
          landingPercent: null,
          state: null,
          withTrend: false,
        ),
      ]);
      expect(find.byKey(const Key('kpi-state-LATE')), findsNothing);
      expect(
        _shown('Pas encore de prévision'),
        isTrue,
        reason: 'the missing prevision is said in words',
      );
      expect(_shown("Pas de comparaison : ce mois n'a pas commencé"), isTrue);
      expect(find.text('caisses'), findsOneWidget);
      expectNoOverflow(tester);
    });

    testWidgets('no objectif: said in words, no bar', (tester) async {
      await _pump(tester, [
        _card(
          measure: 'nbBl',
          unit: 'COUNT',
          value: '2',
          objectif: null,
          percent: null,
          landing: '3',
          landingPercent: null,
          state: null,
        ),
      ]);
      expect(_shown("Pas d'objectif pour ce mois"), isTrue);
      expect(find.byKey(const Key('kpi-bar')), findsNothing);
      // The prevision is still shown as a value.
      expect(find.byKey(const Key('kpi-landing')), findsOneWidget);
      expectNoOverflow(tester);
    });

    testWidgets('nothing planned: said in words', (tester) async {
      await _pump(tester, [
        _card(
          measure: 'visitsDone',
          unit: 'COUNT',
          value: '0',
          objectif: null,
          outOf: KpiOutOf(kind: 'planned', value: d('0')),
          percent: null,
          landing: null,
          landingPercent: null,
          state: null,
        ),
      ]);
      expect(_shown('Aucune visite prévue ce mois'), isTrue);
      expectNoOverflow(tester);
    });
  });

  for (final locale in ['ar', 'fr']) {
    testWidgets('[$locale] 61 061 507,00 DA at 360 x 640, never cut', (
      tester,
    ) async {
      await _pump(tester, [
        _card(
          value: '61061507.00',
          objectif: '75000000.00',
          percent: '81.4',
          landing: '71234567.89',
          landingPercent: '95.0',
          state: KpiState.onTrack,
          trend: KpiTrend(
            previous: d('58123456.70'),
            percent: d('5.1'),
            direction: 'up',
          ),
        ),
      ], locale: locale);
      expectNoOverflow(tester);
      expect(_shownPlain('61 061 507,00'), isTrue);
      // The figure is drawn at its full size (>= 32 sp): not shrunk.
      final figure = find.byKey(const Key('kpi-figure'));
      final text = find.descendant(of: figure, matching: find.byType(Text));
      expect(
        tester.getSize(figure).width,
        moreOrLessEquals(tester.getSize(text).width, epsilon: 0.5),
      );
      final style = tester.widget<Text>(text).style!;
      expect(style.fontSize, greaterThanOrEqualTo(32));
      // The card fits the screen width.
      final card = tester.getRect(find.byType(KpiCard));
      expect(card.width, lessThanOrEqualTo(360));
      expect(
        find.text(locale == 'ar' ? 'في الموعد' : 'Dans les temps'),
        findsOneWidget,
      );
      await _png(tester, 'kpi-large-amount-$locale');
    });

    testWidgets('[$locale] the five cards of a member', (tester) async {
      await _pump(tester, [
        _card(state: KpiState.ahead, percent: '108.2', landingPercent: '112.0'),
        _card(
          measure: 'caisses',
          unit: 'QTY',
          value: '4.000',
          objectif: '10.000',
          landing: '6.750',
          state: KpiState.onTrack,
        ),
        _card(
          measure: 'nbBl',
          unit: 'COUNT',
          value: '2',
          objectif: '8',
          percent: '25.0',
          landing: '3',
          landingPercent: '37.5',
          trend: KpiTrend(
            previous: d('3'),
            percent: d('-33.3'),
            direction: 'down',
          ),
        ),
        _card(
          measure: 'visitsDone',
          unit: 'COUNT',
          value: '2',
          objectif: null,
          outOf: KpiOutOf(kind: 'planned', value: d('8')),
          percent: '25.0',
          landing: null,
          landingPercent: null,
          state: null,
        ),
        _card(
          measure: 'activeClients',
          unit: 'COUNT',
          value: '2',
          objectif: null,
          outOf: KpiOutOf(kind: 'universe', value: d('2')),
          percent: '100.0',
          landing: null,
          landingPercent: null,
          state: null,
        ),
      ], locale: locale);
      expectNoOverflow(tester);
      expect(find.byType(KpiCard), findsNWidgets(5));
      await _png(tester, 'kpi-five-cards-$locale');
    });
  }
}
