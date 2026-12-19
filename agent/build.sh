#!/usr/bin/env bash
# Compila o agente para Windows (DeepHatAgent.exe), compila a versao Linux para os
# testes locais e monta o zip do pacote em dist/DeepHatAgent-windows.zip.
set -euo pipefail

cd "$(dirname "$0")"
GO="${GO:-go}"
mkdir -p bin

"$GO" vet ./...
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 "$GO" build -trimpath -ldflags "-s -w -H=windowsgui" -o DeepHatAgent.exe .
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 "$GO" build -trimpath -ldflags "-s -w" -o bin/deephat-linux .

mkdir -p ../dist
rm -f ../dist/DeepHatAgent-windows.zip
if command -v zip >/dev/null 2>&1; then
  zip -q -j ../dist/DeepHatAgent-windows.zip DeepHatAgent.exe instalar.bat instalar.ps1 desinstalar.bat desinstalar.ps1 LEIA-ME.txt
else
  python3 - <<'PY'
import zipfile
from pathlib import Path
arquivos = ["DeepHatAgent.exe", "instalar.bat", "instalar.ps1", "desinstalar.bat", "desinstalar.ps1", "LEIA-ME.txt"]
with zipfile.ZipFile(Path("../dist/DeepHatAgent-windows.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    for nome in arquivos:
        z.write(nome, nome)
PY
fi

ls -lh DeepHatAgent.exe bin/deephat-linux ../dist/DeepHatAgent-windows.zip
echo "Pacote pronto: dist/DeepHatAgent-windows.zip"
