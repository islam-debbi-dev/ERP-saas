import { type KnownPublicKey } from '../fiscal/fiscal-signing';
import { EXPORT_FILES } from './fiscal-export-content';

/** LISEZMOI.txt of an export (phase 45, F4). French: it is read by the tax administration. */

export interface ReadmeInput {
  company: {
    raisonSociale: string;
    adresse: string | null;
    nif: string | null;
    rc: string | null;
    ai: string | null;
  };
  from: string;
  to: string;
  madeAt: Date;
  softwareVersion: string;
  rowCounts: Record<string, number>;
  keys: KnownPublicKey[];
}

/** An instant on the Algiers clock (UTC+1 all year). */
const algiersTime = (d: Date): string =>
  new Date(d.getTime() + 3_600_000).toISOString().slice(0, 19).replace('T', ' ');

export function exportReadme(i: ReadmeInput): string {
  const files = EXPORT_FILES.map((f) =>
    [
      `${f.name} : ${f.title}. Lignes : ${i.rowCounts[f.name] ?? 0}.`,
      ...f.columns.map((c) => `  ${c.name} : ${c.description}`),
    ].join('\n'),
  ).join('\n\n');

  const keys = i.keys.length
    ? i.keys
        .map(
          (k) => `  ${k.keyId}  ${k.publicKey}  (${k.current ? 'clé en service' : 'clé retirée'})`,
        )
        .join('\n')
    : "  Aucune clé configurée sur le serveur qui a produit ce fichier : les clôtures ne sont pas signées ou leurs clés publiques sont à demander à l'éditeur.";

  const text = `EXPORT FISCAL DEBVORA

Entreprise : ${i.company.raisonSociale}
Adresse : ${i.company.adresse ?? ''}
NIF : ${i.company.nif ?? ''}
RC : ${i.company.rc ?? ''}
Article d'imposition : ${i.company.ai ?? ''}
Période : du ${i.from} au ${i.to} (inclus)
Date de référence du fichier : ${algiersTime(i.madeAt)} (heure d'Alger) : date de l'export, ou, pour une archive mensuelle ou annuelle, date de la clôture de la période
Version du logiciel qui a produit l'export : ${i.softwareVersion}


1. RÈGLE DES DATES

- Un document appartient à la période quand sa date de document est dans la période. C'est la règle des clôtures. La date de saisie ne compte pas.
- Les documents sont choisis par leur ligne du journal fiscal. Les brouillons n'ont pas de numéro et n'apparaissent jamais.
- clotures.csv contient les clôtures dont le premier et le dernier jour sont dans la période. Une clôture d'année n'apparaît donc que si l'année entière est exportée.
- journal_audit.csv contient les écritures faites pendant la période, en jours calendaires d'Alger.
- Les statuts (annulé, impayé) sont ceux du moment où ce fichier a été construit. Une archive peut être construite après sa date de référence.


2. FORMAT DES FICHIERS

- Texte UTF-8 avec BOM, séparateur point-virgule, fin de ligne CRLF, première ligne de titres, guillemets selon la RFC 4180.
- Montants : point décimal, deux décimales, signe moins conservé (1234.50, -1234.50). Quantités : trois décimales.
- Dates : AAAA-MM-JJ. Horodatages : ISO 8601 en UTC avec les millisecondes (2026-12-20T09:15:30.123Z).
- Indicateurs : 1 (oui) ou 0 (non). Une cellule vide signifie : aucune valeur.
- Une cellule de texte qui commence par = + - @, une tabulation ou un retour chariot est précédée d'une apostrophe, pour qu'un tableur ne l'exécute pas comme une formule. L'apostrophe ne fait pas partie de la donnée. Les nombres ne sont jamais modifiés.


3. FICHIERS ET COLONNES

${files}


4. EMPREINTES DU JOURNAL FISCAL

Chaque ligne du journal appartient à une chaîne (entreprise, type de document, année), numérotée seq = 1, 2, 3, ... sans trou. La chaîne canonique d'une ligne est la suite de ces 19 champs, séparés par le caractère | , dans cet ordre exact :

tenantId|docType|year|seq|kind|refId|number|documentDate|businessDay|clientId|totalHt|totalTva|totalTtc|timbre|amount|paymentMode|groupedFromBls|softwareVersion|createdAt

Formats :
- montants : deux décimales, point décimal, signe - conservé, aucun séparateur de milliers ; un zéro s'écrit 0.00 (jamais -0.00) ;
- documentDate, businessDay : AAAA-MM-JJ ;
- createdAt : ISO 8601 en UTC avec les millisecondes et le Z final ;
- year, seq : entiers ; groupedFromBls : 1 ou 0 ;
- champ vide, absent ou non applicable : chaîne vide (deux | côte à côte).

hash = SHA-256 en hexadécimal minuscule de (prevHash + '|' + chaîne canonique), encodé en UTF-8. prevHash est l'empreinte de la ligne précédente de la même chaîne ; pour la première ligne (seq = 1), il vaut 64 zéros. Les colonnes de journal_fiscal.csv portent ces mêmes noms et ces mêmes formats.


5. EMPREINTES DES CLÔTURES

Une seule chaîne de clôtures par entreprise, seq = 1, 2, 3, ... La chaîne canonique est :

tenantId|seq|period|periodStart|periodEnd|createdAt|contenu

contenu est le JSON de totals, cancellationsTotal, returnsTotal, paymentsByMode, lastSeq et grandTotal, clés triées à tous les niveaux, sans espace, montants à deux décimales : c'est exactement la cellule contenu de clotures.csv.

hash = SHA-256 en hexadécimal minuscule de (prevHash + '|' + chaîne canonique). La première clôture a un prevHash de 64 zéros.


6. RACCORDS (raccords.csv)

Un document daté d'une période mais saisi après des documents de la période suivante (antidatage d'un jour, avec motif) se trouve dans la chaîne au milieu de ces documents. Les lignes exportées présentent alors des trous dans seq. raccords.csv donne, pour chaque trou entre la première et la dernière ligne exportées d'une chaîne, le seq, la date et les empreintes des lignes manquantes. On suit la chaîne à travers elles : le prevHash de chaque ligne doit égaler le hash de la ligne de seq précédent, qu'elle soit exportée ou dans raccords.csv. Un trou que raccords.csv ne couvre pas est une rupture.

La première ligne exportée d'une chaîne qui ne commence pas à seq = 1 sert de point de départ.


7. COMMENT VÉRIFIER

a) Les fichiers : empreintes.sha256 donne l'empreinte SHA-256 de chaque fichier. Dans le dossier décompressé :
   shasum -a 256 -c empreintes.sha256      (ou : sha256sum -c empreintes.sha256)

b) Les chaînes : le script verify-export.py de l'éditeur (Python 3, sans bibliothèque à installer) refait les calculs des sections 4 à 6 et compare les totaux des clôtures au journal :
   python3 verify-export.py <dossier décompressé>

c) La signature d'une clôture (Ed25519, avec OpenSSL 3 ou plus récent ; le LibreSSL fourni avec macOS ne convient pas). La signature porte sur le texte des 64 caractères de la colonne hash. Remplacer les trois valeurs entre chevrons par les colonnes hash et signature de clotures.csv et par la clé publique de la section 8 dont l'identifiant est signingKeyId :
   printf '%s' '<hash>' > message.txt
   printf '%s' '<signature>' | openssl base64 -d -A > signature.bin
   printf '%s' '<cle publique>' | openssl base64 -d -A > cle.der
   openssl pkeyutl -verify -pubin -inkey cle.der -keyform DER -rawin -in message.txt -sigfile signature.bin
   La réponse attendue est : Signature Verified Successfully


8. CLÉS PUBLIQUES DE SIGNATURE

Identifiant (signingKeyId), clé publique (SPKI DER en base64), état :
${keys}
`;
  return text.replaceAll('\n', '\r\n');
}
