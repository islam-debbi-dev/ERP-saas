import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/kpi_card.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_result.dart';
import '../../../core/paging/load_cubit.dart';
import '../../main_screen/ui/widgets/custom_bottom_navigation.dart';
import '../../routes/data/route_days.dart';
import '../../stats/data/stats_models.dart';
import '../data/field_home_repository.dart';
import '../logic/field_home.dart';

/// The field home's parts (phase 40g): the date strip, the month card,
/// the per product bars and the stops of another date. Every count, %,
/// amount and status is the API's; these widgets only draw them.

const _num = TextStyle(
  fontWeight: FontWeight.w700,
  fontFeatures: [FontFeature.tabularFigures()],
);

/// A figure of [unit] ('DA' or a quantity), isolated left to right.
String _fig(Decimal v, String unit) => KpiFormat.value(v, unit);

/// The weekday of an Algiers date (display only), 0 = Sunday as the API.
int _weekday(String isoDay) {
  final p = isoDay.split('-').map(int.parse).toList();
  return DateTime.utc(p[0], p[1], p[2], 12).weekday % 7;
}

/// `10/03`, left to right.
String _dayMonth(String isoDay) =>
    Money.ltr('${isoDay.substring(8, 10)}/${isoDay.substring(5, 7)}');

// ───────────────────────────── date strip ─────────────────────────────────

/// 7 days back, today, 7 days ahead; each date shows its route name and
/// visited / planned. The oldest date is at the reading start (left in
/// French, right in Arabic). Today is selected first and scrolled into view.
class DateStripBar extends StatefulWidget {
  const DateStripBar({
    super.key,
    required this.days,
    required this.selected,
    required this.onPick,
  });

  final List<StripDay> days;
  final String selected;
  final ValueChanged<String> onPick;

  static const itemWidth = 96.0;

  @override
  State<DateStripBar> createState() => _DateStripBarState();
}

class _DateStripBarState extends State<DateStripBar> {
  final _todayKey = GlobalKey();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final ctx = _todayKey.currentContext;
      if (ctx != null && mounted) {
        Scrollable.ensureVisible(ctx, alignment: 0.5);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: context.tr('home.strip_label'),
      container: true,
      child: SingleChildScrollView(
        key: const Key('date-strip'),
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(
          horizontal: AppSpacing.md,
          vertical: AppSpacing.sm,
        ),
        child: Row(
          children: [
            for (final d in widget.days)
              Padding(
                key: d.kind == DayKind.today ? _todayKey : null,
                padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xs),
                child: _StripItem(
                  day: d,
                  selected: d.date == widget.selected,
                  onTap: () => widget.onPick(d.date),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _StripItem extends StatelessWidget {
  const _StripItem({
    required this.day,
    required this.selected,
    required this.onTap,
  });

  final StripDay day;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final fg = selected ? scheme.onPrimary : context.textMain;
    final muted = selected ? scheme.onPrimary : context.textMuted;
    final route = day.day;
    final isToday = day.kind == DayKind.today;
    final top = isToday
        ? context.tr('home.today')
        : context.tr('home.wd_${_weekday(day.date)}');
    final name = route == null
        ? context.tr('home.no_route_short')
        : route.routes.map((r) => r.name).join(' · ');
    final counts = route == null
        ? null
        : Money.ltr('${route.visited} / ${route.planned}');
    return Semantics(
      button: true,
      selected: selected,
      label:
          '$top ${AlgiersDay.display(day.date)}, $name${counts == null ? '' : ', ${context.tr('today.progress', args: {'visited': route!.visited, 'planned': route.planned})}'}',
      excludeSemantics: true,
      child: Material(
        key: Key('strip-${day.date}'),
        color: selected ? scheme.primary : Theme.of(context).cardColor,
        shape: RoundedRectangleBorder(
          borderRadius: AppRadius.mdAll,
          side: BorderSide(
            color: isToday ? scheme.primary : context.fieldBorder,
            width: isToday ? 2 : 1,
          ),
        ),
        child: InkWell(
          borderRadius: AppRadius.mdAll,
          onTap: onTap,
          child: SizedBox(
            width: DateStripBar.itemWidth,
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppSpacing.sm,
                vertical: AppSpacing.sm,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    top,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.body.copyWith(
                      color: muted,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  Text(
                    _dayMonth(day.date),
                    style: AppTextStyles.bodyLarge
                        .copyWith(color: fg)
                        .merge(_num),
                  ),
                  Text(
                    name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.body.copyWith(color: muted),
                  ),
                  Text(
                    counts ?? ' ',
                    style: AppTextStyles.body.copyWith(color: fg).merge(_num),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// ───────────────────────────── the month ──────────────────────────────────

/// The part of the month the home draws: DA objectif first, else caisses
/// (the API's `basis` rule of the member card). Null: no objectif.
class MonthGoal {
  const MonthGoal(this.figures, this.unit);

  final ObjectiveFigures figures;

  /// 'DA' or 'QTY' (caisses).
  final String unit;

  static MonthGoal? of(ObjectivesStats s) {
    if (s.totals.da.objectif != null && s.totals.da.percent != null) {
      return MonthGoal(s.totals.da, 'DA');
    }
    if (s.totals.caisses.objectif != null && s.totals.caisses.percent != null) {
      return MonthGoal(s.totals.caisses, 'QTY');
    }
    return null;
  }
}

/// "Mon mois": % of his objectif (big), réalisé, reste à faire par jour,
/// then Nb BL (vendeur) or the visits with commande of today and the BL of
/// his commandes (pré-vendeur: gap G1, the app never counts commandes).
/// "Mis à jour à 09:05" under the month: the phone's local time of the
/// last read of `/stats/objectives` (the home reads it at most every 10
/// minutes on a return from a client).
class MonthUpdatedAt extends StatelessWidget {
  const MonthUpdatedAt({super.key, required this.at});

  final DateTime at;

  @override
  Widget build(BuildContext context) {
    String two(int v) => v.toString().padLeft(2, '0');
    return Text(
      context.tr(
        'home.month_updated_at',
        args: {'time': Money.ltr('${two(at.hour)}:${two(at.minute)}')},
      ),
      key: const Key('home-month-updated'),
      style: AppTextStyles.body.copyWith(color: context.textMuted),
    );
  }
}

class MonthCard extends StatelessWidget {
  const MonthCard({
    super.key,
    required this.month,
    required this.prevendeur,
    this.todayRoute,
  });

  final ObjectivesStats month;
  final bool prevendeur;
  final RouteDay? todayRoute;

  @override
  Widget build(BuildContext context) {
    final goal = MonthGoal.of(month);
    final f = goal?.figures;
    return AppCard(
      key: const Key('home-month'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(context.tr('home.month_title'), style: AppTextStyles.h3),
          Text(
            context.tr('home.days_left', args: {'left': month.calendar.left}),
            style: AppTextStyles.body.copyWith(color: context.textMuted),
          ),
          const SizedBox(height: AppSpacing.md),
          if (goal == null)
            Row(
              key: const Key('home-no-objectif'),
              children: [
                Icon(Icons.flag_outlined, color: context.textMuted),
                const SizedBox(width: AppSpacing.sm),
                Expanded(
                  child: Text(
                    context.tr('kpi.noObjectif'),
                    style: AppTextStyles.bodyLarge.copyWith(
                      color: context.textMuted,
                    ),
                  ),
                ),
              ],
            )
          else
            Column(
              key: const Key('home-objectif'),
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  context.tr('home.objectif_title'),
                  style: AppTextStyles.body.copyWith(color: context.textMuted),
                ),
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.end,
                  spacing: AppSpacing.sm,
                  children: [
                    Text(
                      KpiFormat.percent(f!.percent!),
                      style: TextStyle(
                        fontSize: KpiFormat.figureSize,
                        fontWeight: FontWeight.w800,
                        height: 1.1,
                        color: context.textMain,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text(
                        context.tr('home.done_of_objectif'),
                        style: AppTextStyles.bodyLarge.copyWith(
                          color: context.textMuted,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: AppSpacing.sm),
                KpiBar(
                  percent: f.percent!,
                  label: context.tr('home.objectif_title'),
                ),
                const SizedBox(height: AppSpacing.md),
                FigureRow(
                  label: context.tr('kpi.objectif'),
                  value: _fig(f.objectif!, goal.unit),
                ),
                if (f.realisation != null)
                  FigureRow(
                    label: context.tr('home.realise'),
                    value: _fig(f.realisation!, goal.unit),
                  ),
                if (f.remainingPerDay != null)
                  FigureRow(
                    key: const Key('home-remaining'),
                    label: context.tr('home.remaining_per_day'),
                    value: _fig(f.remainingPerDay!, goal.unit),
                    strong: true,
                  ),
              ],
            ),
          const SizedBox(height: AppSpacing.md),
          Divider(height: 1, color: context.fieldBorder),
          const SizedBox(height: AppSpacing.md),
          if (prevendeur) ...[
            if (todayRoute != null)
              _CountRow(
                key: const Key('home-orders-today'),
                icon: Icons.receipt_long_outlined,
                label: context.tr('home.orders_today'),
                value: '${todayRoute!.productive}',
              ),
            _CountRow(
              key: const Key('home-orders-bl'),
              icon: Icons.receipt_outlined,
              label: context.tr('home.orders_bl'),
              value: Qty.format(month.totals.nbBl),
            ),
          ] else
            _CountRow(
              key: const Key('home-nb-bl'),
              icon: Icons.receipt_outlined,
              label: context.tr('home.nb_bl'),
              value: Qty.format(month.totals.nbBl),
            ),
        ],
      ),
    );
  }
}

/// A label and its figure on one line; the figure goes under the label when
/// the line is too short.
class FigureRow extends StatelessWidget {
  const FigureRow({
    super.key,
    required this.label,
    required this.value,
    this.strong = false,
  });

  final String label;
  final String value;
  final bool strong;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: AppSpacing.xxs),
    child: Wrap(
      alignment: WrapAlignment.spaceBetween,
      spacing: AppSpacing.md,
      children: [
        Text(
          label,
          style: (strong ? AppTextStyles.bodyLarge : AppTextStyles.body)
              .copyWith(color: strong ? context.textMain : context.textMuted),
        ),
        Text(
          value.replaceAll(Money.thousandsSeparator, Money.currencySpace),
          maxLines: 1,
          softWrap: false,
          style: (strong ? AppTextStyles.bodyLarge : AppTextStyles.body).merge(
            _num,
          ),
        ),
      ],
    ),
  );
}

class _CountRow extends StatelessWidget {
  const _CountRow({
    super.key,
    required this.icon,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: AppSpacing.xs),
    child: Row(
      children: [
        Icon(icon, color: context.textMain),
        const SizedBox(width: AppSpacing.sm),
        Expanded(child: Text(label, style: AppTextStyles.bodyLarge)),
        const SizedBox(width: AppSpacing.sm),
        Text(
          value,
          textDirection: TextDirection.ltr,
          style: AppTextStyles.h2.merge(_num),
        ),
      ],
    ),
  );
}

/// % per product, big bars, in the API's order: caisses when the product
/// has a caisses objectif, else DA, else "pas d'objectif".
class ProductsCard extends StatelessWidget {
  const ProductsCard({
    super.key,
    required this.products,
    this.titleKey = 'home.products_title',
  });

  final List<ObjectiveRow> products;
  final String titleKey;

  @override
  Widget build(BuildContext context) {
    return AppCard(
      key: const Key('home-products'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(context.tr(titleKey), style: AppTextStyles.h3),
          for (final p in products) ...[
            const SizedBox(height: AppSpacing.md),
            _ProductRow(row: p),
          ],
        ],
      ),
    );
  }
}

class _ProductRow extends StatelessWidget {
  const _ProductRow({required this.row});

  final ObjectiveRow row;

  @override
  Widget build(BuildContext context) {
    final caisses = row.caisses.percent != null;
    final f = caisses ? row.caisses : row.da;
    final label = row.label ?? row.id;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Text(
                label,
                key: const Key('home-product-label'),
                style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w600),
              ),
            ),
            if (f.percent != null) ...[
              const SizedBox(width: AppSpacing.sm),
              Text(
                KpiFormat.percent(f.percent!),
                style: AppTextStyles.bodyLarge.merge(_num),
              ),
            ],
          ],
        ),
        const SizedBox(height: AppSpacing.xs),
        if (f.percent == null)
          Text(
            context.tr('home.no_product_objectif'),
            style: AppTextStyles.body.copyWith(color: context.textMuted),
          )
        else ...[
          KpiBar(percent: f.percent!, label: label),
          if (f.realisation != null && f.objectif != null) ...[
            const SizedBox(height: AppSpacing.xxs),
            Text(
              context
                  .tr(
                    caisses ? 'home.product_of' : 'home.product_of_da',
                    args: {
                      'done': _fig(f.realisation!, caisses ? 'QTY' : 'DA'),
                      'target': _fig(f.objectif!, caisses ? 'QTY' : 'DA'),
                    },
                  )
                  .replaceAll(Money.thousandsSeparator, Money.currencySpace),
              style: AppTextStyles.body.copyWith(color: context.textMuted),
            ),
          ],
        ],
      ],
    );
  }
}

/// A part of the home that did not load: say so, offer to retry.
class SectionFailed extends StatelessWidget {
  const SectionFailed({super.key, required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => AppCard(
    child: Row(
      children: [
        Icon(Icons.cloud_off_outlined, color: context.textMuted),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: Text(
            context.tr('home.section_failed'),
            style: AppTextStyles.body,
          ),
        ),
        TextButton(
          style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
          onPressed: onRetry,
          child: Text(context.tr('common.retry')),
        ),
      ],
    ),
  );
}

// ───────────────────────────── another date ───────────────────────────────

/// The stops of a date other than today, in order, with their status chips.
/// A past day is read only (nothing to tap); a future day opens the client.
/// The stops of the dates already read, kept by the screen for its life
/// (perf P4). Today is never kept: its visits change while the day runs.
/// The screen clears it on pull to refresh and after a day edit.
class DayStopsCache {
  final Map<String, List<RouteDayView>> _views = {};

  List<RouteDayView>? of(String date) => _views[date];

  void put(String date, List<RouteDayView> views) => _views[date] = views;

  void remove(String date) => _views.remove(date);

  void clear() => _views.clear();
}

class DayStopsView extends StatelessWidget {
  const DayStopsView({
    super.key,
    required this.strip,
    this.onOpenClient,
    this.loader,
    this.cache,
    this.noRouteMessageKey = 'home.no_route_message',
  });

  /// The screen's dates already read; null = always read.
  final DayStopsCache? cache;

  final StripDay strip;

  /// What a day without a route says (a lead reads a member's day).
  final String noRouteMessageKey;
  final void Function(String clientId)? onOpenClient;

  /// Reads the stops of the day's routes; the caller's own days
  /// (`/me/routes/:id/days/:date`) when null. A lead passes the member's
  /// (`/routes/:id/days/:date`).
  final Future<ApiResult<List<RouteDayView>>> Function(RouteDay day)? loader;

  @override
  Widget build(BuildContext context) {
    final day = strip.day;
    if (day == null || day.routes.isEmpty) {
      return ListView(
        padding: const EdgeInsets.only(top: AppSpacing.xxl),
        children: [
          AppEmptyState(
            icon: Icons.event_busy_outlined,
            title: context.tr('home.no_route_title'),
            message: context.tr(noRouteMessageKey),
          ),
        ],
      );
    }
    final keep = strip.kind != DayKind.today ? cache : null;
    Future<ApiResult<List<RouteDayView>>> read() async {
      final hit = keep?.of(day.date);
      if (hit != null) return Success(hit);
      final r = await (loader ?? getIt<FieldHomeRepository>().stopsOf)(day);
      if (r is Success<List<RouteDayView>>) keep?.put(day.date, r.data);
      return r;
    }

    return BlocProvider(
      create: (_) => LoadCubit<List<RouteDayView>>(read)..load(),
      child:
          BlocBuilder<
            LoadCubit<List<RouteDayView>>,
            LoadState<List<RouteDayView>>
          >(
            builder: (context, state) {
              final cubit = context.read<LoadCubit<List<RouteDayView>>>();
              return LoadStateView<List<RouteDayView>>(
                state: state,
                onRetry: cubit.load,
                skeleton: const ListSkeleton(),
                builder: (context, views) => RefreshIndicator(
                  onRefresh: () {
                    cache?.remove(day.date);
                    return cubit.load();
                  },
                  child: _DayList(
                    strip: strip,
                    views: views,
                    onOpenClient: strip.kind == DayKind.past
                        ? null
                        : onOpenClient,
                  ),
                ),
              );
            },
          ),
    );
  }
}

class _DayList extends StatelessWidget {
  const _DayList({required this.strip, required this.views, this.onOpenClient});

  final StripDay strip;
  final List<RouteDayView> views;
  final void Function(String clientId)? onOpenClient;

  @override
  Widget build(BuildContext context) {
    final past = strip.kind == DayKind.past;
    final today = strip.kind == DayKind.today;
    return ListView(
      key: const Key('day-list'),
      padding: EdgeInsetsDirectional.fromSTEB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        CustomBottomNavigation.listEnd(context),
      ),
      children: [
        // Today (a lead's view of a member) needs no note.
        if (!today) _DayNote(past: past),
        for (final v in views) ...[
          AppSpacing.gapMd,
          _DayRouteHeader(view: v, past: past || today),
          for (final s in v.stops) ...[
            AppSpacing.gapSm,
            DayStopTile(stop: s, onOpenClient: onOpenClient),
          ],
          if (v.offPlan.isNotEmpty) ...[
            AppSpacing.gapMd,
            Text(context.tr('home.off_plan_title'), style: AppTextStyles.h3),
            for (final s in v.offPlan) ...[
              AppSpacing.gapSm,
              DayStopTile(stop: s, onOpenClient: onOpenClient),
            ],
          ],
        ],
      ],
    );
  }
}

class _DayNote extends StatelessWidget {
  const _DayNote({required this.past});

  final bool past;

  @override
  Widget build(BuildContext context) => Container(
    key: past ? const Key('day-readonly') : const Key('day-future'),
    padding: const EdgeInsets.all(AppSpacing.md),
    decoration: BoxDecoration(
      color: context.fieldBorder.withValues(alpha: 0.4),
      borderRadius: AppRadius.mdAll,
    ),
    child: Row(
      children: [
        Icon(
          past ? Icons.lock_outline : Icons.event_outlined,
          color: context.textMain,
        ),
        const SizedBox(width: AppSpacing.sm),
        Expanded(
          child: Text(
            context.tr(past ? 'home.past_readonly' : 'home.future_note'),
            style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w600),
          ),
        ),
      ],
    ),
  );
}

class _DayRouteHeader extends StatelessWidget {
  const _DayRouteHeader({required this.view, required this.past});

  final RouteDayView view;
  final bool past;

  @override
  Widget build(BuildContext context) {
    final r = view.route;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(r.name, style: AppTextStyles.h3),
        Text(
          [
            if (r.segment != null) r.segment!.name,
            past
                ? context.tr(
                    'today.progress',
                    args: {'visited': view.visited, 'planned': view.planned},
                  )
                : context.tr(
                    'home.planned_count',
                    args: {'planned': view.planned},
                  ),
          ].join(' · '),
          style: AppTextStyles.body.copyWith(color: context.textMuted),
        ),
      ],
    );
  }
}

/// A stop of a dated route: position, client, commune, status chips.
class DayStopTile extends StatelessWidget {
  const DayStopTile({super.key, required this.stop, this.onOpenClient});

  final DayStop stop;
  final void Function(String clientId)? onOpenClient;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final c = stop.client;
    final chips = stopChips(stop);
    return AppCard(
      key: const Key('day-stop'),
      onTap: onOpenClient == null ? null : () => onOpenClient!(c.id),
      padding: const EdgeInsets.all(AppSpacing.md),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: AppSpacing.minTouch),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            CircleAvatar(
              radius: 16,
              backgroundColor: scheme.primary.withValues(alpha: 0.12),
              child: stop.position == null
                  ? Icon(Icons.more_horiz, size: 18, color: scheme.primary)
                  : Text(
                      '${stop.position}',
                      style: AppTextStyles.body.copyWith(
                        color: scheme.primary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
            ),
            AppSpacing.gapMd,
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    c.name,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.bodyLarge.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  Text(
                    [c.code, if (c.commune != null) c.commune!].join(' · '),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.body.copyWith(
                      color: context.textMuted,
                    ),
                  ),
                  if (chips.isNotEmpty) ...[
                    const SizedBox(height: AppSpacing.xs),
                    Wrap(
                      spacing: AppSpacing.xs,
                      runSpacing: AppSpacing.xs,
                      children: [
                        for (final ch in chips) StopChipView(chip: ch),
                      ],
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Icon and word, tinted by meaning (never colour alone).
class StopChipView extends StatelessWidget {
  const StopChipView({super.key, required this.chip});

  final StopChip chip;

  static Color colorOf(BuildContext context, StopChip c) => switch (c) {
    StopChip.sale || StopChip.order => AppColors.success,
    StopChip.noSale => AppColors.warning,
    StopChip.notVisited => context.textMuted,
    StopChip.added || StopChip.offPlan => AppColors.info,
  };

  @override
  Widget build(BuildContext context) {
    final color = colorOf(context, chip);
    return Container(
      key: Key('chip-${chip.name}'),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.sm,
        vertical: AppSpacing.xxs,
      ),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        border: Border.all(color: color.withValues(alpha: 0.6)),
        borderRadius: AppRadius.pillAll,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(chip.icon, size: 16, color: color),
          const SizedBox(width: AppSpacing.xs),
          Flexible(
            child: Text(
              context.tr(chip.labelKey),
              style: AppTextStyles.body.copyWith(
                color: context.textMain,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
