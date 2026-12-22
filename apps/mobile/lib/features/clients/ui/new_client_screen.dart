import 'package:flutter/material.dart';

import '../../../core/components/widgets/money_doubt.dart';
import '../../../core/di/dependency_injection.dart';
import '../../../core/design/design.dart';
import '../../../core/localization/tr.dart';
import '../../../core/network/api_result.dart';
import '../../../core/network/api_error.dart';
import '../../../core/network/error_messages.dart';
import '../../../core/network/money_action.dart';
import '../../auth/ui/widgets/form_error_banner.dart';
import '../data/repo/clients_repository.dart';
import 'widgets/location_fields.dart';

/// A new client from the road (CLIENTS_CREATE): code, name, phone, wilaya /
/// daïra / commune, address. Pops with the created client.
///
/// One [MoneyRequest] per screen: its Idempotency-Key and frozen body. When
/// the answer is lost the form is locked and "Réessayer" sends the same
/// request again; the API replays it if the client was saved (M-26).
class NewClientScreen extends StatefulWidget {
  const NewClientScreen({super.key});

  @override
  State<NewClientScreen> createState() => _NewClientScreenState();
}

class _NewClientScreenState extends State<NewClientScreen> {
  final _form = GlobalKey<FormState>();
  final _code = TextEditingController();
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _address = TextEditingController();
  ClientPlace _place = const ClientPlace();
  bool _professional = false;
  bool _saving = false;
  String? _error;
  final MoneyRequest _request = MoneyRequest();

  /// The outcome of the last save is unknown (or must be checked).
  MoneyDoubt _doubt = MoneyDoubt.none;

  /// Nothing in the form may change: saving, or the outcome is unknown.
  bool get _locked => _saving || _doubt != MoneyDoubt.none;

  bool get _dirty =>
      _professional ||
      _place.wilaya != null ||
      [_code, _name, _phone, _address].any((c) => c.text.trim().isNotEmpty);

  @override
  void initState() {
    super.initState();
    for (final c in [_code, _name, _phone, _address]) {
      c.addListener(_onText);
    }
  }

  // Back asks only once something is typed: rebuild when that changes.
  bool _wasDirty = false;
  void _onText() {
    if (_dirty != _wasDirty) setState(() {});
  }

  @override
  void dispose() {
    for (final c in [_code, _name, _phone, _address]) {
      c.dispose();
    }
    super.dispose();
  }

  Map<String, dynamic> _body() => NewClient(
    code: _code.text,
    name: _name.text,
    phone: _phone.text,
    address: _address.text,
    wilaya: _place.wilaya,
    commune: _place.commune,
    professional: _professional,
  ).toJson();

  // No position is asked for a new client: the runner never needs a note.
  static const _runner = MoneyActionRunner(askGeoNote: _noNote);
  static Future<String?> _noNote(ApiError _) async => null;

  Future<void> _save() async {
    if (_saving) return;
    // A retry sends the frozen request: the form is locked and not checked
    // again.
    if (!_request.frozen && !(_form.currentState?.validate() ?? false)) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _saving = true;
      _error = null;
    });
    final repo = getIt<ClientsRepository>();
    final result = await _runner.send(
      _request,
      _body,
      (key, body) => repo.create(key, body),
    );
    if (!mounted) return;
    switch (result) {
      case Success(:final data):
        Navigator.of(context).pop(data);
      case Failure(:final error):
        setState(() {
          _saving = false;
          _doubt = _request.doubt;
          _error = apiErrorText(context, error);
        });
    }
  }

  String? _required(String? v) =>
      (v ?? '').trim().isEmpty ? context.tr('common.required') : null;

  @override
  Widget build(BuildContext context) {
    _wasDirty = _dirty;
    final locked = _locked;
    return MoneyLeaveGuard(
      kind: MoneyKind.client,
      dirty: _dirty,
      inDoubt: locked,
      canRetry: _doubt == MoneyDoubt.unknown,
      onRetry: _save,
      child: Scaffold(
        appBar: AppBar(title: Text(context.tr('clients.new'))),
        bottomNavigationBar: MoneyBottomArea(
          kind: MoneyKind.client,
          doubt: _doubt,
          busy: _saving,
          onRetry: _save,
          onClose: () => Navigator.of(context).maybePop(),
          child: SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(AppSpacing.lg),
              child: AppButton(
                label: context.tr('common.save'),
                loading: _saving,
                onPressed: _save,
              ),
            ),
          ),
        ),
        body: Form(
          key: _form,
          // Not a lazy list: a field scrolled out of one would not be
          // validated.
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(AppSpacing.lg),
            child: Column(
              children: [
                // The refusal stays in view; in doubt the panel below says it.
                if (_error != null && _doubt == MoneyDoubt.none) ...[
                  FormErrorBanner(message: _error!),
                  AppSpacing.gapLg,
                ],
                // Locked while it is sent and while the outcome is unknown.
                IgnorePointer(
                  ignoring: locked,
                  child: ExcludeFocus(excluding: locked, child: _fields()),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _fields() {
    return Column(
      children: [
        TextFormField(
          controller: _code,
          textDirection: TextDirection.ltr,
          textInputAction: TextInputAction.next,
          maxLength: 30,
          decoration: InputDecoration(labelText: context.tr('clients.code')),
          validator: _required,
        ),
        AppSpacing.gapSm,
        TextFormField(
          controller: _name,
          textInputAction: TextInputAction.next,
          maxLength: 160,
          decoration: InputDecoration(labelText: context.tr('clients.name')),
          validator: _required,
        ),
        AppSpacing.gapSm,
        TextFormField(
          controller: _phone,
          keyboardType: TextInputType.phone,
          textDirection: TextDirection.ltr,
          textInputAction: TextInputAction.next,
          maxLength: 40,
          decoration: InputDecoration(
            labelText: context.tr('clients.phone'),
            prefixIcon: const Icon(Icons.phone_outlined),
          ),
        ),
        AppSpacing.gapSm,
        LocationFields(
          value: _place,
          onChanged: (v) => setState(() => _place = v),
        ),
        AppSpacing.gapLg,
        TextFormField(
          controller: _address,
          textInputAction: TextInputAction.done,
          maxLength: 255,
          decoration: InputDecoration(labelText: context.tr('clients.address')),
        ),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _professional,
          title: Text(context.tr('clients.professional')),
          onChanged: (v) => setState(() => _professional = v),
        ),
      ],
    );
  }
}
