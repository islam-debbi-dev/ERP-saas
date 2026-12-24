import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/helpers/algiers_day.dart';
import '../../../core/localization/tr.dart';
import '../../../core/models/erp_codes.dart';
import '../data/load_request_models.dart';

/// The "Mon camion" tab of [role]; the request screens live under it.
String truckPathFor(String? role) =>
    role == Role.livreur ? '/livreur/truck' : '/seller/truck';

/// "il y a 20 min", then the hour, then the date for an earlier day.
String requestTime(BuildContext context, DateTime at, [DateTime? now]) {
  final present = now ?? DateTime.now();
  if (AlgiersDay.of(at) != AlgiersDay.of(present)) {
    return AlgiersDay.display(AlgiersDay.of(at));
  }
  final minutes = present.difference(at).inMinutes;
  if (minutes < 1) return context.tr('load_requests.just_now');
  if (minutes < 60) return context.trCount('load_requests.ago', minutes);
  return AlgiersDay.time(at);
}

/// Dark enough to read on a light page.
Color toneText(BuildContext context, Color tone) =>
    context.isDarkMode ? tone : Color.lerp(tone, AppColors.ink, 0.4)!;

/// Icon and words in one colour.
class ToneLine extends StatelessWidget {
  const ToneLine({
    super.key,
    required this.icon,
    required this.text,
    required this.color,
    this.style,
  });

  final IconData icon;
  final String text;
  final Color color;
  final TextStyle? style;

  @override
  Widget build(BuildContext context) => Row(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Icon(icon, size: 20, color: color),
      AppSpacing.gapSm,
      Expanded(
        child: Text(
          text,
          style: (style ?? Theme.of(context).textTheme.bodyMedium)?.copyWith(
            color: color,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    ],
  );
}

(IconData, String, Color) requestStatusLook(String status) => switch (status) {
  LoadRequestStatus.accepted => (
    Icons.check_circle_outline,
    'load_requests.status_accepted',
    AppColors.success,
  ),
  LoadRequestStatus.refused => (
    Icons.cancel_outlined,
    'load_requests.status_refused',
    AppColors.error,
  ),
  LoadRequestStatus.cancelled => (
    Icons.block,
    'load_requests.status_cancelled',
    AppColors.textTertiary,
  ),
  _ => (
    Icons.hourglass_top_rounded,
    'load_requests.status_pending',
    AppColors.warning,
  ),
};

/// A plain screen body: one sentence, and one button when there is a way out.
class MessageBody extends StatelessWidget {
  const MessageBody({
    super.key,
    required this.icon,
    required this.text,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String text;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) => AppEmptyState(
    icon: icon,
    title: text,
    actionLabel: actionLabel,
    onAction: onAction,
  );
}
