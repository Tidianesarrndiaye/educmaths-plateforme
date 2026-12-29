#!/usr/bin/env python3
"""
EducMaths — moteur de recherche globale transversale (EV-02).

Indexe en mémoire (avec cache invalidé automatiquement) les matières, titres de
cours, notes Markdown (.md), résumés (disque + repli SQLite) et supports de
bibliothèque (Cours, TD/TP, Corrections, Compléments), en respectant strictement
toutes les exclusions de la plateforme.
"""
import os
import re
import threading
import time
import unicodedata
import urllib.parse

import importer_cours  # outils/importer_cours.py
import state_store  # outils/state_store.py
import workspace_config  # outils/workspace_config.py

LIBRARY_DIR_NAME = "S7-2026-2027"
LIBRARY_PREFIX = LIBRARY_DIR_NAME + "/"

_SAFE_SEGMENT_RE = re.compile(r"^[^\\/\x00]+$")

_SEARCH_TYPE_PRIORITY = {
    "subject": 5,
    "course": 4,
    "note": 3,
    "resume": 2,
    "support": 1,
}

_SEARCH_MAX_FILE_BYTES = 512 * 1024

_SEARCH_STOPWORDS = frozenset({
    "a", "au", "aux", "avec", "ce", "ces", "cet", "cette", "d", "dans", "de", "des", "du",
    "en", "est", "et", "etre", "il", "ils", "elle", "elles", "l", "la", "le", "les", "leur",
    "leurs", "ma", "mais", "me", "mes", "mon", "n", "ne", "ni", "nos", "notre", "nous", "on",
    "ou", "par", "pas", "plus", "pour", "qu", "que", "quel", "quelle", "quelles", "quels",
    "qui", "quoi", "s", "sa", "sans", "se", "ses", "si", "son", "sont", "sur", "t", "ta",
    "te", "tes", "ton", "un", "une", "vos", "votre", "vous", "y",
})

_search_cache_lock = threading.RLock()
_search_corpus_cache = {}
_SEARCH_CACHE_TTL_SEC = 15.0


def invalidate_search_cache():
    with _search_cache_lock:
        _search_corpus_cache.clear()


def _safe_segment(value):
    value = (value or "").strip()
    if not value or value in (".", "..") or not _SAFE_SEGMENT_RE.match(value):
        raise ValueError(f"segment de chemin invalide : {value!r}")
    return value


def _slugify_note_title(title):
    base = re.sub(r'[\\/:*?"<>|\x00]', "", title or "").strip()
    base = re.sub(r"\s+", " ", base)
    return base or "Note sans titre"


def _normalize_search_text(text):
    raw = unicodedata.normalize("NFKD", str(text or ""))
    stripped = "".join(ch for ch in raw if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", stripped.lower()).strip()


def _tokenize_search_query(query):
    norm = _normalize_search_text(query)
    if not norm:
        return "", []
    raw_tokens = [tok for tok in re.split(r"[^a-z0-9]+", norm) if tok]
    if not raw_tokens:
        return norm, [norm]
    significant = [tok for tok in raw_tokens if tok not in _SEARCH_STOPWORDS and len(tok) >= 2]
    chosen = significant if significant else raw_tokens
    return norm, list(dict.fromkeys(chosen))


def _compile_token_patterns(tokens):
    # Correspondance sur début de mot : "de" ne correspond pas à "modeles"
    return [(tok, re.compile(rf"(?<![a-z0-9]){re.escape(tok)}")) for tok in tokens]


def _score_search_match(norm_query, token_patterns, phrase_pat=None, norm_title="", norm_extra="", norm_body="", norm_combined="", item_type="support"):
    if not token_patterns:
        return 0
    combined = norm_combined or f"{norm_title} {norm_extra} {norm_body}"
    # Pré-filtre C ultra-rapide avant la regex de début de mot
    for tok, _pat in token_patterns:
        if tok not in combined:
            return 0
    for _tok, pat in token_patterns:
        if not pat.search(combined):
            return 0

    score = _SEARCH_TYPE_PRIORITY.get(item_type, 0)
    if norm_title == norm_query:
        score += 140
    elif norm_title.startswith(norm_query):
        score += 90
    elif norm_query in norm_title:
        score += 65

    if phrase_pat is not None:
        if norm_query in norm_title and phrase_pat.search(norm_title):
            score += 45
        elif norm_body and norm_query in norm_body and phrase_pat.search(norm_body):
            score += 55
    elif norm_body and norm_query in norm_body:
        score += 30

    title_hits = 0
    for tok, pat in token_patterns:
        if tok in norm_title and pat.search(norm_title):
            score += 20
            title_hits += 1
        elif tok in norm_extra and pat.search(norm_extra):
            score += 10
        elif tok in norm_body and pat.search(norm_body):
            score += 6

    if title_hits == len(token_patterns):
        score += 25
    return score


def _clean_snippet_text(raw_text):
    text = str(raw_text or "")
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s+", "", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"__(.+?)__", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


def _extract_search_snippet(cleaned, norm_str, norm_query, token_patterns, phrase_prefix_pat=None, max_len=160):
    if not cleaned:
        return ""

    hit_pos = -1
    # 1. Priorité à la phrase exacte (ex. "fonction de densite") dans norm_str déjà pré-calculé
    if phrase_prefix_pat is not None and norm_query in norm_str:
        m_phrase = phrase_prefix_pat.search(norm_str)
        if m_phrase:
            hit_pos = m_phrase.start()

    # 2. Sinon, choisir la fenêtre où le maximum de mots-clés significatifs coexistent
    if hit_pos == -1:
        occurrences = []
        for tok, pat in token_patterns:
            if tok not in norm_str:
                continue
            for m in pat.finditer(norm_str):
                occurrences.append((m.start(), tok))
                if len(occurrences) >= 120:
                    break
        if occurrences:
            occurrences.sort(key=lambda pair: pair[0])
            best_count = 0
            best_span = float("inf")
            best_pos = occurrences[0][0]
            for i, (pos_i, _) in enumerate(occurrences):
                seen = set()
                last_pos = pos_i
                for j in range(i, len(occurrences)):
                    pos_j, tok_j = occurrences[j]
                    if pos_j - pos_i > max_len:
                        break
                    seen.add(tok_j)
                    last_pos = pos_j
                count = len(seen)
                span = last_pos - pos_i
                if count > best_count or (count == best_count and span < best_span):
                    best_count = count
                    best_span = span
                    best_pos = pos_i
                    if best_count == len(token_patterns) and best_span <= max_len // 2:
                        break
            hit_pos = best_pos

    if hit_pos == -1:
        return cleaned[:max_len] + ("…" if len(cleaned) > max_len else "")

    # Projection O(1) de hit_pos (dans norm_str) vers cleaned (quasi 1-pour-1 après normalisation NFC/NFKD)
    if norm_str:
        orig_pos = min(len(cleaned) - 1, int(hit_pos * len(cleaned) / len(norm_str)))
    else:
        orig_pos = 0
    half = max_len // 3
    start = max(0, orig_pos - half)
    end = min(len(cleaned), start + max_len)
    if start > 0:
        space = cleaned.find(" ", start, orig_pos)
        if space != -1 and space - start < 24:
            start = space + 1
    if end < len(cleaned):
        space = cleaned.rfind(" ", orig_pos, end)
        if space != -1 and end - space < 24:
            end = space
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(cleaned) else ""
    return f"{prefix}{cleaned[start:end].strip()}{suffix}"


def _file_kind_from_path(file_path):
    ext = os.path.splitext(str(file_path or ""))[1].lower().lstrip(".")
    if ext == "pdf":
        return "pdf"
    if ext in ("png", "jpg", "jpeg", "gif", "webp", "svg"):
        return "image"
    if ext in ("md", "txt"):
        return "text"
    return "other"


def _build_viewer_url(file_path, name, slug=None, course_id=None):
    kind = _file_kind_from_path(file_path)
    # Les PDF passent par lecteur.html pour afficher le remplacement de source et le chat contextuel.
    if kind in ("image", "text"):
        return "/".join(urllib.parse.quote(seg, safe="") for seg in str(file_path).split("/"))
    params = {
        "src": file_path,
        "kind": kind,
        "name": name or os.path.basename(file_path),
    }
    if slug:
        params["slug"] = slug
    if slug and course_id:
        params["cid"] = course_id
    return "lecteur.html?" + urllib.parse.urlencode(params)


def _read_text_file_safe(path, max_bytes=_SEARCH_MAX_FILE_BYTES):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return f.read(max_bytes)
    except OSError:
        return ""


def _resolve_subject_library_entries(subject, library):
    slug = subject.get("slug") or ""
    aliases = set(subject.get("libraryAliases") or [])
    folders = set(importer_cours.subject_source_folders(subject))
    matched = []
    for lib_slug, entry in (library or {}).items():
        if not isinstance(entry, dict):
            continue
        entry_folders = set(entry.get("sourceFolders") or [])
        meta_folder = (entry.get("subjectMeta") or {}).get("sourceFolder")
        if meta_folder:
            entry_folders.add(meta_folder)
        if lib_slug == slug or lib_slug in aliases or (folders and entry_folders and folders.intersection(entry_folders)):
            matched.append(entry)
    return matched


def _safe_mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0.0


def _build_search_corpus(repo_root, db_path, state_path=None, log=None, semester_id=None):
    """Construit le corpus normalisé en mémoire (matières, cours, notes .md, résumés, supports)."""
    if state_path:
        state_store.migrate_json_if_needed(db_path, state_path, repo_root=repo_root, log=log)

    settings_rows = state_store.load_store_items(db_path, "settings") if os.path.exists(db_path) else []
    settings_map = {}
    for row in settings_rows:
        if isinstance(row, dict) and row.get("key") is not None:
            settings_map[str(row["key"])] = row.get("value")

    semesters = workspace_config.get_semesters(repo_root, settings_map=settings_map)
    semester_by_id = {sem["id"]: sem for sem in semesters}
    include_all_semesters = semester_id == "all"
    target_sem = None if include_all_semesters else workspace_config.get_active_semester(
        repo_root, semester_id=semester_id, settings_map=settings_map
    )
    target_sem_id = target_sem["id"] if target_sem else None

    deleted_by_sem = {
        sem_id: workspace_config.deleted_slugs_for_semester(settings_map, sem_id)
        for sem_id in semester_by_id
    }
    default_deleted = workspace_config.deleted_slugs_for_semester(settings_map, workspace_config.DEFAULT_SEMESTER_ID)

    raw_subjects = state_store.load_store_items(db_path, "subjects") if os.path.exists(db_path) else []
    subjects = []
    for s in raw_subjects:
        if not isinstance(s, dict) or not s.get("slug"):
            continue
        sem_id = workspace_config.subject_semester_id(s)
        if not include_all_semesters and sem_id != target_sem_id:
            continue
        deleted_set = deleted_by_sem.get(sem_id, default_deleted)
        if s.get("slug") in deleted_set:
            continue
        subjects.append(s)

    library_js_path = os.path.join(repo_root, "js", "data-library.js")
    library_dir_js = importer_cours.load_existing_library_dir(library_js_path) or LIBRARY_DIR_NAME
    library = importer_cours.load_existing_library(library_js_path)
    active_lib_dir = target_sem["libraryDir"] if target_sem else LIBRARY_DIR_NAME

    if not subjects and library and (include_all_semesters or library_dir_js == active_lib_dir):
        fallback_sem_id = target_sem_id or workspace_config.DEFAULT_SEMESTER_ID
        deleted_set = deleted_by_sem.get(fallback_sem_id, default_deleted)
        for lib_slug, entry in library.items():
            if lib_slug in deleted_set or not isinstance(entry, dict):
                continue
            meta = entry.get("subjectMeta") or {}
            subjects.append({
                "slug": lib_slug,
                "semesterId": fallback_sem_id,
                "name": meta.get("name") or lib_slug,
                "shortName": meta.get("shortName") or meta.get("name") or lib_slug,
                "prof": meta.get("prof") or "",
                "color": meta.get("color") or "#4f6df5",
                "sourceFolders": entry.get("sourceFolders") or ([meta["sourceFolder"]] if meta.get("sourceFolder") else []),
                "courses": [
                    {
                        "id": ch.get("id"),
                        "title": ch.get("title") or ch.get("id"),
                        "type": "cours",
                        "libraryFile": ch.get("file"),
                        "libraryKind": ch.get("kind"),
                    }
                    for ch in (entry.get("chapters") or [])
                    if isinstance(ch, dict) and ch.get("id")
                ],
            })

    progress_by_key = {}
    raw_progress = state_store.load_store_items(db_path, "progress") if os.path.exists(db_path) else []
    for entry in raw_progress:
        if isinstance(entry, dict) and entry.get("key"):
            progress_by_key[entry["key"]] = entry

    corpus = []

    for subject in subjects:
        slug = subject["slug"]
        subj_sem_id = workspace_config.subject_semester_id(subject)
        subj_sem = semester_by_id.get(subj_sem_id)
        subj_sem_code = subj_sem["code"] if subj_sem else ""
        lib_dir_name = (subj_sem["libraryDir"] if subj_sem and workspace_config.is_safe_library_dir(subj_sem.get("libraryDir")) else LIBRARY_DIR_NAME)
        library_root = os.path.join(repo_root, lib_dir_name)
        library_prefix = lib_dir_name + "/"
        subj_name = subject.get("name") or slug
        subj_short = subject.get("shortName") or subj_name
        subj_color = subject.get("color") or "#4f6df5"
        subj_prof = subject.get("prof") or ""
        courses = [c for c in (subject.get("courses") or []) if isinstance(c, dict) and c.get("id")]

        excluded_chapter_ids = set(subject.get("excludedLibraryIds") or [])
        excluded_td_files = set(subject.get("excludedTdFiles") or [])
        excluded_corr_files = set(subject.get("excludedCorrectionFiles") or [])
        excluded_comp_files = set(subject.get("excludedComplementFiles") or [])

        # 1. Matière
        corpus.append({
            "norm_title": _normalize_search_text(f"{subj_short} {subj_name}"),
            "norm_extra": _normalize_search_text(f"{subj_prof} {slug}"),
            "norm_body": "",
            "raw_body": "",
            "item": {
                "type": "subject",
                "typeLabel": "Matière",
                "subjectSlug": slug,
                "subjectName": subj_name,
                "subjectShortName": subj_short,
                "subjectColor": subj_color,
                "semesterId": subj_sem_id,
                "semesterCode": subj_sem_code,
                "title": subj_name,
                "subtitle": subj_prof or f"{len(courses)} cours",
                "snippet": "",
                "url": f"matiere.html?slug={urllib.parse.quote(slug)}",
                "openInNewTab": False,
            },
        })

        courses_by_slug_title = {}
        seen_course_support_files = set()
        for course in courses:
            cid = course["id"]
            ctitle = course.get("title") or cid
            courses_by_slug_title[_slugify_note_title(ctitle)] = course

            lib_file = course.get("libraryFile") or ""
            lib_basename = os.path.basename(lib_file) if lib_file else ""
            # 2. Titre de cours
            corpus.append({
                "norm_title": _normalize_search_text(ctitle),
                "norm_extra": _normalize_search_text(f"{subj_short} {subj_name} {lib_basename} {course.get('date') or ''}"),
                "norm_body": "",
                "raw_body": "",
                "item": {
                    "type": "course",
                    "typeLabel": "Cours",
                    "subjectSlug": slug,
                    "subjectName": subj_name,
                    "subjectShortName": subj_short,
                    "subjectColor": subj_color,
                    "semesterId": subj_sem_id,
                    "semesterCode": subj_sem_code,
                    "courseId": cid,
                    "courseTitle": ctitle,
                    "title": ctitle,
                    "subtitle": lib_basename or (course.get("date") or subj_short),
                    "snippet": "",
                    "url": f"cours.html?slug={urllib.parse.quote(slug)}&id={urllib.parse.quote(cid)}",
                    "openInNewTab": False,
                },
            })

            if lib_file and cid not in excluded_chapter_ids and lib_file not in seen_course_support_files:
                seen_course_support_files.add(lib_file)
                sup_label = lib_basename or ctitle
                corpus.append({
                    "norm_title": _normalize_search_text(sup_label),
                    "norm_extra": _normalize_search_text(f"cours {ctitle} {subj_short}"),
                    "norm_body": "",
                    "raw_body": "",
                    "item": {
                        "type": "support",
                        "typeLabel": "Support · Cours",
                        "subType": "cours",
                        "subjectSlug": slug,
                        "subjectName": subj_name,
                        "subjectShortName": subj_short,
                        "subjectColor": subj_color,
                        "semesterId": subj_sem_id,
                        "semesterCode": subj_sem_code,
                        "courseId": cid,
                        "courseTitle": ctitle,
                        "file": lib_file,
                        "title": sup_label,
                        "subtitle": f"Cours · {ctitle}",
                        "snippet": "",
                        "url": _build_viewer_url(lib_file, ctitle, slug=slug, course_id=cid),
                        "openInNewTab": True,
                    },
                })

        subject_folders = list(importer_cours.subject_source_folders(subject, library_dir=lib_dir_name))
        for course in courses:
            sf = course.get("sourceFolder")
            if sf and sf not in subject_folders:
                subject_folders.append(sf)
        if not subject_folders:
            fallback_folder = _slugify_note_title(subj_short or subj_name or slug)
            if os.path.isdir(os.path.join(library_root, fallback_folder)):
                subject_folders.append(fallback_folder)

        # 3. Notes Markdown sur disque
        seen_notes = set()
        for folder in subject_folders:
            try:
                safe_folder = _safe_segment(folder)
            except ValueError:
                continue
            notes_dir = os.path.join(library_root, safe_folder, "notes")
            if not os.path.isdir(notes_dir):
                continue
            for filename in sorted(os.listdir(notes_dir)):
                if not filename.lower().endswith(".md"):
                    continue
                full_path = os.path.join(notes_dir, filename)
                if not os.path.isfile(full_path):
                    continue
                dedup_key = (safe_folder, filename)
                if dedup_key in seen_notes:
                    continue
                seen_notes.add(dedup_key)

                stem = filename[:-3]
                if " — " in stem:
                    course_prefix, note_title = stem.split(" — ", 1)
                else:
                    course_prefix, note_title = "", stem
                matched_course = courses_by_slug_title.get(course_prefix)
                cid = matched_course["id"] if matched_course else None
                ctitle = (matched_course.get("title") if matched_course else course_prefix) or ""

                content = _read_text_file_safe(full_path)
                if cid:
                    url = (
                        f"cours.html?slug={urllib.parse.quote(slug)}"
                        f"&id={urllib.parse.quote(cid)}"
                        f"&tab=contenu&note={urllib.parse.quote(filename)}"
                    )
                    open_new = False
                else:
                    rel_path = f"{library_prefix}{safe_folder}/notes/{filename}"
                    url = _build_viewer_url(rel_path, note_title, slug=slug)
                    open_new = True

                clean_body = _clean_snippet_text(content)
                norm_body = _normalize_search_text(clean_body)
                norm_title = _normalize_search_text(note_title)
                norm_extra = _normalize_search_text(f"{ctitle} {subj_short}")
                corpus.append({
                    "norm_title": norm_title,
                    "norm_extra": norm_extra,
                    "norm_body": norm_body,
                    "norm_combined": f"{norm_title} {norm_extra} {norm_body}",
                    "clean_body": clean_body,
                    "item": {
                        "type": "note",
                        "typeLabel": "Note",
                        "subjectSlug": slug,
                        "subjectName": subj_name,
                        "subjectShortName": subj_short,
                        "subjectColor": subj_color,
                        "semesterId": subj_sem_id,
                        "semesterCode": subj_sem_code,
                        "courseId": cid,
                        "courseTitle": ctitle,
                        "noteName": filename,
                        "title": note_title,
                        "subtitle": ctitle or subj_short,
                        "snippet": "",
                        "url": url,
                        "openInNewTab": open_new,
                    },
                })

        # 4. Résumés (disque + repli SQLite, dédupliqués par titre/fichier et cours)
        seen_resume_keys = set()
        for course in courses:
            cid = course["id"]
            ctitle = course.get("title") or cid
            safe_title = _slugify_note_title(ctitle)
            dedup_resume = (slug, safe_title.lower())
            if dedup_resume in seen_resume_keys:
                continue
            resume_text = ""

            candidate_folders = []
            if course.get("sourceFolder"):
                candidate_folders.append(course["sourceFolder"])
            for sf in subject_folders:
                if sf not in candidate_folders:
                    candidate_folders.append(sf)

            for folder in candidate_folders:
                try:
                    safe_folder = _safe_segment(folder)
                except ValueError:
                    continue
                candidate_path = os.path.join(library_root, safe_folder, "resumes", f"{safe_title}.md")
                if os.path.isfile(candidate_path):
                    resume_text = _read_text_file_safe(candidate_path)
                    if resume_text.strip():
                        break

            if not resume_text.strip():
                prog = progress_by_key.get(f"{slug}::{cid}") or {}
                resume_obj = prog.get("resume")
                if isinstance(resume_obj, dict):
                    resume_text = str(resume_obj.get("text") or "")
                elif isinstance(resume_obj, str):
                    resume_text = resume_obj

            if not resume_text.strip():
                continue
            seen_resume_keys.add(dedup_resume)

            clean_resume = _clean_snippet_text(resume_text)
            norm_resume = _normalize_search_text(clean_resume)
            norm_rtitle = _normalize_search_text(f"Résumé — {ctitle}")
            norm_rextra = _normalize_search_text(f"{subj_short} {subj_name}")
            corpus.append({
                "norm_title": norm_rtitle,
                "norm_extra": norm_rextra,
                "norm_body": norm_resume,
                "norm_combined": f"{norm_rtitle} {norm_rextra} {norm_resume}",
                "clean_body": clean_resume,
                "item": {
                    "type": "resume",
                    "typeLabel": "Résumé",
                    "subjectSlug": slug,
                    "subjectName": subj_name,
                    "subjectShortName": subj_short,
                    "subjectColor": subj_color,
                    "semesterId": subj_sem_id,
                    "semesterCode": subj_sem_code,
                    "courseId": cid,
                    "courseTitle": ctitle,
                    "title": f"Résumé — {ctitle}",
                    "subtitle": ctitle,
                    "snippet": "",
                    "url": f"cours.html?slug={urllib.parse.quote(slug)}&id={urllib.parse.quote(cid)}&tab=resume",
                    "openInNewTab": False,
                },
            })

        # 5. Supports de bibliothèque (TD/TP, Corrections, Compléments) en respectant les exclusions
        seen_support_files = set(seen_course_support_files)
        lib_entries = _resolve_subject_library_entries(subject, library) if (library_dir_js == lib_dir_name or not library_js_path) else []
        if not lib_entries and not include_all_semesters:
            lib_entries = _resolve_subject_library_entries(subject, library) if library_dir_js == lib_dir_name else []
        support_specs = [
            ("tdStatements", excluded_td_files, "td", "Support · TD/TP", "TD/TP"),
            ("correctionStatements", excluded_corr_files, "correction", "Support · Correction", "Corrections"),
            ("complements", excluded_comp_files, "complement", "Support · Complément", "Compléments"),
        ]
        for lib_entry in lib_entries:
            for key_name, excluded_set, sub_type, type_label, section_label in support_specs:
                for item in lib_entry.get(key_name) or []:
                    if not isinstance(item, dict):
                        continue
                    file_path = item.get("file") or ""
                    if not file_path or file_path in excluded_set or file_path in seen_support_files:
                        continue
                    seen_support_files.add(file_path)
                    label = item.get("label") or os.path.basename(file_path)
                    basename = os.path.basename(file_path)
                    corpus.append({
                        "norm_title": _normalize_search_text(label),
                        "norm_extra": _normalize_search_text(f"{basename} {section_label} {subj_short} {subj_name}"),
                        "norm_body": "",
                        "raw_body": "",
                        "item": {
                            "type": "support",
                            "typeLabel": type_label,
                            "subType": sub_type,
                            "subjectSlug": slug,
                            "subjectName": subj_name,
                            "subjectShortName": subj_short,
                            "subjectColor": subj_color,
                            "semesterId": subj_sem_id,
                            "semesterCode": subj_sem_code,
                            "file": file_path,
                            "title": label,
                            "subtitle": f"{section_label} · {basename}",
                            "snippet": "",
                            "url": _build_viewer_url(file_path, label, slug=slug),
                            "openInNewTab": True,
                        },
                    })

    return corpus


def _get_search_corpus(repo_root, db_path, state_path=None, log=None, semester_id=None):
    key = (os.path.abspath(repo_root), os.path.abspath(db_path), str(semester_id or ""))
    lib_path = os.path.join(repo_root, "js", "data-library.js")
    sig = (state_store.get_state_revision(db_path, json_path=state_path), _safe_mtime(lib_path))
    now = time.monotonic()
    with _search_cache_lock:
        cached = _search_corpus_cache.get(key)
        if cached and cached["sig"] == sig and (now - cached["builtAt"]) < _SEARCH_CACHE_TTL_SEC:
            return cached["corpus"]
    corpus = _build_search_corpus(repo_root, db_path, state_path=state_path, log=log, semester_id=semester_id)
    with _search_cache_lock:
        _search_corpus_cache[key] = {"sig": sig, "builtAt": now, "corpus": corpus}
    return corpus


def global_search(query, type_filter="all", slug_filter=None, limit=80, repo_root=None, db_path=None, state_path=None, semester_id=None, log=None):
    """Recherche transversale locale : matières, cours, notes .md, résumés et supports."""
    if not repo_root:
        raise ValueError("repo_root requis")
    if not db_path:
        db_path = os.path.join(repo_root, "data", "educmaths.sqlite")
    norm_query, tokens = _tokenize_search_query(query)
    empty_counts = {"all": 0, "subject": 0, "course": 0, "note": 0, "resume": 0, "support": 0}
    if not tokens:
        return {"query": str(query or "").strip(), "results": [], "counts": empty_counts, "total": 0}

    token_patterns = _compile_token_patterns(tokens)
    phrase_pat = re.compile(rf"(?<![a-z0-9]){re.escape(norm_query)}(?![a-z0-9])") if len(norm_query) >= 3 else None
    phrase_prefix_pat = re.compile(rf"(?<![a-z0-9]){re.escape(norm_query)}") if len(norm_query) >= 3 else None
    corpus = _get_search_corpus(repo_root, db_path, state_path=state_path, log=log, semester_id=semester_id)
    scored_entries = []

    for entry in corpus:
        item = entry["item"]
        if slug_filter and item["subjectSlug"] != slug_filter:
            continue
        score = _score_search_match(
            norm_query,
            token_patterns,
            phrase_pat=phrase_pat,
            norm_title=entry["norm_title"],
            norm_extra=entry["norm_extra"],
            norm_body=entry["norm_body"],
            norm_combined=entry.get("norm_combined", ""),
            item_type=item["type"],
        )
        if score <= 0:
            continue
        scored_entries.append((score, entry))

    scored_entries.sort(key=lambda pair: (-pair[0], pair[1]["item"]["subjectName"].lower(), pair[1]["item"]["title"].lower()))

    counts = {"all": len(scored_entries), "subject": 0, "course": 0, "note": 0, "resume": 0, "support": 0}
    for _score, entry in scored_entries:
        t = entry["item"]["type"]
        if t in counts:
            counts[t] += 1

    norm_type = (type_filter or "all").strip().lower()
    if norm_type and norm_type != "all":
        filtered_entries = [pair for pair in scored_entries if pair[1]["item"]["type"] == norm_type]
    else:
        filtered_entries = scored_entries

    safe_limit = max(1, min(int(limit or 80), 200))
    results = []
    for score, entry in filtered_entries[:safe_limit]:
        matched = dict(entry["item"])
        matched["score"] = score
        clean_body = entry.get("clean_body") or ""
        if clean_body:
            matched["snippet"] = _extract_search_snippet(
                clean_body, entry["norm_body"], norm_query, token_patterns, phrase_prefix_pat=phrase_prefix_pat
            )
        results.append(matched)

    return {
        "query": str(query or "").strip(),
        "results": results,
        "counts": counts,
        "total": len(filtered_entries),
    }
