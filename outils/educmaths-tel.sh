#!/usr/bin/env bash
# EducMaths — commande dédiée téléphone (Termux / PRoot-Distro Linux)
# Permet d'allumer et d'éteindre ensemble Ollama (nomic-embed-text) et le serveur
# EducMaths, d'ouvrir la plateforme, et de demander le comportement voulu en cas
# de conflit (un seul des deux services actif).

set -euo pipefail

SCRIPT_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
REPO_DIR="$(cd "$(dirname "$SCRIPT_PATH")/.." && pwd)"
DATA_DIR="${REPO_DIR}/data"
mkdir -p "$DATA_DIR"

PORT="${EDUCMATHS_PORT:-8743}"
OLLAMA_HOST_URL="${OLLAMA_HOST_URL:-http://127.0.0.1:11434}"
EMBED_MODEL="${EDUCMATHS_EMBED_MODEL:-nomic-embed-text}"
WITH_OLLAMA="${EDUCMATHS_WITH_OLLAMA:-0}"
OLLAMA_THREADS="${EDUCMATHS_OLLAMA_THREADS:-2}"
OLLAMA_KEEP_ALIVE_VAL="${EDUCMATHS_OLLAMA_KEEP_ALIVE:-90s}"
OLLAMA_NUM_CTX_VAL="${EDUCMATHS_OLLAMA_NUM_CTX:-2048}"
KEEP_ALIVE_INTERVAL="${EDUCMATHS_KEEP_ALIVE_INTERVAL:-15}"
AUTO_OPEN=1
KEEP_ALIVE=0
ACTION="toggle"

OLLAMA_PID_FILE="${DATA_DIR}/ollama.pid"
OLLAMA_LOG_FILE="${DATA_DIR}/ollama.log"

usage() {
  cat <<EOF
Usage: educmaths [commande] [options]

Commandes :
  (aucune) | toggle   Allume EducMaths (mode léger sans Ollama par défaut ; ajoute --with-ollama
                      pour démarrer aussi Ollama) et ouvre la plateforme si arrêté,
                      éteint les services actifs sinon, ou demande quoi faire en cas de conflit.
  start | on          Démarre EducMaths (et Ollama seulement avec --with-ollama) et ouvre la plateforme.
  stop  | off         Arrête EducMaths et Ollama (si actif).
  restart             Redémarre les services demandés et ouvre la plateforme.
  status              Affiche l'état d'Ollama et d'EducMaths.
  open                Ouvre la plateforme dans le navigateur du téléphone.
  help                Affiche cette aide.

Options :
  -p, --port PORT     Port HTTP d'EducMaths (défaut : ${PORT}, ou variable EDUCMATHS_PORT)
  -m, --model MODEL   Modèle d'embedding Ollama requis (défaut : ${EMBED_MODEL})
      --with-ollama   Démarrer aussi Ollama (mode vectorisation locale, plus gourmand en CPU/RAM)
      --threads N     Limiter les threads CPU Ollama (défaut : ${OLLAMA_THREADS}, ou EDUCMATHS_OLLAMA_THREADS)
      --no-open       Ne pas ouvrir automatiquement le navigateur au démarrage
      --keep-alive    Garder le processus actif tant qu'un service tourne (utile pour PRoot)
  -h, --help          Afficher cette aide
EOF
}

# Analyse des arguments
while [ $# -gt 0 ]; do
  case "$1" in
    toggle|start|on|stop|off|restart|status|open)
      ACTION="$1"
      shift
      ;;
    help|-h|--help)
      usage
      exit 0
      ;;
    -p|--port)
      if [ $# -lt 2 ]; then
        echo "Erreur : --port attend un numéro de port." >&2
        exit 1
      fi
      PORT="$2"
      shift 2
      ;;
    -m|--model)
      if [ $# -lt 2 ]; then
        echo "Erreur : --model attend un nom de modèle." >&2
        exit 1
      fi
      EMBED_MODEL="$2"
      shift 2
      ;;
    --with-ollama)
      WITH_OLLAMA=1
      shift
      ;;
    --threads)
      if [ $# -lt 2 ]; then
        echo "Erreur : --threads attend un nombre entier." >&2
        exit 1
      fi
      OLLAMA_THREADS="$2"
      shift 2
      ;;
    --no-open)
      AUTO_OPEN=0
      shift
      ;;
    --keep-alive)
      KEEP_ALIVE=1
      shift
      ;;
    *)
      echo "Argument inconnu : $1" >&2
      echo "Utilise 'educmaths --help' pour l'aide." >&2
      exit 1
      ;;
  esac
done

APP_URL="http://127.0.0.1:${PORT}/index.html"
APP_PID_FILE="${DATA_DIR}/educmaths-${PORT}.pid"
APP_LOG_FILE="${DATA_DIR}/serveur.log"

pick_python() {
  if [ -x "${REPO_DIR}/.venv/bin/python" ]; then
    echo "${REPO_DIR}/.venv/bin/python"
  elif command -v python3 >/dev/null 2>&1; then
    command -v python3
  elif command -v python >/dev/null 2>&1; then
    command -v python
  else
    echo ""
  fi
}

is_ollama_pid_alive() {
  if [ -f "$OLLAMA_PID_FILE" ]; then
    local pid
    pid="$(cat "$OLLAMA_PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  pgrep -f "ollama serve" >/dev/null 2>&1
}

is_app_pid_alive() {
  if [ -f "$APP_PID_FILE" ]; then
    local pid
    pid="$(cat "$APP_PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  pgrep -f "outils/serveur\.py.*--port[= ]${PORT}" >/dev/null 2>&1
}

is_ollama_running() {
  if curl -sf --max-time 2 "${OLLAMA_HOST_URL}/api/tags" >/dev/null 2>&1; then
    return 0
  fi
  is_ollama_pid_alive
}

is_app_running() {
  if curl -sf --max-time 2 "http://127.0.0.1:${PORT}/api/state" >/dev/null 2>&1; then
    return 0
  fi
  if curl -sf --max-time 2 "$APP_URL" >/dev/null 2>&1; then
    return 0
  fi
  is_app_pid_alive
}

has_embed_model() {
  command -v ollama >/dev/null 2>&1 || return 1
  ollama list 2>/dev/null | awk 'NR>1 {print $1}' | grep -Eq "^${EMBED_MODEL}(:|$)"
}

start_ollama() {
  if ! command -v ollama >/dev/null 2>&1; then
    echo "Erreur : 'ollama' n'est pas installé. Installe-le avec : dnf install -y ollama" >&2
    return 1
  fi

  if is_ollama_running; then
    echo "✓ Ollama est déjà actif (${OLLAMA_HOST_URL})."
  else
    echo "→ Démarrage d'Ollama (${OLLAMA_HOST_URL}, keep_alive=${OLLAMA_KEEP_ALIVE_VAL}, ctx=${OLLAMA_NUM_CTX_VAL}, threads=${OLLAMA_THREADS})..."
    GIN_MODE=release \
      OLLAMA_KEEP_ALIVE="$OLLAMA_KEEP_ALIVE_VAL" \
      OLLAMA_CONTEXT_LENGTH="$OLLAMA_NUM_CTX_VAL" \
      OLLAMA_MAX_LOADED_MODELS=1 \
      OLLAMA_NUM_PARALLEL=1 \
      nohup ollama serve </dev/null >>"$OLLAMA_LOG_FILE" 2>&1 &
    echo $! > "$OLLAMA_PID_FILE"

    local i
    for i in $(seq 1 20); do
      if curl -sf --max-time 2 "${OLLAMA_HOST_URL}/api/tags" >/dev/null 2>&1; then
        break
      fi
      sleep 0.5
    done

    if curl -sf --max-time 2 "${OLLAMA_HOST_URL}/api/tags" >/dev/null 2>&1; then
      echo "✓ Ollama démarré (log : ${OLLAMA_LOG_FILE})."
    else
      echo "✗ Ollama n'a pas répondu à temps. Consulte ${OLLAMA_LOG_FILE}." >&2
      return 1
    fi
  fi

  if has_embed_model; then
    echo "✓ Modèle d'embedding '${EMBED_MODEL}' présent."
  else
    echo "→ Téléchargement du modèle '${EMBED_MODEL}'..."
    ollama pull "$EMBED_MODEL"
    echo "✓ Modèle '${EMBED_MODEL}' prêt."
  fi
}

stop_ollama() {
  if ! is_ollama_running; then
    rm -f "$OLLAMA_PID_FILE"
    echo "• Ollama est déjà arrêté."
    return 0
  fi

  echo "→ Arrêt d'Ollama..."
  if [ -f "$OLLAMA_PID_FILE" ]; then
    local pid
    pid="$(cat "$OLLAMA_PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  fi
  pkill -f "ollama serve" 2>/dev/null || true

  local i
  for i in $(seq 1 10); do
    if ! is_ollama_running; then
      break
    fi
    sleep 0.5
  done

  if is_ollama_running; then
    pkill -9 -f "ollama serve" 2>/dev/null || true
    sleep 0.5
  fi

  rm -f "$OLLAMA_PID_FILE"
  if ! is_ollama_running; then
    echo "✓ Ollama arrêté."
  else
    echo "✗ Impossible d'arrêter Ollama proprement." >&2
    return 1
  fi
}

start_app() {
  if is_app_running; then
    echo "✓ EducMaths est déjà actif sur ${APP_URL}."
    return 0
  fi

  local py_bin
  py_bin="$(pick_python)"
  if [ -z "$py_bin" ]; then
    echo "Erreur : Python introuvable pour lancer outils/serveur.py." >&2
    return 1
  fi

  echo "→ Démarrage d'EducMaths sur le port ${PORT}..."
  (
    cd "$REPO_DIR"
    EDUCMATHS_OLLAMA_THREADS="$OLLAMA_THREADS" \
      EDUCMATHS_OLLAMA_KEEP_ALIVE="$OLLAMA_KEEP_ALIVE_VAL" \
      EDUCMATHS_OLLAMA_NUM_CTX="$OLLAMA_NUM_CTX_VAL" \
      nohup "$py_bin" outils/serveur.py --port "$PORT" </dev/null >>"$APP_LOG_FILE" 2>&1 &
    echo $! > "$APP_PID_FILE"
  )

  local i
  for i in $(seq 1 20); do
    if curl -sf --max-time 2 "http://127.0.0.1:${PORT}/api/state" >/dev/null 2>&1 || \
       curl -sf --max-time 2 "$APP_URL" >/dev/null 2>&1; then
      echo "✓ EducMaths démarré : ${APP_URL} (log : ${APP_LOG_FILE})."
      return 0
    fi
    sleep 0.5
  done

  echo "✗ EducMaths n'a pas répondu à temps sur le port ${PORT}. Consulte ${APP_LOG_FILE}." >&2
  return 1
}

stop_app() {
  if ! is_app_running; then
    rm -f "$APP_PID_FILE"
    echo "• EducMaths (port ${PORT}) est déjà arrêté."
    return 0
  fi

  echo "→ Arrêt d'EducMaths (port ${PORT})..."
  if [ -f "$APP_PID_FILE" ]; then
    local pid
    pid="$(cat "$APP_PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  fi
  pkill -f "outils/serveur\.py.*--port[= ]${PORT}" 2>/dev/null || true
  if [ "$PORT" = "8743" ]; then
    pkill -f "outils/serveur\.py$" 2>/dev/null || true
  fi

  local i
  for i in $(seq 1 10); do
    if ! is_app_running; then
      break
    fi
    sleep 0.5
  done

  if is_app_running; then
    if [ -f "$APP_PID_FILE" ]; then
      local pid
      pid="$(cat "$APP_PID_FILE" 2>/dev/null || true)"
      [ -n "$pid" ] && kill -9 "$pid" 2>/dev/null || true
    fi
    pkill -9 -f "outils/serveur\.py.*--port[= ]${PORT}" 2>/dev/null || true
    sleep 0.5
  fi

  rm -f "$APP_PID_FILE"
  if ! is_app_running; then
    echo "✓ EducMaths (port ${PORT}) arrêté."
  else
    echo "✗ Impossible d'arrêter EducMaths proprement." >&2
    return 1
  fi
}

open_app() {
  if [ "$AUTO_OPEN" -eq 0 ]; then
    echo "→ Ouverture automatique désactivée (--no-open). URL : ${APP_URL}"
    return 0
  fi

  echo "→ Ouverture de ${APP_URL}..."
  if command -v termux-open-url >/dev/null 2>&1; then
    termux-open-url "$APP_URL" >/dev/null 2>&1 || true
  elif command -v am >/dev/null 2>&1; then
    am start --user "${TERMUX__USER_ID:-0}" -a android.intent.action.VIEW -d "$APP_URL" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    nohup xdg-open "$APP_URL" >/dev/null 2>&1 &
  else
    echo "Aucun outil d'ouverture automatique détecté. Ouvre manuellement : ${APP_URL}"
  fi
}

show_status() {
  local ollama_state app_state model_state
  if is_ollama_running; then
    ollama_state="ACTIF (${OLLAMA_HOST_URL})"
  else
    ollama_state="ARRÊTÉ"
  fi

  if is_app_running; then
    app_state="ACTIF (${APP_URL})"
  else
    app_state="ARRÊTÉ"
  fi

  echo "État des services EducMaths :"
  echo "  • Ollama      : ${ollama_state}"
  if is_ollama_running; then
    if has_embed_model; then
      model_state="présent"
    else
      model_state="absent (lance 'ollama pull ${EMBED_MODEL}')"
    fi
    echo "    └─ Modèle   : ${EMBED_MODEL} (${model_state})"
  fi
  echo "  • EducMaths   : ${app_state}"
}

keep_alive_loop() {
  if [ "$KEEP_ALIVE" -ne 1 ]; then
    return 0
  fi
  echo "→ Mode persistant (--keep-alive) actif (vérification PID toutes les ${KEEP_ALIVE_INTERVAL}s)."
  trap 'stop_all; exit 0' INT TERM
  while is_app_pid_alive || is_ollama_pid_alive; do
    sleep "$KEEP_ALIVE_INTERVAL"
  done
}

start_all() {
  if [ "$WITH_OLLAMA" -eq 1 ]; then
    start_ollama
  else
    echo "• Mode léger : Ollama non démarré (ajoute --with-ollama pour l'activer ; RAG BM25 reste actif)."
  fi
  start_app
  open_app
  keep_alive_loop
}

stop_all() {
  stop_app
  stop_ollama
}

handle_conflict() {
  local ollama_up="$1"
  local app_up="$2"

  echo ""
  echo "⚠️  Conflit détecté : un seul des deux services est actuellement allumé."
  show_status
  echo ""
  echo "Quel comportement souhaites-tu ?"
  if [ "$ollama_up" -eq 1 ] && [ "$app_up" -eq 0 ]; then
    echo "  [1] Allumer EducMaths (garder Ollama actif) et ouvrir la plateforme"
  else
    echo "  [1] Allumer Ollama (garder EducMaths actif) et ouvrir la plateforme"
  fi
  echo "  [2] Tout éteindre (arrêter le service actif)"
  echo "  [3] Tout redémarrer (éteindre puis rallumer les deux et ouvrir)"
  echo "  [4] Annuler (ne rien modifier)"

  local choice=""
  while true; do
    printf "Ton choix [1-4] : "
    if ! IFS= read -r choice; then
      echo ""
      echo "Entrée interrompue — aucune action effectuée."
      return 1
    fi
    case "$choice" in
      1)
        start_all
        return 0
        ;;
      2)
        stop_all
        return 0
        ;;
      3)
        stop_all
        start_all
        return 0
        ;;
      4)
        echo "Annulé : aucune modification effectuée."
        return 0
        ;;
      *)
        echo "Choix invalide ('${choice}'). Réponds par 1, 2, 3 ou 4."
        ;;
    esac
  done
}

toggle_all() {
  local ollama_up=0
  local app_up=0
  is_ollama_running && ollama_up=1
  is_app_running && app_up=1

  if [ "$WITH_OLLAMA" -eq 0 ]; then
    if [ "$app_up" -eq 0 ] && [ "$ollama_up" -eq 0 ]; then
      echo "Services arrêtés → démarrage léger d'EducMaths (sans Ollama)."
      start_all
    elif [ "$app_up" -eq 1 ]; then
      echo "EducMaths est actif → arrêt complet."
      stop_all
    else
      handle_conflict "$ollama_up" "$app_up"
    fi
    return 0
  fi

  if [ "$ollama_up" -eq 0 ] && [ "$app_up" -eq 0 ]; then
    echo "Les deux services sont arrêtés → démarrage complet."
    start_all
  elif [ "$ollama_up" -eq 1 ] && [ "$app_up" -eq 1 ]; then
    echo "Les deux services sont actifs → arrêt complet."
    stop_all
  else
    handle_conflict "$ollama_up" "$app_up"
  fi
}

case "$ACTION" in
  toggle)
    toggle_all
    ;;
  start|on)
    start_all
    ;;
  stop|off)
    stop_all
    ;;
  restart)
    stop_all
    start_all
    ;;
  status)
    show_status
    ;;
  open)
    AUTO_OPEN=1
    open_app
    ;;
esac
