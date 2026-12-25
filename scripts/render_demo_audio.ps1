param(
  [Parameter(Mandatory=$true)][string]$ScenesJson,
  [Parameter(Mandatory=$true)][string]$OutDir,
  [string]$Voice = 'Microsoft Zira Desktop',
  [int]$Rate = 0
)
Add-Type -AssemblyName System.Speech
$scenes = Get-Content -LiteralPath $ScenesJson -Raw -Encoding UTF8 | ConvertFrom-Json
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
foreach ($scene in $scenes) {
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $synth.SelectVoice($Voice)
  $synth.Rate = $Rate
  $synth.Volume = 100
  $out = Join-Path $OutDir ("{0}.wav" -f $scene.id)
  $synth.SetOutputToWaveFile($out)
  $synth.Speak([string]$scene.voiceover)
  $synth.Dispose()
  Write-Output ("{0}: {1}" -f $scene.id, (Get-Item -LiteralPath $out).Length)
}