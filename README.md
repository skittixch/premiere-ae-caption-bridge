# Premiere AE Caption Bridge

A small Adobe Premiere Pro panel pattern for intentional social captions:

1. Pick the active Premiere sequence audio track to transcribe.
2. Export only that audio track to a temporary audio file.
3. Run a local Whisper/faster-whisper worker.
4. Show a paragraph editor where caption groups are separated by ` | `.
5. Send the regrouped captions to After Effects as editable text layers.
6. Rebuild the current caption comp or create a new rebuild comp.

This repo is the public, reusable extraction of a local production workflow. It deliberately excludes client project files, media, rendered exports, `.prproj`, `.aep`, and machine-specific queue output.

## What Is Included

- `cep/` - a CEP panel shell for Premiere Pro.
- `worker/prepare_caption_job.py` - a source-aware worker skeleton for turning word timings plus ` | ` delimiters into an AE job JSON.
- `after-effects/CaptionCompJobRunner.jsx` - a no-alert AE queue runner pattern.
- `after-effects/BuildCaptionComp.jsx` - an editable text-layer comp builder pattern.
- `config/project.config.example.json` - the machine/project paths you adapt locally.
- `scripts/judge-package.ps1` - a deterministic package check.

## Why This Exists

Premiere captions are fast to create but awkward to art-direct when the desired style is one or a few emphasized words on screen. After Effects gives better typography, text animator control, and rebuildable comps, but manual copy/paste round trips are fragile.

The bridge keeps the edit in Premiere, the transcript timing in local JSON sidecars, and the visual caption build in After Effects.

## Local Setup

1. Copy `config/project.config.example.json` to `config/local.config.json`.
2. Set the project root, queue root, output root, and After Effects script paths.
3. Copy `cep/` into your user CEP extensions folder or symlink it during development.
4. Add Adobe's `CSInterface.js` to `cep/client/lib/CSInterface.js`.
5. Restart Premiere and open the panel from `Window > Extensions`.
6. Keep After Effects closed or in a clean script state before the first queue run.

The current implementation target is Windows with Premiere Pro, After Effects, PowerShell, Python, ffmpeg/ffprobe, and faster-whisper available locally.

## Caption Text Model

The editor uses ` | ` as a temporal delimiter:

```text
We are walking | into the shop | and ordering tacos
```

Move delimiters to change caption grouping. Keep the same word count unless you also correct timing metadata; the worker should fail closed if phrase text adds or drops words.

## Safety

- The AE runner writes status JSON instead of using blocking `alert()` popups.
- The worker caches word timings by source signature, so it does not silently reuse timings from the wrong export.
- The package judge rejects project-specific strings and private media extensions.
- The repo intentionally excludes generated media, Adobe project files, and local queue output.

## Validation

```powershell
npm run judge
```

The judge checks required files, parses JSON, runs JavaScript syntax checks when Node is available, and rejects private project identifiers.

