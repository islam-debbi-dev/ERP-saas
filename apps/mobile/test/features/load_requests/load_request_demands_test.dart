import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/connectivity_services.dart';
import 'package:orvynt_starter/core/helpers/money.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/features/load_requests/ui/request_decision_screen.dart';
import 'package:orvynt_starter/features/stock_transfers/ui/transfers_screen.dart';
import 'package:orvynt_starter/features/main_screen/ui/widgets/custom_bottom_navigation.dart';
import 'package:orvynt_starter/features/stock_transfers/ui/transfer_detail_screen.dart';
import 'package:orvynt_starter/features/stock_transfers/ui/transfer_widgets.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/pump_app.dart';
import 'load_request_demands_fixtures.dart';
import 'load_request_fixtures.dart';

Finder key(String k) => find.byKey(Key(k));
Finder row(String id) => find.byKey(ValueKey('request-$id'));
Finder line(String id) => find.byKey(ValueKey('line-$id'));
Finder inLine(String id, Finder f) =>
    find.descendant(of: line(id), matching: f);

Future<void> tap(WidgetTester tester, Finder f) async {
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Finder badge(String n) => find.descendant(
  of: find.byType(CustomBottomNavigation),
  matching: find.text(n),
);

final newLoad = find.byWidgetPredicate(
  (w) => w is FloatingActionButton && w.heroTag == 'new-load',
);

void main() {
  late Depot depot;

  setUp(() => depot = Depot());
  tearDown(() => getIt.reset());

  /// On the request screen of r1.
  Future<GoRouter> request(
    WidgetTester tester, {
    String locale = 'fr',
    ThemeMode theme = ThemeMode.light,
  }) async {
    final router = await pumpShell(tester, depot, locale: locale, theme: theme);
    await tap(tester, row('r1'));
    return router;
  }

  List<SentRequest> posts(String action) =>
      depot.api.of('/load-requests/r1/$action', 'POST');

  Future<void> accept(WidgetTester tester) async {
    await tap(tester, key('accept'));
    await tap(tester, key('confirm-accept'));
  }

  group('sections', () {
    for (final n in [0, 3, 12]) {
      testWidgets('number $n on the tab', (tester) async {
        depot.pending = [for (var i = 0; i < n; i++) requestRow('r$i')];
        await pumpShell(tester, depot);
        expect(badge('$n'), n == 0 ? findsNothing : findsOneWidget);
        // Demandes first only when something waits.
        expect(
          find.text('Aujourd\'hui'),
          n == 0 ? findsOneWidget : findsNothing,
        );
        expect(newLoad, n == 0 ? findsOneWidget : findsNothing);
        expectNoMoney(tester);
        expectNoOverflow(tester);
      });
    }

    testWidgets('switching keeps Chargements as before', (tester) async {
      await pumpShell(tester, depot);
      await tap(tester, key('section-loads'));
      expect(newLoad, findsOneWidget);
      expect(find.text('Aujourd\'hui'), findsOneWidget);
      expect(
        tester.getSize(find.byType(SegmentedButton<bool>)).height,
        greaterThanOrEqualTo(48),
      );
    });

    for (final (name, role, right, shown, path) in [
      (
        'supervisor with the right',
        Role.supervisor,
        true,
        true,
        '/supervisor/more/loads',
      ),
      (
        'supervisor without',
        Role.supervisor,
        false,
        false,
        '/supervisor/more/loads',
      ),
    ]) {
      testWidgets(name, (tester) async {
        final router = await pumpShell(
          tester,
          depot,
          user: keeper(
            role: role,
            permissions: right ? [Permission.stockTransfer] : [],
          ),
        );
        router.go(path);
        await tester.pumpAndSettle();
        expect(key('section-requests'), shown ? findsOneWidget : findsNothing);
      });
    }

    testWidgets('magasinier without the right: the screen of before', (
      tester,
    ) async {
      await pumpShell(tester, depot, user: keeper(permissions: const []));
      expect(find.byType(TransfersScreen), findsOneWidget);
      expect(find.byType(SegmentedButton<bool>), findsNothing);
      expect(newLoad, findsNothing);
      expect(depot.reads('/load-requests'), 0);
      expect(depot.reads('/load-requests/count'), 0);
    });

    for (final (role, tab) in [
      (Role.seller, '/seller/truck'),
      (Role.livreur, '/livreur/truck'),
    ]) {
      testWidgets('$role with STOCK_TRANSFER: the screen of before', (
        tester,
      ) async {
        final router = await pumpShell(tester, depot, user: keeper(role: role));
        router.go('$tab/loads');
        await tester.pumpAndSettle();
        expect(find.byType(TransfersScreen), findsOneWidget);
        expect(find.text('Aujourd\'hui'), findsWidgets);
        expect(newLoad, findsOneWidget);
        expect(find.byType(SegmentedButton<bool>), findsNothing);
        expect(depot.reads('/load-requests'), 0);
        expect(depot.reads('/load-requests/count'), 0);
        router.go('$tab/loads/requests/r1');
        await tester.pumpAndSettle();
        expect(find.byType(RequestDecisionScreen), findsNothing);
      });
    }
  });

  group('the number stays fresh', () {
    Future<void> minute(WidgetTester tester) async {
      await tester.pump(const Duration(seconds: 60));
      await tester.pumpAndSettle();
    }

    testWidgets('another tab; a page above, background, offline stop it', (
      tester,
    ) async {
      final router = await pumpShell(tester, depot);
      int reads() =>
          depot.reads('/load-requests/count') +
          depot.reads('/load-requests', 'PENDING');

      router.go('/storekeeper/trucks');
      await tester.pumpAndSettle();
      depot.pending = [requestRow('r1'), requestRow('r2')];
      await minute(tester);
      expect(badge('2'), findsOneWidget);

      router.go('/storekeeper/loads');
      await tester.pumpAndSettle();
      await tap(tester, row('r1'));
      var n = reads();
      await minute(tester);
      expect(reads(), n, reason: 'a page above');
      router.pop();
      await tester.pumpAndSettle();
      expect(reads(), greaterThan(n), reason: 'back: at once');

      final binding = tester.binding;
      binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      n = reads();
      await minute(tester);
      expect(reads(), n, reason: 'background');
      binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(reads(), greaterThan(n));

      final link = getIt<ConnectivityService>().isOffline as ValueNotifier;
      link.value = true;
      await tester.pumpAndSettle();
      n = reads();
      await minute(tester);
      expect(reads(), n, reason: 'offline');
      link.value = false;
      await tester.pumpAndSettle();
    });

    testWidgets('goes down after a decision; the new TR is in the day', (
      tester,
    ) async {
      depot.write = (_) {
        depot.decided(handledDetail('ACCEPTED'));
        return FakeReply(200, {'request': depot.detail, 'warnings': []});
      };
      await request(tester);
      final day = depot.reads('/stock-transfers');
      await accept(tester);
      expect(find.textContaining('Camion chargé'), findsOneWidget);
      expect(find.textContaining('TR-2026-000040'), findsWidgets);
      await tap(tester, key('open-transfer'));
      expect(find.byType(TransferDetailScreen), findsOneWidget);
      await tap(tester, find.byType(BackButton));
      await tap(tester, find.byType(BackButton));
      expect(badge('1'), findsNothing);
      expect(depot.reads('/stock-transfers'), greaterThan(day));
      await tap(tester, key('section-loads'));
      expect(
        find.descendant(
          of: find.byType(TransferTile),
          matching: find.textContaining('TR-2026-000040'),
        ),
        findsOneWidget,
      );
    });
  });

  group('list', () {
    testWidgets('pending oldest first, then handled, load more', (
      tester,
    ) async {
      depot
        ..pending = [
          requestRow('r1', name: 'Ali', age: const Duration(days: 2)),
          requestRow('r2', name: 'Samir', lines: 1),
        ]
        ..handled = [requestRow('h1', status: 'ACCEPTED')]
        ..nextHandled = 'c1';
      await pumpShell(tester, depot);
      expect(
        tester.getTopLeft(row('r1')).dy,
        lessThan(tester.getTopLeft(row('r2')).dy),
      );
      expect(find.textContaining('1 article'), findsOneWidget);
      expect(
        find.descendant(
          of: row('r2'),
          matching: find.textContaining('il y a 20 min'),
        ),
        findsOneWidget,
      );
      await tester.drag(find.byType(ListView).last, const Offset(0, -500));
      await tester.pumpAndSettle();
      expect(find.text('Chargée'), findsOneWidget);
      await tap(tester, key('load-more'));
      await tester.drag(find.byType(ListView).last, const Offset(0, -500));
      await tester.pumpAndSettle();
      expect(row('old'), findsOneWidget);
      expect(key('load-more'), findsNothing);
      expectNoMoney(tester);
      expectNoOverflow(tester);
    });

    testWidgets('empty', (tester) async {
      depot.pending = [];
      await pumpShell(tester, depot);
      await tap(tester, key('section-requests'));
      expect(find.text('Aucune demande en attente'), findsOneWidget);
      expect(find.text('Aucune demande traitée.'), findsOneWidget);
      expectNoOverflow(tester);
    });

    testWidgets('error, then stale data stays', (tester) async {
      depot
        ..pending = []
        ..listDown = true;
      await pumpShell(tester, depot);
      await tap(tester, key('section-requests'));
      depot
        ..listDown = false
        ..pending = [requestRow('r1')];
      await tap(tester, find.text('Réessayer'));
      expect(row('r1'), findsOneWidget);
      depot.listDown = true;
      await tester.fling(row('r1'), const Offset(0, 400), 1000);
      await tester.pumpAndSettle();
      expect(row('r1'), findsOneWidget);
      expect(find.textContaining('Pas à jour'), findsOneWidget);
    });
  });

  group('request', () {
    setUp(() {
      depot.write = (o) {
        final refused = o.path.endsWith('refuse');
        depot.decided(handledDetail(refused ? 'REFUSED' : 'ACCEPTED'));
        return FakeReply(
          200,
          refused ? depot.detail : {'request': depot.detail, 'warnings': []},
        );
      };
    });

    Map<String, Object?> sentQty(SentRequest r) => {
      for (final l in (r.body as Map)['lines'] as List)
        (l as Map)['productId'] as String: l['qty'],
    };

    testWidgets('accept unchanged: the body and the key', (tester) async {
      await request(tester);
      expect(find.textContaining('Demandé : '), findsWidgets);
      await tap(tester, key('accept'));
      expect(find.text('Charger le camion ?'), findsOneWidget);
      expect(find.textContaining('2 articles seront chargés'), findsOneWidget);
      expect(find.textContaining('Non chargé'), findsNothing);
      await tap(tester, key('confirm-accept'));
      final post = posts('accept').single;
      expect(post.headers['Idempotency-Key'], isNotNull);
      expect((post.body as Map)['version'], 1);
      expect(sentQty(post), {'a': '10.000', 'b': '5.000'});
      expect(key('accept'), findsNothing);
      expect(key('refuse'), findsNothing);
    });

    testWidgets('changed and one at 0', (tester) async {
      await request(tester);
      await tester.tap(inLine('a', find.byIcon(Icons.remove_rounded)));
      await tester.pumpAndSettle();
      await tap(tester, inLine('b', find.textContaining('5')).last);
      await tester.enterText(find.byType(TextField), '0');
      await tap(tester, find.byType(FilledButton).last);
      expect(inLine('b', find.text('Non chargé')), findsOneWidget);
      await tap(tester, key('accept'));
      expect(find.textContaining('1 article « Non chargé »'), findsOneWidget);
      await tap(tester, key('confirm-accept'));
      expect(sentQty(posts('accept').single), {'a': '9.000', 'b': '0.000'});
    });

    testWidgets('all at 0: no accept, a sentence', (tester) async {
      depot.detail = detailJson(lines: [detailLine('a', qty: '1.000')]);
      await request(tester);
      await tap(tester, inLine('a', find.byIcon(Icons.remove_rounded)));
      expect(find.textContaining('Toutes les quantités'), findsOneWidget);
      await tester.tap(key('accept'));
      await tester.pumpAndSettle();
      expect(find.text('Charger le camion ?'), findsNothing);
    });

    testWidgets('over the stock: warning and use the available', (
      tester,
    ) async {
      // 4 cartons and 4 pieces.
      depot.detail = detailJson(lines: [detailLine('a', available: '100.000')]);
      await request(tester);
      expect(find.text('Plus que le disponible'), findsOneWidget);
      await tap(tester, find.text('Mettre le disponible'));
      expect(find.text('Plus que le disponible'), findsNothing);
      await accept(tester);
      expect(sentQty(posts('accept').single), {'a': '4.000'});
    });

    testWidgets('negative stock warnings after accept', (tester) async {
      depot.write = (_) {
        depot.decided(handledDetail('ACCEPTED'));
        return FakeReply(200, {
          'request': depot.detail,
          'warnings': [
            {
              'productId': 'a',
              'warehouseId': 'd1',
              'available': '0.000',
              'after': '-48.000',
            },
          ],
        });
      };
      await request(tester);
      await accept(tester);
      expect(find.text('Stock négatif après le transfert'), findsOneWidget);
    });

    testWidgets('lost answer: locked, same key and body', (tester) async {
      var tries = 0;
      final ok = depot.write!;
      depot.write = (o) => ++tries == 1 ? lost : ok(o);
      await request(tester);
      await accept(tester);
      expect(find.textContaining('aucun risque de doublon'), findsOneWidget);
      expect(key('refuse'), findsNothing);
      await tap(tester, key('accept'));
      final sent = posts('accept');
      expect(sent[1].bytes, sent[0].bytes);
      expect(
        sent[1].headers['Idempotency-Key'],
        sent[0].headers['Idempotency-Key'],
      );
    });

    for (final reason in ['Plus de stock', '']) {
      testWidgets('refuse, reason "$reason"', (tester) async {
        await request(tester);
        await tap(tester, key('refuse'));
        expect(find.text('Le stock ne bouge pas.'), findsOneWidget);
        if (reason.isNotEmpty) {
          await tester.enterText(find.byType(TextField), reason);
        }
        await tap(tester, find.byType(FilledButton).last);
        final body = posts('refuse').single.body as Map;
        expect(body['reason'], reason.isEmpty ? null : reason);
        expect(find.text('Demande refusée'), findsOneWidget);
        expect(key('accept'), findsNothing);
      });
    }

    testWidgets('a lost refusal retries itself, without asking again', (
      tester,
    ) async {
      var tries = 0;
      final ok = depot.write!;
      depot.write = (o) => ++tries == 1 ? lost : ok(o);
      await request(tester);
      await tap(tester, key('refuse'));
      await tester.enterText(find.byType(TextField), 'Non');
      await tap(tester, find.byType(FilledButton).last);
      expect(key('accept'), findsNothing);
      await tap(tester, key('refuse'));
      final sent = posts('refuse');
      expect(sent[1].bytes, sent[0].bytes);
    });

    testWidgets('changed meanwhile: marked, typed quantities kept', (
      tester,
    ) async {
      depot.write = (_) {
        depot.detail = detailJson(
          version: 2,
          lines: [
            detailLine('a'),
            detailLine('c', qty: '2.000'),
          ],
        );
        return refused('LOAD_REQUEST_CHANGED');
      };
      await request(tester);
      await tap(tester, inLine('a', find.byIcon(Icons.remove_rounded)));
      await accept(tester);
      expect(find.text('La demande a été modifiée'), findsOneWidget);
      expect(find.textContaining('Article retiré : Product b'), findsOneWidget);
      expect(
        inLine('a', find.text(Qty.format(Decimal.fromInt(9)))),
        findsOneWidget,
      );
      // Read from the top: the banner is in view.
      await tester.scrollUntilVisible(
        line('c'),
        200,
        scrollable: find.byType(Scrollable).last,
      );
      expect(inLine('c', find.text('Nouvel article')), findsOneWidget);
      expectNoOverflow(tester);
    });

    testWidgets('changed quantity shows the old value', (tester) async {
      depot.write = (_) {
        depot.detail = detailJson(
          version: 2,
          lines: [detailLine('a', qty: '7.000')],
        );
        return refused('LOAD_REQUEST_CHANGED');
      };
      depot.detail = detailJson(lines: [detailLine('a')]);
      await request(tester);
      await accept(tester);
      expect(find.textContaining('Modifié : '), findsOneWidget);
    });

    testWidgets('not pending: final state, no buttons', (tester) async {
      depot.write = (_) {
        depot.decided(handledDetail('REFUSED', reason: 'Camion en panne'));
        return refused('LOAD_REQUEST_NOT_PENDING');
      };
      await request(tester);
      await accept(tester);
      expect(find.textContaining('déjà été traitée'), findsWidgets);
      expect(find.textContaining('Camion en panne'), findsOneWidget);
      expect(key('accept'), findsNothing);
      expect(key('refuse'), findsNothing);
      expectNoOverflow(tester);
    });

    testWidgets('stock short: the line is marked, the stock read again', (
      tester,
    ) async {
      depot.write = (_) => refused('STOCK_INSUFFICIENT', {'productId': 'a'});
      await request(tester);
      await tap(tester, inLine('a', find.byIcon(Icons.remove_rounded)));
      final before = depot.reads('/load-requests/r1');
      await accept(tester);
      expect(depot.reads('/load-requests/r1'), before + 1);
      expect(find.textContaining('Rien n’a été chargé'), findsOneWidget);
      expect(inLine('a', find.text('Stock insuffisant ici')), findsOneWidget);
      expect(inLine('a', find.textContaining('9')), findsWidgets);
    });

    testWidgets('server error: one button to check', (tester) async {
      depot.write = (_) => const FakeReply(500, {'code': 'INTERNAL_ERROR'});
      await request(tester);
      await accept(tester);
      expect(key('accept'), findsNothing);
      await tap(tester, find.text('Vérifier'));
      expect(key('accept'), findsOneWidget);
    });

    for (final status in ['ACCEPTED', 'REFUSED', 'CANCELLED']) {
      testWidgets('handled: $status is read only', (tester) async {
        depot.detail = handledDetail(status, loadedB: '0.000');
        await request(tester);
        expect(key('accept'), findsNothing);
        expect(find.byIcon(Icons.remove_rounded), findsNothing);
        expectNoMoney(tester);
        expectNoOverflow(tester);
      });
    }

    testWidgets('leaving with a changed quantity asks', (tester) async {
      await request(tester);
      await tap(tester, inLine('a', find.byIcon(Icons.remove_rounded)));
      await tap(tester, find.byType(BackButton));
      expect(find.text('Quitter sans enregistrer ?'), findsOneWidget);
      await tap(tester, find.text('Rester'));
      expect(line('a'), findsOneWidget);
    });

    testWidgets('leaving untouched does not ask', (tester) async {
      await request(tester);
      await tap(tester, find.byType(BackButton));
      expect(row('r1'), findsOneWidget);
    });

    for (final (locale, scale, theme) in [
      ('ar', 1.3, ThemeMode.light),
      ('fr', 1.0, ThemeMode.dark),
      ('ar', 1.0, ThemeMode.dark),
      ('fr', 1.3, ThemeMode.light),
    ]) {
      testWidgets('360 x 640 $locale x$scale ${theme.name}', (tester) async {
        tester.platformDispatcher.textScaleFactorTestValue = scale;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        depot.detail = detailJson(
          lines: [
            detailLine('a', available: '24.000'),
            detailLine('b'),
          ],
        );
        depot.handled = [requestRow('h1', status: 'REFUSED')];
        await pumpShell(tester, depot, locale: locale, theme: theme);
        expectNoOverflow(tester);
        expectNoMoney(tester);
        await tap(tester, row('r1'));
        expectNoOverflow(tester);
        expectNoMoney(tester);
        await tap(tester, key('accept'));
        expectNoOverflow(tester);
        await tap(
          tester,
          find
              .descendant(
                of: find.byType(AlertDialog),
                matching: find.byType(TextButton),
              )
              .first,
        );
        expect(find.byType(AlertDialog), findsNothing);
        await tap(tester, key('refuse'));
        expect(find.byType(AlertDialog), findsOneWidget);
        expectNoOverflow(tester);
      });
    }
  });
}
