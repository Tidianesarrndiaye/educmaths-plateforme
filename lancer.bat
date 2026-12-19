@echo off
setlocal
cd /d "%~dp0"
set "URL=http://localhost:8743/index.html"

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -TimeoutSec 1; if ($r.StatusCode -ne 200) { exit 1 } } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 goto :open_site

if exist package.json (
    where node >nul 2>&1
    if errorlevel 1 (
        echo Node.js est requis car package.json est present.
        pause
        exit /b 1
    )
    where npm >nul 2>&1
    if errorlevel 1 (
        echo npm est requis car package.json est present.
        pause
        exit /b 1
    )
    if exist package-lock.json (
        call npm ci
    ) else (
        call npm install
    )
    if errorlevel 1 (
        echo Installation des dependances npm impossible.
        pause
        exit /b 1
    )
) else (
    echo Pas de package.json : aucune dependance npm a installer.
)

where uv >nul 2>&1
if not errorlevel 1 (
    echo Preparation de l'environnement Python avec uv...
    call uv sync --locked
    if errorlevel 1 (
        echo Preparation des dependances Python avec uv impossible.
        pause
        exit /b 1
    )
    start "EducMaths - serveur" /D "%~dp0" cmd /k "uv run --locked python outils\serveur.py"
) else (
    where py >nul 2>&1
    if not errorlevel 1 (
        py -3.12 -m venv .venv
    ) else (
        where python >nul 2>&1
        if errorlevel 1 (
            echo Python 3.12 ou plus recent est requis.
            pause
            exit /b 1
        )
        python -c "import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)"
        if errorlevel 1 (
            echo Python 3.12 ou plus recent est requis pour creer .venv.
            pause
            exit /b 1
        )
        python -m venv .venv
    )
    if errorlevel 1 (
        echo Creation de l'environnement .venv impossible.
        pause
        exit /b 1
    )
    ".venv\Scripts\python.exe" -c "import sys; sys.exit(0 if sys.version_info >= (3, 12) else 1)"
    if errorlevel 1 (
        echo Le Python de .venv doit etre en version 3.12 ou plus recente.
        pause
        exit /b 1
    )
    echo Installation des dependances Python dans .venv...
    call ".venv\Scripts\python.exe" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo Installation des dependances Python impossible.
        pause
        exit /b 1
    )
    start "EducMaths - serveur" /D "%~dp0" cmd /k ""%~dp0.venv\Scripts\python.exe" "%~dp0outils\serveur.py""
)

for /l %%i in (1,1,30) do (
    powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%URL%' -TimeoutSec 1; if ($r.StatusCode -ne 200) { exit 1 } } catch { exit 1 }" >nul 2>&1
    if not errorlevel 1 goto :open_site
    timeout /t 1 /nobreak >nul
)

echo Le serveur ne repond pas sur le port 8743. Verifie la fenetre du serveur.
pause
exit /b 1

:open_site
start "" "%URL%"
echo EducMaths est ouvert dans ton navigateur.
endlocal
