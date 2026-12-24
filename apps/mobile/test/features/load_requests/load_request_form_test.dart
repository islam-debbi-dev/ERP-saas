import 'dart:convert';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/money_action.dart';
import 'package:orvynt_starter/features/load_requests/data/load_request_models.dart';
import 'package:orvynt_starter/features/load_requests/logic/load_request_form_cubit.dart';
import 'package:orvynt_starter/features/load_requests/logic/my_load_requests_cubit.dart';

import '../../helpers/fake_adapter.dart';
import 'load_request_fixtures.dart';

Decimal d(String v) => Decimal.parse(v);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late FakeReply Function(RequestOptions o) write;
  late Json mine;
  late Map<String, Json> products;
  late FakeApi api;
  late MyLoadRequestsCubit app;
  var mineDown = false;

  setUp(() {
    mine = mineJson();
    mineDown = false;
    products = {'a': productJson('a')};
    api = FakeApi((o) {
      if (o.path == '/load-requests/mine') {
        return mineDown ? lost : FakeReply(200, mine);
      }
      if (o.path == '/load-requests/products') {
        final q = o.queryParameters['q'];
        return FakeReply(
          200,
          page([
            for (final p in products.values)
              if (q == null || p['reference'] == q) p,
          ]),
        );
      }
      return write(o);
    });
    app = MyLoadRequestsCubit(
      api.repo,
      TestSession(person()),
      offline: ValueNotifier(false),
      dayAsOf: (_) async {},
    );
  });
  tearDown(() => app.close());

  LoadRequestFormCubit form([Json? editing]) => LoadRequestFormCubit(
    api.repo,
    app,
    editing: editing == null ? null : LoadRequestItem.fromJson(editing),
  );

  final a = RequestProduct.fromJson(productJson('a'));
  final crt = a.product.unitById('u-crt')!;
  final pce = a.product.unitById('u-pce')!;

  test('one line per product, whole quantities, over stock allowed', () {
    final f = form();
    expect(f.add(a.product, crt, d('0.5')), isFalse);
    f.add(a.product, crt, d('2'), available: a.available);
    f.add(a.product, crt, d('1'));
    expect(f.state.lines.single.qty, d('3'));
    f.add(a.product, pce, d('5'));
    expect(f.state.lines.single.unitId, 'u-pce');
    expect(f.state.lines.single.qty, d('77'));
    f.set('a', crt, d('20'));
    expect(f.state.lines.single.overStock, isTrue);
    expect(f.state.canSend, isTrue);
    f.set('a', crt, Decimal.zero);
    expect(f.state.lines.single.qty, d('20'));
    f.remove('a');
    expect(f.state.canSend, isFalse);
  });

  test('a lost answer: same body, same key, nothing can be retyped', () async {
    var tries = 0;
    write = (_) => ++tries == 1 ? lost : FakeReply(201, itemJson('r1'));
    final f = form()..add(a.product, crt, d('10'));
    expect(await f.send(), isFalse);
    expect(f.state.doubt, MoneyDoubt.unknown);
    expect(f.state.locked, isTrue);
    f.setNote('later');
    f.add(a.product, crt, d('1'));
    expect(f.state.note, '');
    expect(await f.send(), isTrue);

    final posts = api.of('/load-requests', 'POST');
    expect(posts, hasLength(2));
    expect(jsonEncode(posts[1].body), jsonEncode(posts[0].body));
    expect(
      posts[1].headers['Idempotency-Key'],
      posts[0].headers['Idempotency-Key'],
    );
    expect(f.state.saved!.id, 'r1');
  });

  test('already open: the lines stay and the open one is offered', () async {
    write = (_) => refused('LOAD_REQUEST_ALREADY_OPEN', {'id': 'r9'});
    final f = form()..add(a.product, crt, d('10'));
    mine = mineJson(
      pending: itemJson('r9', lines: [lineJson('a', qty: '4')]),
    );
    expect(await f.send(), isFalse);
    expect(f.state.lines.single.qty, d('10'));
    expect(f.state.serverItem!.id, 'r9');
    expect(app.state.mine!.pending!.id, 'r9');
    await f.takeServerVersion();
    expect(f.isEdit, isTrue);
    expect(f.state.lines.single.qty, d('4'));
  });

  test('edit: a missing product is marked and must be removed', () async {
    final f = form(itemJson('r1', lines: [lineJson('a'), lineJson('gone')]));
    await f.load();
    expect([for (final l in f.state.lines) l.missing], [false, true]);
    expect(f.state.canSend, isFalse);
    expect(api.of('/load-requests/products').last.query['q'], 'REF-gone');
    f.remove('gone');
    expect(f.state.canSend, isTrue);
  });

  test('edit: our own lost save is recognised', () async {
    var tries = 0;
    write = (_) => ++tries == 1 ? lost : refused('LOAD_REQUEST_CHANGED');
    final f = form(itemJson('r1'));
    await f.load();
    f.set('a', crt, d('12'));
    expect(await f.send(), isFalse);
    expect(f.state.locked, isFalse);
    mine = mineJson(
      pending: itemJson('r1', version: 2, lines: [lineJson('a', qty: '12')]),
    );
    expect(await f.send(), isTrue);
    expect(f.state.conflict, isFalse);
    expect(api.of('/load-requests/r1', 'PUT').last.body, {
      'lines': [
        {'productId': 'a', 'unitId': 'u-crt', 'qty': '12.000'},
      ],
      'version': 1,
    });
  });

  test('edit: someone else changed it, what was typed stays', () async {
    write = (_) => refused('LOAD_REQUEST_CHANGED');
    final f = form(itemJson('r1'));
    await f.load();
    f.set('a', crt, d('12'));
    mine = mineJson(
      pending: itemJson('r1', version: 2, lines: [lineJson('a', qty: '3')]),
    );
    expect(await f.send(), isFalse);
    expect(f.state.conflict, isTrue);
    expect(f.state.lines.single.qty, d('12'));
    await f.takeServerVersion();
    expect(f.state.conflict, isFalse);
    expect(f.state.lines.single.qty, d('3'));
  });

  test('edit: typed more after a lost save: sent again, no conflict', () async {
    var tries = 0;
    write = (_) => switch (++tries) {
      1 => lost,
      2 => refused('LOAD_REQUEST_CHANGED'),
      _ => FakeReply(200, itemJson('r1', version: 3)),
    };
    final f = form(itemJson('r1'));
    await f.load();
    f.set('a', crt, d('12'));
    await f.send();
    mine = mineJson(
      pending: itemJson('r1', version: 2, lines: [lineJson('a', qty: '12')]),
    );
    f.set('a', crt, d('15'));
    expect(await f.send(), isTrue);
    expect(f.state.conflict, isFalse);
    final last = api.of('/load-requests/r1', 'PUT').last.body as Map;
    expect(last['version'], 2);
    expect((last['lines'] as List).single['qty'], '15.000');
  });

  test('edit: a body that was never ours is a conflict', () async {
    write = (_) => refused('LOAD_REQUEST_CHANGED');
    final f = form(itemJson('r1'));
    await f.load();
    f.set('a', crt, d('12'));
    mine = mineJson(
      pending: itemJson('r1', version: 2, lines: [lineJson('a', qty: '12')]),
    );
    expect(await f.send(), isFalse);
    expect(f.state.conflict, isTrue);
  });

  const serverError = FakeReply(500, {'code': 'INTERNAL_ERROR'});

  test('500 on create: check finds it saved', () async {
    write = (_) => serverError;
    final f = form()..add(a.product, crt, d('10'));
    await f.send();
    expect(f.state.doubt, MoneyDoubt.check);
    expect(f.state.canSend, isFalse);
    mine = mineJson(pending: itemJson('r1'));
    await f.recheck();
    expect(f.state.saved!.id, 'r1');
  });

  test('500 on create: nothing there, sent again with a new key', () async {
    var tries = 0;
    write = (_) => ++tries == 1 ? serverError : FakeReply(201, itemJson('r1'));
    final f = form()..add(a.product, crt, d('10'));
    await f.send();
    await f.recheck();
    expect(f.state.doubt, MoneyDoubt.none);
    expect(await f.send(), isTrue);
    final posts = api.of('/load-requests', 'POST');
    expect(
      posts[1].headers['Idempotency-Key'],
      isNot(posts[0].headers['Idempotency-Key']),
    );
  });

  test('a failed check keeps the doubt', () async {
    write = (_) => serverError;
    final f = form()..add(a.product, crt, d('10'));
    await f.send();
    mineDown = true;
    await f.recheck();
    expect(f.state.doubt, MoneyDoubt.check);
    expect(f.state.error, isNotNull);
  });

  test('500 on cancel: check says still pending, then cancelled', () async {
    write = (_) => serverError;
    final f = form(itemJson('r1'));
    await f.cancel();
    expect(f.state.doubt, MoneyDoubt.check);
    mine = mineJson(pending: itemJson('r1'));
    await f.recheck();
    expect(f.state.doubt, MoneyDoubt.none);
    expect(f.state.cancelled, isFalse);

    await f.cancel();
    final posts = api.of('/load-requests/r1/cancel');
    expect(
      posts[1].headers['Idempotency-Key'],
      isNot(posts[0].headers['Idempotency-Key']),
    );
    mine = mineJson(recent: [itemJson('r1', status: 'CANCELLED')]);
    await f.recheck();
    expect(f.state.cancelled, isTrue);
  });

  test('cancel: a retry sends the same key', () async {
    var tries = 0;
    write = (_) => ++tries == 1
        ? lost
        : FakeReply(200, itemJson('r1', status: 'CANCELLED'));
    final f = form(itemJson('r1'));
    expect(await f.cancel(), isFalse);
    expect(await f.cancel(), isTrue);
    final posts = api.of('/load-requests/r1/cancel');
    expect(
      posts[1].headers['Idempotency-Key'],
      posts[0].headers['Idempotency-Key'],
    );
    expect(f.state.cancelled, isTrue);
  });

  test('barcode: the unit whose barcode matches', () async {
    final r = await api.repo.productByBarcode('C-a');
    expect((r as dynamic).data.$2.unit.unitId, 'u-crt');
    final unknown = await api.repo.productByBarcode('nope');
    expect((unknown as dynamic).error.code, 'NOT_FOUND');
  });
}
