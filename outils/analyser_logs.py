#!/usr/bin/env python3
"""
EducMaths — script d'analyse du journal des logs du serveur local.

Lit et analyse le fichier de log conservé (data/serveur.log par défaut)
pour afficher :
- La période d'activité couverte et le nombre total d'événements
- Les codes de statut HTTP (200, 204, 404, 500...)
- Les adresses IP et appareils connectés (PC local, mobile sur le réseau)
- Les pages, cours et supports les plus consultés
- Les opérations effectuées sur les notes de cours (création, modification, suppression)
- Les avertissements et erreurs éventuels avec horodatage

Usage :
    python3 outils/analyser_logs.py
    python3 outils/analyser_logs.py --file data/serveur.log
"""
import argparse
import os
import sys

# Assure l'accès au module serveur.py
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# pyrefly: ignore [missing-import]
import serveur


def main():
    parser = argparse.ArgumentParser(
        description="EducMaths — analyse et statistiques du fichier de logs du serveur local."
    )
    parser.add_argument(
        "--file", "-f",
        default=serveur.LOG_PATH,
        help=f"Chemin du fichier de logs à analyser (défaut : {serveur.LOG_PATH})"
    )
    args = parser.parse_args()
    return serveur.analyser_logs(args.file)


if __name__ == "__main__":
    sys.exit(main())
