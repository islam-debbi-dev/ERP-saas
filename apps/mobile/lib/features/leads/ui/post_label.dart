import 'package:flutter/material.dart';

import '../../../core/design/design.dart';
import '../../../core/helpers/money.dart';
import '../../../core/localization/tr.dart';
import '../../stats/data/post_models.dart';

/// The label of a post or a truck (phase 41c): the big line is the post's
/// name in the app language (from the API `labels`) or the truck code, the
/// small muted line is who holds it, and "Poste vacant" in the warning colour
/// (with an icon, so the colour is not the only cue) when nobody does.
///
/// Both lines wrap: at 360 px in Arabic a long truck code goes on a second
/// line and is never cut. A person row ([PostCarrier.isPerson]) shows the
/// name only.
class PostLabel extends StatelessWidget {
  const PostLabel({
    super.key,
    required this.carrier,
    this.holder,
    this.titleStyle,
  });

  final PostCarrier carrier;

  /// Overrides [PostCarrier.holder], for a screen that knows the holder
  /// better than the carrier (a targets line: the row's person).
  final String? holder;

  /// The big line's style; `h3` by default.
  final TextStyle? titleStyle;

  @override
  Widget build(BuildContext context) {
    final lang = Localizations.localeOf(context).languageCode;
    final title = carrier.title(lang);
    final who = holder ?? carrier.holder;
    final vacant = carrier.vacant && (who == null || who.isEmpty);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          // A truck code is Latin: keep it left to right inside Arabic.
          carrier.isVehicle ? Money.ltr(title) : title,
          key: const Key('post-title'),
          softWrap: true,
          style: titleStyle ?? AppTextStyles.h3,
        ),
        if (vacant)
          Padding(
            padding: const EdgeInsets.only(top: AppSpacing.xxs),
            child: Row(
              key: const Key('post-vacant'),
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(
                  Icons.warning_amber_rounded,
                  size: 18,
                  color: AppColors.warning,
                ),
                const SizedBox(width: AppSpacing.xxs),
                Flexible(
                  child: Text(
                    context.tr('post.vacant'),
                    softWrap: true,
                    style: AppTextStyles.body.copyWith(
                      color: AppColors.warning,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
              ],
            ),
          )
        else if (who != null && who.isNotEmpty && !carrier.isPerson)
          Padding(
            padding: const EdgeInsets.only(top: AppSpacing.xxs),
            child: Text(
              who,
              key: const Key('post-holder'),
              softWrap: true,
              style: AppTextStyles.body.copyWith(color: context.textMuted),
            ),
          ),
      ],
    );
  }
}
