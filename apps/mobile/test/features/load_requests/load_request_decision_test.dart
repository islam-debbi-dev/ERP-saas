import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/money_action.dart';
import 'package:orvynt_starter/features/load_requests/logic/load_request_decision_cubit.dart';

import '../../helpers/fake_adapter.dart';
import 'load_request_fixtures.dart';

Decimal d(String v) => Decimal.parse(v);

void main() {
  late FakeReply Function(RequestOptions o) write;
  late Json detail;
  late FakeReply units;
  late FakeApi api;
  late int decided;

  setUp(() {
    detail = detailJson();
    decided = 0;
    units = const FakeReply(200, [
      {'code': 'KG', 'allowsDecimal': true},
      {'code': 'CRT', 'allowsDecimal': false},
    ]);
    api = FakeApi((o) {
      if (o.path == '/units') return units;
      if (o.method == 'GET') return FakeReply(200, detail);
      return write(o);
    });
  });

  Future<LoadRequestDecisionCubit> open() async {
    final cubit = LoadRequestDecisionCubit(
      api.repo,
      requestId: 'r1',
      onDecided: () async => decided++,
    );
    await cubit.load();
    return cubit;
  }

  Map<String, dynamic> answer(String status) => {
    'request': detailJson(status: status),
    'warnings': <Object>[],
  };

  test('starts at the asked quantities; 0 and the available', () async {
    detail = detailJson(
      lines: [
        detailLine('a', available: '100.000'),
        detailLine('b', available: '-5.000'),
      ],
    );
    final c = await open();
    expect(c.state.quantities, {'a': d('10'), 'b': d('10')});
    c.useAvailable('a');
    expect(c.state.quantities['a'], d('4'), reason: '100 / 24, whole');
    c.useAvailable('b');
    expect(c.state.quantities['b'], Decimal.zero);
    c.set('a', Decimal.zero);
    c.step('a', -1);
    expect(c.state.quantities['a'], Decimal.zero);
    expect(c.state.canAccept, isFalse);
    expect(c.state.canRefuse, isTrue);
  });

  test('a decimal unit keeps 3 decimals; without units, whole', () async {
    final line = detailLine('a', available: '100.000', factor: '24.000')
      ..['unitCode'] = 'KG';
    detail = detailJson(lines: [line]);
    var c = await open();
    c.useAvailable('a');
    expect(c.state.quantities['a'], d('4.166'));
    units = lost;
    c = await open();
    c.useAvailable('a');
    expect(c.state.quantities['a'], d('4'));
  });

  test('accept: every line once; a retry replays with the same key', () async {
    var tries = 0;
    write = (_) => ++tries == 1 ? lost : FakeReply(200, answer('ACCEPTED'));
    final c = await open();
    c.set('b', Decimal.zero);
    expect(await c.accept(), isFalse);
    expect(c.state.doubt, MoneyDoubt.unknown);
    c.set('a', d('1'));
    expect(c.state.quantities['a'], d('10'), reason: 'locked');
    expect(await c.refuse(), isFalse);
    expect(await c.accept(), isTrue);

    final posts = api.of('/load-requests/r1/accept');
    expect(posts[1].body, posts[0].body);
    expect(posts[0].body, {
      'version': 1,
      'lines': [
        {'productId': 'a', 'qty': '10.000'},
        {'productId': 'b', 'qty': '0.000'},
      ],
    });
    expect(
      posts[1].headers['Idempotency-Key'],
      posts[0].headers['Idempotency-Key'],
    );
    expect(c.state.accepted, isNotNull);
    expect(decided, 1);
  });

  test('500: check clears the doubt or shows the final state', () async {
    write = (_) => const FakeReply(500, {'code': 'INTERNAL_ERROR'});
    final c = await open();
    await c.accept();
    expect(c.state.doubt, MoneyDoubt.check);
    expect(c.state.canAccept, isFalse);

    final kept = detail;
    detail = {'bad': true};
    await c.recheck();
    expect(c.state.doubt, MoneyDoubt.check);

    detail = kept;
    await c.recheck();
    expect(c.state.doubt, MoneyDoubt.none);
    await c.accept();
    final posts = api.of('/load-requests/r1/accept');
    expect(
      posts[1].headers['Idempotency-Key'],
      isNot(posts[0].headers['Idempotency-Key']),
    );

    detail = detailJson(status: 'ACCEPTED');
    await c.recheck();
    expect(c.state.notPending, isTrue);
    expect(c.state.request!.status, 'ACCEPTED');
  });

  test('refuse: an empty reason is not sent', () async {
    write = (_) => FakeReply(200, detailJson(status: 'REFUSED'));
    final c = await open();
    expect(await c.refuse('  '), isTrue);
    expect(api.of('/load-requests/r1/refuse').single.body, {'version': 1});
    expect(c.state.refused, isTrue);
  });

  test('changed: reloaded and shown line by line', () async {
    write = (_) => refused('LOAD_REQUEST_CHANGED');
    detail = detailJson(
      lines: [detailLine('a'), detailLine('b'), detailLine('c')],
    );
    final c = await open();
    c.set('a', d('8'));
    detail = detailJson(
      version: 2,
      lines: [
        detailLine('a'),
        detailLine('b', qty: '7.000'),
        detailLine('e'),
      ],
    );
    expect(await c.accept(), isFalse);
    expect(c.state.changes.added, {'e'});
    expect(c.state.changes.changed.keys, ['b']);
    expect(c.state.changes.changed['b']!.qty, d('10'));
    expect(c.state.changes.removed, ['Product c']);
    expect(c.state.quantities, {'a': d('8'), 'b': d('7'), 'e': d('10')});
    expect(c.state.error!.code, 'LOAD_REQUEST_CHANGED');
    expect(c.state.canAccept, isTrue);
  });

  test('already handled: the final state is shown', () async {
    write = (_) => refused('LOAD_REQUEST_NOT_PENDING');
    final c = await open();
    detail = detailJson(status: 'CANCELLED');
    expect(await c.accept(), isFalse);
    expect(c.state.notPending, isTrue);
    expect(c.state.request!.status, 'CANCELLED');
    expect(c.state.canAccept, isFalse);
    expect(decided, 1);
  });

  test('not enough stock: the product is named, quantities stay', () async {
    write = (_) => refused('STOCK_INSUFFICIENT', {'productId': 'b'});
    final c = await open();
    c.set('a', d('2'));
    expect(await c.accept(), isFalse);
    expect(c.state.shortProduct, 'Product b');
    expect(c.state.quantities['a'], d('2'));
    expect(c.state.canAccept, isTrue);
  });
}
