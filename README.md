# BALLytics

Basketball analytics platform — full stack project.

## Stack

- **Backend**: Python FastAPI (`/backend`)
- **Frontend**: React + Vite (`/frontend`)

## Running Locally

### Backend (PowerShell)

```powershell
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

API available at `http://localhost:8000`
Health check: `GET http://localhost:8000/health`

### Frontend (PowerShell)

```powershell
cd frontend
npm install
npm run dev
```

App available at `http://localhost:5173`
`/api/*` requests are proxied to `http://localhost:8000`
