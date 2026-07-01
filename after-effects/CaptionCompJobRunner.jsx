/*
CaptionCompJobRunner.jsx

No-alert After Effects queue runner. PowerShell writes a bootstrap JSX that sets
CAPTION_BRIDGE_CONFIG_PATH before evaluating this file.
*/

(function captionBridgeRunner() {
    function normalizePath(path) {
        return String(path).replace(/\\/g, "/");
    }

    function dirname(path) {
        var normalized = normalizePath(path);
        var index = normalized.lastIndexOf("/");
        return index < 0 ? "" : normalized.substring(0, index);
    }

    function ensureFolder(path) {
        if (!path) {
            return;
        }
        var folder = new Folder(normalizePath(path));
        if (folder.exists) {
            return;
        }
        var parent = dirname(path);
        if (parent && parent !== normalizePath(path)) {
            ensureFolder(parent);
        }
        if (!folder.create() && !folder.exists) {
            throw new Error("Could not create folder: " + path);
        }
    }

    function readTextFile(path) {
        var file = new File(normalizePath(path));
        if (!file.exists) {
            throw new Error("File not found: " + path);
        }
        file.encoding = "UTF-8";
        if (!file.open("r")) {
            throw new Error("Could not open file: " + path);
        }
        var text = file.read();
        file.close();
        return text;
    }

    function writeTextFile(path, text) {
        ensureFolder(dirname(path));
        var file = new File(normalizePath(path));
        file.encoding = "UTF-8";
        if (!file.open("w")) {
            throw new Error("Could not write file: " + path);
        }
        file.write(text);
        file.close();
    }

    function readJson(path) {
        return JSON.parse(readTextFile(path));
    }

    function writeJson(path, data) {
        writeTextFile(path, JSON.stringify(data, null, 2));
    }

    function nowIso() {
        return new Date().toISOString();
    }

    function configuredConfigPath() {
        try {
            if (typeof CAPTION_BRIDGE_CONFIG_PATH !== "undefined" && CAPTION_BRIDGE_CONFIG_PATH) {
                return normalizePath(CAPTION_BRIDGE_CONFIG_PATH);
            }
        } catch (err) {
        }
        throw new Error("CAPTION_BRIDGE_CONFIG_PATH is not set.");
    }

    function firstPendingRequest(queueRoot) {
        var pending = new Folder(normalizePath(queueRoot) + "/pending");
        if (!pending.exists) {
            return null;
        }
        var files = pending.getFiles("*.json");
        if (!files || files.length < 1) {
            return null;
        }
        files.sort(function (a, b) {
            return String(a.name) > String(b.name) ? 1 : -1;
        });
        return files[0];
    }

    function statusPath(config) {
        return normalizePath(config.statusPath || (normalizePath(config.queueRoot) + "/caption-launch-status.json"));
    }

    var beganSuppress = false;
    try {
        if (app.beginSuppressDialogs) {
            app.beginSuppressDialogs();
            beganSuppress = true;
        }
    } catch (suppressErr) {
    }

    try {
        var configPath = configuredConfigPath();
        var config = readJson(configPath);
        var requestFile = firstPendingRequest(config.queueRoot);
        if (!requestFile) {
            writeJson(statusPath(config), {
                schema: "premiere-ae-caption-bridge-ae-status.v1",
                generatedAt: nowIso(),
                state: "idle",
                message: "No pending caption requests."
            });
            return;
        }

        var requestPath = normalizePath(requestFile.fsName);
        var request = readJson(requestPath);
        writeJson(statusPath(config), {
            schema: "premiere-ae-caption-bridge-ae-status.v1",
            generatedAt: nowIso(),
            state: "after-effects-running",
            requestPath: requestPath,
            message: "After Effects caption build running."
        });

        CAPTION_BRIDGE_JOB_PATH = normalizePath(request.jobPath);
        $.evalFile(new File(normalizePath(request.buildScriptPath || config.afterEffectsBuildScriptPath)));

        var result = {};
        try {
            result = CAPTION_BRIDGE_LAST_RESULT || {};
        } catch (resultErr) {
        }

        var resultsRoot = normalizePath(config.queueRoot) + "/results";
        ensureFolder(resultsRoot);
        var resultPath = resultsRoot + "/" + requestFile.name.replace(/\.json$/i, ".result.json");
        writeJson(resultPath, {
            schema: "premiere-ae-caption-bridge-result.v1",
            generatedAt: nowIso(),
            ok: true,
            requestPath: requestPath,
            result: result
        });
        requestFile.remove();
        writeJson(statusPath(config), {
            schema: "premiere-ae-caption-bridge-ae-status.v1",
            generatedAt: nowIso(),
            state: "after-effects-complete",
            requestPath: requestPath,
            resultPath: resultPath,
            result: result
        });
    } catch (err) {
        try {
            var failedConfig = null;
            try {
                failedConfig = readJson(configuredConfigPath());
            } catch (configErr) {
            }
            if (failedConfig) {
                writeJson(statusPath(failedConfig), {
                    schema: "premiere-ae-caption-bridge-ae-status.v1",
                    generatedAt: nowIso(),
                    state: "after-effects-failed",
                    error: err.toString()
                });
            }
        } catch (writeErr) {
        }
        throw err;
    } finally {
        try {
            if (beganSuppress && app.endSuppressDialogs) {
                app.endSuppressDialogs(false);
            }
        } catch (endSuppressErr) {
        }
    }
}());
