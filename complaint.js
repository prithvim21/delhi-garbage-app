/* ============================================================
   Shared "Report Garbage Hotspot" button + modal form.
   Loaded on both index.html and ward.html.
   ============================================================ */

(function () {
    let modalMap = null;          // leaflet map inside the modal
    let pickedMarker = null;      // marker for the chosen location
    let picked = null;            // { lat, lng }
    let wardsFeatures = null;     // GeoJSON features loaded once for boundary check

    // ---- inject the floating button + modal markup -----------------------
    const html = `
        <button id="report-btn" class="report-btn">🗑️ Report Garbage Hotspot</button>

        <div id="report-modal" class="modal-overlay">
            <div class="modal">
                <div class="modal-header">
                    <h2>Report a Garbage Hotspot</h2>
                    <button type="button" class="modal-close" id="report-close">×</button>
                </div>

                <form id="report-form" class="modal-body">
                    <label class="field">
                        <span>Area / Locality <small>(shown as the complaint title)</small></span>
                        <input name="area_locality" type="text" required
                               placeholder="e.g. Defence Colony Block B">
                    </label>

                    <label class="field">
                        <span>Description</span>
                        <textarea name="description" rows="3"
                                  placeholder="What's the problem?"></textarea>
                    </label>

                    <label class="field">
                        <span>Photo <small>(from your device)</small></span>
                        <input name="photo" type="file" accept="image/*">
                    </label>

                    <div class="field">
                        <span>Location</span>
                        <div class="loc-controls">
                            <button type="button" class="btn ghost" id="report-locate">
                                📍 Use my current location
                            </button>
                            <span class="loc-hint">or tap the map to drop a pin</span>
                        </div>
                        <div class="loc-gmaps">
                            <input type="text" id="report-gmaps"
                                   placeholder="Or paste a precise Google Maps pin link…" autocomplete="off">
                            <span class="gmaps-tip">Drop a pin on the exact spot in Google Maps → Share → Copy link. Do not paste a locality or area search.</span>
                            <span id="report-gmaps-hint" class="gmaps-hint"></span>
                        </div>
                        <div id="report-map" class="report-map"></div>
                        <div class="loc-coords" id="report-coords">No location selected yet</div>
                    </div>

                    <div id="report-status" class="report-status"></div>

                    <div class="modal-actions">
                        <button type="button" class="btn ghost" id="report-cancel">Cancel</button>
                        <button type="submit" class="btn" id="report-submit">Submit Complaint</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    const modal = document.getElementById("report-modal");
    const form = document.getElementById("report-form");
    const status = document.getElementById("report-status");
    const coords = document.getElementById("report-coords");

    // ---- MCD boundary helpers --------------------------------------------
    async function loadWards() {
        if (wardsFeatures) return;
        try {
            const res = await fetch("/delhi_wards.geojson");
            wardsFeatures = (await res.json()).features;
        } catch (_) { /* fail open if fetch fails */ }
    }

    function _pointInRing(x, y, ring) {
        let inside = false, j = ring.length - 1;
        for (let i = 0; i < ring.length; i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
                inside = !inside;
            j = i;
        }
        return inside;
    }

    function isInMCD(lat, lng) {
        if (!wardsFeatures) return true; // not loaded yet — fail open
        for (const f of wardsFeatures) {
            const geom = f.geometry;
            const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
            for (const poly of polys) {
                if (_pointInRing(lng, lat, poly[0])) {
                    if (!poly.slice(1).some(h => _pointInRing(lng, lat, h))) return true;
                }
            }
        }
        return false;
    }

    // Validates location is inside MCD before calling setPicked.
    // hintEl: element to show error in (Google Maps field); omit to use status bar.
    // Returns true if accepted, false if rejected.
    function trySetPicked(lat, lng, hintEl) {
        if (!isInMCD(lat, lng)) {
            const msg = "This location is outside the Delhi MCD area — only complaints within MCD wards can be submitted.";
            if (hintEl) { hintEl.textContent = msg; hintEl.className = "gmaps-hint err"; }
            else { status.textContent = msg; }
            return false;
        }
        if (hintEl) { hintEl.textContent = "✓ Location found"; hintEl.className = "gmaps-hint ok"; }
        else { status.textContent = ""; }
        setPicked(lat, lng);
        return true;
    }

    // ---- location helpers ------------------------------------------------
    function setPicked(lat, lng) {
        picked = { lat, lng };
        coords.textContent = `Selected: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        coords.classList.add("set");

        if (!pickedMarker) {
            pickedMarker = L.marker([lat, lng], { draggable: true }).addTo(modalMap);
            pickedMarker.on("dragend", () => {
                const p = pickedMarker.getLatLng();
                if (!trySetPicked(p.lat, p.lng)) {
                    // revert marker to last valid position
                    pickedMarker.setLatLng([picked.lat, picked.lng]);
                }
            });
        } else {
            pickedMarker.setLatLng([lat, lng]);
        }
    }

    function parseGoogleMapsUrl(url) {
        // https://www.google.com/maps/place/.../@28.6139,77.2090,15z/...
        let m = url.match(/@(-?\d+\.?\d*),(-?\d+\.?\d*),/);
        if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
        // ?q=28.6139,77.2090
        m = url.match(/[?&]q=(-?\d+\.?\d*),(-?\d+\.?\d*)/);
        if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
        // ?ll=28.6139,77.2090
        m = url.match(/[?&]ll=(-?\d+\.?\d*),(-?\d+\.?\d*)/);
        if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
        // data-encoded: !3d28.6139!4d77.2090
        m = url.match(/!3d(-?\d+\.?\d*)!4d(-?\d+\.?\d*)/);
        if (m) return { lat: parseFloat(m[1]), lng: parseFloat(m[2]) };
        return null;
    }

    function initModalMap() {
        if (modalMap) return;
        loadWards(); // fire-and-forget; isInMCD fails open until resolved
        modalMap = L.map("report-map").setView([28.6139, 77.2090], 11);
        L.tileLayer(
            "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
            { attribution: "&copy; OpenStreetMap &copy; CARTO", subdomains: "abcd" }
        ).addTo(modalMap);
        modalMap.on("click", (e) => trySetPicked(e.latlng.lat, e.latlng.lng));
    }

    // ---- open / close ----------------------------------------------------
    function openModal() {
        modal.classList.add("open");
        initModalMap();
        // leaflet needs a size recalculation once the container is visible
        setTimeout(() => modalMap.invalidateSize(), 100);
    }

    function closeModal() {
        modal.classList.remove("open");
    }

    document.getElementById("report-btn").addEventListener("click", async () => {
        // AUTH DISABLED FOR TESTING
        // const user = await Auth.getCurrentUser();
        // if (!user) { window.location.href = "login.html"; return; }
        openModal();
    });
    document.getElementById("report-close").addEventListener("click", closeModal);
    document.getElementById("report-cancel").addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
        if (e.target === modal) closeModal();
    });

    document.getElementById("report-locate").addEventListener("click", () => {
        if (!navigator.geolocation) {
            status.textContent = "Geolocation isn't supported by your browser.";
            return;
        }
        status.textContent = "Locating…";
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                status.textContent = "";
                const { latitude, longitude } = pos.coords;
                modalMap.setView([latitude, longitude], 15);
                trySetPicked(latitude, longitude);
            },
            (err) => { status.textContent = "Could not get location: " + err.message; },
            { enableHighAccuracy: true, timeout: 10000 }
        );
    });

    document.getElementById("report-gmaps").addEventListener("input", async (e) => {
        const hint = document.getElementById("report-gmaps-hint");
        let val = e.target.value.trim();
        if (!val) { hint.textContent = ""; hint.className = "gmaps-hint"; return; }

        // Short links (maps.app.goo.gl) need server-side redirect resolution
        if (val.includes("maps.app.goo.gl") || (val.includes("goo.gl") && val.includes("maps"))) {
            hint.textContent = "Resolving link…";
            hint.className = "gmaps-hint";
            try {
                const res = await fetch(`/api/resolve-gmaps?url=${encodeURIComponent(val)}`);
                const data = await res.json();
                if (!res.ok) {
                    hint.textContent = data.detail || "Couldn't resolve this short link.";
                    hint.className = "gmaps-hint err";
                    return;
                }
                const { lat, lng } = data;
                modalMap.setView([lat, lng], 16);
                trySetPicked(lat, lng, hint);
            } catch (err) {
                hint.textContent = "Network error resolving link: " + err.message;
                hint.className = "gmaps-hint err";
            }
            return;
        }

        const parsed = parseGoogleMapsUrl(val);
        if (parsed) {
            modalMap.setView([parsed.lat, parsed.lng], 16);
            trySetPicked(parsed.lat, parsed.lng, hint);
        } else {
            hint.textContent = "Couldn't read coordinates — drop a pin on the exact spot in Google Maps, then share that pin (not a locality or area search)";
            hint.className = "gmaps-hint err";
        }
    });

    // ---- submit ----------------------------------------------------------
    form.addEventListener("submit", async (e) => {
        e.preventDefault();

        // AUTH DISABLED FOR TESTING
        // const user = await Auth.getCurrentUser();
        // if (!user) { window.location.href = "login.html"; return; }

        if (!picked) {
            status.textContent = "Please select a location (use the button or click the map).";
            return;
        }

        const submitBtn = document.getElementById("report-submit");
        submitBtn.disabled = true;
        status.textContent = "Submitting…";

        const fd = new FormData();
        fd.append("area_locality", form.area_locality.value.trim());
        fd.append("description", form.description.value.trim());
        fd.append("latitude", picked.lat);
        fd.append("longitude", picked.lng);
        if (form.photo.files[0]) fd.append("photo", form.photo.files[0]);

        try {
            const res = await fetch("/api/complaints", { method: "POST", body: fd });
            if (!res.ok) throw new Error(await res.text());

            status.textContent = "✓ Complaint submitted!";
            form.reset();
            if (pickedMarker) { modalMap.removeLayer(pickedMarker); pickedMarker = null; }
            picked = null;
            coords.textContent = "No location selected yet";
            coords.classList.remove("set");
            const gmapsInput = document.getElementById("report-gmaps");
            const gmapsHint = document.getElementById("report-gmaps-hint");
            gmapsInput.value = "";
            gmapsHint.textContent = "";
            gmapsHint.className = "gmaps-hint";

            // refresh whichever view we're on
            if (window.reloadComplaintCounts) window.reloadComplaintCounts();
            if (window.reloadWardComplaints) window.reloadWardComplaints();

            setTimeout(closeModal, 900);
        } catch (err) {
            status.textContent = "Submission failed: " + err.message;
        } finally {
            submitBtn.disabled = false;
        }
    });
})();
