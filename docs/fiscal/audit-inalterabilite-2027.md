# Debvora face à l'inaltérabilité 2027 (art. 51 bis CTCA) : audit du code

Date : 18/12/2026. Code lu : `main` @ `4f2d02f` (API NestJS, web Next.js, app Flutter `apps/mobile`).
Lecture seule : aucune modification du code, aucune PR.

> Ce document n'est pas un avis juridique. Les textes ci-dessous viennent de sources secondaires
> (blogs d'éditeurs algériens qui citent le JO). À vérifier sur le Journal officiel et avec un
> avocat / commissaire aux comptes avant toute signature.

## 1. Ce que dit la loi (état au 18/12/2026)

| Texte | Contenu | Effet |
|---|---|---|
| LF 2026 (loi n° 25-17, JO n° 88 du 31/12/2025), art. 58 → **art. 51 bis CTCA** | Un assujetti à la TVA qui enregistre des opérations **sans facture** au moyen d'un logiciel ou d'une caisse doit présenter un **engagement de l'éditeur** ou un **certificat d'un organisme habilité** attestant « l'inaltérabilité, la sécurisation, la conservation et l'archivage des données, en vue de tout contrôle fiscal ». | 01/01/2027 (art. 109) |
| LF 2026 art. 74 → **art. 20 ter CPF** | En vérification de comptabilité informatisée : présenter l'engagement de l'éditeur du logiciel de comptabilité. Le contrôle porte sur toutes les données et traitements + la documentation (analyse, programmation, exécution). Un **arrêté du ministre des Finances** fixera les modalités et les **modèles** d'engagement / certificat. | 01/01/2027 |
| LF 2026 art. 81 → **art. 51 sexies CPF** | Les **éditeurs** de logiciels de comptabilité, de gestion ou de caisse doivent remettre à l'administration, sur demande, les codes, données, traitements et documentation. | 01/01/2027 |
| LF 2026 art. 82 → art. 64 CPF | Conservation sur support informatique **jusqu'à la fin de la 6e année** suivant celle des opérations. | (date d'effet à vérifier) |
| PLF 2027 art. 60 → **art. 115 bis CTCA** | Défaut d'engagement / de certificat : **500 000 DA par logiciel ou système de caisse**, à la charge de l'entreprise utilisatrice ; même amende de nouveau si pas de mise en conformité **60 jours** après la notification. | Voté APN 16/11/2026 et Conseil de la nation 03/12/2026 ; publication JO à confirmer |

**Pas encore publié :** l'arrêté (modalités + modèle d'engagement). La loi **ne définit pas** « inaltérabilité ».
Faute de définition algérienne, ce rapport prend comme repère la pratique française (NF525 / BOI-TVA-DECLA-30-10-30) :
une donnée de vente validée ne peut plus être modifiée ni supprimée ; toute correction passe par une écriture
de correction tracée ; les données sont sécurisées (contrôle d'intégrité), conservées et archivées, et une
clôture périodique fige les cumuls.

Qui est concerné chez nos clients : un grossiste assujetti à la TVA qui fait des **BL / ventes comptoir sans facture**
dans Debvora (cas très fréquent). C'est **le client** qui paie l'amende ; c'est **Debvora (éditeur)** qui signe l'engagement.

## 2. Ce que Debvora fait déjà bien

| Exigence | Où dans le code | Verdict |
|---|---|---|
| Numérotation séquentielle sans trou, par type / an / société (`BL-2026-000001`, `FAC-`, `AV-`, `VER-`) | `apps/api/src/documents/document-numbering.service.ts` (`SELECT … FOR UPDATE`, numéro attribué **à la validation**, année d'Alger de l'heure serveur) | OK |
| Pas de suppression de vente / versement | Aucun `@Delete` ni `delete` sur `sales`, `sale_lines` validées, `sale_returns`, `payments` | OK |
| Pas de modification d'une vente validée par l'API | `PUT /sales/:id` refuse si `status ≠ DRAFT` (`sales.service.ts:164`) | OK |
| Annulation tracée avec contre-écritures | `POST /sales/:id/cancel` (`sale-workflow.service.ts:473`) : motif obligatoire, permission `SALE_CANCEL`, mouvements de stock inverses, écritures `REVERSAL` au compte client, annulation des versements, mouvements de caisse inverses, journal d'audit | OK sur le principe |
| Retour = avoir numéroté | `POST /sales/:id/returns` → `AV-AAAA-n`, au prix figé | OK |
| Lignes figées (prix, TVA, désignation, unité) | `SaleLine` + `clientSnapshot` (règle 9 AGENTS.md) | OK |
| Grands livres en ajout seul (triggers PostgreSQL) | `stock_movements`, `client_ledger_entries`, `supplier_ledger_entries`, `cash_movements`, `payment_allocations`, `document_prints`, `audit_logs` : trigger `… _no_update_delete` qui lève une exception | OK |
| Journal d'audit (qui, quoi, quand, appareil, avant / après) | `AuditLog` + trigger append-only ; écran « Journal » | OK |
| Original / DUPLICATA à l'impression | `DocumentPrint` (append-only) ; un brouillon ne s'imprime pas (`printing.service.ts:149`) | OK |
| Comptes nominatifs, rôles, permissions | `auth/permissions.ts`, sessions par appareil | OK |
| Accès support Debvora en lecture seule | Impersonation `IMPERSONATION_READ_ONLY`, journalisée chez le client | OK |
| App mobile | En ligne d'abord, pas de base locale (`pubspec.yaml` sans sqflite / drift / hive) : rien de modifiable hors serveur | OK |

## 3. Écarts (gaps)

| # | Gravité | Écart | Preuve dans le code | Pourquoi ça compte |
|---|---|---|---|---|
| G1 | **Critique** | **Aucun scellement cryptographique** (pas de hash, pas de chaînage, pas de signature) des ventes, lignes, avoirs, versements. | `grep sha256` : seulement tokens, idempotence, paie. | Sans contrôle d'intégrité, on ne peut pas **prouver** qu'une vente n'a pas été changée. C'est le cœur de « inaltérabilité / sécurisation » dans toutes les normes connues. |
| G2 | **Critique** | Les tables de documents **ne sont pas protégées en base** : `sales`, `sale_lines`, `sale_returns`, `sale_return_lines`, `payments` n'ont pas de trigger ; le rôle `erp_app` a `UPDATE, DELETE` sur toutes les tables (`…_row_level_security/migration.sql:244`). | Seuls les grands livres ont un trigger. | Un bug, un script de backfill (ex. `treasury-backfill.service.ts:161`, `unit-backfill.service.ts:111` qui font `UPDATE payments`) ou une personne avec accès SQL peut changer un total ou une ligne validée sans trace. |
| G3 | **Haute** | **Date du document libre** (antidatage / postdatage) : `documentDate` accepte n'importe quelle date `AAAA-MM-JJ` (brouillon, vente rapide, facture depuis BL). | `packages/shared/src/schemas/sales.ts:52,121` ; `sales.service.ts:121,209` ; `sale-workflow.service.ts:940`. | On peut créer aujourd'hui une vente datée de l'an dernier ; le numéro (année serveur) et la date imprimée ne concordent plus. |
| G4 | **Haute** | **Pas de clôture** (journalière / mensuelle / annuelle) : une vente validée peut être annulée des mois plus tard, et elle **disparaît du CA de sa période** (les rapports ne comptent que `status = 'VALIDATED'`, `reports-sql.ts:55`). Même chose pour un versement (`payments.service.ts:331`, sans limite de date avec `PAYMENT_CANCEL`). | `sale-workflow.service.ts:473-590` : aucune règle de date. | Le CA d'un mois déjà déclaré (G50) peut changer après coup. Une norme d'inaltérabilité exige des cumuls de période figés et des corrections datées du jour. |
| G5 | **Haute** | L'annulation **modifie le document d'origine** (statut → `CANCELLED`) au lieu de créer un **document d'annulation numéroté**. | `sale-workflow.service.ts:567`. | Les contre-écritures existent (stock, compte, caisse) mais il n'y a pas de pièce « ANN- / AV- » datée du jour qui reprend les montants en négatif. |
| G6 | **Haute** | **Conservation et archivage** : sauvegardes gardées **30 jours** (`BACKUP_RETAIN_FULL=30`, `infra/postgres/scripts/backup-loop.sh`) ; **pas d'export fiscal** (phase 43 non construite) ; rien de prévu quand un client résilie. | `infra/deploy/env.example:89`. | La loi demande de garder les données lisibles **jusqu'à la fin de la 6e année** (et le code de commerce 10 ans pour les pièces). Le client doit pouvoir remettre une copie au contrôleur. |
| G7 | Moyenne | **Pas de dossier technique** (description des traitements, schéma des données, règles de numérotation, procédure d'annulation, procédure de vérification). | Aucun `docs/fiscal/`. | L'art. 51 sexies et l'art. 20 ter obligent l'éditeur à fournir documentation et traitements sur demande. |
| G8 | Moyenne | Le **journal d'audit n'est pas chaîné** : le trigger empêche UPDATE / DELETE, mais un propriétaire de la base peut le désactiver (`ALTER TABLE … DISABLE TRIGGER`) sans laisser de trace. | `20261018120000_init/migration.sql:173`. | Même raison que G1, pour la piste d'audit. |
| G9 | Basse | Champs modifiables après validation : `sellerId` + équipe (`PATCH /sales/:id/seller`), `collectedBy` (`PATCH /payments/:id/collector`), `invoiceId` (regroupement BL → facture). | `sales.service.ts:307`, `payments.service.ts:473`, `sale-workflow.service.ts:1006`. | Pas fiscal (pas de montant ni de date), audité. À **exclure du périmètre scellé** et à lister dans le dossier technique. |
| G10 | Basse | Pas de **version identifiée** du logiciel visible dans l'app / sur les documents. | — | L'engagement porte sur « Debvora version X » ; il faut pouvoir dire quelle version a produit quel document. |

## 4. Plan de mise en conformité (proposition, à valider par islam)

Ordre conseillé (≈ 4 PR, toutes **expand only**, aucune donnée effacée) :

**PR F1 — Verrouillage en base (G2, G9)**
- Trigger `sales_frozen_after_validation` : une fois `status = VALIDATED`, seules ces colonnes peuvent changer : `status → CANCELLED` + `cancelReason/cancelledAt/cancelledBy`, `invoiceId`, `sellerId` + colonnes d'équipe, `version`, `updatedAt`. Tout le reste → exception.
- Triggers no-update / no-delete sur `sale_lines` d'une vente validée, `sale_returns`, `sale_return_lines` ; sur `payments` seules les colonnes d'annulation / impayé / collecteur.
- Revue des scripts de backfill qui écrivent sur `payments` (les garder possibles seulement sur les colonnes autorisées).
- Tests d'intégration : un `UPDATE sales SET "totalTtc"…` sur une vente validée échoue.

**PR F2 — Date et numéro (G3, G10)**
- `documentDate` imposée = jour d'Alger à la validation (serveur). Option : antidatage de **N jours max** (réglage société, défaut 0) avec motif obligatoire, audité, et une mention sur le document. **Choix à faire par islam.**
- Afficher la version du logiciel (tag git / semver) dans Paramètres et l'enregistrer sur chaque document validé (`softwareVersion`).

**PR F3 — Journal fiscal chaîné + clôtures (G1, G4, G5, G8)**
- Nouvelle table append-only `fiscal_journal` : `tenantId, seq (par société), kind (SALE_VALIDATED / SALE_CANCELLED / RETURN / PAYMENT / PAYMENT_CANCELLED / CLOSING), docId, number, documentDate, totals HT/TVA/TTC/timbre, createdAt, softwareVersion, prevHash, hash = SHA-256(prevHash ‖ données canoniques)`. Écrit **dans la même transaction** que l'opération.
- Annulation : ligne `SALE_CANCELLED` datée du jour, montants en négatif, référence à l'original (le document d'origine reste lisible tel quel). Option : vrai document numéroté `ANN-AAAA-n` imprimable. **Choix à faire.**
- Clôtures automatiques journalière / mensuelle / annuelle (cumuls CA HT, TVA, TTC, annulations, avoirs, versements, avec hash). Une annulation après clôture n'affecte **que** la période en cours ; les rapports « fiscaux » lisent les cumuls clôturés.
- Commande `pnpm fiscal:verify` + écran « Intégrité des données » (propriétaire) qui recalcule la chaîne et signale toute rupture. Signature de la clôture annuelle avec une clé de l'éditeur (optionnel, renforce la preuve).

**PR F4 — Conservation, export, documentation (G6, G7)**
- Export fiscal (propriétaire) : journal des ventes, lignes, avoirs, annulations, versements, journal fiscal + hash, journal d'audit, en CSV + un fichier de description ; par période. Peut réutiliser la phase 43 (export).
- Archive annuelle scellée (ZIP + hash) poussée sur R2 avec **verrouillage d'objet / rétention 10 ans** ; politique écrite : les données d'une société qui résilie sont gardées jusqu'à la fin de la 6e année (10 ans recommandé), accessibles en lecture / export.
- `docs/fiscal/dossier-technique.md` : architecture, schéma, numérotation, annulation, clôtures, chaînage, vérification, sauvegardes, accès, versions. C'est la pièce à remettre à la DGI sur demande.

**Hors code**
- Attendre l'arrêté (modèle officiel d'engagement) et adapter le brouillon.
- Se renseigner sur les organismes habilités pour un **certificat** (rassurant pour les grandes sociétés, qui sont notre cible).
- Faire relire l'engagement par un avocat + un commissaire aux comptes ; prévoir une clause dans les CGU (l'engagement couvre l'usage normal du logiciel, pas les données saisies faux par le client).

## 5. Décisions pour islam

1. Antidatage : interdit total (date = jour de validation), ou autorisé N jours avec motif ?
2. Annulation : garder le flag + ligne de journal fiscal négative, ou créer un vrai document `ANN-` imprimable ?
3. Annulation d'une vente validée : permise à tout moment (effet sur la période en cours), ou seulement le jour même et ensuite **avoir** obligatoire ?
4. Durée de conservation des données d'une société qui part : 6 ans (minimum légal) ou 10 ans ?
5. Signer un engagement seulement **après** F1-F3 en production (recommandé), ou un engagement daté avec plan de mise en conformité ?

## Sources
- upgrowth.dz, « Loi de finances 2026 : articles clés » : https://www.upgrowth.dz/loi-de-finances-2026-articles-cles-algerie
- Sindan Solutions, « Ce que la loi exige des logiciels de caisse et de comptabilité au 1er janvier 2027 » : https://sindansolutions.com/blog/logiciel-caisse-comptabilite-engagement-editeur-2027/
- Sindan Solutions, « Le projet de loi de finances 2027 prévoit 500 000 DA d'amende par logiciel de caisse » : https://sindansolutions.com/blog/amende-500000-da-logiciel-caisse-loi-finances-2027/
- CIRTASOFT, « Certification des logiciels de caisse en Algérie » : https://www.cirtasoft.com/certification-des-logiciels-de-caisse-en-algerie-contexte-et-obligations-a-partir-de-2027
- Repère français (pratique NF525) : https://www.economie.gouv.fr/entreprises/certification-logiciel-caisse
