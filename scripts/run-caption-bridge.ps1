param(
    [Parameter(Mandatory = $true)]
    [string]$ConfigPath,

    [Parameter(Mandatory = $true)]
    [string]$OptionsPath
)

$ErrorActionPreference = "Stop"

function Write-BridgeStatus {
    param(
        [hashtable]$Config,
        [string]$State,
        [int]$ExitCode = -1,
        [string]$Message = "",
        [string]$LogPath = "",
        [string]$ErrorText = ""
    )

    $statusPath = $Config.statusPath
    if (-not $statusPath) {
        $statusPath = Join-Path $Config.queueRoot "caption-launch-status.json"
    }
    $status = [ordered]@{
        schema = "premiere-ae-caption-bridge-status.v1"
        generatedAt = (Get-Date).ToUniversalTime().ToString("o")
        state = $State
        exitCode = $ExitCode
        message = $Message
        logPath = $LogPath
        error = $ErrorText
    }
    $parent = Split-Path -Parent $statusPath
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $status | ConvertTo-Json -Depth 8 | Set-Content -Encoding UTF8 -Path $statusPath
}

function Expand-Template {
    param(
        [string]$Template,
        [hashtable]$Values
    )

    $result = $Template
    foreach ($key in $Values.Keys) {
        $result = $result.Replace("{$key}", [string]$Values[$key])
    }
    return $result
}

$config = Get-Content -Raw -Path $ConfigPath | ConvertFrom-Json -AsHashtable
$options = Get-Content -Raw -Path $OptionsPath | ConvertFrom-Json -AsHashtable
$logRoot = Join-Path $config.queueRoot "logs"
New-Item -ItemType Directory -Force -Path $logRoot | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$logPath = Join-Path $logRoot "$stamp-caption-bridge.log"

try {
    Write-BridgeStatus -Config $config -State "running" -Message "Caption Bridge worker running." -LogPath $logPath

    if ($options.forceTranscribe -and $config.transcriberCommandTemplate) {
        $values = @{
            sourcePath = $options.sourcePath
            wordTimingsPath = $config.wordTimingsPath
            outputRoot = $config.outputRoot
        }
        $command = Expand-Template -Template $config.transcriberCommandTemplate -Values $values
        "Running transcriber: $command" | Set-Content -Encoding UTF8 -Path $logPath
        $process = Start-Process -FilePath "cmd.exe" -ArgumentList "/d", "/s", "/c", $command -NoNewWindow -PassThru -Wait -RedirectStandardOutput "$logPath.out" -RedirectStandardError "$logPath.err"
        if ($process.ExitCode -ne 0) {
            throw "Transcriber failed with exit code $($process.ExitCode)."
        }
    } elseif ($options.forceTranscribe -and -not (Test-Path -LiteralPath $config.wordTimingsPath)) {
        throw "No transcriberCommandTemplate is configured and word timings do not exist: $($config.wordTimingsPath)"
    }

    $python = $config.pythonExecutable
    if (-not $python) {
        $python = "python"
    }
    $workerArgs = @(
        $config.workerScriptPath,
        "--config", $ConfigPath,
        "--options", $OptionsPath
    )
    "Running worker: $python $($workerArgs -join ' ')" | Add-Content -Encoding UTF8 -Path $logPath
    & $python @workerArgs 2>&1 | Tee-Object -Append -FilePath $logPath
    if ($LASTEXITCODE -ne 0) {
        throw "Worker failed with exit code $LASTEXITCODE."
    }

    if ($options.launchAE) {
        $bootstrapPath = Join-Path $config.queueRoot "run-caption-runner.jsx"
        $runnerPath = ($config.afterEffectsRunnerScript -replace "\\", "/")
        $configForJsx = ($ConfigPath -replace "\\", "/")
        @"
var CAPTION_BRIDGE_CONFIG_PATH = "$configForJsx";
$.evalFile(new File("$runnerPath"));
"@ | Set-Content -Encoding UTF8 -Path $bootstrapPath
        "Launching After Effects runner: $($config.afterEffectsExecutable) -r $bootstrapPath" | Add-Content -Encoding UTF8 -Path $logPath
        Start-Process -FilePath $config.afterEffectsExecutable -ArgumentList "-r", $bootstrapPath -WindowStyle Hidden | Out-Null
    }

    Write-BridgeStatus -Config $config -State "complete" -ExitCode 0 -Message "Caption Bridge worker complete." -LogPath $logPath
    exit 0
} catch {
    Write-BridgeStatus -Config $config -State "failed" -ExitCode 1 -Message "Caption Bridge worker failed." -LogPath $logPath -ErrorText $_.Exception.Message
    $_ | Out-String | Add-Content -Encoding UTF8 -Path $logPath
    exit 1
}
