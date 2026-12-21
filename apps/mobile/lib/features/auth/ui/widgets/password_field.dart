import 'package:flutter/material.dart';

import '../../../../core/localization/tr.dart';
import 'auth_field_group.dart';

/// Minimum length of a new password, as the API requires.
const minPasswordLength = 8;

/// Password row with a show/hide toggle. Enforces [minPasswordLength]
/// unless [validateLength] is off (login, "current password").
class PasswordField extends StatefulWidget {
  const PasswordField({
    super.key,
    required this.controller,
    required this.label,
    this.validator,
    this.validateLength = true,
    this.newPassword = false,
    this.textInputAction = TextInputAction.next,
    this.onSubmitted,
    this.scrollPadding = const EdgeInsets.all(20),
  });

  final TextEditingController controller;
  final String label;
  final FormFieldValidator<String>? validator;
  final bool validateLength;

  /// A password being chosen (autofill offers to generate and save it).
  final bool newPassword;
  final TextInputAction textInputAction;
  final ValueChanged<String>? onSubmitted;
  final EdgeInsets scrollPadding;

  @override
  State<PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<PasswordField> {
  bool _obscure = true;

  // Out of the traversal order, so "Next" goes to the next field.
  final _toggle = FocusNode(skipTraversal: true);

  @override
  void dispose() {
    _toggle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AuthField(
      controller: widget.controller,
      icon: Icons.lock_outline_rounded,
      label: widget.label,
      obscureText: _obscure,
      textInputAction: widget.textInputAction,
      onSubmitted: widget.onSubmitted,
      scrollPadding: widget.scrollPadding,
      autofillHints: [
        widget.newPassword ? AutofillHints.newPassword : AutofillHints.password,
      ],
      suffix: IconButton(
        focusNode: _toggle,
        constraints: const BoxConstraints.tightFor(width: 48, height: 48),
        tooltip: context.tr(
          _obscure ? 'auth.show_password' : 'auth.hide_password',
        ),
        icon: Icon(
          _obscure ? Icons.visibility_outlined : Icons.visibility_off_outlined,
        ),
        onPressed: () => setState(() => _obscure = !_obscure),
      ),
      validator: (value) {
        final v = value ?? '';
        if (v.isEmpty) return context.tr('auth.password_required');
        // The API's minimum for a new password (passwordField in auth.ts).
        if (widget.validateLength && v.length < minPasswordLength) {
          return context.tr('auth.password_too_short');
        }
        return widget.validator?.call(v);
      },
    );
  }
}
