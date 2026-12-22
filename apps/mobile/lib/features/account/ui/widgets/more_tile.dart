import 'package:flutter/material.dart';

import '../../../../core/components/widgets/buttons/common_list_button.dart';
import '../../../../core/design/design.dart';
import '../../../../core/localization/tr.dart';

/// One row of the Plus tab.
class MoreTile extends StatelessWidget {
  const MoreTile({
    super.key,
    required this.labelKey,
    required this.icon,
    required this.onTap,
  });

  final String labelKey;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => CommonListButton(
    label: context.tr(labelKey),
    leadingIcon: icon,
    trailingIcon: Icons.arrow_forward_ios,
    normalColor: Theme.of(context).cardColor,
    textColor: context.textMain,
    iconColor: context.textMain,
    onPressed: onTap,
  );
}
