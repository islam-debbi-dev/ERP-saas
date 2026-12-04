import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/error_messages.dart';

/// Pieces shared by the superviseur's action screens (phase 40g task 05).

/// The refusal of a write, in the user's language: the app's string for a
/// known code, else the API's own message.
class ActionErrorCard extends StatelessWidget {
  const ActionErrorCard({super.key, required this.error, this.text});

  final ApiError error;

  /// Replaces the code's text (e.g. "reloaded, make your changes again").
  final String? text;

  @override
  Widget build(BuildContext context) {
    final color = Theme.of(context).colorScheme.error;
    return Container(
      key: const Key('action-error'),
      padding: const EdgeInsets.all(AppSpacing.md),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        border: Border.all(color: color),
        borderRadius: AppRadius.mdAll,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.error_outline, color: color),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Text(
              text ?? apiErrorText(context, error),
              style: AppTextStyles.body,
            ),
          ),
        ],
      ),
    );
  }
}

/// Asks before a change that applies at once; true when confirmed.
Future<bool> confirmAction(
  BuildContext context, {
  required String title,
  required String message,
}) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(title),
        content: SingleChildScrollView(
          child: Text(message, style: AppTextStyles.bodyLarge),
        ),
        actions: [
          TextButton(
            key: const Key('confirm-cancel'),
            onPressed: () => Navigator.of(c).pop(false),
            child: Text(c.tr('common.cancel')),
          ),
          TextButton(
            key: const Key('confirm-ok'),
            onPressed: () => Navigator.of(c).pop(true),
            child: Text(c.tr('common.confirm')),
          ),
        ],
      ),
    ) ??
    false;

/// The success line of a write.
void showActionDone(BuildContext context, String text) {
  ScaffoldMessenger.maybeOf(context)
    ?..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));
}

/// A choice in a list (a zone, a truck): the whole row is the target, at
/// least 56 dp high, the picked one with a filled mark.
class ChoiceTile extends StatelessWidget {
  const ChoiceTile({
    super.key,
    required this.title,
    required this.selected,
    required this.onTap,
    this.subtitle,
    this.badge,
  });

  final String title;
  final String? subtitle;

  /// A word instead of the mark (e.g. "Zone actuelle"); the tile is then
  /// not tappable.
  final String? badge;
  final bool selected;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      selected: selected,
      button: onTap != null,
      child: AppCard(
        onTap: onTap,
        color: selected ? scheme.primary.withValues(alpha: 0.10) : null,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 40),
          child: Row(
            children: [
              Icon(
                badge != null
                    ? Icons.place_outlined
                    : selected
                    ? Icons.radio_button_checked
                    : Icons.radio_button_unchecked,
                color: selected ? scheme.primary : context.textMuted,
              ),
              const SizedBox(width: AppSpacing.md),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: AppTextStyles.bodyLarge.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    if (subtitle != null)
                      Text(
                        subtitle!,
                        style: AppTextStyles.body.copyWith(
                          color: context.textMuted,
                        ),
                      ),
                    if (badge != null)
                      Text(
                        badge!,
                        style: AppTextStyles.body.copyWith(
                          color: scheme.primary,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A bottom button area kept above the system bar; a refusal shows right
/// above the button, where the eye is after tapping it.
class ActionBottomBar extends StatelessWidget {
  const ActionBottomBar({super.key, required this.child, this.error});

  final Widget child;
  final Widget? error;

  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(
        AppSpacing.lg,
        AppSpacing.sm,
        AppSpacing.lg,
        AppSpacing.md,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (error != null) ...[error!, const SizedBox(height: AppSpacing.sm)],
          child,
        ],
      ),
    ),
  );
}

/// A short screen's content, all built at once (a zone list, a truck list),
/// scrollable and pullable to refresh.
class ActionScrollList extends StatelessWidget {
  const ActionScrollList({
    super.key,
    required this.children,
    this.padding = EdgeInsets.zero,
  });

  final List<Widget> children;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    physics: const AlwaysScrollableScrollPhysics(),
    padding: padding,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: children,
    ),
  );
}
