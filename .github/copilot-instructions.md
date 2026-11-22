# Copilot instructions for EducMaths

## Project overview

EducMaths is a fully local study platform for S7 at ECC Casablanca. The app is a static front-end plus a small Python server that serves the site, persists state, imports course files from `S7-2026-2027/`, and exposes a few local APIs for notes, logs, and data sync.

The main architecture is:
- HTML entry points at the repository root (`index.html`, `planning.html`, `matiere.html`, `matiere-nouvelle.html`, `cours.html`, `assistant.html`, `lecteur.html`).
- Shared client-side logic in `js/`.
- Local server and maintenance scripts in `outils/`.
- Course assets and generated notes under `S7-2026-2027/`.
- Persistent runtime data under `data/` (ignored by Git).

## Build, test, and run

- Start the local app server: `python3 outils/serveur.py`
- Alternative server launch with uv: `uv run python outils/serveur.py`
- Analyze server logs: `python3 outils/analyser_logs.py`
- Import/sync the course library: `python3 outils/importer_cours.py`
- Regenerate timetable data from an Excel file: `python3 outils/regenerer_donnees.py chemin/vers/EDT.xlsx`
- Run JavaScript critical tests: `node tests/critical.test.js`
- Run Python tests: `python -m unittest discover -s tests -p "test_*.py"`

Single-test examples:
- Python: `python -m unittest tests.test_import_bibliotheque.TestSyncLibrary.test_reports_only_files_added_since_previous_sync`
- JavaScript: `node tests/critical.test.js` (this repo uses a single critical JS test file rather than per-test runner flags)

## Key conventions

- Serve frontend assets from `vendor/`. Note taking works with the local Python server. Optional AI requests use the selected external provider. NVIDIA NIM requests go through the local server.
- Preserve the shared AI provider contract in `js/ai-providers.js`: each provider module exposes the same `call*()` shape, and the selector dispatches by provider id.
- Treat `S7-2026-2027/` as the source of truth for course discovery. The importer regenerates `js/data-library.js` and must not overwrite user notes or existing course data.
- Notes are real Markdown files on disk under each subject’s `notes/` folder when the server is running; changes should respect that file-backed persistence.
- Browser persistence and server persistence both matter. Client code often reads from IndexedDB first, while the Python server syncs to `data/state.json` and the filesystem.
- UI text and content are primarily French; keep labels, messages, and documentation consistent with that style.
- JavaScript modules are global browser scripts rather than bundled modules, so new shared logic usually needs to attach to `window.EM_*`.

## Where to look first

- `README.md` and `docs/README.md` for product behavior and user-facing workflows.
- `tests/critical.test.js` and `tests/test_import_bibliotheque.py` for expected invariants.
- `js/common.js`, `js/db.js`, `js/ai-providers.js`, and `outils/serveur.py` for core app behavior.
