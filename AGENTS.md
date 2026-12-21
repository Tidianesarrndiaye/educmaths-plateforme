# Repository Guidelines

## Project Structure & Module Organization

This is a local-first educational web app. The page entry points (`index.html`, `cours.html`, `matiere.html`, `planning.html`, `assistant.html`, and `lecteur.html`) live at the repository root. Put browser logic in `js/` (`app-*.js` for page controllers and focused modules for shared features), styles in `css/` (`style.css` imports `base.css`, `layout.css`, `components.css`, `markdown.css`, `context-chat.css`, and `pages.css`), and local course assets such as KaTeX in `vendor/`. Python server and maintenance utilities belong in `outils/`; automated tests are in `tests/`; user-facing documentation is in `docs/`. `data/` and `S7-2026-2027/` contain local state and course materials and are intentionally excluded from Git.

## Build, Test, and Development Commands

- `python outils/serveur.py` starts the local app at `http://localhost:8743/index.html`; it also persists state and synchronizes course files.
- `uv run python outils/serveur.py` runs the same server in the project’s managed Python environment.
- **Branch/worktree port assignments** (always pass `--port <PORT>` when running or testing a server so profiles/databases never mix):
  - `8743` → `main` (`educmathsplateforme-main`)
  - `8744` → `developpement` (`educmathsplateforme`)
  - `8745` → `feat/multi-semestres-profils` (`educmathsplateforme-multi-semestres`)
  - Never run or test `developpement` or feature branches on `8743`.
- `node tests/critical.test.js` runs all JavaScript non-regression suites (`core`, `ai-providers`, `dictation`, `navigation-ui`, `assistant-rag`, `workspace-data`). Each suite can also be run standalone (e.g., `node tests/core.test.js`).
- `python -m unittest discover -s tests -p "test_*.py"` runs the Python server and importer tests.
- `python outils/importer_cours.py` regenerates the course library index from local materials.

There is no separate frontend build step; edit the source files and refresh the browser.

## Coding Style & Naming Conventions

Keep browser code framework-free and compatible with the app’s static loading model. Use descriptive filenames: page controllers use `app-<page>.js`, shared utilities use focused lowercase names, and Python utilities use `snake_case.py`. Follow nearby formatting: two-space indentation in JavaScript, four spaces in Python, and keep UI text consistent with the project’s French-language interface. Avoid adding CDN dependencies; vendor assets locally when needed.

## Testing Guidelines

Add JavaScript regression cases to the matching domain suite in `tests/` (`core.test.js`, `ai-providers.test.js`, `dictation.test.js`, `navigation-ui.test.js`, `assistant-rag.test.js`, `workspace-data.test.js`; shared helpers live in `tests/helpers.js`, and `tests/critical.test.js` runs all of them). Python tests use `unittest` and should be named `test_*.py`. Run the relevant commands above for changes to that area. Tests that touch persistence or course imports should use temporary directories and avoid modifying personal `data/` or `S7-2026-2027/` content.
When running interactive browser tests against a local server, use the port assigned to the current branch (e.g., `python outils/serveur.py --port 8744` for `developpement`), and verify no duplicate process is already bound to that port on Windows (`SO_REUSEADDR`).
Always isolate interactive/automated browser tests in a **new, separate window or tab** so the user's active browsing session is never resized, navigated, or disrupted. Explicitly instruct the browser subagent to **close the test window/tab** as soon as the test and verification pass is complete.

## Commit & Pull Request Guidelines

Work directly on `developpement` for all changes, including code, documentation, and workflows. Run the relevant checks and push stable changes to `developpement`. Once the project owner confirms the release version, prepare that version and open a pull request from `developpement` to `main` as described in [VERSIONING.md](VERSIONING.md).

Recent commits follow Conventional Commit-style prefixes, for example `feat:`, `chore:`, and `refactor`. Use a concise imperative summary, such as `fix: preserve imported timetable groups`. A pull request should explain the user-facing change, list validation performed, link related issues when available, and include screenshots for visible UI changes. Call out any changes to generated data or local configuration expectations.

## Documentation & Reversible Operations

Whenever suggesting or performing system, firewall, network, or local configuration changes (enabling, disabling, or removing a setting, rule, or capability), document the exact copy-pasteable commands to **verify**, **disable/remove**, and **re-enable/restore** it in `docs/maintenance.md` (or the relevant guide in `docs/`). Keep instructions self-contained so the user can reverse or repeat the operation independently, even after switching agents or sessions.

## Security & Local Configuration

Never commit API keys, `js/config.local.js`, personal course files, `data/state.json`, or logs. Use `js/config.local.example.js` as the configuration template and keep secrets in the ignored local file.
