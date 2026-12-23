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
  late ConnectivityService link;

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
      link = ConnectivityService(),
      openDb: (u) => OfflineDb(NativeDatabase(File('${dir.path}/${u.id}.db'))),
      probeEvery: const Duration(milliseconds: 40),
      quietFor: const Duration(milliseconds: 100),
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

  group('nobody touches the phone', () {
    Future<void> prepared() async {
      api
        ..sync = dayFixture(DateTime.now().toUtc())
        ..online = {'status': 'ok'};
      session.become(_user('a'));
      await settle();
      expect(OfflineService.day()!.usable, isTrue);
      expect(OfflineService.answers()!.serving.value, isFalse);
    }

    bool strip() => OfflineService.answers()!.serving.value;

    test(
      'the internet goes, the link stays: the strip shows, then goes',
      () async {
        await prepared();
        api.net = Net.down;
        await settle();
        await settle();
        expect(strip(), isTrue);
        expect(api.gets.where((p) => p != '/health'), isEmpty);
        api.net = Net.up;
        await settle();
        expect(strip(), isFalse);
      },
    );

    test('airplane mode: the strip shows at once, and goes with it', () async {
      await prepared();
      api.net = Net.down;
      link.isOffline.value = true;
      expect(strip(), isTrue);
      api.net = Net.up;
      link.isOffline.value = false;
      expect(strip(), isFalse);
    });

    test('opened without any link: the strip shows', () async {
      await prepared();
      session.become(null);
      await settle();
      api.net = Net.down;
      link.isOffline.value = true;
      session.become(_user('a'));
      await settle();
      expect(strip(), isTrue);
    });

    test('an API that answers never shows the strip, even an error', () async {
      await prepared();
      final shown = <bool>[];
      OfflineService.answers()!.serving.addListener(() => shown.add(strip()));
      await settle();
      await settle();
      api.getStatus = 503;
      await settle();
      await settle();
      expect(api.gets, contains('/health'));
      expect(shown, isEmpty);
    });

    test('while screens get their answers, the API is not asked', () async {
      await prepared();
      final asked = api.gets.where((p) => p == '/health').length;
      for (var i = 0; i < 12; i++) {
        await client.get<Object?>('/clients');
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }
      expect(
        api.gets.where((p) => p == '/health').length,
        lessThanOrEqualTo(asked + 1),
      );
    });

    test('mode switched off: no strip', () async {
      await prepared();
      session.become(_user('a', on: false));
      await settle();
      final answers = service.queue.value;
      expect(answers, isNotNull);
      link.isOffline.value = true;
      session.become(_user('a'));
      expect(strip(), isFalse);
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
