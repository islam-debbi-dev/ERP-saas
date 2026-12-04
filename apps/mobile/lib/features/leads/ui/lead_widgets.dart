import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../../../core/components/widgets/kpi_card.dart';
import '../../../core/design/design.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/map/app_map.dart';
import '../../stats/data/post_models.dart';
import '../../stats/data/stats_models.dart';
import '../../today/ui/field_home_widgets.dart' show FigureRow;
import '../logic/lead_logic.dart';
import 'post_label.dart';

/// The widgets of the superviseur and chef de zone homes (phase 40g, the
/// web's 40f home in app form). They draw the API's strings and never
/// compute a figure.

const _num = TextStyle(
  fontWeight: FontWeight.w700,
  fontFeatures: [FontFeature.tabularFigures()],
);

/// The unit of a person's objectif basis, for [KpiFormat.value].
String basisUnit(String basis) => basis == 'CA_TTC' ? 'DA' : 'QTY';

/// A count of the API (visits, clients, BL, days) kept left to right.
String countText(num v) => Money.ltr('$v');

String _count(Object v) =>
    Money.ltr(v.toString().replaceAll(RegExp(r'\.0+$'), ''));

// ───────────────────────────── month picker ───────────────────────────────

/// The month of the figures, one month back or forward (not past the
/// current month). "Mars 2027" with the year kept left to right.
class MonthPickerBar extends StatelessWidget {
  const MonthPickerBar({
    super.key,
    required this.period,
    required this.current,
    required this.onChange,
    this.enabled = true,
  });

  final String period;
  final String current;
  final ValueChanged<String> onChange;

  /// False while the screen must not change month (a save on its way).
  final bool enabled;

  static String label(BuildContext context, String period) =>
      '${context.tr('lead.month_${LeadMonth.monthNumber(period)}')} '
      '${Money.ltr(LeadMonth.year(period))}';

  @override
  Widget build(BuildContext context) {
    final canNext = enabled && LeadMonth.canGoNext(period, current);
    return Row(
      children: [
        IconButton(
          key: const Key('month-prev'),
          tooltip: context.tr('lead.previous_month'),
          iconSize: 28,
          constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
          icon: const Icon(Icons.chevron_left),
          onPressed: enabled
              ? () => onChange(LeadMonth.previous(period))
              : null,
        ),
        Expanded(
          child: Column(
            children: [
              Text(
                context.tr('lead.month'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
              Text(
                label(context, period),
                key: const Key('month-label'),
                textAlign: TextAlign.center,
                style: AppTextStyles.h3,
              ),
            ],
          ),
        ),
        IconButton(
          key: const Key('month-next'),
          tooltip: context.tr('lead.next_month'),
          iconSize: 28,
          constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
          icon: const Icon(Icons.chevron_right),
          onPressed: canNext ? () => onChange(LeadMonth.next(period)) : null,
        ),
      ],
    );
  }
}

// ───────────────────────────── sections ───────────────────────────────────

/// A titled part of the home, its help under the title.
class LeadSection extends StatelessWidget {
  const LeadSection({
    super.key,
    required this.title,
    required this.children,
    this.help,
    this.helpKey,
  });

  final String title;
  final String? help;
  final Key? helpKey;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      const SizedBox(height: AppSpacing.lg),
      Text(title, style: AppTextStyles.h2),
      if (help != null)
        Padding(
          padding: const EdgeInsets.only(top: AppSpacing.xxs),
          child: Text(
            help!,
            key: helpKey,
            style: AppTextStyles.body.copyWith(color: context.textMuted),
          ),
        ),
      for (final c in children) ...[const SizedBox(height: AppSpacing.md), c],
    ],
  );
}

/// A note in a tinted box (no targets module, map not available...).
class LeadNote extends StatelessWidget {
  const LeadNote({super.key, required this.text, this.icon});

  final String text;
  final IconData? icon;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(AppSpacing.md),
    decoration: BoxDecoration(
      color: context.fieldBorder.withValues(alpha: 0.4),
      borderRadius: AppRadius.mdAll,
    ),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon ?? Icons.info_outline, color: context.textMain),
        const SizedBox(width: AppSpacing.sm),
        Expanded(child: Text(text, style: AppTextStyles.body)),
      ],
    ),
  );
}

// ───────────────────────────── person card ────────────────────────────────

/// One person of a lead: his % of the objectif and on which one, the state
/// in colour and words, his best products, then visits, clients, BL and
/// days worked. A member card opens his page ([onTap]); a ranking line has
/// no app page (its web link is a statistics page).
class PersonCard extends StatelessWidget {
  const PersonCard({super.key, required this.person, this.onTap});

  final HomePerson person;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final p = person;
    final t = p.target;
    final hasTarget = t.basis != null && t.percent != null;
    final estimated = p.visitsEstimated
        ? ' ${context.tr('kpi.estimated')}'
        : '';
    return AppCard(
      onTap: onTap,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: AppSpacing.sm,
            runSpacing: AppSpacing.sm,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              if (p.carrier != null && !p.carrier!.isPerson)
                // Phase 41c: the truck or the post leads, its holder under it.
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 260),
                  child: PostLabel(carrier: p.carrier!),
                )
              else
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      p.kind == 'member'
                          ? Icons.person_outline
                          : Icons.groups_outlined,
                      color: context.textMain,
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Flexible(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(p.fullName, style: AppTextStyles.h3),
                          if (p.role != null)
                            Text(
                              context.tr('roles.${p.role}'),
                              style: AppTextStyles.body.copyWith(
                                color: context.textMuted,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              if (t.state != null) KpiStateChip(state: t.state!),
            ],
          ),
          const SizedBox(height: AppSpacing.md),
          if (hasTarget) ...[
            Wrap(
              crossAxisAlignment: WrapCrossAlignment.end,
              spacing: AppSpacing.sm,
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Text(
                    KpiFormat.percent(t.percent!),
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
                    context.tr('lead.basis_${t.basis}'),
                    style: AppTextStyles.bodyLarge.copyWith(
                      color: context.textMuted,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            KpiBar(
              percent: t.percent!,
              state: t.state,
              label:
                  '${p.carrier != null && !p.carrier!.isPerson ? p.carrier!.title(Localizations.localeOf(context).languageCode) : p.fullName}, ${context.tr('lead.basis_${t.basis}')}',
            ),
            const SizedBox(height: AppSpacing.sm),
            if (t.realisation != null)
              FigureRow(
                label: context.tr('lead.done'),
                value: KpiFormat.value(t.realisation!, basisUnit(t.basis!)),
              ),
            if (t.objectif != null)
              FigureRow(
                label: context.tr('kpi.objectif'),
                value: KpiFormat.value(t.objectif!, basisUnit(t.basis!)),
              ),
            if (t.landingPercent == null)
              Text(
                context.tr('kpi.noLanding'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              )
            else
              FigureRow(
                label: context.tr('kpi.landing'),
                value:
                    '${KpiFormat.percent(t.landingPercent!)} ${context.tr('kpi.estimated')}',
              ),
          ] else
            Row(
              key: const Key('person-no-objectif'),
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
            ),
          if (p.topProducts.isNotEmpty) ...[
            const SizedBox(height: AppSpacing.md),
            Divider(height: 1, color: context.fieldBorder),
            const SizedBox(height: AppSpacing.md),
            Text(
              context.tr('lead.top_products'),
              style: AppTextStyles.bodyLarge.copyWith(
                fontWeight: FontWeight.w700,
              ),
            ),
            for (final pr in p.topProducts) _ProductBar(product: pr),
            if (p.moreProducts)
              Text(
                context.tr('lead.more_products'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
          ],
          const SizedBox(height: AppSpacing.md),
          Divider(height: 1, color: context.fieldBorder),
          const SizedBox(height: AppSpacing.sm),
          FigureRow(
            label: context.tr('lead.visits'),
            value:
                '${Money.ltr('${_count(p.visitsDone)} / ${_count(p.visitsPlanned)}')}$estimated',
          ),
          if (p.universe > Decimal.zero)
            FigureRow(
              label: context.tr('lead.clients'),
              value: Money.ltr(
                '${_count(p.activeClients)} / ${_count(p.universe)}',
              ),
            )
          else ...[
            FigureRow(
              label: context.tr('kpi.m_activeClients'),
              value: _count(p.activeClients),
            ),
            Text(
              context.tr('kpi.noUniverse'),
              style: AppTextStyles.body.copyWith(color: context.textMuted),
            ),
          ],
          FigureRow(label: context.tr('kpi.m_nbBl'), value: _count(p.nbBl)),
          FigureRow(
            label: context.tr('lead.days_worked'),
            value: '${_count(p.daysWorked)}$estimated',
          ),
          if (onTap != null) ...[
            const SizedBox(height: AppSpacing.sm),
            Row(
              children: [
                Expanded(
                  child: Text(
                    context.tr('lead.open_member'),
                    style: AppTextStyles.bodyLarge.copyWith(
                      color: Theme.of(context).colorScheme.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                Icon(
                  Icons.chevron_right,
                  color: Theme.of(context).colorScheme.primary,
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _ProductBar extends StatelessWidget {
  const _ProductBar({required this.product});

  final HomeProduct product;

  @override
  Widget build(BuildContext context) {
    final p = product;
    final name = p.label ?? context.tr('lead.no_name');
    final unit = basisUnit(p.basis);
    return Padding(
      padding: const EdgeInsets.only(top: AppSpacing.sm),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            spacing: AppSpacing.md,
            children: [
              Text(name, style: AppTextStyles.body),
              if (p.percent != null)
                Text(
                  KpiFormat.percent(p.percent!),
                  style: AppTextStyles.body.merge(_num),
                ),
            ],
          ),
          if (p.percent != null) ...[
            const SizedBox(height: AppSpacing.xxs),
            KpiBar(percent: p.percent!, label: name),
          ],
          Text(
            context.tr(
              p.basis == 'CAISSES' ? 'home.product_of' : 'home.product_of_da',
              args: {
                'done': KpiFormat.value(p.realisation, unit),
                'target': KpiFormat.value(p.objectif, unit),
              },
            ),
            style: AppTextStyles.body.copyWith(color: context.textMuted),
          ),
        ],
      ),
    );
  }
}

// ───────────────────────────── counters ───────────────────────────────────

/// A count that waits for the lead: big, and calm when there is nothing to
/// do. Opens its app screen.
class CounterCard extends StatelessWidget {
  const CounterCard({
    super.key,
    required this.kind,
    required this.counter,
    this.onTap,
  });

  /// `orders_to_assign` or `clients_without_commune`.
  final String kind;
  final HomeCounter counter;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final busy = counter.count > 0;
    final color = busy ? AppColors.warning : context.textMuted;
    return AppCard(
      onTap: onTap,
      child: Row(
        children: [
          Icon(
            kind == 'orders_to_assign'
                ? Icons.assignment_outlined
                : Icons.location_off_outlined,
            size: 28,
            color: color,
          ),
          const SizedBox(width: AppSpacing.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(context.tr('lead.$kind'), style: AppTextStyles.h3),
                Text(
                  countText(counter.count),
                  style: TextStyle(
                    fontSize: KpiFormat.figureSize,
                    fontWeight: FontWeight.w800,
                    height: 1.1,
                    color: context.textMain,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                Text(
                  context.tr(busy ? 'lead.${kind}_help' : 'lead.nothing_to_do'),
                  style: AppTextStyles.body.copyWith(color: context.textMuted),
                ),
              ],
            ),
          ),
          if (onTap != null)
            Icon(Icons.chevron_right, color: context.textMuted),
        ],
      ),
    );
  }
}

// ───────────────────────────── communes ───────────────────────────────────

/// A commune against the same days of last month: colour, icon and word
/// (the web's colours, checked for colour-blind readers; the sign on the
/// map says the same).
class CommuneLook {
  const CommuneLook(this.icon, this.color, this.sign);

  final IconData icon;
  final Color color;

  /// The marker's sign: up, equal, down, unknown (an icon, so every font
  /// draws it).
  final IconData sign;

  static String keyOf(String? level) =>
      const {'ABOVE', 'NEAR', 'BELOW'}.contains(level) ? level! : 'NONE';

  static CommuneLook of(String? level) => switch (keyOf(level)) {
    'ABOVE' => const CommuneLook(
      Icons.trending_up,
      Color(0xFF047857),
      Icons.arrow_upward,
    ),
    'NEAR' => const CommuneLook(
      Icons.check_circle_outline,
      Color(0xFF1D4ED8),
      Icons.drag_handle,
    ),
    'BELOW' => const CommuneLook(
      Icons.trending_down,
      Color(0xFFB91C1C),
      Icons.arrow_downward,
    ),
    _ => const CommuneLook(
      Icons.remove,
      Color(0xFF4B5563),
      Icons.question_mark,
    ),
  };
}

String communeName(BuildContext context, HomeCommune c) =>
    c.label ?? (c.code == null ? context.tr('lead.no_commune') : '${c.code}');

/// The % chip of a commune: its level in colour, icon and words, with the
/// API's percent when there is one.
class CommuneLevelChip extends StatelessWidget {
  const CommuneLevelChip({super.key, required this.commune});

  final HomeCommune commune;

  @override
  Widget build(BuildContext context) {
    final key = CommuneLook.keyOf(commune.level);
    final look = CommuneLook.of(commune.level);
    return Container(
      key: Key('commune-level-$key'),
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.xs + 2,
      ),
      decoration: BoxDecoration(
        color: look.color.withValues(alpha: 0.1),
        border: Border.all(color: look.color.withValues(alpha: 0.6)),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text.rich(
        TextSpan(
          children: [
            WidgetSpan(
              alignment: PlaceholderAlignment.middle,
              child: Icon(look.icon, size: 18, color: look.color),
            ),
            const TextSpan(text: ' '),
            if (commune.percent != null)
              TextSpan(
                text: '${KpiFormat.percent(commune.percent!)} · ',
                style: _num,
              ),
            TextSpan(text: context.tr('lead.level_$key')),
          ],
        ),
        style: AppTextStyles.body.copyWith(
          fontWeight: FontWeight.w700,
          color: context.textMain,
        ),
      ),
    );
  }
}

/// A commune of the list: name, chip, this month, last month same days and
/// the % (or why there is none).
class CommuneRow extends StatelessWidget {
  const CommuneRow({super.key, required this.commune});

  final HomeCommune commune;

  @override
  Widget build(BuildContext context) {
    final c = commune;
    return AppCard(
      key: Key('commune-row-${c.code ?? 'none'}'),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: AppSpacing.sm,
            runSpacing: AppSpacing.sm,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(communeName(context, c), style: AppTextStyles.h3),
              CommuneLevelChip(commune: c),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          FigureRow(
            label: context.tr('lead.this_month'),
            value: KpiFormat.value(c.current, 'DA'),
          ),
          FigureRow(
            label: context.tr('lead.last_month_same_days'),
            value: KpiFormat.value(c.previous, 'DA'),
          ),
          if (c.percent == null)
            Text(
              context.tr('lead.no_percent'),
              style: AppTextStyles.body.copyWith(color: context.textMuted),
            )
          else
            FigureRow(
              label: context.tr('lead.of_last_month'),
              value: KpiFormat.percent(c.percent!),
            ),
        ],
      ),
    );
  }
}

/// A point may be one client's own position: at zoom 11 a tile covers
/// about 16 km, so the tiles asked to the tile server do not tell where he
/// is (the web's rule).
const communeMapMaxZoom = 11.0;

/// The communes with a point on the app's map, one marker each coloured by
/// level with its sign. [interactive] false: a still map inside the home's
/// scroll (no gesture fights the list); true: the full screen map.
class CommuneMap extends StatefulWidget {
  const CommuneMap({
    super.key,
    required this.communes,
    this.interactive = false,
  });

  /// Those with a point only ([communesOnMap]).
  final List<HomeCommune> communes;
  final bool interactive;

  @override
  State<CommuneMap> createState() => _CommuneMapState();
}

class _CommuneMapState extends State<CommuneMap> {
  late final TileProvider _tiles = MapTiles.provider();

  @override
  Widget build(BuildContext context) {
    final pts = [for (final c in widget.communes) LatLng(c.lat!, c.lng!)];
    return Stack(
      children: [
        FlutterMap(
          options: MapOptions(
            initialCameraFit: CameraFit.coordinates(
              coordinates: pts.length == 1 ? [pts[0], pts[0]] : pts,
              padding: const EdgeInsets.all(40),
              maxZoom: communeMapMaxZoom,
            ),
            minZoom: 3,
            maxZoom: communeMapMaxZoom,
            interactionOptions: InteractionOptions(
              flags: widget.interactive
                  ? InteractiveFlag.all & ~InteractiveFlag.rotate
                  : InteractiveFlag.none,
            ),
          ),
          children: [
            MapTiles.layer(_tiles),
            MarkerLayer(
              markers: [
                for (final c in widget.communes)
                  Marker(
                    point: LatLng(c.lat!, c.lng!),
                    width: 36,
                    height: 36,
                    child: _CommuneMarker(commune: c),
                  ),
              ],
            ),
          ],
        ),
        const PositionedDirectional(
          start: AppSpacing.xs,
          bottom: AppSpacing.xs,
          child: MapAttribution(),
        ),
      ],
    );
  }
}

class _CommuneMarker extends StatelessWidget {
  const _CommuneMarker({required this.commune});

  final HomeCommune commune;

  @override
  Widget build(BuildContext context) {
    final look = CommuneLook.of(commune.level);
    return Semantics(
      label: context.tr(
        'lead.map_marker',
        args: {
          'name': communeName(context, commune),
          'level': context.tr('lead.level_${CommuneLook.keyOf(commune.level)}'),
        },
      ),
      child: Container(
        key: Key('commune-marker-${commune.code ?? 'none'}'),
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: look.color,
          shape: BoxShape.circle,
          border: Border.all(color: Colors.white, width: 3),
          boxShadow: const [BoxShadow(color: Color(0x59000000), blurRadius: 3)],
        ),
        child: Icon(look.sign, size: 18, color: Colors.white),
      ),
    );
  }
}

/// The full screen map of the communes, with the level colours explained.
class CommuneMapScreen extends StatelessWidget {
  const CommuneMapScreen({super.key, required this.communes});

  final List<HomeCommune> communes;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(context.tr('lead.map_title'))),
    body: CommuneMap(communes: communes, interactive: true),
  );
}

// ───────────────────────────── posts (phase 41c) ─────────────────────────

/// "Par camion et poste / Par personne": what the cards of the home show.
/// `byPerson` asks the API for the person rows (`by=person`).
class CarrierSwitch extends StatelessWidget {
  const CarrierSwitch({
    super.key,
    required this.byPerson,
    required this.onChanged,
  });

  final bool byPerson;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) => Wrap(
    key: const Key('carrier-switch'),
    spacing: AppSpacing.sm,
    runSpacing: AppSpacing.xs,
    children: [
      for (final person in [false, true])
        ChoiceChip(
          key: Key(person ? 'switch-person' : 'switch-carrier'),
          selected: byPerson == person,
          showCheckmark: false,
          materialTapTargetSize: MaterialTapTargetSize.padded,
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.sm,
            vertical: AppSpacing.sm,
          ),
          label: Text(
            context.tr(person ? 'post.by_person' : 'post.by_carrier'),
            style: AppTextStyles.body.copyWith(fontWeight: FontWeight.w700),
          ),
          onSelected: (_) => onChanged(person),
        ),
    ],
  );
}

/// One truck or one supervisor post of a Top list: its label, the % of its
/// month objective (or "Sans objectif") and the CA TTC. The API's order.
class PostTopCard extends StatelessWidget {
  const PostTopCard({
    super.key,
    required this.top,
    required this.kind,
    required this.rank,
  });

  final PostTop top;

  /// `vehicle` or `post`.
  final String kind;
  final int rank;

  @override
  Widget build(BuildContext context) {
    final pct = top.percent;
    return AppCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                width: 32,
                child: Text(
                  Money.ltr('$rank'),
                  style: AppTextStyles.h3.copyWith(color: context.textMuted),
                ),
              ),
              Expanded(child: PostLabel(carrier: top.carrier(kind))),
            ],
          ),
          const SizedBox(height: AppSpacing.sm),
          // The figures under the label: a 12 digit amount never squeezes it.
          Wrap(
            spacing: AppSpacing.md,
            runSpacing: AppSpacing.xxs,
            crossAxisAlignment: WrapCrossAlignment.end,
            children: [
              if (pct == null)
                Text(
                  context.tr('kpi.noObjectif'),
                  key: const Key('top-no-objectif'),
                  style: AppTextStyles.bodyLarge.copyWith(
                    color: context.textMuted,
                  ),
                )
              else
                Text(
                  KpiFormat.percent(pct),
                  key: const Key('top-percent'),
                  style: _num.copyWith(fontSize: 24, color: context.textMain),
                ),
              Text(
                KpiFormat.value(top.ttc, 'DA'),
                style: AppTextStyles.bodyLarge.copyWith(
                  color: context.textMuted,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
