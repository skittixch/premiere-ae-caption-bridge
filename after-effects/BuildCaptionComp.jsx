/*
BuildCaptionComp.jsx

After Effects builder for Premiere AE Caption Bridge jobs. It creates editable
text layers and avoids alert() so scripted queue runs cannot block on a modal.
*/

(function buildCaptionBridgeComp() {
    function normalizePath(path) {
        return String(path).replace(/\\/g, "/");
    }

    function dirname(path) {
        var normalized = normalizePath(path);
        var index = normalized.lastIndexOf("/");
        return index < 0 ? "" : normalized.substring(0, index);
    }

    function basename(path) {
        var normalized = normalizePath(path);
        var index = normalized.lastIndexOf("/");
        return index < 0 ? normalized : normalized.substring(index + 1);
    }

    function stripExtension(name) {
        var index = name.lastIndexOf(".");
        return index < 0 ? name : name.substring(0, index);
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

    function configuredJobPath() {
        try {
            if (typeof CAPTION_BRIDGE_JOB_PATH !== "undefined" && CAPTION_BRIDGE_JOB_PATH) {
                return normalizePath(CAPTION_BRIDGE_JOB_PATH);
            }
        } catch (err) {
        }
        var chosen = File.openDialog("Choose Caption Bridge job JSON", "*.json");
        return chosen ? normalizePath(chosen.fsName) : "";
    }

    function numberOrDefault(value, fallback) {
        return typeof value === "number" && !isNaN(value) ? value : fallback;
    }

    function colorOrDefault(value, fallback) {
        if (value && value.length >= 3) {
            return [Number(value[0]), Number(value[1]), Number(value[2])];
        }
        return fallback;
    }

    function findProperty(group, matchName, displayNames) {
        if (group && matchName) {
            try {
                var direct = group.property(matchName);
                if (direct) {
                    return direct;
                }
            } catch (err1) {
            }
        }
        if (!group) {
            return null;
        }
        for (var i = 1; i <= group.numProperties; i += 1) {
            var child = group.property(i);
            if (!child) {
                continue;
            }
            if (matchName && child.matchName === matchName) {
                return child;
            }
            if (displayNames) {
                for (var j = 0; j < displayNames.length; j += 1) {
                    if (child.name === displayNames[j]) {
                        return child;
                    }
                }
            }
        }
        return null;
    }

    function setVectorProperty(prop, values) {
        var current = prop.value;
        if (current && current.length === 2) {
            prop.setValue([values[0], values[1]]);
        } else {
            prop.setValue([values[0], values[1], values[2] || 0]);
        }
    }

    function displayText(segment, style) {
        var text = segment.aeText || segment.text || "";
        if (style && (style.textTransform === "uppercase" || style.uppercase === true)) {
            return String(text).toUpperCase();
        }
        return text;
    }

    function compNameExists(name) {
        if (!app.project) {
            return false;
        }
        for (var i = 1; i <= app.project.numItems; i += 1) {
            var item = app.project.item(i);
            if (item && item instanceof CompItem && item.name === name) {
                return true;
            }
        }
        return false;
    }

    function uniqueCompName(baseName) {
        if (!compNameExists(baseName)) {
            return baseName;
        }
        var suffix = 2;
        var candidate = baseName + " - rebuild " + suffix;
        while (compNameExists(candidate)) {
            suffix += 1;
            candidate = baseName + " - rebuild " + suffix;
        }
        return candidate;
    }

    function findReusableComp(baseName) {
        try {
            if (app.project.activeItem && app.project.activeItem instanceof CompItem && app.project.activeItem.name.substring(0, baseName.length) === baseName) {
                return app.project.activeItem;
            }
        } catch (err) {
        }
        for (var i = 1; i <= app.project.numItems; i += 1) {
            var item = app.project.item(i);
            if (item && item instanceof CompItem && item.name.substring(0, baseName.length) === baseName) {
                return item;
            }
        }
        return null;
    }

    function clearCompLayers(comp) {
        while (comp && comp.numLayers > 0) {
            comp.layer(1).remove();
        }
    }

    function createOrReuseComp(job) {
        var compSpec = job.comp || {};
        var baseName = compSpec.name || "Caption Bridge Comp";
        var mode = String(job.compositionMode || "new").toLowerCase();
        if (mode === "replace") {
            var reusable = findReusableComp(baseName);
            if (reusable) {
                clearCompLayers(reusable);
                reusable.name = baseName;
                reusable.duration = numberOrDefault(compSpec.duration, reusable.duration);
                reusable.frameRate = numberOrDefault(compSpec.frameRate, reusable.frameRate);
                return reusable;
            }
        }
        return app.project.items.addComp(
            mode === "replace" ? baseName : uniqueCompName(baseName),
            numberOrDefault(compSpec.width, 1440),
            numberOrDefault(compSpec.height, 2560),
            numberOrDefault(compSpec.pixelAspect, 1),
            numberOrDefault(compSpec.duration, 90),
            numberOrDefault(compSpec.frameRate, 30)
        );
    }

    function layerName(segment) {
        var prefix = "000" + segment.index;
        prefix = prefix.substring(prefix.length - 3);
        var text = String(segment.text || "").replace(/[\r\n]+/g, " ");
        if (text.length > 34) {
            text = text.substring(0, 34);
        }
        return "cap_" + prefix + " " + text;
    }

    function styleLayer(layer, segment, comp, style, warnings) {
        var textProps = findProperty(layer, "ADBE Text Properties", ["Text"]);
        var sourceText = findProperty(textProps, "ADBE Text Document", ["Source Text"]);
        if (!sourceText) {
            warnings.push("Missing Source Text on " + layer.name);
            return;
        }
        var doc = sourceText.value;
        doc.text = displayText(segment, style);
        doc.fontSize = numberOrDefault(style.fontSize, 138);
        doc.applyFill = true;
        doc.fillColor = colorOrDefault(style.fillColor, [1, 1, 1]);
        doc.applyStroke = true;
        doc.strokeColor = colorOrDefault(style.strokeColor, [0.843, 0.098, 0.125]);
        doc.strokeWidth = numberOrDefault(style.strokeWidth, 12);
        try {
            doc.font = style.font || doc.font;
            doc.justification = ParagraphJustification.CENTER_JUSTIFY;
            doc.autoLeading = false;
            doc.leading = doc.fontSize * numberOrDefault(style.leadingMultiplier, 0.9);
        } catch (fontErr) {
            warnings.push("Could not apply font settings on " + layer.name + ": " + fontErr.toString());
        }
        sourceText.setValue(doc);

        var transform = findProperty(layer, "ADBE Transform Group", ["Transform"]);
        var anchor = findProperty(transform, "ADBE Anchor Point", ["Anchor Point"]);
        var position = findProperty(transform, "ADBE Position", ["Position"]);
        var scale = findProperty(transform, "ADBE Scale", ["Scale"]);
        if (!anchor || !position) {
            return;
        }
        var sampleTime = Math.max(0, numberOrDefault(segment.displayStart, segment.start) + 0.001);
        var rect = layer.sourceRectAtTime(sampleTime, false);
        setVectorProperty(anchor, [rect.left + rect.width / 2, rect.top + rect.height / 2, 0]);
        var maxWidth = comp.width * numberOrDefault(style.maxWidthPct, 0.94);
        var scalePct = 100;
        if (rect.width > maxWidth && maxWidth > 0) {
            scalePct = (maxWidth / rect.width) * 100;
            if (scale) {
                setVectorProperty(scale, [scalePct, scalePct, 100]);
            }
        }
        var scaledHeight = rect.height * (scalePct / 100);
        var y = comp.height - (comp.height * numberOrDefault(style.bottomPct, 0.11)) - (scaledHeight / 2);
        setVectorProperty(position, [comp.width / 2, y, 0]);
    }

    function addActiveWordAnimator(layer, segment, style, warnings) {
        if (!segment.words || !segment.words.length) {
            return;
        }
        var textProps = findProperty(layer, "ADBE Text Properties", ["Text"]);
        var animators = findProperty(textProps, "ADBE Text Animators", ["Animators"]);
        if (!animators) {
            return;
        }
        var animator = animators.addProperty("ADBE Text Animator");
        animator.name = "Active word fill";
        var props = findProperty(animator, "ADBE Text Animator Properties", ["Animator Properties", "Properties"]);
        var fillColor = props.addProperty("ADBE Text Fill Color");
        fillColor.setValue(colorOrDefault(style.activeFillColor, [1, 0.847, 0.302]));
        var selectors = findProperty(animator, "ADBE Text Selectors", ["Selectors"]);
        var selector = selectors.addProperty("ADBE Text Selector");
        selector.name = "Timed word index";
        var advanced = findProperty(selector, "ADBE Text Range Advanced", ["Advanced"]);
        if (advanced) {
            try {
                findProperty(advanced, "ADBE Text Range Units", ["Units"]).setValue(2);
                findProperty(advanced, "ADBE Text Range Type2", ["Based On"]).setValue(3);
                findProperty(advanced, "ADBE Text Selector Smoothness", ["Smoothness"]).setValue(0);
            } catch (advancedErr) {
                warnings.push("Could not configure word selector on " + layer.name + ": " + advancedErr.toString());
            }
        }
        var startProp = findProperty(selector, "ADBE Text Index Start", ["Start"]);
        var endProp = findProperty(selector, "ADBE Text Index End", ["End"]);
        var offsetProp = findProperty(selector, "ADBE Text Index Offset", ["Offset"]);
        if (!offsetProp) {
            return;
        }
        startProp.setValue(0);
        endProp.setValue(1);
        offsetProp.setValue(0);
        for (var i = 0; i < segment.words.length; i += 1) {
            offsetProp.setValueAtTime(numberOrDefault(segment.words[i].start, segment.start), i);
        }
        for (var key = 1; key <= offsetProp.numKeys; key += 1) {
            offsetProp.setInterpolationTypeAtKey(key, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
        }
    }

    function build(job, jobPath) {
        var warnings = [];
        if (!app.project) {
            app.newProject();
        }
        var comp = createOrReuseComp(job);
        var style = job.style || {};
        var segments = job.segments || [];
        for (var i = segments.length - 1; i >= 0; i -= 1) {
            var segment = segments[i];
            var layer = comp.layers.addText(displayText(segment, style));
            layer.name = layerName(segment);
            layer.inPoint = numberOrDefault(segment.displayStart, segment.start);
            layer.outPoint = numberOrDefault(segment.displayEnd, segment.end);
            styleLayer(layer, segment, comp, style, warnings);
            addActiveWordAnimator(layer, segment, style, warnings);
        }

        var savePath = job.output && job.output.afterEffectsProjectPath ? normalizePath(job.output.afterEffectsProjectPath) : "";
        if (savePath) {
            ensureFolder(dirname(savePath));
            app.project.save(new File(savePath));
        }

        var reportPath = dirname(jobPath) + "/" + stripExtension(basename(jobPath)) + ".ae-build-report.txt";
        writeTextFile(reportPath, [
            "BuildCaptionComp report",
            "Job: " + jobPath,
            "Comp: " + comp.name,
            "Project: " + (app.project.file ? normalizePath(app.project.file.fsName) : ""),
            "Saved project path: " + savePath,
            "Caption layers: " + segments.length,
            "Composition mode: " + String(job.compositionMode || "new"),
            "Warnings: " + warnings.length,
            warnings.join("\r\n")
        ].join("\r\n"));
        return { comp: comp, reportPath: reportPath, warnings: warnings };
    }

    var jobPath = configuredJobPath();
    if (!jobPath) {
        return;
    }
    app.beginUndoGroup("Build Caption Bridge Comp");
    try {
        var job = JSON.parse(readTextFile(jobPath));
        var result = build(job, jobPath);
        try {
            result.comp.openInViewer();
        } catch (viewerErr) {
        }
        CAPTION_BRIDGE_LAST_RESULT = {
            compName: result.comp.name,
            projectPath: app.project.file ? normalizePath(app.project.file.fsName) : "",
            reportPath: result.reportPath,
            warningCount: result.warnings.length
        };
    } finally {
        app.endUndoGroup();
    }
}());
