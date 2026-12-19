# BROUILLON — À FAIRE RELIRE PAR UN AVOCAT AVANT TOUTE SIGNATURE

> **Statut : projet de travail, sans valeur juridique.**
> - Le modèle officiel doit être fixé par arrêté du ministre des Finances (art. 20 ter CPF), **non publié au 18/12/2026**. Ce texte devra être remplacé ou adapté dès sa publication.
> - Les engagements des points 3 à 6 décrivent l'état **visé après** la mise en conformité (PR F1 à F4 du rapport `audit-inalterabilite-2027.md`). **Ne pas signer tant que ces fonctions ne sont pas en production** : un engagement qui affirme une fonction absente engage la responsabilité de l'éditeur.
> - Les champs entre crochets sont à compléter.

---

## ENGAGEMENT DE L'ÉDITEUR DE LOGICIEL

**relatif aux conditions d'inaltérabilité, de sécurisation, de conservation et d'archivage des données**
(article 51 bis du code des taxes sur le chiffre d'affaires et article 20 ter du code des procédures fiscales, tels qu'issus de la loi n° 25-17 du [date] portant loi de finances pour 2026)

### 1. L'éditeur

Je soussigné(e), [Nom, prénom], agissant en qualité de [gérant / représentant légal] de :

- Raison sociale : [………]
- Forme juridique : [………]
- Siège social : [adresse complète]
- N° RC : [………] — NIF : [………] — NIS : [………] — Article d'imposition : [………]
- Ci-après « l'Éditeur »,

éditeur du logiciel désigné ci-dessous.

### 2. Le logiciel

- Nom commercial : **Debvora** (logiciel de gestion commerciale en mode SaaS : ventes, bons de livraison, factures, avoirs, encaissements, stocks), comprenant l'application web et l'application mobile Debvora.
- Version majeure couverte : **[X.Y]** et ses versions mineures ultérieures ne modifiant pas les fonctions décrites au présent engagement. Le numéro de version est affiché dans le logiciel et enregistré sur chaque document validé.
- Mode de fourniture : logiciel hébergé par l'Éditeur sur des serveurs [situés en …… / hébergeur ……], accessible par internet. Le client utilisateur n'a pas accès à la base de données ni au code source.

### 3. Inaltérabilité

L'Éditeur atteste que, dans la version désignée :

a) Toute opération de vente (bon de livraison, vente comptoir, facture), tout avoir et tout encaissement reçoit, au moment de sa **validation**, un numéro unique, **séquentiel et continu**, par société, par type de document et par année, sans possibilité de rupture ni de réutilisation.

b) Une opération validée **ne peut être ni modifiée ni supprimée** par aucune fonction du logiciel : montants, quantités, prix, taux de TVA, timbre, date et numéro sont figés. Cette interdiction est appliquée par l'application **et** par des règles de la base de données.

c) La date d'une opération est la date du serveur au moment de sa validation (fuseau Africa/Algiers) [variante à décider : « ou une date antérieure d'au plus N jours, saisie avec un motif enregistré et mentionné sur le document »].

d) Toute correction se fait **uniquement par une opération nouvelle** (annulation ou avoir), elle-même numérotée, datée du jour, motivée, attribuée à l'utilisateur qui l'a faite, et qui laisse l'opération d'origine intacte et consultable.

e) Les seules informations modifiables après validation, sans incidence sur les montants ni les dates, sont : l'affectation du vendeur ou de l'encaisseur et le rattachement d'un bon de livraison à une facture. Chaque changement est enregistré dans le journal d'audit.

### 4. Sécurisation

a) Chaque opération validée est inscrite dans un **journal fiscal** chaîné : chaque enregistrement contient l'empreinte numérique (SHA-256) de l'enregistrement précédent, de sorte que toute modification ou suppression ultérieure est détectable.

b) Des **clôtures** journalières, mensuelles et annuelles calculent et figent les cumuls de la période (chiffre d'affaires HT, TVA, TTC, timbre, annulations, avoirs, encaissements) et sont elles-mêmes scellées. Une opération postérieure à une clôture ne modifie pas les cumuls clôturés.

c) Le logiciel dispose d'une fonction de **vérification de l'intégrité** du journal fiscal, utilisable par le client et par l'Éditeur à la demande de l'administration fiscale.

d) Chaque utilisateur dispose d'un accès personnel (identifiant et mot de passe) ; ses droits sont limités par rôle ; toute opération enregistre l'auteur, la date, l'heure et l'appareil dans un **journal d'audit** qui ne peut être ni modifié ni supprimé. Les accès du support de l'Éditeur aux données du client sont en lecture seule et journalisés.

### 5. Conservation

Les données de toutes les opérations, le journal fiscal, les clôtures et le journal d'audit sont conservés sous forme informatique **au moins jusqu'à la fin de la sixième année** suivant celle à laquelle ils se rapportent [ou : dix ans], y compris après la fin de l'abonnement du client. Les données font l'objet de sauvegardes quotidiennes chiffrées hors du serveur principal.

### 6. Archivage et accès de l'administration

a) Le logiciel produit, au moins une fois par an, une **archive** de l'exercice (opérations, lignes, avoirs, annulations, encaissements, journal fiscal, clôtures, journal d'audit), dans un format ouvert et lisible (CSV avec description des champs), accompagnée de son empreinte numérique, et conservée sur un stockage protégé contre la suppression.

b) Le client peut à tout moment **exporter** ces données pour les remettre à l'administration fiscale lors d'un contrôle.

c) Conformément à l'article 51 sexies du code des procédures fiscales, l'Éditeur s'engage à présenter à l'administration fiscale, sur demande, les données, traitements et la **documentation technique** du logiciel (description des traitements, structure des données, règles de numérotation, de correction, de clôture et de vérification), [ainsi que les codes sources, dans des conditions préservant leur confidentialité — formulation à valider par l'avocat].

### 7. Limites de l'engagement

Le présent engagement porte sur le logiciel tel qu'il est fourni et hébergé par l'Éditeur. Il ne couvre pas :
- l'exactitude des informations saisies par le client et ses utilisateurs ;
- les opérations enregistrées hors du logiciel ;
- l'usage d'une version, d'un hébergement ou d'une copie non fournis par l'Éditeur.

L'Éditeur s'engage à informer ses clients de toute version modifiant les fonctions décrites ci-dessus et à mettre à jour le présent engagement en conséquence, notamment après publication de l'arrêté prévu à l'article 20 ter du code des procédures fiscales.

### 8. Remise

Un exemplaire du présent engagement est remis à chaque client utilisateur, qui le présente à l'administration fiscale à première demande.

Fait à [ville], le [date]

Pour l'Éditeur, [Nom, qualité]
Signature et cachet

---

**Annexe (à joindre)** : fiche d'identification du client utilisateur (raison sociale, NIF, n° d'abonnement Debvora, date de début d'utilisation, version en service).
