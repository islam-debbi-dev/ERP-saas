import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/localization/app_localizations.dart';
import 'package:orvynt_starter/core/theme/app_theme_dark.dart';
import 'package:orvynt_starter/core/theme/app_theme_light.dart';
import 'package:orvynt_starter/features/app_update/data/app_update_store.dart';
import 'package:orvynt_starter/features/app_update/logic/app_update_cubit.dart';
import 'package:orvynt_starter/features/app_update/ui/app_update_gate.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/pump_app.dart';
import 'fake_update_api.dart';

void main() {
  late List<Uri> opened;
  late List<MethodCall> platform;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    opened = [];
    platform = [];
  });

  /// The gate over a router-like app, as `_appBuilder` places it.
  Future<AppUpdateCubit> pump(
    WidgetTester tester,
    Map<String, Object?> body, {
    String locale = 'fr',
    bool dark = false,
    bool launches = true,
  }) async {
    rootBundle.clear();
    tester.view.physicalSize = phone360;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        platform.add(call);
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    final cubit = AppUpdateCubit(
      FakeUpdateApi(body).repository,
      AppUpdateStore(),
      currentVersion: '1.1.0',
    );
    addTearDown(cubit.close);
    await tester.pumpWidget(
      MaterialApp(
        theme: dark ? appThemeDark : appThemeLight,
        locale: Locale(locale),
        supportedLocales: const [Locale('ar'), Locale('fr'), Locale('en')],
        localizationsDelegates: const [
          AppLocalizationsDelegate(),
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.3)),
          child: AppUpdateGate(
            cubit: cubit,
            openDownload: (url) async {
              if (!launches) throw PlatformException(code: 'no_browser');
              opened.add(url);
              return true;
            },
            child: child!,
          ),
        ),
        home: const _Basket(),
      ),
    );
    for (var i = 0; i < 10; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
    }
    await tester.pumpAndSettle();
    return cubit;
  }

  bool exited() => platform.any((c) => c.method == 'SystemNavigator.pop');

  Future<void> gesture(WidgetTester tester, String method, [Object? args]) =>
      tester.binding.defaultBinaryMessenger.handlePlatformMessage(
        SystemChannels.backGesture.name,
        SystemChannels.backGesture.codec.encodeMethodCall(
          MethodCall(method, args),
        ),
        (_) {},
      );

  testWidgets('required: the button opens the URL', (tester) async {
    await pump(tester, answer(min: '1.2.0'));
    expect(find.text('Mise à jour obligatoire'), findsOneWidget);
    expect(find.text(apkUrl), findsOneWidget);
    await tester.tap(find.text('Télécharger'));
    await tester.pumpAndSettle();
    expect(opened, [Uri.parse(apkUrl)]);
    // Still there: only the new version removes it.
    expect(find.text('Mise à jour obligatoire'), findsOneWidget);
    expectNoOverflow(tester);
  });

  testWidgets('required: back leaves the app, the page under it stays', (
    tester,
  ) async {
    await pump(tester, answer(min: '1.2.0'));
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Mise à jour obligatoire'), findsOneWidget);
    expect(exited(), isTrue);
  });

  testWidgets('required: the content under it cannot be used', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(tester, answer(min: '1.2.0'));
    await tester.tapAt(const Offset(20, 20));
    await tester.pump();
    expect(find.text('0'), findsOneWidget);
    expect(find.semantics.byLabel('add'), findsNothing);
    expect(find.semantics.byLabel('Mise à jour obligatoire'), findsOne);
    final context = tester.element(find.text('add'));
    expect(Focus.of(context).canRequestFocus, isFalse);
    handle.dispose();
  });

  testWidgets('the child keeps its state when the overlay comes and goes', (
    tester,
  ) async {
    final cubit = await pump(tester, answer(latest: '1.1.0'));
    await tester.tap(find.text('add'));
    await tester.pump();
    expect(find.text('1'), findsOneWidget);

    SharedPreferences.setMockInitialValues({
      'app_update.attempted_at': DateTime.now().millisecondsSinceEpoch,
      'app_update.answer':
          '{"latest":"1.2.0","minSupported":null,"apkUrl":"$apkUrl"}',
    });
    await tester.runAsync(cubit.check);
    await tester.pumpAndSettle();
    expect(find.text('Nouvelle version disponible'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);

    await tester.tap(find.text('Plus tard'));
    await tester.pumpAndSettle();
    expect(find.text('Nouvelle version disponible'), findsNothing);
    expect(find.text('1'), findsOneWidget);
  });

  testWidgets('optional: download opens the URL and closes', (tester) async {
    await pump(tester, answer(notes: 'Corrections'));
    expect(find.text('Corrections'), findsOneWidget);
    await tester.tap(find.text('Télécharger'));
    await tester.pumpAndSettle();
    expect(opened, [Uri.parse(apkUrl)]);
    expect(find.text('Nouvelle version disponible'), findsNothing);
  });

  testWidgets('optional: a launch failure is caught and shows the link', (
    tester,
  ) async {
    await pump(tester, answer(), launches: false);
    await tester.tap(find.text('Télécharger'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.text('Nouvelle version disponible'), findsOneWidget);
    expect(find.text(apkUrl), findsOneWidget);
  });

  testWidgets('optional: a tap on the barrier dismisses', (tester) async {
    await pump(tester, answer());
    await tester.tapAt(const Offset(5, 5));
    await tester.pumpAndSettle();
    expect(find.text('Nouvelle version disponible'), findsNothing);
    expect(find.text('0'), findsOneWidget);
  });

  testWidgets('optional: back dismisses without leaving', (tester) async {
    await pump(tester, answer());
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('Nouvelle version disponible'), findsNothing);
    expect(exited(), isFalse);
  });

  testWidgets('predictive back dismisses, the page under it stays', (
    tester,
  ) async {
    await pump(tester, answer());
    await gesture(tester, 'startBackGesture', {
      'touchOffset': <double>[5, 300],
      'progress': 0.0,
      'swipeEdge': 0,
    });
    await gesture(tester, 'commitBackGesture');
    await tester.pumpAndSettle();
    expect(find.text('Nouvelle version disponible'), findsNothing);
    expect(find.text('add'), findsOneWidget);
  });

  testWidgets('checks again on resume', (tester) async {
    final cubit = await pump(tester, answer(latest: '1.1.0'));
    SharedPreferences.setMockInitialValues({});
    final api = AppUpdateStore();
    expect(await api.lastAttempt(), isNull);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 50)),
    );
    await tester.pumpAndSettle();
    expect(await api.lastAttempt(), isNotNull);
    expect(cubit.isClosed, isFalse);
  });

  for (final dark in [false, true]) {
    final theme = dark ? 'dark' : 'light';
    testWidgets('ar, 360 px, text 1.3, $theme: required fits', (tester) async {
      await pump(
        tester,
        answer(min: '1.2.0'),
        locale: 'ar',
        dark: dark,
      );
      expect(find.text('التحديث إلزامي'), findsOneWidget);
      expectNoOverflow(tester);
    });

    testWidgets('ar, 360 px, text 1.3, $theme: long notes fit', (tester) async {
      await pump(
        tester,
        answer(notes: 'تحسينات في المبيعات والمخزون. ' * 16),
        locale: 'ar',
        dark: dark,
      );
      expect(find.text('نسخة جديدة متوفرة'), findsOneWidget);
      expect(find.text('لاحقًا').hitTestable(), findsOneWidget);
      expectNoOverflow(tester);
    });
  }
}

/// Stands for an open basket: its count is lost if the gate rebuilds it.
class _Basket extends StatefulWidget {
  const _Basket();

  @override
  State<_Basket> createState() => _BasketState();
}

class _BasketState extends State<_Basket> {
  int _lines = 0;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Column(
      children: [
        TextButton(
          onPressed: () => setState(() => _lines++),
          child: const Text('add'),
        ),
        Text('$_lines'),
      ],
    ),
  );
}
