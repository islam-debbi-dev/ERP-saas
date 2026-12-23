import 'dart:async';

/// A money action on a client ended: saved, or maybe saved (its answer was
/// lost). The screens that show his balance or unpaid documents (client
/// page, client lists, Today) read them again, so an old balance never stays
/// on screen (M-14).
class ClientChanges {
  ClientChanges._();

  static final _controller = StreamController<String>.broadcast(sync: true);

  /// The clients whose balance may have changed: an id each time, or [all].
  static Stream<String> get stream => _controller.stream;

  static const _all = '*';

  static void changed(String? clientId) {
    if (clientId != null) _controller.add(clientId);
  }

  /// The network is back after the phone answered from its own data: any client on
  /// screen may be old.
  static void all() => _controller.add(_all);

  /// Whether an event of [stream] is about [clientId].
  static bool concerns(String event, String clientId) =>
      event == clientId || event == _all;
}
