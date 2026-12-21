import 'package:flutter/material.dart';

import '../../../../core/design/design.dart';

/// Start inset of the row separators: the width of the leading icon.
const double _iconWidth = 48;

/// One card holding the form rows, with thin separators. While a row has
/// focus the card gets a primary border; the border is always laid out, so
/// nothing moves.
class AuthFieldGroup extends StatefulWidget {
  const AuthFieldGroup({super.key, required this.children});

  final List<Widget> children;

  @override
  State<AuthFieldGroup> createState() => _AuthFieldGroupState();
}

class _AuthFieldGroupState extends State<AuthFieldGroup> {
  bool _focused = false;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Focus(
      canRequestFocus: false,
      skipTraversal: true,
      onFocusChange: (focused) => setState(() => _focused = focused),
      child: Container(
        decoration: BoxDecoration(
          color: context.isDarkMode ? AppColors.darkSurface : AppColors.grouped,
          borderRadius: AppRadius.mdAll,
          border: Border.all(
            color: _focused ? scheme.primary : Colors.transparent,
            width: 1.5,
          ),
        ),
        child: Material(
          type: MaterialType.transparency,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (i, row) in widget.children.indexed) ...[
                if (i > 0)
                  Divider(
                    height: 1,
                    thickness: 1,
                    indent: _iconWidth,
                    color: scheme.outline,
                  ),
                row,
              ],
            ],
          ),
        ),
      ),
    );
  }
}

/// One row of an [AuthFieldGroup]: a text field with a leading icon (primary
/// while the row has focus) and a floating label. A validator message shows
/// under the text, inside the card.
class AuthField extends StatefulWidget {
  const AuthField({
    super.key,
    required this.controller,
    required this.icon,
    required this.label,
    this.hint,
    this.validator,
    this.obscureText = false,
    this.suffix,
    this.keyboardType,
    this.textInputAction = TextInputAction.next,
    this.autofillHints,
    this.textDirection,
    this.onSubmitted,
    this.scrollPadding = const EdgeInsets.all(20),
  });

  final TextEditingController controller;
  final IconData icon;
  final String label;
  final String? hint;
  final FormFieldValidator<String>? validator;
  final bool obscureText;
  final Widget? suffix;
  final TextInputType? keyboardType;
  final TextInputAction textInputAction;
  final Iterable<String>? autofillHints;

  /// Direction of the typed text only: the label and the icon follow the page.
  final TextDirection? textDirection;
  final ValueChanged<String>? onSubmitted;
  final EdgeInsets scrollPadding;

  @override
  State<AuthField> createState() => _AuthFieldState();
}

class _AuthFieldState extends State<AuthField> {
  bool _focused = false;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    // Text typed in the other direction still starts at the page's start.
    final flipped =
        widget.textDirection != null &&
        widget.textDirection != Directionality.of(context);
    return Focus(
      canRequestFocus: false,
      skipTraversal: true,
      onFocusChange: (focused) => setState(() => _focused = focused),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: TextFormField(
          controller: widget.controller,
          obscureText: widget.obscureText,
          keyboardType: widget.keyboardType,
          textInputAction: widget.textInputAction,
          autofillHints: widget.autofillHints,
          autocorrect: false,
          enableSuggestions: false,
          textDirection: widget.textDirection,
          textAlign: flipped ? TextAlign.end : TextAlign.start,
          onFieldSubmitted: widget.onSubmitted,
          scrollPadding: widget.scrollPadding,
          validator: widget.validator,
          // Text colour, not red: red on the card fill is hard to read.
          errorBuilder: (context, message) => Row(
            children: [
              const Icon(
                Icons.error_outline_rounded,
                size: 16,
                color: AppColors.error,
              ),
              const SizedBox(width: AppSpacing.xs),
              Expanded(
                child: Text(message, style: theme.textTheme.labelMedium),
              ),
            ],
          ),
          decoration: InputDecoration(
            labelText: widget.label,
            hintText: widget.hint,
            hintTextDirection: widget.textDirection,
            border: InputBorder.none,
            contentPadding: const EdgeInsetsDirectional.fromSTEB(0, 8, 12, 8),
            prefixIcon: Icon(widget.icon),
            prefixIconColor: _focused
                ? theme.colorScheme.primary
                : context.textMuted,
            prefixIconConstraints: const BoxConstraints(
              minWidth: _iconWidth,
              minHeight: 48,
            ),
            suffixIcon: widget.suffix,
          ),
        ),
      ),
    );
  }
}
