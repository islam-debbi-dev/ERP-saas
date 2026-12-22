import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../localization/tr.dart';
import '../../network/money_action.dart';

/// The field writes whose answer can be lost (a new client included: its
/// wording speaks of a client, not of money).
enum MoneyKind { sale, versement, delivery, visit, client }

/// Shown in place of a money form's action when its last answer was lost
/// ([MoneyDoubt.unknown]: one big "Réessayer", which sends the same request
/// again) or must be checked ([MoneyDoubt.check]: "Fermer", no retry).
class MoneyDoubtPanel extends StatelessWidget {
  const MoneyDoubtPanel({
    super.key,
    required this.kind,
    required this.doubt,
    required this.busy,
    required this.onRetry,
    required this.onClose,
  });

  final MoneyKind kind;
  final MoneyDoubt doubt;
  final bool busy;
  final VoidCallback onRetry;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final unknown = doubt == MoneyDoubt.unknown;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          liveRegion: true,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                unknown ? Icons.wifi_off_rounded : Icons.warning_amber_rounded,
                color: AppColors.warning,
              ),
              AppSpacing.gapSm,
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr(
                        unknown ? 'money.unknown_title' : 'money.check_title',
                      ),
                      style: text.titleMedium,
                    ),
                    AppSpacing.gapXs,
                    Text(
                      context.tr(
                        'money.${kind.name}_${unknown ? 'unknown' : 'check'}',
                      ),
                      style: text.bodyMedium,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        AppSpacing.gapMd,
        if (unknown)
          AppButton(
            label: context.tr('common.retry'),
            icon: Icons.refresh_rounded,
            loading: busy,
            onPressed: onRetry,
          )
        else
          AppButton(
            label: context.tr('money.close'),
            variant: AppButtonVariant.outline,
            onPressed: onClose,
          ),
      ],
    );
  }
}

/// The fixed bottom of a money form: its own action row ([child]), or the
/// [MoneyDoubtPanel] while the outcome of the last send is not known.
class MoneyBottomArea extends StatelessWidget {
  const MoneyBottomArea({
    super.key,
    required this.kind,
    required this.doubt,
    required this.busy,
    required this.onRetry,
    required this.onClose,
    required this.child,
    this.notice,
  });

  final MoneyKind kind;
  final MoneyDoubt doubt;
  final bool busy;
  final VoidCallback onRetry;
  final VoidCallback onClose;
  final Widget child;

  /// The last refusal (stock, plafond, network...), shown just above
  /// [child] so it is in view where the user tapped (M-11). A long one
  /// scrolls inside 40 % of the room the keyboard leaves.
  final Widget? notice;

  @override
  Widget build(BuildContext context) {
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    // Above the keyboard (M-15): the save button stays in reach, with a
    // "Terminé" that closes the pad (the iOS number pad has no key for it).
    if (keyboard > 0) {
      return Padding(
        padding: EdgeInsets.only(bottom: keyboard),
        child: MediaQuery.removeViewInsets(
          context: context,
          removeBottom: true,
          child: Material(
            color: Theme.of(context).scaffoldBackgroundColor,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Align(
                  alignment: AlignmentDirectional.centerEnd,
                  child: TextButton(
                    key: const Key('keyboard-done'),
                    style: TextButton.styleFrom(
                      minimumSize: const Size(64, AppSpacing.minTouch),
                    ),
                    onPressed: () =>
                        FocusManager.instance.primaryFocus?.unfocus(),
                    child: Text(context.tr('money.keyboard_done')),
                  ),
                ),
                _content(context, keyboard),
              ],
            ),
          ),
        ),
      );
    }
    return _content(context, 0);
  }

  Widget _content(BuildContext context, double keyboard) {
    if (doubt == MoneyDoubt.none) {
      if (notice == null) return child;
      return Material(
        color: Theme.of(context).scaffoldBackgroundColor,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                AppSpacing.lg,
                AppSpacing.md,
                AppSpacing.lg,
                0,
              ),
              child: ConstrainedBox(
                // 40 % of what the keyboard leaves, at least three lines.
                constraints: BoxConstraints(
                  maxHeight: math.max(
                    72,
                    (MediaQuery.sizeOf(context).height - keyboard) * 0.4,
                  ),
                ),
                child: SingleChildScrollView(
                  key: const Key('money-notice'),
                  child: notice,
                ),
              ),
            ),
            child,
          ],
        ),
      );
    }
    return SafeArea(
      top: false,
      child: Container(
        padding: const EdgeInsets.all(AppSpacing.lg),
        decoration: BoxDecoration(
          color: Theme.of(context).scaffoldBackgroundColor,
          border: Border(top: BorderSide(color: context.fieldBorder)),
        ),
        child: MoneyDoubtPanel(
          kind: kind,
          doubt: doubt,
          busy: busy,
          onRetry: onRetry,
          onClose: onClose,
        ),
      ),
    );
  }
}

/// Back (button, gesture, header arrow) on a money form while its outcome is
/// not known: true = leave anyway. The default button stays (and retries
/// when [canRetry]).
Future<bool> confirmLeaveInDoubt(
  BuildContext context,
  MoneyKind kind, {
  required bool canRetry,
}) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('money.leave_title')),
        content: Text(c.tr('money.${kind.name}_leave')),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(c).pop(true),
            child: Text(c.tr('money.leave')),
          ),
          FilledButton(
            autofocus: true,
            onPressed: () => Navigator.of(c).pop(false),
            child: Text(c.tr(canRetry ? 'money.stay_retry' : 'money.stay')),
          ),
        ],
      ),
    ) ??
    false;

/// Back on a money form with unsaved work (M-03): "Quitter sans
/// enregistrer ?". The default (autofocus, filled) keeps the form; true =
/// leave. [what] names the work: sale, order, versement or delivery.
Future<bool> confirmLeaveUnsaved(BuildContext context, String what) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('money.unsaved_title')),
        content: Text(c.tr('money.${what}_unsaved')),
        actions: [
          TextButton(
            key: const Key('leave-unsaved'),
            onPressed: () => Navigator.of(c).pop(true),
            child: Text(c.tr('money.unsaved_leave')),
          ),
          FilledButton(
            key: const Key('stay-unsaved'),
            autofocus: true,
            onPressed: () => Navigator.of(c).pop(false),
            child: Text(c.tr('money.${what}_continue')),
          ),
        ],
      ),
    ) ??
    false;

/// Keeps a money form from closing silently while a send is on its way or
/// its outcome is unknown: Back asks first ([confirmLeaveInDoubt]). Leaving
/// pops with [result] (the saved document if it came back meanwhile);
/// staying retries when the outcome is unknown. With unsaved work
/// ([dirty]) and nothing sent, Back asks [confirmLeaveUnsaved] first.
class MoneyLeaveGuard extends StatelessWidget {
  const MoneyLeaveGuard({
    super.key,
    required this.kind,
    required this.inDoubt,
    required this.canRetry,
    required this.onRetry,
    required this.child,
    this.result,
    this.dirty = false,
    this.unsaved,
  });

  final MoneyKind kind;

  /// Something typed or chosen that Back would lose.
  final bool dirty;

  /// The work [confirmLeaveUnsaved] names; defaults to [kind].
  final String? unsaved;

  /// Sending, or the last send's outcome is unknown.
  final bool inDoubt;
  final bool canRetry;
  final VoidCallback onRetry;
  final Object? Function()? result;
  final Widget child;

  @override
  Widget build(BuildContext context) => PopScope<Object?>(
    canPop: !inDoubt && !dirty,
    onPopInvokedWithResult: (didPop, _) async {
      if (didPop) return;
      if (!inDoubt) {
        final leave = await confirmLeaveUnsaved(context, unsaved ?? kind.name);
        if (leave && context.mounted) Navigator.of(context).pop();
        return;
      }
      final leave = await confirmLeaveInDoubt(
        context,
        kind,
        canRetry: canRetry,
      );
      if (!context.mounted) return;
      if (leave) {
        Navigator.of(context).pop(result?.call());
      } else if (canRetry) {
        onRetry();
      }
    },
    // A tap on nothing in particular closes the keyboard (M-15); taps on
    // buttons and fields still reach them.
    child: GestureDetector(
      behavior: HitTestBehavior.translucent,
      onTap: () => FocusManager.instance.primaryFocus?.unfocus(),
      child: child,
    ),
  );
}
