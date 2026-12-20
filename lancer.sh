#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
url="http://localhost:8743/index.html"
server_pid=""
server_cmd=()

if ! command -v curl >/dev/null 2>&1; then
  printf 'curl est requis pour vérifier que le serveur répond.\n' >&2
  exit 1
fi

open_site() {
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then
    open "$url" >/dev/null 2>&1 &
  else
    printf 'Ouvre cette adresse dans ton navigateur : %s\n' "$url"
  fi
}

if curl -fsS --max-time 1 "$url" >/dev/null 2>&1; then
  printf 'EducMaths est déjà lancé.\n'
  open_site
  exit 0
fi

if [[ -f package.json ]]; then
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    printf 'Node.js et npm sont requis car package.json est présent.\n' >&2
    exit 1
  fi
  if [[ -f package-lock.json ]]; then
    npm ci || { printf 'Installation des dépendances npm impossible.\n' >&2; exit 1; }
  else
    npm install || { printf 'Installation des dépendances npm impossible.\n' >&2; exit 1; }
  fi
else
  printf 'Pas de package.json : aucune dépendance npm à installer.\n'
fi

if command -v uv >/dev/null 2>&1; then
  printf 'Préparation de l’environnement Python avec uv...\n'
  uv sync --locked || { printf 'Préparation des dépendances Python avec uv impossible.\n' >&2; exit 1; }
  server_cmd=(uv run --locked python outils/serveur.py)
else
  if ! command -v python3 >/dev/null 2>&1; then
    printf 'Python 3.12 ou plus récent est requis.\n' >&2
    exit 1
  fi
  if ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)'; then
    printf 'Python 3.12 ou plus récent est requis pour créer .venv.\n' >&2
    exit 1
  fi
  printf 'Préparation de .venv et installation des dépendances Python...\n'
  python3 -m venv .venv || { printf 'Création de .venv impossible.\n' >&2; exit 1; }
  if ! .venv/bin/python -c 'import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)'; then
    printf 'Le Python de .venv doit être en version 3.12 ou plus récente.\n' >&2
    exit 1
  fi
  .venv/bin/python -m pip install -r requirements.txt || {
    printf 'Installation des dépendances Python impossible.\n' >&2
    exit 1
  }
  server_cmd=(.venv/bin/python outils/serveur.py)
fi

"${server_cmd[@]}" &
server_pid=$!
cleanup() {
  if kill -0 "$server_pid" 2>/dev/null; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ready=0
for ((attempt = 0; attempt < 40; attempt++)); do
  if curl -fsS --max-time 1 "$url" >/dev/null 2>&1; then
    ready=1
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null; then
    wait "$server_pid" || true
    printf 'Le serveur EducMaths ne démarre pas. Vérifie que le port 8743 est libre.\n' >&2
    exit 1
  fi
  sleep 0.5
done

if [[ "$ready" -ne 1 ]]; then
  printf 'Le serveur EducMaths ne répond pas sur le port 8743.\n' >&2
  exit 1
fi

printf 'EducMaths est prêt. Garde cette fenêtre ouverte pour arrêter le serveur avec Ctrl+C.\n'
open_site
wait "$server_pid"
