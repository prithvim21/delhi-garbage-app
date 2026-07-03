/* ============================================================
   Shared "Report Garbage Hotspot" button + modal form.
   Loaded on both index.html and ward.html.
   ============================================================ */

(function () {
    let modalMap = null;          // leaflet map inside the modal
    let pickedMarker = null;      // marker for the chosen location
    let picked = null;            // { lat, lng }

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
                            <span class="loc-hint">or tap the map to pin the exact spot</span>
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

    // ---- location helpers ------------------------------------------------
    function setPicked(lat, lng) {
        picked = { lat, lng };
        coords.textContent = `Selected: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        coords.classList.add("set");

        if (!pickedMarker) {
            pickedMarker = L.marker([lat, lng], { draggable: true }).addTo(modalMap);
            pickedMarker.on("dragend", () => {
                const p = pickedMarker.getLatLng();
                setPicked(p.lat, p.lng);
            });
        } else {
            pickedMarker.setLatLng([lat, lng]);
        }
    }

    function initModalMap() {
        if (modalMap) return;
        modalMap = L.map("report-map").setView([28.6139, 77.2090], 11);
        L.tileLayer(
            "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
            { attribution: "&copy; OpenStreetMap &copy; CARTO", subdomains: "abcd" }
        ).addTo(modalMap);
        modalMap.on("click", (e) => setPicked(e.latlng.lat, e.latlng.lng));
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
        const user = await Auth.getCurrentUser();
        if (!user) {
            window.location.href = "login.html";
            return;
        }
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
                setPicked(latitude, longitude);
            },
            (err) => { status.textContent = "Could not get location: " + err.message; },
            { enableHighAccuracy: true, timeout: 10000 }
        );
    });

    // ---- submit ----------------------------------------------------------
    form.addEventListener("submit", async (e) => {
        e.preventDefault();

        const user = await Auth.getCurrentUser();
        if (!user) {
            window.location.href = "login.html";
            return;
        }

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
