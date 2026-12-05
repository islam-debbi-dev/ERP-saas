import 'package:decimal/decimal.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/components/widgets/kpi_card.dart';
import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/ascii_digits.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/error_messages.dart';
import '../data/action_models.dart';
import '../data/actions_repository.dart';
import '../logic/action_logic.dart';
import '../logic/lead_logic.dart';
import 'action_widgets.dart';
import 'lead_widgets.dart';
import 'post_label.dart';

/// The targets of one member for a month (phase 40e grid, the same API and
/// rules as the web): first the totals (CA TTC in DA, caisses, Nb BL), then
/// caisses per family, then per product under its family. "Reçu" and "Reste
/// à répartir" are drawn as the API sends them, read again after a save.
/// `PUT /targets?period=` carries only the changed cells. canEdit false:
/// read only. A 409 TARGETS_CHANGED reloads and says someone else saved.
class MemberTargetsScreen extends StatefulWidget {
  const MemberTargetsScreen({
    super.key,
    required this.userId,
    this.period,
    this.today,
  });

  final String userId;

  /// `YYYY-MM`; the month of [today] when null.
  final String? period;

  /// The API's day (`YYYY-MM-DD`) as the screen that opened it read it: the
  /// first month and the forward limit (next month) come from it. The
  /// phone's Algiers day only when the opener had none yet.
  final String? today;

  @override
  State<MemberTargetsScreen> createState() => _MemberTargetsScreenState();
}

/// The unit [KpiFormat.value] writes a figure with.
String _unit(TargetFigure f) => switch (f) {
  TargetFigure.da => 'DA',
  TargetFigure.caisses => 'QTY',
  TargetFigure.nbBl => 'COUNT',
};

/// A saved value as the field starts with it: no trailing zeros, a comma
/// for the decimals (the API's digits, not recomputed).
String _editable(String? v) {
  if (v == null) return '';
  var s = v;
  if (s.contains('.')) {
    s = s.replaceFirst(RegExp(r'0+$'), '').replaceFirst(RegExp(r'\.$'), '');
  }
  return s.replaceAll('.', ',');
}

class _MemberTargetsScreenState extends State<MemberTargetsScreen> {
  final _repo = getIt<MemberActionsRepository>();

  late final String _today = widget.today ?? AlgiersDay.of();

  late String _period = widget.period ?? LeadMonth.of(_today);

  TargetsGrid? _grid;
  ApiError? _loadError;
  bool _loading = true;

  /// Bumped by each load: only the answer of the latest one is used, so a
  /// late answer of a month he left never fills the month on screen.
  int _loadSeq = 0;

  /// Typed values by `targetKey`; cleared on every load.
  final Map<String, String> _edits = {};
  final Map<String, TextEditingController> _controllers = {};
  final Set<String> _open = {};

  bool _saving = false;
  ApiError? _saveError;
  bool _showFix = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _controllers.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    final seq = ++_loadSeq;
    final asked = _period;
    setState(() => _loading = true);
    final r = await _repo.targets(asked);
    if (!mounted || seq != _loadSeq || asked != _period) return;
    setState(() {
      _loading = false;
      switch (r) {
        case Success(:final data):
          _grid = data;
          _loadError = null;
          _edits.clear();
          _showFix = false;
          for (final c in _controllers.values) {
            c.dispose();
          }
          _controllers.clear();
        case Failure(:final error):
          _loadError = error;
      }
    });
  }

  Future<void> _changeMonth(String period) async {
    setState(() {
      _period = period;
      _grid = null;
      _saveError = null;
    });
    await _load();
  }

  Future<void> _save() async {
    final grid = _grid;
    if (grid == null) return;
    if (hasInvalidTargets(_edits)) {
      setState(() => _showFix = true);
      return;
    }
    final cells = changedTargetCells(grid, widget.userId, _edits);
    if (cells.isEmpty) {
      showActionDone(context, context.tr('action.targets_nothing'));
      return;
    }
    setState(() {
      _saving = true;
      _saveError = null;
    });
    final r = await _repo.saveTargets(_period, cells);
    if (!mounted) return;
    switch (r) {
      case Success():
        setState(() => _saving = false);
        showActionDone(context, context.tr('action.targets_saved'));
        await _load();
      case Failure(:final error):
        setState(() {
          _saving = false;
          _saveError = error;
        });
        // Someone else saved: show what is saved now.
        if (error.code == 'TARGETS_CHANGED') await _load();
    }
  }

  TextEditingController _controller(
    TargetsRow row,
    String column,
    TargetFigure fig,
  ) => _controllers.putIfAbsent(
    targetKey(column, fig),
    () => TextEditingController(text: _editable(savedTarget(row, column, fig))),
  );

  @override
  Widget build(BuildContext context) {
    final grid = _grid;
    final current = LeadMonth.next(LeadMonth.of(_today));
    final row = grid == null ? null : memberRow(grid, widget.userId);
    final editable = grid != null && grid.canEdit && row != null;

    Widget body;
    if (grid == null) {
      body = _loading
          ? const ListSkeleton()
          : AppErrorState(
              title: context.tr('common.load_failed'),
              message: _loadError == null
                  ? null
                  : apiErrorText(context, _loadError!),
              retryLabel: context.tr('common.retry'),
              onRetry: _load,
            );
    } else {
      final tree = targetsTree(grid.columns);
      body = RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            AppSpacing.sm,
            AppSpacing.lg,
            AppSpacing.xxl,
          ),
          children: [
            if (row != null) ...[
              if (row.on != null)
                // Phase 41c: the line is the truck's or the post's; the
                // person who holds it is the small line.
                PostLabel(
                  key: const Key('targets-carrier'),
                  carrier: row.on!,
                  holder: row.fullName,
                  titleStyle: AppTextStyles.h2,
                )
              else
                Text(row.fullName, style: AppTextStyles.h2),
              Text(
                context.tr('roles.${row.role}'),
                style: AppTextStyles.body.copyWith(color: context.textMuted),
              ),
            ],
            if (_saveError != null) ...[
              AppSpacing.gapMd,
              ActionErrorCard(
                error: _saveError!,
                text: _saveError!.code == 'TARGETS_CHANGED'
                    ? context.tr('action.targets_changed')
                    : null,
              ),
            ],
            if (_showFix) ...[
              AppSpacing.gapMd,
              LeadNote(
                key: const Key('targets-fix'),
                text: context.tr('action.targets_fix'),
                icon: Icons.error_outline,
              ),
            ],
            if (row == null) ...[
              AppSpacing.gapMd,
              LeadNote(text: context.tr('action.targets_not_in_grid')),
            ] else ...[
              if (!grid.canEdit) ...[
                AppSpacing.gapMd,
                LeadNote(
                  key: const Key('targets-readonly'),
                  text: context.tr('action.targets_readonly'),
                  icon: Icons.lock_outline,
                ),
              ],
              if (tree.total != null) ...[
                AppSpacing.gapMd,
                _ColumnCard(
                  title: context.tr('action.targets_total'),
                  column: tree.total!,
                  field: (fig) =>
                      _figure(grid, row, tree.total!, fig, editable),
                ),
              ],
              if (tree.roots.isNotEmpty)
                LeadSection(
                  title: context.tr('action.targets_by_family'),
                  children: [
                    for (final n in tree.roots)
                      _node(grid, row, n, editable, nested: false),
                  ],
                ),
            ],
          ],
        ),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text(context.tr('action.targets'))),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
            child: MonthPickerBar(
              period: _period,
              current: current,
              // A save is for the month on screen: no month change meanwhile.
              // While a month loads the arrows stay on and a late answer is
              // dropped instead (see _loadSeq), so a slow network never
              // locks him on a month.
              enabled: !_saving,
              onChange: _changeMonth,
            ),
          ),
          Expanded(child: body),
        ],
      ),
      bottomNavigationBar: !editable
          ? null
          : ActionBottomBar(
              child: AppButton(
                key: const Key('targets-save'),
                label: context.tr('action.targets_save'),
                icon: Icons.save_outlined,
                loading: _saving,
                onPressed: _save,
              ),
            ),
    );
  }

  Widget _node(
    TargetsGrid grid,
    TargetsRow row,
    TargetsNode n,
    bool editable, {
    required bool nested,
  }) {
    final key = n.column.key;
    final open = _open.contains(key);
    return _ColumnCard(
      title: n.column.label,
      column: n.column,
      nested: nested,
      field: (fig) => _figure(grid, row, n.column, fig, editable),
      toggle: n.children.isEmpty
          ? null
          : InkWell(
              key: Key('toggle-$key'),
              borderRadius: AppRadius.mdAll,
              onTap: () => setState(() {
                if (!_open.remove(key)) _open.add(key);
              }),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Row(
                  children: [
                    Icon(open ? Icons.expand_less : Icons.expand_more),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: Text(
                        open
                            ? context.tr('action.targets_hide_products')
                            : context.tr(
                                'action.targets_show_products',
                                args: {'count': n.children.length},
                              ),
                        style: AppTextStyles.bodyLarge.copyWith(
                          color: Theme.of(context).colorScheme.primary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
      children: !open
          ? const []
          : [
              for (final c in n.children)
                _node(grid, row, c, editable, nested: true),
            ],
    );
  }

  Widget _figure(
    TargetsGrid grid,
    TargetsRow row,
    TargetsColumn column,
    TargetFigure fig,
    bool editable,
  ) {
    final label = context.tr('action.targets_${fig.name}');
    final received = fig.of(grid.received?[column.key]);
    final remaining = fig.of(grid.remaining?[column.key]);
    String show(String v) => KpiFormat.value(Decimal.parse(v), _unit(fig));
    final key = targetKey(column.key, fig);
    final typed = _edits[key];
    final invalid = typed != null && !isValidTarget(fig, typed);
    final saved = savedTarget(row, column.key, fig);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (editable)
          TextField(
            key: Key('target-${column.key}-${fig.name}'),
            controller: _controller(row, column.key, fig),
            keyboardType: TextInputType.numberWithOptions(
              decimal: fig != TargetFigure.nbBl,
            ),
            inputFormatters: [
              const AsciiDigitsFormatter(),
              fig == TargetFigure.nbBl
                  ? FilteringTextInputFormatter.digitsOnly
                  : FilteringTextInputFormatter.allow(RegExp(r'[0-9.,\s]')),
            ],
            textDirection: TextDirection.ltr,
            style: AppTextStyles.bodyLarge.copyWith(
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
            decoration: InputDecoration(
              labelText: label,
              hintText: context.tr('action.targets_none'),
              errorText: invalid
                  ? context.tr('action.targets_invalid_${fig.name}')
                  : null,
              errorMaxLines: 3,
            ),
            onChanged: (v) => setState(() {
              _edits[key] = v;
              _showFix = false;
            }),
          )
        else
          FigureRowLine(
            label: label,
            value: saved == null
                ? context.tr('action.targets_none')
                : show(saved),
            strong: true,
          ),
        if (received != null)
          FigureRowLine(
            key: Key('received-${column.key}-${fig.name}'),
            label: context.tr('action.targets_received'),
            value: show(received),
          ),
        if (remaining != null)
          FigureRowLine(
            key: Key('remaining-${column.key}-${fig.name}'),
            label: context.tr('action.targets_remaining'),
            value: show(remaining),
          ),
      ],
    );
  }
}

/// A label and its figure on one line; the figure wraps under the label
/// when the line is too narrow, never cut.
class FigureRowLine extends StatelessWidget {
  const FigureRowLine({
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
    padding: const EdgeInsets.only(top: AppSpacing.xs),
    child: Wrap(
      alignment: WrapAlignment.spaceBetween,
      spacing: AppSpacing.sm,
      children: [
        Text(
          label,
          style: AppTextStyles.body.copyWith(color: context.textMuted),
        ),
        Text(
          value,
          style: (strong ? AppTextStyles.bodyLarge : AppTextStyles.body)
              .copyWith(
                fontWeight: strong ? FontWeight.w700 : null,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
        ),
      ],
    ),
  );
}

/// One column (the total, a family, a product) with its figures.
class _ColumnCard extends StatelessWidget {
  const _ColumnCard({
    required this.title,
    required this.column,
    required this.field,
    this.toggle,
    this.children = const [],
    this.nested = false,
  });

  final String title;
  final TargetsColumn column;
  final Widget Function(TargetFigure fig) field;
  final Widget? toggle;
  final List<Widget> children;
  final bool nested;

  @override
  Widget build(BuildContext context) {
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          title,
          style: AppTextStyles.bodyLarge.copyWith(fontWeight: FontWeight.w700),
        ),
        for (final fig in figuresOf(column.kind)) ...[
          AppSpacing.gapSm,
          field(fig),
        ],
        ?toggle,
        for (final c in children) ...[AppSpacing.gapSm, c],
      ],
    );
    if (nested) {
      return Container(
        key: Key('card-${column.key}'),
        padding: const EdgeInsets.all(AppSpacing.md),
        decoration: BoxDecoration(
          border: Border.all(color: context.fieldBorder),
          borderRadius: AppRadius.mdAll,
        ),
        child: content,
      );
    }
    return AppCard(key: Key('card-${column.key}'), child: content);
  }
}
