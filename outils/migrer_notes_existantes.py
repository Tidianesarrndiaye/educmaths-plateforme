#!/usr/bin/env python3
"""
EducMaths — migration ponctuelle : convertit les notes de cours existantes
(stockées dans progress.content.text, dans data/state.json) en vrais fichiers
.md sous data/notes/<slug>/<courseId>/Notes.md.

À exécuter une seule fois après la mise à jour vers le système de notes en
fichiers (voir outils/serveur.py, endpoints /api/notes*). N'écrase jamais un
fichier déjà présent : si data/notes/<slug>/<courseId>/Notes.md existe déjà,
ce cours est ignoré (idempotent — on peut relancer le script sans risque).

Usage :
    python3 outils/migrer_notes_existantes.py
"""
import json
import os

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
STATE_PATH = os.path.join(REPO_ROOT, "data", "state.json")
NOTES_DIR = os.path.join(REPO_ROOT, "data", "notes")


def main():
    if not os.path.exists(STATE_PATH):
        print(f"Aucun {STATE_PATH} trouvé — rien à migrer.")
        return

    with open(STATE_PATH, "r", encoding="utf-8") as f:
        state = json.load(f)

    progress_list = state.get("stores", {}).get("progress", [])
    created, skipped, empty = 0, 0, 0

    for prog in progress_list:
        key = prog.get("key", "")
        if "::" not in key:
            continue
        slug, course_id = key.split("::", 1)
        text = (prog.get("content") or {}).get("text") or ""
        if not text.strip():
            empty += 1
            continue

        dir_path = os.path.join(NOTES_DIR, slug, course_id)
        note_path = os.path.join(dir_path, "Notes.md")
        if os.path.exists(note_path):
            skipped += 1
            continue

        os.makedirs(dir_path, exist_ok=True)
        with open(note_path, "w", encoding="utf-8") as f:
            f.write(text)
        created += 1
        print(f"Créé : data/notes/{slug}/{course_id}/Notes.md")

    print(f"\nTerminé — {created} note(s) créée(s), {skipped} déjà existante(s), {empty} cours sans note.")


if __name__ == "__main__":
    main()
