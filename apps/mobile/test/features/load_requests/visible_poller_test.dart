import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/features/load_requests/logic/visible_poller.dart';

void main() {
  const minute = Duration(seconds: 60);

  testWidgets('ticks only when visible, wanted, in front and connected', (
    tester,
  ) async {
    var ticks = 0;
    var backs = 0;
    final offline = ValueNotifier(false);
    final poller = VisiblePoller(
      offline: offline,
      onTick: () => ticks++,
      onBack: () => backs++,
    );
    addTearDown(poller.dispose);
    void app(AppLifecycleState s) => poller.didChangeAppLifecycleState(s);

    poller.wanted = true;
    await tester.pump(minute);
    expect(ticks, 0, reason: 'hidden');
    poller.visible = true;
    await tester.pump(minute);
    expect(ticks, 1);
    poller.visible = false;
    await tester.pump(minute);
    expect(ticks, 1);
    poller.visible = true;
    await tester.pump(minute);
    expect(ticks, 2, reason: 'visible again');

    app(AppLifecycleState.paused);
    await tester.pump(minute);
    expect(ticks, 2, reason: 'background');
    app(AppLifecycleState.resumed);
    expect(backs, 1);
    await tester.pump(minute);
    expect(ticks, 3);

    offline.value = true;
    await tester.pump(minute);
    expect(ticks, 3, reason: 'offline');
    offline.value = false;
    expect(backs, 2);
    await tester.pump(minute);
    expect(ticks, 4);

    poller.wanted = false;
    await tester.pump(minute);
    expect(ticks, 4, reason: 'nothing to wait for');
  });
}
