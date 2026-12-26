#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Vérification d'un export fiscal Debvora.

Usage : python3 verify-export.py <dossier de l'export décompressé>

Aucune bibliothèque à installer (Python 3.9 ou plus récent), aucun accès au réseau, et
seuls les fichiers du dossier donné sont lus. Le script est indépendant du logiciel : il
applique les règles écrites dans LISEZMOI.txt et dans le dossier technique.

Contrôles, dans cet ordre (le script s'arrête à la première rupture) :
  1. empreintes.sha256 : chaque fichier de l'export est présent et intact ;
  2. chaînes du journal fiscal (journal_fiscal.csv, avec raccords.csv) ;
  3. chaîne des clôtures (clotures.csv, avec raccords.csv) ;
  4. totaux des clôtures comparés au journal, et suite du grand total.

Code de sortie : 0 (OK), 1 (rupture), 2 (mauvais usage ou dossier illisible).
"""

import csv
import datetime
import hashlib
import json
import os
import re
import sys
from decimal import ROUND_HALF_UP, Decimal

# The JSON cells (closing content, audit values) can be long.
csv.field_size_limit(min(sys.maxsize, 2 ** 31 - 1))

CHECKSUMS = "empreintes.sha256"
JOURNAL = "journal_fiscal.csv"
CLOSINGS = "clotures.csv"
LINKS = "raccords.csv"
CLOSING_CHAIN = "CLOTURES"
EXPORT_FILES = (
    "ventes.csv",
    "lignes_ventes.csv",
    "avoirs.csv",
    "lignes_avoirs.csv",
    "annulations.csv",
    "versements.csv",
    JOURNAL,
    CLOSINGS,
    "journal_audit.csv",
    LINKS,
    "LISEZMOI.txt",
)
GENESIS = "0" * 64

# The 19 columns of the canonical string of a journal line, in order.
JOURNAL_FIELDS = (
    "tenantId", "docType", "year", "seq", "kind", "refId", "number", "documentDate",
    "businessDay", "clientId", "totalHt", "totalTva", "totalTtc", "timbre", "amount",
    "paymentMode", "groupedFromBls", "softwareVersion", "createdAt",
)
CLOSING_FIELDS = ("tenantId", "seq", "period", "periodStart", "periodEnd", "createdAt", "contenu")
PERIOD_NAMES = {"DAY": "jour", "MONTH": "mois", "YEAR": "année"}
FIGURES = ("ht", "tva", "ttc", "timbre")


class Break(Exception):
    """The first thing that does not hold."""

    def __init__(self, control, file, expected, found, chain=None, seq=None):
        Exception.__init__(self, control)
        self.control = control
        self.file = file
        self.chain = chain
        self.seq = seq
        self.expected = expected
        self.found = found


class Unreadable(Exception):
    """The folder or one of its files cannot be read."""


def clean(value):
    """A value from a damaged file must not drive the terminal, nor fill it."""
    text = "".join(c if c.isprintable() else repr(c)[1:-1] for c in str(value))
    return text if len(text) <= 300 else text[:300] + "..."


def say(line):
    print(line)


# 1. Files


def file_sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        while True:
            chunk = handle.read(1 << 20)
            if not chunk:
                return digest.hexdigest()
            digest.update(chunk)


def is_plain_file(path):
    return os.path.isfile(path) and not os.path.islink(path)


def check_files(folder):
    present = sorted(os.listdir(folder))
    path = os.path.join(folder, CHECKSUMS)
    if not is_plain_file(path):
        raise Break("liste des empreintes", CHECKSUMS, "fichier présent", "absent")
    listed = {}
    with open(path, "rb") as handle:
        lines = handle.read().decode("utf-8", "replace").split("\n")
    for number, line in enumerate(lines, 1):
        line = line.rstrip("\r")
        if not line:
            continue
        match = re.match(r"^([0-9a-f]{64}) [ *](.+)$", line)
        if not match:
            raise Break("liste des empreintes", CHECKSUMS,
                        "<64 caractères hexadécimaux>  <fichier>",
                        "ligne %d : %s" % (number, line))
        expected, name = match.group(1), match.group(2)
        # Never leave the folder.
        if name in (".", "..") or "/" in name or "\\" in name or "\0" in name:
            raise Break("liste des empreintes", CHECKSUMS, "un nom de fichier du dossier", name)
        if name in listed:
            raise Break("liste des empreintes", CHECKSUMS, "un fichier cité une fois",
                        "%s cité deux fois" % name)
        listed[name] = expected

    for name, expected in listed.items():
        target = os.path.join(folder, name)
        if not is_plain_file(target):
            raise Break("empreinte des fichiers", name, "fichier présent", "absent")
        found = file_sha256(target)
        if found != expected:
            raise Break("empreinte des fichiers", name, expected, found)
    for name in EXPORT_FILES:
        if name not in listed:
            raise Break("liste des empreintes", name, "fichier cité dans " + CHECKSUMS,
                        "non cité")
    say("1. Empreintes des fichiers : %d fichier(s) conforme(s)." % len(listed))
    for name in present:
        if name != CHECKSUMS and (name not in listed or name not in EXPORT_FILES):
            say("   AVERTISSEMENT : fichier qui ne fait pas partie de l'export : %s" % clean(name))


# CSV


def plain(cell):
    """Removes the apostrophe put before a text cell a spreadsheet would run."""
    if len(cell) > 1 and cell[0] == "'" and cell[1] in "=+-@\t\r":
        return cell[1:]
    return cell


def read_csv(folder, name, required):
    rows = []
    with open(os.path.join(folder, name), "r", encoding="utf-8-sig", newline="") as handle:
        try:
            reader = csv.reader(handle, delimiter=";", quotechar='"', strict=True)
            header = next(reader, None)
            if header is None:
                raise Break("lecture du fichier", name, "une ligne de titres", "fichier vide")
            for column in required:
                if column not in header:
                    raise Break("lecture du fichier", name, "colonne " + column, "absente")
            for cells in reader:
                if len(cells) != len(header):
                    raise Break("lecture du fichier", name, "%d colonnes" % len(header),
                                "%d colonnes, ligne %d" % (len(cells), reader.line_num))
                rows.append(dict(zip(header, [plain(c) for c in cells])))
        except (csv.Error, UnicodeDecodeError) as error:
            raise Break("lecture du fichier", name, "un CSV UTF-8 lisible", str(error))
    return rows


def number_of(text, name, column):
    if not re.match(r"^[0-9]{1,12}$", text):
        raise Break("lecture du fichier", name, "un entier dans " + column, text)
    return int(text)


def day_of(text, name, column):
    try:
        if not re.match(r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", text):
            raise ValueError(text)
        return datetime.date(int(text[:4]), int(text[5:7]), int(text[8:]))
    except ValueError:
        raise Break("lecture du fichier", name, "une date AAAA-MM-JJ dans " + column, text)


def sha_of(prev_hash, values):
    return hashlib.sha256((prev_hash + "|" + "|".join(values)).encode("utf-8")).hexdigest()


# 2 and 3. Chains


def add_link(chain, seq, entry, name):
    if seq in chain["lines"]:
        raise Break("doublon de seq", entry["file"], "un seul seq par chaîne",
                    "seq %d déjà lu dans %s" % (seq, chain["lines"][seq]["file"]),
                    name, seq)
    chain["lines"][seq] = entry


def add_raccords(chains, links, wanted):
    """Puts the raccords of the chains `wanted` accepts into them. Returns how many."""
    count = 0
    for row in links:
        name = row["chaine"]
        if not wanted(name):
            continue
        seq = number_of(row["seq"], LINKS, "seq")
        chain = chains.get(name)
        exported = chain["exported"] if chain else []
        # The export only writes raccords between its first and last line of a chain.
        if not exported or not min(exported) < seq < max(exported):
            raise Break("raccord hors des lignes exportées", LINKS,
                        "un seq entre la première et la dernière ligne exportées",
                        "seq %d" % seq, name, seq)
        add_link(chain, seq, {"file": LINKS, "prevHash": row["prevHash"], "hash": row["hash"]},
                 name)
        count += 1
    return count


def follow(chains):
    """Walks every chain by seq. Returns the lines that start a chain after its seq 1."""
    anchors = []
    for name in sorted(chains):
        lines = chains[name]["lines"]
        previous_seq = None
        previous_hash = None
        for seq in sorted(lines):
            line = lines[seq]
            if previous_seq is None:
                if seq < 1:
                    raise Break("numérotation de la chaîne", line["file"], "seq 1 ou plus",
                                "seq %d" % seq, name, seq)
                if seq == 1 and line["prevHash"] != GENESIS:
                    raise Break("début de la chaîne", line["file"], GENESIS, line["prevHash"],
                                name, seq)
                if seq > 1:
                    anchors.append((name, seq, line["prevHash"]))
            else:
                if seq != previous_seq + 1:
                    raise Break("trou dans la chaîne", line["file"],
                                "seq %d (dans le fichier ou dans %s)" % (previous_seq + 1, LINKS),
                                "seq %d" % seq, name, previous_seq + 1)
                if line["prevHash"] != previous_hash:
                    raise Break("chaînage (prevHash)", line["file"], previous_hash,
                                line["prevHash"], name, seq)
            if "computed" in line and line["computed"] != line["hash"]:
                raise Break("empreinte de la ligne", line["file"], line["computed"],
                            line["hash"], name, seq)
            previous_seq = seq
            previous_hash = line["hash"]
    return anchors


def print_anchors(anchors):
    for name, seq, prev_hash in anchors:
        say("   Point de départ : chaîne %s, seq %d, prevHash %s"
            % (clean(name), seq, clean(prev_hash)))


def same_tenant(rows, name, tenants):
    for row in rows:
        tenants.add(row["tenantId"])
        if len(tenants) > 1:
            raise Break("entreprise", name, "une seule entreprise (tenantId)", row["tenantId"])


def check_journal(rows, links):
    chains = {}
    for row in rows:
        name = "%s-%s" % (row["docType"], row["year"])
        seq = number_of(row["seq"], JOURNAL, "seq")
        chain = chains.setdefault(name, {"lines": {}, "exported": []})
        chain["exported"].append(seq)
        add_link(chain, seq, {
            "file": JOURNAL,
            "prevHash": row["prevHash"],
            "hash": row["hash"],
            "computed": sha_of(row["prevHash"], [row[f] for f in JOURNAL_FIELDS]),
        }, name)
    count = add_raccords(chains, links, lambda name: name != CLOSING_CHAIN)
    anchors = follow(chains)
    say("2. Journal fiscal : %d ligne(s) recalculée(s), %d chaîne(s), %d raccord(s)."
        % (len(rows), len(chains), count))
    print_anchors(anchors)


def check_closing_chain(rows, links):
    chains = {}
    for row in rows:
        seq = number_of(row["seq"], CLOSINGS, "seq")
        chain = chains.setdefault(CLOSING_CHAIN, {"lines": {}, "exported": []})
        chain["exported"].append(seq)
        add_link(chain, seq, {
            "file": CLOSINGS,
            "prevHash": row["prevHash"],
            "hash": row["hash"],
            "computed": sha_of(row["prevHash"], [row[f] for f in CLOSING_FIELDS]),
        }, CLOSING_CHAIN)
    count = add_raccords(chains, links, lambda name: name == CLOSING_CHAIN)
    anchors = follow(chains)
    say("3. Chaîne des clôtures : %d clôture(s) recalculée(s), %d raccord(s)."
        % (len(rows), count))
    print_anchors(anchors)


# 4. Totals


def amount(text):
    if text == "":
        return Decimal(0)
    if not re.match(r"^-?[0-9]{1,18}(\.[0-9]{1,6})?$", text):
        raise Break("lecture du fichier", JOURNAL, "un montant", text)
    return Decimal(text)


def money(value):
    rounded = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return "0.00" if rounded == 0 else format(rounded, "f")


def zero_figures():
    return dict((key, Decimal(0)) for key in FIGURES)


def add_figures(total, line, sign=1):
    for key in FIGURES:
        total[key] += sign * line[key]


def written(count, sums, keys=FIGURES):
    result = {"count": count}
    for key in keys:
        result[key] = money(sums[key])
    return result


def closing_figures(lines):
    """The content a closing must have for these journal lines, and the net of the period."""
    totals = {"BL": [0, zero_figures()], "FAC": [0, zero_figures()]}
    cancelled = [0, zero_figures()]
    cancelled_payments = Decimal(0)
    returned = [0, zero_figures()]
    by_mode = {}
    net = zero_figures()
    for line in lines:
        kind = line["kind"]
        if kind == "SALE_VALIDATED":
            entry = totals.setdefault(line["docType"], [0, zero_figures()])
            entry[0] += 1
            add_figures(entry[1], line)
        elif kind == "CANCELLATION":
            cancelled[0] += 1
            add_figures(cancelled[1], line)
            cancelled_payments += line["amount"]
        elif kind == "RETURN":
            returned[0] += 1
            add_figures(returned[1], line)
        elif kind in ("PAYMENT", "PAYMENT_BOUNCED"):
            mode = line["mode"] or "NONE"
            by_mode[mode] = by_mode.get(mode, Decimal(0)) + line["amount"]
        # A facture made from BLs is left out of the grand total: its BLs are already in.
        if line["grouped"]:
            continue
        if kind in ("SALE_VALIDATED", "CANCELLATION"):
            add_figures(net, line)
        elif kind == "RETURN":
            for key in ("ht", "tva", "ttc"):
                net[key] -= line[key]

    cancellations_total = written(cancelled[0], cancelled[1])
    cancellations_total["amount"] = money(cancelled_payments)
    content = {
        "totals": dict((name, written(e[0], e[1])) for name, e in totals.items()),
        "cancellationsTotal": cancellations_total,
        "returnsTotal": written(returned[0], returned[1], ("ht", "tva", "ttc")),
        "paymentsByMode": dict((mode, money(v)) for mode, v in by_mode.items()),
    }
    return content, net


def first_difference(expected, found, path):
    if isinstance(expected, dict) and isinstance(found, dict):
        for key in sorted(set(expected) | set(found)):
            difference = first_difference(expected.get(key), found.get(key), path + "." + key)
            if difference:
                return difference
        return None
    if type(expected) is type(found) and expected == found:
        return None
    return path, expected, found


def journal_by_day(rows):
    days = {}
    for row in rows:
        day = day_of(row["documentDate"], JOURNAL, "documentDate")
        line = {
            "kind": row["kind"],
            "docType": row["docType"],
            "mode": row["paymentMode"],
            "grouped": row["groupedFromBls"] == "1",
            "amount": amount(row["amount"]),
            "ht": amount(row["totalHt"]),
            "tva": amount(row["totalTva"]),
            "ttc": amount(row["totalTtc"]),
            "timbre": amount(row["timbre"]),
        }
        days.setdefault(day, []).append(line)
    return days


def grand_total_of(content, seq):
    try:
        found = content["grandTotal"]
        return dict((key, amount(found[key])) for key in FIGURES)
    except (KeyError, TypeError):
        raise Break("grand total", CLOSINGS, "un grandTotal (ht, tva, ttc, timbre)",
                    "absent ou illisible", CLOSING_CHAIN, seq)


def check_totals(rows, journal_rows):
    days = journal_by_day(journal_rows)
    ordered_days = sorted(days)
    closings = []
    for row in rows:
        seq = int(row["seq"])
        start = day_of(row["periodStart"], CLOSINGS, "periodStart")
        end = day_of(row["periodEnd"], CLOSINGS, "periodEnd")
        try:
            content = json.loads(row["contenu"])
        except (ValueError, RecursionError):
            content = None
        if not isinstance(content, dict):
            raise Break("contenu de la clôture", CLOSINGS, "un objet JSON", row["contenu"],
                        CLOSING_CHAIN, seq)
        closings.append((row["period"], start, end, seq, content))

    previous = {}
    compared = 0
    first = []
    for period, start, end, seq, content in sorted(closings, key=lambda c: (c[0], c[1], c[3])):
        label = "%s %s du %s au %s" % (CLOSING_CHAIN, PERIOD_NAMES.get(period, period), start, end)
        lines = [line for day in ordered_days if start <= day <= end for line in days[day]]
        expected, net = closing_figures(lines)
        for key in ("totals", "cancellationsTotal", "returnsTotal", "paymentsByMode"):
            difference = first_difference(expected[key], content.get(key), key)
            if difference:
                path, wanted, found = difference
                raise Break("totaux de la clôture (%s)" % path, CLOSINGS, wanted, found,
                            label, seq)

        grand = grand_total_of(content, seq)
        before = previous.get(period)
        if before and before[0] + datetime.timedelta(days=1) == start:
            for key in FIGURES:
                wanted = before[1][key] + net[key]
                if wanted != grand[key]:
                    raise Break("grand total (%s)" % key, CLOSINGS, money(wanted),
                                money(grand[key]), label, seq)
            compared += 1
        else:
            first.append((period, start, seq))
        previous[period] = (end, grand)

    say("4. Totaux des clôtures : %d clôture(s) égale(s) au journal, "
        "%d grand(s) total(aux) comparé(s) au précédent." % (len(closings), compared))
    return first


def verify(folder):
    check_files(folder)
    journal = read_csv(folder, JOURNAL, JOURNAL_FIELDS + ("prevHash", "hash"))
    closings = read_csv(folder, CLOSINGS, CLOSING_FIELDS + ("prevHash", "hash"))
    links = read_csv(folder, LINKS, ("chaine", "seq", "prevHash", "hash"))
    tenants = set()
    same_tenant(journal, JOURNAL, tenants)
    same_tenant(closings, CLOSINGS, tenants)
    check_journal(journal, links)
    check_closing_chain(closings, links)
    first = check_totals(closings, journal)

    say("Non vérifié par ce script :")
    say("  - les signatures des clôtures (commande openssl : voir LISEZMOI.txt) ;")
    say("  - le contenu des lignes de raccords.csv (hors période : seul leur chaînage est suivi) ;")
    for period, start, seq in first:
        say("  - le grand total de la première clôture de type %s (seq %d, début %s)."
            % (clean(PERIOD_NAMES.get(period, period)), seq, start))


def print_break(broken):
    say("RUPTURE")
    say("  contrôle : %s" % clean(broken.control))
    say("  fichier : %s" % clean(broken.file))
    if broken.chain is not None:
        say("  chaîne : %s" % clean(broken.chain))
    if broken.seq is not None:
        say("  seq : %d" % broken.seq)
    say("  attendu : %s" % clean(broken.expected))
    say("  trouvé : %s" % clean(broken.found))


def main(argv):
    # A terminal or a pipe without UTF-8 must not stop the check.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    if len(argv) != 2:
        sys.stderr.write("Usage : python3 verify-export.py <dossier>\n")
        return 2
    folder = argv[1]
    try:
        if not os.path.isdir(folder):
            raise Unreadable("ce n'est pas un dossier")
        say("Vérification de l'export : %s" % clean(folder))
        verify(folder)
    except (OSError, Unreadable) as error:
        sys.stderr.write("Dossier illisible : %s\n" % clean(error))
        return 2
    except Break as broken:
        print_break(broken)
        return 1
    except Exception as error:  # A damaged file must never end in a traceback.
        print_break(Break("lecture de l'export", folder, "un export lisible",
                          "%s : %s" % (type(error).__name__, error)))
        return 1
    say("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
