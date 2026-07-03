# Delhi Garbage App

Civic-tech web app for reporting garbage hotspots in Delhi. Users submit complaints (photo + details); the app maps complaint density per ward and shows the Councillor/MLA for each ward.

## Environment
- OS: Windows 11. Primary shell: PowerShell 7+ (pwsh); a Bash tool is also available for POSIX scripts.
- Secrets live in `backend/.env` (gitignored). Never print, commit, or send their contents to external services.

## Architecture
- **Backend** (`backend/main.py`): FastAPI. Serves the static frontend via `StaticFiles` mount at `/`, with the API under `/api/*`. Single origin (localhost:8000) => no CORS, and localhost is a secure context so browser geolocation works.
- **Data/storage**: Supabase (Postgres + Storage), accessed via the `supabase-py` client. Service-role key in `backend/.env` (see `backend/.env.example`).
  - Tables: `complaints`, `councilor`, `mla` (table names are constants in `main.py`).
  - `complaints` columns: complaint_id (uuid pk), created_at, user_name, area_locality, description, ward_no (int8), latitude, longitude, photo_url.
  - Photo storage bucket: `complaint_image`.
- **Frontend** (static, served by backend): `index.html` + `script.js` (Leaflet heatmap of Delhi wards from `delhi_wards.geojson`, colored by real complaint counts), `ward.html` + `ward.js` (ward detail: complaints as red dots, Councillor + MLA), `complaint.js` (floating "Report Garbage Hotspot" button + modal form on both pages), `style.css`.

## Key API endpoints
- `POST /api/complaints` — uploads photo to `complaint_image`, derives `ward_no` via point-in-polygon (`ward_for_point` in main.py), inserts row. Requires `python-multipart`.
- `GET /api/complaints?ward_no=` and `GET /api/complaints/counts`
- `GET /api/councillors/{ward_no}` and `GET /api/mlas/{constituency_name}`

## Run
From the project root:
```
uvicorn backend.main:app --reload --port 8000
```
Then open http://localhost:8000

## Notes & gotchas
- `delhi_wards.geojson` only contains MCD wards. NDMC areas (e.g. Connaught Place) resolve to `ward_no = null`.
- Locality search (e.g. "Defence Colony") is geocoded via OpenStreetMap Nominatim, then point-in-polygon against the geojson to find/zoom the containing ward.
- The Bash sandbox blocks direct external non-GET curl (returns HTTP 000). To mutate Supabase from the CLI, use the `supabase-py` client via the venv python instead of curl.
- Open gaps: ward analytics/search panel; mobile camera capture for photos. (Complaint storage, photo upload, submission form, and real heatmap are done.)
- Intended UI direction: modern dark dashboard, vivid heatmap colors, compact stat cards, header/nav, teal/green accent.
