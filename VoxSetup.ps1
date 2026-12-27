# SPDX-License-Identifier: GPL-3.0-only
[CmdletBinding()]
param(
 [ValidateSet('Plan','Check','Install','Repair','Uninstall')][string]$Action='Plan',
 [ValidateSet('text','classic','natural','desktop','all')][string]$Level='text',
 [Parameter(Mandatory=$true)][string]$DSHPath,
 [string]$HomePath,
 [string]$ResourceRoot,
 [string]$CachePath,
 [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$')][string]$Profile='vox-local',
 [switch]$Existing,
 [string]$ConfirmExistingTarget,
 [switch]$AcceptZipVoiceNonCommercial, [switch]$AllowImportedLabWorker,
 [string]$WorkerZip,
 [string]$WorkerSha256,
 [string]$RenderAssets, [switch]$SharedArt,
 [string]$FishAssets, [switch]$FetchFishArt, [switch]$AcceptFishAssetLicense,
 [switch]$Offline
)
$ErrorActionPreference='Stop'
try {
 $dsh=(Resolve-Path -LiteralPath $DSHPath).Path
 $exe=Join-Path $dsh 'DeepSeek Harness.exe'
 $node=Join-Path $dsh 'resources\runtime\primary-runtime\dependencies\node\bin\node.exe'
 foreach($f in @($exe,$node)) {
   if(!(Test-Path -LiteralPath $f -PathType Leaf)){throw "Invalid DSH installation: $f"}
   $signature=Get-AuthenticodeSignature -LiteralPath $f
   if($signature.Status -ne 'Valid'){throw "Host/runtime publisher signature not valid: $f"}
   $expected=if($f -eq $exe){'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.'}else{'OpenJS Foundation'}
   if($signature.SignerCertificate.Subject -notmatch [regex]::Escape($expected)){throw "Unexpected publisher for $f"}
 }
 # Exact official Windows artifacts cross-checked against signed extracted hosts.
 $hash=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
 $allowed=@{
   'D7A480E68DD9577B48FFD57D6BF3989AF00D7E9843F523CAAE09E7F375A5A0C1'='DCBA596DBA0A2658307A1565FF0BCE2B01303D826E6B8FE52D977CFF6EDA4E96'
   'F651678719F4EDAE0818F335A720086628FFC20BBDE6104ADED83E040BAF5F3C'='B641E38981F3DD26B1BC872D364DF14F9958C06F31CDE0DD9C8165CDB5108B29'
 }
 if(!$allowed.ContainsKey($hash) -or (Get-FileHash -LiteralPath (Join-Path $dsh 'resources\app.asar') -Algorithm SHA256).Hash -ne $allowed[$hash] -or (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ne '86FC4785327DB5F5C7558DC6156C543B433C313E813A222E088086222AB4AFA6'){throw 'Host/runtime not one of the exact verified RC.5 or RC.1 Windows builds. No compatibility bypass.'}
 if(!$ResourceRoot){$ResourceRoot=Join-Path $env:LOCALAPPDATA 'VoxSetup\resources'}
 if(!$HomePath){if($Existing){throw '-Existing requires explicit -HomePath and -Profile.'};$HomePath=Join-Path $env:LOCALAPPDATA 'VoxSetup\dsh-home'}
 if(!$CachePath){$CachePath=Join-Path $ResourceRoot 'cache'}
 if($Existing -and $Action -in @('Install','Repair','Uninstall')) {
   if(!$PSBoundParameters.ContainsKey('Profile') -or !$PSBoundParameters.ContainsKey('ResourceRoot')){throw 'Existing target requires explicit -Profile and dedicated -ResourceRoot.'}
   if(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue){throw 'Fully quit DeepSeek Harness yourself before modifying an existing profile. Setup will not terminate it.'}
 }
 $args=@((Join-Path $PSScriptRoot 'tools\windows\vox-setup.mjs'),$Action.ToLowerInvariant(),'--level',$Level,'--dsh',$dsh,'--home',$HomePath,'--resources',$ResourceRoot,'--cache',$CachePath,'--profile',$Profile)
 if($Existing){$args+=@('--existing','--confirm-existing',$ConfirmExistingTarget)}
 if($AcceptZipVoiceNonCommercial){$args+='--accept-zipvoice'}
 if($AllowImportedLabWorker){$args+='--allow-imported-lab-worker'}
 if($Offline){$args+='--offline'}
 if($WorkerZip){$args+=@('--worker-zip',$WorkerZip)}
 if($WorkerSha256){$args+=@('--worker-sha256',$WorkerSha256)}
 if($SharedArt){$args+='--shared-art'}
 if($FishAssets){$args+=@('--fish-assets',$FishAssets)}
 if($FetchFishArt){$args+='--fetch-fish-art'}
 if($AcceptFishAssetLicense){$args+='--accept-fish-license'}
 if($RenderAssets){$args+=@('--render-assets',$RenderAssets)}
 # Node is the host's signed bundled runtime. Never call global npm, pnpm or Python.
 & $node @args
 if($LASTEXITCODE -ne 0){throw "VoxSetup failed (exit $LASTEXITCODE). See diagnostics above; do not delete existing DSH data."}
} catch { Write-Error $_; exit 1 }
