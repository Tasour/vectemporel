#!/usr/bin/env python3
"""
Pont de traduction Argos (local, gratuit) pour le corpus Vectemporel.

Protocole : une requête JSON par ligne sur stdin, une réponse JSON par ligne
sur stdout.

    {"id": "abc", "lang": "tr", "text": "Karaman, Antik Çağ'da..."}
    {"id": "abc", "text": "Karaman était, dans l'Antiquité..."}

Les modèles Argos ne couvrent que X→en et en→fr : la traduction passe par
l'anglais. Les modèles sont téléchargés à la demande, décompressés dans
VEctemporel_ARGO_HOME et gardés en mémoire.
"""

import hashlib
import io
import json
import os
import sys
import zipfile
import urllib.request

INDEX_URL = "https://raw.githubusercontent.com/argosopentech/argospm-index/main/index.json"
USER_AGENT = "Vectemporel-research/1.0 (https://github.com/tasour/vectemporel)"
HOME = os.environ.get("VECTEMPOREL_ARGO_HOME", "/var/tmp/argos-models")
VENV_OK = True

try:
    import ctranslate2
    import sentencepiece as spm
except ImportError as exc:  # pragma: no cover
    sys.stderr.write(f"dépendances manquantes: {exc}\n")
    sys.exit(2)

_index = None
_models = {}
_cache = {}


def index():
    global _index
    if _index is None:
        request = urllib.request.Request(INDEX_URL, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=30) as response:
            _index = json.load(response)
    return _index


def package_url(source: str, target: str):
    for entry in index():
        if entry["from_code"] == source and entry["to_code"] == target:
            return entry["links"][0]
    return None


def ensure_model(source: str, target: str):
    """Télécharge et décompresse le modèle, puis le charge."""
    key = f"{source}_{target}"
    if key in _models:
        return _models[key]

    root = os.path.join(HOME, f"translate-{key}")
    model_dir = None
    for base, _dirs, files in os.walk(root):
        if "metadata.json" in files and os.path.isdir(os.path.join(base, "model")):
            model_dir = base
            break

    if model_dir is None:
        url = package_url(source, target)
        if url is None:
            raise RuntimeError(f"paquet Argos absent pour {source}->{target}")
        os.makedirs(HOME, exist_ok=True)
        archive = os.path.join(HOME, f"{key}.argosmodel")
        if not os.path.exists(archive):
            request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=120) as response, open(archive + ".part", "wb") as handle:
                while True:
                    chunk = response.read(1 << 20)
                    if not chunk:
                        break
                    handle.write(chunk)
            os.replace(archive + ".part", archive)
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(root)
        for base, _dirs, files in os.walk(root):
            if "metadata.json" in files and os.path.isdir(os.path.join(base, "model")):
                model_dir = base
                break
        if model_dir is None:
            raise RuntimeError(f"archive Argos illisible pour {key}")

    translator = ctranslate2.Translator(os.path.join(model_dir, "model"), device="cpu", compute_type="int8")
    piece = spm.SentencePieceProcessor(model_file=os.path.join(model_dir, "sentencepiece.model"))
    _models[key] = (translator, piece)
    return _models[key]


def run(model, text):
    translator, piece = model
    pieces = piece.encode(text, out_type=str)
    out = translator.translate_batch([pieces], beam_size=4, max_batch_size=16, replace_unknowns=True)
    return "".join(out[0].hypotheses[0]).replace("\u2581", " ").strip()


def translate(text: str, lang: str) -> str:
    if lang in ("fr", ""):
        return text
    key = hashlib.sha1(f"{lang}\u0000{text}".encode("utf-8")).hexdigest()
    if key in _cache:
        return _cache[key]
    if lang == "en":
        result = run(ensure_model("en", "fr"), text)
    else:
        english = run(ensure_model(lang, "en"), text)
        result = run(ensure_model("en", "fr"), english)
    _cache[key] = result
    return result


def main():
    sys.stderr.write(f"argos prêt (modèles: {HOME})\n")
    sys.stderr.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            text = translate(request.get("text", ""), request.get("lang", ""))
            answer = {"id": request.get("id"), "text": text}
        except Exception as exc:  # noqa: BLE001 — on renvoie l'erreur au client
            answer = {"id": None, "error": str(exc)}
        sys.stdout.write(json.dumps(answer, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
