#!/usr/bin/env python3
"""
EducMaths — configuration partagée des semestres/cycles (EV-09)
et des profils d'établissement / niveau (EV-10).

Utilisé par outils/serveur.py, outils/importer_cours.py, outils/search_index.py,
outils/rag_index.py et outils/regenerer_donnees.py.
Python stdlib uniquement.
"""
import json
import os
import re

import state_store

DEFAULT_SEMESTER_ID = "s7-2026-2027"
DEFAULT_LIBRARY_DIR = "S7-2026-2027"
DEFAULT_START_DATE = "2026-09-02"

RESERVED_TOP_DIRS = frozenset({
    "data",
    "js",
    "css",
    "img",
    "vendor",
    "outils",
    "tests",
    "docs",
    "local",
    ".git",
    ".venv",
    "__pycache__",
    "node_modules",
})

_SAFE_SEGMENT_RE = re.compile(r"^[^\\/\x00]+$")


def is_safe_library_dir(name):
    """Valide un nom de dossier racine de bibliothèque (ex: 'S7-2026-2027', 'L3_Maths')."""
    if not isinstance(name, str):
        return False
    cleaned = name.strip()
    if not cleaned or len(cleaned) > 80:
        return False
    if cleaned in (".", "..") or cleaned.startswith("."):
        return False
    if re.search(r'[\\/:*?"<>|\x00]', cleaned):
        return False
    if cleaned.lower() in RESERVED_TOP_DIRS:
        return False
    return True


def _resolve_db_and_state_paths(repo_root, db_path=None, state_path=None):
    eff_db = db_path or os.path.join(repo_root, "data", "educmaths.sqlite")
    eff_state = state_path or os.path.join(repo_root, "data", "state.json")
    return eff_db, eff_state


def settings_map_from_state(state):
    """Extrait {key: value} depuis un objet d'état complet {_app, stores: {settings: [...]}}."""
    if not isinstance(state, dict):
        return {}
    rows = state.get("stores", {}).get("settings", [])
    if not isinstance(rows, list):
        return {}
    result = {}
    for row in rows:
        if isinstance(row, dict) and row.get("key") is not None:
            result[str(row["key"])] = row.get("value")
    return result


def load_settings_map(repo_root, db_path=None, state_path=None):
    """Lit le store 'settings' depuis educmaths.sqlite ou repli data/state.json."""
    eff_db, eff_state = _resolve_db_and_state_paths(repo_root, db_path=db_path, state_path=state_path)
    if eff_db and os.path.isfile(eff_db):
        try:
            rows = state_store.load_store_items(eff_db, "settings")
            if isinstance(rows, list):
                out = {}
                for row in rows:
                    if isinstance(row, dict) and row.get("key") is not None:
                        out[str(row["key"])] = row.get("value")
                return out
        except Exception:
            pass
    if eff_state and os.path.isfile(eff_state):
        try:
            with open(eff_state, "r", encoding="utf-8") as f:
                data = json.load(f)
            return settings_map_from_state(data)
        except Exception:
            pass
    return {}


def get_default_semester(start_date=DEFAULT_START_DATE, library_dir=DEFAULT_LIBRARY_DIR):
    """Construit l'entrée du semestre historique S7 par défaut."""
    lib_dir = library_dir if is_safe_library_dir(library_dir) else DEFAULT_LIBRARY_DIR
    return {
        "id": DEFAULT_SEMESTER_ID,
        "code": "S7",
        "label": "Semestre 7",
        "cycle": "2A",
        "academicYear": "2026-2027",
        "startDate": str(start_date or DEFAULT_START_DATE).strip() or DEFAULT_START_DATE,
        "endDate": "",
        "libraryDir": lib_dir,
        "archived": False,
        "isLegacyDefault": True,
    }


def _normalize_semester(raw, fallback_start=DEFAULT_START_DATE):
    if not isinstance(raw, dict):
        return None
    sem_id = str(raw.get("id") or "").strip()
    if not sem_id:
        return None
    lib_dir = str(raw.get("libraryDir") or "").strip()
    if not is_safe_library_dir(lib_dir):
        lib_dir = DEFAULT_LIBRARY_DIR if sem_id == DEFAULT_SEMESTER_ID else ""
    code = str(raw.get("code") or sem_id).strip()
    label = str(raw.get("label") or code).strip()
    return {
        "id": sem_id,
        "code": code,
        "label": label,
        "cycle": str(raw.get("cycle") or "").strip(),
        "academicYear": str(raw.get("academicYear") or "").strip(),
        "startDate": str(raw.get("startDate") or fallback_start or DEFAULT_START_DATE).strip(),
        "endDate": str(raw.get("endDate") or "").strip(),
        "libraryDir": lib_dir or DEFAULT_LIBRARY_DIR,
        "archived": bool(raw.get("archived", False)),
        "isLegacyDefault": bool(raw.get("isLegacyDefault", sem_id == DEFAULT_SEMESTER_ID)),
    }


def get_semesters(repo_root, db_path=None, state_path=None, settings_map=None):
    """Renvoie la liste normalisée des semestres configurés (au moins le semestre S7 par défaut)."""
    smap = settings_map if settings_map is not None else load_settings_map(repo_root, db_path=db_path, state_path=state_path)
    legacy_start = str(smap.get("semestre_start") or DEFAULT_START_DATE).strip() or DEFAULT_START_DATE
    raw_list = smap.get("semesters")
    semesters = []
    seen = set()
    if isinstance(raw_list, list):
        for item in raw_list:
            norm = _normalize_semester(item, fallback_start=legacy_start)
            if norm and norm["id"] not in seen:
                seen.add(norm["id"])
                semesters.append(norm)
    if not semesters:
        semesters.append(get_default_semester(start_date=legacy_start))
    return semesters


def get_active_semester(repo_root, semester_id=None, db_path=None, state_path=None, settings_map=None):
    """Résout le semestre demandé ou actif (repli sur le 1er non archivé ou le 1er)."""
    smap = settings_map if settings_map is not None else load_settings_map(repo_root, db_path=db_path, state_path=state_path)
    semesters = get_semesters(repo_root, db_path=db_path, state_path=state_path, settings_map=smap)
    target_id = str(semester_id or "").strip() or str(smap.get("activeSemesterId") or "").strip()
    if target_id and target_id != "all":
        for sem in semesters:
            if sem["id"] == target_id:
                return sem
    for sem in semesters:
        if not sem.get("archived"):
            return sem
    return semesters[0]


def get_active_library_dir(repo_root, semester_id=None, default_dir=DEFAULT_LIBRARY_DIR, db_path=None, state_path=None, settings_map=None):
    """Renvoie le nom de dossier racine de bibliothèque du semestre actif ou demandé."""
    sem = get_active_semester(
        repo_root, semester_id=semester_id, db_path=db_path, state_path=state_path, settings_map=settings_map
    )
    lib_dir = sem.get("libraryDir") if sem else None
    if is_safe_library_dir(lib_dir):
        return lib_dir
    return default_dir


def get_semester_library_dir_map(repo_root, db_path=None, state_path=None, settings_map=None):
    """Renvoie {semester_id: libraryDir}."""
    semesters = get_semesters(repo_root, db_path=db_path, state_path=state_path, settings_map=settings_map)
    return {sem["id"]: sem["libraryDir"] for sem in semesters if is_safe_library_dir(sem.get("libraryDir"))}


def get_all_library_dirs(repo_root, default_dir=DEFAULT_LIBRARY_DIR, db_path=None, state_path=None, settings_map=None):
    """Liste dédupliquée des dossiers de bibliothèque configurés (inclut default_dir s'il existe)."""
    semesters = get_semesters(repo_root, db_path=db_path, state_path=state_path, settings_map=settings_map)
    dirs = []
    seen = set()
    for sem in semesters:
        d = sem.get("libraryDir")
        if is_safe_library_dir(d) and d not in seen:
            seen.add(d)
            dirs.append(d)
    if is_safe_library_dir(default_dir) and default_dir not in seen:
        if os.path.isdir(os.path.join(repo_root, default_dir)) or not dirs:
            seen.add(default_dir)
            dirs.append(default_dir)
    return dirs or [default_dir]


def subject_semester_id(subject):
    """Renvoie le semesterId d'une matière (avec repli sur DEFAULT_SEMESTER_ID)."""
    if isinstance(subject, dict):
        sid = str(subject.get("semesterId") or "").strip()
        if sid:
            return sid
    return DEFAULT_SEMESTER_ID


def filter_subjects_for_semester(subjects, semester_id):
    """Filtre les matières pour un semestre donné ('all' ou vide conserve tout)."""
    if not semester_id or semester_id == "all":
        return list(subjects or [])
    return [s for s in (subjects or []) if isinstance(s, dict) and subject_semester_id(s) == semester_id]


def extract_library_parts(rel_path, known_dirs=None):
    """Extrait (libraryDir, subjectFolder) depuis '<libDir>/<folder>/...' si sûr."""
    if not isinstance(rel_path, str):
        return None, None
    cleaned = rel_path.replace("\\", "/").lstrip("/")
    parts = cleaned.split("/")
    if len(parts) < 3:
        return None, None
    lib_dir, folder = parts[0], parts[1]
    if not is_safe_library_dir(lib_dir):
        return None, None
    if known_dirs is not None and lib_dir not in known_dirs:
        return None, None
    if not folder or folder in (".", "..") or not _SAFE_SEGMENT_RE.match(folder):
        return None, None
    return lib_dir, folder


def get_workspace_profile(repo_root, db_path=None, state_path=None, settings_map=None):
    """Renvoie le profil d'espace de travail (workspaceProfile) ou {}."""
    smap = settings_map if settings_map is not None else load_settings_map(repo_root, db_path=db_path, state_path=state_path)
    prof = smap.get("workspaceProfile")
    return prof if isinstance(prof, dict) else {}


def deleted_slugs_for_semester(settings_map, semester_id):
    """Renvoie l'ensemble des slugs supprimés pour un semestre donné."""
    smap = settings_map or {}
    key = "deletedSubjectSlugs" if semester_id == DEFAULT_SEMESTER_ID else f"deletedSubjectSlugs::{semester_id}"
    val = smap.get(key)
    if isinstance(val, list):
        return {str(x) for x in val if x}
    return set()
