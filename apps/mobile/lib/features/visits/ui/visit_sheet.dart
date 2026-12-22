import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../core/models/erp_codes.dart';
import '../../../core/session/session_cubit.dart';

import '../../../core/components/widgets/money_doubt.dart';
import '../../../core/components/widgets/text_prompt.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/geo/geo_capture.dart';
import '../../../core/geo/geo_fix.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/network/money_action.dart';
import '../../../core/offline/offline_form.dart';
import '../../../core/offline/offline_queue.dart';
import '../../../core/offline/offline_rules.dart';
import '../../../core/offline/offline_service.dart';
import '../../auth/ui/widgets/form_error_banner.dart';
import '../../geo/ui/position_required_card.dart';
import '../data/visits_repository.dart';
import '../logic/visit_form.dart';

/// "Terminer la visite": the outcome, linked to the document made during the
/// visit, or NO_SALE with a reason (OTHER needs a note), GPS, `POST /visits`.
/// Pops with the saved visit. [draft] is kept by the caller for the whole
/// visit: a sheet closed while the answer was lost reopens on the same
/// request (same key, same body), never a second visit.
Future<VisitSaved?> showVisitSheet(
  BuildContext context, {
  required String clientId,
  required VisitStart start,
  required VisitDocs docs,
  VisitDraft? draft,
}) => showModalBottomSheet<VisitSaved>(
  context: context,
  // Above the tab bar (M-07).
  useRootNavigator: true,
  isScrollControlled: true,
  showDragHandle: true,
  builder: (_) =>
      VisitSheet(clientId: clientId, start: start, docs: docs, draft: draft),
);

/// The end of one visit across sheet openings: its request (key and frozen
/// body), the form and the position read for it.
class VisitDraft {
  final MoneyRequest request = MoneyRequest();

  /// The same visit in the phone's queue (offline mode).
  final OfflineTicket ticket = OfflineTicket();
  VisitForm? form;
  GeoFix? fix;
  bool located = false;
  ApiError? error;
}

class VisitSheet extends StatefulWidget {
  VisitSheet({
    super.key,
    required this.clientId,
    required this.start,
    required this.docs,
    VisitDraft? draft,
  }) : draft = draft ?? VisitDraft();

  final String clientId;
  final VisitStart start;
  final VisitDocs docs;
  final VisitDraft draft;

  @override
  State<VisitSheet> createState() => _VisitSheetState();
}

class _VisitSheetState extends State<VisitSheet> {
  VisitDraft get _draft => widget.draft;
  MoneyRequest get _request => _draft.request;

  // A frozen visit (answer lost) reopens on its own form; otherwise the
  // documents made since then count.
  late VisitForm _form =
      (_request.frozen || _request.inDoubt ? _draft.form : null) ??
      VisitForm(
        clientId: widget.clientId,
        start: widget.start,
        docs: widget.docs,
        outcome: widget.docs.suggestedOutcome,
      );
  bool _busy = false;
  bool _showErrors = false;
  late ApiError? _error = _draft.error;

  bool get _locked => _busy || _request.inDoubt;

  /// The outcomes this user can reach: a sale or a versement alone is not
  /// offered without the right to make one (M-27).
  List<String> get _outcomes {
    final user = context.read<SessionCubit>().state.user;
    if (user == null) return VisitOutcome.all;
    return [
      for (final o in VisitOutcome.all)
        if (widget.docs.allows(o) &&
                (o == VisitOutcome.sale || o == VisitOutcome.paymentOnly) ||
            switch (o) {
              VisitOutcome.sale => user.can(Permission.salesCreate),
              VisitOutcome.paymentOnly => user.can(Permission.paymentsCreate),
              _ => true,
            })
          o,
    ];
  }

  /// Keeps the typed note when the sheet reopens on the same visit.
  late final _note = TextEditingController(text: _form.note);

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  void _setForm(VisitForm form) {
    if (_locked) return;
    setState(() => _form = _draft.form = form);
  }

  /// The visit through the phone's queue (phase 47).
  Future<void> _saveOffline(
    OfflineQueue queue,
    MoneyActionRunner runner,
  ) async {
    final body = _form.toJson(
      endedAt: DateTime.now(),
      geo: geoInputJson(_draft.fix),
    );
    final outcome = await queue.submit(
      _draft.ticket,
      () => OfflineDraft(
        kind: OfflineKind.visit,
        path: '/visits',
        body: body,
        clientId: widget.clientId,
        clientName: widget.start.clientName,
      ),
      whyNotIssue: () =>
          OfflineRules().whyNotPosition(hasPosition: _draft.fix != null),
      askGeoNote: runner.askGeoNote,
    );
    final end = formEnd(
      outcome,
      decode: (json) => VisitSaved.fromJson(json! as Map<String, dynamic>),
      provisional: (op) =>
          VisitSaved(id: OfflineQueue.localId(op.opId), outcome: _form.outcome),
    );
    _request.doubt = end.doubt;
    _draft.error = end.error;
    if (end.doubt == MoneyDoubt.none) _draft.located = false;
    if (!mounted) return;
    if (end.result != null) return Navigator.of(context).pop(end.result);
    setState(() {
      _busy = false;
      _error = end.error;
    });
  }

  Future<void> _save() async {
    if (_busy || _request.doubt == MoneyDoubt.check) return;
    if (!_request.frozen && _form.errors.isNotEmpty) {
      setState(() => _showErrors = true);
      return;
    }
    _draft.form = _form;
    setState(() {
      _busy = true;
      _error = null;
    });
    // One position per request: a retry after a lost answer sends the same.
    if (!_draft.located) {
      _draft.fix = await captureGeo(context);
      _draft.located = true;
    }
    if (!mounted) return;
    final repo = getIt<VisitsRepository>();
    final runner = MoneyActionRunner(
      askGeoNote: (error) => askText(
        context,
        title: context.tr('geo.note_title'),
        message: apiErrorText(context, error),
        label: context.tr('geo.note_label'),
        minLength: 3,
        confirmLabel: context.tr('geo.note_send'),
      ),
    );
    final queue = OfflineService.activeQueue();
    if (queue != null && !_request.frozen) return _saveOffline(queue, runner);
    // The end time is frozen with the body: a retry sends the same one.
    final result = await runner.send(
      _request,
      () =>
          _form.toJson(endedAt: DateTime.now(), geo: geoInputJson(_draft.fix)),
      (k, b) => repo.create(b, k),
    );
    _draft.error = result is Failure<VisitSaved> ? result.error : null;
    // Refused, nothing saved: the next try reads the position again, or a
    // visit refused without one could never be saved.
    if (!_request.frozen) _draft.located = false;
    if (!mounted) return;
    switch (result) {
      case Success(:final data):
        Navigator.of(context).pop(data);
      case Failure(:final error):
        setState(() {
          _busy = false;
          _error = error;
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final errors = _showErrors ? _form.errors : const <String>[];
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.xl,
            0,
            AppSpacing.xl,
            AppSpacing.xl,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(context.tr('visit.title'), style: text.titleLarge),
              AppSpacing.gapMd,
              if (_error != null && !_request.inDoubt) ...[
                if (isPositionRequired(_error))
                  PositionRequiredCard(onRetry: _save, busy: _busy)
                else
                  FormErrorBanner(message: apiErrorText(context, _error!)),
                AppSpacing.gapMd,
              ],
              IgnorePointer(
                ignoring: _locked,
                child: ExcludeFocus(
                  excluding: _locked,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      RadioGroup<String>(
                        groupValue: _form.outcome,
                        onChanged: (v) {
                          if (v != null && widget.docs.allows(v)) {
                            _setForm(_form.copyWith(outcome: v));
                          }
                        },
                        child: Column(
                          children: [
                            for (final o in _outcomes)
                              RadioListTile<String>(
                                contentPadding: EdgeInsets.zero,
                                value: o,
                                enabled: widget.docs.allows(o),
                                title: Text(context.tr('visit.outcome_$o')),
                                subtitle: widget.docs.allows(o)
                                    ? null
                                    : Text(
                                        context.tr('visit.needs_document_$o'),
                                      ),
                              ),
                          ],
                        ),
                      ),
                      if (_form.outcome == VisitOutcome.noSale) ...[
                        AppSpacing.gapSm,
                        Text(
                          context.tr('visit.reason'),
                          style: text.titleSmall,
                        ),
                        AppSpacing.gapSm,
                        Wrap(
                          spacing: AppSpacing.sm,
                          runSpacing: AppSpacing.sm,
                          children: [
                            for (final r in NoSaleReason.all)
                              ChoiceChip(
                                label: Text(context.tr('visit.reason_$r')),
                                selected: _form.reason == r,
                                onSelected: (_) =>
                                    _setForm(_form.copyWith(reason: r)),
                              ),
                          ],
                        ),
                        if (errors.contains('visit.error_reason'))
                          Padding(
                            padding: const EdgeInsets.only(top: AppSpacing.xs),
                            child: Text(
                              context.tr('visit.error_reason'),
                              style: const TextStyle(color: AppColors.error),
                            ),
                          ),
                      ],
                      AppSpacing.gapMd,
                      TextField(
                        controller: _note,
                        maxLength: 255,
                        minLines: 1,
                        maxLines: 3,
                        decoration: InputDecoration(
                          labelText: context.tr(
                            _form.reason == NoSaleReason.other
                                ? 'visit.note_required'
                                : 'order.note',
                          ),
                          errorText: errors.contains('visit.error_note')
                              ? context.tr('visit.error_note')
                              : null,
                        ),
                        onChanged: (v) => _setForm(_form.copyWith(note: v)),
                      ),
                    ],
                  ),
                ),
              ),
              AppSpacing.gapLg,
              if (_request.inDoubt)
                MoneyDoubtPanel(
                  kind: MoneyKind.visit,
                  doubt: _request.doubt,
                  busy: _busy,
                  onRetry: _save,
                  onClose: () => Navigator.of(context).maybePop(),
                )
              else
                AppButton(
                  label: context.tr('visit.save'),
                  icon: Icons.flag_outlined,
                  loading: _busy,
                  onPressed: _save,
                ),
            ],
          ),
        ),
      ),
    );
  }
}
