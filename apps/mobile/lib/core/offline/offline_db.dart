import 'package:drift/drift.dart';
import 'package:drift_flutter/drift_flutter.dart';

part 'offline_db.g.dart';

/// Where an operation of the queue stands.
enum OfflineOpState {
  /// Not confirmed by the API yet: it is sent again until it is.
  waiting,

  /// The API recorded it.
  sent,

  /// The API said no; a person must look at it.
  refused,
}

/// The operations of this phone, written **before** they are sent. A row that was
/// issued (the client has his bon) is never edited or deleted.
class OfflineOps extends Table {
  /// The sending order.
  IntColumn get localId => integer().autoIncrement()();
  TextColumn get opId => text().unique()();
  IntColumn get seq => integer().unique()();
  TextColumn get ref => text().unique()();

  /// SALE, PAYMENT or VISIT.
  TextColumn get kind => text()();
  TextColumn get path => text()();
  TextColumn get idempotencyKey => text()();

  /// The frozen request body (JSON).
  TextColumn get body => text()();

  /// The operations whose documents this one points to, comma separated: they go first.
  TextColumn get dependsOn => text().nullable()();

  /// The bon was shown to the client: the goods are gone.
  BoolColumn get issued => boolean().withDefault(const Constant(false))();
  TextColumn get state => textEnum<OfflineOpState>().withDefault(
    Constant(OfflineOpState.waiting.name),
  )();

  /// An earlier try got no clear answer: it may be saved already.
  BoolColumn get doubt => boolean().withDefault(const Constant(false))();
  IntColumn get attempts => integer().withDefault(const Constant(0))();

  /// How many tries the API itself failed on (`INTERNAL_ERROR`).
  IntColumn get serverErrors => integer().withDefault(const Constant(0))();

  /// By the server's clock, in milliseconds (what the document says).
  IntColumn get capturedAtMs => integer()();

  /// By the phone's clock, in milliseconds (the 20 h rule).
  IntColumn get createdAtMs => integer()();
  TextColumn get clientId => text().nullable()();
  TextColumn get clientName => text().nullable()();

  /// The total or the amount received; null for a visit.
  TextColumn get amount => text().nullable()();

  /// What the bon provisoire shows (JSON).
  TextColumn get display => text().withDefault(const Constant('{}'))();
  TextColumn get resultId => text().nullable()();
  TextColumn get resultNumber => text().nullable()();

  /// The API's answer (JSON), for a form still open when it arrives.
  TextColumn get resultBody => text().nullable()();
  IntColumn get sentAtMs => integer().nullable()();
  TextColumn get errorCode => text().nullable()();
  TextColumn get errorMessage => text().nullable()();

  /// The office was told about the refusal.
  BoolColumn get reported => boolean().withDefault(const Constant(false))();
}

/// Small values of this phone and user: device id, last number, clock...
class OfflineMeta extends Table {
  TextColumn get name => text()();
  TextColumn get value => text()();

  @override
  Set<Column<Object>> get primaryKey => {name};
}

/// The downloaded day (`GET /sync/*`): one row per dataset, whole.
class DayDatasets extends Table {
  TextColumn get name => text()();

  /// The API's version of it (its ETag).
  TextColumn get version => text()();

  /// The answer, as JSON.
  TextColumn get contents => text()();

  /// By the server's clock, in milliseconds.
  IntColumn get downloadedAtMs => integer()();

  @override
  Set<Column<Object>> get primaryKey => {name};
}

/// The local database of one user of one company, in the app's private folder.
@DriftDatabase(tables: [OfflineOps, OfflineMeta, DayDatasets])
class OfflineDb extends _$OfflineDb {
  OfflineDb(super.e);

  factory OfflineDb.open({required String tenantId, required String userId}) =>
      OfflineDb(driftDatabase(name: 'offline_${tenantId}_$userId'));

  @override
  int get schemaVersion => 3;

  /// An update of the app never loses an operation: tables and columns are only added.
  @override
  MigrationStrategy get migration => MigrationStrategy(
    onCreate: (m) => m.createAll(),
    onUpgrade: (m, from, to) async {
      if (from < 2) await m.createTable(dayDatasets);
      if (from < 3) await m.addColumn(offlineOps, offlineOps.serverErrors);
    },
  );

  Future<String?> readMeta(String name) async => (await (select(
    offlineMeta,
  )..where((m) => m.name.equals(name))).getSingleOrNull())?.value;

  Future<void> writeMeta(String name, String value) =>
      into(offlineMeta).insertOnConflictUpdate(
        OfflineMetaCompanion.insert(name: name, value: value),
      );
}
