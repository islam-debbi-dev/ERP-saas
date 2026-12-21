import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/config/app_version.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_error.dart';
import 'package:orvynt_starter/core/network/error_messages.dart';
import 'package:orvynt_starter/features/account/ui/account_screen.dart';
import 'package:orvynt_starter/features/account/ui/widgets/version_rows.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';

void main() {
  group('the profile screen shows the versions', () {
    tearDown(() => getIt.reset());

    for (final locale in ['ar', 'fr']) {
      testWidgets('app and server version in $locale', (tester) async {
        final adapter = FakeAdapter(
          (_) => const FakeReply(200, {
            'status': 'ok',
            'db': 'up',
            'version': '2026.12.20-abc1234',
          }),
        );
        getIt.registerSingleton<ApiClient>(
          ApiClient(
            dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
              ..httpClientAdapter = adapter,
          ),
        );
        await pumpScreen(
          tester,
          const AccountScreen(),
          locale: locale,
          size: const Size(360, 1200),
        );
        expect(adapter.sent.single.path, '/health');
        expect(find.textContaining(appVersion), findsOneWidget);
        expect(find.textContaining('2026.12.20-abc1234'), findsOneWidget);
        expectNoOverflow(tester);
      });
    }

    testWidgets('an unreachable server reads "inconnue"', (tester) async {
      await pumpScreen(
        tester,
        VersionRows(load: () async => null),
        locale: 'fr',
      );
      expect(
        find.text('Version de l\'application $appVersion'),
        findsOneWidget,
      );
      expect(find.text('Version du serveur inconnue'), findsOneWidget);
    });

    testWidgets('a failed request reads "inconnue" too', (tester) async {
      await pumpScreen(
        tester,
        VersionRows(load: () => Future<String?>.error(StateError('x'))),
        locale: 'fr',
      );
      expect(find.text('Version du serveur inconnue'), findsOneWidget);
    });
  });

  group('the date rule errors are translated', () {
    for (final code in [
      'BACKDATE_REASON_REQUIRED',
      'DOCUMENT_DATE_NOT_ALLOWED',
      'SALE_CANCEL_DAY_PASSED',
    ]) {
      for (final locale in ['ar', 'fr', 'en']) {
        testWidgets('$code in $locale', (tester) async {
          late String text;
          await pumpScreen(
            tester,
            Builder(
              builder: (context) {
                text = apiErrorText(
                  context,
                  ApiError(
                    kind: ApiErrorKind.server,
                    code: code,
                    message: 'raw api message',
                    statusCode: 422,
                  ),
                );
                return const Scaffold();
              },
            ),
            locale: locale,
          );
          expect(text, isNot('raw api message'));
          expect(text, isNot(startsWith('errors.')));
          expect(text.isNotEmpty, isTrue);
        });
      }
    }
  });
}
