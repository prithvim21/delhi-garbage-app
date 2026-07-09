"""
Delhi Garbage App — FastAPI backend.

Serves the static frontend AND exposes a small JSON API backed by Supabase,
replacing the old councilor.json / mla.json files.

Run from the project root:
    uvicorn backend.main:app --reload --port 8000
Then open http://localhost:8000
"""

import os
import re
import json
import uuid
import pathlib
import asyncio
import requests as _requests
from urllib.parse import urlparse, parse_qs, unquote

from fastapi import FastAPI, HTTPException, UploadFile, File, Form, Depends, Header
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv(pathlib.Path(__file__).resolve().parent / ".env")

SUPABASE_URL = os.environ.get("SUPABASE_URL")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_KEY")

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError(
        "Missing SUPABASE_URL / SUPABASE_SERVICE_KEY. "
        "Copy backend/.env.example to backend/.env and fill them in."
    )

# --- Adjust these if your Supabase tables are named differently ------------
COUNCILLOR_TABLE = "councilor"  # note: this is how the table is spelled in Supabase
MLA_TABLE = "mla"
# --------------------------------------------------------------------------

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

app = FastAPI(title="Delhi Garbage App API")

# Same-origin when served by this app, but allow cross-origin too in case the
# frontend is ever hosted separately.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# =========================== API ==========================================

@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/councillors")
def list_councillors():
    res = supabase.table(COUNCILLOR_TABLE).select("*").execute()
    return res.data


@app.get("/api/councillors/{ward_no}")
def get_councillor(ward_no: int):
    res = (
        supabase.table(COUNCILLOR_TABLE)
        .select("*")
        .eq("ward_no", ward_no)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Councillor not found")
    return res.data[0]


@app.get("/api/mlas")
def list_mlas():
    res = supabase.table(MLA_TABLE).select("*").execute()
    return res.data


@app.get("/api/mlas/{constituency_name}")
def get_mla(constituency_name: str):
    # case-insensitive match (geojson AC names are uppercase)
    res = (
        supabase.table(MLA_TABLE)
        .select("*")
        .ilike("constituency_name", constituency_name)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="MLA not found")
    return res.data[0]


# =========================== Google Maps short-link resolver ===============

_GMAPS_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.5",
}

def _fetch_gmaps(url: str) -> tuple:
    """Follow a Google Maps URL using a cookie-aware session.
    If Google redirects to a consent page, fetches the real maps URL behind it.
    Returns (final_url, body_text).
    """
    session = _requests.Session()
    session.headers.update(_GMAPS_HEADERS)
    resp = session.get(url, timeout=10, allow_redirects=True)
    final_url, body = resp.url, resp.text

    parsed = urlparse(final_url)
    if "consent.google.com" in (parsed.hostname or ""):
        qs = parse_qs(parsed.query)
        continues = qs.get("continue", [])
        if continues:
            maps_url = unquote(continues[0])
            resp2 = session.get(maps_url, timeout=10, allow_redirects=True)
            final_url, body = resp2.url, resp2.text

    return final_url, body


_COORD_PATTERNS = [
    # (lat, lng) order
    (re.compile(r'@(-?\d+\.?\d*),(-?\d+\.?\d*),'), 1, 2),
    (re.compile(r'!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)'), 1, 2),
    (re.compile(r'[?&]q=(-?\d+\.?\d*),(-?\d+\.?\d*)'), 1, 2),
    (re.compile(r'[?&]ll=(-?\d+\.?\d*),(-?\d+\.?\d*)'), 1, 2),
    (re.compile(r'staticmap\?[^"\']*center=(-?\d+\.?\d*),(-?\d+\.?\d*)'), 1, 2),
    # Google place data uses !2dlng!3dlat order
    (re.compile(r'!2d(-?\d+\.?\d*)!3d(-?\d+\.?\d*)'), 2, 1),
]

def _extract_coords(text: str):
    """Return (lat, lng) from a URL or text blob, or None."""
    for pat, lat_grp, lng_grp in _COORD_PATTERNS:
        m = pat.search(text)
        if m:
            return float(m.group(lat_grp)), float(m.group(lng_grp))
    return None


def _geocode_place_name(place_name: str):
    """Geocode a place name via Nominatim OSM. Returns (lat, lng) or None."""
    import urllib.request
    from urllib.parse import quote as url_quote
    url = (f"https://nominatim.openstreetmap.org/search"
           f"?q={url_quote(place_name)}&format=json&limit=1&countrycodes=in")
    req = urllib.request.Request(url, headers={
        "User-Agent": "DelhiGarbageApp/1.0 (prithvimehta21@gmail.com)",
        "Accept": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            results = json.loads(resp.read())
            if results:
                return float(results[0]["lat"]), float(results[0]["lon"])
    except Exception:
        pass
    return None


@app.get("/api/resolve-gmaps")
async def resolve_gmaps(url: str):
    """Follow a maps.app.goo.gl short link and return coordinates."""
    hostname = urlparse(url).hostname or ""
    if hostname not in ("maps.app.goo.gl", "goo.gl"):
        raise HTTPException(status_code=400, detail="Only maps.app.goo.gl short links are supported.")
    try:
        final_url, _ = await asyncio.to_thread(_fetch_gmaps, url)

        # 1. Try coordinates directly from the resolved URL
        coords = _extract_coords(final_url)
        if coords:
            return {"lat": coords[0], "lng": coords[1]}

        # 2. Extract a place name / search query for geocoding fallback
        parsed_final = urlparse(final_url)
        path_parts = [p for p in parsed_final.path.split("/") if p]
        qs = parse_qs(parsed_final.query)

        place_name = None
        if "place" in path_parts:
            idx = path_parts.index("place")
            if idx + 1 < len(path_parts):
                place_name = unquote(path_parts[idx + 1]).replace("+", " ").split("/")[0]
        elif "q" in qs:
            q_val = qs["q"][0]
            # Only use as a text query — numeric coords would have been caught above
            if not re.match(r'^-?\d+\.?\d*,-?\d+\.?\d*$', q_val):
                place_name = q_val

        if place_name:
            from urllib.parse import quote as url_quote
            # maps.google.com/maps?q= redirect usually resolves to a URL with @lat,lng
            search_final, _ = await asyncio.to_thread(
                _fetch_gmaps,
                f"https://maps.google.com/maps?q={url_quote(place_name)}"
            )
            coords = _extract_coords(search_final)
            if coords:
                return {"lat": coords[0], "lng": coords[1]}

            # Nominatim OSM geocoding (free, no API key)
            coords = await asyncio.to_thread(_geocode_place_name, place_name)
            if coords:
                return {"lat": coords[0], "lng": coords[1]}

        raise HTTPException(
            status_code=422,
            detail=f"Could not extract coordinates. Resolved to: {final_url}"
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not resolve link: {exc}")


# =========================== Complaints ===================================

BUCKET = "complaint_image"

# Load ward polygons once so we can derive a complaint's ward from its coords.
_GEOJSON_PATH = pathlib.Path(__file__).resolve().parent.parent / "delhi_wards.geojson"
with open(_GEOJSON_PATH, encoding="utf-8") as _f:
    _WARDS = json.load(_f)["features"]


def _point_in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi) + xi):
            inside = not inside
        j = i
    return inside


def _point_in_feature(lon, lat, feature):
    geom = feature["geometry"]
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    for poly in polys:
        if _point_in_ring(lon, lat, poly[0]):
            in_hole = any(
                _point_in_ring(lon, lat, poly[h]) for h in range(1, len(poly))
            )
            if not in_hole:
                return True
    return False


def ward_for_point(lon, lat):
    """Return the Ward_No whose polygon contains (lon, lat), or None."""
    for feature in _WARDS:
        if _point_in_feature(lon, lat, feature):
            return feature["properties"]["Ward_No"]
    return None


@app.post("/api/complaints")
async def create_complaint(
    area_locality: str = Form(...),
    description: str = Form(""),
    latitude: float = Form(...),
    longitude: float = Form(...),
    photo: UploadFile | None = File(None),
):
    ward_no = ward_for_point(longitude, latitude)
    if ward_no is None:
        raise HTTPException(
            status_code=400,
            detail="Location is outside the Delhi MCD area. Please select a point within the municipal wards."
        )

    photo_url = None
    if photo is not None and photo.filename:
        contents = await photo.read()
        ext = (
            photo.filename.rsplit(".", 1)[-1].lower()
            if "." in photo.filename else "jpg"
        )
        key = f"{uuid.uuid4().hex}.{ext}"
        try:
            supabase.storage.from_(BUCKET).upload(
                path=key,
                file=contents,
                file_options={"content-type": photo.content_type or "image/jpeg"},
            )
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=500, detail=f"Photo upload failed: {exc}")
        photo_url = supabase.storage.from_(BUCKET).get_public_url(key)

    row = {
        "area_locality": area_locality,
        "description": description,
        "ward_no": ward_no,
        "latitude": latitude,
        "longitude": longitude,
        "photo_url": photo_url,
        "status": "active",
    }
    res = supabase.table("complaints").insert(row).execute()
    return res.data[0]


@app.get("/api/complaints")
def list_complaints(ward_no: int | None = None):
    query = supabase.table("complaints").select("*")
    if ward_no is not None:
        query = query.eq("ward_no", ward_no)
    return query.execute().data


@app.get("/api/complaints/counts")
def complaint_counts():
    """Number of complaints per ward, keyed by ward number (string)."""
    res = supabase.table("complaints").select("ward_no").execute()
    counts: dict[str, int] = {}
    for r in res.data:
        w = r.get("ward_no")
        if w is not None:
            counts[str(w)] = counts.get(str(w), 0) + 1
    return counts


# =========================== Auth helper ==================================

async def get_request_user(authorization: str | None = Header(default=None)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    token = authorization.removeprefix("Bearer ")
    try:
        resp = supabase.auth.get_user(token)
        if not resp.user:
            raise HTTPException(status_code=401, detail="Invalid token")
        return resp.user
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


# =========================== Social features ==============================

CONFORMATIONS_TABLE = "complaint_conformations"
COMMENTS_TABLE = "complaint_comments"


@app.get("/api/complaints/{complaint_id}/social")
def get_social(complaint_id: str, user_id: str | None = None):
    confirm_res = (
        supabase.table(CONFORMATIONS_TABLE)
        .select("user_id", count="exact")
        .eq("complaint_id", complaint_id)
        .eq("action_type", "confirm")
        .execute()
    )
    resolve_res = (
        supabase.table(CONFORMATIONS_TABLE)
        .select("user_id", count="exact")
        .eq("complaint_id", complaint_id)
        .eq("action_type", "resolve")
        .execute()
    )
    comments_res = (
        supabase.table(COMMENTS_TABLE)
        .select("*")
        .eq("complaint_id", complaint_id)
        .order("created_at")
        .execute()
    )

    user_confirmed = False
    user_resolved = False
    if user_id:
        user_confirmed = any(r["user_id"] == user_id for r in confirm_res.data)
        user_resolved = any(r["user_id"] == user_id for r in resolve_res.data)

    return {
        "confirm_count": confirm_res.count or 0,
        "resolve_count": resolve_res.count or 0,
        "user_confirmed": user_confirmed,
        "user_resolved": user_resolved,
        "comments": comments_res.data,
    }


@app.post("/api/complaints/{complaint_id}/confirm")
def toggle_confirm(complaint_id: str, user=Depends(get_request_user)):
    existing = (
        supabase.table(CONFORMATIONS_TABLE)
        .select("id")
        .eq("complaint_id", complaint_id)
        .eq("user_id", user.id)
        .eq("action_type", "confirm")
        .execute()
    )
    if existing.data:
        supabase.table(CONFORMATIONS_TABLE).delete().eq("id", existing.data[0]["id"]).execute()
        confirmed = False
    else:
        supabase.table(CONFORMATIONS_TABLE).insert({
            "complaint_id": complaint_id,
            "user_id": user.id,
            "action_type": "confirm",
        }).execute()
        confirmed = True

    count_res = (
        supabase.table(CONFORMATIONS_TABLE)
        .select("id", count="exact")
        .eq("complaint_id", complaint_id)
        .eq("action_type", "confirm")
        .execute()
    )
    return {"confirmed": confirmed, "count": count_res.count or 0}


@app.post("/api/complaints/{complaint_id}/resolve")
def mark_resolved(complaint_id: str, user=Depends(get_request_user)):
    complaint = (
        supabase.table("complaints")
        .select("complaint_id,status")
        .eq("complaint_id", complaint_id)
        .limit(1)
        .execute()
    )
    if not complaint.data:
        raise HTTPException(status_code=404, detail="Complaint not found")

    already = (
        supabase.table(CONFORMATIONS_TABLE)
        .select("id")
        .eq("complaint_id", complaint_id)
        .eq("user_id", user.id)
        .eq("action_type", "resolve")
        .execute()
    )
    if already.data:
        raise HTTPException(status_code=400, detail="Already marked as resolved")

    supabase.table(CONFORMATIONS_TABLE).insert({
        "complaint_id": complaint_id,
        "user_id": user.id,
        "action_type": "resolve",
    }).execute()

    count_res = (
        supabase.table(CONFORMATIONS_TABLE)
        .select("id", count="exact")
        .eq("complaint_id", complaint_id)
        .eq("action_type", "resolve")
        .execute()
    )
    resolve_count = count_res.count or 0

    if resolve_count >= 3:
        supabase.table(CONFORMATIONS_TABLE).delete().eq("complaint_id", complaint_id).execute()
        supabase.table(COMMENTS_TABLE).delete().eq("complaint_id", complaint_id).execute()
        supabase.table("complaints").delete().eq("complaint_id", complaint_id).execute()
        return {"deleted": True, "resolve_count": resolve_count}

    supabase.table("complaints").update({"status": "pending"}).eq("complaint_id", complaint_id).execute()
    return {"deleted": False, "resolve_count": resolve_count}


class CommentIn(BaseModel):
    body: str


@app.post("/api/complaints/{complaint_id}/comments")
def add_comment(complaint_id: str, payload: CommentIn, user=Depends(get_request_user)):
    if not payload.body.strip():
        raise HTTPException(status_code=400, detail="Comment cannot be empty")
    res = supabase.table(COMMENTS_TABLE).insert({
        "complaint_id": complaint_id,
        "user_id": user.id,
        "user_email": user.email,
        "body": payload.body.strip(),
    }).execute()
    return res.data[0]


# =========================== Static frontend ==============================
# Mounted LAST so the /api routes above take precedence. html=True serves
# index.html at "/" and resolves ward.html, *.js, *.css, *.geojson directly.

FRONTEND_DIR = pathlib.Path(__file__).resolve().parent.parent
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
