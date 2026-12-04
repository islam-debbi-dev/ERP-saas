import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/routes/data/route_days.dart';
import 'package:orvynt_starter/features/today/logic/field_home.dart';

DayStop _stop({
  String? status,
  bool added = false,
  bool offPlan = false,
  bool paymentOnly = false,
}) => DayStop(
  client: const DayStopClient(id: 'c1', code: 'C1', name: 'Client 1'),
  position: offPlan ? null : 1,
  status: status,
  added: added,
  offPlan: offPlan,
  paymentOnly: paymentOnly,
);

void main() {
  group('date strip range', () {
    test('7 days back, today, 7 days ahead, oldest first', () {
      final r = DateStrip.range('2027-03-10');
      expect(r, hasLength(15));
      expect(r.first, '2027-03-03');
      expect(r[7], '2027-03-10');
      expect(r.last, '2027-03-17');
    });

    test('crosses a month and a year end', () {
      expect(DateStrip.range('2027-03-02').first, '2027-02-23');
      final r = DateStrip.range('2026-12-29');
      expect(r.last, '2027-01-05');
      expect(r.first, '2026-12-22');
    });

    test('crosses a leap day', () {
      final r = DateStrip.range('2028-03-01');
      expect(r[6], '2028-02-29');
    });

    test('every date is one day after the previous one (no clock shift)', () {
      final r = DateStrip.range('2027-10-30');
      for (var i = 1; i < r.length; i++) {
        expect(DateStrip.addDays(r[i - 1], 1), r[i]);
      }
    });

    test('from and to are the two ends', () {
      expect(DateStrip.from('2027-03-10'), '2027-03-03');
      expect(DateStrip.to('2027-03-10'), '2027-03-17');
    });

    test('a date is past, today or future against the API day', () {
      expect(dayKind('2027-03-09', '2027-03-10'), DayKind.past);
      expect(dayKind('2027-03-10', '2027-03-10'), DayKind.today);
      expect(dayKind('2027-03-11', '2027-03-10'), DayKind.future);
      expect(dayKind('2026-12-31', '2027-01-01'), DayKind.past);
    });

    test('each date of the strip carries its route day from the API', () {
      const run = RouteDay(
        date: '2027-03-09',
        weekday: 2,
        planned: 2,
        routes: [RouteDayRoute(id: 'r1', name: 'Route 19', planned: 2)],
      );
      final days = stripDays('2027-03-10', const [run]);
      expect(days, hasLength(15));
      expect(days[6].date, '2027-03-09');
      expect(days[6].day, run);
      expect(days[7].kind, DayKind.today);
      expect(days[7].day, isNull);
      expect(days.where((d) => d.day != null), hasLength(1));
    });

    test('a route day outside the range is left out', () {
      const far = RouteDay(date: '2027-04-01', weekday: 4);
      final days = stripDays('2027-03-10', const [far]);
      expect(days.where((d) => d.day != null), isEmpty);
    });

    test('the month of the API day', () {
      expect(DateStrip.period('2027-03-10'), '2027-03');
    });
  });

  group('status chips', () {
    test('each status has its own chip', () {
      expect(stopChips(_stop(status: DayStopStatus.notVisited)), [
        StopChip.notVisited,
      ]);
      expect(stopChips(_stop(status: DayStopStatus.visitedSale)), [
        StopChip.sale,
      ]);
      expect(stopChips(_stop(status: DayStopStatus.visitedOrder)), [
        StopChip.order,
      ]);
      expect(stopChips(_stop(status: DayStopStatus.visitedNoSale)), [
        StopChip.noSale,
      ]);
    });

    test('an added stop shows "ajouté" after its status', () {
      expect(stopChips(_stop(status: DayStopStatus.notVisited, added: true)), [
        StopChip.notVisited,
        StopChip.added,
      ]);
    });

    test('an off plan visit shows "hors plan" after its status', () {
      expect(
        stopChips(_stop(status: DayStopStatus.visitedSale, offPlan: true)),
        [StopChip.sale, StopChip.offPlan],
      );
    });

    test('an unknown or missing status draws no status word', () {
      expect(stopChips(_stop(status: 'SOMETHING_NEW')), isEmpty);
      expect(stopChips(_stop()), isEmpty);
      expect(stopChips(_stop(added: true)), [StopChip.added]);
    });

    test('every chip has an icon and a string key', () {
      for (final c in StopChip.values) {
        expect(c.icon, isNotNull);
        expect(c.labelKey, startsWith('home.chip_'));
      }
      final icons = StopChip.values.map((c) => c.icon).toSet();
      expect(icons, hasLength(StopChip.values.length));
    });
  });
}
