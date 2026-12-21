import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';

import '../../../core/design/app_text_styles.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/session/session_cubit.dart';
import 'widgets/auth_field_group.dart';
import 'widgets/auth_scaffold.dart';
import 'widgets/auth_submit.dart';
import 'widgets/password_field.dart';

/// `POST /auth/password`. [forced] when the user signed in with a temporary
/// password: no back button, only this screen or logout (every other API
/// route answers PASSWORD_CHANGE_REQUIRED until it is done).
class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key, this.forced = false});

  final bool forced;

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _form = GlobalKey<FormState>();
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _confirm = TextEditingController();
  bool _loading = false;
  String? _error;

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_loading || !_form.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _loading = true;
      _error = null;
    });
    final error = await context.read<SessionCubit>().changePassword(
      _current.text,
      _next.text,
    );
    if (!mounted) return;
    setState(() {
      _loading = false;
      _error = error == null ? null : apiErrorText(context, error);
    });
    if (error != null) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(context.tr('auth.password_changed'))),
    );
    // Forced: the router leaves this screen on the new session state.
    if (!widget.forced && context.canPop()) context.pop();
  }

  void _submitFromKeyboard() {
    if (AuthSubmit.filled([_current, _next, _confirm])) _submit();
  }

  @override
  Widget build(BuildContext context) {
    final error = _error != null;
    return AuthScaffold(
      showBack: !widget.forced,
      title: context.tr('auth.change_password_title'),
      subtitle: context.tr(
        widget.forced
            ? 'auth.change_password_forced'
            : 'auth.change_password_subtitle',
      ),
      footer: widget.forced
          ? TextButton(
              style: TextButton.styleFrom(
                minimumSize: const Size(48, 48),
                // A button text style does not inherit the app font.
                textStyle: AppTextStyles.label.copyWith(
                  fontFamily: AppTextStyles.fontFamily,
                ),
              ),
              onPressed: () => context.read<SessionCubit>().logout(),
              child: Text(context.tr('account.logout')),
            )
          : null,
      child: Form(
        key: _form,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AuthFieldGroup(
              children: [
                PasswordField(
                  controller: _current,
                  label: context.tr('auth.current_password'),
                  validateLength: false,
                  scrollPadding: AuthSubmit.scrollPadding(
                    error: error,
                    rowsBelow: 2,
                  ),
                ),
                PasswordField(
                  controller: _next,
                  label: context.tr('auth.new_password'),
                  newPassword: true,
                  scrollPadding: AuthSubmit.scrollPadding(
                    error: error,
                    rowsBelow: 1,
                  ),
                ),
                PasswordField(
                  controller: _confirm,
                  label: context.tr('auth.confirm_password'),
                  validateLength: false,
                  newPassword: true,
                  textInputAction: TextInputAction.done,
                  onSubmitted: (_) => _submitFromKeyboard(),
                  scrollPadding: AuthSubmit.scrollPadding(error: error),
                  validator: (v) => v != _next.text
                      ? context.tr('auth.password_mismatch')
                      : null,
                ),
              ],
            ),
            AuthSubmit(
              fields: [_current, _next, _confirm],
              label: context.tr('auth.save_password'),
              loading: _loading,
              onPressed: _submit,
              error: _error,
            ),
          ],
        ),
      ),
    );
  }
}
