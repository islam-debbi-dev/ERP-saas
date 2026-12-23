import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/sales/data/models/sale.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/sale_result_view.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/truck/data/current_truck.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';

/// The packaging list does not answer.
bool noNetwork = false;

FakeReply api(RequestOptions o) {
  if (o.path == '/me/today') {
    return const FakeReply(200, {
      'day': '2026-11-22',
      'weekday': 0,
      'routes': <Object>[],
      'stops': <Object>[],
      'planned': 0,
      'visited': 0,
      'vehicle': {
        'id': 'v1',
        'code': 'CAM-01',
        'name': 'Hyundai HD35',
        'wilayaCode': 16,
      },
    });
  }
  if (o.path == '/pricing/preview') {
    return FakeReply(200, {
      'lines': [
        pricedLine(
          index: 0,
          qty: '10.000',
          lineHt: '9120.00',
          discountPct: '5.00',
          promotion: {'id': 'pr1', 'name': 'Ramadan -5 %'},
        ),
        pricedLine(index: 0, qty: '1.000', lineHt: '0.00', isFree: true),
        pricedLine(
          index: 1,
          qty: '6.000',
          lineHt: '252.00',
          unitId: 'u-pce',
          unitCode: 'PCE',
          unitPriceHt: '42.00',
        ),
      ],
      'totalHt': '9372.00',
      'totalTva': '1780.68',
      'totalTtc': '11152.68',
    });
  }
  if (o.path == '/packaging-types') {
    if (noNetwork) {
      return const FakeReply.fail(DioExceptionType.connectionError);
    }
    return const FakeReply(200, [
      {'id': 'pk1', 'name': 'Casier', 'depositValue': null, 'productCount': 3},
    ]);
  }
  return const FakeReply(404, {'code': 'NOT_FOUND', 'message': ''});
}

void main() {
  setUp(() {
    noNetwork = false;
    SharedPreferences.setMockInitialValues({});
    final client = ApiClient(
      dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
        ..httpClientAdapter = FakeAdapter(api),
    );
    getIt
      ..registerSingleton<ApiClient>(client)
      ..registerSingleton<SalesRepository>(SalesRepository(client))
      ..registerSingleton<CurrentTruck>(CurrentTruck(TodayRepository(client)));
  });
  tearDown(() => getIt.reset());

  final product = Product.fromJson(productJson());

  for (final locale in ['ar', 'fr', 'en']) {
    testWidgets('returned packaging without a connection in $locale', (
      tester,
    ) async {
      Future<void> open(String key) async {
        await pumpScreen(
          tester,
          SaleScreen(
            key: ValueKey(key),
            client: const BasketClient(
              id: 'c1',
              code: 'CL-001',
              name: 'El Baraka',
            ),
          ),
          locale: locale,
        );
        final cubit =
            tester.element(find.byType(ListView).first).read<SaleBasketCubit>()
              ..add(product, product.unitById('u-crt')!, Decimal.one);
        await tester.runAsync(cubit.priceNow);
        await tester.pumpAndSettle();
        await tester.drag(find.byType(ListView).first, const Offset(0, -900));
        await tester.pumpAndSettle();
        expectNoOverflow(tester);
      }

      final hint = find.textContaining(switch (locale) {
        'ar' => 'يحتاج إلى اتصال',
        'fr' => 'demandent une connexion',
        _ => 'needs a connection',
      });
      // Never read on this phone: the screen says why it is not there.
      noNetwork = true;
      await open('first');
      expect(hint, findsOneWidget);
      expect(find.text('Casier'), findsNothing);
      // Read once with the network, it is there without it.
      noNetwork = false;
      await open('online');
      expect(find.text('Casier'), findsOneWidget);
      noNetwork = true;
      await open('again');
      expect(find.text('Casier'), findsOneWidget);
      expect(hint, findsNothing);
    });
  }

  test('the packaging list of a company is not shown to another', () async {
    final repo = getIt<SalesRepository>();
    expect(await repo.packagingTypes('a'), hasLength(1));
    noNetwork = true;
    expect(await repo.packagingTypes('a'), hasLength(1));
    expect(await repo.packagingTypes('b'), isNull);
  });

  for (final locale in ['ar', 'fr']) {
    testWidgets(
      'basket with cartons, pièces and a promotion at 360 dp in $locale',
      (tester) async {
        await pumpScreen(
          tester,
          const SaleScreen(
            client: BasketClient(
              id: 'c1',
              code: 'CL-001',
              name: 'Supérette El Baraka Centre Commercial',
            ),
          ),
          locale: locale,
        );
        final cubit = tester
            .element(find.byType(ListView).first)
            .read<SaleBasketCubit>();
        cubit
          ..add(product, product.unitById('u-crt')!, Decimal.fromInt(10))
          ..add(product, product.unitById('u-pce')!, Decimal.fromInt(6));
        // Dio answers on real async I/O, outside the fake clock.
        await tester.runAsync(cubit.priceNow);
        await tester.pumpAndSettle();
        expect(find.byType(BasketLineTile), findsNWidgets(2));
        // M-06: a finger can hit the remove line button.
        final remove = find.widgetWithIcon(IconButton, Icons.delete_outline);
        expect(tester.getSize(remove.first).width, greaterThanOrEqualTo(48));
        expect(tester.getSize(remove.first).height, greaterThanOrEqualTo(48));
        // M-05: the promo name is one left to right run.
        expect(find.textContaining('\u2066Ramadan -5 %\u2069'), findsOneWidget);
        expectNoOverflow(tester);
        await tester.drag(find.byType(ListView).first, const Offset(0, -900));
        await tester.pumpAndSettle();
        expectNoOverflow(tester);
      },
    );

    testWidgets('the saved BL at 360 dp in $locale', (tester) async {
      await pumpScreen(
        tester,
        SaleResultView(
          result: SaleResult.fromJson(saleResultJson()),
          onDone: () {},
        ),
        locale: locale,
      );
      expect(find.text('BL-2026-000130'), findsOneWidget);
      await tester.drag(find.byType(ListView).first, const Offset(0, -900));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.location_off_outlined), findsOneWidget);
      expectNoOverflow(tester);
    });
  }
}
