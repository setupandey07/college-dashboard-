# Local Development Guide — AcademicCore Face Recognition Attendance Engine

This guide provides exact **Windows PowerShell** setup, startup, and testing instructions for running the isolated Face Engine backend and frontend locally.

---

## 1. Prerequisites

- **Windows 10/11** with **PowerShell**
- **Python 3.12** (installed at `academiccore-face-engine\backend\.venv` via Miniconda, or system Python 3.11 / 3.12)
- **Node.js** `v24.13.0` (or Node 20+) and **npm** `11.6.2`
- **Git** (active on branch `feature/academiccore-face-engine`)

> **Note:** Keep all commands scoped inside `academiccore-face-engine/`. Do not modify root `src/`, `package.json`, or Firebase configurations in Phase 1.

---

## 2. Backend Setup (FastAPI + Python 3.12)

From the repository root (`C:\Users\LENOVO\Downloads\dashboard`):

### A. Create or Reuse the Python 3.12 Virtual Environment

If `academiccore-face-engine\backend\.venv` does not already exist:

```powershell
# Using Miniconda to provision Python 3.12 inside backend\.venv
conda create -p academiccore-face-engine\backend\.venv python=3.12 -y
```

*(Alternatively, if Python 3.11 or 3.12 is installed globally as `py -3.12`:)*

```powershell
py -3.12 -m venv academiccore-face-engine\backend\.venv
```

### B. Install Backend Dependencies

```powershell
cd academiccore-face-engine\backend
.\.venv\python.exe -m pip install -r requirements.txt
```

### C. Configure Backend Environment Variables

```powershell
Copy-Item .env.example .env
```

Default development settings in `.env.example`:
- `HOST=127.0.0.1`
- `PORT=8000`
- `API_V1_PREFIX=/api/v1`
- `CORS_ORIGINS=["http://localhost:5173","http://127.0.0.1:5173"]`

### D. Start the Backend Server

```powershell
cd academiccore-face-engine\backend
.\.venv\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Verify endpoints in browser or PowerShell:
- Health check: `http://127.0.0.1:8000/api/v1/health`
- OpenAPI docs: `http://127.0.0.1:8000/docs`

---

## 3. Frontend Setup (React + Vite + TypeScript)

Open a **second PowerShell terminal** from the repository root:

### A. Install Frontend Dependencies

```powershell
cd academiccore-face-engine\frontend
npm install
```

### B. Configure Frontend Environment Variables

```powershell
Copy-Item .env.example .env.local
```

Default local API connection in `.env.example`:
```env
VITE_API_BASE_URL=http://localhost:8000/api/v1
VITE_API_TIMEOUT_MS=5000
```

### C. Start the Frontend Development Server

```powershell
cd academiccore-face-engine\frontend
npm run dev
```

The Face Engine dashboard runs at: `http://localhost:5173`

---

## 4. Testing & Build Verification Commands

### Backend Tests (`pytest`)

```powershell
cd academiccore-face-engine\backend
.\.venv\python.exe -m pytest -v
```

### Frontend Type Check & Production Build

```powershell
cd academiccore-face-engine\frontend
npm run lint
npm run build
```

---

## 5. Troubleshooting

- **Backend shows `Backend Disconnected` in the UI:**
  - Confirm Uvicorn is running on `http://127.0.0.1:8000` (or `http://localhost:8000`).
  - Verify `VITE_API_BASE_URL` in `frontend\.env.local` equals `http://localhost:8000/api/v1` (without a trailing slash).
- **CORS error in browser console:**
  - Ensure you access the frontend at `http://localhost:5173` (or `http://127.0.0.1:5173`), which are explicitly allowlisted in `backend\app\config\settings.py`.
- **`python` resolves to Python 3.14:**
  - Always invoke `.\.venv\python.exe` inside `academiccore-face-engine\backend` rather than bare `python` so Python 3.12.16 and the isolated packages are used.
- **Port `5173` or `8000` already in use:**
  - Check existing listeners with `Get-NetTCPConnection -LocalPort 5173,8000 -ErrorAction SilentlyContinue` and close the conflicting process.
