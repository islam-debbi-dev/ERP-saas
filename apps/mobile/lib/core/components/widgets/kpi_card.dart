import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';

import '../../../features/stats/data/stats_models.dart';
import '../../design/design.dart';
import '../../helpers/money.dart';
import '../../localization/tr.dart';

/// One KPI of phase 40f, the same on every screen of the app (the web's
/// `KpiCard`): icon and word, the figure big, its unit, objectif, a bar with
/// the %, the prevision ("estimé"), the trend against the same days of last
/// month, and the state in colour AND in words. Full width.
///
/// The API computed every figure, percent and state: the card only draws
/// them, and says in words what is missing. Visites show done / planned and
/// clients actifs the % of the univers, with no state (docs/domain.md).
class KpiCard extends StatelessWidget {
  const KpiCard({super.key, required this.card, this.onTap});

  final KpiCardData card;
  final VoidCallback? onTap;

  static const icons = <String, IconData>{
    'caTtc': Icons.payments_outlined,
    'caisses': Icons.inventory_2_outlined,
    'nbBl': Icons.receipt_long_outlined,
    'visitsDone': Icons.where_to_vote_outlined,
    'activeClients': Icons.groups_outlined,
  };

  @override
  Widget build(BuildContext context) {
    final c = card;
    final out = c.outOf;
    // What the percent is of: the objectif, or the planned visits / univers.
    final String? baseKind =
        out?.kind ?? (c.objectif != null ? 'objectif' : null);
    final Decimal? baseValue = out?.value ?? c.objectif;
    final String? missing = baseKind == null
        ? context.tr('kpi.noObjectif')
        : c.percent == null && baseKind != 'objectif'
        ? context.tr(baseKind == 'planned' ? 'kpi.noPlanned' : 'kpi.noUniverse')
        : null;
    final label = context.tr('kpi.m_${c.measure}');

    return Semantics(
      container: true,
      label: label,
      child: AppCard(
        key: Key('kpi-${c.measure}'),
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              spacing: AppSpacing.sm,
              runSpacing: AppSpacing.sm,
              crossAxisAlignment: WrapCrossAlignment.center,
              alignment: WrapAlignment.spaceBetween,
              children: [
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      icons[c.measure] ?? Icons.insights_outlined,
                      size: 24,
                      color: context.textMain,
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Flexible(child: Text(label, style: AppTextStyles.h3)),
                  ],
                ),
                if (c.state != null) KpiStateChip(state: c.state!),
              ],
            ),
            const SizedBox(height: AppSpacing.md),
            _Figure(card: c),
            const SizedBox(height: AppSpacing.md),
            if (missing != null)
              _Muted(missing, key: const Key('kpi-missing'))
            else ...[
              _Row(
                key: const Key('kpi-base'),
                label: context.tr('kpi.$baseKind'),
                value: KpiFormat.value(baseValue!, c.unit),
              ),
              if (c.percent != null) ...[
                const SizedBox(height: AppSpacing.sm),
                KpiBar(
                  percent: c.percent!,
                  state: c.state,
                  label: '$label, ${context.tr('kpi.done_$baseKind')}',
                ),
                const SizedBox(height: AppSpacing.xs),
                Text.rich(
                  key: const Key('kpi-percent'),
                  TextSpan(
                    children: [
                      if (baseKind == 'planned')
                        TextSpan(
                          text:
                              '${Money.ltr('${KpiFormat.value(c.value, c.unit, isolate: false)} / ${KpiFormat.value(out!.value, c.unit, isolate: false)}')}  ·  ',
                          style: _num,
                        ),
                      TextSpan(
                        text: KpiFormat.percent(c.percent!),
                        style: _num,
                      ),
                      TextSpan(text: ' ${context.tr('kpi.done_$baseKind')}'),
                    ],
                  ),
                  style: AppTextStyles.bodyLarge,
                ),
              ],
            ],
            if (out == null) ...[
              const SizedBox(height: AppSpacing.md),
              _Landing(card: c),
            ],
            const SizedBox(height: AppSpacing.md),
            _Trend(card: c),
          ],
        ),
      ),
    );
  }
}

const _num = TextStyle(
  fontWeight: FontWeight.w700,
  fontFeatures: [FontFeature.tabularFigures()],
);

/// The big figure (34 sp, never cut) with its unit; the unit goes under it
/// when the line is full.
class _Figure extends StatelessWidget {
  const _Figure({required this.card});

  final KpiCardData card;

  @override
  Widget build(BuildContext context) {
    final unit = switch (card.unit) {
      'DA' => 'DA',
      _ => context.tr('kpi.unit_${card.measure}'),
    };
    return Wrap(
      key: const Key('kpi-value'),
      crossAxisAlignment: WrapCrossAlignment.end,
      spacing: AppSpacing.sm,
      children: [
        // Never cut: at a very large text size it shrinks to fit rather
        // than clip (at 360 dp and normal size it stays at figureSize).
        FittedBox(
          key: const Key('kpi-figure'),
          fit: BoxFit.scaleDown,
          alignment: AlignmentDirectional.centerStart,
          child: Text(
            KpiFormat.value(
              card.value,
              card.unit,
              isolate: false,
              currency: false,
            ),
            maxLines: 1,
            softWrap: false,
            textDirection: TextDirection.ltr,
            style: TextStyle(
              fontSize: KpiFormat.figureSize,
              fontWeight: FontWeight.w800,
              height: 1.1,
              color: context.textMain,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: Text(
            card.estimated ? '$unit  ${context.tr('kpi.estimated')}' : unit,
            style: AppTextStyles.bodyLarge.copyWith(
              color: context.textMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
      ],
    );
  }
}

/// Prevision of the month's end: its % of the objectif and its value, both
/// "estimé"; or why there is none yet.
class _Landing extends StatelessWidget {
  const _Landing({required this.card});

  final KpiCardData card;

  @override
  Widget build(BuildContext context) {
    final landing = card.landing;
    if (landing == null) {
      return _Muted(
        context.tr('kpi.noLanding'),
        key: const Key('kpi-no-landing'),
      );
    }
    final estimated = context.tr('kpi.estimated');
    final pct = card.landingPercent;
    return Column(
      key: const Key('kpi-landing'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text.rich(
          TextSpan(
            children: [
              TextSpan(text: '${context.tr('kpi.landingShort')} : '),
              TextSpan(
                text: pct == null
                    ? KpiFormat.value(landing, card.unit)
                    : KpiFormat.percent(pct),
                style: _num,
              ),
              TextSpan(
                text: ' $estimated',
                style: TextStyle(color: context.textMuted),
              ),
            ],
          ),
          style: AppTextStyles.bodyLarge,
        ),
        if (pct != null)
          _Row(
            label: context.tr('kpi.landing'),
            value: KpiFormat.value(landing, card.unit),
            muted: true,
          ),
      ],
    );
  }
}

/// The figure against the same days of last month.
class _Trend extends StatelessWidget {
  const _Trend({required this.card});

  final KpiCardData card;

  @override
  Widget build(BuildContext context) {
    final t = card.trend;
    if (t == null) {
      return _Muted(context.tr('kpi.noTrend'), key: const Key('kpi-no-trend'));
    }
    final icon = switch (t.direction) {
      'up' => Icons.trending_up,
      'down' => Icons.trending_down,
      _ => Icons.trending_flat,
    };
    final pct = t.percent;
    return Column(
      key: const Key('kpi-trend'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 2),
              child: Icon(icon, size: 20, color: context.textMain),
            ),
            const SizedBox(width: AppSpacing.sm),
            Expanded(
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(text: context.tr('kpi.trend_${t.direction}')),
                    if (pct != null)
                      TextSpan(
                        text:
                            ' ${KpiFormat.percent(pct, signed: t.direction == 'up')}',
                        style: _num,
                      ),
                  ],
                ),
                style: AppTextStyles.body,
              ),
            ),
          ],
        ),
        _Row(
          label: context.tr('kpi.trendPrevious'),
          value: t.estimated
              ? '${KpiFormat.value(t.previous, card.unit)} ${context.tr('kpi.estimated')}'
              : KpiFormat.value(t.previous, card.unit),
          muted: true,
        ),
      ],
    );
  }
}

/// A label and its figure on one line; the figure goes under the label when
/// the line is too short (long Arabic labels, big amounts).
class _Row extends StatelessWidget {
  const _Row({
    super.key,
    required this.label,
    required this.value,
    this.muted = false,
  });

  final String label;
  final String value;
  final bool muted;

  @override
  Widget build(BuildContext context) {
    final style = AppTextStyles.body.copyWith(
      color: muted ? context.textMuted : null,
    );
    return Wrap(
      alignment: WrapAlignment.spaceBetween,
      spacing: AppSpacing.md,
      children: [
        Text(label, style: style.copyWith(color: context.textMuted)),
        Text(
          value.replaceAll(Money.thousandsSeparator, Money.currencySpace),
          style: style.merge(_num),
          maxLines: 1,
          softWrap: false,
        ),
      ],
    );
  }
}

class _Muted extends StatelessWidget {
  const _Muted(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) =>
      Text(text, style: AppTextStyles.body.copyWith(color: context.textMuted));
}

/// The state of a figure: colour, icon and word, never colour alone.
class KpiStateChip extends StatelessWidget {
  const KpiStateChip({super.key, required this.state});

  final KpiState state;

  static Color colorOf(KpiState s) => switch (s) {
    KpiState.ahead => AppColors.success,
    KpiState.onTrack => AppColors.info,
    KpiState.late => AppColors.error,
  };

  static IconData iconOf(KpiState s) => switch (s) {
    KpiState.ahead => Icons.trending_up,
    KpiState.onTrack => Icons.check_circle_outline,
    KpiState.late => Icons.schedule,
  };

  @override
  Widget build(BuildContext context) {
    final color = colorOf(state);
    return Container(
      key: Key('kpi-state-${state.api}'),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.xs + 2,
      ),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        border: Border.all(color: color.withValues(alpha: 0.6)),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(iconOf(state), size: 18, color: color),
          const SizedBox(width: AppSpacing.xs),
          Text(
            context.tr('kpi.state_${state.api}'),
            style: AppTextStyles.body.copyWith(
              fontWeight: FontWeight.w700,
              color: context.textMain,
            ),
          ),
        ],
      ),
    );
  }
}

/// The bar stops at its two ends; the text beside it has the API's percent.
class KpiBar extends StatelessWidget {
  const KpiBar({
    super.key,
    required this.percent,
    required this.label,
    this.state,
  });

  final Decimal percent;
  final KpiState? state;
  final String label;

  @override
  Widget build(BuildContext context) {
    final fill = barFill(percent);
    final color = state == null
        ? Theme.of(context).colorScheme.primary
        : KpiStateChip.colorOf(state!);
    return Semantics(
      label: label,
      value: KpiFormat.percent(percent),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(999),
        child: SizedBox(
          key: const Key('kpi-bar'),
          height: 12,
          child: Stack(
            children: [
              Positioned.fill(child: ColoredBox(color: context.fieldBorder)),
              FractionallySizedBox(
                alignment: AlignmentDirectional.centerStart,
                widthFactor: fill,
                heightFactor: 1,
                child: ColoredBox(color: color),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// How the card writes the API's figures (formatting only).
class KpiFormat {
  KpiFormat._();

  /// The big figure: at least 32 sp (docs/ui.md, 40f card rules).
  static const double figureSize = 34;

  /// `40,0 %`, `+12,5 %`, kept left to right.
  static String percent(Decimal p, {bool signed = false}) {
    final text = p.toStringAsFixed(1).replaceFirst('.', ',');
    return Money.ltr('${signed ? '+' : ''}$text %');
  }

  /// A figure of the card's unit, without the unit word: an amount with 2
  /// decimals and DA, a quantity or a count as the API sent it.
  static String value(
    Decimal v,
    String unit, {
    bool isolate = true,
    bool currency = true,
  }) {
    if (unit == 'DA') {
      return Money.format(
        v,
        isolate: isolate,
        currency: currency,
      ).replaceAll(Money.thousandsSeparator, Money.currencySpace);
    }
    return Qty.format(
      v,
      isolate: isolate,
    ).replaceAll(Money.thousandsSeparator, Money.currencySpace);
  }
}
