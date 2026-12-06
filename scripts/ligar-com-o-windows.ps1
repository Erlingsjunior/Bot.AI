<#
  Liga o motor BotAí junto com o Windows (mesmo antes de você entrar na sua conta).

  Cria a tarefa agendada "BotAi Motor", que roda "node scripts/vigia.js" nesta pasta.
  O vigia liga o motor e o religa sozinho se ele cair ou travar.

  COMO USAR (PowerShell aberto como ADMINISTRADOR, na pasta do BotAi):
    powershell -ExecutionPolicy Bypass -File scripts\ligar-com-o-windows.ps1
  Para desfazer:
    powershell -ExecutionPolicy Bypass -File scripts\ligar-com-o-windows.ps1 -Remover
  Para ver se está rodando:
    Get-ScheduledTask -TaskName "BotAi Motor" | Get-ScheduledTaskInfo
#>
param([switch]$Remover)

$ErrorActionPreference = "Stop"
$NomeTarefa = "BotAi Motor"
$Pasta = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Write-Host "Abra o PowerShell como ADMINISTRADOR (botao direito > Executar como administrador) e rode de novo." -ForegroundColor Yellow
    exit 1
}

if ($Remover) {
    Stop-ScheduledTask -TaskName $NomeTarefa -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $NomeTarefa -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Tarefa '$NomeTarefa' removida. O motor nao liga mais sozinho." -ForegroundColor Green
    exit 0
}

$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Test-Path (Join-Path $Pasta ".env"))) {
    Write-Host "Nao achei o arquivo .env em $Pasta. O motor precisa dele (chaves)." -ForegroundColor Yellow
    exit 1
}

$acao = New-ScheduledTaskAction -Execute $node -Argument "scripts\vigia.js" -WorkingDirectory $Pasta
# liga quando o Windows inicia (30 s depois, para a internet subir)
$gatilho = New-ScheduledTaskTrigger -AtStartup
$gatilho.Delay = "PT30S"
# roda com a SUA conta, sem guardar senha, mesmo sem ninguem entrar no Windows
$quem = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
$ajustes = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $NomeTarefa -Action $acao -Trigger $gatilho -Principal $quem -Settings $ajustes `
    -Description "Liga o motor BotAi (vigia) junto com o Windows. Pasta: $Pasta" -Force | Out-Null

Write-Host "Pronto: o motor vai ligar sozinho sempre que o Windows iniciar." -ForegroundColor Green
Write-Host "Pasta: $Pasta"
Write-Host ""
Write-Host "IMPORTANTE: antes de ligar a tarefa agora, feche o 'npm start' que estiver aberto (porta 3001)."
$resp = Read-Host "Ligar agora? (s/n)"
if ($resp -eq "s") {
    Start-ScheduledTask -TaskName $NomeTarefa
    Write-Host "Ligado. Acompanhe com: npm run monitor   (log completo em data\motor.log)" -ForegroundColor Green
}
