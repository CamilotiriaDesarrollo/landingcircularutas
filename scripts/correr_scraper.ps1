<#
    Corrida semanal del auto-scraper de convocatorias internacionales.
    Esto es lo que invoca la tarea programada de Windows.

    Lo que hace y por qué:
      - Fuerza UTF-8 en la consola y en Python. No es cosmética: la tarea
        programada arranca el proceso con la codificación ANSI del sistema
        (cp1252 en es-CO) y el scraper moría con UnicodeEncodeError antes de
        hacer nada.
      - Deja un log por corrida, en UTF-8 explícito.
      - Propaga el código de salida, para que el Programador de tareas marque
        la corrida como fallida y quede visible en vez de fallar en silencio.

    Uso manual:
      powershell -ExecutionPolicy Bypass -File scripts\correr_scraper.ps1
      powershell -ExecutionPolicy Bypass -File scripts\correr_scraper.ps1 -Nivel A
#>

[CmdletBinding()]
param(
    [ValidateSet('A', 'B', '')]
    [string]$Nivel = '',

    [string]$Solo = '',

    [switch]$EnSeco
)

$ErrorActionPreference = 'Stop'

# La consola de la tarea programada no es UTF-8 por defecto.
try { chcp 65001 > $null } catch { }
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUTF8 = '1'

$raizRepo = Split-Path -Parent $PSScriptRoot
$raizScraper = Join-Path $raizRepo 'scraper'
$env:PYTHONPATH = Join-Path $raizScraper 'src'

$dirLogs = Join-Path $raizScraper 'datos\logs'
if (-not (Test-Path $dirLogs)) { New-Item -ItemType Directory -Force -Path $dirLogs | Out-Null }
$log = Join-Path $dirLogs ("corrida_{0}.log" -f (Get-Date -Format 'yyyy-MM-dd_HHmm'))

# Solo un ejecutable sirve: `Get-Command python` también casa con el alias de
# la Microsoft Store, que no es un Python usable y deja $LASTEXITCODE sin
# definir — y entonces `exit $null` salía con 0 y el Programador de tareas
# marcaba como exitosa una corrida que nunca ocurrió.
$python = $null
foreach ($nombre in @('py', 'python')) {
    $candidato = Get-Command $nombre -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -ne $candidato -and (Test-Path -LiteralPath $candidato.Source)) {
        $python = $candidato
        break
    }
}
if ($null -eq $python) {
    "ERROR: no se encontró un ejecutable de Python usable en el PATH." |
        Tee-Object -FilePath $log -Append
    exit 3
}

$argumentos = @('-m', 'conecta_scraper', 'scrape')
if ($Nivel) { $argumentos += @('--nivel', $Nivel) }
if ($Solo) { $argumentos += @('--solo', $Solo) }
if ($EnSeco) { $argumentos += '--en-seco' }

"=== Corrida $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') ===" |
    Out-File -FilePath $log -Encoding utf8 -Append
"Comando: $($python.Source) $($argumentos -join ' ')" |
    Out-File -FilePath $log -Encoding utf8 -Append

# Se asume fallo hasta demostrar lo contrario: si la invocación no llega a
# dejar un código, no debe reportarse éxito.
$codigo = 1

Push-Location $raizScraper
try {
    # Windows PowerShell 5.1 envuelve cada línea de stderr de un ejecutable en
    # un ErrorRecord (NativeCommandError); con ErrorActionPreference='Stop'
    # eso aborta el script aunque Python haya terminado bien. Se baja a
    # 'Continue' solo para esta llamada y se confía en el código de salida.
    $previo = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & $python.Source @argumentos 2>&1 |
        Tee-Object -FilePath $log -Append
    if ($null -ne $LASTEXITCODE) { $codigo = $LASTEXITCODE }
    $ErrorActionPreference = $previo
}
finally {
    Pop-Location
}

"Código de salida: $codigo" | Out-File -FilePath $log -Encoding utf8 -Append
Write-Host "Log: $log"
exit $codigo
