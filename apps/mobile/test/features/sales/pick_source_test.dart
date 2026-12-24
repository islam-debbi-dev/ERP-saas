import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/catalog/data/repo/catalog_repository.dart';
import 'package:orvynt_starter/features/catalog/ui/product_picker_screen.dart';
import 'package:orvynt_starter/features/load_requests/data/load_request_pick_source.dart';
import 'package:orvynt_starter/features/load_requests/data/load_requests_repository.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';

const carton = '6130000000028';

FakeReply api(RequestOptions o) => switch (o.path) {
  '/products' => FakeReply(200, {
    'items': [productJson()],
    'nextCursor': null,
  }),
  '/stock' => const FakeReply(200, {
    'items': [
      {'productId': 'p1', 'qtyBase': '48.000'},
    ],
    'nextCursor': null,
  }),
  '/products/by-barcode/$carton' => FakeReply(200, {
    'product': productJson(),
    'unit': (productJson()['units'] as List<dynamic>)[1],
  }),
  '/load-requests/products' => const FakeReply(200, {
    'items': [
      {
        'id': 'p1',
        'reference': 'EAU-15',
        'designation': 'Eau minérale 1,5 L',
        'baseUnitCode': 'PCE',
        'units': [
          {
            'unitId': 'u-pce',
            'code': 'PCE',
            'factorToBase': '1.000',
            'barcode': null,
            'allowsDecimal': false,
            'isDefaultSale': false,
          },
          {
            'unitId': 'u-crt',
            'code': 'CRT',
            'factorToBase': '24.000',
            'barcode': carton,
            'allowsDecimal': false,
            'isDefaultSale': true,
          },
        ],
        'available': '960.000',
      },
    ],
    'nextCursor': null,
  }),
  _ => const FakeReply(404, {'code': 'NOT_FOUND', 'message': ''}),
};

void main() {
  late FakeAdapter adapter;
  late ApiClient client;

  setUp(() {
    adapter = FakeAdapter(api);
    client = ApiClient(
      dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
        ..httpClientAdapter = adapter,
    );
    getIt.registerSingleton<CatalogRepository>(CatalogRepository(client));
  });
  tearDown(() => getIt.reset());

  List<String> paths() => [for (final r in adapter.sent) r.path];

  // The basket bar keeps animating while it prices: never "settled".
  Future<void> frames(WidgetTester tester) async {
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> scanAndAdd(WidgetTester tester) async {
    await tester.tap(find.byIcon(Icons.qr_code_scanner));
    await tester.pump();
    tester.state<NavigatorState>(find.byType(Navigator).first).pop(carton);
    await frames(tester);
    await tester.tap(find.byIcon(Icons.add_shopping_cart));
    await frames(tester);
  }

  testWidgets('a sale reads the truck as before, with its prices', (
    tester,
  ) async {
    final basket = SaleBasketCubit(
      SalesRepository(client),
      debounce: const Duration(milliseconds: 1),
    );
    addTearDown(basket.close);
    await pumpScreen(
      tester,
      ProductPickerScreen(
        warehouseId: 'v1',
        target: SaleBasketPickTarget(basket),
      ),
      locale: 'fr',
    );
    expect(find.textContaining('Camion :'), findsOneWidget);
    await scanAndAdd(tester);

    final products = adapter.sent.firstWhere((r) => r.path == '/products');
    expect(products.query['warehouseId'], 'v1');
    final stock = adapter.sent.firstWhere((r) => r.path == '/stock');
    expect(stock.query['warehouseId'], 'v1');
    expect(paths(), contains('/products/by-barcode/$carton'));
    expect(paths().where((p) => p.startsWith('/load-requests')), isEmpty);

    final line = basket.state.lines.single;
    expect(line.unit.unitId, 'u-crt');
    expect(
      [for (final p in line.product.prices) '${p.unitId} ${p.priceHt}'],
      ['u-crt 960', 'u-pce 42'],
    );
  });

  testWidgets('a request reads the depot only from /load-requests', (
    tester,
  ) async {
    final basket = SaleBasketCubit(
      SalesRepository(client),
      debounce: const Duration(milliseconds: 1),
    );
    addTearDown(basket.close);
    await pumpScreen(
      tester,
      ProductPickerScreen(
        source: LoadRequestPickSource(LoadRequestsRepository(client)),
        target: SaleBasketPickTarget(basket),
      ),
      locale: 'fr',
    );
    await scanAndAdd(tester);

    expect(paths().where((p) => p != '/pricing/preview').toSet(), {
      '/load-requests/products',
    });
    expect(basket.state.lines.single.unit.unitId, 'u-crt');
  });
}
