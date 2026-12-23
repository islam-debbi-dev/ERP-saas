// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'offline_db.dart';

// ignore_for_file: type=lint
class $OfflineOpsTable extends OfflineOps
    with TableInfo<$OfflineOpsTable, OfflineOp> {
  @override
  final GeneratedDatabase attachedDatabase;
  final String? _alias;
  $OfflineOpsTable(this.attachedDatabase, [this._alias]);
  static const VerificationMeta _localIdMeta = const VerificationMeta(
    'localId',
  );
  @override
  late final GeneratedColumn<int> localId = GeneratedColumn<int>(
    'local_id',
    aliasedName,
    false,
    hasAutoIncrement: true,
    type: DriftSqlType.int,
    requiredDuringInsert: false,
    defaultConstraints: GeneratedColumn.constraintIsAlways(
      'PRIMARY KEY AUTOINCREMENT',
    ),
  );
  static const VerificationMeta _opIdMeta = const VerificationMeta('opId');
  @override
  late final GeneratedColumn<String> opId = GeneratedColumn<String>(
    'op_id',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
    defaultConstraints: GeneratedColumn.constraintIsAlways('UNIQUE'),
  );
  static const VerificationMeta _seqMeta = const VerificationMeta('seq');
  @override
  late final GeneratedColumn<int> seq = GeneratedColumn<int>(
    'seq',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: true,
    defaultConstraints: GeneratedColumn.constraintIsAlways('UNIQUE'),
  );
  static const VerificationMeta _refMeta = const VerificationMeta('ref');
  @override
  late final GeneratedColumn<String> ref = GeneratedColumn<String>(
    'ref',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
    defaultConstraints: GeneratedColumn.constraintIsAlways('UNIQUE'),
  );
  static const VerificationMeta _kindMeta = const VerificationMeta('kind');
  @override
  late final GeneratedColumn<String> kind = GeneratedColumn<String>(
    'kind',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _pathMeta = const VerificationMeta('path');
  @override
  late final GeneratedColumn<String> path = GeneratedColumn<String>(
    'path',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _idempotencyKeyMeta = const VerificationMeta(
    'idempotencyKey',
  );
  @override
  late final GeneratedColumn<String> idempotencyKey = GeneratedColumn<String>(
    'idempotency_key',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _bodyMeta = const VerificationMeta('body');
  @override
  late final GeneratedColumn<String> body = GeneratedColumn<String>(
    'body',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _dependsOnMeta = const VerificationMeta(
    'dependsOn',
  );
  @override
  late final GeneratedColumn<String> dependsOn = GeneratedColumn<String>(
    'depends_on',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _issuedMeta = const VerificationMeta('issued');
  @override
  late final GeneratedColumn<bool> issued = GeneratedColumn<bool>(
    'issued',
    aliasedName,
    false,
    type: DriftSqlType.bool,
    requiredDuringInsert: false,
    defaultConstraints: GeneratedColumn.constraintIsAlways(
      'CHECK ("issued" IN (0, 1))',
    ),
    defaultValue: const Constant(false),
  );
  @override
  late final GeneratedColumnWithTypeConverter<OfflineOpState, String> state =
      GeneratedColumn<String>(
        'state',
        aliasedName,
        false,
        type: DriftSqlType.string,
        requiredDuringInsert: false,
        defaultValue: Constant(OfflineOpState.waiting.name),
      ).withConverter<OfflineOpState>($OfflineOpsTable.$converterstate);
  static const VerificationMeta _doubtMeta = const VerificationMeta('doubt');
  @override
  late final GeneratedColumn<bool> doubt = GeneratedColumn<bool>(
    'doubt',
    aliasedName,
    false,
    type: DriftSqlType.bool,
    requiredDuringInsert: false,
    defaultConstraints: GeneratedColumn.constraintIsAlways(
      'CHECK ("doubt" IN (0, 1))',
    ),
    defaultValue: const Constant(false),
  );
  static const VerificationMeta _attemptsMeta = const VerificationMeta(
    'attempts',
  );
  @override
  late final GeneratedColumn<int> attempts = GeneratedColumn<int>(
    'attempts',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: false,
    defaultValue: const Constant(0),
  );
  static const VerificationMeta _serverErrorsMeta = const VerificationMeta(
    'serverErrors',
  );
  @override
  late final GeneratedColumn<int> serverErrors = GeneratedColumn<int>(
    'server_errors',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: false,
    defaultValue: const Constant(0),
  );
  static const VerificationMeta _capturedAtMsMeta = const VerificationMeta(
    'capturedAtMs',
  );
  @override
  late final GeneratedColumn<int> capturedAtMs = GeneratedColumn<int>(
    'captured_at_ms',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _createdAtMsMeta = const VerificationMeta(
    'createdAtMs',
  );
  @override
  late final GeneratedColumn<int> createdAtMs = GeneratedColumn<int>(
    'created_at_ms',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _clientIdMeta = const VerificationMeta(
    'clientId',
  );
  @override
  late final GeneratedColumn<String> clientId = GeneratedColumn<String>(
    'client_id',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _clientNameMeta = const VerificationMeta(
    'clientName',
  );
  @override
  late final GeneratedColumn<String> clientName = GeneratedColumn<String>(
    'client_name',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _amountMeta = const VerificationMeta('amount');
  @override
  late final GeneratedColumn<String> amount = GeneratedColumn<String>(
    'amount',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _displayMeta = const VerificationMeta(
    'display',
  );
  @override
  late final GeneratedColumn<String> display = GeneratedColumn<String>(
    'display',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
    defaultValue: const Constant('{}'),
  );
  static const VerificationMeta _resultIdMeta = const VerificationMeta(
    'resultId',
  );
  @override
  late final GeneratedColumn<String> resultId = GeneratedColumn<String>(
    'result_id',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _resultNumberMeta = const VerificationMeta(
    'resultNumber',
  );
  @override
  late final GeneratedColumn<String> resultNumber = GeneratedColumn<String>(
    'result_number',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _resultBodyMeta = const VerificationMeta(
    'resultBody',
  );
  @override
  late final GeneratedColumn<String> resultBody = GeneratedColumn<String>(
    'result_body',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _sentAtMsMeta = const VerificationMeta(
    'sentAtMs',
  );
  @override
  late final GeneratedColumn<int> sentAtMs = GeneratedColumn<int>(
    'sent_at_ms',
    aliasedName,
    true,
    type: DriftSqlType.int,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _errorCodeMeta = const VerificationMeta(
    'errorCode',
  );
  @override
  late final GeneratedColumn<String> errorCode = GeneratedColumn<String>(
    'error_code',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _errorMessageMeta = const VerificationMeta(
    'errorMessage',
  );
  @override
  late final GeneratedColumn<String> errorMessage = GeneratedColumn<String>(
    'error_message',
    aliasedName,
    true,
    type: DriftSqlType.string,
    requiredDuringInsert: false,
  );
  static const VerificationMeta _reportedMeta = const VerificationMeta(
    'reported',
  );
  @override
  late final GeneratedColumn<bool> reported = GeneratedColumn<bool>(
    'reported',
    aliasedName,
    false,
    type: DriftSqlType.bool,
    requiredDuringInsert: false,
    defaultConstraints: GeneratedColumn.constraintIsAlways(
      'CHECK ("reported" IN (0, 1))',
    ),
    defaultValue: const Constant(false),
  );
  @override
  List<GeneratedColumn> get $columns => [
    localId,
    opId,
    seq,
    ref,
    kind,
    path,
    idempotencyKey,
    body,
    dependsOn,
    issued,
    state,
    doubt,
    attempts,
    serverErrors,
    capturedAtMs,
    createdAtMs,
    clientId,
    clientName,
    amount,
    display,
    resultId,
    resultNumber,
    resultBody,
    sentAtMs,
    errorCode,
    errorMessage,
    reported,
  ];
  @override
  String get aliasedName => _alias ?? actualTableName;
  @override
  String get actualTableName => $name;
  static const String $name = 'offline_ops';
  @override
  VerificationContext validateIntegrity(
    Insertable<OfflineOp> instance, {
    bool isInserting = false,
  }) {
    final context = VerificationContext();
    final data = instance.toColumns(true);
    if (data.containsKey('local_id')) {
      context.handle(
        _localIdMeta,
        localId.isAcceptableOrUnknown(data['local_id']!, _localIdMeta),
      );
    }
    if (data.containsKey('op_id')) {
      context.handle(
        _opIdMeta,
        opId.isAcceptableOrUnknown(data['op_id']!, _opIdMeta),
      );
    } else if (isInserting) {
      context.missing(_opIdMeta);
    }
    if (data.containsKey('seq')) {
      context.handle(
        _seqMeta,
        seq.isAcceptableOrUnknown(data['seq']!, _seqMeta),
      );
    } else if (isInserting) {
      context.missing(_seqMeta);
    }
    if (data.containsKey('ref')) {
      context.handle(
        _refMeta,
        ref.isAcceptableOrUnknown(data['ref']!, _refMeta),
      );
    } else if (isInserting) {
      context.missing(_refMeta);
    }
    if (data.containsKey('kind')) {
      context.handle(
        _kindMeta,
        kind.isAcceptableOrUnknown(data['kind']!, _kindMeta),
      );
    } else if (isInserting) {
      context.missing(_kindMeta);
    }
    if (data.containsKey('path')) {
      context.handle(
        _pathMeta,
        path.isAcceptableOrUnknown(data['path']!, _pathMeta),
      );
    } else if (isInserting) {
      context.missing(_pathMeta);
    }
    if (data.containsKey('idempotency_key')) {
      context.handle(
        _idempotencyKeyMeta,
        idempotencyKey.isAcceptableOrUnknown(
          data['idempotency_key']!,
          _idempotencyKeyMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_idempotencyKeyMeta);
    }
    if (data.containsKey('body')) {
      context.handle(
        _bodyMeta,
        body.isAcceptableOrUnknown(data['body']!, _bodyMeta),
      );
    } else if (isInserting) {
      context.missing(_bodyMeta);
    }
    if (data.containsKey('depends_on')) {
      context.handle(
        _dependsOnMeta,
        dependsOn.isAcceptableOrUnknown(data['depends_on']!, _dependsOnMeta),
      );
    }
    if (data.containsKey('issued')) {
      context.handle(
        _issuedMeta,
        issued.isAcceptableOrUnknown(data['issued']!, _issuedMeta),
      );
    }
    if (data.containsKey('doubt')) {
      context.handle(
        _doubtMeta,
        doubt.isAcceptableOrUnknown(data['doubt']!, _doubtMeta),
      );
    }
    if (data.containsKey('attempts')) {
      context.handle(
        _attemptsMeta,
        attempts.isAcceptableOrUnknown(data['attempts']!, _attemptsMeta),
      );
    }
    if (data.containsKey('server_errors')) {
      context.handle(
        _serverErrorsMeta,
        serverErrors.isAcceptableOrUnknown(
          data['server_errors']!,
          _serverErrorsMeta,
        ),
      );
    }
    if (data.containsKey('captured_at_ms')) {
      context.handle(
        _capturedAtMsMeta,
        capturedAtMs.isAcceptableOrUnknown(
          data['captured_at_ms']!,
          _capturedAtMsMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_capturedAtMsMeta);
    }
    if (data.containsKey('created_at_ms')) {
      context.handle(
        _createdAtMsMeta,
        createdAtMs.isAcceptableOrUnknown(
          data['created_at_ms']!,
          _createdAtMsMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_createdAtMsMeta);
    }
    if (data.containsKey('client_id')) {
      context.handle(
        _clientIdMeta,
        clientId.isAcceptableOrUnknown(data['client_id']!, _clientIdMeta),
      );
    }
    if (data.containsKey('client_name')) {
      context.handle(
        _clientNameMeta,
        clientName.isAcceptableOrUnknown(data['client_name']!, _clientNameMeta),
      );
    }
    if (data.containsKey('amount')) {
      context.handle(
        _amountMeta,
        amount.isAcceptableOrUnknown(data['amount']!, _amountMeta),
      );
    }
    if (data.containsKey('display')) {
      context.handle(
        _displayMeta,
        display.isAcceptableOrUnknown(data['display']!, _displayMeta),
      );
    }
    if (data.containsKey('result_id')) {
      context.handle(
        _resultIdMeta,
        resultId.isAcceptableOrUnknown(data['result_id']!, _resultIdMeta),
      );
    }
    if (data.containsKey('result_number')) {
      context.handle(
        _resultNumberMeta,
        resultNumber.isAcceptableOrUnknown(
          data['result_number']!,
          _resultNumberMeta,
        ),
      );
    }
    if (data.containsKey('result_body')) {
      context.handle(
        _resultBodyMeta,
        resultBody.isAcceptableOrUnknown(data['result_body']!, _resultBodyMeta),
      );
    }
    if (data.containsKey('sent_at_ms')) {
      context.handle(
        _sentAtMsMeta,
        sentAtMs.isAcceptableOrUnknown(data['sent_at_ms']!, _sentAtMsMeta),
      );
    }
    if (data.containsKey('error_code')) {
      context.handle(
        _errorCodeMeta,
        errorCode.isAcceptableOrUnknown(data['error_code']!, _errorCodeMeta),
      );
    }
    if (data.containsKey('error_message')) {
      context.handle(
        _errorMessageMeta,
        errorMessage.isAcceptableOrUnknown(
          data['error_message']!,
          _errorMessageMeta,
        ),
      );
    }
    if (data.containsKey('reported')) {
      context.handle(
        _reportedMeta,
        reported.isAcceptableOrUnknown(data['reported']!, _reportedMeta),
      );
    }
    return context;
  }

  @override
  Set<GeneratedColumn> get $primaryKey => {localId};
  @override
  OfflineOp map(Map<String, dynamic> data, {String? tablePrefix}) {
    final effectivePrefix = tablePrefix != null ? '$tablePrefix.' : '';
    return OfflineOp(
      localId: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}local_id'],
      )!,
      opId: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}op_id'],
      )!,
      seq: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}seq'],
      )!,
      ref: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}ref'],
      )!,
      kind: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}kind'],
      )!,
      path: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}path'],
      )!,
      idempotencyKey: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}idempotency_key'],
      )!,
      body: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}body'],
      )!,
      dependsOn: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}depends_on'],
      ),
      issued: attachedDatabase.typeMapping.read(
        DriftSqlType.bool,
        data['${effectivePrefix}issued'],
      )!,
      state: $OfflineOpsTable.$converterstate.fromSql(
        attachedDatabase.typeMapping.read(
          DriftSqlType.string,
          data['${effectivePrefix}state'],
        )!,
      ),
      doubt: attachedDatabase.typeMapping.read(
        DriftSqlType.bool,
        data['${effectivePrefix}doubt'],
      )!,
      attempts: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}attempts'],
      )!,
      serverErrors: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}server_errors'],
      )!,
      capturedAtMs: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}captured_at_ms'],
      )!,
      createdAtMs: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}created_at_ms'],
      )!,
      clientId: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}client_id'],
      ),
      clientName: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}client_name'],
      ),
      amount: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}amount'],
      ),
      display: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}display'],
      )!,
      resultId: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}result_id'],
      ),
      resultNumber: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}result_number'],
      ),
      resultBody: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}result_body'],
      ),
      sentAtMs: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}sent_at_ms'],
      ),
      errorCode: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}error_code'],
      ),
      errorMessage: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}error_message'],
      ),
      reported: attachedDatabase.typeMapping.read(
        DriftSqlType.bool,
        data['${effectivePrefix}reported'],
      )!,
    );
  }

  @override
  $OfflineOpsTable createAlias(String alias) {
    return $OfflineOpsTable(attachedDatabase, alias);
  }

  static JsonTypeConverter2<OfflineOpState, String, String> $converterstate =
      const EnumNameConverter<OfflineOpState>(OfflineOpState.values);
}

class OfflineOp extends DataClass implements Insertable<OfflineOp> {
  /// The sending order.
  final int localId;
  final String opId;
  final int seq;
  final String ref;

  /// SALE, PAYMENT or VISIT.
  final String kind;
  final String path;
  final String idempotencyKey;

  /// The frozen request body (JSON).
  final String body;

  /// The operations whose documents this one points to, comma separated: they go first.
  final String? dependsOn;

  /// The bon was shown to the client: the goods are gone.
  final bool issued;
  final OfflineOpState state;

  /// An earlier try got no clear answer: it may be saved already.
  final bool doubt;
  final int attempts;

  /// How many tries the API itself failed on (`INTERNAL_ERROR`).
  final int serverErrors;

  /// By the server's clock, in milliseconds (what the document says).
  final int capturedAtMs;

  /// By the phone's clock, in milliseconds (the 20 h rule).
  final int createdAtMs;
  final String? clientId;
  final String? clientName;

  /// The total or the amount received; null for a visit.
  final String? amount;

  /// What the bon provisoire shows (JSON).
  final String display;
  final String? resultId;
  final String? resultNumber;

  /// The API's answer (JSON), for a form still open when it arrives.
  final String? resultBody;
  final int? sentAtMs;
  final String? errorCode;
  final String? errorMessage;

  /// The office was told about the refusal.
  final bool reported;
  const OfflineOp({
    required this.localId,
    required this.opId,
    required this.seq,
    required this.ref,
    required this.kind,
    required this.path,
    required this.idempotencyKey,
    required this.body,
    this.dependsOn,
    required this.issued,
    required this.state,
    required this.doubt,
    required this.attempts,
    required this.serverErrors,
    required this.capturedAtMs,
    required this.createdAtMs,
    this.clientId,
    this.clientName,
    this.amount,
    required this.display,
    this.resultId,
    this.resultNumber,
    this.resultBody,
    this.sentAtMs,
    this.errorCode,
    this.errorMessage,
    required this.reported,
  });
  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    map['local_id'] = Variable<int>(localId);
    map['op_id'] = Variable<String>(opId);
    map['seq'] = Variable<int>(seq);
    map['ref'] = Variable<String>(ref);
    map['kind'] = Variable<String>(kind);
    map['path'] = Variable<String>(path);
    map['idempotency_key'] = Variable<String>(idempotencyKey);
    map['body'] = Variable<String>(body);
    if (!nullToAbsent || dependsOn != null) {
      map['depends_on'] = Variable<String>(dependsOn);
    }
    map['issued'] = Variable<bool>(issued);
    {
      map['state'] = Variable<String>(
        $OfflineOpsTable.$converterstate.toSql(state),
      );
    }
    map['doubt'] = Variable<bool>(doubt);
    map['attempts'] = Variable<int>(attempts);
    map['server_errors'] = Variable<int>(serverErrors);
    map['captured_at_ms'] = Variable<int>(capturedAtMs);
    map['created_at_ms'] = Variable<int>(createdAtMs);
    if (!nullToAbsent || clientId != null) {
      map['client_id'] = Variable<String>(clientId);
    }
    if (!nullToAbsent || clientName != null) {
      map['client_name'] = Variable<String>(clientName);
    }
    if (!nullToAbsent || amount != null) {
      map['amount'] = Variable<String>(amount);
    }
    map['display'] = Variable<String>(display);
    if (!nullToAbsent || resultId != null) {
      map['result_id'] = Variable<String>(resultId);
    }
    if (!nullToAbsent || resultNumber != null) {
      map['result_number'] = Variable<String>(resultNumber);
    }
    if (!nullToAbsent || resultBody != null) {
      map['result_body'] = Variable<String>(resultBody);
    }
    if (!nullToAbsent || sentAtMs != null) {
      map['sent_at_ms'] = Variable<int>(sentAtMs);
    }
    if (!nullToAbsent || errorCode != null) {
      map['error_code'] = Variable<String>(errorCode);
    }
    if (!nullToAbsent || errorMessage != null) {
      map['error_message'] = Variable<String>(errorMessage);
    }
    map['reported'] = Variable<bool>(reported);
    return map;
  }

  OfflineOpsCompanion toCompanion(bool nullToAbsent) {
    return OfflineOpsCompanion(
      localId: Value(localId),
      opId: Value(opId),
      seq: Value(seq),
      ref: Value(ref),
      kind: Value(kind),
      path: Value(path),
      idempotencyKey: Value(idempotencyKey),
      body: Value(body),
      dependsOn: dependsOn == null && nullToAbsent
          ? const Value.absent()
          : Value(dependsOn),
      issued: Value(issued),
      state: Value(state),
      doubt: Value(doubt),
      attempts: Value(attempts),
      serverErrors: Value(serverErrors),
      capturedAtMs: Value(capturedAtMs),
      createdAtMs: Value(createdAtMs),
      clientId: clientId == null && nullToAbsent
          ? const Value.absent()
          : Value(clientId),
      clientName: clientName == null && nullToAbsent
          ? const Value.absent()
          : Value(clientName),
      amount: amount == null && nullToAbsent
          ? const Value.absent()
          : Value(amount),
      display: Value(display),
      resultId: resultId == null && nullToAbsent
          ? const Value.absent()
          : Value(resultId),
      resultNumber: resultNumber == null && nullToAbsent
          ? const Value.absent()
          : Value(resultNumber),
      resultBody: resultBody == null && nullToAbsent
          ? const Value.absent()
          : Value(resultBody),
      sentAtMs: sentAtMs == null && nullToAbsent
          ? const Value.absent()
          : Value(sentAtMs),
      errorCode: errorCode == null && nullToAbsent
          ? const Value.absent()
          : Value(errorCode),
      errorMessage: errorMessage == null && nullToAbsent
          ? const Value.absent()
          : Value(errorMessage),
      reported: Value(reported),
    );
  }

  factory OfflineOp.fromJson(
    Map<String, dynamic> json, {
    ValueSerializer? serializer,
  }) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return OfflineOp(
      localId: serializer.fromJson<int>(json['localId']),
      opId: serializer.fromJson<String>(json['opId']),
      seq: serializer.fromJson<int>(json['seq']),
      ref: serializer.fromJson<String>(json['ref']),
      kind: serializer.fromJson<String>(json['kind']),
      path: serializer.fromJson<String>(json['path']),
      idempotencyKey: serializer.fromJson<String>(json['idempotencyKey']),
      body: serializer.fromJson<String>(json['body']),
      dependsOn: serializer.fromJson<String?>(json['dependsOn']),
      issued: serializer.fromJson<bool>(json['issued']),
      state: $OfflineOpsTable.$converterstate.fromJson(
        serializer.fromJson<String>(json['state']),
      ),
      doubt: serializer.fromJson<bool>(json['doubt']),
      attempts: serializer.fromJson<int>(json['attempts']),
      serverErrors: serializer.fromJson<int>(json['serverErrors']),
      capturedAtMs: serializer.fromJson<int>(json['capturedAtMs']),
      createdAtMs: serializer.fromJson<int>(json['createdAtMs']),
      clientId: serializer.fromJson<String?>(json['clientId']),
      clientName: serializer.fromJson<String?>(json['clientName']),
      amount: serializer.fromJson<String?>(json['amount']),
      display: serializer.fromJson<String>(json['display']),
      resultId: serializer.fromJson<String?>(json['resultId']),
      resultNumber: serializer.fromJson<String?>(json['resultNumber']),
      resultBody: serializer.fromJson<String?>(json['resultBody']),
      sentAtMs: serializer.fromJson<int?>(json['sentAtMs']),
      errorCode: serializer.fromJson<String?>(json['errorCode']),
      errorMessage: serializer.fromJson<String?>(json['errorMessage']),
      reported: serializer.fromJson<bool>(json['reported']),
    );
  }
  @override
  Map<String, dynamic> toJson({ValueSerializer? serializer}) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return <String, dynamic>{
      'localId': serializer.toJson<int>(localId),
      'opId': serializer.toJson<String>(opId),
      'seq': serializer.toJson<int>(seq),
      'ref': serializer.toJson<String>(ref),
      'kind': serializer.toJson<String>(kind),
      'path': serializer.toJson<String>(path),
      'idempotencyKey': serializer.toJson<String>(idempotencyKey),
      'body': serializer.toJson<String>(body),
      'dependsOn': serializer.toJson<String?>(dependsOn),
      'issued': serializer.toJson<bool>(issued),
      'state': serializer.toJson<String>(
        $OfflineOpsTable.$converterstate.toJson(state),
      ),
      'doubt': serializer.toJson<bool>(doubt),
      'attempts': serializer.toJson<int>(attempts),
      'serverErrors': serializer.toJson<int>(serverErrors),
      'capturedAtMs': serializer.toJson<int>(capturedAtMs),
      'createdAtMs': serializer.toJson<int>(createdAtMs),
      'clientId': serializer.toJson<String?>(clientId),
      'clientName': serializer.toJson<String?>(clientName),
      'amount': serializer.toJson<String?>(amount),
      'display': serializer.toJson<String>(display),
      'resultId': serializer.toJson<String?>(resultId),
      'resultNumber': serializer.toJson<String?>(resultNumber),
      'resultBody': serializer.toJson<String?>(resultBody),
      'sentAtMs': serializer.toJson<int?>(sentAtMs),
      'errorCode': serializer.toJson<String?>(errorCode),
      'errorMessage': serializer.toJson<String?>(errorMessage),
      'reported': serializer.toJson<bool>(reported),
    };
  }

  OfflineOp copyWith({
    int? localId,
    String? opId,
    int? seq,
    String? ref,
    String? kind,
    String? path,
    String? idempotencyKey,
    String? body,
    Value<String?> dependsOn = const Value.absent(),
    bool? issued,
    OfflineOpState? state,
    bool? doubt,
    int? attempts,
    int? serverErrors,
    int? capturedAtMs,
    int? createdAtMs,
    Value<String?> clientId = const Value.absent(),
    Value<String?> clientName = const Value.absent(),
    Value<String?> amount = const Value.absent(),
    String? display,
    Value<String?> resultId = const Value.absent(),
    Value<String?> resultNumber = const Value.absent(),
    Value<String?> resultBody = const Value.absent(),
    Value<int?> sentAtMs = const Value.absent(),
    Value<String?> errorCode = const Value.absent(),
    Value<String?> errorMessage = const Value.absent(),
    bool? reported,
  }) => OfflineOp(
    localId: localId ?? this.localId,
    opId: opId ?? this.opId,
    seq: seq ?? this.seq,
    ref: ref ?? this.ref,
    kind: kind ?? this.kind,
    path: path ?? this.path,
    idempotencyKey: idempotencyKey ?? this.idempotencyKey,
    body: body ?? this.body,
    dependsOn: dependsOn.present ? dependsOn.value : this.dependsOn,
    issued: issued ?? this.issued,
    state: state ?? this.state,
    doubt: doubt ?? this.doubt,
    attempts: attempts ?? this.attempts,
    serverErrors: serverErrors ?? this.serverErrors,
    capturedAtMs: capturedAtMs ?? this.capturedAtMs,
    createdAtMs: createdAtMs ?? this.createdAtMs,
    clientId: clientId.present ? clientId.value : this.clientId,
    clientName: clientName.present ? clientName.value : this.clientName,
    amount: amount.present ? amount.value : this.amount,
    display: display ?? this.display,
    resultId: resultId.present ? resultId.value : this.resultId,
    resultNumber: resultNumber.present ? resultNumber.value : this.resultNumber,
    resultBody: resultBody.present ? resultBody.value : this.resultBody,
    sentAtMs: sentAtMs.present ? sentAtMs.value : this.sentAtMs,
    errorCode: errorCode.present ? errorCode.value : this.errorCode,
    errorMessage: errorMessage.present ? errorMessage.value : this.errorMessage,
    reported: reported ?? this.reported,
  );
  OfflineOp copyWithCompanion(OfflineOpsCompanion data) {
    return OfflineOp(
      localId: data.localId.present ? data.localId.value : this.localId,
      opId: data.opId.present ? data.opId.value : this.opId,
      seq: data.seq.present ? data.seq.value : this.seq,
      ref: data.ref.present ? data.ref.value : this.ref,
      kind: data.kind.present ? data.kind.value : this.kind,
      path: data.path.present ? data.path.value : this.path,
      idempotencyKey: data.idempotencyKey.present
          ? data.idempotencyKey.value
          : this.idempotencyKey,
      body: data.body.present ? data.body.value : this.body,
      dependsOn: data.dependsOn.present ? data.dependsOn.value : this.dependsOn,
      issued: data.issued.present ? data.issued.value : this.issued,
      state: data.state.present ? data.state.value : this.state,
      doubt: data.doubt.present ? data.doubt.value : this.doubt,
      attempts: data.attempts.present ? data.attempts.value : this.attempts,
      serverErrors: data.serverErrors.present
          ? data.serverErrors.value
          : this.serverErrors,
      capturedAtMs: data.capturedAtMs.present
          ? data.capturedAtMs.value
          : this.capturedAtMs,
      createdAtMs: data.createdAtMs.present
          ? data.createdAtMs.value
          : this.createdAtMs,
      clientId: data.clientId.present ? data.clientId.value : this.clientId,
      clientName: data.clientName.present
          ? data.clientName.value
          : this.clientName,
      amount: data.amount.present ? data.amount.value : this.amount,
      display: data.display.present ? data.display.value : this.display,
      resultId: data.resultId.present ? data.resultId.value : this.resultId,
      resultNumber: data.resultNumber.present
          ? data.resultNumber.value
          : this.resultNumber,
      resultBody: data.resultBody.present
          ? data.resultBody.value
          : this.resultBody,
      sentAtMs: data.sentAtMs.present ? data.sentAtMs.value : this.sentAtMs,
      errorCode: data.errorCode.present ? data.errorCode.value : this.errorCode,
      errorMessage: data.errorMessage.present
          ? data.errorMessage.value
          : this.errorMessage,
      reported: data.reported.present ? data.reported.value : this.reported,
    );
  }

  @override
  String toString() {
    return (StringBuffer('OfflineOp(')
          ..write('localId: $localId, ')
          ..write('opId: $opId, ')
          ..write('seq: $seq, ')
          ..write('ref: $ref, ')
          ..write('kind: $kind, ')
          ..write('path: $path, ')
          ..write('idempotencyKey: $idempotencyKey, ')
          ..write('body: $body, ')
          ..write('dependsOn: $dependsOn, ')
          ..write('issued: $issued, ')
          ..write('state: $state, ')
          ..write('doubt: $doubt, ')
          ..write('attempts: $attempts, ')
          ..write('serverErrors: $serverErrors, ')
          ..write('capturedAtMs: $capturedAtMs, ')
          ..write('createdAtMs: $createdAtMs, ')
          ..write('clientId: $clientId, ')
          ..write('clientName: $clientName, ')
          ..write('amount: $amount, ')
          ..write('display: $display, ')
          ..write('resultId: $resultId, ')
          ..write('resultNumber: $resultNumber, ')
          ..write('resultBody: $resultBody, ')
          ..write('sentAtMs: $sentAtMs, ')
          ..write('errorCode: $errorCode, ')
          ..write('errorMessage: $errorMessage, ')
          ..write('reported: $reported')
          ..write(')'))
        .toString();
  }

  @override
  int get hashCode => Object.hashAll([
    localId,
    opId,
    seq,
    ref,
    kind,
    path,
    idempotencyKey,
    body,
    dependsOn,
    issued,
    state,
    doubt,
    attempts,
    serverErrors,
    capturedAtMs,
    createdAtMs,
    clientId,
    clientName,
    amount,
    display,
    resultId,
    resultNumber,
    resultBody,
    sentAtMs,
    errorCode,
    errorMessage,
    reported,
  ]);
  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      (other is OfflineOp &&
          other.localId == this.localId &&
          other.opId == this.opId &&
          other.seq == this.seq &&
          other.ref == this.ref &&
          other.kind == this.kind &&
          other.path == this.path &&
          other.idempotencyKey == this.idempotencyKey &&
          other.body == this.body &&
          other.dependsOn == this.dependsOn &&
          other.issued == this.issued &&
          other.state == this.state &&
          other.doubt == this.doubt &&
          other.attempts == this.attempts &&
          other.serverErrors == this.serverErrors &&
          other.capturedAtMs == this.capturedAtMs &&
          other.createdAtMs == this.createdAtMs &&
          other.clientId == this.clientId &&
          other.clientName == this.clientName &&
          other.amount == this.amount &&
          other.display == this.display &&
          other.resultId == this.resultId &&
          other.resultNumber == this.resultNumber &&
          other.resultBody == this.resultBody &&
          other.sentAtMs == this.sentAtMs &&
          other.errorCode == this.errorCode &&
          other.errorMessage == this.errorMessage &&
          other.reported == this.reported);
}

class OfflineOpsCompanion extends UpdateCompanion<OfflineOp> {
  final Value<int> localId;
  final Value<String> opId;
  final Value<int> seq;
  final Value<String> ref;
  final Value<String> kind;
  final Value<String> path;
  final Value<String> idempotencyKey;
  final Value<String> body;
  final Value<String?> dependsOn;
  final Value<bool> issued;
  final Value<OfflineOpState> state;
  final Value<bool> doubt;
  final Value<int> attempts;
  final Value<int> serverErrors;
  final Value<int> capturedAtMs;
  final Value<int> createdAtMs;
  final Value<String?> clientId;
  final Value<String?> clientName;
  final Value<String?> amount;
  final Value<String> display;
  final Value<String?> resultId;
  final Value<String?> resultNumber;
  final Value<String?> resultBody;
  final Value<int?> sentAtMs;
  final Value<String?> errorCode;
  final Value<String?> errorMessage;
  final Value<bool> reported;
  const OfflineOpsCompanion({
    this.localId = const Value.absent(),
    this.opId = const Value.absent(),
    this.seq = const Value.absent(),
    this.ref = const Value.absent(),
    this.kind = const Value.absent(),
    this.path = const Value.absent(),
    this.idempotencyKey = const Value.absent(),
    this.body = const Value.absent(),
    this.dependsOn = const Value.absent(),
    this.issued = const Value.absent(),
    this.state = const Value.absent(),
    this.doubt = const Value.absent(),
    this.attempts = const Value.absent(),
    this.serverErrors = const Value.absent(),
    this.capturedAtMs = const Value.absent(),
    this.createdAtMs = const Value.absent(),
    this.clientId = const Value.absent(),
    this.clientName = const Value.absent(),
    this.amount = const Value.absent(),
    this.display = const Value.absent(),
    this.resultId = const Value.absent(),
    this.resultNumber = const Value.absent(),
    this.resultBody = const Value.absent(),
    this.sentAtMs = const Value.absent(),
    this.errorCode = const Value.absent(),
    this.errorMessage = const Value.absent(),
    this.reported = const Value.absent(),
  });
  OfflineOpsCompanion.insert({
    this.localId = const Value.absent(),
    required String opId,
    required int seq,
    required String ref,
    required String kind,
    required String path,
    required String idempotencyKey,
    required String body,
    this.dependsOn = const Value.absent(),
    this.issued = const Value.absent(),
    this.state = const Value.absent(),
    this.doubt = const Value.absent(),
    this.attempts = const Value.absent(),
    this.serverErrors = const Value.absent(),
    required int capturedAtMs,
    required int createdAtMs,
    this.clientId = const Value.absent(),
    this.clientName = const Value.absent(),
    this.amount = const Value.absent(),
    this.display = const Value.absent(),
    this.resultId = const Value.absent(),
    this.resultNumber = const Value.absent(),
    this.resultBody = const Value.absent(),
    this.sentAtMs = const Value.absent(),
    this.errorCode = const Value.absent(),
    this.errorMessage = const Value.absent(),
    this.reported = const Value.absent(),
  }) : opId = Value(opId),
       seq = Value(seq),
       ref = Value(ref),
       kind = Value(kind),
       path = Value(path),
       idempotencyKey = Value(idempotencyKey),
       body = Value(body),
       capturedAtMs = Value(capturedAtMs),
       createdAtMs = Value(createdAtMs);
  static Insertable<OfflineOp> custom({
    Expression<int>? localId,
    Expression<String>? opId,
    Expression<int>? seq,
    Expression<String>? ref,
    Expression<String>? kind,
    Expression<String>? path,
    Expression<String>? idempotencyKey,
    Expression<String>? body,
    Expression<String>? dependsOn,
    Expression<bool>? issued,
    Expression<String>? state,
    Expression<bool>? doubt,
    Expression<int>? attempts,
    Expression<int>? serverErrors,
    Expression<int>? capturedAtMs,
    Expression<int>? createdAtMs,
    Expression<String>? clientId,
    Expression<String>? clientName,
    Expression<String>? amount,
    Expression<String>? display,
    Expression<String>? resultId,
    Expression<String>? resultNumber,
    Expression<String>? resultBody,
    Expression<int>? sentAtMs,
    Expression<String>? errorCode,
    Expression<String>? errorMessage,
    Expression<bool>? reported,
  }) {
    return RawValuesInsertable({
      if (localId != null) 'local_id': localId,
      if (opId != null) 'op_id': opId,
      if (seq != null) 'seq': seq,
      if (ref != null) 'ref': ref,
      if (kind != null) 'kind': kind,
      if (path != null) 'path': path,
      if (idempotencyKey != null) 'idempotency_key': idempotencyKey,
      if (body != null) 'body': body,
      if (dependsOn != null) 'depends_on': dependsOn,
      if (issued != null) 'issued': issued,
      if (state != null) 'state': state,
      if (doubt != null) 'doubt': doubt,
      if (attempts != null) 'attempts': attempts,
      if (serverErrors != null) 'server_errors': serverErrors,
      if (capturedAtMs != null) 'captured_at_ms': capturedAtMs,
      if (createdAtMs != null) 'created_at_ms': createdAtMs,
      if (clientId != null) 'client_id': clientId,
      if (clientName != null) 'client_name': clientName,
      if (amount != null) 'amount': amount,
      if (display != null) 'display': display,
      if (resultId != null) 'result_id': resultId,
      if (resultNumber != null) 'result_number': resultNumber,
      if (resultBody != null) 'result_body': resultBody,
      if (sentAtMs != null) 'sent_at_ms': sentAtMs,
      if (errorCode != null) 'error_code': errorCode,
      if (errorMessage != null) 'error_message': errorMessage,
      if (reported != null) 'reported': reported,
    });
  }

  OfflineOpsCompanion copyWith({
    Value<int>? localId,
    Value<String>? opId,
    Value<int>? seq,
    Value<String>? ref,
    Value<String>? kind,
    Value<String>? path,
    Value<String>? idempotencyKey,
    Value<String>? body,
    Value<String?>? dependsOn,
    Value<bool>? issued,
    Value<OfflineOpState>? state,
    Value<bool>? doubt,
    Value<int>? attempts,
    Value<int>? serverErrors,
    Value<int>? capturedAtMs,
    Value<int>? createdAtMs,
    Value<String?>? clientId,
    Value<String?>? clientName,
    Value<String?>? amount,
    Value<String>? display,
    Value<String?>? resultId,
    Value<String?>? resultNumber,
    Value<String?>? resultBody,
    Value<int?>? sentAtMs,
    Value<String?>? errorCode,
    Value<String?>? errorMessage,
    Value<bool>? reported,
  }) {
    return OfflineOpsCompanion(
      localId: localId ?? this.localId,
      opId: opId ?? this.opId,
      seq: seq ?? this.seq,
      ref: ref ?? this.ref,
      kind: kind ?? this.kind,
      path: path ?? this.path,
      idempotencyKey: idempotencyKey ?? this.idempotencyKey,
      body: body ?? this.body,
      dependsOn: dependsOn ?? this.dependsOn,
      issued: issued ?? this.issued,
      state: state ?? this.state,
      doubt: doubt ?? this.doubt,
      attempts: attempts ?? this.attempts,
      serverErrors: serverErrors ?? this.serverErrors,
      capturedAtMs: capturedAtMs ?? this.capturedAtMs,
      createdAtMs: createdAtMs ?? this.createdAtMs,
      clientId: clientId ?? this.clientId,
      clientName: clientName ?? this.clientName,
      amount: amount ?? this.amount,
      display: display ?? this.display,
      resultId: resultId ?? this.resultId,
      resultNumber: resultNumber ?? this.resultNumber,
      resultBody: resultBody ?? this.resultBody,
      sentAtMs: sentAtMs ?? this.sentAtMs,
      errorCode: errorCode ?? this.errorCode,
      errorMessage: errorMessage ?? this.errorMessage,
      reported: reported ?? this.reported,
    );
  }

  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    if (localId.present) {
      map['local_id'] = Variable<int>(localId.value);
    }
    if (opId.present) {
      map['op_id'] = Variable<String>(opId.value);
    }
    if (seq.present) {
      map['seq'] = Variable<int>(seq.value);
    }
    if (ref.present) {
      map['ref'] = Variable<String>(ref.value);
    }
    if (kind.present) {
      map['kind'] = Variable<String>(kind.value);
    }
    if (path.present) {
      map['path'] = Variable<String>(path.value);
    }
    if (idempotencyKey.present) {
      map['idempotency_key'] = Variable<String>(idempotencyKey.value);
    }
    if (body.present) {
      map['body'] = Variable<String>(body.value);
    }
    if (dependsOn.present) {
      map['depends_on'] = Variable<String>(dependsOn.value);
    }
    if (issued.present) {
      map['issued'] = Variable<bool>(issued.value);
    }
    if (state.present) {
      map['state'] = Variable<String>(
        $OfflineOpsTable.$converterstate.toSql(state.value),
      );
    }
    if (doubt.present) {
      map['doubt'] = Variable<bool>(doubt.value);
    }
    if (attempts.present) {
      map['attempts'] = Variable<int>(attempts.value);
    }
    if (serverErrors.present) {
      map['server_errors'] = Variable<int>(serverErrors.value);
    }
    if (capturedAtMs.present) {
      map['captured_at_ms'] = Variable<int>(capturedAtMs.value);
    }
    if (createdAtMs.present) {
      map['created_at_ms'] = Variable<int>(createdAtMs.value);
    }
    if (clientId.present) {
      map['client_id'] = Variable<String>(clientId.value);
    }
    if (clientName.present) {
      map['client_name'] = Variable<String>(clientName.value);
    }
    if (amount.present) {
      map['amount'] = Variable<String>(amount.value);
    }
    if (display.present) {
      map['display'] = Variable<String>(display.value);
    }
    if (resultId.present) {
      map['result_id'] = Variable<String>(resultId.value);
    }
    if (resultNumber.present) {
      map['result_number'] = Variable<String>(resultNumber.value);
    }
    if (resultBody.present) {
      map['result_body'] = Variable<String>(resultBody.value);
    }
    if (sentAtMs.present) {
      map['sent_at_ms'] = Variable<int>(sentAtMs.value);
    }
    if (errorCode.present) {
      map['error_code'] = Variable<String>(errorCode.value);
    }
    if (errorMessage.present) {
      map['error_message'] = Variable<String>(errorMessage.value);
    }
    if (reported.present) {
      map['reported'] = Variable<bool>(reported.value);
    }
    return map;
  }

  @override
  String toString() {
    return (StringBuffer('OfflineOpsCompanion(')
          ..write('localId: $localId, ')
          ..write('opId: $opId, ')
          ..write('seq: $seq, ')
          ..write('ref: $ref, ')
          ..write('kind: $kind, ')
          ..write('path: $path, ')
          ..write('idempotencyKey: $idempotencyKey, ')
          ..write('body: $body, ')
          ..write('dependsOn: $dependsOn, ')
          ..write('issued: $issued, ')
          ..write('state: $state, ')
          ..write('doubt: $doubt, ')
          ..write('attempts: $attempts, ')
          ..write('serverErrors: $serverErrors, ')
          ..write('capturedAtMs: $capturedAtMs, ')
          ..write('createdAtMs: $createdAtMs, ')
          ..write('clientId: $clientId, ')
          ..write('clientName: $clientName, ')
          ..write('amount: $amount, ')
          ..write('display: $display, ')
          ..write('resultId: $resultId, ')
          ..write('resultNumber: $resultNumber, ')
          ..write('resultBody: $resultBody, ')
          ..write('sentAtMs: $sentAtMs, ')
          ..write('errorCode: $errorCode, ')
          ..write('errorMessage: $errorMessage, ')
          ..write('reported: $reported')
          ..write(')'))
        .toString();
  }
}

class $OfflineMetaTable extends OfflineMeta
    with TableInfo<$OfflineMetaTable, OfflineMetaData> {
  @override
  final GeneratedDatabase attachedDatabase;
  final String? _alias;
  $OfflineMetaTable(this.attachedDatabase, [this._alias]);
  static const VerificationMeta _nameMeta = const VerificationMeta('name');
  @override
  late final GeneratedColumn<String> name = GeneratedColumn<String>(
    'name',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _valueMeta = const VerificationMeta('value');
  @override
  late final GeneratedColumn<String> value = GeneratedColumn<String>(
    'value',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  @override
  List<GeneratedColumn> get $columns => [name, value];
  @override
  String get aliasedName => _alias ?? actualTableName;
  @override
  String get actualTableName => $name;
  static const String $name = 'offline_meta';
  @override
  VerificationContext validateIntegrity(
    Insertable<OfflineMetaData> instance, {
    bool isInserting = false,
  }) {
    final context = VerificationContext();
    final data = instance.toColumns(true);
    if (data.containsKey('name')) {
      context.handle(
        _nameMeta,
        name.isAcceptableOrUnknown(data['name']!, _nameMeta),
      );
    } else if (isInserting) {
      context.missing(_nameMeta);
    }
    if (data.containsKey('value')) {
      context.handle(
        _valueMeta,
        value.isAcceptableOrUnknown(data['value']!, _valueMeta),
      );
    } else if (isInserting) {
      context.missing(_valueMeta);
    }
    return context;
  }

  @override
  Set<GeneratedColumn> get $primaryKey => {name};
  @override
  OfflineMetaData map(Map<String, dynamic> data, {String? tablePrefix}) {
    final effectivePrefix = tablePrefix != null ? '$tablePrefix.' : '';
    return OfflineMetaData(
      name: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}name'],
      )!,
      value: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}value'],
      )!,
    );
  }

  @override
  $OfflineMetaTable createAlias(String alias) {
    return $OfflineMetaTable(attachedDatabase, alias);
  }
}

class OfflineMetaData extends DataClass implements Insertable<OfflineMetaData> {
  final String name;
  final String value;
  const OfflineMetaData({required this.name, required this.value});
  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    map['name'] = Variable<String>(name);
    map['value'] = Variable<String>(value);
    return map;
  }

  OfflineMetaCompanion toCompanion(bool nullToAbsent) {
    return OfflineMetaCompanion(name: Value(name), value: Value(value));
  }

  factory OfflineMetaData.fromJson(
    Map<String, dynamic> json, {
    ValueSerializer? serializer,
  }) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return OfflineMetaData(
      name: serializer.fromJson<String>(json['name']),
      value: serializer.fromJson<String>(json['value']),
    );
  }
  @override
  Map<String, dynamic> toJson({ValueSerializer? serializer}) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return <String, dynamic>{
      'name': serializer.toJson<String>(name),
      'value': serializer.toJson<String>(value),
    };
  }

  OfflineMetaData copyWith({String? name, String? value}) =>
      OfflineMetaData(name: name ?? this.name, value: value ?? this.value);
  OfflineMetaData copyWithCompanion(OfflineMetaCompanion data) {
    return OfflineMetaData(
      name: data.name.present ? data.name.value : this.name,
      value: data.value.present ? data.value.value : this.value,
    );
  }

  @override
  String toString() {
    return (StringBuffer('OfflineMetaData(')
          ..write('name: $name, ')
          ..write('value: $value')
          ..write(')'))
        .toString();
  }

  @override
  int get hashCode => Object.hash(name, value);
  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      (other is OfflineMetaData &&
          other.name == this.name &&
          other.value == this.value);
}

class OfflineMetaCompanion extends UpdateCompanion<OfflineMetaData> {
  final Value<String> name;
  final Value<String> value;
  final Value<int> rowid;
  const OfflineMetaCompanion({
    this.name = const Value.absent(),
    this.value = const Value.absent(),
    this.rowid = const Value.absent(),
  });
  OfflineMetaCompanion.insert({
    required String name,
    required String value,
    this.rowid = const Value.absent(),
  }) : name = Value(name),
       value = Value(value);
  static Insertable<OfflineMetaData> custom({
    Expression<String>? name,
    Expression<String>? value,
    Expression<int>? rowid,
  }) {
    return RawValuesInsertable({
      if (name != null) 'name': name,
      if (value != null) 'value': value,
      if (rowid != null) 'rowid': rowid,
    });
  }

  OfflineMetaCompanion copyWith({
    Value<String>? name,
    Value<String>? value,
    Value<int>? rowid,
  }) {
    return OfflineMetaCompanion(
      name: name ?? this.name,
      value: value ?? this.value,
      rowid: rowid ?? this.rowid,
    );
  }

  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    if (name.present) {
      map['name'] = Variable<String>(name.value);
    }
    if (value.present) {
      map['value'] = Variable<String>(value.value);
    }
    if (rowid.present) {
      map['rowid'] = Variable<int>(rowid.value);
    }
    return map;
  }

  @override
  String toString() {
    return (StringBuffer('OfflineMetaCompanion(')
          ..write('name: $name, ')
          ..write('value: $value, ')
          ..write('rowid: $rowid')
          ..write(')'))
        .toString();
  }
}

class $DayDatasetsTable extends DayDatasets
    with TableInfo<$DayDatasetsTable, DayDataset> {
  @override
  final GeneratedDatabase attachedDatabase;
  final String? _alias;
  $DayDatasetsTable(this.attachedDatabase, [this._alias]);
  static const VerificationMeta _nameMeta = const VerificationMeta('name');
  @override
  late final GeneratedColumn<String> name = GeneratedColumn<String>(
    'name',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _versionMeta = const VerificationMeta(
    'version',
  );
  @override
  late final GeneratedColumn<String> version = GeneratedColumn<String>(
    'version',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _contentsMeta = const VerificationMeta(
    'contents',
  );
  @override
  late final GeneratedColumn<String> contents = GeneratedColumn<String>(
    'contents',
    aliasedName,
    false,
    type: DriftSqlType.string,
    requiredDuringInsert: true,
  );
  static const VerificationMeta _downloadedAtMsMeta = const VerificationMeta(
    'downloadedAtMs',
  );
  @override
  late final GeneratedColumn<int> downloadedAtMs = GeneratedColumn<int>(
    'downloaded_at_ms',
    aliasedName,
    false,
    type: DriftSqlType.int,
    requiredDuringInsert: true,
  );
  @override
  List<GeneratedColumn> get $columns => [
    name,
    version,
    contents,
    downloadedAtMs,
  ];
  @override
  String get aliasedName => _alias ?? actualTableName;
  @override
  String get actualTableName => $name;
  static const String $name = 'day_datasets';
  @override
  VerificationContext validateIntegrity(
    Insertable<DayDataset> instance, {
    bool isInserting = false,
  }) {
    final context = VerificationContext();
    final data = instance.toColumns(true);
    if (data.containsKey('name')) {
      context.handle(
        _nameMeta,
        name.isAcceptableOrUnknown(data['name']!, _nameMeta),
      );
    } else if (isInserting) {
      context.missing(_nameMeta);
    }
    if (data.containsKey('version')) {
      context.handle(
        _versionMeta,
        version.isAcceptableOrUnknown(data['version']!, _versionMeta),
      );
    } else if (isInserting) {
      context.missing(_versionMeta);
    }
    if (data.containsKey('contents')) {
      context.handle(
        _contentsMeta,
        contents.isAcceptableOrUnknown(data['contents']!, _contentsMeta),
      );
    } else if (isInserting) {
      context.missing(_contentsMeta);
    }
    if (data.containsKey('downloaded_at_ms')) {
      context.handle(
        _downloadedAtMsMeta,
        downloadedAtMs.isAcceptableOrUnknown(
          data['downloaded_at_ms']!,
          _downloadedAtMsMeta,
        ),
      );
    } else if (isInserting) {
      context.missing(_downloadedAtMsMeta);
    }
    return context;
  }

  @override
  Set<GeneratedColumn> get $primaryKey => {name};
  @override
  DayDataset map(Map<String, dynamic> data, {String? tablePrefix}) {
    final effectivePrefix = tablePrefix != null ? '$tablePrefix.' : '';
    return DayDataset(
      name: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}name'],
      )!,
      version: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}version'],
      )!,
      contents: attachedDatabase.typeMapping.read(
        DriftSqlType.string,
        data['${effectivePrefix}contents'],
      )!,
      downloadedAtMs: attachedDatabase.typeMapping.read(
        DriftSqlType.int,
        data['${effectivePrefix}downloaded_at_ms'],
      )!,
    );
  }

  @override
  $DayDatasetsTable createAlias(String alias) {
    return $DayDatasetsTable(attachedDatabase, alias);
  }
}

class DayDataset extends DataClass implements Insertable<DayDataset> {
  final String name;

  /// The API's version of it (its ETag).
  final String version;

  /// The answer, as JSON.
  final String contents;

  /// By the server's clock, in milliseconds.
  final int downloadedAtMs;
  const DayDataset({
    required this.name,
    required this.version,
    required this.contents,
    required this.downloadedAtMs,
  });
  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    map['name'] = Variable<String>(name);
    map['version'] = Variable<String>(version);
    map['contents'] = Variable<String>(contents);
    map['downloaded_at_ms'] = Variable<int>(downloadedAtMs);
    return map;
  }

  DayDatasetsCompanion toCompanion(bool nullToAbsent) {
    return DayDatasetsCompanion(
      name: Value(name),
      version: Value(version),
      contents: Value(contents),
      downloadedAtMs: Value(downloadedAtMs),
    );
  }

  factory DayDataset.fromJson(
    Map<String, dynamic> json, {
    ValueSerializer? serializer,
  }) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return DayDataset(
      name: serializer.fromJson<String>(json['name']),
      version: serializer.fromJson<String>(json['version']),
      contents: serializer.fromJson<String>(json['contents']),
      downloadedAtMs: serializer.fromJson<int>(json['downloadedAtMs']),
    );
  }
  @override
  Map<String, dynamic> toJson({ValueSerializer? serializer}) {
    serializer ??= driftRuntimeOptions.defaultSerializer;
    return <String, dynamic>{
      'name': serializer.toJson<String>(name),
      'version': serializer.toJson<String>(version),
      'contents': serializer.toJson<String>(contents),
      'downloadedAtMs': serializer.toJson<int>(downloadedAtMs),
    };
  }

  DayDataset copyWith({
    String? name,
    String? version,
    String? contents,
    int? downloadedAtMs,
  }) => DayDataset(
    name: name ?? this.name,
    version: version ?? this.version,
    contents: contents ?? this.contents,
    downloadedAtMs: downloadedAtMs ?? this.downloadedAtMs,
  );
  DayDataset copyWithCompanion(DayDatasetsCompanion data) {
    return DayDataset(
      name: data.name.present ? data.name.value : this.name,
      version: data.version.present ? data.version.value : this.version,
      contents: data.contents.present ? data.contents.value : this.contents,
      downloadedAtMs: data.downloadedAtMs.present
          ? data.downloadedAtMs.value
          : this.downloadedAtMs,
    );
  }

  @override
  String toString() {
    return (StringBuffer('DayDataset(')
          ..write('name: $name, ')
          ..write('version: $version, ')
          ..write('contents: $contents, ')
          ..write('downloadedAtMs: $downloadedAtMs')
          ..write(')'))
        .toString();
  }

  @override
  int get hashCode => Object.hash(name, version, contents, downloadedAtMs);
  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      (other is DayDataset &&
          other.name == this.name &&
          other.version == this.version &&
          other.contents == this.contents &&
          other.downloadedAtMs == this.downloadedAtMs);
}

class DayDatasetsCompanion extends UpdateCompanion<DayDataset> {
  final Value<String> name;
  final Value<String> version;
  final Value<String> contents;
  final Value<int> downloadedAtMs;
  final Value<int> rowid;
  const DayDatasetsCompanion({
    this.name = const Value.absent(),
    this.version = const Value.absent(),
    this.contents = const Value.absent(),
    this.downloadedAtMs = const Value.absent(),
    this.rowid = const Value.absent(),
  });
  DayDatasetsCompanion.insert({
    required String name,
    required String version,
    required String contents,
    required int downloadedAtMs,
    this.rowid = const Value.absent(),
  }) : name = Value(name),
       version = Value(version),
       contents = Value(contents),
       downloadedAtMs = Value(downloadedAtMs);
  static Insertable<DayDataset> custom({
    Expression<String>? name,
    Expression<String>? version,
    Expression<String>? contents,
    Expression<int>? downloadedAtMs,
    Expression<int>? rowid,
  }) {
    return RawValuesInsertable({
      if (name != null) 'name': name,
      if (version != null) 'version': version,
      if (contents != null) 'contents': contents,
      if (downloadedAtMs != null) 'downloaded_at_ms': downloadedAtMs,
      if (rowid != null) 'rowid': rowid,
    });
  }

  DayDatasetsCompanion copyWith({
    Value<String>? name,
    Value<String>? version,
    Value<String>? contents,
    Value<int>? downloadedAtMs,
    Value<int>? rowid,
  }) {
    return DayDatasetsCompanion(
      name: name ?? this.name,
      version: version ?? this.version,
      contents: contents ?? this.contents,
      downloadedAtMs: downloadedAtMs ?? this.downloadedAtMs,
      rowid: rowid ?? this.rowid,
    );
  }

  @override
  Map<String, Expression> toColumns(bool nullToAbsent) {
    final map = <String, Expression>{};
    if (name.present) {
      map['name'] = Variable<String>(name.value);
    }
    if (version.present) {
      map['version'] = Variable<String>(version.value);
    }
    if (contents.present) {
      map['contents'] = Variable<String>(contents.value);
    }
    if (downloadedAtMs.present) {
      map['downloaded_at_ms'] = Variable<int>(downloadedAtMs.value);
    }
    if (rowid.present) {
      map['rowid'] = Variable<int>(rowid.value);
    }
    return map;
  }

  @override
  String toString() {
    return (StringBuffer('DayDatasetsCompanion(')
          ..write('name: $name, ')
          ..write('version: $version, ')
          ..write('contents: $contents, ')
          ..write('downloadedAtMs: $downloadedAtMs, ')
          ..write('rowid: $rowid')
          ..write(')'))
        .toString();
  }
}

abstract class _$OfflineDb extends GeneratedDatabase {
  _$OfflineDb(QueryExecutor e) : super(e);
  $OfflineDbManager get managers => $OfflineDbManager(this);
  late final $OfflineOpsTable offlineOps = $OfflineOpsTable(this);
  late final $OfflineMetaTable offlineMeta = $OfflineMetaTable(this);
  late final $DayDatasetsTable dayDatasets = $DayDatasetsTable(this);
  @override
  Iterable<TableInfo<Table, Object?>> get allTables =>
      allSchemaEntities.whereType<TableInfo<Table, Object?>>();
  @override
  List<DatabaseSchemaEntity> get allSchemaEntities => [
    offlineOps,
    offlineMeta,
    dayDatasets,
  ];
}

typedef $$OfflineOpsTableCreateCompanionBuilder =
    OfflineOpsCompanion Function({
      Value<int> localId,
      required String opId,
      required int seq,
      required String ref,
      required String kind,
      required String path,
      required String idempotencyKey,
      required String body,
      Value<String?> dependsOn,
      Value<bool> issued,
      Value<OfflineOpState> state,
      Value<bool> doubt,
      Value<int> attempts,
      Value<int> serverErrors,
      required int capturedAtMs,
      required int createdAtMs,
      Value<String?> clientId,
      Value<String?> clientName,
      Value<String?> amount,
      Value<String> display,
      Value<String?> resultId,
      Value<String?> resultNumber,
      Value<String?> resultBody,
      Value<int?> sentAtMs,
      Value<String?> errorCode,
      Value<String?> errorMessage,
      Value<bool> reported,
    });
typedef $$OfflineOpsTableUpdateCompanionBuilder =
    OfflineOpsCompanion Function({
      Value<int> localId,
      Value<String> opId,
      Value<int> seq,
      Value<String> ref,
      Value<String> kind,
      Value<String> path,
      Value<String> idempotencyKey,
      Value<String> body,
      Value<String?> dependsOn,
      Value<bool> issued,
      Value<OfflineOpState> state,
      Value<bool> doubt,
      Value<int> attempts,
      Value<int> serverErrors,
      Value<int> capturedAtMs,
      Value<int> createdAtMs,
      Value<String?> clientId,
      Value<String?> clientName,
      Value<String?> amount,
      Value<String> display,
      Value<String?> resultId,
      Value<String?> resultNumber,
      Value<String?> resultBody,
      Value<int?> sentAtMs,
      Value<String?> errorCode,
      Value<String?> errorMessage,
      Value<bool> reported,
    });

class $$OfflineOpsTableFilterComposer
    extends Composer<_$OfflineDb, $OfflineOpsTable> {
  $$OfflineOpsTableFilterComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnFilters<int> get localId => $composableBuilder(
    column: $table.localId,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get opId => $composableBuilder(
    column: $table.opId,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get seq => $composableBuilder(
    column: $table.seq,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get ref => $composableBuilder(
    column: $table.ref,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get kind => $composableBuilder(
    column: $table.kind,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get path => $composableBuilder(
    column: $table.path,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get idempotencyKey => $composableBuilder(
    column: $table.idempotencyKey,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get body => $composableBuilder(
    column: $table.body,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get dependsOn => $composableBuilder(
    column: $table.dependsOn,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<bool> get issued => $composableBuilder(
    column: $table.issued,
    builder: (column) => ColumnFilters(column),
  );

  ColumnWithTypeConverterFilters<OfflineOpState, OfflineOpState, String>
  get state => $composableBuilder(
    column: $table.state,
    builder: (column) => ColumnWithTypeConverterFilters(column),
  );

  ColumnFilters<bool> get doubt => $composableBuilder(
    column: $table.doubt,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get attempts => $composableBuilder(
    column: $table.attempts,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get serverErrors => $composableBuilder(
    column: $table.serverErrors,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get capturedAtMs => $composableBuilder(
    column: $table.capturedAtMs,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get createdAtMs => $composableBuilder(
    column: $table.createdAtMs,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get clientId => $composableBuilder(
    column: $table.clientId,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get clientName => $composableBuilder(
    column: $table.clientName,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get amount => $composableBuilder(
    column: $table.amount,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get display => $composableBuilder(
    column: $table.display,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get resultId => $composableBuilder(
    column: $table.resultId,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get resultNumber => $composableBuilder(
    column: $table.resultNumber,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get resultBody => $composableBuilder(
    column: $table.resultBody,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get sentAtMs => $composableBuilder(
    column: $table.sentAtMs,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get errorCode => $composableBuilder(
    column: $table.errorCode,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get errorMessage => $composableBuilder(
    column: $table.errorMessage,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<bool> get reported => $composableBuilder(
    column: $table.reported,
    builder: (column) => ColumnFilters(column),
  );
}

class $$OfflineOpsTableOrderingComposer
    extends Composer<_$OfflineDb, $OfflineOpsTable> {
  $$OfflineOpsTableOrderingComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnOrderings<int> get localId => $composableBuilder(
    column: $table.localId,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get opId => $composableBuilder(
    column: $table.opId,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get seq => $composableBuilder(
    column: $table.seq,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get ref => $composableBuilder(
    column: $table.ref,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get kind => $composableBuilder(
    column: $table.kind,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get path => $composableBuilder(
    column: $table.path,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get idempotencyKey => $composableBuilder(
    column: $table.idempotencyKey,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get body => $composableBuilder(
    column: $table.body,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get dependsOn => $composableBuilder(
    column: $table.dependsOn,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<bool> get issued => $composableBuilder(
    column: $table.issued,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get state => $composableBuilder(
    column: $table.state,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<bool> get doubt => $composableBuilder(
    column: $table.doubt,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get attempts => $composableBuilder(
    column: $table.attempts,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get serverErrors => $composableBuilder(
    column: $table.serverErrors,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get capturedAtMs => $composableBuilder(
    column: $table.capturedAtMs,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get createdAtMs => $composableBuilder(
    column: $table.createdAtMs,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get clientId => $composableBuilder(
    column: $table.clientId,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get clientName => $composableBuilder(
    column: $table.clientName,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get amount => $composableBuilder(
    column: $table.amount,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get display => $composableBuilder(
    column: $table.display,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get resultId => $composableBuilder(
    column: $table.resultId,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get resultNumber => $composableBuilder(
    column: $table.resultNumber,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get resultBody => $composableBuilder(
    column: $table.resultBody,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get sentAtMs => $composableBuilder(
    column: $table.sentAtMs,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get errorCode => $composableBuilder(
    column: $table.errorCode,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get errorMessage => $composableBuilder(
    column: $table.errorMessage,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<bool> get reported => $composableBuilder(
    column: $table.reported,
    builder: (column) => ColumnOrderings(column),
  );
}

class $$OfflineOpsTableAnnotationComposer
    extends Composer<_$OfflineDb, $OfflineOpsTable> {
  $$OfflineOpsTableAnnotationComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  GeneratedColumn<int> get localId =>
      $composableBuilder(column: $table.localId, builder: (column) => column);

  GeneratedColumn<String> get opId =>
      $composableBuilder(column: $table.opId, builder: (column) => column);

  GeneratedColumn<int> get seq =>
      $composableBuilder(column: $table.seq, builder: (column) => column);

  GeneratedColumn<String> get ref =>
      $composableBuilder(column: $table.ref, builder: (column) => column);

  GeneratedColumn<String> get kind =>
      $composableBuilder(column: $table.kind, builder: (column) => column);

  GeneratedColumn<String> get path =>
      $composableBuilder(column: $table.path, builder: (column) => column);

  GeneratedColumn<String> get idempotencyKey => $composableBuilder(
    column: $table.idempotencyKey,
    builder: (column) => column,
  );

  GeneratedColumn<String> get body =>
      $composableBuilder(column: $table.body, builder: (column) => column);

  GeneratedColumn<String> get dependsOn =>
      $composableBuilder(column: $table.dependsOn, builder: (column) => column);

  GeneratedColumn<bool> get issued =>
      $composableBuilder(column: $table.issued, builder: (column) => column);

  GeneratedColumnWithTypeConverter<OfflineOpState, String> get state =>
      $composableBuilder(column: $table.state, builder: (column) => column);

  GeneratedColumn<bool> get doubt =>
      $composableBuilder(column: $table.doubt, builder: (column) => column);

  GeneratedColumn<int> get attempts =>
      $composableBuilder(column: $table.attempts, builder: (column) => column);

  GeneratedColumn<int> get serverErrors => $composableBuilder(
    column: $table.serverErrors,
    builder: (column) => column,
  );

  GeneratedColumn<int> get capturedAtMs => $composableBuilder(
    column: $table.capturedAtMs,
    builder: (column) => column,
  );

  GeneratedColumn<int> get createdAtMs => $composableBuilder(
    column: $table.createdAtMs,
    builder: (column) => column,
  );

  GeneratedColumn<String> get clientId =>
      $composableBuilder(column: $table.clientId, builder: (column) => column);

  GeneratedColumn<String> get clientName => $composableBuilder(
    column: $table.clientName,
    builder: (column) => column,
  );

  GeneratedColumn<String> get amount =>
      $composableBuilder(column: $table.amount, builder: (column) => column);

  GeneratedColumn<String> get display =>
      $composableBuilder(column: $table.display, builder: (column) => column);

  GeneratedColumn<String> get resultId =>
      $composableBuilder(column: $table.resultId, builder: (column) => column);

  GeneratedColumn<String> get resultNumber => $composableBuilder(
    column: $table.resultNumber,
    builder: (column) => column,
  );

  GeneratedColumn<String> get resultBody => $composableBuilder(
    column: $table.resultBody,
    builder: (column) => column,
  );

  GeneratedColumn<int> get sentAtMs =>
      $composableBuilder(column: $table.sentAtMs, builder: (column) => column);

  GeneratedColumn<String> get errorCode =>
      $composableBuilder(column: $table.errorCode, builder: (column) => column);

  GeneratedColumn<String> get errorMessage => $composableBuilder(
    column: $table.errorMessage,
    builder: (column) => column,
  );

  GeneratedColumn<bool> get reported =>
      $composableBuilder(column: $table.reported, builder: (column) => column);
}

class $$OfflineOpsTableTableManager
    extends
        RootTableManager<
          _$OfflineDb,
          $OfflineOpsTable,
          OfflineOp,
          $$OfflineOpsTableFilterComposer,
          $$OfflineOpsTableOrderingComposer,
          $$OfflineOpsTableAnnotationComposer,
          $$OfflineOpsTableCreateCompanionBuilder,
          $$OfflineOpsTableUpdateCompanionBuilder,
          (OfflineOp, BaseReferences<_$OfflineDb, $OfflineOpsTable, OfflineOp>),
          OfflineOp,
          PrefetchHooks Function()
        > {
  $$OfflineOpsTableTableManager(_$OfflineDb db, $OfflineOpsTable table)
    : super(
        TableManagerState(
          db: db,
          table: table,
          createFilteringComposer: () =>
              $$OfflineOpsTableFilterComposer($db: db, $table: table),
          createOrderingComposer: () =>
              $$OfflineOpsTableOrderingComposer($db: db, $table: table),
          createComputedFieldComposer: () =>
              $$OfflineOpsTableAnnotationComposer($db: db, $table: table),
          updateCompanionCallback:
              ({
                Value<int> localId = const Value.absent(),
                Value<String> opId = const Value.absent(),
                Value<int> seq = const Value.absent(),
                Value<String> ref = const Value.absent(),
                Value<String> kind = const Value.absent(),
                Value<String> path = const Value.absent(),
                Value<String> idempotencyKey = const Value.absent(),
                Value<String> body = const Value.absent(),
                Value<String?> dependsOn = const Value.absent(),
                Value<bool> issued = const Value.absent(),
                Value<OfflineOpState> state = const Value.absent(),
                Value<bool> doubt = const Value.absent(),
                Value<int> attempts = const Value.absent(),
                Value<int> serverErrors = const Value.absent(),
                Value<int> capturedAtMs = const Value.absent(),
                Value<int> createdAtMs = const Value.absent(),
                Value<String?> clientId = const Value.absent(),
                Value<String?> clientName = const Value.absent(),
                Value<String?> amount = const Value.absent(),
                Value<String> display = const Value.absent(),
                Value<String?> resultId = const Value.absent(),
                Value<String?> resultNumber = const Value.absent(),
                Value<String?> resultBody = const Value.absent(),
                Value<int?> sentAtMs = const Value.absent(),
                Value<String?> errorCode = const Value.absent(),
                Value<String?> errorMessage = const Value.absent(),
                Value<bool> reported = const Value.absent(),
              }) => OfflineOpsCompanion(
                localId: localId,
                opId: opId,
                seq: seq,
                ref: ref,
                kind: kind,
                path: path,
                idempotencyKey: idempotencyKey,
                body: body,
                dependsOn: dependsOn,
                issued: issued,
                state: state,
                doubt: doubt,
                attempts: attempts,
                serverErrors: serverErrors,
                capturedAtMs: capturedAtMs,
                createdAtMs: createdAtMs,
                clientId: clientId,
                clientName: clientName,
                amount: amount,
                display: display,
                resultId: resultId,
                resultNumber: resultNumber,
                resultBody: resultBody,
                sentAtMs: sentAtMs,
                errorCode: errorCode,
                errorMessage: errorMessage,
                reported: reported,
              ),
          createCompanionCallback:
              ({
                Value<int> localId = const Value.absent(),
                required String opId,
                required int seq,
                required String ref,
                required String kind,
                required String path,
                required String idempotencyKey,
                required String body,
                Value<String?> dependsOn = const Value.absent(),
                Value<bool> issued = const Value.absent(),
                Value<OfflineOpState> state = const Value.absent(),
                Value<bool> doubt = const Value.absent(),
                Value<int> attempts = const Value.absent(),
                Value<int> serverErrors = const Value.absent(),
                required int capturedAtMs,
                required int createdAtMs,
                Value<String?> clientId = const Value.absent(),
                Value<String?> clientName = const Value.absent(),
                Value<String?> amount = const Value.absent(),
                Value<String> display = const Value.absent(),
                Value<String?> resultId = const Value.absent(),
                Value<String?> resultNumber = const Value.absent(),
                Value<String?> resultBody = const Value.absent(),
                Value<int?> sentAtMs = const Value.absent(),
                Value<String?> errorCode = const Value.absent(),
                Value<String?> errorMessage = const Value.absent(),
                Value<bool> reported = const Value.absent(),
              }) => OfflineOpsCompanion.insert(
                localId: localId,
                opId: opId,
                seq: seq,
                ref: ref,
                kind: kind,
                path: path,
                idempotencyKey: idempotencyKey,
                body: body,
                dependsOn: dependsOn,
                issued: issued,
                state: state,
                doubt: doubt,
                attempts: attempts,
                serverErrors: serverErrors,
                capturedAtMs: capturedAtMs,
                createdAtMs: createdAtMs,
                clientId: clientId,
                clientName: clientName,
                amount: amount,
                display: display,
                resultId: resultId,
                resultNumber: resultNumber,
                resultBody: resultBody,
                sentAtMs: sentAtMs,
                errorCode: errorCode,
                errorMessage: errorMessage,
                reported: reported,
              ),
          withReferenceMapper: (p0) => p0
              .map(
                (e) => (
                  e.readTable<$OfflineOpsTable, OfflineOp>(table),
                  BaseReferences<_$OfflineDb, $OfflineOpsTable, OfflineOp>(
                    db,
                    table,
                    e,
                  ),
                ),
              )
              .toList(),
          prefetchHooksCallback: null,
        ),
      );
}

typedef $$OfflineOpsTableProcessedTableManager =
    ProcessedTableManager<
      _$OfflineDb,
      $OfflineOpsTable,
      OfflineOp,
      $$OfflineOpsTableFilterComposer,
      $$OfflineOpsTableOrderingComposer,
      $$OfflineOpsTableAnnotationComposer,
      $$OfflineOpsTableCreateCompanionBuilder,
      $$OfflineOpsTableUpdateCompanionBuilder,
      (OfflineOp, BaseReferences<_$OfflineDb, $OfflineOpsTable, OfflineOp>),
      OfflineOp,
      PrefetchHooks Function()
    >;
typedef $$OfflineMetaTableCreateCompanionBuilder =
    OfflineMetaCompanion Function({
      required String name,
      required String value,
      Value<int> rowid,
    });
typedef $$OfflineMetaTableUpdateCompanionBuilder =
    OfflineMetaCompanion Function({
      Value<String> name,
      Value<String> value,
      Value<int> rowid,
    });

class $$OfflineMetaTableFilterComposer
    extends Composer<_$OfflineDb, $OfflineMetaTable> {
  $$OfflineMetaTableFilterComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnFilters<String> get name => $composableBuilder(
    column: $table.name,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get value => $composableBuilder(
    column: $table.value,
    builder: (column) => ColumnFilters(column),
  );
}

class $$OfflineMetaTableOrderingComposer
    extends Composer<_$OfflineDb, $OfflineMetaTable> {
  $$OfflineMetaTableOrderingComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnOrderings<String> get name => $composableBuilder(
    column: $table.name,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get value => $composableBuilder(
    column: $table.value,
    builder: (column) => ColumnOrderings(column),
  );
}

class $$OfflineMetaTableAnnotationComposer
    extends Composer<_$OfflineDb, $OfflineMetaTable> {
  $$OfflineMetaTableAnnotationComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  GeneratedColumn<String> get name =>
      $composableBuilder(column: $table.name, builder: (column) => column);

  GeneratedColumn<String> get value =>
      $composableBuilder(column: $table.value, builder: (column) => column);
}

class $$OfflineMetaTableTableManager
    extends
        RootTableManager<
          _$OfflineDb,
          $OfflineMetaTable,
          OfflineMetaData,
          $$OfflineMetaTableFilterComposer,
          $$OfflineMetaTableOrderingComposer,
          $$OfflineMetaTableAnnotationComposer,
          $$OfflineMetaTableCreateCompanionBuilder,
          $$OfflineMetaTableUpdateCompanionBuilder,
          (
            OfflineMetaData,
            BaseReferences<_$OfflineDb, $OfflineMetaTable, OfflineMetaData>,
          ),
          OfflineMetaData,
          PrefetchHooks Function()
        > {
  $$OfflineMetaTableTableManager(_$OfflineDb db, $OfflineMetaTable table)
    : super(
        TableManagerState(
          db: db,
          table: table,
          createFilteringComposer: () =>
              $$OfflineMetaTableFilterComposer($db: db, $table: table),
          createOrderingComposer: () =>
              $$OfflineMetaTableOrderingComposer($db: db, $table: table),
          createComputedFieldComposer: () =>
              $$OfflineMetaTableAnnotationComposer($db: db, $table: table),
          updateCompanionCallback:
              ({
                Value<String> name = const Value.absent(),
                Value<String> value = const Value.absent(),
                Value<int> rowid = const Value.absent(),
              }) =>
                  OfflineMetaCompanion(name: name, value: value, rowid: rowid),
          createCompanionCallback:
              ({
                required String name,
                required String value,
                Value<int> rowid = const Value.absent(),
              }) => OfflineMetaCompanion.insert(
                name: name,
                value: value,
                rowid: rowid,
              ),
          withReferenceMapper: (p0) => p0
              .map(
                (e) => (
                  e.readTable<$OfflineMetaTable, OfflineMetaData>(table),
                  BaseReferences<
                    _$OfflineDb,
                    $OfflineMetaTable,
                    OfflineMetaData
                  >(db, table, e),
                ),
              )
              .toList(),
          prefetchHooksCallback: null,
        ),
      );
}

typedef $$OfflineMetaTableProcessedTableManager =
    ProcessedTableManager<
      _$OfflineDb,
      $OfflineMetaTable,
      OfflineMetaData,
      $$OfflineMetaTableFilterComposer,
      $$OfflineMetaTableOrderingComposer,
      $$OfflineMetaTableAnnotationComposer,
      $$OfflineMetaTableCreateCompanionBuilder,
      $$OfflineMetaTableUpdateCompanionBuilder,
      (
        OfflineMetaData,
        BaseReferences<_$OfflineDb, $OfflineMetaTable, OfflineMetaData>,
      ),
      OfflineMetaData,
      PrefetchHooks Function()
    >;
typedef $$DayDatasetsTableCreateCompanionBuilder =
    DayDatasetsCompanion Function({
      required String name,
      required String version,
      required String contents,
      required int downloadedAtMs,
      Value<int> rowid,
    });
typedef $$DayDatasetsTableUpdateCompanionBuilder =
    DayDatasetsCompanion Function({
      Value<String> name,
      Value<String> version,
      Value<String> contents,
      Value<int> downloadedAtMs,
      Value<int> rowid,
    });

class $$DayDatasetsTableFilterComposer
    extends Composer<_$OfflineDb, $DayDatasetsTable> {
  $$DayDatasetsTableFilterComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnFilters<String> get name => $composableBuilder(
    column: $table.name,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get version => $composableBuilder(
    column: $table.version,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<String> get contents => $composableBuilder(
    column: $table.contents,
    builder: (column) => ColumnFilters(column),
  );

  ColumnFilters<int> get downloadedAtMs => $composableBuilder(
    column: $table.downloadedAtMs,
    builder: (column) => ColumnFilters(column),
  );
}

class $$DayDatasetsTableOrderingComposer
    extends Composer<_$OfflineDb, $DayDatasetsTable> {
  $$DayDatasetsTableOrderingComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  ColumnOrderings<String> get name => $composableBuilder(
    column: $table.name,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get version => $composableBuilder(
    column: $table.version,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<String> get contents => $composableBuilder(
    column: $table.contents,
    builder: (column) => ColumnOrderings(column),
  );

  ColumnOrderings<int> get downloadedAtMs => $composableBuilder(
    column: $table.downloadedAtMs,
    builder: (column) => ColumnOrderings(column),
  );
}

class $$DayDatasetsTableAnnotationComposer
    extends Composer<_$OfflineDb, $DayDatasetsTable> {
  $$DayDatasetsTableAnnotationComposer({
    required super.$db,
    required super.$table,
    super.joinBuilder,
    super.$addJoinBuilderToRootComposer,
    super.$removeJoinBuilderFromRootComposer,
  });
  GeneratedColumn<String> get name =>
      $composableBuilder(column: $table.name, builder: (column) => column);

  GeneratedColumn<String> get version =>
      $composableBuilder(column: $table.version, builder: (column) => column);

  GeneratedColumn<String> get contents =>
      $composableBuilder(column: $table.contents, builder: (column) => column);

  GeneratedColumn<int> get downloadedAtMs => $composableBuilder(
    column: $table.downloadedAtMs,
    builder: (column) => column,
  );
}

class $$DayDatasetsTableTableManager
    extends
        RootTableManager<
          _$OfflineDb,
          $DayDatasetsTable,
          DayDataset,
          $$DayDatasetsTableFilterComposer,
          $$DayDatasetsTableOrderingComposer,
          $$DayDatasetsTableAnnotationComposer,
          $$DayDatasetsTableCreateCompanionBuilder,
          $$DayDatasetsTableUpdateCompanionBuilder,
          (
            DayDataset,
            BaseReferences<_$OfflineDb, $DayDatasetsTable, DayDataset>,
          ),
          DayDataset,
          PrefetchHooks Function()
        > {
  $$DayDatasetsTableTableManager(_$OfflineDb db, $DayDatasetsTable table)
    : super(
        TableManagerState(
          db: db,
          table: table,
          createFilteringComposer: () =>
              $$DayDatasetsTableFilterComposer($db: db, $table: table),
          createOrderingComposer: () =>
              $$DayDatasetsTableOrderingComposer($db: db, $table: table),
          createComputedFieldComposer: () =>
              $$DayDatasetsTableAnnotationComposer($db: db, $table: table),
          updateCompanionCallback:
              ({
                Value<String> name = const Value.absent(),
                Value<String> version = const Value.absent(),
                Value<String> contents = const Value.absent(),
                Value<int> downloadedAtMs = const Value.absent(),
                Value<int> rowid = const Value.absent(),
              }) => DayDatasetsCompanion(
                name: name,
                version: version,
                contents: contents,
                downloadedAtMs: downloadedAtMs,
                rowid: rowid,
              ),
          createCompanionCallback:
              ({
                required String name,
                required String version,
                required String contents,
                required int downloadedAtMs,
                Value<int> rowid = const Value.absent(),
              }) => DayDatasetsCompanion.insert(
                name: name,
                version: version,
                contents: contents,
                downloadedAtMs: downloadedAtMs,
                rowid: rowid,
              ),
          withReferenceMapper: (p0) => p0
              .map(
                (e) => (
                  e.readTable<$DayDatasetsTable, DayDataset>(table),
                  BaseReferences<_$OfflineDb, $DayDatasetsTable, DayDataset>(
                    db,
                    table,
                    e,
                  ),
                ),
              )
              .toList(),
          prefetchHooksCallback: null,
        ),
      );
}

typedef $$DayDatasetsTableProcessedTableManager =
    ProcessedTableManager<
      _$OfflineDb,
      $DayDatasetsTable,
      DayDataset,
      $$DayDatasetsTableFilterComposer,
      $$DayDatasetsTableOrderingComposer,
      $$DayDatasetsTableAnnotationComposer,
      $$DayDatasetsTableCreateCompanionBuilder,
      $$DayDatasetsTableUpdateCompanionBuilder,
      (DayDataset, BaseReferences<_$OfflineDb, $DayDatasetsTable, DayDataset>),
      DayDataset,
      PrefetchHooks Function()
    >;

class $OfflineDbManager {
  final _$OfflineDb _db;
  $OfflineDbManager(this._db);
  $$OfflineOpsTableTableManager get offlineOps =>
      $$OfflineOpsTableTableManager(_db, _db.offlineOps);
  $$OfflineMetaTableTableManager get offlineMeta =>
      $$OfflineMetaTableTableManager(_db, _db.offlineMeta);
  $$DayDatasetsTableTableManager get dayDatasets =>
      $$DayDatasetsTableTableManager(_db, _db.dayDatasets);
}
