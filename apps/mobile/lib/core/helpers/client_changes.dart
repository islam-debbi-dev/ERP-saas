import 'dart:async';

/// A money action on a client ended: saved, or maybe saved (its answer was
/// lost). The screens that show his balance or unpaid documents (client
/// page, client lists, Today) read them again, so an old balance never stays
/// on screen (M-14).
class ClientChanges {
  ClientChanges._();

  static final _controller = StreamController<String>.broadcast(sync: true);

  /// The ids of the clients whose balance may have changed.
  static Stream<String> get stream => _controller.stream;

  static void changed(String? clientId) {
    if (clientId != null) _controller.add(clientId);
  }
}
