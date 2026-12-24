import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/load_requests/data/load_request_models.dart';
import 'package:orvynt_starter/features/load_requests/logic/my_load_requests_cubit.dart';

import '../../helpers/eventually.dart';
import '../../helpers/fake_adapter.dart';
import 'load_request_fixtures.dart';

LoadRequestMine mine({Json? pending, List<Json> recent = const []}) =>
    LoadRequestMine.fromJson(mineJson(pending: pending, recent: recent));

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('latestResult', () {
    // Decided on the 20th at 23:30 in Algiers (UTC+1).
    final accepted = itemJson(
      'r1',
      status: 'ACCEPTED',
      decidedAt: '2026-12-20T22:30:00.000Z',
    );
    String? at(String now, {Json? pending, List<Json>? recent}) => latestResult(
      mine(pending: pending, recent: recent ?? [accepted]),
      DateTime.parse(now),
    )?.id;

    test('same day and the next day until midnight in Algiers', () {
      expect(at('2026-12-20T22:40:00Z'), 'r1');
      expect(at('2026-12-21T22:59:00Z'), 'r1');
      expect(at('2026-12-21T23:00:00Z'), isNull);
    });

    test('a request sent since ends it, even cancelled', () {
      final cancelled = itemJson(
        'r2',
        status: 'CANCELLED',
        createdAt: '2026-12-21T07:00:00.000Z',
      );
      expect(at('2026-12-21T08:00:00Z', recent: [cancelled, accepted]), isNull);
      expect(
        at(
          '2026-12-21T08:00:00Z',
          pending: itemJson('r3', createdAt: '2026-12-21T07:00:00.000Z'),
        ),
        isNull,
      );
    });

    test('the latest decision, refused or accepted', () {
      final refusedOne = itemJson(
        'r0',
        status: 'REFUSED',
        createdAt: '2026-12-19T08:00:00.000Z',
        decidedAt: '2026-12-19T09:00:00.000Z',
      );
      expect(at('2026-12-20T23:00:00Z', recent: [refusedOne, accepted]), 'r1');
      expect(at('2026-12-19T10:00:00Z', recent: [refusedOne]), 'r0');
      expect(at('2026-12-19T10:00:00Z', recent: []), isNull);
    });
  });

  group('cubit', () {
    late Json answer;
    late FakeApi api;
    late TestSession session;
    late ValueNotifier<bool> offline;
    late List<DateTime> days;
    late MyLoadRequestsCubit cubit;

    MyLoadRequestsCubit build() => MyLoadRequestsCubit(
      api.repo,
      session,
      offline: offline,
      dayAsOf: (t) async => days.add(t),
    );

    setUp(() {
      answer = mineJson(pending: itemJson('r1'));
      api = FakeApi((_) => FakeReply(200, answer));
      session = TestSession(person());
      offline = ValueNotifier(false);
      days = [];
    });
    tearDown(() async => cubit.close());

    int reads() => api.of('/load-requests/mine').length;

    test('reads at the start; calls made at once share one', () async {
      cubit = build();
      await Future.wait([cubit.refresh(), cubit.refresh()]);
      expect(reads(), 1);
      expect(cubit.state.mine!.pending!.id, 'r1');
      expect(cubit.state.truckVersion, 0);
      expect(days, isEmpty);
    });

    test(
      'accepted: the day is read again and the truck version goes up',
      () async {
        cubit = build();
        await eventually(() => cubit.state.mine != null);
        answer = mineJson(
          recent: [
            itemJson(
              'r1',
              status: 'ACCEPTED',
              decidedAt: '2026-12-20T10:00:00.000Z',
            ),
          ],
        );
        await cubit.refresh();
        expect(cubit.state.truckVersion, 1);
        expect(days, [DateTime.parse('2026-12-20T10:00:00.000Z')]);
        await cubit.refresh();
        expect(cubit.state.truckVersion, 1, reason: 'already known');
      },
    );

    test('no right, no module or signed out: no call', () async {
      session.become(person(permissions: []));
      cubit = build();
      session.become(person(features: []));
      await cubit.refresh();
      expect(reads(), 0);

      // The right arrives without a new login.
      session.become(person());
      await eventually(() => cubit.state.mine != null);
      expect(reads(), 1);
      session.become(null);
      await eventually(() => cubit.state.mine == null);
      expect(cubit.state.mine, isNull);
      await cubit.refresh();
      expect(reads(), 1);
    });

    test('a failed read keeps what was there, marked stale', () async {
      var down = false;
      api = FakeApi((_) => down ? lost : FakeReply(200, answer));
      cubit = build();
      await eventually(() => cubit.state.mine != null);
      down = true;
      await cubit.refresh();
      expect(cubit.state.mine!.pending!.id, 'r1');
      expect(cubit.state.stale, isTrue);
      expect(cubit.state.error, isNotNull);
      down = false;
      offline
        ..value = true
        ..value = false;
      await eventually(() => !cubit.state.stale);
      expect(cubit.state.stale, isFalse, reason: 'the connection returned');
    });

    testWidgets('polls only while on view and something is pending', (
      tester,
    ) async {
      cubit = build();
      Future<void> minute() async {
        await tester.pump(const Duration(seconds: 60));
        await tester.pumpAndSettle();
      }

      await tester.pumpAndSettle();
      await minute();
      expect(reads(), 1);
      cubit.visible(true);
      await minute();
      expect(reads(), 2);
      answer = mineJson();
      await minute();
      expect(reads(), 3);
      await minute();
      expect(reads(), 3, reason: 'nothing pending');
      cubit.visible(false);
    });
  });
}
