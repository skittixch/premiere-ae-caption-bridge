$ErrorActionPreference = "Stop"

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$required = @(
    "README.md",
    "LICENSE",
    "package.json",
    "config/project.config.example.json",
    "cep/CSXS/manifest.xml",
    "cep/client/index.html",
    "cep/client/js/main.js",
    "cep/host/index.jsx",
    "worker/prepare_caption_job.py",
    "scripts/run-caption-bridge.ps1",
    "after-effects/CaptionCompJobRunner.jsx",
    "after-effects/BuildCaptionComp.jsx"
)

foreach ($relative in $required) {
    $path = Join-Path $root $relative
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Missing required file: $relative"
    }
}

Get-Content -Raw -Path (Join-Path $root "config/project.config.example.json") | ConvertFrom-Json | Out-Null
[xml](Get-Content -Raw -Path (Join-Path $root "cep/CSXS/manifest.xml")) | Out-Null
Get-Content -Raw -Path (Join-Path $root "package.json") | ConvertFrom-Json | Out-Null

$forbidden = @(
    ("TT" + "2627"),
    ("Mean" + "Mule"),
    ("Mean" + " Mule"),
    ("Tiki" + "Taco"),
    ("Ra" + "chel"),
    ("0625" + "_premiere"),
    ("X:" + "/Professional"),
    ("X:" + "\\Professional")
)

$scanExtensions = @(".md", ".json", ".js", ".jsx", ".ps1", ".py", ".xml", ".html", ".css")
$files = Get-ChildItem -Path $root -Recurse -File |
    Where-Object { $scanExtensions -contains $_.Extension.ToLowerInvariant() -and $_.FullName -notmatch "\\.git\\" }

foreach ($file in $files) {
    $text = Get-Content -Raw -Path $file.FullName
    foreach ($needle in $forbidden) {
        if ($text.Contains($needle)) {
            throw "Forbidden private string '$needle' in $($file.FullName)"
        }
    }
}

$blockedExtensions = @(".prproj", ".aep", ".mp4", ".mov", ".wav", ".aiff", ".mp3")
$blocked = Get-ChildItem -Path $root -Recurse -File |
    Where-Object { $blockedExtensions -contains $_.Extension.ToLowerInvariant() }
if ($blocked) {
    throw "Private/generated media or Adobe project files are not allowed: $($blocked.FullName -join ', ')"
}

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    $syntaxFiles = @(
        "cep/client/js/main.js",
        "cep/host/index.jsx",
        "after-effects/CaptionCompJobRunner.jsx",
        "after-effects/BuildCaptionComp.jsx"
    )
    foreach ($relative in $syntaxFiles) {
        $source = Join-Path $root $relative
        $checkPath = $source
        if ([System.IO.Path]::GetExtension($source).ToLowerInvariant() -eq ".jsx") {
            $checkPath = Join-Path ([System.IO.Path]::GetTempPath()) ("caption-bridge-check-" + [System.IO.Path]::GetFileNameWithoutExtension($source) + "-" + [guid]::NewGuid().ToString("N") + ".js")
            Copy-Item -LiteralPath $source -Destination $checkPath -Force
        }
        try {
            & node --check $checkPath
            if ($LASTEXITCODE -ne 0) {
                throw "Node syntax check failed: $relative"
            }
        } finally {
            if ($checkPath -ne $source -and (Test-Path -LiteralPath $checkPath)) {
                Remove-Item -LiteralPath $checkPath -Force
            }
        }
    }
}

$python = Get-Command python -ErrorAction SilentlyContinue
if ($python) {
    & python -m py_compile (Join-Path $root "worker/prepare_caption_job.py")
    if ($LASTEXITCODE -ne 0) {
        throw "Python compile check failed."
    }
}

$null = [System.Management.Automation.Language.Parser]::ParseFile(
    (Join-Path $root "scripts/run-caption-bridge.ps1"),
    [ref]$null,
    [ref]$null
)

Write-Host "Package judge passed."
