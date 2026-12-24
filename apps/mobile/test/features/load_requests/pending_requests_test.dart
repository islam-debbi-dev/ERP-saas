import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/models/erp_codes.dart';
import 'package:orvynt_starter/core/router/tab_badges.dart';
import 'package:orvynt_starter/features/load_requests/logic/pending_requests_cubit.dart';

import '../../helpers/eventually.dart';
import '../../helpers/fake_adapter.dart';
import 'load_request_fixtures.dart';

Json row(String id) => {
  'id': id,
  'status': 'PENDING',
  'truck': {'id': 'v1', 'name': 'Camion 1', 'code': null},
  'requester': {'id': 'u1', 'fullName': 'Karim'},
  'createdAt': '2026-12-20T08:00:00.000Z',
  'updatedAt': '2026-12-20T08:00:00.000Z',
  'version': 1,
  'lineCount': 2,
  'decidedAt': null,
};

/// Only for "nothing happens".
Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 20));

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late int count;
  late FakeApi api;
  late ValueNotifier<bool> offline;

  setUp(() {
    TabBadges.reset();
    count = 3;
    offline = ValueNotifier(false);
    api = FakeApi((o) {
      if (o.path == '/load-requests/count') {
        return FakeReply(200, {'pending': count});
      }
      final second = o.queryParameters['cursor'] != null;
      return FakeReply(
        200,
        second ? page([row('r2')]) : page([row('r1')], 'r1'),
      );
    });
  });

  int badge() => TabBadges.of(PendingRequestsCubit.tabPath).value;

  final keeper = person(
    role: Role.storekeeper,
    permissions: [Permission.stockTransfer],
  );

  test('the number at 3, 12 and 0', () async {
    final cubit = PendingRequestsCubit(
      api.repo,
      TestSession(keeper),
      offline: offline,
    );
    addTearDown(cubit.close);
    for (final n in [3, 12, 0]) {
      count = n;
      cubit
        ..barVisible(false)
        ..barVisible(true);
      await eventually(() => cubit.state.count == n);
      expect(cubit.state.count, n);
      expect(badge(), n);
    }
  });

  test('the list reads every page', () async {
    final cubit = PendingRequestsCubit(
      api.repo,
      TestSession(keeper),
      offline: offline,
    );
    addTearDown(cubit.close);
    cubit.listVisible(true);
    await eventually(() => cubit.state.items != null);
    expect([for (final r in cubit.state.items!) r.id], ['r1', 'r2']);
    expect(badge(), 2);
  });

  test('a superviseur who loads asks; nobody else does', () async {
    for (final user in [
      person(permissions: [Permission.stockTransfer]),
      person(role: Role.livreur, permissions: [Permission.stockTransfer]),
      person(role: Role.storekeeper, permissions: []),
      person(
        role: Role.supervisor,
        permissions: [Permission.stockTransfer],
        features: [],
      ),
    ]) {
      final cubit = PendingRequestsCubit(
        api.repo,
        TestSession(user),
        offline: offline,
      );
      cubit
        ..barVisible(true)
        ..listVisible(true);
      await settle();
      await cubit.close();
    }
    expect(api.adapter.sent, isEmpty);

    final cubit = PendingRequestsCubit(
      api.repo,
      TestSession(
        person(role: Role.supervisor, permissions: [Permission.stockTransfer]),
      ),
      offline: offline,
    );
    addTearDown(cubit.close);
    cubit.barVisible(true);
    await eventually(() => badge() == 3);
    expect(badge(), 3);
  });

  testWidgets('asks every minute only while on view', (tester) async {
    final cubit = PendingRequestsCubit(
      api.repo,
      TestSession(keeper),
      offline: offline,
    );
    addTearDown(cubit.close);
    Future<void> minute() async {
      await tester.pump(const Duration(seconds: 60));
      await tester.pumpAndSettle();
    }

    await minute();
    expect(api.adapter.sent, isEmpty);
    cubit.barVisible(true);
    await tester.pumpAndSettle();
    await minute();
    expect(api.of('/load-requests/count'), hasLength(2));
    cubit.barVisible(false);
    await minute();
    expect(api.of('/load-requests/count'), hasLength(2));
  });
}
