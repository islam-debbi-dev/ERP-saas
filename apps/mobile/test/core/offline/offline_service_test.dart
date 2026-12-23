import 'dart:io';

import 'package:dio/dio.dart';
import 'package:drift/native.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/helpers/client_changes.dart';
import 'package:orvynt_starter/core/helpers/connectivity_services.dart';
import 'package:orvynt_starter/core/models/auth_user.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/api_error.dart';
import 'package:orvynt_starter/core/network/api_result.dart';
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';
import 'package:orvynt_starter/core/offline/offline_service.dart';
import 'package:orvynt_starter/core/session/session_cubit.dart';
import 'package:orvynt_starter/core/session/session_state.dart';
import 'package:orvynt_starter/features/auth/data/repo/auth_repository.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/day_fixture.dart';
import '../../helpers/fake_offline_api.dart';

class _Auth extends AuthRepository {
  _Auth() : super(ApiClient(dio: Dio()));
  int logouts = 0;
  int reads = 0;

  @override
  Future<ApiResult<AuthUser>> me() async {
    reads++;
    return Failure(ApiError.local(ApiErrorKind.offline));
  }

  @override
  Future<void> logout() async => logouts++;
}

class _Session extends SessionCubit {
  _Session(super.auth);
  void mustChange(AuthUser user) => emit(SessionState.mustChangePassword(user));
  void become(AuthUser? user) => emit(
    user == null ? const SessionState.signedOut() : SessionState.signedIn(user),
  );
}

AuthUser _user(String id, {bool on = true, String role = 'SELLER'}) => AuthUser(
  id: id,
  fullName: id,
  role: role,
  tenantId: 't1',
  tenantName: 'Grossiste Demo',
  edition: 'DISTRIBUTION',
  offlineModeEnabled: on,
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory dir;
  late FakeOfflineApi api;
  late ApiClient client;
  late _Auth auth;
  late _Session session;
  late OfflineService service;

  Future<void> settle() =>
      Future<void>.delayed(const Duration(milliseconds: 150));

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    dir = await Directory.systemTemp.createTemp('offline_service_test');
    api = FakeOfflineApi();
    client = api.client;
    auth = _Auth();
    session = _Session(auth);
    service = OfflineService(
      session,
      client,
      ConnectivityService(),
      openDb: (u) => OfflineDb(NativeDatabase(File('${dir.path}/${u.id}.db'))),
      probeEvery: const Duration(milliseconds: 40),
    )..start();
    getIt.registerSingleton<OfflineService>(service);
  });
  tearDown(() async {
    await service.dispose();
    await getIt.reset(dispose: false);
    await dir.delete(recursive: true);
  });

  Future<OfflineOutcome> pay() => service.queue.value!.submit(
    OfflineTicket(),
    () => const OfflineDraft(
      kind: OfflineKind.payment,
      path: '/payments',
      body: {'clientId': 'c1', 'amount': '50.00'},
    ),
  );

  test('mode never on, or another role: nothing is opened', () async {
    session.become(_user('a', on: false));
    await settle();
    expect(service.queue.value, isNull);
    expect(OfflineService.activeQueue(), isNull);
    session.become(_user('b', role: 'STOREKEEPER'));
    await settle();
    expect(service.queue.value, isNull);
    expect(dir.listSync(), isEmpty);
  });

  test('sign out is refused while something waits, then allowed', () async {
    session.become(_user('a'));
    await settle();
    api.net = Net.down;
    expect(await pay(), isA<OfflineIssued>());
    expect(await session.logout(), isFalse);
    expect(auth.logouts, 0);
    expect(session.state.user, isNotNull);

    api.net = Net.up;
    await service.queue.value!.drain(force: true);
    expect(await session.logout(), isTrue);
    expect(auth.logouts, 1);
  });

  test('a lost session keeps the queue; it goes on when he signs in', () async {
    session.become(_user('a'));
    await settle();
    api.net = Net.down;
    await pay();
    session.become(null);
    await settle();
    expect(service.queue.value, isNull);

    // Another user of the same phone has his own database.
    session.become(_user('b'));
    await settle();
    expect(await service.queue.value!.waiting(), isEmpty);
    expect(await session.logout(), isTrue);
    await settle();

    api.net = Net.up;
    session.become(_user('a'));
    await settle();
    expect(api.documents, hasLength(1));
  });

  test(
    'switched off with operations left: sent, but forms go direct',
    () async {
      session.become(_user('a'));
      await settle();
      expect(OfflineService.activeQueue(), isNotNull);
      api.net = Net.down;
      await pay();
      session.become(null);
      await settle();
      api.net = Net.up;
      session.become(_user('a', on: false));
      await settle();
      expect(OfflineService.activeQueue(), isNull);
      expect(api.documents, hasLength(1));
    },
  );

  group('refused for the company', () {
    Future<List<OfflineOpState>> states() async {
      final db = service.queue.value!.db;
      return [for (final o in await db.select(db.offlineOps).get()) o.state];
    }

    Future<void> twoRefused(String code) async {
      session.become(_user('a'));
      await settle();
      api.net = Net.down;
      await pay();
      await pay();
      api
        ..net = Net.up
        ..refuseAll = code
        ..refuseStatus = 403;
      await service.queue.value!.drain(force: true);
      expect(await states(), everyElement(OfflineOpState.refused));
      expect(api.rejected, hasLength(2));
    }

    test('sent again at the next start, without a tap', () async {
      await twoRefused('SUBSCRIPTION_SUSPENDED');
      session.become(null);
      await settle();
      api.refuseAll = null;
      session.become(_user('a'));
      await settle();
      expect(await states(), everyElement(OfflineOpState.sent));
      expect(api.documents, hasLength(2));
    });

    for (final code in ['FEATURE_NOT_IN_PLAN', 'OFFLINE_NOT_ALLOWED']) {
      test('$code: each time the app comes back, not every minute', () async {
        await twoRefused(code);
        final tries = api.requests.length;
        await service.queue.value!.drain(force: true);
        expect(api.requests, hasLength(tries));

        // Still refused: it stays so, and the office is not told again.
        service.didChangeAppLifecycleState(AppLifecycleState.resumed);
        await settle();
        expect(api.requests, hasLength(tries + 2));
        expect(await states(), everyElement(OfflineOpState.refused));
        expect(api.rejected, hasLength(2));

        // Without a network it stays "to check", and logout is still allowed.
        api.net = Net.down;
        service.didChangeAppLifecycleState(AppLifecycleState.resumed);
        await settle();
        expect(await states(), everyElement(OfflineOpState.refused));
        expect(await service.queue.value!.unsentCount(), 0);

        api
          ..net = Net.up
          ..refuseAll = null;
        service.didChangeAppLifecycleState(AppLifecycleState.resumed);
        await settle();
        expect(await states(), everyElement(OfflineOpState.sent));
        expect(api.documents, hasLength(2));
      });
    }

    test('another refusal is for a person: no automatic try', () async {
      await twoRefused('NOT_FOUND');
      final tries = api.requests.length;
      service.didChangeAppLifecycleState(AppLifecycleState.resumed);
      await settle();
      expect(api.requests, hasLength(tries));
    });
  });

  group('the link stayed on, the internet comes back', () {
    /// The phone answers from its own day: the "offline" strip shows.
    Future<void> offlineStrip() async {
      api.sync = dayFixture(DateTime.now().toUtc());
      session.become(_user('a'));
      await settle();
      expect(OfflineService.day()!.usable, isTrue);
      api.net = Net.down;
      await client.get<Object?>('/clients');
      expect(OfflineService.answers()!.serving.value, isTrue);
    }

    test('the strip goes by itself, without a refresh', () async {
      await offlineStrip();
      await settle();
      expect(OfflineService.answers()!.serving.value, isTrue);
      final reads = <String>[];
      final sub = ClientChanges.stream.listen(reads.add);
      addTearDown(sub.cancel);

      api
        ..online = {'status': 'ok'}
        ..net = Net.up;
      await settle();
      expect(OfflineService.answers()!.serving.value, isFalse);
      expect(reads, hasLength(1), reason: 'the open screens read again');
      expect(ClientChanges.concerns(reads.single, 'any-client'), isTrue);
      final asked = api.gets.where((p) => p == '/health').length;
      await settle();
      expect(
        api.gets.where((p) => p == '/health').length,
        asked,
        reason: 'online, the API is not asked any more',
      );
    });

    test('the page of a captive portal is not the API', () async {
      await offlineStrip();
      api
        ..online = {'page': 'login'}
        ..net = Net.up;
      await settle();
      expect(api.gets, contains('/health'));
      expect(OfflineService.answers()!.serving.value, isTrue);
    });

    test('what waits goes at once, once', () async {
      session.become(_user('a'));
      await settle();
      api.net = Net.down;
      await pay();
      await service.queue.value!.drain(force: true);
      expect(service.queue.value!.unreachable, isTrue);

      api
        ..online = {'status': 'ok'}
        ..net = Net.up;
      await settle();
      expect(api.documents, hasLength(1));
      expect(await service.queue.value!.waiting(), isEmpty);
      expect(service.queue.value!.unreachable, isFalse);
    });
  });

  test('after the password change what waits goes at once', () async {
    session.become(_user('a'));
    await settle();
    api.net = Net.down;
    await pay();
    api
      ..net = Net.up
      ..refuseAll = 'PASSWORD_CHANGE_REQUIRED'
      ..refuseStatus = 403;
    await service.queue.value!.drain(force: true);
    // The vendeur must be led to the screen that asks for it.
    expect(auth.reads, isPositive);
    session.mustChange(_user('a'));
    await settle();
    expect(api.documents, isEmpty);
    api.refuseAll = null;
    session.become(_user('a'));
    await settle();
    expect(api.documents, hasLength(1));
  });
}
