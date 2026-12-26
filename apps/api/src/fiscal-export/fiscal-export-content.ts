import { type CsvColumn, type CsvKind } from './csv';

/**
 * The files of the fiscal export (phase 45, F4): their columns, in order, and what each one
 * means. The CSV headers and LISEZMOI.txt both come from here. French: the files are for the DGI.
 */

export interface ExportColumn extends CsvColumn {
  description: string;
}

export interface ExportFileDef {
  name: string;
  title: string;
  columns: ExportColumn[];
}

const col = (name: string, kind: CsvKind, description: string): ExportColumn => ({
  name,
  kind,
  description,
});

const CLIENT = [
  col('client_id', 'text', 'Identifiant du client (vide pour une vente comptoir)'),
  col('client_nom', 'text', 'Nom du client'),
  col('client_rc', 'text', 'Registre du commerce du client'),
  col('client_nif', 'text', 'NIF du client'),
  col('client_ai', 'text', "Article d'imposition du client"),
];

const TOTALS = [
  col('total_ht', 'amount', 'Total hors taxes'),
  col('total_tva', 'amount', 'Total de la TVA'),
  col('total_ttc', 'amount', 'Total toutes taxes comprises'),
];

const AUTHOR = [
  col('cree_par_id', 'text', "Identifiant de l'utilisateur auteur"),
  col('cree_par_nom', 'text', "Nom de l'utilisateur auteur"),
  col('cree_le', 'timestamp', 'Date et heure de création (UTC)'),
];

const STAMP = [
  col('version_logiciel', 'text', 'Version du logiciel qui a écrit le document'),
  col(
    'empreinte',
    'hash',
    'Empreinte portée par le document (vide pour un document ancien : voir journal_fiscal.csv, qui fait foi)',
  ),
];

const LINE_FIGURES = [
  col('quantite', 'quantity', "Quantité dans l'unité de la ligne"),
  col('quantite_base', 'quantity', "Quantité dans l'unité de base de l'article"),
  col('prix_unitaire_ht', 'amount', "Prix unitaire hors taxes de l'unité, figé à la vente"),
  col('remise_pct', 'amount', 'Remise de la ligne, en pourcentage'),
  col('tva_pct', 'amount', 'Taux de TVA, en pourcentage'),
  col('montant_ht', 'amount', 'Montant hors taxes de la ligne'),
];

export const SALES_FILE: ExportFileDef = {
  name: 'ventes.csv',
  title: 'Ventes : bons de livraison, factures et ventes comptoir de la période',
  columns: [
    col('vente_id', 'text', 'Identifiant de la vente'),
    col('numero', 'text', 'Numéro du document'),
    col('type', 'text', 'BL (bon de livraison) ou FAC (facture)'),
    col('date_document', 'date', 'Date du document'),
    col('motif_antidatage', 'text', 'Motif, quand la date est la veille du jour de saisie'),
    ...CLIENT,
    col('vendeur_id', 'text', 'Identifiant du vendeur'),
    col('vendeur_nom', 'text', 'Nom du vendeur'),
    col('statut', 'text', 'VALIDATED (validée) ou CANCELLED (annulée)'),
    ...TOTALS,
    col('timbre', 'amount', 'Timbre fiscal'),
    col('mode_paiement', 'text', 'Mode de paiement à la vente (vide : à crédit)'),
    col('groupee_depuis_bl', 'boolean', '1 : facture regroupant des bons de livraison'),
    ...STAMP,
    ...AUTHOR,
  ],
};

export const SALE_LINES_FILE: ExportFileDef = {
  name: 'lignes_ventes.csv',
  title: 'Lignes des ventes, figées au moment de la vente',
  columns: [
    col('numero_vente', 'text', 'Numéro de la vente'),
    col('position', 'integer', 'Rang de la ligne dans le document'),
    col('article_id', 'text', "Identifiant de l'article"),
    col('designation', 'text', 'Désignation'),
    col('unite_code', 'text', "Code de l'unité"),
    col('unite_nom', 'text', "Nom de l'unité"),
    col('contenance', 'quantity', "Nombre d'unités de base dans l'unité de la ligne"),
    ...LINE_FIGURES,
    col('gratuit', 'boolean', '1 : ligne gratuite (promotion)'),
  ],
};

export const RETURNS_FILE: ExportFileDef = {
  name: 'avoirs.csv',
  title: 'Avoirs de la période',
  columns: [
    col('avoir_id', 'text', "Identifiant de l'avoir"),
    col('numero', 'text', "Numéro de l'avoir"),
    col('date_document', 'date', "Date de l'avoir"),
    col('numero_vente_origine', 'text', "Numéro du document d'origine"),
    ...CLIENT,
    col('disposition', 'text', 'RESTOCK (remis en stock) ou WASTE (casse)'),
    col('motif', 'text', "Motif de l'avoir"),
    ...TOTALS,
    ...STAMP,
    ...AUTHOR,
  ],
};

export const RETURN_LINES_FILE: ExportFileDef = {
  name: 'lignes_avoirs.csv',
  title: 'Lignes des avoirs',
  columns: [
    col('numero_avoir', 'text', "Numéro de l'avoir"),
    col('numero_vente_origine', 'text', "Numéro du document d'origine"),
    col('position_vente', 'integer', "Rang de la ligne d'origine dans la vente"),
    col('article_id', 'text', "Identifiant de l'article"),
    col('designation', 'text', 'Désignation'),
    col('unite_code', 'text', "Code de l'unité"),
    ...LINE_FIGURES,
  ],
};

export const CANCELLATIONS_FILE: ExportFileDef = {
  name: 'annulations.csv',
  title: "Documents d'annulation (ANN) de la période",
  columns: [
    col('annulation_id', 'text', "Identifiant de l'annulation"),
    col('numero', 'text', 'Numéro ANN'),
    col('date_document', 'date', "Date de l'annulation"),
    col('cible_type', 'text', 'SALE (vente) ou PAYMENT (versement)'),
    col('cible_document', 'text', 'BL, FAC ou VER'),
    col('cible_numero', 'text', 'Numéro du document annulé'),
    col('cible_id', 'text', 'Identifiant du document annulé'),
    ...TOTALS,
    col('timbre', 'amount', 'Timbre annulé'),
    col('montant', 'amount', 'Montant du versement annulé (négatif)'),
    col('motif', 'text', "Motif de l'annulation"),
    col('reprise', 'boolean', '1 : écrit par la reprise des documents antérieurs au journal'),
    ...STAMP,
    ...AUTHOR,
  ],
};

export const PAYMENTS_FILE: ExportFileDef = {
  name: 'versements.csv',
  title: 'Versements de la période (statut actuel)',
  columns: [
    col('versement_id', 'text', 'Identifiant du versement'),
    col('numero', 'text', 'Numéro du versement'),
    col('date_document', 'date', 'Date du versement'),
    col('client_id', 'text', 'Identifiant du client (vide pour une vente comptoir)'),
    col('client_nom', 'text', 'Nom du client'),
    col('numero_vente', 'text', 'Vente réglée par ce versement, le cas échéant'),
    col('mode_paiement', 'text', 'Mode de paiement'),
    col('montant', 'amount', 'Montant'),
    col('statut', 'text', 'VALID, CANCELLED (annulé) ou BOUNCED (chèque impayé)'),
    col('reference', 'text', 'Numéro de chèque ou de virement'),
    col('banque', 'text', 'Banque'),
    col('echeance', 'date', 'Échéance du chèque'),
    col('motif_annulation', 'text', "Motif d'annulation"),
    col('annule_le', 'timestamp', "Date et heure d'annulation (UTC)"),
    col('motif_impaye', 'text', "Motif de l'impayé"),
    col('impaye_le', 'timestamp', "Date et heure de l'impayé (UTC)"),
    col('version', 'integer', "Compteur de modifications de l'enregistrement"),
    ...STAMP,
    ...AUTHOR,
  ],
};

/** The database names, in the order of the canonical string of the dossier. */
export const JOURNAL_FILE: ExportFileDef = {
  name: 'journal_fiscal.csv',
  title: 'Journal fiscal chaîné : les lignes de la période',
  columns: [
    col('tenantId', 'text', "Identifiant de l'entreprise"),
    col('docType', 'text', 'Chaîne : BL, FAC, AV, VER ou ANN'),
    col('year', 'integer', 'Année de la chaîne'),
    col('seq', 'integer', 'Rang de la ligne dans la chaîne'),
    col('kind', 'text', 'SALE_VALIDATED, RETURN, PAYMENT, PAYMENT_BOUNCED ou CANCELLATION'),
    col('refId', 'text', 'Identifiant du document'),
    col('number', 'text', 'Numéro du document'),
    col('documentDate', 'date', 'Date du document'),
    col('businessDay', 'date', "Jour d'Alger de l'écriture"),
    col('clientId', 'text', 'Identifiant du client'),
    col('totalHt', 'amount', 'Total hors taxes'),
    col('totalTva', 'amount', 'Total TVA'),
    col('totalTtc', 'amount', 'Total TTC'),
    col('timbre', 'amount', 'Timbre fiscal'),
    col('amount', 'amount', 'Montant (versements)'),
    col('paymentMode', 'text', 'Mode de paiement'),
    col('groupedFromBls', 'boolean', '1 : facture issue de BL, hors grand total'),
    col('softwareVersion', 'text', 'Version du logiciel'),
    col('createdAt', 'timestamp', "Horodatage de l'écriture (UTC)"),
    col('prevHash', 'hash', 'Empreinte de la ligne précédente de la chaîne'),
    col('hash', 'hash', 'Empreinte de la ligne'),
    col('backfilled', 'boolean', '1 : écrite par la reprise'),
    col('id', 'text', 'Identifiant de la ligne'),
  ],
};

export const CLOSINGS_FILE: ExportFileDef = {
  name: 'clotures.csv',
  title: 'Clôtures dont la période est entièrement dans la période exportée',
  columns: [
    col('tenantId', 'text', "Identifiant de l'entreprise"),
    col('seq', 'integer', 'Rang dans la chaîne des clôtures'),
    col('period', 'text', 'DAY, MONTH ou YEAR'),
    col('periodStart', 'date', 'Premier jour de la période'),
    col('periodEnd', 'date', 'Dernier jour de la période'),
    col('createdAt', 'timestamp', 'Horodatage de la clôture (UTC)'),
    col('contenu', 'text', 'Contenu de la clôture : le JSON exact de la chaîne canonique'),
    col('prevHash', 'hash', 'Empreinte de la clôture précédente'),
    col('hash', 'hash', 'Empreinte de la clôture'),
    // Not 'text': base64 may start with `+`, and the formula apostrophe would break it.
    col('signature', 'hash', "Signature Ed25519 de l'empreinte, en base64"),
    col('signingKeyId', 'text', 'Identifiant de la clé de signature'),
    col('id', 'text', 'Identifiant de la clôture'),
  ],
};

export const AUDIT_FILE: ExportFileDef = {
  name: 'journal_audit.csv',
  title: "Journal d'audit : les écritures faites pendant la période (jours d'Alger)",
  columns: [
    col('date_heure', 'timestamp', "Date et heure de l'action (UTC)"),
    col('utilisateur_id', 'text', "Identifiant de l'utilisateur (vide : le système)"),
    col('utilisateur_nom', 'text', "Nom de l'utilisateur"),
    col('appareil', 'text', 'Appareil'),
    col('action', 'text', 'Action'),
    col('objet', 'text', "Type d'objet"),
    col('objet_id', 'text', "Identifiant de l'objet"),
    col('avant', 'text', 'Valeurs avant (JSON)'),
    col('apres', 'text', 'Valeurs après (JSON)'),
  ],
};

export const LINKS_FILE: ExportFileDef = {
  name: 'raccords.csv',
  title:
    'Raccords : les lignes des chaînes situées entre la première et la dernière ligne exportées mais hors période',
  columns: [
    col('chaine', 'text', 'BL-AAAA, FAC-AAAA, AV-AAAA, VER-AAAA, ANN-AAAA ou CLOTURES'),
    col('seq', 'integer', 'Rang dans la chaîne'),
    col('date', 'date', 'Date du document, ou dernier jour de la période pour une clôture'),
    col('prevHash', 'hash', 'Empreinte précédente'),
    col('hash', 'hash', 'Empreinte'),
  ],
};

export const README_NAME = 'LISEZMOI.txt';
export const CHECKSUMS_NAME = 'empreintes.sha256';

/** Every CSV, in the order of the ZIP. */
export const EXPORT_FILES: readonly ExportFileDef[] = [
  SALES_FILE,
  SALE_LINES_FILE,
  RETURNS_FILE,
  RETURN_LINES_FILE,
  CANCELLATIONS_FILE,
  PAYMENTS_FILE,
  JOURNAL_FILE,
  CLOSINGS_FILE,
  AUDIT_FILE,
  LINKS_FILE,
];
