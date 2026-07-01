/*
Host ExtendScript for the Premiere AE Caption Bridge CEP panel.

Keep this file project-neutral. Configure paths in config/local.config.json and
symlink/copy the repo folder into the user CEP extensions directory during
development.
*/

var CAPTION_BRIDGE_TICKS_PER_SECOND = 254016000000;

function captionBridgeJson(data) {
    return JSON.stringify(data);
}

function captionBridgeNormalizePath(path) {
    return String(path).replace(/\\/g, "/");
}

function captionBridgeWindowsPath(path) {
    return captionBridgeNormalizePath(path).replace(/\//g, "\\");
}

function captionBridgeDirname(path) {
    var normalized = captionBridgeNormalizePath(path);
    var index = normalized.lastIndexOf("/");
    if (index < 0) {
        return "";
    }
    return normalized.substring(0, index);
}

function captionBridgeEnsureFolder(path) {
    if (!path) {
        return;
    }
    var folder = new Folder(captionBridgeNormalizePath(path));
    if (folder.exists) {
        return;
    }
    var parent = captionBridgeDirname(path);
    if (parent && parent !== captionBridgeNormalizePath(path)) {
        captionBridgeEnsureFolder(parent);
    }
    if (!folder.create() && !folder.exists) {
        throw new Error("Could not create folder: " + path);
    }
}

function captionBridgeReadTextFile(path, maxChars) {
    var file = new File(captionBridgeNormalizePath(path));
    if (!file.exists) {
        return "";
    }
    file.encoding = "UTF-8";
    if (!file.open("r")) {
        return "";
    }
    var text = file.read();
    file.close();
    if (maxChars && text.length > maxChars) {
        return text.substring(0, maxChars) + "...";
    }
    return text;
}

function captionBridgeWriteTextFile(path, text) {
    captionBridgeEnsureFolder(captionBridgeDirname(path));
    var file = new File(captionBridgeNormalizePath(path));
    file.encoding = "UTF-8";
    if (!file.open("w")) {
        throw new Error("Could not write file: " + path);
    }
    file.write(text);
    file.close();
}

function captionBridgeReadJsonFile(path) {
    var text = captionBridgeReadTextFile(path, 0);
    if (!text) {
        return null;
    }
    return JSON.parse(text);
}

function captionBridgeWriteJsonFile(path, data) {
    captionBridgeWriteTextFile(path, JSON.stringify(data, null, 2));
}

function captionBridgeScriptRoot() {
    var script = new File($.fileName);
    return captionBridgeNormalizePath(script.parent.parent.fsName);
}

function captionBridgeConfigCandidates() {
    var root = captionBridgeScriptRoot();
    var parent = captionBridgeDirname(root);
    return [
        root + "/config/local.config.json",
        parent + "/config/local.config.json",
        root + "/config/project.config.example.json",
        parent + "/config/project.config.example.json"
    ];
}

function captionBridgeLoadConfig() {
    var candidates = captionBridgeConfigCandidates();
    for (var i = 0; i < candidates.length; i += 1) {
        var file = new File(candidates[i]);
        if (file.exists) {
            var config = captionBridgeReadJsonFile(candidates[i]);
            config.configPath = captionBridgeNormalizePath(file.fsName);
            return config;
        }
    }
    throw new Error("No Caption Bridge config found. Copy config/project.config.example.json to config/local.config.json.");
}

function captionBridgeProjectPath() {
    try {
        if (app.project && app.project.path) {
            return captionBridgeNormalizePath(app.project.path);
        }
    } catch (err) {
    }
    return "";
}

function captionBridgeActiveSequence() {
    if (!app.project || !app.project.activeSequence) {
        throw new Error("No active Premiere sequence.");
    }
    return app.project.activeSequence;
}

function captionBridgeCollectionItem(collection, index) {
    if (!collection) {
        return null;
    }
    try {
        if (collection[index]) {
            return collection[index];
        }
    } catch (err1) {
    }
    try {
        if (typeof collection.getItemAt === "function") {
            return collection.getItemAt(index);
        }
    } catch (err2) {
    }
    return null;
}

function captionBridgeCollectionCount(collection) {
    if (!collection) {
        return 0;
    }
    if (typeof collection.length === "number") {
        return collection.length;
    }
    if (typeof collection.numTracks === "number") {
        return collection.numTracks;
    }
    if (typeof collection.numItems === "number") {
        return collection.numItems;
    }
    return 0;
}

function captionBridgeSafeSequenceName(name) {
    return String(name || "active-sequence").replace(/[^A-Za-z0-9_.-]+/g, "_");
}

function captionBridgeSequenceDurationSeconds(sequence) {
    try {
        var endTicks = Number(sequence.end);
        var zeroTicks = Number(sequence.zeroPoint || 0);
        if (!isNaN(endTicks) && endTicks > zeroTicks) {
            return (endTicks - zeroTicks) / CAPTION_BRIDGE_TICKS_PER_SECOND;
        }
    } catch (err) {
    }
    return 0;
}

function captionBridgeSequenceFps(sequence) {
    try {
        var timebase = Number(sequence.timebase);
        if (!isNaN(timebase) && timebase > 0) {
            return CAPTION_BRIDGE_TICKS_PER_SECOND / timebase;
        }
    } catch (err) {
    }
    return 30;
}

function captionBridgeTrackSummary(track, index) {
    var clips = track ? track.clips : null;
    var muted = null;
    try {
        muted = track && track.isMuted ? track.isMuted() : null;
    } catch (err) {
    }
    return {
        index: index,
        oneBased: index + 1,
        label: "A" + (index + 1) + (track && track.name ? " - " + track.name : ""),
        name: track && track.name ? String(track.name) : "Audio " + (index + 1),
        clipCount: captionBridgeCollectionCount(clips),
        muted: muted
    };
}

function captionBridgeSequenceInfoObject() {
    var sequence = captionBridgeActiveSequence();
    var audioTracks = sequence.audioTracks;
    var audioTrackCount = captionBridgeCollectionCount(audioTracks);
    var tracks = [];
    for (var i = 0; i < audioTrackCount; i += 1) {
        tracks.push(captionBridgeTrackSummary(captionBridgeCollectionItem(audioTracks, i), i));
    }
    return {
        projectPath: captionBridgeProjectPath(),
        sequenceName: String(sequence.name || ""),
        sequenceId: String(sequence.sequenceID || ""),
        width: Number(sequence.frameSizeHorizontal || 1440),
        height: Number(sequence.frameSizeVertical || 2560),
        fps: captionBridgeSequenceFps(sequence),
        duration: captionBridgeSequenceDurationSeconds(sequence),
        audioTrackCount: audioTrackCount,
        audioTracks: tracks
    };
}

function captionBridgeGetSequenceInfo() {
    try {
        return captionBridgeJson({ ok: true, sequence: captionBridgeSequenceInfoObject() });
    } catch (err) {
        return captionBridgeJson({ ok: false, error: err.toString(), projectPath: captionBridgeProjectPath() });
    }
}

function captionBridgeExportSelectedAudioTrack(trackOneBased) {
    var config = captionBridgeLoadConfig();
    var sequence = captionBridgeActiveSequence();
    var trackIndex = parseInt(trackOneBased, 10) - 1;
    var audioTracks = sequence.audioTracks;
    var audioTrackCount = captionBridgeCollectionCount(audioTracks);
    if (isNaN(trackIndex) || trackIndex < 0 || trackIndex >= audioTrackCount) {
        throw new Error("Invalid audio track. Choose A1 through A" + audioTrackCount + ".");
    }

    var selectedTrack = captionBridgeCollectionItem(audioTracks, trackIndex);
    if (!selectedTrack || captionBridgeCollectionCount(selectedTrack.clips) < 1) {
        throw new Error("A" + (trackIndex + 1) + " has no clips to transcribe.");
    }

    var preset = new File(config.audioExportPreset);
    if (!preset.exists) {
        throw new Error("Audio export preset missing: " + captionBridgeWindowsPath(config.audioExportPreset));
    }

    var audioRoot = captionBridgeNormalizePath(config.outputRoot) + "/premiere-track-audio";
    captionBridgeEnsureFolder(audioRoot);
    var outputPath = audioRoot + "/" + captionBridgeSafeSequenceName(sequence.name) + "-A" + (trackIndex + 1) + "-" + new Date().getTime() + ".aiff";
    var outputFile = new File(outputPath);
    if (outputFile.exists) {
        outputFile.remove();
    }

    var muteStates = [];
    for (var i = 0; i < audioTrackCount; i += 1) {
        var track = captionBridgeCollectionItem(audioTracks, i);
        var muted = false;
        try {
            muted = track && track.isMuted ? track.isMuted() : false;
        } catch (readMuteErr) {
        }
        muteStates.push(muted);
    }

    try {
        for (var m = 0; m < audioTrackCount; m += 1) {
            var muteTrack = captionBridgeCollectionItem(audioTracks, m);
            if (muteTrack && muteTrack.setMute) {
                muteTrack.setMute(m === trackIndex ? 0 : 1);
            }
        }
        var result = sequence.exportAsMediaDirect(outputPath, preset.fsName, app.encoder.ENCODE_ENTIRE);
        if (!result || !outputFile.exists) {
            throw new Error("Premiere did not export the selected audio track.");
        }
    } finally {
        for (var r = 0; r < audioTrackCount; r += 1) {
            var restoreTrack = captionBridgeCollectionItem(audioTracks, r);
            if (restoreTrack && restoreTrack.setMute) {
                restoreTrack.setMute(muteStates[r] ? 1 : 0);
            }
        }
    }

    var sequenceInfo = captionBridgeSequenceInfoObject();
    var sourceInfo = {
        schema: "premiere-ae-caption-bridge-source.v1",
        generatedAt: new Date().toISOString(),
        sourcePath: captionBridgeNormalizePath(outputFile.fsName),
        sourceKind: "premiere-audio-track-export",
        sequenceName: sequenceInfo.sequenceName,
        sequenceId: sequenceInfo.sequenceId,
        sequenceWidth: sequenceInfo.width,
        sequenceHeight: sequenceInfo.height,
        sequenceFps: sequenceInfo.fps,
        sequenceDuration: sequenceInfo.duration,
        audioTrackIndex: trackIndex,
        audioTrackLabel: "A" + (trackIndex + 1) + " - " + (selectedTrack.name || "Audio " + (trackIndex + 1))
    };
    captionBridgeWriteJsonFile(config.latestSourcePath, sourceInfo);
    return { config: config, sourceInfo: sourceInfo };
}

function captionBridgeWriteLaunchOptions(config, sourceInfo, options) {
    var payload = {
        schema: "premiere-ae-caption-bridge-options.v1",
        createdAt: new Date().toISOString(),
        configPath: config.configPath,
        sourcePath: sourceInfo.sourcePath,
        sourceKind: sourceInfo.sourceKind,
        sequenceName: sourceInfo.sequenceName,
        sequenceId: sourceInfo.sequenceId,
        sequenceWidth: sourceInfo.sequenceWidth,
        sequenceHeight: sourceInfo.sequenceHeight,
        sequenceFps: sourceInfo.sequenceFps,
        sequenceDuration: sourceInfo.sequenceDuration,
        audioTrackIndex: sourceInfo.audioTrackIndex,
        audioTrackLabel: sourceInfo.audioTrackLabel,
        phraseTextPath: options.phraseTextPath || "",
        forceTranscribe: options.forceTranscribe === true,
        enqueue: options.enqueue === true,
        launchAE: options.launchAE === true,
        compositionMode: options.compositionMode || "new"
    };
    captionBridgeWriteJsonFile(captionBridgeNormalizePath(config.queueRoot) + "/caption-launch-options.json", payload);
    return payload;
}

function captionBridgeRunWorkerHidden(config) {
    var optionsPath = captionBridgeNormalizePath(config.queueRoot) + "/caption-launch-options.json";
    var launcher = new File(config.workerLauncherPath);
    if (!launcher.exists) {
        throw new Error("PowerShell launcher missing: " + captionBridgeWindowsPath(config.workerLauncherPath));
    }
    var command = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "' + captionBridgeWindowsPath(config.workerLauncherPath) + '" -ConfigPath "' + captionBridgeWindowsPath(config.configPath) + '" -OptionsPath "' + captionBridgeWindowsPath(optionsPath) + '"';
    try {
        var shell = new ActiveXObject("WScript.Shell");
        shell.Run(command, 0, false);
        return "hidden";
    } catch (shellErr) {
        launcher.execute();
        return "visible-fallback";
    }
}

function captionBridgeBeginTrackTranscription(trackOneBased) {
    try {
        var exported = captionBridgeExportSelectedAudioTrack(trackOneBased);
        captionBridgeWriteTextFile(exported.config.phraseOutputPath, "");
        var options = captionBridgeWriteLaunchOptions(exported.config, exported.sourceInfo, {
            forceTranscribe: true,
            enqueue: false,
            launchAE: false,
            compositionMode: "new"
        });
        var launchMode = captionBridgeRunWorkerHidden(exported.config);
        return captionBridgeJson({
            ok: true,
            launchMode: launchMode,
            message: "Exported " + exported.sourceInfo.audioTrackLabel + " and started the worker.",
            sourceInfo: exported.sourceInfo,
            options: options
        });
    } catch (err) {
        return captionBridgeJson({ ok: false, error: err.toString(), projectPath: captionBridgeProjectPath() });
    }
}

function captionBridgeRecreateCaptionsToAE(trackOneBased, phraseText, compositionMode) {
    try {
        var config = captionBridgeLoadConfig();
        var sourceInfo = captionBridgeReadJsonFile(config.latestSourcePath);
        var requestedTrackIndex = parseInt(trackOneBased, 10) - 1;
        if (!sourceInfo || sourceInfo.audioTrackIndex !== requestedTrackIndex || !new File(sourceInfo.sourcePath).exists) {
            sourceInfo = captionBridgeExportSelectedAudioTrack(trackOneBased).sourceInfo;
        }
        var cleanPhraseText = String(phraseText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        if (!cleanPhraseText || cleanPhraseText.replace(/\s+/g, "") === "") {
            throw new Error("Phrase text is empty.");
        }
        captionBridgeWriteTextFile(config.phraseTextPath, cleanPhraseText);
        var mode = compositionMode === "replace" ? "replace" : "new";
        var options = captionBridgeWriteLaunchOptions(config, sourceInfo, {
            phraseTextPath: config.phraseTextPath,
            forceTranscribe: false,
            enqueue: true,
            launchAE: true,
            compositionMode: mode
        });
        var launchMode = captionBridgeRunWorkerHidden(config);
        return captionBridgeJson({
            ok: true,
            launchMode: launchMode,
            message: "Queued After Effects caption rebuild.",
            sourceInfo: sourceInfo,
            options: options
        });
    } catch (err) {
        return captionBridgeJson({ ok: false, error: err.toString(), projectPath: captionBridgeProjectPath() });
    }
}

function captionBridgeStatus() {
    try {
        var config = captionBridgeLoadConfig();
        var sequenceInfo = null;
        try {
            sequenceInfo = captionBridgeSequenceInfoObject();
        } catch (sequenceErr) {
        }
        var status = null;
        try {
            status = captionBridgeReadJsonFile(config.statusPath);
        } catch (statusErr) {
        }
        var sourceInfo = null;
        try {
            sourceInfo = captionBridgeReadJsonFile(config.latestSourcePath);
        } catch (sourceErr) {
        }
        return captionBridgeJson({
            ok: true,
            projectPath: captionBridgeProjectPath(),
            sequence: sequenceInfo,
            sourceInfo: sourceInfo,
            status: status,
            phraseText: captionBridgeReadTextFile(config.phraseOutputPath, 120000),
            message: captionBridgeReadTextFile(config.handoffPath, 1800)
        });
    } catch (err) {
        return captionBridgeJson({ ok: false, error: err.toString(), projectPath: captionBridgeProjectPath() });
    }
}
