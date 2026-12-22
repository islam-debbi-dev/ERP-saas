import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/widgets/money_doubt.dart';
import 'package:orvynt_starter/core/design/app_widgets.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/auth/ui/widgets/form_error_banner.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/core/network/idempotency_key.dart';
import 'package:orvynt_starter/features/clients/data/models/client.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/clients/ui/new_client_screen.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import '../money/money_screens.dart';

/// M-26: a new client is saved once when the answer is lost.

Object? popped;

/// Opens the form and remembers what it pops with.
Widget openForm() => Builder(
  builder: (context) => Scaffold(
    body: Center(
      child: TextButton(
        onPressed: () async {
          popped = await Navigator.of(context).push<Object?>(
            MaterialPageRoute<Object?>(builder: (_) => const NewClientScreen()),
          );
        },
        child: const Text('open'),
      ),
    ),
  ),
);

Future<void> open(WidgetTester tester) async {
  popped = null;
  await pumpScreen(tester, openForm(), locale: 'fr');
  await tester.tap(find.text('open'));
  await settle(tester);
}

Future<void> fill(WidgetTester tester, {String code = 'CL-9'}) async {
  final fields = find.byType(TextFormField);
  await tester.enterText(fields.at(0), code);
  await tester.enterText(fields.at(1), 'Superette');
  await tester.pump();
}

Future<void> save(WidgetTester tester) async {
  await tester.tap(find.text('Enregistrer'));
  await settle(tester);
}

/// Nothing under the form takes a tap.
bool formLocked(WidgetTester tester) {
  final guards = tester
      .widgetList<IgnorePointer>(
        find.ancestor(
          of: find.byType(TextFormField).first,
          matching: find.byType(IgnorePointer),
        ),
      )
      .where((w) => w.ignoring);
  return guards.isNotEmpty;
}

void main() {
  setUpMoneyScreens();

  testWidgets('lost answer: fields locked, retry sends the same key and body, '
      'one client', (tester) async {
    servers['/clients']!.lose.add(drop);
    await open(tester);
    await fill(tester);
    final wilaya = find.byKey(const Key('pick-wilaya'));
    expect(wilaya, findsOneWidget);

    await save(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);
    expect(
      find.textContaining('On ne sait pas encore si le client'),
      findsOneWidget,
    );
    expect(find.text('Réessayer'), findsOneWidget);
    expect(find.text('Enregistrer'), findsNothing);
    expect(formLocked(tester), isTrue, reason: 'text, places and switch');
    expect(
      find.ancestor(
        of: find.byType(SwitchListTile),
        matching: find.byWidgetPredicate(
          (w) => w is IgnorePointer && w.ignoring,
        ),
      ),
      findsWidgets,
    );

    // A tap on the locked switch changes nothing.
    await tester.tap(find.byType(SwitchListTile), warnIfMissed: false);
    await tester.pump();
    expect(
      tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
      isFalse,
    );

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.text('open'), findsOneWidget, reason: 'the form closed');
    expect(popped, isA<Client>());
    expect(servers['/clients']!.documents, 1);
    expectSameRequest('/clients', 2);
  });

  testWidgets('a clear refusal unlocks the form; the corrected body goes with '
      'the same key', (tester) async {
    servers['/clients']!.refuse.add(
      const FakeReply(409, {
        'code': 'CLIENT_CODE_ALREADY_USED',
        'message': 'code used',
      }),
    );
    await open(tester);
    await fill(tester);
    await save(tester);

    expect(find.text('Connexion coupée'), findsNothing);
    expect(find.text('Enregistrer'), findsOneWidget);
    expect(formLocked(tester), isFalse);
    expect(servers['/clients']!.documents, 0);

    await tester.enterText(find.byType(TextFormField).at(0), 'CL-10');
    await save(tester);
    expect(popped, isA<Client>());
    final sent = posts('/clients');
    expect(sent, hasLength(2));
    expect(
      sent.last.headers[IdempotencyKey.header],
      sent.first.headers[IdempotencyKey.header],
    );
    expect((sent.last.body! as Map)['code'], 'CL-10');
    expect((sent.first.body! as Map)['code'], 'CL-9');
    expect(servers['/clients']!.documents, 1);
  });

  testWidgets('"check": look in the clients list first, no retry', (
    tester,
  ) async {
    servers['/clients']!.lose.add(
      const FakeReply(409, {
        'code': 'IDEMPOTENCY_KEY_REUSED',
        'message': 'other body',
      }),
    );
    await open(tester);
    await fill(tester);
    await save(tester);

    expect(find.text('À vérifier'), findsOneWidget);
    expect(find.textContaining('liste des clients'), findsOneWidget);
    expect(find.text('Réessayer'), findsNothing);
    expect(find.text('Enregistrer'), findsNothing);
    expect(find.text('Fermer'), findsOneWidget);
    expect(formLocked(tester), isTrue);
  });

  testWidgets('a refusal is in view above the button on 320 x 568', (
    tester,
  ) async {
    servers['/clients']!.refuse.add(
      const FakeReply(409, {
        'code': 'CLIENT_CODE_ALREADY_USED',
        'message': 'Ce code client est déjà utilisé.',
      }),
    );
    await pumpScreen(
      tester,
      openForm(),
      locale: 'fr',
      size: const Size(320, 568),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await fill(tester);
    // Scrolled to the bottom: the top of the form is out of view.
    await tester.drag(
      find.byType(SingleChildScrollView).first,
      const Offset(0, -2000),
    );
    await tester.pumpAndSettle();
    await save(tester);

    final banner = find.byType(FormErrorBanner);
    expect(banner, findsOneWidget);
    final rect = tester.getRect(banner);
    final button = tester.getRect(
      find.descendant(
        of: find.byType(MoneyBottomArea),
        matching: find.byType(AppButton),
      ),
    );
    expect(rect.top, greaterThanOrEqualTo(0));
    expect(rect.bottom, lessThanOrEqualTo(button.top + 0.01));
    expect(
      find.descendant(
        of: find.byType(MoneyBottomArea),
        matching: find.byType(FormErrorBanner),
      ),
      findsOneWidget,
    );
  });

  group('Back', () {
    testWidgets('empty form: closes at once', (tester) async {
      await open(tester);
      await systemBack(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('open'), findsOneWidget);
    });

    testWidgets('filled form: asks first, staying keeps it', (tester) async {
      await open(tester);
      await fill(tester);
      await systemBack(tester);
      expect(find.text('Quitter sans enregistrer ?'), findsOneWidget);
      expect(
        find.textContaining("Le client n'est pas enregistré"),
        findsOneWidget,
      );
      await tester.tap(find.byKey(const Key('stay-unsaved')));
      await tester.pumpAndSettle();
      expect(find.byType(TextFormField), findsWidgets);

      await systemBack(tester);
      await tester.tap(find.byKey(const Key('leave-unsaved')));
      await tester.pumpAndSettle();
      expect(find.text('open'), findsOneWidget);
      expect(posts('/clients'), isEmpty);
    });

    testWidgets('in doubt: asks, staying retries the same request', (
      tester,
    ) async {
      servers['/clients']!.lose.add(drop);
      await open(tester);
      await fill(tester);
      await save(tester);

      await systemBack(tester);
      expect(find.text('Quitter maintenant ?'), findsOneWidget);
      await tester.tap(find.text('Rester et réessayer'));
      await settle(tester);
      expect(popped, isA<Client>());
      expect(servers['/clients']!.documents, 1);
      expectSameRequest('/clients', 2);
    });

    testWidgets('a successful save closes with no question', (tester) async {
      await open(tester);
      await fill(tester);
      await save(tester);
      expect(find.byType(AlertDialog), findsNothing);
      expect(popped, isA<Client>());
      expect(find.text('open'), findsOneWidget);
    });
  });

  test('the repository sends the Idempotency-Key and the body', () async {
    final adapter = FakeAdapter((_) => FakeReply(201, clientJson()));
    final repo = ClientsRepository(
      ApiClient(
        dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
          ..httpClientAdapter = adapter,
      ),
    );
    final key = IdempotencyKey();
    final result = await repo.create(
      key,
      const NewClient(code: ' CL-1 ', name: 'Superette').toJson(),
    );
    expect(result, isA<Success<Client>>());
    final sent = adapter.sent.single;
    expect(sent.method, 'POST');
    expect(sent.path, '/clients');
    expect(sent.headers[IdempotencyKey.header], key.value);
    expect((sent.body! as Map)['code'], 'CL-1');
  });
}
