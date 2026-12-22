// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'sale.dart';

// **************************************************************************
// JsonSerializableGenerator
// **************************************************************************

Sale _$SaleFromJson(Map<String, dynamic> json) => Sale(
  id: json['id'] as String,
  type: json['type'] as String,
  status: json['status'] as String,
  documentDate: json['documentDate'] as String,
  totalHt: const DecimalConverter().fromJson(json['totalHt'] as String),
  totalTva: const DecimalConverter().fromJson(json['totalTva'] as String),
  totalTtc: const DecimalConverter().fromJson(json['totalTtc'] as String),
  timbre: const DecimalConverter().fromJson(json['timbre'] as String),
  paidAmount: const DecimalConverter().fromJson(json['paidAmount'] as String),
  number: json['number'] as String?,
  client: json['client'] == null
      ? null
      : SaleClientRef.fromJson(json['client'] as Map<String, dynamic>),
  paymentMode: json['paymentMode'] as String?,
  lines:
      (json['lines'] as List<dynamic>?)
          ?.map((e) => SaleLine.fromJson(e as Map<String, dynamic>))
          .toList() ??
      const [],
  validatedAt: json['validatedAt'] == null
      ? null
      : DateTime.parse(json['validatedAt'] as String),
  clientSnapshot: json['clientSnapshot'] == null
      ? null
      : SaleClientSnapshot.fromJson(
          json['clientSnapshot'] as Map<String, dynamic>,
        ),
  assujettiTva: json['assujettiTva'] as bool? ?? true,
  tvaByRate:
      (json['tvaByRate'] as List<dynamic>?)
          ?.map((e) => SaleTva.fromJson(e as Map<String, dynamic>))
          .toList() ??
      const [],
  seller: json['seller'] == null
      ? null
      : SaleSeller.fromJson(json['seller'] as Map<String, dynamic>),
  note: json['note'] as String?,
  packaging:
      (json['packaging'] as List<dynamic>?)
          ?.map((e) => SalePackaging.fromJson(e as Map<String, dynamic>))
          .toList() ??
      const [],
  backdateReason: json['backdateReason'] as String?,
  softwareVersion: json['softwareVersion'] as String?,
  fiscalHash: json['fiscalHash'] as String?,
);

SaleLine _$SaleLineFromJson(Map<String, dynamic> json) => SaleLine(
  id: json['id'] as String,
  position: (json['position'] as num).toInt(),
  productId: json['productId'] as String,
  designation: json['designation'] as String,
  unitCode: json['unitCode'] as String,
  qty: const DecimalConverter().fromJson(json['qty'] as String),
  unitPriceHt: const DecimalConverter().fromJson(json['unitPriceHt'] as String),
  discountPct: const DecimalConverter().fromJson(json['discountPct'] as String),
  lineHt: const DecimalConverter().fromJson(json['lineHt'] as String),
  unitName: json['unitName'] as String?,
  isFree: json['isFree'] as bool? ?? false,
  promotion: json['promotion'] == null
      ? null
      : SalePromotion.fromJson(json['promotion'] as Map<String, dynamic>),
);

SalePromotion _$SalePromotionFromJson(Map<String, dynamic> json) =>
    SalePromotion(name: json['name'] as String);

SaleClientSnapshot _$SaleClientSnapshotFromJson(Map<String, dynamic> json) =>
    SaleClientSnapshot(
      name: json['name'] as String,
      code: json['code'] as String?,
      phone: json['phone'] as String?,
      address: json['address'] as String?,
      wilaya: json['wilaya'] as String?,
      commune: json['commune'] as String?,
      rc: json['rc'] as String?,
      nif: json['nif'] as String?,
      nis: json['nis'] as String?,
      ai: json['ai'] as String?,
    );

SaleTva _$SaleTvaFromJson(Map<String, dynamic> json) => SaleTva(
  rate: const DecimalConverter().fromJson(json['rate'] as String),
  tva: const DecimalConverter().fromJson(json['tva'] as String),
);

SaleSeller _$SaleSellerFromJson(Map<String, dynamic> json) =>
    SaleSeller(fullName: json['fullName'] as String);

SalePackaging _$SalePackagingFromJson(Map<String, dynamic> json) =>
    SalePackaging(
      name: json['name'] as String,
      given: (json['given'] as num).toInt(),
      returned: (json['returned'] as num).toInt(),
    );
