import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/logo/debvora_logo.dart';
import 'package:orvynt_starter/core/design/design.dart';
import 'package:orvynt_starter/features/auth/ui/login_screen.dart';
import 'package:orvynt_starter/features/auth/ui/widgets/form_error_banner.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';

const _wrongPassword = {
  'code': 'INVALID_CREDENTIALS',
  'message': 'Invalid email or password',
};

const _sentence = {
  'ar': 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
  'fr': 'E-mail ou mot de passe incorrect.',
};

/// Answers only once [gate] completes.
class _SlowAdapter extends FakeAdapter {
  _SlowAdapter() : super((_) => const FakeReply(401, _wrongPassword));

  final gate = Completer<void>();

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final reply = super.fetch(options, requestStream, cancelFuture);
    await gate.future;
    return reply;
  }
}

final _identifier = find.byType(TextFormField).at(0);
final _password = find.byType(TextFormField).at(1);
final _button = find.byType(AppButton);

bool _enabled(WidgetTester tester) =>
    tester.widget<AppButton>(_button).onPressed != null;

Future<FakeAdapter> _pump(
  WidgetTester tester, {
  String locale = 'fr',
  Size size = const Size(360, 780),
  ThemeMode themeMode = ThemeMode.light,
  FakeAdapter? adapter,
}) async {
  adapter ??= FakeAdapter(
    (_) => FakeReply(401, jsonDecode(jsonEncode(_wrongPassword))),
  );
  await pumpScreen(
    tester,
    const LoginScreen(),
    locale: locale,
    size: size,
    themeMode: themeMode,
    session: signedOutSession(adapter),
  );
  return adapter;
}

Future<void> _fill(WidgetTester tester) async {
  await tester.enterText(_identifier, '0550000000');
  await tester.enterText(_password, 'secret123');
  await tester.pump();
}

void main() {
  for (final locale in ['ar', 'fr']) {
    for (final size in const [Size(360, 780), Size(393, 852)]) {
      for (final mode in [ThemeMode.light, ThemeMode.dark]) {
        testWidgets('renders: $locale ${size.width} ${mode.name}', (
          tester,
        ) async {
          await _pump(tester, locale: locale, size: size, themeMode: mode);

          expect(find.byType(DebvoraMark), findsOneWidget);
          expect(find.byType(TextFormField), findsNWidgets(2));
          expect(
            Directionality.of(tester.element(_button)),
            locale == 'ar' ? TextDirection.rtl : TextDirection.ltr,
          );
          // The row icon sits at the page's start, even for the LTR field.
          final icon = tester.getCenter(
            find.byIcon(Icons.person_outline_rounded),
          );
          expect(icon.dx > size.width / 2, locale == 'ar');
          expect(tester.getSize(_button).height, greaterThanOrEqualTo(52));
          expectNoOverflow(tester);
        });
      }
    }
  }

  testWidgets('the button needs both fields', (tester) async {
    await _pump(tester);
    expect(_enabled(tester), isFalse);

    await tester.enterText(_identifier, '0550000000');
    await tester.pump();
    expect(_enabled(tester), isFalse);

    await tester.enterText(_identifier, '');
    await tester.enterText(_password, 'secret123');
    await tester.pump();
    expect(_enabled(tester), isFalse);

    await _fill(tester);
    expect(_enabled(tester), isTrue);
  });

  for (final locale in ['ar', 'fr']) {
    testWidgets('a wrong password reads as a sentence in $locale', (
      tester,
    ) async {
      final adapter = await _pump(tester, locale: locale);
      await _fill(tester);
      await tester.tap(_button);
      await tester.pumpAndSettle();

      expect(adapter.sent.map((r) => r.path), ['/auth/login']);
      expect(find.text(_sentence[locale]!), findsOneWidget);
      expect(find.textContaining('INVALID_CREDENTIALS'), findsNothing);
      final banner = tester.getRect(find.byType(FormErrorBanner));
      expect(banner.top, greaterThan(tester.getRect(_password).bottom));
      expect(banner.bottom, lessThan(tester.getRect(_button).top));
      expectNoOverflow(tester);
    });
  }

  testWidgets('loading spins and a double tap sends one request', (
    tester,
  ) async {
    final adapter = _SlowAdapter();
    await _pump(tester, adapter: adapter);
    await _fill(tester);

    await tester.tap(_button);
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.byType(BrandLoader), findsOneWidget);
    await tester.tap(_button);
    await tester.pump(const Duration(milliseconds: 50));
    expect(adapter.sent, hasLength(1));

    adapter.gate.complete();
    await tester.pumpAndSettle();
    expect(find.byType(BrandLoader), findsNothing);
    expect(adapter.sent, hasLength(1));
  });

  testWidgets('next moves to the password, done submits', (tester) async {
    final adapter = await _pump(tester);
    await tester.showKeyboard(_identifier);
    await tester.testTextInput.receiveAction(TextInputAction.next);
    await tester.pump();
    final editable = find.descendant(
      of: _password,
      matching: find.byType(EditableText),
    );
    expect(tester.widget<EditableText>(editable).focusNode.hasFocus, isTrue);

    // Nothing is sent while the button is disabled.
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(adapter.sent, isEmpty);

    await _fill(tester);
    await tester.showKeyboard(_password);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle();
    expect(adapter.sent, hasLength(1));
  });

  testWidgets('the eye shows and hides the password', (tester) async {
    await _pump(tester);
    bool hidden() => tester
        .widget<EditableText>(
          find.descendant(of: _password, matching: find.byType(EditableText)),
        )
        .obscureText;
    final eye = find.byType(IconButton);
    expect(tester.getSize(eye), const Size(48, 48));
    expect(hidden(), isTrue);

    await tester.tap(find.byTooltip('Afficher le mot de passe'));
    await tester.pump();
    expect(hidden(), isFalse);

    await tester.tap(find.byTooltip('Masquer le mot de passe'));
    await tester.pump();
    expect(hidden(), isTrue);
  });

  for (final locale in ['ar', 'fr']) {
    for (final size in const [Size(360, 640), Size(360, 780)]) {
      for (final failed in [false, true]) {
        testWidgets(
          'the button stays above the keyboard: $locale ${size.height} '
          '${failed ? 'after an error' : 'first try'}',
          (tester) async {
            await _pump(tester, locale: locale, size: size);
            await _fill(tester);
            if (failed) {
              await tester.tap(_button);
              await tester.pumpAndSettle();
            }

            await tester.showKeyboard(_password);
            tester.view.viewInsets = const FakeViewPadding(bottom: 300);
            await tester.pumpAndSettle();

            expect(
              tester.getRect(_button).bottom,
              lessThanOrEqualTo(size.height - 300),
            );
            expect(tester.getRect(_password).top, greaterThanOrEqualTo(0));
            expectNoOverflow(tester);
          },
        );
      }
    }

    testWidgets('large text at 360 does not overflow: $locale', (tester) async {
      tester.platformDispatcher.textScaleFactorTestValue = 1.3;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await _pump(tester, locale: locale, size: const Size(360, 640));
      await _fill(tester);
      await tester.ensureVisible(_button);
      await tester.tap(_button);
      await tester.pumpAndSettle();
      expectNoOverflow(tester);
    });
  }

  testWidgets('an unreachable server shows an unknown version', (tester) async {
    await _pump(tester);
    expect(find.text('Version du serveur inconnue'), findsOneWidget);
    expect(find.byType(FormErrorBanner), findsNothing);
  });
}
