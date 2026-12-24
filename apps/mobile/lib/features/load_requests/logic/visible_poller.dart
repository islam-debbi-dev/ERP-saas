import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

/// Ticks only while the screen is [visible], something is [wanted], the app is
/// in front and there is a connection. [onBack] says the app came back to the
/// front or the connection returned.
class VisiblePoller with WidgetsBindingObserver {
  VisiblePoller({
    required this.offline,
    required this.onTick,
    required this.onBack,
    this.every = const Duration(seconds: 60),
  }) {
    WidgetsBinding.instance.addObserver(this);
    offline.addListener(_onLink);
    final state = WidgetsBinding.instance.lifecycleState;
    _front = state == null || state == AppLifecycleState.resumed;
  }

  final ValueListenable<bool> offline;
  final VoidCallback onTick;
  final VoidCallback onBack;
  final Duration every;

  Timer? _timer;
  bool _front = true;
  bool _visible = false;
  bool _wanted = false;

  bool get visible => _visible;
  set visible(bool value) {
    _visible = value;
    _sync();
  }

  set wanted(bool value) {
    _wanted = value;
    _sync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final was = _front;
    _front = state == AppLifecycleState.resumed;
    _sync();
    if (_front && !was && !offline.value) onBack();
  }

  void _onLink() {
    _sync();
    if (!offline.value && _front) onBack();
  }

  void _sync() {
    if (_visible && _wanted && _front && !offline.value) {
      _timer ??= Timer.periodic(every, (_) => onTick());
    } else {
      _timer?.cancel();
      _timer = null;
    }
  }

  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    offline.removeListener(_onLink);
    _timer?.cancel();
    _timer = null;
  }
}
