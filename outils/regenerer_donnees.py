#!/usr/bin/env python3
"""
Regénère js/data-schedule.js et js/data-subjects.js à partir d'un nouveau
fichier Excel d'emploi du temps (même format que celui de l'ECC Casablanca :
un onglet par semaine, colonnes Lun/Mar/Mer/Jeu/Ven, 4 créneaux horaires/jour).

Usage :
    pip install openpyxl
    python3 regenerer_donnees.py chemin/vers/EDT.xlsx

Cela écrit js/data-schedule.js et js/data-subjects.js (à côté de ce script,
dans le dossier js/ du site) en écrasant les anciens.

Pour ajouter/modifier les matières détectées automatiquement, édite le
dictionnaire SUBJECT_META et les motifs de correspondance ci-dessous.
"""
import sys, os, json, re, datetime, argparse
import unicodedata

try:
    import openpyxl
except ImportError:
    sys.exit("openpyxl manquant : lance `pip install openpyxl` puis réessaie.")

DAY_RE = re.compile(r'^(lun|mar|mer|jeu|ven|sam|dim)', re.IGNORECASE)
TIME_RE = re.compile(r'\d{1,2}h\d{0,2}')
SKIP_TEXT = {'pause', 'déjeuner', 'dejeuner'}
DAY_OFFSET = {'lun': 0, 'mar': 1, 'mer': 2, 'jeu': 3, 'ven': 4, 'sam': 5, 'dim': 6}


def day_to_offset(day):
    """Robuste face au format exact du jour ('Lundi', 'Lun', ...) : on ne
    se base que sur les 3 premières lettres, comme DAY_RE à la détection."""
    if not day:
        return 0
    return DAY_OFFSET.get(day.strip()[:3].lower(), 0)

# Matières reconnues automatiquement dans le texte des cellules (regex insensibles à la casse).
# Ajoute une entrée pour chaque matière que tu veux extraire automatiquement.
SUBJECT_META = {
    'bifurcation': {
        'pattern': r'bifurcation',
        'name': 'Instabilité et bifurcation de structures minces',
        'shortName': 'Bifurcation', 'prof': 'N. Damil', 'color': '#4f6df5',
    },
    'edp': {
        'pattern': r'(aux\s+d[ée]riv[ée]es\s+partielles|\bEDP\b)',
        'name': 'Équations aux dérivées partielles',
        'shortName': 'EDP', 'prof': 'B. Bensiali', 'color': '#0ea5a3',
    },
    'optim-stochastique': {
        'pattern': r'optimisation\s+stochastique',
        'name': 'Optimisation Stochastique',
        'shortName': 'Optim. Stochastique', 'prof': 'G. Talbi', 'color': '#8b5cf6',
    },
}


def clean(v):
    if v is None:
        return None
    if isinstance(v, datetime.datetime):
        return v.strftime('%d-%m-%Y')
    s = str(v).strip()
    return s if s else None


def is_relevant_elective(text, profile=None):
    if isinstance(profile, dict):
        adapter = profile.get("edtAdapter")
        elective_cfg = profile.get("electiveFilter")
        if adapter == "generic" or (isinstance(elective_cfg, dict) and elective_cfg.get("enabled") is False):
            return True
    match = re.match(r'^\s*(CR|DR|DI)\s*[-–]?\s*(\d+)', text, re.IGNORECASE)
    if not match:
        return True
    if match.group(1).upper() != 'DI' or match.group(2) != '3':
        return False
    normalized = ''.join(
        char for char in unicodedata.normalize('NFD', text.lower())
        if unicodedata.category(char) != 'Mn'
    )
    return 'nouvelles technologies pour la mobilite terrestre' in normalized


def parse_time(t):
    t = re.sub(r'\s+', ' ', t).strip()
    parts = t.split(' à ')
    return f"{parts[0].strip()}-{parts[1].strip()}" if len(parts) == 2 else t


def extract_room(text):
    m = re.search(r'(Amphi\d|Gymnase|[A-Z]\d{3}|[A-Z]\d{2}\b)\s*$', text.strip())
    return m.group(1) if m else None


def extract_weeks(path, profile=None):
    wb = openpyxl.load_workbook(path, data_only=True)
    weeks = []
    for sheetname in wb.sheetnames:
        if sheetname.lower().startswith('feuil'):
            continue
        ws = wb[sheetname]
        max_r = min(ws.max_row, 40)
        max_c = min(ws.max_column, 14)

        header_row, day_cols = None, {}
        for r in range(1, max_r + 1):
            found = {}
            for c in range(1, max_c + 1):
                v = ws.cell(row=r, column=c).value
                m = DAY_RE.match(v.strip()) if isinstance(v, str) else None
                if m:
                    # Ne garde que le préfixe reconnu : le fichier source écrit parfois
                    # "mar.", "mer." (avec point) ou le mot complet ("Lundi").
                    found[c] = m.group(1).capitalize()
            if len(found) >= 3:
                header_row, day_cols = r, found
                break
        if header_row is None:
            continue

        date_row = header_row + 1
        dates = {day: clean(ws.cell(row=date_row, column=c).value) for c, day in day_cols.items()}
        sorted_day_cols = sorted(day_cols.items())

        def col_to_day(c):
            best = None
            for dc, dname in sorted_day_cols:
                if dc <= c:
                    best = dname
                else:
                    break
            return best

        blocks = []
        for r in range(date_row + 1, max_r + 1):
            v = ws.cell(row=r, column=1).value
            if isinstance(v, str) and TIME_RE.search(v):
                blocks.append((r, v.replace('\n', ' ').strip()))

        slots = []
        for i, (start_r, label) in enumerate(blocks):
            end_r = blocks[i + 1][0] - 1 if i + 1 < len(blocks) else max_r
            entries = {}
            for r in range(start_r, end_r + 1):
                for c in range(2, max_c + 1):
                    val = clean(ws.cell(row=r, column=c).value)
                    if not val or val.strip().lower() in SKIP_TEXT:
                        continue
                    if not is_relevant_elective(val, profile=profile):
                        continue
                    day = col_to_day(c)
                    if not day:
                        continue
                    entries.setdefault(day, []).append(val.replace('\n', ' ').strip())
            for d in entries:
                seen = []
                for t in entries[d]:
                    if t not in seen:
                        seen.append(t)
                entries[d] = seen
            slots.append({'time': label, 'entries': entries})

        weeks.append({'sheet': sheetname.strip(), 'header_row': header_row, 'dates': dates, 'slots': slots})

    for i, w in enumerate(weeks):
        w['week_index'] = i
    return weeks


def build_subjects(weeks, profile=None):
    subject_meta = SUBJECT_META
    if isinstance(profile, dict) and isinstance(profile.get("subjectPatterns"), dict) and profile["subjectPatterns"]:
        custom = {}
        for slug, pat in profile["subjectPatterns"].items():
            if not pat:
                continue
            custom[slug] = {
                'pattern': pat,
                'name': slug,
                'shortName': slug,
                'prof': '',
                'color': '#4f6df5',
            }
        if custom:
            subject_meta = custom
    elif isinstance(profile, dict) and profile.get("edtAdapter") == "generic":
        subject_meta = {}

    subjects = []
    for slug, meta in subject_meta.items():
        rx = re.compile(meta['pattern'], re.IGNORECASE)
        cm_list, exam, rattrapage = [], None, None
        for w in weeks:
            for slot in w['slots']:
                for day, entries in slot['entries'].items():
                    for text in entries:
                        if not rx.search(text):
                            continue
                        low = text.lower()
                        room = extract_room(text)
                        time_r = parse_time(slot['time'])
                        if 'rattrapage' in low:
                            rattrapage = {'week_index': w['week_index'], 'day_offset': day_to_offset(day), 'time': time_r, 'room': room, 'text': text}
                        elif 'examen' in low:
                            exam = {'week_index': w['week_index'], 'day_offset': day_to_offset(day), 'time': time_r, 'room': room, 'text': text}
                        else:
                            m = re.search(r'\bCM\s*(\d+)', text, re.IGNORECASE)
                            if m:
                                cm_list.append({'num': int(m.group(1)), 'week_index': w['week_index'], 'day_offset': day_to_offset(day), 'time': time_r, 'room': room})
        seen = {}
        for c in cm_list:
            seen.setdefault(c['num'], c)
        courses = [
            {'id': f"cm{n}", 'title': f"Cours {n}", 'type': 'cours',
             'week_index': seen[n]['week_index'], 'day_offset': seen[n]['day_offset'],
             'time': seen[n]['time'], 'room': seen[n]['room']}
            for n in sorted(seen)
        ]
        subjects.append({
            'slug': slug, 'name': meta['name'], 'shortName': meta['shortName'],
            'prof': meta['prof'], 'color': meta['color'],
            'exam': exam, 'rattrapage': rattrapage, 'courses': courses,
        })
    return {'subjects': subjects}


def load_profile_file(profile_path):
    if not profile_path:
        return None
    with open(profile_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if isinstance(data, dict) and isinstance(data.get("profile"), dict):
        return data["profile"]
    return data if isinstance(data, dict) else None


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("xlsx_path", help="Chemin vers le fichier Excel d'emploi du temps (.xlsx)")
    parser.add_argument("--profile", dest="profile_path", default=None, help="Chemin vers un profil/pack JSON optionnel")
    args = parser.parse_args()

    profile = load_profile_file(args.profile_path)
    weeks = extract_weeks(args.xlsx_path, profile=profile)
    subjects = build_subjects(weeks, profile=profile)

    js_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "js")
    with open(os.path.join(js_dir, "data-schedule.js"), "w", encoding="utf-8") as f:
        f.write("// Régénéré par outils/regenerer_donnees.py\n")
        f.write("window.EDT_WEEKS = ")
        json.dump(weeks, f, ensure_ascii=False, indent=1)
        f.write(";\n")

    with open(os.path.join(js_dir, "data-subjects.js"), "w", encoding="utf-8") as f:
        f.write("// Régénéré par outils/regenerer_donnees.py — les cours existants dans IndexedDB\n")
        f.write("// ne sont PAS écrasés (le seed ne sert qu'au tout premier lancement) ;\n")
        f.write("// si tu veux repartir de zéro, vide le stockage du site dans ton navigateur.\n")
        f.write("window.SUBJECTS_SEED = ")
        json.dump(subjects, f, ensure_ascii=False, indent=1)
        f.write(";\n")

    print(f"OK : {len(weeks)} semaines, {len(subjects['subjects'])} matières détectées.")
    for s in subjects['subjects']:
        print(f"  - {s['shortName']} : {len(s['courses'])} cours détectés")


if __name__ == "__main__":
    main()
