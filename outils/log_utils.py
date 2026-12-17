#!/usr/bin/env python3
"""
EducMaths — configuration de la journalisation (console + fichier rotatif)
et analyse du journal data/serveur.log.
"""
import collections
import logging
from logging.handlers import RotatingFileHandler
import os
import re
import sys


def setup_logging(logger, log_path, verbose=False):
    """Configure la double sortie de logs : console (terminal) + fichier conservé."""
    os.makedirs(os.path.dirname(os.path.abspath(log_path)), exist_ok=True)
    logger.setLevel(logging.DEBUG)

    for handler in list(logger.handlers):
        logger.removeHandler(handler)

    file_formatter = logging.Formatter(
        "%(asctime)s [%(levelname)-7s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    file_handler = RotatingFileHandler(
        log_path, maxBytes=5 * 1024 * 1024, backupCount=5, encoding="utf-8"
    )
    file_handler.setLevel(logging.DEBUG)
    file_handler.setFormatter(file_formatter)
    logger.addHandler(file_handler)

    console_formatter = logging.Formatter(
        "[%(asctime)s] %(message)s",
        datefmt="%H:%M:%S",
    )
    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setLevel(logging.DEBUG if verbose else logging.INFO)
    console_handler.setFormatter(console_formatter)
    logger.addHandler(console_handler)

    def handle_exception(exc_type, exc_value, exc_traceback):
        if issubclass(exc_type, KeyboardInterrupt):
            sys.__excepthook__(exc_type, exc_value, exc_traceback)
            return
        logger.critical("Exception non interceptée :", exc_info=(exc_type, exc_value, exc_traceback))

    sys.excepthook = handle_exception
    return logger


def analyser_logs(log_path):
    """Analyse le fichier de log et affiche un rapport complet et structuré."""
    if not os.path.exists(log_path):
        print(f"⚠️ Fichier de logs introuvable : {log_path}")
        print("Lance d'abord le serveur (python3 outils/serveur.py) pour générer des logs.")
        return 1

    file_size = os.path.getsize(log_path)
    size_str = f"{file_size / 1024:.1f} Ko" if file_size < 1024 * 1024 else f"{file_size / (1024 * 1024):.1f} Mo"

    total_lines = 0
    level_counts = collections.Counter()
    http_methods = collections.Counter()
    status_counts = collections.Counter()
    ip_counts = collections.Counter()
    top_paths = collections.Counter()
    notes_actions = collections.Counter()
    notes_distinctes = set()
    errors = []
    first_time = None
    last_time = None

    log_line_pattern = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) \[(\w+)\s*\] (.*)$")
    req_pattern = re.compile(r"^([\d\.]+|localhost|[a-f0-9:]+) - \"([A-Z]+)\s+([^\s\"]+)\s+HTTP/[\d\.]+\"\s+(\d{3})")
    note_pattern = re.compile(r"Note (enregistrée|supprimée|renommée) : (.+)$")

    with open(log_path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            total_lines += 1
            m = log_line_pattern.match(line)
            if not m:
                continue
            ts, level, rest = m.group(1), m.group(2).upper(), m.group(3)
            if first_time is None:
                first_time = ts
            last_time = ts
            level_counts[level] += 1

            rm = req_pattern.search(rest)
            if rm:
                ip, method, path, status = rm.group(1), rm.group(2), rm.group(3), int(rm.group(4))
                ip_counts[ip] += 1
                http_methods[method] += 1
                status_counts[status] += 1
                clean_path = path.split("?")[0]
                top_paths[clean_path] += 1

            nm = note_pattern.search(rest)
            if nm:
                action, detail = nm.group(1), nm.group(2)
                notes_actions[action] += 1
                if action == "enregistrée":
                    notes_distinctes.add(re.sub(r"\s\(\d+ octets\)$", "", detail).strip())
                elif action == "renommée" and "->" in detail:
                    notes_distinctes.add(detail.split("->")[-1].strip())

            if level in ("WARNING", "ERROR", "CRITICAL") or (rm and int(rm.group(4)) >= 400):
                errors.append(f"[{ts}] [{level}] {rest.strip()}")

    print("=" * 64)
    print("EducMaths — Rapport d'analyse du journal des logs")
    print("=" * 64)
    print(f"Fichier  : {log_path} ({size_str}, {total_lines} lignes)")
    if first_time:
        print(f"Période  : du {first_time} au {last_time}")
    print()

    print("📊 Répartition des événements :")
    for lvl in ["INFO", "DEBUG", "WARNING", "ERROR", "CRITICAL"]:
        if level_counts[lvl]:
            print(f"  • {lvl:<9} : {level_counts[lvl]:>5}")

    total_reqs = sum(http_methods.values())
    print()
    print(f"🌐 Requêtes HTTP ({total_reqs} au total) :")
    if status_counts:
        print("  Codes de statut :")
        status_names = {
            200: "OK", 204: "No Content", 304: "Not Modified",
            400: "Bad Request", 404: "Not Found", 500: "Internal Error",
        }
        for st, count in sorted(status_counts.items()):
            desc = status_names.get(st, "")
            print(f"    - {st} ({desc:<12}) : {count:>5}")

    if ip_counts:
        print("  Clients connectés (adresses IP) :")
        for ip, count in ip_counts.most_common(5):
            kind = "(PC local)" if ip in ("127.0.0.1", "localhost", "::1") else "(Réseau externe)"
            print(f"    - {ip:<16} {kind:<16} : {count:>5} requêtes")

    if top_paths:
        print()
        print("📄 Ressources les plus sollicitées :")
        for p, count in top_paths.most_common(8):
            print(f"  • {p:<36} : {count:>4} fois")

    if notes_actions:
        print()
        print("📝 Activité sur les notes de cours :")
        if "enregistrée" in notes_actions:
            print(f"  • Notes réelles (fichiers distincts) : {len(notes_distinctes):>4}")
            print(f"  • Écritures enregistrées (dont auto-sauvegarde) : {notes_actions['enregistrée']:>4}")
        for act, count in notes_actions.items():
            if act == "enregistrée":
                continue
            print(f"  • Notes {act:<12} : {count:>4}")

    if errors:
        print()
        print(f"⚠️ Avertissements / Erreurs ({len(errors)} au total, 5 plus récentes) :")
        for err in errors[-5:]:
            print(f"  • {err}")
    else:
        print()
        print("✅ Aucune erreur enregistrée dans le journal.")

    print("=" * 64)
    return 0
