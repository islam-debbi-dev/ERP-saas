import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/leads/ui/member_targets_screen.dart';
import 'package:orvynt_starter/features/leads/ui/route_day_edit_screen.dart';
import 'package:orvynt_starter/features/leads/ui/zone_move_screen.dart';

import '../../helpers/pump_app.dart';
import 'actions_api.dart';
import 'lead_api.dart';

/// The phase 40g task 05 action screens drawn with the app's real font at
/// 360 dp wide. With `ACTION_SCREENS_OUT=<dir>` they are written as PNG
/// files; the overflow check runs either way.
final _out = Platform.environment['ACTION_SCREENS_OUT'];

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

  final lead = supervisor(
    permissions: const [Permission.targetsView, Permission.targetsEdit],
    features: const [
      Feature.mobileApp,
      Feature.tournees,
      Feature.salesForce,
      Feature.incentives,
    ],
  );

  Map<String, dynamic> grid() {
    final g = leadSample('superviseur.targets');
    g['received'] = {
      'total': {'caisses': '40.000', 'da': '100000.00', 'nbBl': '30'},
    };
    g['remaining'] = {
      'total': {'caisses': '18.000', 'da': '71440.00', 'nbBl': '22'},
    };
    return g;
  }

  for (final size in [phone360, const Size(360, 1800)]) {
    final tag = size == phone360 ? '' : '-full';

    testWidgets('targets ar 360$tag', (tester) async {
      ActionsApi(targets: grid()).register();
      await pumpScreen(
        tester,
        const RepaintBoundary(
          key: _shot,
          child: MemberTargetsScreen(userId: actSeller, period: '2027-03'),
        ),
        locale: 'ar',
        user: lead,
        size: size,
      );
      await _settle(tester);
      if (size != phone360) {
        await tester.tap(
          find.byKey(
            const Key('toggle-c:c1a1d31c-7af2-4ca5-830c-00f5a330443f'),
          ),
        );
        await _settle(tester);
      }
      expectNoOverflow(tester);
      await _png(tester, 'targets-ar-360$tag');
    });

    testWidgets('zone move fr 360$tag', (tester) async {
      ActionsApi().register();
      await pumpScreen(
        tester,
        const RepaintBoundary(
          key: _shot,
          child: ZoneMoveScreen(userId: actSeller, name: 'SELLER 005'),
        ),
        locale: 'fr',
        user: lead,
        size: size,
      );
      await _settle(tester);
      await tester.tap(find.byKey(const Key('zone-$zoneMsila')));
      await _settle(tester);
      expectNoOverflow(tester);
      await _png(tester, 'zone-move-fr-360$tag');
    });
  }

  testWidgets('route day ar 360', (tester) async {
    ActionsApi().register();
    await pumpScreen(
      tester,
      const RepaintBoundary(
        key: _shot,
        child: RouteDayEditScreen(routeId: actRoute, date: actDay),
      ),
      locale: 'ar',
      user: lead,
    );
    await _settle(tester);
    expectNoOverflow(tester);
    await _png(tester, 'route-day-ar-360');
  });
}
