// Screenshots of the auth screens, not part of the normal test run:
// SHOTS_DIR=<folder> flutter test tool/auth_shots_test.dart
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/logo/debvora_logo.dart';
import 'package:orvynt_starter/core/design/design.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/session/session_state.dart';
import 'package:orvynt_starter/features/auth/ui/change_password_screen.dart';
import 'package:orvynt_starter/features/auth/ui/login_screen.dart';
import 'package:orvynt_starter/features/auth/ui/refused_screen.dart';

import '../test/helpers/fake_adapter.dart';
import '../test/helpers/pump_app.dart';

Future<void> _font(String family, List<String> paths) async {
  final loader = FontLoader(family);
  for (final path in paths) {
    loader.addFont(
      File(path).readAsBytes().then((b) => ByteData.sublistView(b)),
    );
  }
  await loader.load();
}

FakeReply _reply(RequestOptions options) => options.path == '/health'
    ? const FakeReply(200, {'version': '2026.12.20-abc1234'})
    : const FakeReply(401, {
        'code': 'INVALID_CREDENTIALS',
        'message': 'Invalid email or password',
      });

void main() {
  final dir = Platform.environment['SHOTS_DIR'];

  setUpAll(() async {
    final flutter = Platform.environment['FLUTTER_ROOT']!;
    await _font('Almarai', [
      for (final w in ['Light', 'Regular', 'Bold', 'ExtraBold'])
        'fonts/Almarai-$w.ttf',
    ]);
    await _font('MaterialIcons', [
      '$flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
    ]);
    dotenv.testLoad(fileInput: 'DASHBOARD_URL=https://app.example.test');
    getIt.registerSingleton<ApiClient>(
      ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = FakeAdapter(_reply),
      ),
    );
  });

  Future<void> shot(WidgetTester tester, String name) async {
    await tester.runAsync(
      () => vg.loadPicture(const SvgAssetLoader(DebvoraMark.asset), null),
    );
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      final image = await captureImage(
        tester.element(find.byType(MaterialApp)),
      );
      final png = await image.toByteData(format: ui.ImageByteFormat.png);
      File('$dir/$name.png')
        ..createSync(recursive: true)
        ..writeAsBytesSync(png!.buffer.asUint8List());
    });
  }

  final screens = <String, Widget>{
    'login': const LoginScreen(),
    'password': const ChangePasswordScreen(),
    'password-forced': const ChangePasswordScreen(forced: true),
    'refused-office': const RefusedScreen(refusal: Refusal.officeRole),
    'refused-plan': const RefusedScreen(refusal: Refusal.noMobileApp),
  };

  for (final locale in ['ar', 'fr']) {
    for (final mode in [ThemeMode.light, ThemeMode.dark]) {
      for (final MapEntry(key: name, value: screen) in screens.entries) {
        testWidgets('$name $locale ${mode.name}', (tester) async {
          final id = '$locale-${mode.name}';
          await pumpScreen(
            tester,
            screen,
            locale: locale,
            themeMode: mode,
            size: const Size(393, 852),
            session: signedOutSession(FakeAdapter(_reply)),
          );
          if (name != 'login') return shot(tester, '$name-$id');

          await shot(tester, 'login-empty-$id');
          await tester.enterText(
            find.byType(TextFormField).at(0),
            '0550 12 34 56',
          );
          await tester.enterText(find.byType(TextFormField).at(1), 'secret123');
          await shot(tester, 'login-filled-$id');
          await tester.tap(find.byType(AppButton));
          await tester.pumpAndSettle();
          await shot(tester, 'login-error-$id');
        }, skip: dir == null);
      }
    }
  }
}
