import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

/// Says when the tab root at [path] is really on view: its tab is the current
/// one and no page covers it. The router's top location tells both.
class OnView extends StatefulWidget {
  const OnView({
    super.key,
    required this.path,
    required this.onChanged,
    required this.child,
  });

  final String path;
  final ValueChanged<bool> onChanged;
  final Widget child;

  @override
  State<OnView> createState() => _OnViewState();
}

class _OnViewState extends State<OnView> {
  Listenable? _router;
  String Function()? _location;
  bool _visible = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_router != null) return;
    final delegate = GoRouter.maybeOf(context)?.routerDelegate;
    if (delegate != null) {
      _router = delegate..addListener(_check);
      _location = () =>
          delegate.currentConfiguration.isEmpty ? '' : delegate.state.uri.path;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _check();
    });
  }

  /// Without a router there is nothing to cover the screen.
  void _check() {
    final visible = _location == null || _location!() == widget.path;
    if (visible == _visible) return;
    _visible = visible;
    widget.onChanged(visible);
  }

  @override
  void dispose() {
    _router?.removeListener(_check);
    if (_visible) widget.onChanged(false);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
