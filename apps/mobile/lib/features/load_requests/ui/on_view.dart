import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

/// Says when a screen is really on view: [shows] the router's top location,
/// which tells both the current tab and any page above it.
class OnView extends StatefulWidget {
  const OnView({
    super.key,
    required this.shows,
    required this.onChanged,
    required this.child,
  });

  final bool Function(String location) shows;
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
    final visible = _location == null || widget.shows(_location!());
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
