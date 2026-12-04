import 'package:flutter/material.dart';

import '../../routes/data/route_days.dart';

/// The date strip of the field home (phase 40g): 7 days back, today, 7 days
/// ahead. "Today" is the API's own Algiers day (`GET /me/today`), never the
/// phone's clock; dates are `YYYY-MM-DD` and the steps are calendar days.
class DateStrip {
  DateStrip._();

  static const back = 7;
  static const ahead = 7;

  /// [isoDay] moved by [days] calendar days (noon UTC: no clock shift).
  static String addDays(String isoDay, int days) {
    final p = isoDay.split('-').map(int.parse).toList();
    final t = DateTime.utc(p[0], p[1], p[2] + days, 12);
    String two(int v) => v.toString().padLeft(2, '0');
    return '${t.year.toString().padLeft(4, '0')}-${two(t.month)}-${two(t.day)}';
  }

  /// The strip's dates, oldest first (the reading direction puts the oldest
  /// at the start: left in French, right in Arabic).
  static List<String> range(String today) => [
    for (var i = -back; i <= ahead; i++) addDays(today, i),
  ];

  static String from(String today) => addDays(today, -back);
  static String to(String today) => addDays(today, ahead);

  /// The month of [isoDay], `YYYY-MM` (the objectives period).
  static String period(String isoDay) => isoDay.substring(0, 7);
}

enum DayKind { past, today, future }

/// Dates are `YYYY-MM-DD`: they compare as text.
DayKind dayKind(String date, String today) {
  final c = date.compareTo(today);
  return c < 0
      ? DayKind.past
      : c == 0
      ? DayKind.today
      : DayKind.future;
}

/// One date of the strip with the route day the API sent for it (null: no
/// route that day).
class StripDay {
  const StripDay({required this.date, required this.kind, this.day});

  final String date;
  final DayKind kind;
  final RouteDay? day;
}

/// The strip's dates with their route days (`GET /me/routes` sends only the
/// dates a route runs, newest first).
List<StripDay> stripDays(String today, List<RouteDay> items) {
  final byDate = {for (final d in items) d.date: d};
  return [
    for (final date in DateStrip.range(today))
      StripDay(date: date, kind: dayKind(date, today), day: byDate[date]),
  ];
}

/// The chips of a stop of a dated route: its status, then "ajouté" or
/// "hors plan". Icon and word, never colour alone.
enum StopChip {
  notVisited('home.chip_not_visited', Icons.radio_button_unchecked),
  sale('home.chip_sale', Icons.point_of_sale_outlined),
  order('home.chip_order', Icons.receipt_long_outlined),
  noSale('home.chip_no_sale', Icons.do_not_disturb_on_outlined),
  added('home.chip_added', Icons.add_location_alt_outlined),
  offPlan('home.chip_off_plan', Icons.wrong_location_outlined);

  const StopChip(this.labelKey, this.icon);

  final String labelKey;
  final IconData icon;
}

/// The API's status as chips. A status this app does not know draws no
/// word rather than a wrong one.
List<StopChip> stopChips(DayStop stop) => [
  ?switch (stop.status) {
    DayStopStatus.notVisited => StopChip.notVisited,
    DayStopStatus.visitedSale => StopChip.sale,
    DayStopStatus.visitedOrder => StopChip.order,
    DayStopStatus.visitedNoSale => StopChip.noSale,
    _ => null,
  },
  if (stop.added) StopChip.added,
  if (stop.offPlan) StopChip.offPlan,
];
