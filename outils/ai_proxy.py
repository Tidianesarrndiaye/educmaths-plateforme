#!/usr/bin/env python3
"""
EducMaths — relais locaux vers les API IA & ASR externes (NVIDIA NIM, Riva gRPC, Groq).

Permet au navigateur d'appeler des API sans en-têtes CORS (NVIDIA NIM, Groq) ou
en gRPC (NVIDIA Riva ASR) via le serveur local 127.0.0.1, sans jamais journaliser
ni persister l'en-tête Authorization.
"""
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import wave

NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"
GROQ_AUDIO_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions"
GROQ_TTS_ENDPOINT = "https://api.groq.com/openai/v1/audio/speech"
GROQ_AUDIO_TIMEOUT_SEC = 90
GROQ_TTS_TIMEOUT_SEC = 60
NVIDIA_RIVA_URI = "grpc.nvcf.nvidia.com:443"
DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1"
DEFAULT_LMSTUDIO_BASE_URL = "http://127.0.0.1:1234/v1"
DEFAULT_LOCAL_TTS_HTTP_BASE_URL = "http://127.0.0.1:8765/v1"
DEFAULT_LOCAL_TTS_HTTP_MODEL = "mimvox"
LOCAL_TTS_HTTP_TIMEOUT_SEC = 60
_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})

_GROQ_AUDIO_FORMATS = {
    "audio/webm": ("audio.webm", "audio/webm"),
    "video/webm": ("audio.webm", "audio/webm"),
    "audio/ogg": ("audio.ogg", "audio/ogg"),
    "audio/opus": ("audio.ogg", "audio/ogg"),
    "audio/mp4": ("audio.m4a", "audio/mp4"),
    "audio/x-m4a": ("audio.m4a", "audio/mp4"),
    "audio/m4a": ("audio.m4a", "audio/mp4"),
    "audio/mpeg": ("audio.mp3", "audio/mpeg"),
    "audio/mp3": ("audio.mp3", "audio/mpeg"),
    "audio/mpga": ("audio.mp3", "audio/mpeg"),
    "audio/flac": ("audio.flac", "audio/flac"),
    "audio/x-flac": ("audio.flac", "audio/flac"),
    "audio/wav": ("audio.wav", "audio/wav"),
    "audio/x-wav": ("audio.wav", "audio/wav"),
    "audio/wave": ("audio.wav", "audio/wav"),
}


def _resolve_groq_audio_format(mime_type):
    base_mime = (mime_type or "").split(";", 1)[0].strip().lower()
    return _GROQ_AUDIO_FORMATS.get(base_mime, ("audio.wav", "audio/wav"))

NVIDIA_ASR_FUNCTION_IDS = {
    "openai/whisper-large-v3": "b702f636-f60c-4a3d-a6f4-f3568c13bd7d",
    "nvidia/canary-1b-asr": "b0e8b4a5-217c-40b7-9b96-17d84e666317",
    "nvidia/canary-1b-v2": "b0e8b4a5-217c-40b7-9b96-17d84e666317",
    "nvidia/parakeet-ctc-1.1b-asr": "1598d209-5e27-4d3c-8079-4751568b1081",
    "nvidia/parakeet-tdt-0.6b-v3": "1598d209-5e27-4d3c-8079-4751568b1081",
}

_UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}$")


def resolve_nvidia_asr_function_id(model_or_id):
    key = (model_or_id or "").strip()
    if _UUID_RE.match(key):
        return key
    return NVIDIA_ASR_FUNCTION_IDS.get(key, NVIDIA_ASR_FUNCTION_IDS["openai/whisper-large-v3"])


def _normalize_riva_language(language, model_or_id, function_id):
    raw = (language or "fr-FR").strip()
    is_whisper = (
        "whisper" in (model_or_id or "").lower()
        or function_id == NVIDIA_ASR_FUNCTION_IDS["openai/whisper-large-v3"]
    )
    if is_whisper:
        return raw.split("-")[0].split("_")[0].lower() or "fr"
    return raw if "-" in raw else {"fr": "fr-FR", "en": "en-US", "ar": "ar-SA"}.get(raw.lower(), raw)


def _extract_wav_pcm(audio_bytes):
    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
            return wf.readframes(wf.getnframes()), wf.getframerate() or 16000, wf.getnchannels() or 1
    except Exception:
        return audio_bytes, 16000, 1


def _write_raw_json_response(handler, status, payload):
    try:
        handler.send_response(status)
        handler.send_header("Content-Type", "application/json; charset=utf-8")
        handler.send_header("Content-Length", str(len(payload)))
        handler.send_header("Cache-Control", "no-store")
        handler.end_headers()
        handler.wfile.write(payload)
    except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
        pass


def relay_api_request(handler, target_url, content_type, logger, timeout=180, context_label="_relay_api_request", provider_label="API"):
    """Relaie une requête POST JSON vers une API externe sans journaliser Authorization."""
    length = int(handler.headers.get("Content-Length", 0))
    raw = handler.rfile.read(length) if length else b""
    req = urllib.request.Request(
        target_url,
        data=raw,
        method="POST",
        headers={
            "Content-Type": content_type,
            "Accept": "application/json",
            "User-Agent": "EducMaths/1.0",
            "Authorization": handler.headers.get("Authorization", ""),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status, payload = resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        status, payload = exc.code, exc.read()
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [{context_label}] {provider_label} injoignable : {exc}")
        handler._send_json(502, {"error": {"message": f"{provider_label} injoignable : {exc}"}})
        return
    _write_raw_json_response(handler, status, payload)


def handle_groq_audio_proxy(handler, logger):
    """Transcrit un extrait audio (WAV/WebM/OGG/M4A...) en base64 via Groq Whisper
    (multipart/form-data) sans journaliser la clé Authorization."""
    try:
        body = handler._read_json_body()
        audio_b64 = body.get("audioBase64") or ""
        mime_type = body.get("mimeType") or "audio/wav"
        model = (body.get("model") or "whisper-large-v3-turbo").strip()
        language = (body.get("language") or "fr-FR").strip()
        prompt = (body.get("prompt") or "").strip()
        if not audio_b64:
            handler._send_json(400, {"error": {"message": "audioBase64 manquant."}})
            return
        audio_bytes = base64.b64decode(audio_b64)
    except Exception as exc:
        handler._send_json(400, {"error": {"message": f"Requête audio Groq invalide : {exc}"}})
        return

    filename, content_type = _resolve_groq_audio_format(mime_type)
    lang_iso = language.split("-")[0].split("_")[0].lower() or "fr"
    boundary = f"----EducMathsGroqBoundary{int(time.time() * 1000)}"
    parts = []

    def add_field(name, value):
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode("utf-8")
        )

    parts.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8")
        + audio_bytes
        + b"\r\n"
    )
    add_field("model", model)
    add_field("language", lang_iso)
    add_field("response_format", "json")
    if prompt:
        add_field("prompt", prompt[:400])
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    multipart_body = b"".join(parts)

    req = urllib.request.Request(
        GROQ_AUDIO_ENDPOINT,
        data=multipart_body,
        method="POST",
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Accept": "application/json",
            "User-Agent": "EducMaths/1.0",
            "Authorization": handler.headers.get("Authorization", ""),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=GROQ_AUDIO_TIMEOUT_SEC) as resp:
            status, payload = resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        status, payload = exc.code, exc.read()
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [_handle_groq_audio_proxy] Groq injoignable : {exc}")
        handler._send_json(502, {"error": {"message": f"Groq injoignable : {exc}"}})
        return
    _write_raw_json_response(handler, status, payload)


def handle_nvidia_audio_proxy(handler, logger):
    """Transcrit un extrait audio WAV via NVIDIA Riva gRPC (grpc.nvcf.nvidia.com:443)."""
    try:
        body = handler._read_json_body()
        audio_b64 = body.get("audioBase64") or ""
        model = body.get("model") or ""
        language = body.get("language") or "fr-FR"
        if not audio_b64:
            raise ValueError("audioBase64 manquant")
        audio_bytes = base64.b64decode(audio_b64)
    except Exception as exc:
        handler._send_json(400, {"error": {"message": f"Requête audio invalide : {exc}"}})
        return

    auth_header = (handler.headers.get("Authorization") or "").strip()
    if not auth_header:
        handler._send_json(401, {"error": {"message": "En-tête Authorization manquant."}})
        return

    try:
        import riva.client  # type: ignore
    except ImportError as exc:
        logger.warning(f"{handler.address_string()} - [_handle_nvidia_audio_proxy] nvidia-riva-client absent : {exc}")
        handler._send_json(
            501,
            {"error": {"message": "Le module Python nvidia-riva-client n'est pas installé (lance avec uv run python outils/serveur.py)."}},
        )
        return

    function_id = resolve_nvidia_asr_function_id(model)
    lang_code = _normalize_riva_language(language, model, function_id)
    pcm_bytes, sample_rate, channels = _extract_wav_pcm(audio_bytes)

    try:
        auth = riva.client.Auth(
            uri=NVIDIA_RIVA_URI,
            use_ssl=True,
            metadata_args=[
                ["authorization", auth_header],
                ["function-id", function_id],
            ],
        )
        asr_service = riva.client.ASRService(auth)
        config = riva.client.RecognitionConfig(
            encoding=riva.client.AudioEncoding.LINEAR_PCM,
            sample_rate_hertz=sample_rate,
            audio_channel_count=channels,
            language_code=lang_code,
            max_alternatives=1,
            enable_automatic_punctuation=True,
        )
        response = asr_service.offline_recognize(pcm_bytes, config)
        transcript = " ".join(
            res.alternatives[0].transcript.strip()
            for res in getattr(response, "results", [])
            if getattr(res, "alternatives", None) and res.alternatives[0].transcript.strip()
        ).strip()
        handler._send_json(200, {"text": transcript})
    except Exception as exc:
        code_name = getattr(getattr(exc, "code", lambda: None)(), "name", "")
        detail = getattr(exc, "details", lambda: None)() or str(exc)
        http_status = {
            "UNAUTHENTICATED": 401,
            "PERMISSION_DENIED": 403,
            "NOT_FOUND": 404,
            "INVALID_ARGUMENT": 400,
            "RESOURCE_EXHAUSTED": 429,
        }.get(code_name, 502)
        logger.warning(f"{handler.address_string()} - [_handle_nvidia_audio_proxy] Erreur Riva ({code_name or http_status}) : {detail}")
        handler._send_json(http_status, {"error": {"message": detail}})


# ============================================================
# Modèles locaux (Ollama / LM Studio), TTS local/Groq & ASR local
# ============================================================

def validate_loopback_base_url(raw_url, default_url=DEFAULT_OLLAMA_BASE_URL):
    """Valide et normalise une URL d'API locale (strictement loopback : anti-SSRF)."""
    candidate = str(raw_url or "").strip() or default_url
    parsed = urllib.parse.urlsplit(candidate)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("L'URL du serveur local doit commencer par http:// ou https://.")
    host = (parsed.hostname or "").strip().lower()
    if host not in _LOOPBACK_HOSTS:
        raise ValueError(
            f"Hôte non autorisé ({host or 'vide'}) : seuls localhost, 127.0.0.1 et ::1 sont acceptés."
        )
    path = parsed.path.rstrip("/")
    if not path:
        path = "/v1"
    # Reformate proprement sans fragment ni query
    netloc = parsed.netloc
    return f"{parsed.scheme}://{netloc}{path}"


def _ollama_root_from_v1(base_url):
    parsed = urllib.parse.urlsplit(base_url)
    return f"{parsed.scheme}://{parsed.netloc}"


def handle_local_models_proxy(handler, logger, query_params=None):
    """Liste les modèles disponibles sur un serveur local compatible OpenAI (Ollama / LM Studio)."""
    query_params = query_params or {}
    raw_url = (query_params.get("baseUrl") or [DEFAULT_OLLAMA_BASE_URL])[0]
    try:
        base_url = validate_loopback_base_url(raw_url)
    except ValueError as exc:
        handler._send_json(400, {"ok": False, "error": {"message": str(exc)}})
        return

    auth_header = (handler.headers.get("Authorization") or "").strip()
    headers = {"Accept": "application/json", "User-Agent": "EducMaths/1.0"}
    if auth_header:
        headers["Authorization"] = auth_header

    models = []
    # 1) Endpoint OpenAI compatible (/v1/models)
    try:
        req = urllib.request.Request(f"{base_url}/models", method="GET", headers=headers)
        with urllib.request.urlopen(req, timeout=4) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        for item in data.get("data", []) if isinstance(data, dict) else []:
            if isinstance(item, dict) and item.get("id"):
                mid = str(item["id"]).strip()
                models.append({"id": mid, "label": mid})
    except Exception:
        models = []

    # 2) Repli natif Ollama (/api/tags)
    if not models:
        root_url = _ollama_root_from_v1(base_url)
        try:
            req = urllib.request.Request(f"{root_url}/api/tags", method="GET", headers=headers)
            with urllib.request.urlopen(req, timeout=4) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            for item in data.get("models", []) if isinstance(data, dict) else []:
                if isinstance(item, dict) and item.get("name"):
                    mid = str(item["name"]).strip()
                    models.append({"id": mid, "label": mid})
        except Exception as exc:
            logger.debug(f"{handler.address_string()} - [handle_local_models_proxy] Serveur local inaccessible ({base_url}) : {exc}")
            handler._send_json(502, {
                "ok": False,
                "baseUrl": base_url,
                "models": [],
                "error": {"message": f"Serveur local injoignable sur {base_url}. Lance Ollama ou LM Studio."},
            })
            return

    handler._send_json(200, {"ok": True, "baseUrl": base_url, "models": models})


def handle_local_chat_proxy(handler, logger):
    """Relaie une requête POST chat/completions vers Ollama / LM Studio en local (loopback uniquement)."""
    try:
        body = handler._read_json_body()
        base_url = validate_loopback_base_url(body.get("baseUrl"))
        payload_obj = {
            "model": str(body.get("model") or "").strip(),
            "messages": body.get("messages") if isinstance(body.get("messages"), list) else [],
        }
        if not payload_obj["model"]:
            raise ValueError("Nom du modèle local manquant.")
        if body.get("max_tokens") is not None:
            payload_obj["max_tokens"] = int(body["max_tokens"])
        if body.get("temperature") is not None:
            payload_obj["temperature"] = float(body["temperature"])
        raw = json.dumps(payload_obj).encode("utf-8")
    except Exception as exc:
        handler._send_json(400, {"error": {"message": f"Requête locale invalide : {exc}"}})
        return

    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "EducMaths/1.0",
    }
    auth_header = (handler.headers.get("Authorization") or "").strip()
    if auth_header:
        headers["Authorization"] = auth_header

    req = urllib.request.Request(f"{base_url}/chat/completions", data=raw, method="POST", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            status, payload = resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        status, payload = exc.code, exc.read()
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [handle_local_chat_proxy] Serveur local injoignable ({base_url}) : {exc}")
        handler._send_json(502, {"error": {"message": f"Serveur IA local injoignable sur {base_url} : {exc}"}})
        return
    _write_raw_json_response(handler, status, payload)


def handle_groq_tts_proxy(handler, logger):
    """Relaie une synthèse vocale TTS vers Groq (/openai/v1/audio/speech) sans journaliser la clé."""
    try:
        body = handler._read_json_body()
        text = str(body.get("input") or body.get("text") or "").strip()
        if not text:
            raise ValueError("Texte à synthétiser manquant.")
        model = str(body.get("model") or "canopylabs/orpheus-v1-english").strip()
        voice = str(body.get("voice") or "autumn").strip()
        resp_fmt = str(body.get("response_format") or "wav").strip().lower()
        if resp_fmt not in ("wav", "mp3", "opus", "flac"):
            resp_fmt = "wav"
        max_input = 200 if "orpheus" in model.lower() else 4000
        raw = json.dumps({
            "model": model,
            "voice": voice,
            "input": text[:max_input],
            "response_format": resp_fmt,
        }).encode("utf-8")
    except Exception as exc:
        handler._send_json(400, {"error": {"message": f"Requête TTS Groq invalide : {exc}"}})
        return

    req = urllib.request.Request(
        GROQ_TTS_ENDPOINT,
        data=raw,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "*/*",
            "User-Agent": "EducMaths/1.0",
            "Authorization": handler.headers.get("Authorization", ""),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=GROQ_TTS_TIMEOUT_SEC) as resp:
            audio_bytes = resp.read()
            ctype = resp.headers.get("Content-Type") or f"audio/{resp_fmt}"
    except urllib.error.HTTPError as exc:
        status, payload = exc.code, exc.read()
        err_msg = ""
        try:
            err_msg = str(json.loads(payload.decode("utf-8", errors="ignore")).get("error", {}).get("message") or "")
        except Exception:
            err_msg = payload[:200].decode("utf-8", errors="ignore")
        logger.warning(f"{handler.address_string()} - [handle_groq_tts_proxy] Groq TTS HTTP {status} : {err_msg}")
        _write_raw_json_response(handler, status, payload)
        return
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [handle_groq_tts_proxy] Groq TTS injoignable : {exc}")
        handler._send_json(502, {"error": {"message": f"Groq TTS injoignable : {exc}"}})
        return

    handler._send_json(200, {
        "ok": True,
        "engine": "groq",
        "model": model,
        "voice": voice,
        "mimeType": ctype.split(";", 1)[0].strip() or f"audio/{resp_fmt}",
        "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
    })


def _probe_local_openai_models(base_url, timeout=1.2):
    try:
        req = urllib.request.Request(f"{base_url.rstrip('/')}/models", method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return [str(m.get("id")) for m in data.get("data", []) if isinstance(m, dict) and m.get("id")]
    except Exception:
        return None


def _probe_ollama_tags(timeout=1.2):
    try:
        req = urllib.request.Request("http://127.0.0.1:11434/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return [str(m.get("name")) for m in data.get("models", []) if isinstance(m, dict) and m.get("name")]
    except Exception:
        return None


def _has_python_module(name):
    try:
        import importlib.util
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False


def get_voice_status():
    """Détecte sans erreur les moteurs locaux IA, TTS et ASR disponibles sur la machine."""
    ollama_models = _probe_ollama_tags()
    lmstudio_models = _probe_local_openai_models(DEFAULT_LMSTUDIO_BASE_URL)
    tts_http_models = _probe_local_openai_models(DEFAULT_LOCAL_TTS_HTTP_BASE_URL, timeout=0.6)
    piper_bin = shutil.which("piper")
    espeak_bin = shutil.which("espeak-ng") or shutil.which("espeak")
    has_sapi = sys.platform == "win32" and (shutil.which("powershell") is not None)
    has_faster_whisper = _has_python_module("faster_whisper")
    has_whisper = _has_python_module("whisper")
    has_piper_py = _has_python_module("piper")

    local_tts_engines = []
    if tts_http_models is not None:
        local_tts_engines.append("openai-http")
    if piper_bin or has_piper_py:
        local_tts_engines.append("piper")
    if has_sapi:
        local_tts_engines.append("sapi")
    if espeak_bin:
        local_tts_engines.append("espeak")

    local_asr_engines = []
    if has_faster_whisper:
        local_asr_engines.append("faster-whisper")
    if has_whisper:
        local_asr_engines.append("whisper")

    return {
        "ok": True,
        "localAi": {
            "ollama": {
                "available": ollama_models is not None,
                "baseUrl": DEFAULT_OLLAMA_BASE_URL,
                "models": ollama_models or [],
            },
            "lmStudio": {
                "available": lmstudio_models is not None,
                "baseUrl": DEFAULT_LMSTUDIO_BASE_URL,
                "models": lmstudio_models or [],
            },
        },
        "tts": {
            "localAvailable": len(local_tts_engines) > 0,
            "engines": local_tts_engines,
            "piperInstalled": bool(piper_bin or has_piper_py),
            "sapiAvailable": has_sapi,
            "espeakInstalled": bool(espeak_bin),
            "httpLocal": {
                "available": tts_http_models is not None,
                "baseUrl": DEFAULT_LOCAL_TTS_HTTP_BASE_URL,
                "models": tts_http_models or [],
            },
        },
        "asr": {
            "localAvailable": len(local_asr_engines) > 0,
            "engines": local_asr_engines,
            "fasterWhisperInstalled": has_faster_whisper,
            "whisperInstalled": has_whisper,
        },
    }


def handle_voice_status(handler, logger):
    try:
        handler._send_json(200, get_voice_status())
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [handle_voice_status] Erreur : {exc}")
        handler._send_json(500, {"ok": False, "error": {"message": str(exc)}})


def _synthesize_with_piper(text, model_path):
    piper_bin = shutil.which("piper")
    if not piper_bin or not model_path or not os.path.isfile(model_path):
        return None
    tmp_wav = None
    try:
        fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        proc = subprocess.run(
            [piper_bin, "--model", model_path, "--output_file", tmp_wav],
            input=text.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=30,
            check=False,
        )
        if proc.returncode != 0 or not os.path.isfile(tmp_wav) or os.path.getsize(tmp_wav) < 44:
            return None
        with open(tmp_wav, "rb") as f:
            return f.read(), "audio/wav", "piper"
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass


def _synthesize_with_sapi(text, lang="fr-FR", voice_name=""):
    """Synthèse vocale Windows SAPI hors ligne (aucune dépendance externe, entrées passées par env)."""
    if sys.platform != "win32" or shutil.which("powershell") is None:
        return None
    tmp_wav = None
    try:
        fd, tmp_wav = tempfile.mkstemp(suffix=".wav")
        os.close(fd)
        ps_script = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            "$targetVoice = $env:EM_TTS_VOICE; "
            "$targetLang = $env:EM_TTS_LANG; "
            "if ($targetVoice) { try { $s.SelectVoice($targetVoice) } catch {} } "
            "elseif ($targetLang) { "
            "  try { "
            "    $ci = New-Object System.Globalization.CultureInfo($targetLang); "
            "    $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet, [System.Speech.Synthesis.VoiceAge]::NotSet, 0, $ci) "
            "  } catch {} "
            "} "
            "$s.SetOutputToWaveFile($env:EM_TTS_OUT); "
            "$s.Speak($env:EM_TTS_TEXT); "
            "$s.Dispose();"
        )
        env = os.environ.copy()
        env["EM_TTS_TEXT"] = text[:2500]
        env["EM_TTS_LANG"] = str(lang or "fr-FR").strip()
        env["EM_TTS_VOICE"] = str(voice_name or "").strip()
        env["EM_TTS_OUT"] = tmp_wav
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=30,
            check=False,
        )
        if proc.returncode != 0 or not os.path.isfile(tmp_wav) or os.path.getsize(tmp_wav) < 44:
            return None
        with open(tmp_wav, "rb") as f:
            return f.read(), "audio/wav", "sapi"
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass


def _synthesize_with_espeak(text, lang="fr-FR", voice_name=""):
    espeak_bin = shutil.which("espeak-ng") or shutil.which("espeak")
    if not espeak_bin:
        return None
    short_lang = str(lang or "fr-FR").split("-", 1)[0].split("_", 1)[0].lower() or "fr"
    voice_arg = str(voice_name or "").strip() or short_lang
    proc = subprocess.run(
        [espeak_bin, "-v", voice_arg, "--stdout", text[:2500]],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=25,
        check=False,
    )
    if proc.returncode != 0 or len(proc.stdout) < 44:
        return None
    return proc.stdout, "audio/wav", "espeak"


def _synthesize_with_openai_http(text, base_url="", model="", voice_name="", auth_header="", response_format="wav", timeout=LOCAL_TTS_HTTP_TIMEOUT_SEC):
    """Synthèse vocale HTTP locale compatible OpenAI (ex. Mimvox sur 127.0.0.1:8765/v1/audio/speech).
    Strictement restreinte au loopback via validate_loopback_base_url (protection anti-SSRF)."""
    clean_base = validate_loopback_base_url(base_url or DEFAULT_LOCAL_TTS_HTTP_BASE_URL)
    clean_model = str(model or DEFAULT_LOCAL_TTS_HTTP_MODEL).strip() or DEFAULT_LOCAL_TTS_HTTP_MODEL
    resp_fmt = str(response_format or "wav").strip().lower()
    if resp_fmt not in ("wav", "mp3", "opus", "flac"):
        resp_fmt = "wav"
    payload = {
        "model": clean_model,
        "input": text[:4000],
        "response_format": resp_fmt,
    }
    clean_voice = str(voice_name or "").strip()
    if clean_voice:
        payload["voice"] = clean_voice

    headers = {
        "Content-Type": "application/json",
        "Accept": "*/*",
        "User-Agent": "EducMaths/1.0",
    }
    if auth_header:
        headers["Authorization"] = auth_header

    req = urllib.request.Request(
        f"{clean_base}/audio/speech",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers=headers,
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        audio_bytes = resp.read()
        ctype = (resp.headers.get("Content-Type") or "").split(";", 1)[0].strip()
    if not audio_bytes or len(audio_bytes) < 44:
        raise RuntimeError("Réponse audio vide ou invalide du serveur TTS HTTP local.")
    return audio_bytes, ctype or f"audio/{resp_fmt}", "openai-http"


def handle_local_tts_proxy(handler, logger):
    """Synthétise un texte en audio hors ligne via Mimvox/HTTP OpenAI local, Piper, Windows SAPI ou espeak-ng."""
    try:
        body = handler._read_json_body()
        text = str(body.get("text") or "").strip()
        if not text:
            raise ValueError("Texte à lire manquant.")
        lang = str(body.get("lang") or "fr-FR").strip()
        voice = str(body.get("voice") or "").strip()
        model_path = str(body.get("model") or "").strip()
        base_url = str(body.get("baseUrl") or "").strip()
        response_format = str(body.get("responseFormat") or body.get("response_format") or "wav").strip().lower()
        engine = str(body.get("engine") or "auto").strip().lower()
        if engine == "mimvox":
            engine = "openai-http"
        if engine == "openai-http":
            # Validation stricte anti-SSRF avant tout appel réseau
            base_url = validate_loopback_base_url(base_url or DEFAULT_LOCAL_TTS_HTTP_BASE_URL)
    except Exception as exc:
        handler._send_json(400, {"error": {"message": f"Requête TTS locale invalide : {exc}"}})
        return

    auth_header = (handler.headers.get("Authorization") or "").strip()
    if engine == "openai-http":
        try:
            audio_bytes, mime_type, used_engine = _synthesize_with_openai_http(
                text,
                base_url=base_url,
                model=model_path or DEFAULT_LOCAL_TTS_HTTP_MODEL,
                voice_name=voice,
                auth_header=auth_header,
                response_format=response_format,
            )
        except urllib.error.HTTPError as exc:
            status = exc.code
            raw_err = exc.read().decode("utf-8", errors="replace")[:300]
            if status in (401, 403):
                msg = "Authentification refusée par le serveur TTS local (vérifie le token API Mimvox)."
            elif status == 404:
                msg = f"Endpoint /audio/speech introuvable sur {base_url}."
            else:
                msg = f"Serveur TTS HTTP local HTTP {status} : {raw_err}"
            handler._send_json(status if 400 <= status < 600 else 502, {"error": {"message": msg}})
            return
        except Exception as exc:
            logger.warning(f"{handler.address_string()} - [handle_local_tts_proxy] TTS HTTP local inaccessible ({base_url}) : {exc}")
            handler._send_json(502, {
                "error": {
                    "message": (
                        f"Serveur TTS HTTP local injoignable sur {base_url} "
                        "(active Settings → API dans Mimvox, voir docs/modeles-locaux.md)."
                    )
                }
            })
            return
        handler._send_json(200, {
            "ok": True,
            "engine": used_engine,
            "mimeType": mime_type,
            "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
        })
        return

    order = ["piper", "sapi", "espeak"] if engine == "auto" else [engine]
    result = None
    try:
        for candidate in order:
            if candidate == "piper":
                result = _synthesize_with_piper(text, model_path)
            elif candidate == "sapi":
                result = _synthesize_with_sapi(text, lang=lang, voice_name=voice)
            elif candidate == "espeak":
                result = _synthesize_with_espeak(text, lang=lang, voice_name=voice)
            if result is not None:
                break
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [handle_local_tts_proxy] Échec synthèse locale : {exc}")
        handler._send_json(500, {"error": {"message": f"Erreur TTS local : {exc}"}})
        return

    if result is None:
        handler._send_json(501, {
            "error": {
                "message": (
                    "Aucun moteur TTS local disponible (installe Piper avec un modèle .onnx, "
                    "espeak-ng, ou active la voix navigateur — voir docs/modeles-locaux.md)."
                )
            }
        })
        return

    audio_bytes, mime_type, used_engine = result
    handler._send_json(200, {
        "ok": True,
        "engine": used_engine,
        "mimeType": mime_type,
        "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
    })


def handle_local_asr_proxy(handler, logger):
    """Transcrit un extrait audio en local via faster-whisper ou whisper (détection gracieuse)."""
    try:
        body = handler._read_json_body()
        audio_b64 = str(body.get("audioBase64") or "").strip()
        mime_type = str(body.get("mimeType") or "audio/wav").split(";", 1)[0].strip().lower()
        language = str(body.get("language") or "fr-FR").split("-", 1)[0].split("_", 1)[0].lower() or "fr"
        model_name = str(body.get("model") or "base").strip()
        if not audio_b64:
            raise ValueError("audioBase64 manquant.")
        audio_bytes = base64.b64decode(audio_b64)
    except Exception as exc:
        handler._send_json(400, {"error": {"message": f"Requête ASR locale invalide : {exc}"}})
        return

    has_fw = _has_python_module("faster_whisper")
    has_wh = _has_python_module("whisper")
    if not has_fw and not has_wh:
        handler._send_json(501, {
            "error": {
                "message": (
                    "Whisper local n'est pas installé (ex. pip/uv install faster-whisper). "
                    "Consulte docs/modeles-locaux.md ou utilise un autre moteur micro."
                )
            }
        })
        return

    ext = ".wav" if "wav" in mime_type else (".ogg" if "ogg" in mime_type else (".mp4" if "mp4" in mime_type or "m4a" in mime_type else ".webm"))
    tmp_path = None
    try:
        fd, tmp_path = tempfile.mkstemp(suffix=ext)
        with os.fdopen(fd, "wb") as f:
            f.write(audio_bytes)
        if has_fw:
            from faster_whisper import WhisperModel  # type: ignore
            model = WhisperModel(model_name, device="auto", compute_type="int8")
            segments, _info = model.transcribe(tmp_path, language=language, vad_filter=True)
            text = " ".join(s.text.strip() for s in segments if getattr(s, "text", "").strip()).strip()
            used = "faster-whisper"
        else:
            import whisper  # type: ignore
            model = whisper.load_model(model_name)
            res = model.transcribe(tmp_path, language=language)
            text = str((res or {}).get("text") or "").strip()
            used = "whisper"
        handler._send_json(200, {"ok": True, "text": text, "engine": used, "model": model_name})
    except Exception as exc:
        logger.warning(f"{handler.address_string()} - [handle_local_asr_proxy] Erreur ASR local : {exc}")
        handler._send_json(500, {"error": {"message": f"Transcription locale échouée : {exc}"}})
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
