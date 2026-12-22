import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/design/design.dart';
import 'package:orvynt_starter/features/auth/ui/change_password_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';

final _fields = find.byType(TextFormField);
final _button = find.byType(AppButton);

bool _enabled(WidgetTester tester) =>
    tester.widget<AppButton>(_button).onPressed != null;

Future<FakeAdapter> _pump(
  WidgetTester tester, {
  bool forced = false,
  Size size = const Size(360, 780),
  String locale = 'fr',
  FakeReply reply = const FakeReply(204),
}) async {
  final adapter = FakeAdapter((_) => reply);
  await pumpScreen(
    tester,
    ChangePasswordScreen(forced: forced),
    locale: locale,
    size: size,
    session: signedOutSession(adapter),
  );
  return adapter;
}

Future<void> _fill(WidgetTester tester, String next, String confirm) async {
  await tester.enterText(_fields.at(0), 'old-password');
  await tester.enterText(_fields.at(1), next);
  await tester.enterText(_fields.at(2), confirm);
  await tester.pump();
  await tester.tap(_button);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('the button needs the three fields', (tester) async {
    await _pump(tester);
    expect(_enabled(tester), isFalse);
    await tester.enterText(_fields.at(0), 'old-password');
    await tester.enterText(_fields.at(1), 'new-password');
    await tester.pump();
    expect(_enabled(tester), isFalse);
    await tester.enterText(_fields.at(2), 'new-password');
    await tester.pump();
    expect(_enabled(tester), isTrue);
  });

  testWidgets('a mismatch is refused on the phone', (tester) async {
    final adapter = await _pump(tester);
    await _fill(tester, 'new-password', 'new-passwore');
    expect(
      find.text('Les deux mots de passe ne correspondent pas.'),
      findsOneWidget,
    );
    expect(adapter.sent, isEmpty);
    expectNoOverflow(tester);
  });

  testWidgets('a short password is refused on the phone', (tester) async {
    final adapter = await _pump(tester);
    await _fill(tester, 'short', 'short');
    expect(find.text('Au moins 8 caractères.'), findsOneWidget);
    expect(adapter.sent, isEmpty);
    expectNoOverflow(tester);
  });

  testWidgets('forced: logout, no back button', (tester) async {
    await _pump(tester, forced: true);
    expect(find.widgetWithText(TextButton, 'Se déconnecter'), findsOneWidget);
    expect(find.byType(AppBar), findsNothing);
  });

  testWidgets('voluntary: no logout', (tester) async {
    await _pump(tester);
    expect(find.byType(TextButton), findsNothing);
    expect(find.byType(AppBar), findsOneWidget);
  });

  testWidgets('next walks the three fields, not the eye buttons', (
    tester,
  ) async {
    await _pump(tester);
    await tester.showKeyboard(_fields.at(0));
    for (final i in [1, 2]) {
      await tester.testTextInput.receiveAction(TextInputAction.next);
      await tester.pump();
      final editable = find.descendant(
        of: _fields.at(i),
        matching: find.byType(EditableText),
      );
      expect(tester.widget<EditableText>(editable).focusNode.hasFocus, isTrue);
    }
  });

  for (final size in const [Size(360, 640), Size(360, 780)]) {
    testWidgets('the button stays above the keyboard at ${size.height}', (
      tester,
    ) async {
      await _pump(tester, size: size);
      // The last field: the one that submits.
      await tester.showKeyboard(_fields.at(2));
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      await tester.pumpAndSettle();
      expect(
        tester.getRect(_button).bottom,
        lessThanOrEqualTo(size.height - 300),
      );
      expectNoOverflow(tester);
    });
  }
  for (final (locale, text) in [
    ('fr', 'Mot de passe actuel incorrect.'),
    ('ar', 'كلمة المرور الحالية غير صحيحة.'),
    ('en', 'The current password is wrong.'),
  ]) {
    testWidgets('[$locale] a wrong current password says so', (tester) async {
      await _pump(
        tester,
        locale: locale,
        reply: const FakeReply(401, {
          'code': 'INVALID_CREDENTIALS',
          'message': 'Current password is wrong',
        }),
      );
      await _fill(tester, 'new-password', 'new-password');
      expect(find.text(text), findsOneWidget);
      expectNoOverflow(tester);
    });
  }

  testWidgets('another refusal keeps its own text', (tester) async {
    await _pump(
      tester,
      reply: const FakeReply(429, {'code': 'RATE_LIMITED', 'message': 'slow'}),
    );
    await _fill(tester, 'new-password', 'new-password');
    expect(find.text('Mot de passe actuel incorrect.'), findsNothing);
    expectNoOverflow(tester);
  });
}
