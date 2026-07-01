#!/usr/bin/env python3
"""Build an After Effects caption job from word timings and pipe-delimited text."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
from pathlib import Path
from typing import Any


WORD_RE = re.compile(r"[A-Za-z0-9']+")


def read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def words_from_text(text: str) -> list[str]:
    return [match.group(0).lower() for match in WORD_RE.finditer(text)]


def normalize_word(word: str) -> str:
    found = words_from_text(word)
    return found[0] if found else ""


def load_words(path: Path) -> list[dict[str, Any]]:
    payload = read_json(path)
    raw_words = payload.get("words", payload) if isinstance(payload, dict) else payload
    if not isinstance(raw_words, list):
        raise ValueError(f"word timings must be a list or an object with words: {path}")

    words: list[dict[str, Any]] = []
    for index, item in enumerate(raw_words):
        if not isinstance(item, dict):
            raise ValueError(f"word timing {index} is not an object")
        text = str(item.get("word") or item.get("text") or "").strip()
        if not text:
            continue
        start = float(item.get("start", item.get("startTime", 0)))
        end = float(item.get("end", item.get("endTime", start)))
        if end < start:
            end = start
        words.append({"word": text, "start": start, "end": end, "index": len(words)})
    if not words:
        raise ValueError(f"no word timings found in {path}")
    return words


def auto_phrases(words: list[dict[str, Any]], max_words: int) -> list[list[dict[str, Any]]]:
    max_words = max(1, int(max_words or 2))
    return [words[index : index + max_words] for index in range(0, len(words), max_words)]


def phrase_groups_from_text(text: str, words: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    phrases = [part.strip() for part in text.replace("\r\n", "\n").replace("\r", "\n").split("|")]
    phrases = [part for part in phrases if part]
    expected = [normalize_word(item["word"]) for item in words]
    actual: list[str] = []
    phrase_word_counts: list[int] = []
    for phrase in phrases:
        phrase_words = words_from_text(phrase)
        phrase_word_counts.append(len(phrase_words))
        actual.extend(phrase_words)

    if actual != expected:
        raise ValueError(
            "phrase text words do not match word timings; keep the same words and move only delimiters"
        )

    groups: list[list[dict[str, Any]]] = []
    cursor = 0
    for count in phrase_word_counts:
        groups.append(words[cursor : cursor + count])
        cursor += count
    return groups


def segment_from_group(group: list[dict[str, Any]], index: int) -> dict[str, Any]:
    text = " ".join(str(item["word"]).strip() for item in group).strip()
    start = float(group[0]["start"])
    end = float(group[-1]["end"])
    segment_words = []
    for local_index, item in enumerate(group):
        segment_words.append(
            {
                "word": item["word"],
                "start": float(item["start"]),
                "end": float(item["end"]),
                "index": local_index,
            }
        )
    return {
        "index": index,
        "text": text,
        "aeText": text,
        "start": start,
        "end": end,
        "displayStart": start,
        "displayEnd": max(end, start + 0.08),
        "words": segment_words,
    }


def make_job(config: dict[str, Any], options: dict[str, Any], words: list[dict[str, Any]], groups: list[list[dict[str, Any]]]) -> dict[str, Any]:
    comp = dict(config.get("comp") or {})
    style = dict(config.get("style") or {})
    comp["width"] = int(options.get("sequenceWidth") or comp.get("width") or 1440)
    comp["height"] = int(options.get("sequenceHeight") or comp.get("height") or 2560)
    comp["frameRate"] = float(options.get("sequenceFps") or comp.get("frameRate") or 30)
    comp["duration"] = float(options.get("sequenceDuration") or words[-1]["end"])
    segments = [segment_from_group(group, index) for index, group in enumerate(groups)]
    return {
        "schema": "premiere-ae-caption-bridge-job.v1",
        "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "source": {
            "path": options.get("sourcePath", ""),
            "kind": options.get("sourceKind", ""),
            "sequenceName": options.get("sequenceName", ""),
            "audioTrackIndex": options.get("audioTrackIndex"),
            "audioTrackLabel": options.get("audioTrackLabel", ""),
        },
        "output": {
            "afterEffectsProjectPath": config.get("afterEffectsProjectPath", ""),
        },
        "compositionMode": options.get("compositionMode") or "new",
        "comp": comp,
        "style": style,
        "segments": segments,
    }


def enqueue_request(config: dict[str, Any], job_path: Path) -> Path:
    queue_root = Path(config["queueRoot"])
    request_dir = queue_root / "pending"
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    request_path = request_dir / f"{stamp}-build-caption-comp.json"
    payload = {
        "schema": "premiere-ae-caption-bridge-request.v1",
        "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "jobPath": str(job_path),
        "buildScriptPath": config.get("afterEffectsBuildScriptPath", ""),
        "configPath": config.get("configPath", ""),
    }
    write_json(request_path, payload)
    return request_path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    parser.add_argument("--options", required=True)
    args = parser.parse_args()

    config_path = Path(args.config)
    options_path = Path(args.options)
    config = read_json(config_path)
    config["configPath"] = str(config_path)
    options = read_json(options_path)

    word_path = Path(options.get("wordTimingsPath") or config.get("wordTimingsPath") or "")
    if not word_path.exists():
        raise FileNotFoundError(
            f"word timings missing: {word_path}. Run your transcriber first or set transcriberCommandTemplate."
        )
    words = load_words(word_path)

    phrase_text_path = Path(options.get("phraseTextPath") or "")
    if phrase_text_path.exists():
        phrase_text = phrase_text_path.read_text(encoding="utf-8")
        groups = phrase_groups_from_text(phrase_text, words)
    else:
        max_words = config.get("style", {}).get("maxWordsPerCaption", 2)
        groups = auto_phrases(words, int(max_words))
        phrase_text = " | ".join(" ".join(item["word"] for item in group) for group in groups)

    phrase_output_path = Path(config["phraseOutputPath"])
    write_text(phrase_output_path, phrase_text)

    job = make_job(config, options, words, groups)
    job_path = Path(config["captionJobPath"])
    write_json(job_path, job)

    request_path = ""
    if options.get("enqueue"):
        request_path = str(enqueue_request(config, job_path))

    write_text(
        Path(config["handoffPath"]),
        "\n".join(
            [
                f"Caption job: {job_path}",
                f"After Effects project: {config.get('afterEffectsProjectPath', '')}",
                f"Segments: {len(job['segments'])}",
                f"Queued request: {request_path or 'not queued'}",
            ]
        ),
    )
    print(json.dumps({"ok": True, "jobPath": str(job_path), "requestPath": request_path, "segments": len(job["segments"])}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
