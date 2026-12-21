#!/data/data/com.termux/files/usr/bin/bash
# EducMaths — lanceur Termux natif (persistant avec PRoot-Distro)
# À installer dans Termux (hors PRoot), par exemple :
#   cp .../outils/educmaths-termux.sh $PREFIX/bin/educmaths && chmod +x $PREFIX/bin/educmaths
# Ou comme raccourci bureau Termux:Widget :
#   cp .../outils/educmaths-termux.sh ~/.shortcuts/EducMaths && chmod +x ~/.shortcuts/EducMaths

set -euo pipefail

export PATH="/data/data/com.termux/files/usr/bin:${PATH:-}"

DISTRO="${EDUCMATHS_PROOT_DISTRO:-fedora}"
PORT="${EDUCMATHS_PORT:-8743}"
OLLAMA_HOST_URL="${OLLAMA_HOST_URL:-http://127.0.0.1:11434}"
EMBED_MODEL="${EDUCMATHS_EMBED_MODEL:-nomic-embed-text}"
WITH_OLLAMA="${EDUCMATHS_WITH_OLLAMA:-0}"
OLLAMA_THREADS="${EDUCMATHS_OLLAMA_THREADS:-2}"
AUTO_OPEN=1
ACTION="toggle"

STATE_DIR="${HOME}/.local/state/educmaths"
mkdir -p "$STATE_DIR"
PROOT_PID_FILE="${STATE_DIR}/proot-${PORT}.pid"
PROOT_LOG_FILE="${STATE_DIR}/proot-${PORT}.log"

usage() {
  cat <<EOF
Usage: educmaths [commande] [options]   (depuis Termux, hors PRoot)

Commandes :
  (aucune) | toggle   Allume EducMaths en arrière-plan (mode léger sans Ollama par défaut ;
                      ajoute --with-ollama pour démarrer aussi Ollama) et ouvre la plateforme,
                      éteint les services actifs sinon, ou demande quoi faire en cas de conflit.
  start | on          Démarre EducMaths (et Ollama seulement avec --with-ollama) en arrière-plan.
  stop  | off         Arrête EducMaths et Ollama (et ferme le PRoot d'arrière-plan).
  restart             Redémarre les services demandés et ouvre la plateforme.
  status              Affiche l'état d'Ollama et d'EducMaths.
  open                Ouvre la plateforme dans le navigateur Android.
  help                Affiche cette aide.

Options :
  -p, --port PORT       Port HTTP d'EducMaths (défaut : ${PORT})
  -m, --model MODEL     Modèle d'embedding Ollama (défaut : ${EMBED_MODEL})
  -d, --distro DISTRO   Nom de la distro proot-distro (défaut : ${DISTRO})
      --with-ollama     Démarrer aussi Ollama (plus gourmand en CPU/RAM)
      --threads N       Limiter les threads CPU Ollama (défaut : ${OLLAMA_THREADS})
      --no-open         Ne pas ouvrir automatiquement le navigateur
  -h, --help            Afficher cette aide
EOF
}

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
      PORT="$2"
      shift 2
      ;;
    -m|--model)
      EMBED_MODEL="$2"
      shift 2
      ;;
    -d|--distro)
      DISTRO="$2"
      shift 2
      ;;
    --with-ollama)
      WITH_OLLAMA=1
      shift
      ;;
    --threads)
      OLLAMA_THREADS="$2"
      shift 2
      ;;
    --no-open)
      AUTO_OPEN=0
      shift
      ;;
    *)
      echo "Argument inconnu : $1" >&2
      exit 1
      ;;
  esac
done

APP_URL="http://127.0.0.1:${PORT}/index.html"

is_ollama_running() {
  curl -sf --max-time 2 "${OLLAMA_HOST_URL}/api/tags" >/dev/null 2>&1
}

is_app_running() {
  curl -sf --max-time 2 "http://127.0.0.1:${PORT}/api/state" >/dev/null 2>&1 || \
    curl -sf --max-time 2 "$APP_URL" >/dev/null 2>&1
}

open_app() {
  if [ "$AUTO_OPEN" -eq 0 ]; then
    echo "→ Ouverture automatique désactivée (--no-open). URL : ${APP_URL}"
    return 0
  fi
  echo "→ Ouverture de ${APP_URL}..."
  if command -v termux-open-url >/dev/null 2>&1; then
    termux-open-url "$APP_URL" >/dev/null 2>&1 || true
  else
    echo "Ouvre manuellement : ${APP_URL}"
  fi
}

show_status() {
  echo "État des services EducMaths (depuis Termux) :"
  if is_ollama_running; then
    echo "  • Ollama      : ACTIF (${OLLAMA_HOST_URL})"
  else
    echo "  • Ollama      : ARRÊTÉ"
  fi
  if is_app_running; then
    echo "  • EducMaths   : ACTIF (${APP_URL})"
  else
    echo "  • EducMaths   : ARRÊTÉ"
  fi
}

start_all() {
  local extra_args=(--port "$PORT" --model "$EMBED_MODEL" --threads "$OLLAMA_THREADS" --no-open --keep-alive)
  if [ "$WITH_OLLAMA" -eq 1 ]; then
    extra_args+=(--with-ollama)
  fi
  echo "→ Lancement persistant dans PRoot (${DISTRO})..."
  nohup proot-distro login "$DISTRO" -- \
    educmaths start "${extra_args[@]}" \
    </dev/null >>"$PROOT_LOG_FILE" 2>&1 &
  echo $! > "$PROOT_PID_FILE"

  local i ollama_ok=0 app_ok=0
  if [ "$WITH_OLLAMA" -eq 0 ]; then
    ollama_ok=1
  fi
  for i in $(seq 1 60); do
    if [ "$WITH_OLLAMA" -eq 1 ]; then
      is_ollama_running && ollama_ok=1
    fi
    is_app_running && app_ok=1
    if [ "$ollama_ok" -eq 1 ] && [ "$app_ok" -eq 1 ]; then
      break
    fi
    sleep 0.5
  done

  if [ "$ollama_ok" -eq 1 ] && [ "$app_ok" -eq 1 ]; then
    if [ "$WITH_OLLAMA" -eq 1 ]; then
      echo "✓ Ollama actif (${OLLAMA_HOST_URL})"
    else
      echo "• Mode léger : Ollama non démarré (ajoute --with-ollama pour l'activer)."
    fi
    echo "✓ EducMaths actif (${APP_URL})"
    echo "✓ Les serveurs restent actifs en arrière-plan (log : ${PROOT_LOG_FILE})."
    open_app
  else
    echo "✗ Un service n'a pas démarré à temps (Ollama=${ollama_ok}, EducMaths=${app_ok})." >&2
    echo "  Consulte le log : ${PROOT_LOG_FILE}" >&2
    return 1
  fi
}

stop_all() {
  echo "→ Arrêt d'EducMaths et d'Ollama dans PRoot (${DISTRO})..."
  proot-distro login "$DISTRO" -- educmaths stop --port "$PORT" || true

  if [ -f "$PROOT_PID_FILE" ]; then
    local pid
    pid="$(cat "$PROOT_PID_FILE" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      sleep 2
      kill "$pid" 2>/dev/null || true
    fi
    rm -f "$PROOT_PID_FILE"
  fi

  show_status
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
