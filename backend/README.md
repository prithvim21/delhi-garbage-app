# Delhi Garbage App — Backend

FastAPI backend that serves the static frontend and exposes a Supabase-backed API.

## Setup

1. **Create your env file** — copy `.env.example` to `.env` and fill in your
   Supabase **Project URL** and **service role key**
   (Supabase dashboard → Project Settings → API):

   ```
   SUPABASE_URL=https://xxxx.supabase.co
   SUPABASE_SERVICE_KEY=eyJhbGci...
   ```

2. **Check the table names** in `main.py` (`COUNCILLOR_TABLE`, `MLA_TABLE`).
   They default to `councilor` and `mla` — change them if your Supabase tables
   are named differently.

3. **Install dependencies** (from the project root):

   ```bash
   python -m venv backend/venv
   source backend/venv/Scripts/activate     # Windows (Git Bash)
   # backend\venv\Scripts\activate          # Windows (PowerShell/cmd)
   pip install -r backend/requirements.txt
   ```

## Run

From the **project root**:

```bash
uvicorn backend.main:app --reload --port 8000
```

Then open **http://localhost:8000** — this serves the whole app (frontend + API).

## Endpoints

| Method | Path                              | Returns                          |
|--------|-----------------------------------|----------------------------------|
| GET    | `/api/health`                     | `{"status": "ok"}`               |
| GET    | `/api/councillors`                | all councillors                  |
| GET    | `/api/councillors/{ward_no}`      | one councillor by ward number    |
| GET    | `/api/mlas`                       | all MLAs                         |
| GET    | `/api/mlas/{constituency_name}`   | one MLA (case-insensitive match) |

Interactive API docs: http://localhost:8000/docs
