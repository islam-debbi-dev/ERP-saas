import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/components/logo/debvora_logo.dart';
import 'package:orvynt_starter/core/session/session_state.dart';
import 'package:orvynt_starter/features/auth/ui/refused_screen.dart';

import '../../helpers/pump_app.dart';

void main() {
  setUp(
    () => dotenv.testLoad(fileInput: 'DASHBOARD_URL=http://dashboard.test'),
  );
  tearDown(() => dotenv.testLoad(fileInput: ''));

  testWidgets('office role: message, dashboard link and buttons', (
    tester,
  ) async {
    await pumpScreen(
      tester,
      const RefusedScreen(refusal: Refusal.officeRole),
      locale: 'fr',
    );
    expect(find.byType(DebvoraMark), findsOneWidget);
    expect(find.text('Utilisez le tableau de bord web'), findsOneWidget);
    expect(find.text('http://dashboard.test'), findsOneWidget);
    expect(find.text('Ouvrir le tableau de bord'), findsOneWidget);
    expect(find.text('Retour à la connexion'), findsOneWidget);
    expectNoOverflow(tester);
  });

  testWidgets('no mobile app: no dashboard link', (tester) async {
    await pumpScreen(
      tester,
      const RefusedScreen(refusal: Refusal.noMobileApp),
      locale: 'fr',
    );
    expect(
      find.text('Application non incluse dans votre offre'),
      findsOneWidget,
    );
    expect(find.text('http://dashboard.test'), findsNothing);
    expect(find.text('Retour à la connexion'), findsOneWidget);
    expectNoOverflow(tester);
  });
}
