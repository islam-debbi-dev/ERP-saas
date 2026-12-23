import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../../../core/components/widgets/kpi_card.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/components/widgets/load_state_view.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/paging/load_cubit.dart';
import '../../../core/session/session_cubit.dart';
import '../../stats/data/stats_models.dart';
import '../../stats/data/stats_repository.dart';
import '../../today/ui/field_home_widgets.dart'
    show FigureRow, ProductsCard, SectionFailed;
import '../data/objectives.dart';

/// "Objectifs" (INCENTIVES): this month's targets with their progress, as
/// the API computes them live. The DA, caisses and Nb BL targets come first,
/// with the figures of the home; then the bonus targets.
class ObjectivesScreen extends StatelessWidget {
  const ObjectivesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final withMonth =
        context.read<SessionCubit>().state.user?.hasFeature(
          Feature.distributionStats,
        ) ??
        false;
    return BlocProvider(
      create: (_) => LoadCubit<MyMonthTargets>(
        () => MyMonthTargets.load(
          getIt<ObjectivesRepository>(),
          stats: withMonth ? getIt<StatsRepository>() : null,
        ),
      )..load(),
      child: Scaffold(
        appBar: AppBar(title: Text(context.tr('objectives.title'))),
        body: BlocBuilder<LoadCubit<MyMonthTargets>, LoadState<MyMonthTargets>>(
          builder: (context, state) => LoadStateView<MyMonthTargets>(
            state: state,
            onRetry: context.read<LoadCubit<MyMonthTargets>>().load,
            skeleton: const ListSkeleton(rows: 3, rowHeight: 120),
            builder: (context, data) {
              final month = monthTargetCards(data.month);
              return RefreshIndicator(
                onRefresh: context.read<LoadCubit<MyMonthTargets>>().load,
                child: ListView(
                  padding: const EdgeInsets.all(AppSpacing.lg),
                  children: [
                    Text(
                      context.tr(
                        'objectives.header',
                        args: {
                          'period': data.bonus.period,
                          'days': data.bonus.daysLeft,
                        },
                      ),
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    Text(
                      context.tr(
                        'objectives.updated',
                        args: {'time': AlgiersDay.time(data.bonus.loadedAt)},
                      ),
                      style: Theme.of(
                        context,
                      ).textTheme.bodySmall?.copyWith(color: context.textMuted),
                    ),
                    AppSpacing.gapLg,
                    if (data.monthFailed) ...[
                      SectionFailed(
                        onRetry: context.read<LoadCubit<MyMonthTargets>>().load,
                      ),
                      AppSpacing.gapMd,
                    ],
                    for (final card in month) ...[card, AppSpacing.gapMd],
                    if (data.bonus.items.isEmpty &&
                        month.isEmpty &&
                        !data.monthFailed)
                      AppEmptyState(
                        icon: Icons.flag_outlined,
                        title: context.tr('objectives.none'),
                      )
                    else
                      for (final o in data.bonus.items) ...[
                        ObjectiveCard(objective: o),
                        AppSpacing.gapMd,
                      ],
                  ],
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

/// The cards of the targets set in DA, caisses and Nb BL: the totals, then the
/// families and the products that have one. Empty when nothing is set.
List<Widget> monthTargetCards(ObjectivesStats? month) {
  if (month == null) return const [];
  List<ObjectiveRow> set(List<ObjectiveRow> rows) => [
    for (final r in rows)
      if (r.caisses.objectif != null || r.da.objectif != null) r,
  ];
  final t = month.totals;
  final families = set(month.families);
  final products = set(month.products);
  return [
    for (final (labelKey, figures, unit) in [
      ('kpi.m_caTtc', t.da, 'DA'),
      ('kpi.m_caisses', t.caisses, 'QTY'),
      ('kpi.m_nbBl', t.factures, 'QTY'),
    ])
      if (figures.objectif != null)
        MonthTargetCard(labelKey: labelKey, figures: figures, unit: unit),
    if (families.isNotEmpty)
      ProductsCard(products: families, titleKey: 'objectives.families_title'),
    if (products.isNotEmpty) ProductsCard(products: products),
  ];
}

/// One month target: its %, then objectif, réalisé and reste à faire par jour.
class MonthTargetCard extends StatelessWidget {
  const MonthTargetCard({
    super.key,
    required this.labelKey,
    required this.figures,
    required this.unit,
  });

  final String labelKey;
  final ObjectiveFigures figures;

  /// 'DA' or 'QTY'.
  final String unit;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final f = figures;
    final label = context.tr(labelKey);
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(child: Text(label, style: text.titleSmall)),
              if (f.percent != null)
                Text(KpiFormat.percent(f.percent!), style: text.titleMedium),
            ],
          ),
          if (f.percent != null) ...[
            AppSpacing.gapSm,
            KpiBar(percent: f.percent!, label: label),
          ],
          AppSpacing.gapSm,
          FigureRow(
            label: context.tr('kpi.objectif'),
            value: KpiFormat.value(f.objectif!, unit),
          ),
          if (f.realisation != null)
            FigureRow(
              label: context.tr('home.realise'),
              value: KpiFormat.value(f.realisation!, unit),
            ),
          if (f.remainingPerDay != null)
            FigureRow(
              label: context.tr('home.remaining_per_day'),
              value: KpiFormat.value(f.remainingPerDay!, unit),
              strong: true,
            ),
        ],
      ),
    );
  }
}

class ObjectiveCard extends StatelessWidget {
  const ObjectiveCard({super.key, required this.objective});

  final Objective objective;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final o = objective;
    final value = Objective.progress(o.pct);
    final done = value >= 1;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  [
                    context.tr('objectives.metric_${o.metric}'),
                    if (o.scopeLabel != null) o.scopeLabel!,
                  ].join(' · '),
                  style: text.titleSmall,
                ),
              ),
              if (o.team)
                Chip(
                  label: Text(context.tr('objectives.team')),
                  visualDensity: VisualDensity.compact,
                ),
            ],
          ),
          AppSpacing.gapSm,
          if (o.achieved != null && o.target != null)
            Text(
              '${Objective.formatValue(o.metric, o.achieved!)} / ${Objective.formatValue(o.metric, o.target!)}',
              style: text.titleMedium,
            )
          else
            Text(
              context.tr('objectives.hidden'),
              style: text.bodyMedium?.copyWith(color: context.textMuted),
            ),
          AppSpacing.gapSm,
          ClipRRect(
            borderRadius: AppRadius.pillAll,
            child: LinearProgressIndicator(
              value: value,
              minHeight: 8,
              color: done ? AppColors.success : null,
              backgroundColor: context.fieldBorder,
              semanticsLabel: context.tr('objectives.metric_${o.metric}'),
            ),
          ),
          AppSpacing.gapXs,
          Row(
            children: [
              if (o.pct != null)
                Text(
                  Objective.formatValue('STRIKE_RATE', o.pct!),
                  style: text.labelLarge,
                ),
              const Spacer(),
              if (o.nextRemaining != null && !done)
                Flexible(
                  child: Text(
                    context.tr(
                      'objectives.remaining',
                      args: {
                        'value': Objective.formatValue(
                          o.metric,
                          o.nextRemaining!,
                        ),
                      },
                    ),
                    textAlign: TextAlign.end,
                    style: text.bodySmall?.copyWith(color: context.textMuted),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
