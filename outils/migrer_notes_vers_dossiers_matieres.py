#!/usr/bin/env python3
"""
EducMaths — migration ponctuelle : déplace les notes de cours de leur ancien
emplacement (data/notes/<slug>/<courseId>/*.md) vers le dossier de la matière
concernée, sous S7-2026-2027/<dossier matière>/notes/<Titre du cours> — <Titre
de la note>.md — voir outils/serveur.py (resolve_course_notes_location) pour
la logique de résolution du dossier.

À exécuter une seule fois après la mise à jour du système de notes pour
qu'elles vivent dans le dossier de leur matière au lieu de data/. Idempotent :
si data/notes/ n'existe pas (déjà migré), ne fait rien. Supprime data/notes/
une fois toutes les notes déplacées avec succès.

Usage :
    python3 outils/migrer_notes_vers_dossiers_matieres.py
"""
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import serveur  # noqa: E402 (import après sys.path, nécessaire pour réutiliser sa logique)

OLD_NOTES_DIR = os.path.join(serveur.DATA_DIR, "notes")


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass  # ancienne version de Python sans reconfigure() : tant pis pour les accents dans la sortie

    if not os.path.isdir(OLD_NOTES_DIR):
        print(f"Aucun {OLD_NOTES_DIR} trouvé — rien à migrer.")
        return

    try:
        state = serveur.load_state()
    except ValueError as exc:
        print(f"Impossible de lire data/state.json : {exc}")
        return

    moved, failed = 0, 0
    for slug in sorted(os.listdir(OLD_NOTES_DIR)):
        slug_dir = os.path.join(OLD_NOTES_DIR, slug)
        if not os.path.isdir(slug_dir):
            continue
        try:
            _subject, folder = serveur.resolve_subject_folder(state, slug)
        except ValueError as exc:
            print(f"[ignoré] Matière {slug!r} : {exc}")
            failed += 1
            continue

        for course_id in sorted(os.listdir(slug_dir)):
            course_dir = os.path.join(slug_dir, course_id)
            if not os.path.isdir(course_dir):
                continue
            new_dir, course_title = serveur.resolve_course_notes_location(slug, course_id)
            os.makedirs(new_dir, exist_ok=True)

            for name in sorted(os.listdir(course_dir)):
                if not name.lower().endswith(".md"):
                    continue
                old_path = os.path.join(course_dir, name)
                note_title = serveur._slugify_note_title(name[:-3])
                base = f"{course_title} — {note_title}"
                new_name = serveur._unique_note_filename(new_dir, base)
                new_path = os.path.join(new_dir, new_name)
                shutil.move(old_path, new_path)
                rel_new = os.path.relpath(new_path, serveur.REPO_ROOT)
                print(f"Deplace : data/notes/{slug}/{course_id}/{name}  ->  {rel_new}")
                moved += 1

    # Nettoyage : ne retire data/notes/ que s'il ne reste plus aucun fichier dedans
    # (une matière ignorée à cause d'une erreur laisserait ses fichiers en place).
    has_files = False
    for root, _dirs, files in os.walk(OLD_NOTES_DIR):
        if files:
            has_files = True
            break
    if not has_files:
        shutil.rmtree(OLD_NOTES_DIR, ignore_errors=True)
        print(f"\n{OLD_NOTES_DIR} supprimé (vide après migration).")

    print(f"\nTerminé — {moved} note(s) déplacée(s), {failed} matière(s) ignorée(s).")


if __name__ == "__main__":
    main()
