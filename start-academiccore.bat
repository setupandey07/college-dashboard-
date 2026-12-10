@echo off
cd /d "%~dp0"
title AcademicCore - Full Stack (Frontend :3000 + Face Engine :8000)
echo Starting AcademicCore Frontend (http://localhost:3000) and Face Engine (http://127.0.0.1:8000)...
echo Press Ctrl+C to stop both servers.
echo.
npm run dev:all
pause
