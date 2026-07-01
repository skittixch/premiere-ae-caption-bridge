(function () {
  "use strict";

  var cs = new CSInterface();
  var trackSelect = document.getElementById("trackSelect");
  var refreshButton = document.getElementById("refreshButton");
  var transcribeButton = document.getElementById("transcribeButton");
  var recreateButton = document.getElementById("recreateButton");
  var phraseText = document.getElementById("phraseText");
  var compositionMode = document.getElementById("compositionMode");
  var statusLog = document.getElementById("statusLog");
  var projectState = document.getElementById("projectState");
  var phraseDirty = false;
  var pollTimer = null;

  function parseResult(result) {
    try {
      return JSON.parse(result);
    } catch (err) {
      return { ok: false, error: result || String(err) };
    }
  }

  function setLog(text) {
    statusLog.textContent = text || "";
  }

  function setBusy(isBusy) {
    transcribeButton.disabled = isBusy;
    recreateButton.disabled = isBusy;
    refreshButton.disabled = isBusy;
  }

  function selectedTrack() {
    return parseInt(trackSelect.value || "1", 10);
  }

  function populateTracks(sequence) {
    var tracks = sequence && sequence.audioTracks ? sequence.audioTracks : [];
    var current = trackSelect.value || "1";
    trackSelect.innerHTML = "";
    if (!tracks.length) {
      tracks = [{ oneBased: 1, label: "A1 (fallback)", clipCount: 0 }];
    }
    tracks.forEach(function (track) {
      var option = document.createElement("option");
      option.value = String(track.oneBased || track.index + 1);
      option.textContent = (track.label || "A" + option.value) + " (" + (track.clipCount || 0) + " clips)";
      trackSelect.appendChild(option);
    });
    trackSelect.value = current;
    if (!trackSelect.value) {
      trackSelect.value = "1";
    }
  }

  function describeStatus(data) {
    var lines = [];
    if (data.sequence) {
      lines.push(data.sequence.sequenceName + "  " + data.sequence.width + "x" + data.sequence.height);
    }
    if (data.sourceInfo) {
      lines.push("Source: " + data.sourceInfo.audioTrackLabel);
      lines.push(data.sourceInfo.sourcePath);
    }
    if (data.status) {
      lines.push("Worker: " + data.status.state + (data.status.exitCode >= 0 ? " (" + data.status.exitCode + ")" : ""));
      if (data.status.logPath) {
        lines.push("Log: " + data.status.logPath);
      }
      if (data.status.error) {
        lines.push(data.status.error);
      }
    }
    if (data.message) {
      lines.push("");
      lines.push(data.message);
    }
    return lines.join("\n");
  }

  function applyStatus(data) {
    if (data.projectPath) {
      projectState.textContent = data.projectPath;
    }
    if (data.sequence) {
      populateTracks(data.sequence);
    }
    if (data.phraseText && !phraseDirty) {
      phraseText.value = data.phraseText;
    }
    setLog(describeStatus(data));
    if (data.status && (data.status.state === "complete" || data.status.state === "failed")) {
      setBusy(false);
      stopPolling();
    }
  }

  function refreshTracks() {
    cs.evalScript("captionBridgeGetSequenceInfo()", function (result) {
      var data = parseResult(result);
      if (data.ok) {
        projectState.textContent = data.sequence.projectPath || data.sequence.sequenceName;
        populateTracks(data.sequence);
        setLog(data.sequence.sequenceName + "\nAudio tracks: " + data.sequence.audioTrackCount);
      } else {
        populateTracks(null);
        setLog(data.error || "Track refresh failed");
      }
    });
  }

  function refreshStatus() {
    cs.evalScript("captionBridgeStatus()", function (result) {
      var data = parseResult(result);
      if (data.ok) {
        applyStatus(data);
      } else {
        setBusy(false);
        setLog(data.error || "Status failed");
      }
    });
  }

  function startPolling() {
    stopPolling();
    pollTimer = window.setInterval(refreshStatus, 3000);
  }

  function stopPolling() {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function transcribeTrack() {
    setBusy(true);
    phraseDirty = false;
    setLog("Exporting selected Premiere audio track...");
    cs.evalScript("captionBridgeBeginTrackTranscription(" + selectedTrack() + ")", function (result) {
      var data = parseResult(result);
      if (data.ok) {
        setLog(data.message + "\n" + data.sourceInfo.sourcePath);
        startPolling();
      } else {
        setBusy(false);
        setLog(data.error || "Transcription launch failed");
      }
    });
  }

  function recreateInAfterEffects() {
    var text = phraseText.value || "";
    if (!text.replace(/\s+/g, "")) {
      setLog("Caption timing text is empty.");
      return;
    }
    setBusy(true);
    setLog("Queueing After Effects rebuild...");
    cs.evalScript(
      "captionBridgeRecreateCaptionsToAE(" +
        selectedTrack() + ", " +
        JSON.stringify(text) + ", " +
        JSON.stringify(compositionMode.value) +
      ")",
      function (result) {
        var data = parseResult(result);
        if (data.ok) {
          phraseDirty = false;
          setLog(data.message);
          startPolling();
        } else {
          setBusy(false);
          setLog(data.error || "AE rebuild launch failed");
        }
      }
    );
  }

  phraseText.addEventListener("input", function () {
    phraseDirty = true;
  });
  refreshButton.addEventListener("click", refreshTracks);
  transcribeButton.addEventListener("click", transcribeTrack);
  recreateButton.addEventListener("click", recreateInAfterEffects);

  refreshTracks();
  refreshStatus();
}());

