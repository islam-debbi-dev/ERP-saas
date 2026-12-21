import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../localization/tr.dart';
import '../../network/money_action.dart';

/// The four field writes whose answer can be lost.
enum MoneyKind { sale, versement, delivery, visit }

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
  });

  final MoneyKind kind;
  final MoneyDoubt doubt;
  final bool busy;
  final VoidCallback onRetry;
  final VoidCallback onClose;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (doubt == MoneyDoubt.none) return child;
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

/// Keeps a money form from closing silently while a send is on its way or
/// its outcome is unknown: Back asks first ([confirmLeaveInDoubt]). Leaving
/// pops with [result] (the saved document if it came back meanwhile);
/// staying retries when the outcome is unknown.
class MoneyLeaveGuard extends StatelessWidget {
  const MoneyLeaveGuard({
    super.key,
    required this.kind,
    required this.inDoubt,
    required this.canRetry,
    required this.onRetry,
    required this.child,
    this.result,
  });

  final MoneyKind kind;

  /// Sending, or the last send's outcome is unknown.
  final bool inDoubt;
  final bool canRetry;
  final VoidCallback onRetry;
  final Object? Function()? result;
  final Widget child;

  @override
  Widget build(BuildContext context) => PopScope<Object?>(
    canPop: !inDoubt,
    onPopInvokedWithResult: (didPop, _) async {
      if (didPop) return;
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
    child: child,
  );
}
