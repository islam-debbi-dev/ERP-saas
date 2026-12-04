import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/router/tab_badges.dart';
import 'package:orvynt_starter/features/delivery/ui/deliveries_screen.dart';
import 'package:orvynt_starter/features/today/ui/today_screen.dart';

import '../../helpers/pump_app.dart';
import '../delivery/livreur_groups_test.dart' as livreur_api;
import 'field_home_test.dart';

/// The phase 40g field screens drawn with the app's real font at 360 dp
/// wide, as phone screens (360 x 640) and full length (every part of the
/// page). With `HOME_SCREENS_OUT=<dir>` they are written as PNG files; the
/// overflow check runs either way.
final _out = Platform.environment['HOME_SCREENS_OUT'];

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

const _full = Size(360, 1900);

void main() {
  setUpAll(_loadFonts);
  tearDown(() {
    getIt.reset();
    TabBadges.reset();
  });

  for (final size in [phone360, _full]) {
    final tag = size == phone360 ? '' : '-full';

    testWidgets('vendeur home ar 360$tag', (tester) async {
      Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
        objectives: sample('vendeur.objectives'),
      ).register();
      await pumpScreen(
        tester,
        const RepaintBoundary(key: _shot, child: TodayScreen()),
        locale: 'ar',
        user: statsSeller(),
        size: size,
      );
      expectNoOverflow(tester);
      await _png(tester, 'vendeur-home-ar-360$tag');
    });

    testWidgets('pre-vendeur home fr 360$tag', (tester) async {
      Api(
        today: sample('prevendeur.today'),
        routes: prevendeurRoutes(),
        objectives: sample('vendeur.objectives'),
      ).register();
      await pumpScreen(
        tester,
        const RepaintBoundary(key: _shot, child: TodayScreen()),
        locale: 'fr',
        user: prevendeur(),
        size: size,
      );
      expectNoOverflow(tester);
      await _png(tester, 'prevendeur-home-fr-360$tag');
    });

    testWidgets('past day ar 360$tag', (tester) async {
      Api(
        today: sample('vendeur.today'),
        routes: sample('vendeur.routes'),
        objectives: sample('vendeur.objectives'),
      ).register();
      await pumpScreen(
        tester,
        const RepaintBoundary(key: _shot, child: TodayScreen()),
        locale: 'ar',
        user: statsSeller(),
        size: size,
      );
      await pickDate(tester, '2027-03-09');
      expectNoOverflow(tester);
      await _png(tester, 'past-day-ar-360$tag');
    });

    testWidgets('livreur groups fr 360$tag', (tester) async {
      livreur_api.registerApi();
      await pumpScreen(
        tester,
        const RepaintBoundary(
          key: _shot,
          child: DeliveriesScreen(tabPath: '/livreur/deliveries'),
        ),
        locale: 'fr',
        user: livreur(),
        size: size,
      );
      expectNoOverflow(tester);
      await _png(tester, 'livreur-groups-fr-360$tag');
    });
  }

  testWidgets('no objectif fr 360', (tester) async {
    Api(
      today: sample('vendeur.today'),
      routes: sample('vendeur.routes'),
      objectives: withoutObjectif(),
    ).register();
    await pumpScreen(
      tester,
      const RepaintBoundary(key: _shot, child: TodayScreen()),
      locale: 'fr',
      user: statsSeller(),
      size: _full,
    );
    expectNoOverflow(tester);
    await _png(tester, 'vendeur-no-objectif-fr-360-full');
  });
}
