#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Connecte le contenu de cours d'un dossier local (ex: ton dossier S7*) à la plateforme.

Ce script :
  1. Repère, dans le(s) dossier(s) donné(s), les fichiers de cours à afficher
     (PDF, images, .txt, .md) — en excluant TD/TP/QCM/examens/corrections/rendus,
     qui n'ont pas leur place dans l'onglet "Cours".
  2. Copie ces fichiers dans cours-source/<slug-matière>/ (à côté du site).
  3. Met à jour js/data-library.js, que le site fusionne automatiquement dans la
     matière correspondante à chaque chargement (ajout des nouveaux chapitres,
     mise à jour de ceux déjà connectés) — sans jamais toucher aux notes, résumés,
     TDs ou tests déjà enregistrés dans le navigateur.

Usage :
    # Repasse sur tout un dossier racine (ex: ton dossier "S7...") : chaque
    # sous-dossier reconnu (voir KNOWN_SUBJECTS ci-dessous) est resynchronisé.
    python3 importer_cours.py "chemin/vers/S7-25-26"

    # Un seul sous-dossier / matière :
    python3 importer_cours.py "chemin/vers/S7-25-26/Bifurcation"

    # Nouvelle matière pas encore connue du script (slug obligatoire) :
    python3 importer_cours.py "chemin/vers/Analyse numérique" --slug analyse-numerique \
        --name "Analyse numérique" --prof "X. Y." --color "#e0704f"

Relance ce script à chaque fois que tu ajoutes des chapitres dans ton dossier local :
il est sans danger de le relancer autant de fois que tu veux (idempotent), et il ne
touche jamais aux matières/dossiers qu'on ne lui a pas demandé de scanner.
"""
import sys, os, re, json, shutil, argparse, unicodedata

# Certaines consoles Windows (cp1252) plantent sur les emoji/accents utilisés dans
# les messages ci-dessous : on force stdout/stderr en UTF-8 quand c'est possible.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8")

# Matières déjà connues par le site (js/data-subjects.js) : reconnues automatiquement
# par le nom de leur sous-dossier quand on pointe le script sur le dossier racine.
# Ajoute une entrée ici pour qu'une nouvelle matière soit détectée automatiquement
# la prochaine fois (sinon, passe --slug/--name/--prof/--color explicitement).
KNOWN_SUBJECTS = [
    {"pattern": r"bifurcation", "slug": "bifurcation",
     "name": "Instabilité et bifurcation de structures minces",
     "shortName": "Bifurcation", "prof": "N. Damil", "color": "#4f6df5"},
    {"pattern": r"^edp$|équations?\s+aux\s+dérivées\s+partielles", "slug": "edp",
     "name": "Équations aux dérivées partielles",
     "shortName": "EDP", "prof": "B. Bensiali", "color": "#0ea5a3"},
    {"pattern": r"optimisation\s+stochastique|optim\.?\s+stochastique", "slug": "optim-stochastique",
     "name": "Optimisation Stochastique",
     "shortName": "Optim. Stochastique", "prof": "G. Talbi", "color": "#8b5cf6"},
]

PREVIEWABLE_EXT = {"pdf": "pdf", "png": "image", "jpg": "image", "jpeg": "image", "gif": "image", "webp": "image", "txt": "text", "md": "text"}

# Sous-dossiers/fichiers à ignorer : ce n'est pas du contenu de "cours" (chapitres),
# mais des TD/TP/QCM/examens/corrections/rendus qui ont leur place ailleurs dans la
# plateforme. Le filtre s'applique sur le nom normalisé (sans accents, minuscules) et
# s'applique TOUJOURS, y compris pour les fichiers rangés dans un sous-dossier "Cours"
# (certains prof·e·s glissent un examen ou une correction dans ce même dossier).
EXCLUDE_TD_TP_RE = re.compile(r"(^|[^a-z0-9])(td|tp)[0-9]", re.IGNORECASE)
EXCLUDE_SUBSTRINGS = [
    "qcm", "exam", "corrig", "correction", "corrtd", "rattrapage",
    "rapport", "rendu", "projet", "enonce", "capture", "drive-download",
]
CONTENT_SUBDIR_NAMES = {"cours", "slides", "polycopié", "polycopies", "chapitres"}


def normalize_ascii(text):
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").lower()


def slugify(text):
    text = re.sub(r"[^a-zA-Z0-9]+", "-", normalize_ascii(text)).strip("-")
    return text or "doc"


def looks_like_excluded(filename):
    norm = normalize_ascii(filename)
    if EXCLUDE_TD_TP_RE.search(norm):
        return True
    return any(s in norm for s in EXCLUDE_SUBSTRINGS)


def detect_known_subject(folder_name):
    for meta in KNOWN_SUBJECTS:
        if re.search(meta["pattern"], folder_name, re.IGNORECASE):
            return meta
    return None


def chapter_order(filename):
    m = re.search(r"(?:chap\w*|cours|edp|ch)\D{0,3}(\d+)", filename, re.IGNORECASE)
    if m:
        return int(m.group(1))
    m = re.search(r"(\d+)", filename)
    return int(m.group(1)) if m else 9999


def prettify_title(stem):
    title = stem.replace("_", " ").replace("-", " ")
    title = re.sub(r"\s+", " ", title).strip()
    title = re.sub(r"^\s*chap\.?\s*(\d+)", r"Chapitre \1", title, flags=re.IGNORECASE)
    title = re.sub(r"^\s*ch\s*(\d+)", r"Chapitre \1", title, flags=re.IGNORECASE)
    return title or stem


def collect_eligible_files(subject_dir):
    """Retourne la liste des fichiers de cours éligibles pour une matière (chemins absolus)."""
    content_dirs = []
    for entry in sorted(os.listdir(subject_dir)):
        full = os.path.join(subject_dir, entry)
        if os.path.isdir(full) and entry.strip().lower() in CONTENT_SUBDIR_NAMES:
            content_dirs.append(full)

    search_dirs = content_dirs if content_dirs else [subject_dir]
    files = []
    for d in search_dirs:
        for entry in sorted(os.listdir(d)):
            full = os.path.join(d, entry)
            if os.path.isdir(full):
                continue
            ext = entry.rsplit(".", 1)[-1].lower() if "." in entry else ""
            if ext not in PREVIEWABLE_EXT:
                print(f"    ignoré (format non prévisualisable) : {entry}")
                continue
            if looks_like_excluded(entry):
                print(f"    ignoré (TD/TP/QCM/examen/correction) : {entry}")
                continue
            files.append(full)
    return files


def load_existing_library(js_path):
    if not os.path.exists(js_path):
        return {}
    text = open(js_path, encoding="utf-8").read()
    m = re.search(r"window\.COURSE_LIBRARY\s*=\s*(\{.*\});", text, re.DOTALL)
    if not m:
        return {}
    try:
        return json.loads(m.group(1))
    except Exception:
        return {}


def write_library(js_path, library):
    with open(js_path, "w", encoding="utf-8") as f:
        f.write("// Régénéré par outils/importer_cours.py — NE PAS éditer à la main.\n")
        f.write("// Bibliothèque des chapitres/documents de cours trouvés dans tes dossiers locaux\n")
        f.write("// (ex: dossier S7*). js/db.js fusionne ce contenu dans les matières existantes\n")
        f.write("// à chaque chargement du site (sans jamais toucher tes notes/TDs/tests déjà faits).\n")
        f.write("window.COURSE_LIBRARY = ")
        json.dump(library, f, ensure_ascii=False, indent=1)
        f.write(";\n")


def import_subject(subject_dir, slug, meta, repo_root, library):
    print(f"→ {meta.get('name', slug)} ({slug})")
    files = collect_eligible_files(subject_dir)
    if not files:
        print("    aucun fichier de cours éligible trouvé.")
        return

    dest_dir = os.path.join(repo_root, "cours-source", slug)
    os.makedirs(dest_dir, exist_ok=True)

    chapters = []
    for i, src in enumerate(files):
        filename = os.path.basename(src)
        dest = os.path.join(dest_dir, filename)
        if not os.path.exists(dest) or os.path.getmtime(src) > os.path.getmtime(dest) or os.path.getsize(src) != os.path.getsize(dest):
            shutil.copy2(src, dest)
            print(f"    copié : {filename}")
        else:
            print(f"    déjà à jour : {filename}")

        stem = filename.rsplit(".", 1)[0]
        ext = filename.rsplit(".", 1)[-1].lower()
        chapters.append({
            "id": "doc-" + slugify(stem),
            "title": prettify_title(stem),
            "file": f"cours-source/{slug}/{filename}",
            "kind": PREVIEWABLE_EXT[ext],
            "order": chapter_order(filename) * 100 + i,
        })

    chapters.sort(key=lambda c: c["order"])
    library[slug] = {
        "subjectMeta": {
            "name": meta.get("name", slug), "shortName": meta.get("shortName", meta.get("name", slug)),
            "prof": meta.get("prof", ""), "color": meta.get("color", "#4f6df5"),
        },
        "chapters": chapters,
    }
    print(f"    {len(chapters)} chapitre(s) connecté(s).")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("dossier", help="Dossier d'une matière, ou dossier racine contenant plusieurs matières")
    parser.add_argument("--slug", help="Identifiant de la matière (obligatoire si non reconnue automatiquement)")
    parser.add_argument("--name", help="Nom complet de la matière")
    parser.add_argument("--short", dest="short_name", help="Nom court de la matière")
    parser.add_argument("--prof", default="", help="Enseignant·e")
    parser.add_argument("--color", default="#4f6df5", help="Couleur (hex), ex: #4f6df5")
    args = parser.parse_args()

    src_root = os.path.abspath(args.dossier)
    if not os.path.isdir(src_root):
        sys.exit(f"Dossier introuvable : {src_root}")

    repo_root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    js_path = os.path.join(repo_root, "js", "data-library.js")
    library = load_existing_library(js_path)

    if args.slug:
        meta = {"slug": args.slug, "name": args.name or args.slug, "shortName": args.short_name or args.name or args.slug,
                 "prof": args.prof, "color": args.color}
        import_subject(src_root, args.slug, meta, repo_root, library)
    else:
        known = detect_known_subject(os.path.basename(src_root))
        if known:
            import_subject(src_root, known["slug"], known, repo_root, library)
        else:
            # Dossier racine probable : on scanne les sous-dossiers reconnus.
            matched_any = False
            for entry in sorted(os.listdir(src_root)):
                full = os.path.join(src_root, entry)
                if not os.path.isdir(full):
                    continue
                known = detect_known_subject(entry)
                if known:
                    matched_any = True
                    import_subject(full, known["slug"], known, repo_root, library)
            if not matched_any:
                sys.exit(
                    "Aucune matière connue reconnue dans ce dossier.\n"
                    "Précise --slug (et --name) pour connecter cette matière, ou pointe directement\n"
                    "sur le sous-dossier d'une matière déjà suivie sur la plateforme."
                )

    write_library(js_path, library)
    print(f"\nOK : js/data-library.js mis à jour. Recharge le site dans ton navigateur pour voir le contenu.")


if __name__ == "__main__":
    main()
