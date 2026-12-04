import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/features/leads/ui/lead_home_screen.dart';
import 'package:orvynt_starter/features/leads/ui/member_screen.dart';

import '../../helpers/pump_app.dart';
import 'lead_api.dart';

/// The phase 40g lead screens drawn with the app's real font at 360 dp
/// wide: as phone screens (360 x 640) and full length. With
/// `LEAD_SCREENS_OUT=<dir>` they are written as PNG files; the overflow
/// check runs either way.
final _out = Platform.environment['LEAD_SCREENS_OUT'];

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

Future<void> _settle(WidgetTester tester) async {
  await tester.runAsync(
    () => Future<void>.delayed(const Duration(milliseconds: 30)),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(_loadFonts);
  tearDown(() => getIt.reset());

  for (final size in [phone360, const Size(360, 5600)]) {
    final tag = size == phone360 ? '' : '-full';

    testWidgets('superviseur home ar 360$tag', (tester) async {
      LeadApi(home: teamHome()).register();
      await pumpScreen(
        tester,
        const RepaintBoundary(
          key: _shot,
          child: LeadHomeScreen(initialPeriod: '2027-03'),
        ),
        locale: 'ar',
        user: supervisor(),
        size: size,
      );
      expectNoOverflow(tester);
      await _png(tester, 'superviseur-home-ar-360$tag');
    });

    testWidgets('chef de zone home fr 360$tag', (tester) async {
      LeadApi(home: areaHome()).register();
      await pumpScreen(
        tester,
        const RepaintBoundary(
          key: _shot,
          child: LeadHomeScreen(initialPeriod: '2027-03'),
        ),
        locale: 'fr',
        user: areaManager(),
        size: size,
      );
      expectNoOverflow(tester);
      await _png(tester, 'chef-home-fr-360$tag');
    });

    testWidgets('member page ar 360$tag', (tester) async {
      LeadApi().register();
      await pumpScreen(
        tester,
        const RepaintBoundary(
          key: _shot,
          child: MemberScreen(
            userId: 'ecb8c12e-a95c-40aa-9e51-41828c46488f',
            period: '2027-03',
          ),
        ),
        locale: 'ar',
        user: supervisor(),
        size: size,
      );
      expectNoOverflow(tester);
      await _png(tester, 'member-figures-ar-360$tag');
      await tester.tap(find.byKey(const Key('member-tab-routes')));
      await _settle(tester);
      expectNoOverflow(tester);
      await _png(tester, 'member-routes-ar-360$tag');
    });
  }

  testWidgets('chef de zone home fr 360: the map part', (tester) async {
    LeadApi(home: areaHome()).register();
    await pumpScreen(
      tester,
      const RepaintBoundary(
        key: _shot,
        child: LeadHomeScreen(initialPeriod: '2027-03'),
      ),
      locale: 'fr',
      user: areaManager(),
    );
    final map = find.byKey(const Key('commune-map'));
    await tester.scrollUntilVisible(
      map,
      400,
      scrollable: find
          .descendant(
            of: find.byKey(const Key('lead-home-list')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    expectNoOverflow(tester);
    expect(find.byKey(const Key('commune-marker-2801')), findsOneWidget);
    await _png(tester, 'chef-home-fr-360-map');
  });
}
