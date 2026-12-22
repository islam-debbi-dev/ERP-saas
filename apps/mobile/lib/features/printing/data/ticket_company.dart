/// Who sells, at the top of every ticket (`GET /tenant/settings`).
class TicketCompany {
  const TicketCompany({
    required this.name,
    this.address,
    this.phone,
    this.rc,
    this.nif,
    this.nis,
    this.ai,
    this.tvaMention,
    this.footer,
  });

  final String name;
  final String? address;
  final String? phone;
  final String? rc;
  final String? nif;
  final String? nis;
  final String? ai;

  /// Printed when the sale carries no TVA.
  final String? tvaMention;
  final String? footer;

  factory TicketCompany.fromJson(Map<String, dynamic> json) => TicketCompany(
    name: json['raisonSociale'] as String,
    address: json['adresse'] as String?,
    phone: json['telephone'] as String?,
    rc: json['rc'] as String?,
    nif: json['nif'] as String?,
    nis: json['nis'] as String?,
    ai: json['ai'] as String?,
    tvaMention: json['tvaMention'] as String?,
    footer: json['documentFooter'] as String?,
  );

  Map<String, dynamic> toJson() => {
    'raisonSociale': name,
    'adresse': address,
    'telephone': phone,
    'rc': rc,
    'nif': nif,
    'nis': nis,
    'ai': ai,
    'tvaMention': tvaMention,
    'documentFooter': footer,
  };
}
