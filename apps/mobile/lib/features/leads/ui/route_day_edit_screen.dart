import 'dart:async';

import 'package:flutter/material.dart';

import '../../../core/components/widgets/list_skeleton.dart';
import '../../../core/design/design.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/error_messages.dart';
import '../../routes/data/route_days.dart';
import '../../today/ui/field_home_widgets.dart';
import '../data/action_models.dart';
import '../data/actions_repository.dart';
import '../logic/action_logic.dart';
import 'action_widgets.dart';
import 'lead_widgets.dart';

/// One day of a route for its superviseur (phase 40c rules, the web day
/// editor's): the stops in order with what happened, then "Retirer" on a
/// stop, "Remettre" on a stop taken off, "Ajouter un client" from the
/// candidates (`GET .../candidates?search=`). Each change saves the day's
/// whole list of changes (`PUT .../overrides` with `base`). Only today or a
/// later day: the API says it with `editable`; a past day shows no button,
/// and a 409 ROUTE_DAY_PAST shows its message and reloads the day.
class RouteDayEditScreen extends StatefulWidget {
  const RouteDayEditScreen({
    super.key,
    required this.routeId,
    required this.date,
  });

  final String routeId;
  final String date;

  @override
  State<RouteDayEditScreen> createState() => _RouteDayEditScreenState();
}

class _RouteDayEditScreenState extends State<RouteDayEditScreen> {
  final _repo = getIt<MemberActionsRepository>();

  RouteDayView? _day;
  DayOverrides? _overrides;
  ApiError? _loadError;
  bool _loading = true;

  bool _saving = false;
  ApiError? _saveError;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final r = await _repo.routeDay(widget.routeId, widget.date);
    if (!mounted) return;
    switch (r) {
      case Failure(:final error):
        setState(() {
          _loading = false;
          _loadError = error;
        });
        return;
      case Success(:final data):
        DayOverrides? overrides;
        ApiError? error;
        if (data.editable) {
          final o = await _repo.dayOverrides(widget.routeId, widget.date);
          switch (o) {
            case Success(:final data):
              overrides = data;
            case Failure(error: final e):
              error = e;
          }
        }
        if (!mounted) return;
        setState(() {
          _loading = false;
          _day = data;
          _overrides = overrides;
          _loadError = error;
        });
    }
  }

  Future<void> _edit(String clientId, String name, DayEditKind kind) async {
    final read = _overrides;
    if (read == null || _saving) return;
    setState(() {
      _saving = true;
      _saveError = null;
    });
    final r = await _repo.saveDayOverrides(
      widget.routeId,
      widget.date,
      dayEditBody(read.overrides, clientId, kind),
    );
    if (!mounted) return;
    switch (r) {
      case Success():
        showActionDone(
          context,
          context.tr('action.day_done_${kind.name}', args: {'name': name}),
        );
        setState(() => _saving = false);
      case Failure(:final error):
        setState(() {
          _saving = false;
          _saveError = error;
        });
    }
    // After a refusal too: show the day as it really is now.
    await _load();
  }

  Future<void> _add() async {
    final picked = await showModalBottomSheet<DayStopClient>(
      context: context,
      // Above the tab bar (M-07).
      useRootNavigator: true,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (_) => FractionallySizedBox(
        heightFactor: 0.85,
        child: _CandidatePicker(
          routeId: widget.routeId,
          date: widget.date,
          repo: _repo,
        ),
      ),
    );
    if (picked == null || !mounted) return;
    await _edit(picked.id, picked.name, DayEditKind.add);
  }

  @override
  Widget build(BuildContext context) {
    final day = _day;
    final title = context.tr('action.day_title');
    if (day == null) {
      return Scaffold(
        appBar: AppBar(title: Text(title)),
        body: _loading
            ? const ListSkeleton()
            : AppErrorState(
                title: context.tr('common.load_failed'),
                message: _loadError == null
                    ? null
                    : apiErrorText(context, _loadError!),
                retryLabel: context.tr('common.retry'),
                onRetry: _load,
              ),
      );
    }
    final canEdit = day.editable && day.runs && _overrides != null;
    final busy = _saving || _loading;
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            AppSpacing.md,
            AppSpacing.lg,
            AppSpacing.xxl,
          ),
          children: [
            Text(
              [day.route.name, ?day.route.segment?.name].join(' · '),
              style: AppTextStyles.h2,
            ),
            Text(
              [
                Money.ltr(AlgiersDay.display(day.date)),
                ?day.route.seller?.fullName,
                ?day.route.vehicle?.name,
              ].join(' · '),
              style: AppTextStyles.bodyLarge.copyWith(color: context.textMuted),
            ),
            AppSpacing.gapMd,
            if (!day.runs)
              LeadNote(
                key: const Key('day-not-run'),
                text: context.tr('action.day_not_run'),
              )
            else if (!day.editable)
              LeadNote(
                key: const Key('day-past-note'),
                text: context.tr('action.day_past'),
                icon: Icons.lock_outline,
              )
            else
              LeadNote(text: context.tr('action.day_help')),
            if (_saveError != null) ...[
              AppSpacing.gapMd,
              ActionErrorCard(
                error: _saveError!,
                text: _saveError!.code == 'ROUTE_STOPS_CHANGED'
                    ? context.tr('action.day_changed')
                    : null,
              ),
            ] else if (_loadError != null) ...[
              AppSpacing.gapMd,
              ActionErrorCard(error: _loadError!),
            ],
            if (day.runs) ...[
              AppSpacing.gapMd,
              _Counts(day: day),
              if (canEdit) ...[
                AppSpacing.gapMd,
                AppButton(
                  key: const Key('day-add'),
                  label: context.tr('action.day_add'),
                  icon: Icons.person_add_alt_1_outlined,
                  loading: _saving,
                  onPressed: busy ? null : _add,
                ),
              ],
              AppSpacing.gapMd,
              if (day.stops.isEmpty)
                LeadNote(text: context.tr('action.day_empty')),
              for (final s in day.stops) ...[
                _StopRow(
                  stop: s,
                  action: !canEdit
                      ? null
                      : AppButton(
                          key: Key('day-remove-${s.client.id}'),
                          label: context.tr('action.day_remove'),
                          icon: Icons.person_remove_outlined,
                          variant: AppButtonVariant.outline,
                          onPressed: busy
                              ? null
                              : () => _edit(
                                  s.client.id,
                                  s.client.name,
                                  DayEditKind.remove,
                                ),
                        ),
                ),
                AppSpacing.gapSm,
              ],
            ],
            if (day.removed.isNotEmpty)
              LeadSection(
                title: context.tr('action.day_removed'),
                children: [
                  for (final s in day.removed)
                    _StopRow(
                      stop: s,
                      action: !canEdit
                          ? null
                          : AppButton(
                              key: Key('day-restore-${s.client.id}'),
                              label: context.tr('action.day_restore'),
                              icon: Icons.undo,
                              variant: AppButtonVariant.outline,
                              onPressed: busy
                                  ? null
                                  : () => _edit(
                                      s.client.id,
                                      s.client.name,
                                      DayEditKind.restore,
                                    ),
                            ),
                    ),
                ],
              ),
            if (day.offPlan.isNotEmpty)
              LeadSection(
                title: context.tr('action.day_off_plan'),
                children: [for (final s in day.offPlan) DayStopTile(stop: s)],
              ),
          ],
        ),
      ),
    );
  }
}

/// Planned, visited, with a sale or a commande: the API's counts.
class _Counts extends StatelessWidget {
  const _Counts({required this.day});

  final RouteDayView day;

  @override
  Widget build(BuildContext context) {
    Widget cell(String key, int v) => Expanded(
      child: Column(
        children: [
          Text(
            Money.ltr('$v'),
            style: AppTextStyles.h2.copyWith(
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
          Text(
            context.tr(key),
            textAlign: TextAlign.center,
            style: AppTextStyles.body.copyWith(color: context.textMuted),
          ),
        ],
      ),
    );
    return AppCard(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          cell('action.day_planned', day.planned),
          cell('action.day_visited', day.visited),
          cell('action.day_productive', day.productive),
        ],
      ),
    );
  }
}

/// A stop (task 03's tile, not tappable) with the lead's button under it.
class _StopRow extends StatelessWidget {
  const _StopRow({required this.stop, this.action});

  final DayStop stop;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      DayStopTile(stop: stop),
      if (action != null) ...[const SizedBox(height: AppSpacing.xs), action!],
    ],
  );
}

/// The clients the lead may add to the day, searched by name or code.
class _CandidatePicker extends StatefulWidget {
  const _CandidatePicker({
    required this.routeId,
    required this.date,
    required this.repo,
  });

  final String routeId;
  final String date;
  final MemberActionsRepository repo;

  @override
  State<_CandidatePicker> createState() => _CandidatePickerState();
}

class _CandidatePickerState extends State<_CandidatePicker> {
  List<DayStopClient>? _items;
  ApiError? _error;
  int _seq = 0;

  /// The search waits this long after the last key (perf P3: each search
  /// reads the company's clients on the server).
  static const debounce = Duration(milliseconds: 300);

  /// The fewest characters a search sends; an empty box lists the first
  /// clients. The API has no minimum of its own.
  static const minChars = 2;

  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _search('');
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _typed(String q) {
    _timer?.cancel();
    final text = q.trim();
    if (text.isNotEmpty && text.length < minChars) {
      // Too short to search: an answer still on its way is dropped too.
      _seq++;
      return;
    }
    _timer = Timer(debounce, () => _search(text));
  }

  Future<void> _search(String q) async {
    final seq = ++_seq;
    final r = await widget.repo.candidates(widget.routeId, widget.date, q);
    // A newer search answered or will answer: drop this one.
    if (!mounted || seq != _seq) return;
    setState(() {
      switch (r) {
        case Success(:final data):
          _items = data.items;
          _error = null;
        case Failure(:final error):
          _error = error;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(
              AppSpacing.lg,
              AppSpacing.lg,
              AppSpacing.lg,
              AppSpacing.sm,
            ),
            child: Text(context.tr('action.day_add'), style: AppTextStyles.h2),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.lg),
            child: TextField(
              key: const Key('candidate-search'),
              autofocus: true,
              style: AppTextStyles.bodyLarge,
              decoration: InputDecoration(
                hintText: context.tr('action.day_search'),
                prefixIcon: const Icon(Icons.search),
              ),
              onChanged: _typed,
            ),
          ),
          AppSpacing.gapSm,
          if (_error != null)
            Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: ActionErrorCard(error: _error!),
            ),
          Expanded(
            child: items == null
                ? const ListSkeleton()
                : items.isEmpty
                ? Padding(
                    padding: const EdgeInsets.all(AppSpacing.lg),
                    child: Text(
                      context.tr('action.day_no_candidate'),
                      style: AppTextStyles.bodyLarge,
                    ),
                  )
                : ListView.separated(
                    padding: const EdgeInsets.fromLTRB(
                      AppSpacing.lg,
                      AppSpacing.sm,
                      AppSpacing.lg,
                      AppSpacing.xxl,
                    ),
                    itemCount: items.length,
                    separatorBuilder: (_, _) => AppSpacing.gapSm,
                    itemBuilder: (context, i) {
                      final c = items[i];
                      return AppCard(
                        key: Key('candidate-${c.id}'),
                        onTap: () => Navigator.of(context).pop(c),
                        child: Row(
                          children: [
                            const Icon(Icons.person_add_alt_1_outlined),
                            const SizedBox(width: AppSpacing.md),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    c.name,
                                    style: AppTextStyles.bodyLarge.copyWith(
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                  Text(
                                    [c.code, ?c.commune].join(' · '),
                                    style: AppTextStyles.body.copyWith(
                                      color: context.textMuted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
