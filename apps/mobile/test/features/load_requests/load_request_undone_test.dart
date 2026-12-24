import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/features/load_requests/logic/my_load_requests_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/widgets/qty_stepper.dart';

import '../../helpers/eventually.dart';
import '../../helpers/fake_adapter.dart';
import 'load_request_demands_fixtures.dart';
import 'load_request_fixtures.dart';

Json accepted(
  String transfer, {
  String id = 'r1',
  Duration age = const Duration(minutes: 5),
}) => {
  ...itemJson(
    id,
    status: 'ACCEPTED',
    decidedAt: DateTime.now().toUtc().subtract(age).toIso8601String(),
  ),
  'transfer': {'id': 't-$id', 'number': 'TR-1', 'status': transfer},
};

/// Whether the two signs of a stepper look active.
(bool, bool) signs(WidgetTester tester, Finder stepper) {
  bool of(IconData icon) =>
      tester
          .widget<Icon>(
            find.descendant(of: stepper, matching: find.byIcon(icon)).first,
          )
          .color!
          .a ==
      1;
  return (of(Icons.remove_rounded), of(Icons.add_rounded));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('a chargement cancelled after acceptance', () {
    late Json answer;
    late FakeApi api;
    late List<DateTime> days;
    late int moved;
    late MyLoadRequestsCubit cubit;

    MyLoadRequestsCubit build() => MyLoadRequestsCubit(
      api.repo,
      TestSession(person()),
      offline: ValueNotifier(false),
      dayAsOf: (t) async => days.add(t),
      truckMoved: () => moved++,
    );
    int reads() => api.of('/load-requests/mine').length;

    setUp(() {
      answer = mineJson(recent: [accepted('VALIDATED')]);
      api = FakeApi((_) => FakeReply(200, answer));
      days = [];
      moved = 0;
    });
    tearDown(() async {
      cubit.visible(false);
      await cubit.close();
    });

    test('the screen and the day are read again, once', () async {
      cubit = build();
      await eventually(() => cubit.state.mine != null);
      expect((cubit.state.truckVersion, moved, days.length), (1, 0, 1));

      answer = mineJson(recent: [accepted('CANCELLED')]);
      await cubit.refresh();
      expect((cubit.state.truckVersion, moved, days.length), (2, 1, 1));
      await cubit.refresh();
      expect((cubit.state.truckVersion, moved), (2, 1), reason: 'known');
    });

    test('accepted and cancelled between two reads', () async {
      answer = mineJson(pending: itemJson('r1'));
      cubit = build();
      await eventually(() => cubit.state.mine != null);
      answer = mineJson(recent: [accepted('CANCELLED')]);
      await cubit.refresh();
      expect((cubit.state.truckVersion, moved), (1, 1));
    });

    test('already cancelled at the first read: nothing new', () async {
      answer = mineJson(recent: [accepted('CANCELLED')]);
      cubit = build();
      await eventually(() => cubit.state.mine != null);
      await cubit.refresh();
      expect(moved, 0);
    });

    testWidgets('seen with the screen left open, then no more reads', (
      tester,
    ) async {
      Future<void> minute() async {
        await tester.pump(const Duration(seconds: 60));
        await tester.pumpAndSettle();
      }

      cubit = build()..visible(true);
      await tester.pumpAndSettle();
      expect(reads(), 1);
      answer = mineJson(recent: [accepted('CANCELLED')]);
      await minute();
      expect((reads(), moved), (2, 1));
      await minute();
      expect(reads(), 2);
      cubit.visible(false);
    });

    testWidgets('an acceptance older than a day is not watched', (
      tester,
    ) async {
      answer = mineJson(
        recent: [accepted('VALIDATED', age: const Duration(hours: 25))],
      );
      cubit = build()..visible(true);
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 60));
      await tester.pumpAndSettle();
      expect(reads(), 1);
      cubit.visible(false);
    });
  });

  group('stepper', () {
    testWidgets('off: both signs are pale and do nothing', (tester) async {
      Future<void> show(VoidCallback? less, VoidCallback? more) =>
          tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: QtyStepper(
                  label: '2',
                  onDecrement: less,
                  onIncrement: more,
                ),
              ),
            ),
          );
      await show(null, null);
      expect(signs(tester, find.byType(QtyStepper)), (false, false));
      await tester.tap(find.byIcon(Icons.remove_rounded));

      // A sale screen always gives both or only the first.
      var less = 0;
      await show(() => less++, null);
      expect(signs(tester, find.byType(QtyStepper)), (true, false));
      await tester.tap(find.byIcon(Icons.remove_rounded));
      expect(less, 1);
    });

    testWidgets('a request locked by a lost answer', (tester) async {
      addTearDown(getIt.reset);
      final depot = Depot()..write = (_) => lost;
      await pumpShell(tester, depot);
      Future<void> tap(Finder f) async {
        await tester.ensureVisible(f);
        await tester.pumpAndSettle();
        await tester.tap(f);
        await tester.pumpAndSettle();
      }

      await tap(find.byKey(const ValueKey('request-r1')));
      final stepper = find.byType(QtyStepper).first;
      expect(signs(tester, stepper), (true, true));
      await tap(find.byKey(const Key('accept')));
      await tap(find.byKey(const Key('confirm-accept')));
      await tester.ensureVisible(stepper);
      expect(signs(tester, stepper), (false, false));
    });
  });
}
