@echo off
title Convertidor YouTube MP3/MP4
color 0A
echo.
echo  =======================================
echo   Convertidor YouTube - MP3 / MP4
echo  =======================================
echo.

cd /d "%~dp0"

IF NOT EXIST "node_modules" (
  echo  Instalando dependencias por primera vez...
  echo  Esto puede tardar 1-2 minutos.
  echo.
  npm install
  echo.
)

echo  Iniciando servidor...
echo.
start "" "http://localhost:3000"
node server.js

pause
