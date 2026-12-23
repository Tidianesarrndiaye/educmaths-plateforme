#!/usr/bin/env python3
"""
EducMaths — relais locaux vers les API IA & ASR externes (NVIDIA NIM, Riva gRPC, Groq).

Permet au navigateur d'appeler des API sans en-têtes CORS (NVIDIA NIM, Groq) ou
en gRPC (NVIDIA Riva ASR) via le serveur local 127.0.0.1, sans jamais journaliser
ni persister l'en-tête Authorization.
"""
import base64
import io
import re
import time
import urllib.error
import urllib.request
import wave

NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"
GROQ_AUDIO_ENDPOINT = "https://api.groq.com/openai/v1/audio/transcriptions"
GROQ_AUDIO_TIMEOUT_SEC = 90
NVIDIA_RIVA_URI = "grpc.nvcf.nvidia.com:443"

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
