#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Connecte le contenu de cours du dossier local S7-2026-2027/ (à la racine du projet) à
la plateforme.

Ce script :
  1. Repère, dans S7-2026-2027/<matière>/ (ou dans un sous-dossier "Cours"/"Slides" s'il
     y en a un), les fichiers de cours à afficher (PDF, images, .txt, .md) — en excluant
     TD/TP/QCM/examens/corrections/rendus, qui n'ont pas leur place dans l'onglet "Cours".
  2. Repère aussi les énoncés de TD numérotés (ex: "TD1-Gradient.pdf", dans un sous-dossier
     "TD"/"TDs" s'il y en a un) — les corrections restent ignorées comme pour les chapitres.
  3. Référence ces fichiers directement à leur emplacement (aucune copie : le site les
     sert tels quels depuis S7-2026-2027/, qui vit dans le projet).
  4. Met à jour js/data-library.js, que le site fusionne automatiquement dans la matière
     correspondante à chaque chargement : nouveaux chapitres ajoutés, énoncé de TDn
     pré-rempli dans l'onglet TDs du cours "cmN" du même numéro s'il existe — sans jamais
     toucher aux notes, résumés, TDs ou tests déjà enregistrés dans le navigateur.

Usage :
    # Repasse sur tout S7-2026-2027/ : chaque sous-dossier de matière est resynchronisé.
    # Les dossiers connus utilisent les métadonnées de KNOWN_SUBJECTS ; les nouveaux
    # dossiers sont ajoutés automatiquement avec leur nom comme métadonnée. C'est le
    # cas d'usage par défaut, sans argument :
    python3 importer_cours.py

    # Un seul sous-dossier / matière :
    python3 importer_cours.py ../S7-2026-2027/Bifurcation

    # Nouvelle matière avec métadonnées personnalisées (facultatif) :
    python3 importer_cours.py ../S7-2026-2027/Analyse_numerique --slug analyse-numerique \
        --name "Analyse numérique" --prof "X. Y." --color "#e0704f"

Relance ce script à chaque fois que tu ajoutes des chapitres dans S7-2026-2027/ : il est
sans danger de le relancer autant de fois que tu veux (idempotent), et il ne touche jamais
aux matières/dossiers qu'on ne lui a pas demandé de scanner.

Important : le dossier scanné doit se trouver À L'INTÉRIEUR du projet (sous S7-2026-2027/),
car le site sert les fichiers directement depuis là — un dossier ailleurs sur le disque
(ex: un dossier OneDrive externe) ne serait pas accessible au navigateur.
"""
import sys, os, re, json, argparse, unicodedata, hashlib, filecmp

import workspace_config

# Certaines consoles Windows (cp1252) plantent sur les emoji/accents utilisés dans
# les messages ci-dessous : on force stdout/stderr en UTF-8 quand c'est possible.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8")

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

# Matières déjà connues par le site (js/data-subjects.js) : elles récupèrent leurs
# métadonnées par le nom de leur sous-dossier (slug ou nom complet) quand on pointe le
# script sur S7-2026-2027/. Les nouveaux dossiers sont aussi détectés automatiquement ;
# ajoute une entrée ici uniquement pour personnaliser leurs métadonnées par défaut.
SUBJECT_COLOR_PALETTE = [
    "#4f6df5",  # indigo / bleu
    "#e11d48",  # rouge framboise
    "#10b981",  # émeraude
    "#f59e0b",  # ambre
    "#8b5cf6",  # violet
    "#06b6d4",  # cyan
    "#f97316",  # orange
    "#ec4899",  # rose
    "#84cc16",  # vert lime
    "#0ea5e9",  # bleu ciel
    "#dc2626",  # rouge
    "#14b8a6",  # sarcelle
    "#a855f7",  # pourpre
    "#eab308",  # jaune doré
    "#2563eb",  # bleu roi
    "#22c55e",  # vert franc
    "#d946ef",  # fuchsia
    "#fb7185",  # corail rosé
    "#0891b2",  # cyan foncé
    "#ca8a04",  # ocre
    "#6366f1",  # indigo vif
    "#059669",  # vert forêt
    "#c026d3",  # magenta
    "#64748b",  # ardoise
]


def pick_distinct_color(used_colors, palette=None):
    """Choisit une couleur non utilisée dans la palette, ou la moins utilisée si la palette est épuisée."""
    colors = palette or SUBJECT_COLOR_PALETTE
    if not colors:
        return "#4f6df5"
    counts = {c.lower(): 0 for c in colors}
    for color in used_colors or []:
        if isinstance(color, str):
            norm = color.strip().lower()
            if norm in counts:
                counts[norm] += 1
    for c in colors:
        if counts[c.lower()] == 0:
            return c
    return min(colors, key=lambda c: counts[c.lower()])


KNOWN_SUBJECTS = [
    {"pattern": r"bifurcation", "slug": "bifurcation",
     "name": "Instabilité et bifurcation de structures minces",
     "shortName": "Bifurcation", "prof": "N. Damil", "color": "#4f6df5"},
    {"pattern": r"^edp$|équations?\s+aux\s+dérivées\s+partielles", "slug": "edp",
     "name": "Équations aux dérivées partielles",
     "shortName": "EDP", "prof": "B. Bensiali", "color": "#0ea5a3"},
    {"pattern": r"optimisation\s+stochastique|optim[\s.-]+stochastique", "slug": "optim-stochastique",
     "name": "Optimisation Stochastique",
     "shortName": "Optim. Stochastique", "prof": "G. Talbi", "color": "#8b5cf6"},
    {"pattern": r"data[\s-]*analysis|analyse\s+de\s+donn[ée]es", "slug": "data-analysis",
     "name": "Data Analysis",
     "shortName": "Data Analysis", "prof": "", "color": "#e0704f"},
    {"pattern": r"^ro$|recherche\s+op[ée]rationnelle", "slug": "ro",
     "name": "Recherche opérationnelle et optimisation combinatoire",
     "shortName": "RO", "prof": "", "color": "#e2711d"},
    {"pattern": r"mod[ée]lisation\s+et\s+simulation\s+des\s+sd", "slug": "modelisation-sd",
     "name": "Modélisation et simulation des systèmes dynamiques",
     "shortName": "Modé. & Sim. SD", "prof": "", "color": "#2e9c5c"},
    {"pattern": r"physique\s+stat", "slug": "physique-statistique",
     "name": "Physique statistique",
     "shortName": "Physique stat.", "prof": "P. Dufourcq", "color": "#0d9488"},
    {"pattern": r"projets?\s+innovation", "slug": "projet-innovation",
     "name": "Projet Innovation",
     "shortName": "Projet Innovation", "prof": "R. Nassih", "color": "#f59e0b"},
]

PREVIEWABLE_EXT = {"pdf": "pdf", "png": "image", "jpg": "image", "jpeg": "image", "gif": "image", "webp": "image", "txt": "text", "md": "text"}
# Les listes d'exercices référencent des documents, pas les illustrations d'un projet.
EXERCISE_DOCUMENT_EXT = {"pdf", "txt", "md"}
EXERCISE_ASSET_DIRS = {
    "source", "sources", "src", "code", "asset", "assets", "img", "image", "images",
    "figure", "figures", "capture", "captures", "screenshot", "screenshots",
    "data", "donnees", "dataset", "datasets", "node_modules", "__pycache__",
}
# Dossiers de données facultatives / archives / rapports : jamais scannés ni indexés
# (même s'ils contiennent des PDF, Markdown ou Excel).
IGNORED_OPTIONAL_DIRS = {
    "donnees-facultatives", "donnee-facultative", "optional-data", "data-tp",
    "rapport", "rapports", "archive", "archives", "backup", "backups",
    "brouillon", "brouillons", "divers", "projet", "projets",
}

# Sous-dossiers/fichiers à ignorer : ce n'est pas du contenu de "cours" (chapitres),
# mais des TD/TP/QCM/examens/corrections/rendus qui ont leur place ailleurs dans la
# plateforme. Le filtre s'applique sur le nom normalisé (sans accents, minuscules) et
# s'applique TOUJOURS, y compris pour les fichiers rangés dans un sous-dossier "Cours"
# (certains prof·e·s glissent un examen ou une correction dans ce même dossier).
EXCLUDE_TD_TP_RE = re.compile(r"(^|[^a-z0-9])(td|tp)s?(?=[^a-z]|$)", re.IGNORECASE)
EXCLUDE_SUBSTRINGS = [
    "qcm", "exam", "corrig", "correction", "corrtd", "rattrapage",
    "rapport", "rendu", "projet", "enonce", "capture", "drive-download",
    "readme", "plan_realisation",
]
CONTENT_SUBDIR_NAMES = {"cours", "slides", "polycopié", "polycopies", "chapitres"}
TD_SUBDIR_NAMES = {"td", "tds", "tp", "tps"}
# Sous-dossier de documents annexes (fiches, tutoriels, archives...) qui ne sont ni des
# chapitres de cours ni des TD : invisibles sinon, car collect_eligible_files ne regarde
# jamais dans un sous-dossier qu'il ne reconnaît pas. Comparé au nom normalisé (sans
# accents, minuscules), donc "Compléments" comme "complements" sont reconnus.
COMPLEMENT_SUBDIR_NAMES = {"complements", "annexes", "ressources", "documents"}
CORRECTION_DIR_RE = re.compile(r"^(?:corr|corrig\w*|corrections?|solutions?|reponses?)(?:[\s_-]|$)", re.IGNORECASE)

# Énoncés de TD/TP (ex: "TD1-Gradient.pdf", "TP2-Simulation.pdf", "TP_EF_2026_2027_.pdf") : reconnus par leur
# préfixe (TD ou TP) et leur numéro, en excluant les corrections (ex:
# "TD1-Gradient-Correction.pdf" reste ignoré, comme pour les chapitres). Les TP sont
# classés au même endroit que les TD côté site (même liste "TDs").
TD_NUMBER_RE = re.compile(r"(^|[^a-z0-9])(td|tp)\s*[-_. ]*(?:n[°ºo]?\s*)?(\d{1,3})(?!\d)", re.IGNORECASE)
CORRECTION_RE = re.compile(r"corrig|correction", re.IGNORECASE)
CORRECTION_EXCLUDE_SUBSTRINGS = ("readme", "feuille_de_route")
# Les plans de réalisation de TD/TP (ex: PLAN_REALISATION_TP3_POWERBI.pdf) sont des corrections guidées :
# ils sont listés dans l'onglet Corrections même si leur nom ne contient pas "correction".
PLAN_REALISATION_RE = re.compile(r"plan_realisation", re.IGNORECASE)
ALL_TD_CORRECTION_RE = re.compile(r"(^|[^a-z0-9])(td|tp)s?([^a-z0-9]|$)", re.IGNORECASE)
CORRECTION_NUMBER_RE = re.compile(r"(?:corrig|correction)[^0-9]*(?:td|tp)?[^0-9]*(\d+)", re.IGNORECASE)

COURSE_TITLE_OVERRIDES = {
    "penser-la-complexite": {
        "1_intro.pdf": "Introduction",
        "2_dema_historiq.pdf": "La demande historique",
        "3_complexite.pdf": "La complexité",
        "4_carte_mentale (1).pdf": "Carte mentale",
        "5_syst_complex.pdf": "Systèmes complexes",
        "6_etude_cas_challenger - casa.pdf": "Étude de cas : Challenger à Casablanca",
        "8_ccl.pdf": "Conclusion",
    },
}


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


def is_ignored_optional_dir(dirname):
    norm = re.sub(r"[\s_-]+", "-", normalize_ascii(dirname).strip()).strip("-")
    return norm in IGNORED_OPTIONAL_DIRS or norm.startswith("rapport-")


def is_td_directory(dirname):
    norm = normalize_ascii(dirname).strip()
    return norm in TD_SUBDIR_NAMES or EXCLUDE_TD_TP_RE.match(norm) is not None


def _is_recognized_correction_dir(dirname):
    return CORRECTION_DIR_RE.match(normalize_ascii(dirname).strip()) is not None


def iter_td_files(subject_dir):
    """Parcourt les fichiers situés à la racine ou dans une branche TD/TP reconnue (hors données facultatives)."""
    if not os.path.isdir(subject_dir):
        return
    # 1. Fichiers directement à la racine de la matière
    for entry in sorted(os.listdir(subject_dir)):
        full = os.path.join(subject_dir, entry)
        if os.path.isfile(full) and EXCLUDE_TD_TP_RE.search(normalize_ascii(entry)):
            yield full
    # 2. Sous-dossiers TD/TP reconnus uniquement (évite Rapport_*, data-tp/, donnees-facultatives/, etc.)
    for top in sorted(os.listdir(subject_dir)):
        top_full = os.path.join(subject_dir, top)
        if not os.path.isdir(top_full) or top.startswith("."):
            continue
        if is_ignored_optional_dir(top) or normalize_ascii(top).strip() in EXERCISE_ASSET_DIRS:
            continue
        if not is_td_directory(top) or _is_recognized_correction_dir(top):
            continue
        for current, dirnames, filenames in os.walk(top_full):
            dirnames[:] = [
                name for name in sorted(dirnames)
                if not name.startswith(".")
                and not is_ignored_optional_dir(name)
                and normalize_ascii(name).strip() not in EXERCISE_ASSET_DIRS
                and not _is_recognized_correction_dir(name)
            ]
            for entry in sorted(filenames):
                yield os.path.join(current, entry)


def iter_correction_files(subject_dir):
    """Parcourt les corrections à la racine ou dans une branche TD/TP / Corrections reconnue."""
    if not os.path.isdir(subject_dir):
        return
    # 1. Fichiers directement à la racine de la matière
    for entry in sorted(os.listdir(subject_dir)):
        full = os.path.join(subject_dir, entry)
        if not os.path.isfile(full):
            continue
        norm = normalize_ascii(entry)
        if CORRECTION_RE.search(norm) or PLAN_REALISATION_RE.search(norm):
            yield full
    # 2. Sous-dossiers reconnus (Corrections/, TD/, TP/, etc.) uniquement
    for top in sorted(os.listdir(subject_dir)):
        top_full = os.path.join(subject_dir, top)
        if not os.path.isdir(top_full) or top.startswith("."):
            continue
        if is_ignored_optional_dir(top) or normalize_ascii(top).strip() in EXERCISE_ASSET_DIRS:
            continue
        top_is_corr = _is_recognized_correction_dir(top)
        if not (top_is_corr or is_td_directory(top)):
            continue
        for current, dirnames, filenames in os.walk(top_full):
            dirnames[:] = [
                name for name in sorted(dirnames)
                if not name.startswith(".")
                and not is_ignored_optional_dir(name)
                and normalize_ascii(name).strip() not in EXERCISE_ASSET_DIRS
            ]
            relative_parts = os.path.relpath(current, subject_dir).split(os.sep)
            in_correction_branch = any(_is_recognized_correction_dir(part) for part in relative_parts)
            for entry in sorted(filenames):
                norm = normalize_ascii(entry)
                if in_correction_branch or CORRECTION_RE.search(norm) or PLAN_REALISATION_RE.search(norm):
                    yield os.path.join(current, entry)


def detect_known_subject(folder_name, use_legacy_ecc=True, custom_patterns=None):
    folder_slug = slugify(folder_name)
    if isinstance(custom_patterns, dict):
        for slug, pattern in custom_patterns.items():
            if not pattern:
                continue
            try:
                if re.search(str(pattern), folder_name, re.IGNORECASE) or folder_slug == slugify(str(slug)):
                    if use_legacy_ecc:
                        for meta in KNOWN_SUBJECTS:
                            if meta["slug"] == slug or re.search(meta["pattern"], folder_name, re.IGNORECASE) or folder_slug == meta["slug"]:
                                return {**meta, "slug": slug}
                    return {
                        "slug": slug,
                        "name": folder_name,
                        "shortName": folder_name,
                        "prof": "",
                        "color": "",
                    }
            except re.error:
                continue
    if not use_legacy_ecc:
        return None
    for meta in KNOWN_SUBJECTS:
        if re.search(meta["pattern"], folder_name, re.IGNORECASE) or folder_slug == meta["slug"]:
            return meta
    return None


def subject_source_folders(subject, library_dir=None):
    """Dossiers explicitement associés à une matière, sans accéder au disque."""
    folders = []
    for folder in [subject.get("sourceFolder"), *(subject.get("sourceFolders") or [])]:
        if isinstance(folder, str) and folder and folder not in (".", "..") and not re.search(r"[\\/\x00]", folder):
            folders.append(folder)
    for course in subject.get("courses", []):
        path = course.get("libraryFile") or ""
        if library_dir:
            prefix = library_dir.rstrip("/") + "/"
            if path.startswith(prefix):
                folder = path[len(prefix):].split("/", 1)[0]
                if folder and folder not in folders:
                    folders.append(folder)
        else:
            _lib_dir, folder = workspace_config.extract_library_parts(path)
            if folder and folder not in folders:
                folders.append(folder)
    return folders


def subject_labels(subject):
    return {slugify(value) for key in ("slug", "name", "shortName")
            if isinstance(value := subject.get(key), str) and value.strip()}


def resolve_folder_meta(folder, subjects, previous_library=None, use_legacy_ecc=True, custom_patterns=None, used_colors=None):
    """Réutilise l'identité enregistrée sur la plateforme avant d'en inventer une."""
    known = detect_known_subject(folder, use_legacy_ecc=use_legacy_ecc, custom_patterns=custom_patterns)
    labels = {slugify(folder)} | (subject_labels(known) if known else set())
    candidates = []
    for subject in subjects:
        if not subject.get("slug"):
            continue
        explicit = folder in subject_source_folders(subject)
        if explicit or labels.intersection(subject_labels(subject)):
            score = (100 if explicit else 0) + (20 if known and subject["slug"] == known["slug"] else 0)
            candidates.append((score, subject))
    if candidates:
        best = max(candidates, key=lambda pair: pair[0])[1]
        if best.get("color"):
            return best
        return {**best, "color": pick_distinct_color(used_colors)}
    for slug, entry in (previous_library or {}).items():
        meta = entry.get("subjectMeta", {})
        if folder in entry.get("sourceFolders", []) or meta.get("sourceFolder") == folder:
            if meta.get("color"):
                return {**meta, "slug": slug}
            return {**meta, "slug": slug, "color": pick_distinct_color(used_colors)}
    if known:
        if known.get("color"):
            return known
        return {**known, "color": pick_distinct_color(used_colors)}
    return {
        "slug": slugify(folder),
        "name": folder,
        "shortName": folder,
        "prof": "",
        "color": pick_distinct_color(used_colors),
    }


def load_saved_subjects(repo_root):
    db_path = os.path.join(repo_root, "data", "educmaths.sqlite")
    if os.path.exists(db_path):
        try:
            import state_store
            return state_store.load_store_items(db_path, "subjects")
        except Exception:
            pass
    path = os.path.join(repo_root, "data", "state.json")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as state_file:
        state = json.load(state_file)
    return state.get("stores", {}).get("subjects", [])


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


def course_title(slug, filename, stem):
    return COURSE_TITLE_OVERRIDES.get(slug, {}).get(filename) or prettify_title(stem)


def collect_eligible_files(subject_dir, log=print):
    """Retourne la liste des fichiers de cours éligibles pour une matière (chemins absolus).
    Supporte à la fois les fichiers directs dans Cours/ (ou à la racine) et les sous-dossiers
    dédiés Cours/<id-du-cours>/."""
    content_dirs = []
    for entry in sorted(os.listdir(subject_dir)):
        full = os.path.join(subject_dir, entry)
        if os.path.isdir(full) and normalize_ascii(entry).strip() in CONTENT_SUBDIR_NAMES:
            content_dirs.append(full)

    search_dirs = content_dirs if content_dirs else [subject_dir]
    files = []
    for d in search_dirs:
        if d in content_dirs:
            for current, dirnames, filenames in os.walk(d):
                dirnames[:] = [
                    name for name in sorted(dirnames)
                    if not name.startswith(".")
                    and not is_ignored_optional_dir(name)
                    and normalize_ascii(name).strip() not in EXERCISE_ASSET_DIRS
                ]
                for entry in sorted(filenames):
                    full = os.path.join(current, entry)
                    ext = entry.rsplit(".", 1)[-1].lower() if "." in entry else ""
                    if ext not in PREVIEWABLE_EXT:
                        log(f"    ignoré (format non prévisualisable) : {entry}")
                        continue
                    if looks_like_excluded(entry):
                        log(f"    ignoré (TD/TP/QCM/examen/correction) : {entry}")
                        continue
                    files.append(full)
        else:
            for entry in sorted(os.listdir(d)):
                full = os.path.join(d, entry)
                if os.path.isdir(full):
                    continue
                ext = entry.rsplit(".", 1)[-1].lower() if "." in entry else ""
                if ext not in PREVIEWABLE_EXT:
                    log(f"    ignoré (format non prévisualisable) : {entry}")
                    continue
                if looks_like_excluded(entry):
                    log(f"    ignoré (TD/TP/QCM/examen/correction) : {entry}")
                    continue
                files.append(full)
    return files


COMPLEMENT_EXCLUDED_EXT = {"zip"}


def collect_complementary_files(subject_dir):
    """Retourne les fichiers d'un sous-dossier "Compléments"/"Annexes"/"Ressources"/"Documents"
    (accents et casse ignorés) : du contenu ni cours ni TD (fiches, tutoriels...), invisible
    autrement puisque collect_eligible_files ne regarde jamais dans un sous-dossier qu'il ne
    reconnaît pas. Contrairement aux chapitres, pas de restriction aux seuls formats
    prévisualisables (les .docx/.pptx restent des compléments valides, téléchargeables) — sauf
    les archives (.zip), pas prises en charge. Les fichiers "exclus" habituels (exam/corrig/
    qcm/rapport/rendu/...) restent filtrés aussi."""
    complement_dirs = []
    for entry in sorted(os.listdir(subject_dir)):
        full = os.path.join(subject_dir, entry)
        if os.path.isdir(full) and normalize_ascii(entry).strip() in COMPLEMENT_SUBDIR_NAMES:
            complement_dirs.append(full)

    files = []
    for d in complement_dirs:
        for current, dirnames, filenames in os.walk(d):
            dirnames[:] = [
                name for name in sorted(dirnames)
                if not name.startswith(".")
                and not is_ignored_optional_dir(name)
                and normalize_ascii(name).strip() not in EXERCISE_ASSET_DIRS
            ]
            for entry in sorted(filenames):
                if looks_like_excluded(entry):
                    continue
                ext = entry.rsplit(".", 1)[-1].lower() if "." in entry else ""
                if ext in COMPLEMENT_EXCLUDED_EXT:
                    continue
                files.append(os.path.join(current, entry))
    return sorted(files, key=lambda p: normalize_ascii(os.path.basename(p)))


def collect_td_statements(subject_dir):
    """Retourne tous les TD/TP, même sans numéro ou rangés dans une branche TP.

    Les numéros absents restent None : une année dans le titre n'est pas un numéro
    de séance et un fichier sans numéro ne doit pas remplacer un TD déjà travaillé.
    """
    statements = []
    for full in iter_td_files(subject_dir):
        entry = os.path.basename(full)
        ext = entry.rsplit(".", 1)[-1].lower() if "." in entry else ""
        if ext not in EXERCISE_DOCUMENT_EXT:
            continue
        norm = normalize_ascii(entry)
        relative = os.path.relpath(full, subject_dir)
        m = TD_NUMBER_RE.search(norm)
        if not m:
            m = next((match for part in reversed(relative.split(os.sep)[:-1])
                      if (match := TD_NUMBER_RE.search(normalize_ascii(part)))), None)
        # "enonce" exclut les chapitres mais désigne justement un énoncé de TD ("Enoncé TD n°1.pdf")
        if CORRECTION_RE.search(norm) or any(s in norm for s in EXCLUDE_SUBSTRINGS if s != "enonce"):
            continue
        marker = EXCLUDE_TD_TP_RE.search(norm) or EXCLUDE_TD_TP_RE.search(normalize_ascii(relative))
        statements.append({"number": int(m.group(3)) if m else None,
                           "label": marker.group(2).upper() if marker else "TD",
                           "path": full, "ext": ext})
    return statements


def collect_td_corrections(subject_dir):
    """Retourne les corrections de TD/TP numérotées, sans les README/plans annexes."""
    corrections = []
    for full in iter_correction_files(subject_dir):
        entry = os.path.basename(full)
        ext = entry.rsplit(".", 1)[-1].lower() if "." in entry else ""
        if ext not in EXERCISE_DOCUMENT_EXT:
            continue
        norm = normalize_ascii(entry)
        # Un plan disponible en PDF et en Markdown n'est listé qu'une fois (le PDF).
        if ext == "md" and PLAN_REALISATION_RE.search(norm) and os.path.exists(full[:-2] + "pdf"):
            continue
        m = TD_NUMBER_RE.search(norm)
        if not m:
            correction_match = CORRECTION_NUMBER_RE.search(norm)
            if correction_match:
                corrections.append({"number": int(correction_match.group(1)), "label": "TD", "path": full, "ext": ext})
            elif ALL_TD_CORRECTION_RE.search(norm) and not any(s in norm for s in CORRECTION_EXCLUDE_SUBSTRINGS):
                # Un seul fichier corrige tous les TD (ex: "Phy Stat correction TDs.pdf") : il est gardé,
                # sans numéro (number = None). Il faut que le nom parle de TD/TP : "Correction examen 2019"
                # n'est pas une correction de TD.
                corrections.append({"number": None, "label": "TD", "path": full, "ext": ext})
            elif any(CORRECTION_DIR_RE.match(normalize_ascii(part))
                     for part in os.path.relpath(full, subject_dir).split(os.sep)[:-1]) and not any(
                         text in norm for text in (*CORRECTION_EXCLUDE_SUBSTRINGS, "exam", "qcm", "rattrapage")):
                parent_match = TD_NUMBER_RE.search(normalize_ascii(os.path.relpath(full, subject_dir)))
                corrections.append({"number": int(parent_match.group(3)) if parent_match else None,
                                    "label": parent_match.group(2).upper() if parent_match else "TD",
                                    "path": full, "ext": ext})
            continue
        if any(s in norm for s in CORRECTION_EXCLUDE_SUBSTRINGS):
            continue
        corrections.append({"number": int(m.group(3)), "label": m.group(2).upper(), "path": full, "ext": ext})
    return corrections


def load_existing_library_dir(js_path):
    if not os.path.exists(js_path):
        return None
    with open(js_path, encoding="utf-8") as library_file:
        text = library_file.read()
    m = re.search(r"window\.COURSE_LIBRARY_DIR\s*=\s*(\".*?\");", text)
    if not m:
        return None
    try:
        return json.loads(m.group(1))
    except Exception:
        return None


def load_existing_library(js_path):
    if not os.path.exists(js_path):
        return {}
    with open(js_path, encoding="utf-8") as library_file:
        text = library_file.read()
    m = re.search(r"window\.COURSE_LIBRARY\s*=\s*(\{.*\});", text, re.DOTALL)
    if not m:
        return {}
    try:
        return json.loads(m.group(1))
    except Exception:
        return {}


def write_library(js_path, library, library_dir=None):
    # Écriture atomique : le serveur peut la déclencher pendant qu'une page charge
    # js/data-library.js, qui ne doit jamais être servi à moitié écrit.
    # IMPORTANT : window.COURSE_LIBRARY_DIR est écrit AVANT window.COURSE_LIBRARY = {...};
    # pour préserver la structure JSON après le marqueur "window.COURSE_LIBRARY = ".
    tmp_path = js_path + ".tmp"
    eff_dir = library_dir or workspace_config.DEFAULT_LIBRARY_DIR
    with open(tmp_path, "w", encoding="utf-8") as f:
        f.write("// Régénéré par outils/importer_cours.py — NE PAS éditer à la main.\n")
        f.write(f"// Bibliothèque des chapitres/documents de cours trouvés dans {eff_dir}/.\n")
        f.write("// js/db.js fusionne ce contenu dans les matières existantes à chaque\n")
        f.write("// chargement du site (sans jamais toucher tes notes/TDs/tests déjà faits).\n")
        f.write("window.COURSE_LIBRARY_DIR = ")
        json.dump(eff_dir, f, ensure_ascii=False)
        f.write(";\n")
        f.write("window.COURSE_LIBRARY = ")
        json.dump(library, f, ensure_ascii=False, indent=1)
        f.write(";\n")
    os.replace(tmp_path, js_path)


def to_repo_relative(src, repo_root):
    rel_path = os.path.relpath(src, repo_root).replace(os.sep, "/")
    if rel_path.startswith(".."):
        sys.exit(
            f"Erreur : \"{src}\" est en dehors du projet.\n"
            "Le site sert les fichiers directement depuis le projet : place tes cours\n"
            "dans S7-2026-2027/ (à la racine du projet), pas ailleurs sur le disque."
        )
    return rel_path


def _file_sha256_if_nonempty(full_path):
    try:
        if not os.path.isfile(full_path) or os.path.getsize(full_path) == 0:
            return None
        digest = hashlib.sha256()
        with open(full_path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                digest.update(chunk)
        return digest.hexdigest()
    except OSError:
        return None


def _preferred_duplicate_rank(rel_path):
    """Score plus faible = nom plus propre (sans suffixe '_' avant extension, plus court)."""
    base = os.path.basename(rel_path)
    stem, _ext = os.path.splitext(base)
    has_trailing_underscore = 1 if stem.endswith("_") or re.search(r"\s*\(\d+\)$", stem) else 0
    return (has_trailing_underscore, rel_path.count("/"), len(base), rel_path.casefold())


def _dedupe_records_by_hash(records, repo_root):
    """Écarte les doublons binaires stricts (SHA-256 identique, taille > 0) au sein d'une section."""
    by_hash = {}
    output = []
    for record in records:
        full_path = os.path.join(repo_root, record["file"])
        digest = _file_sha256_if_nonempty(full_path)
        if not digest:
            output.append(record)
            continue
        if digest not in by_hash:
            by_hash[digest] = len(output)
            output.append(record)
            continue
        prev_idx = by_hash[digest]
        prev = output[prev_idx]
        if _preferred_duplicate_rank(record["file"]) < _preferred_duplicate_rank(prev["file"]):
            output[prev_idx] = record
    return output


def _infer_container_group(rel_path_from_subject, top_matcher):
    """Si le fichier est rangé dans <TopDir>/<group-slug>/..., retourne <group-slug>, sinon None."""
    parts = rel_path_from_subject.replace("\\", "/").split("/")
    if len(parts) >= 3 and top_matcher(parts[0]):
        candidate = parts[1].strip()
        cand_norm = normalize_ascii(candidate)
        if candidate and not _is_recognized_correction_dir(candidate) and cand_norm not in {"enonces", "enonce", "sujets", "sujet", "corriges", "corrige", "corrections", "correction"}:
            return candidate
    return None


def import_subject(subject_dir, slug, meta, repo_root, library, log=print, library_dir=None):
    log(f"-> {meta.get('name', slug)} ({slug})")
    files = collect_eligible_files(subject_dir, log)

    chapters = []
    for i, src in enumerate(files):
        rel_path = to_repo_relative(src, repo_root)
        rel_from_subj = os.path.relpath(src, subject_dir).replace(os.sep, "/")
        filename = os.path.basename(src)
        stem = filename.rsplit(".", 1)[0]
        ext = filename.rsplit(".", 1)[-1].lower()
        group = _infer_container_group(rel_from_subj, lambda p: normalize_ascii(p).strip() in CONTENT_SUBDIR_NAMES)
        rec = {
            "id": "doc-" + slugify(stem),
            "title": course_title(slug, filename, stem),
            "file": rel_path,
            "kind": PREVIEWABLE_EXT[ext],
            "order": chapter_order(filename) * 100 + i,
        }
        if group:
            rec["group"] = group
        chapters.append(rec)
        log(f"    connecté : {filename}")
    chapters.sort(key=lambda c: c["order"])
    log(f"    {len(chapters)} chapitre(s) connecté(s).")

    td_statements = []
    for td in collect_td_statements(subject_dir):
        rel_path = to_repo_relative(td["path"], repo_root)
        rel_from_subj = os.path.relpath(td["path"], subject_dir).replace(os.sep, "/")
        group = _infer_container_group(rel_from_subj, is_td_directory)
        rec = {
            "number": td["number"],
            "label": td["label"],
            "title": prettify_title(os.path.splitext(os.path.basename(td["path"]))[0]),
            "file": rel_path,
            "kind": PREVIEWABLE_EXT[td["ext"]],
        }
        if group:
            rec["group"] = group
        td_statements.append(rec)
        log(f"    énoncé {td['label']}{td['number'] if td['number'] is not None else ''} connecté : {os.path.basename(td['path'])}")
    if td_statements:
        log(f"    {len(td_statements)} énoncé(s) de TD/TP connecté(s) (associés au cours du même numéro s'il existe pour les TD).")

    td_corrections = []
    for correction in collect_td_corrections(subject_dir):
        rel_path = to_repo_relative(correction["path"], repo_root)
        rel_from_subj = os.path.relpath(correction["path"], subject_dir).replace(os.sep, "/")
        group = _infer_container_group(rel_from_subj, is_td_directory)
        rec = {
            "number": correction["number"],
            "label": correction["label"],
            "title": prettify_title(os.path.splitext(os.path.basename(correction["path"]))[0]),
            "file": rel_path,
            "kind": PREVIEWABLE_EXT[correction["ext"]],
        }
        if group:
            rec["group"] = group
        td_corrections.append(rec)
        cible = "de tous les TD" if correction["number"] is None else f"{correction['label']}{correction['number']}"
        log(f"    correction {cible} connectée : {os.path.basename(correction['path'])}")
    if td_corrections:
        log(f"    {len(td_corrections)} correction(s) de TD/TP connectée(s).")

    complements = []
    for src in collect_complementary_files(subject_dir):
        rel_path = to_repo_relative(src, repo_root)
        rel_from_subj = os.path.relpath(src, subject_dir).replace(os.sep, "/")
        filename = os.path.basename(src)
        stem = filename.rsplit(".", 1)[0]
        ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        group = _infer_container_group(rel_from_subj, lambda p: normalize_ascii(p).strip() in COMPLEMENT_SUBDIR_NAMES)
        rec = {
            "id": "doc-" + slugify(stem),
            "title": prettify_title(stem),
            "file": rel_path,
            "kind": PREVIEWABLE_EXT.get(ext, "file"),
        }
        if group:
            rec["group"] = group
        complements.append(rec)
        log(f"    complément connecté : {filename}")
    if complements:
        log(f"    {len(complements)} complément(s) connecté(s).")

    if not chapters and not td_statements and not td_corrections and not complements:
        log("    aucun fichier éligible trouvé (matière tout de même enregistrée, sans contenu).")

    chapters = _dedupe_records_by_hash(chapters, repo_root)
    td_statements = _dedupe_records_by_hash(td_statements, repo_root)
    td_corrections = _dedupe_records_by_hash(td_corrections, repo_root)
    complements = _dedupe_records_by_hash(complements, repo_root)

    folder = os.path.basename(subject_dir)
    incoming = {
        "subjectMeta": {
            "name": meta.get("name", slug), "shortName": meta.get("shortName", meta.get("name", slug)),
            "prof": meta.get("prof", ""), "color": meta.get("color", "#4f6df5"),
            "sourceFolder": folder,
        },
        "sourceFolders": [folder],
        "chapters": chapters,
        "tdStatements": td_statements,
        "correctionStatements": td_corrections,
        "complements": complements,
    }
    existing = library.get(slug)
    if not existing:
        library[slug] = incoming
        return
    # Plusieurs noms de dossier peuvent désigner la même matière. Les fusionner,
    # sinon le dernier dossier parcouru efface silencieusement les TP/corrections.
    existing.setdefault("sourceFolders", [])
    if folder not in existing["sourceFolders"]:
        existing["sourceFolders"].append(folder)
    for section in ("chapters", "tdStatements", "correctionStatements", "complements"):
        records = existing.setdefault(section, [])
        rel_subject_dir = os.path.relpath(subject_dir, repo_root).replace(os.sep, "/").strip("/")
        effective_lib_dir = library_dir or (rel_subject_dir.split("/", 1)[0] if "/" in rel_subject_dir else workspace_config.DEFAULT_LIBRARY_DIR)
        prefix = f"{effective_lib_dir}/{folder}/"
        records[:] = [record for record in records if not record["file"].startswith(prefix)]
        for record in incoming[section]:
            # Les copies identiques dans les deux dossiers n'apparaissent qu'une
            # fois. Un même nom avec un contenu différent est conservé.
            duplicate = any(
                os.path.basename(old["file"]).casefold() == os.path.basename(record["file"]).casefold()
                and filecmp.cmp(os.path.join(repo_root, old["file"]), os.path.join(repo_root, record["file"]), shallow=False)
                for old in records
            )
            if duplicate:
                continue
            if record.get("id") and any(old.get("id") == record["id"] for old in records):
                record["id"] += "-" + hashlib.sha1(record["file"].encode("utf-8")).hexdigest()[:8]
            records.append(record)


def library_files(library):
    """Aplatit la bibliothèque en {chemin du fichier: (matière, libellé)}."""
    files = {}
    for slug, entry in library.items():
        subject = entry.get("subjectMeta", {}).get("shortName") or slug
        for chapter in entry.get("chapters", []):
            files[chapter["file"]] = (subject, chapter["title"])
        for td in entry.get("tdStatements", []):
            label = f"{td['label']}{td['number']}" if td["number"] is not None else td.get("title", td["label"])
            files[td["file"]] = (subject, label)
        for correction in entry.get("correctionStatements", []):
            cible = "de tous les TD" if correction["number"] is None else f"{correction['label']}{correction['number']}"
            files[correction["file"]] = (subject, f"Correction {cible}")
        for doc in entry.get("complements", []):
            files[doc["file"]] = (subject, doc["title"])
    return files


def sync_library(repo_root=REPO_ROOT, log=print, library_dir=None, semester_id=None, allow_empty=False, write_js=True):
    """Rescanne le dossier de bibliothèque actif (ou spécifié) et régénère js/data-library.js.
    Les dossiers connus gardent leurs métadonnées, un nouveau dossier devient automatiquement une matière.
    Retourne {"files", "added", "removed", "changed", "subjectsAdded", "library", "libraryDir", "semesterId"}."""
    settings_map = workspace_config.load_settings_map(repo_root)
    active_sem = workspace_config.get_active_semester(repo_root, semester_id=semester_id, settings_map=settings_map)
    resolved_semester_id = semester_id or active_sem["id"]
    if library_dir is None:
        library_dir = active_sem.get("libraryDir") or workspace_config.DEFAULT_LIBRARY_DIR
    if not workspace_config.is_safe_library_dir(library_dir):
        raise ValueError(f"Nom de dossier de bibliothèque invalide : {library_dir!r}")

    src_root = os.path.join(repo_root, library_dir)
    if not os.path.isdir(src_root):
        raise FileNotFoundError(f"Dossier introuvable : {src_root}")
    js_path = os.path.join(repo_root, "js", "data-library.js")
    prev_dir = load_existing_library_dir(js_path)
    previous_library = load_existing_library(js_path) if (prev_dir is None and library_dir == workspace_config.DEFAULT_LIBRARY_DIR) or prev_dir == library_dir else {}
    previous = library_files(previous_library)
    all_subjects = load_saved_subjects(repo_root)
    subjects = workspace_config.filter_subjects_for_semester(all_subjects, resolved_semester_id)
    profile = workspace_config.get_workspace_profile(repo_root, settings_map=settings_map)
    use_legacy_ecc = (
        profile.get("useLegacyEccSeed", True) is not False
        and (not profile or profile.get("edtAdapter", "ecc") == "ecc" or library_dir == workspace_config.DEFAULT_LIBRARY_DIR)
    )
    if profile and profile.get("useLegacyEccSeed") is False:
        use_legacy_ecc = False
    custom_patterns = profile.get("subjectPatterns") if isinstance(profile.get("subjectPatterns"), dict) else None

    # Conserve en priorité les chemins déjà utilisés afin de garder les liens des
    # cours et leurs notes, même si un deuxième dossier synonyme a été ajouté.
    preferred_folders = []
    for subject in subjects:
        preferred_folders.extend(subject_source_folders(subject, library_dir=library_dir))
    lib_prefix = library_dir + "/"
    for entry in previous_library.values():
        if entry.get("subjectMeta", {}).get("sourceFolder"):
            preferred_folders.append(entry["subjectMeta"]["sourceFolder"])
        for section in ("chapters", "tdStatements", "correctionStatements", "complements"):
            preferred_folders.extend(record["file"].split("/", 2)[1] for record in entry.get(section, [])
                                     if record.get("file", "").startswith(lib_prefix))
    preferred_folders = list(dict.fromkeys(preferred_folders))

    def folder_order(folder):
        return (preferred_folders.index(folder) if folder in preferred_folders else len(preferred_folders), folder)

    library = {}
    used_colors = [s.get("color") for s in subjects if isinstance(s.get("color"), str) and s.get("color").strip()]
    for entry in sorted(os.listdir(src_root), key=folder_order):
        full = os.path.join(src_root, entry)
        if not os.path.isdir(full) or entry.startswith((".", "_")):
            continue
        meta = resolve_folder_meta(
            entry, subjects, previous_library,
            use_legacy_ecc=use_legacy_ecc,
            custom_patterns=custom_patterns,
            used_colors=used_colors,
        )
        if meta.get("color"):
            used_colors.append(meta["color"])
        import_subject(full, meta["slug"], meta, repo_root, library, log=log, library_dir=library_dir)
    if not library and not allow_empty:
        raise ValueError(f"Aucun sous-dossier de matière trouvé dans {library_dir}/.")

    if write_js:
        os.makedirs(os.path.dirname(js_path), exist_ok=True)
        write_library(js_path, library, library_dir=library_dir)
    current = library_files(library)
    added = [{"subject": subject, "label": label, "file": file}
             for file, (subject, label) in current.items() if file not in previous]
    removed = [{"subject": subject, "label": label, "file": file}
               for file, (subject, label) in previous.items() if file not in current]
    return {"files": len(current), "added": added, "removed": removed,
            "changed": library != previous_library or prev_dir != library_dir,
            "subjectsAdded": [slug for slug in library if slug not in previous_library],
            "library": library,
            "libraryDir": library_dir,
            "semesterId": resolved_semester_id}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("dossier", nargs="?", default=None,
                         help="Dossier d'une matière, ou dossier racine (par défaut : dossier du semestre actif)")
    parser.add_argument("--library-dir", dest="library_dir", default=None,
                        help="Dossier racine de bibliothèque du semestre (ex: S8-2026-2027)")
    parser.add_argument("--semester", dest="semester_id", default=None,
                        help="Identifiant du semestre cible (ex: s8-2026-2027)")
    parser.add_argument("--slug", help="Identifiant de la matière (obligatoire si non reconnue automatiquement)")
    parser.add_argument("--name", help="Nom complet de la matière")
    parser.add_argument("--short", dest="short_name", help="Nom court de la matière")
    parser.add_argument("--prof", default="", help="Enseignant·e")
    parser.add_argument("--color", default="#4f6df5", help="Couleur (hex), ex: #4f6df5")
    args = parser.parse_args()

    repo_root = REPO_ROOT
    active_lib_dir = args.library_dir or workspace_config.get_active_library_dir(repo_root, semester_id=args.semester_id)
    src_root = os.path.abspath(args.dossier) if args.dossier else os.path.join(repo_root, active_lib_dir)

    if not os.path.isdir(src_root):
        sys.exit(
            f"Dossier introuvable : {src_root}\n"
            f"Crée le dossier {active_lib_dir}/ à la racine du projet et organise-le par matière\n"
            f"(ex: {active_lib_dir}/Algebre/Cours/...), puis relance ce script."
        )

    if not args.dossier and not args.slug:
        try:
            result = sync_library(repo_root, library_dir=args.library_dir, semester_id=args.semester_id)
        except ValueError as exc:
            sys.exit(f"{exc}\nPointe vers le dossier d'une matière, ou précise --slug et --name.")
        print(f"\nOK : js/data-library.js mis à jour ({len(result['added'])} nouveau(x) fichier(s)). Recharge le site dans ton navigateur pour voir le contenu.")
        return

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
            folder_name = os.path.basename(src_root)
            folder_slug = slugify(folder_name)
            used_colors = [
                entry.get("subjectMeta", {}).get("color", "")
                for entry in library.values()
                if entry.get("subjectMeta", {}).get("color")
            ]
            meta = {
                "slug": folder_slug,
                "name": folder_name,
                "shortName": folder_name,
                "prof": "",
                "color": pick_distinct_color(used_colors),
            }
            import_subject(src_root, folder_slug, meta, repo_root, library)

    write_library(js_path, library)
    print(f"\nOK : js/data-library.js mis à jour. Recharge le site dans ton navigateur pour voir le contenu.")


if __name__ == "__main__":
    main()
