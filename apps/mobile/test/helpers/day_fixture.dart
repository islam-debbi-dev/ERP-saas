import 'package:orvynt_starter/core/helpers/algiers_day.dart';

import 'fake_offline_api.dart';
import 'fixtures.dart';

const c1 = '11111111-1111-4111-8111-111111111111';
const c2 = '22222222-2222-4222-8222-222222222222';
const truckId = 'v1';

/// A morning's `GET /sync/*`: two clients, two products, a 10 + 1, a truck.
Map<String, Json> dayFixture(
  DateTime now, {
  Json settings = const {},
  List<String> recorded = const [],
}) {
  final day = AlgiersDay.of(now);
  Json product(String id, String name, String barcode) {
    final p = productJson(id: id, designation: name);
    final units = (p['units'] as List<dynamic>).cast<Json>();
    return {
      ...p,
      'reference': 'REF-$id',
      'units': [
        for (final u in units)
          {
            ...u,
            'barcode': u['unitId'] == 'u-pce' ? barcode : null,
            'factorToBase': u['unitId'] == 'u-pce' ? '1.000' : '24.000',
          },
      ],
      'prices': [
        {'unitId': 'u-crt', 'priceLevelId': 'pl1', 'priceHt': '960.00'},
        {'unitId': 'u-crt', 'priceLevelId': 'pl2', 'priceHt': '900.00'},
        {'unitId': 'u-pce', 'priceLevelId': 'pl1', 'priceHt': '42.00'},
      ],
    };
  }

  final near = {'lat': 36.75, 'lng': 3.05};
  final clients = [
    clientJson(id: c1, balance: '45000.00', location: near),
    {
      ...clientJson(
        id: c2,
        name: 'Épicerie Zohra',
        balance: '0.00',
        creditLimit: null,
      ),
      'code': 'CL-002',
      'phone': '0770 00 00 00',
      'priceLevelId': 'pl2',
    },
  ];
  return {
    'settings': {
      'name': 'Grossiste Demo',
      'assujettiTva': true,
      'creditLimitMode': 'WARN',
      'negativeStockMode': 'WARN',
      'maxDiscountPct': '5.00',
      'geoCheckEnabled': false,
      'geoCheckMode': 'FLAG',
      'geoRadiusM': 150,
      'geoMaxAccuracyM': 200,
      'geoPositionRequired': false,
      'defaultPriceLevelId': 'pl1',
      'user': {'id': 'u1', 'fullName': 'Vendeur', 'permissions': <String>[]},
      ...settings,
    },
    'promotions': {
      'enabled': true,
      'from': day,
      'to': day,
      'items': [
        {
          'id': 'promo1',
          'name': '10 + 1',
          'type': 'FREE_UNITS',
          'priority': 0,
          'createdAt': '2026-01-01T00:00:00.000Z',
          'validFrom': day,
          'validTo': day,
          'active': true,
          'clientScope': 'ALL',
          'clientIds': <String>[],
          'buyProductId': 'p1',
          'buyQtyBase': '240',
          'freeProductId': 'p1',
          'freeUnitId': 'u-crt',
          'freeQty': '1',
          'repeatable': true,
          'productIds': <String>[],
          'categoryIds': <String>[],
        },
      ],
    },
    'catalog': {
      'items': [
        product('p1', 'Eau minérale 1,5 L', '6130000000011'),
        product('p2', 'Jus orange 1 L', '6130000000028'),
      ],
    },
    'clients': {'items': clients, 'recorded': recorded},
    'day': {
      'today': {
        'day': day,
        'weekday': 2,
        'vehicle': {'id': truckId, 'code': 'CAM-01', 'name': 'HD35'},
        'routes': [
          {'id': 'r1', 'name': 'Bab Ezzouar', 'segment': null},
        ],
        'stops': [
          {
            'routeId': 'r1',
            'position': 1,
            'client': {'id': c1, 'code': 'CL-001', 'name': 'El Baraka'},
            'balance': '45000.00',
            'visitedToday': false,
            'today': {'saleId': null, 'orderId': null, 'paymentId': null},
          },
        ],
        'planned': 1,
        'visited': 0,
      },
      'myDay': {
        'day': day,
        'vehicle': {'id': truckId, 'code': 'CAM-01', 'name': 'HD35'},
        'session': null,
        'expected': {
          'fromSales': '100.00',
          'fromVersements': '0.00',
          'total': '100.00',
        },
        'stock': [
          {
            'productId': 'p1',
            'reference': 'REF-p1',
            'designation': 'Eau minérale 1,5 L',
            'unitCode': 'PCE',
            'qtyBase': '480.000',
          },
        ],
        'transfers': <Object>[],
      },
      'routes': {
        'items': [
          {'date': day, 'routes': <Object>[], 'planned': 1, 'visited': 0},
        ],
        'nextCursor': null,
      },
      'sellsProductIds': null,
      'recorded': recorded,
      'prefixTaken': false,
    },
  };
}
