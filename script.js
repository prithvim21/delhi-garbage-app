const wardComplaints = {};

const map = L.map('map', { zoomControl: true }).setView([28.6139, 77.2090], 10);

let wardsLayer;
let geoData;                       // keep raw geojson for search lookups
let highlightedLayer = null;       // currently hovered ward (prevents stuck highlights)
const layersByWard = {};          // Ward_No -> leaflet layer, for search/zoom

L.tileLayer(
    // dark basemap to match the dashboard theme
    'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    {
        attribution: '&copy; OpenStreetMap &copy; CARTO',
        subdomains: 'abcd',
        maxZoom: 20
    }
).addTo(map);

function getWardColor(count) {
    if (count > 30) return "#f0506e"; // very high
    if (count > 20) return "#ff8c42"; // high
    if (count > 10) return "#ffd23f"; // moderate
    return "#4ade80";                 // low
}

function highlightFeature(e) {
    const layer = e.target;

    // Reset any previously highlighted ward first. This guards against
    // mouseout being missed (e.g. on fast ward-to-ward movement), which
    // would otherwise leave wards stuck in the highlighted state.
    if (highlightedLayer && highlightedLayer !== layer) {
        wardsLayer.resetStyle(highlightedLayer);
    }

    highlightedLayer = layer;
    layer.setStyle({ weight: 3, fillOpacity: 0.85, color: "#ffffff" });
}

function resetHighlight(e) {
    wardsLayer.resetStyle(e.target);
    if (highlightedLayer === e.target) {
        highlightedLayer = null;
    }
}

function viewWard(wardNo, acName, WardName) {
    window.location.href =
        `ward.html?ward=${wardNo}&ac=${encodeURIComponent(acName)}&WardName=${encodeURIComponent(WardName)}`;
}

function popupHtml(p) {
    const count = wardComplaints[p.Ward_No];
    return `
        <h3 class="popup-title">${p.WardName}</h3>
        <p class="popup-row"><strong>Ward:</strong> ${p.Ward_No}</p>
        <p class="popup-row"><strong>Assembly:</strong> ${p.AC_Name}</p>
        <span class="popup-complaints" style="color:${getWardColor(count)}">
            ${count} complaints
        </span>
        <div class="popup-actions">
            <button class="btn"
                onclick="viewWard(${p.Ward_No}, '${p.AC_Name.replace(/'/g, "\\'")}', '${p.WardName.replace(/'/g, "\\'")}')">
                View Details →
            </button>
        </div>
    `;
}

function renderStats() {
    const entries = Object.entries(wardComplaints);
    const total = entries.reduce((sum, [, c]) => sum + c, 0);

    let top = { ward: null, count: -1 };
    entries.forEach(([ward, c]) => {
        if (c > top.count) top = { ward, count: c };
    });

    const topName = geoData?.features.find(
        f => String(f.properties.Ward_No) === String(top.ward)
    )?.properties.WardName ?? "—";

    document.getElementById("stat-total").innerText = total.toLocaleString();
    document.getElementById("stat-wards").innerText = entries.length;
    document.getElementById("stat-hotspot").innerText =
        `${topName} (${top.count})`;
}

/* ---------------------------------------------------------- Search */

let activeIndex = -1;          // highlighted dropdown item for keyboard nav
let localityMarker = null;     // marker dropped for a locality search

// Ray-casting point-in-polygon for a single ring of [lon, lat] coords.
function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect = ((yi > y) !== (yj > y)) &&
            (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

// Handles Polygon and MultiPolygon geometries (respecting holes).
function pointInFeature(lon, lat, feature) {
    const g = feature.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    for (const poly of polys) {
        if (pointInRing(lon, lat, poly[0])) {
            let inHole = false;
            for (let h = 1; h < poly.length; h++) {
                if (pointInRing(lon, lat, poly[h])) { inHole = true; break; }
            }
            if (!inHole) return true;
        }
    }
    return false;
}

function findWardAt(lon, lat) {
    return geoData.features.find(f => pointInFeature(lon, lat, f));
}

function zoomToWard(wardNo) {
    const layer = layersByWard[wardNo];
    if (layer) {
        map.fitBounds(layer.getBounds(), { maxZoom: 14 });
        layer.openPopup();
    }
}

function getResultItems() {
    return Array.from(document.querySelectorAll("#search-results .search-item"));
}

function closeResults() {
    document.getElementById("search-results").classList.remove("open");
    activeIndex = -1;
}

function setActiveItem(idx) {
    const items = getResultItems();
    items.forEach(i => i.classList.remove("active"));
    if (idx >= 0 && idx < items.length) {
        items[idx].classList.add("active");
        items[idx].scrollIntoView({ block: "nearest" });
        activeIndex = idx;
    }
}

function activateItem(item) {
    if (!item) return;
    if (item.dataset.ward) {
        zoomToWard(Number(item.dataset.ward));
        closeResults();
    } else if (item.dataset.locality) {
        geocodeLocality(document.getElementById("ward-search").value.trim());
    }
}

function renderResults(query) {
    const results = document.getElementById("search-results");
    const q = query.trim().toLowerCase();

    if (!q) { closeResults(); return; }

    const matches = geoData.features
        .filter(f => {
            const p = f.properties;
            return p.WardName.toLowerCase().includes(q) || String(p.Ward_No) === q;
        })
        .slice(0, 8);

    let html = matches.map(f => {
        const p = f.properties;
        return `
            <div class="search-item" data-ward="${p.Ward_No}">
                <span class="icon">📍</span>
                <span>${p.WardName}</span>
                <span class="meta">Ward ${p.Ward_No}</span>
            </div>`;
    }).join("");

    // Always offer a locality lookup as the last option.
    html += `
        <div class="search-item locality" data-locality="1">
            <span class="icon">🔎</span>
            <span>Search “${query.trim()}” as a locality</span>
        </div>`;

    results.innerHTML = html;
    results.classList.add("open");
    activeIndex = -1;

    getResultItems().forEach(item =>
        item.addEventListener("click", () => activateItem(item))
    );
}

// Drop a marker at a point, find its ward, and zoom there.
function focusPoint(lat, lon, label) {
    const ward = findWardAt(lon, lat);

    if (localityMarker) map.removeLayer(localityMarker);
    localityMarker = L.marker([lat, lon]).addTo(map).bindPopup(
        `<strong>${label}</strong><br>` +
        (ward
            ? `Ward: ${ward.properties.WardName} (No. ${ward.properties.Ward_No})`
            : "Outside the mapped wards")
    );

    if (ward) {
        map.fitBounds(layersByWard[ward.properties.Ward_No].getBounds(),
            { maxZoom: 14 });
    } else {
        map.setView([lat, lon], 14);
    }
    localityMarker.openPopup();
    return ward;
}

async function geocodeLocality(query) {
    const results = document.getElementById("search-results");
    if (!query) return;

    results.innerHTML = `<div class="search-empty">Searching for “${query}”…</div>`;
    results.classList.add("open");

    try {
        const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&q="
            + encodeURIComponent(query + ", Delhi, India");
        const res = await fetch(url, { headers: { "Accept-Language": "en" } });
        const data = await res.json();

        if (!data.length) {
            results.innerHTML =
                `<div class="search-empty">No place found for “${query}”.</div>`;
            return;
        }

        focusPoint(parseFloat(data[0].lat), parseFloat(data[0].lon), query);
        closeResults();

    } catch (err) {
        results.innerHTML =
            `<div class="search-empty">Search failed — check your connection.</div>`;
    }
}

function locateMe() {
    const btn = document.getElementById("locate-btn");

    if (!navigator.geolocation) {
        alert("Geolocation is not supported by your browser.");
        return;
    }

    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = "📍 Locating…";

    navigator.geolocation.getCurrentPosition(
        (pos) => {
            btn.disabled = false;
            btn.innerHTML = original;
            closeResults();
            focusPoint(pos.coords.latitude, pos.coords.longitude,
                "You are here");
        },
        (err) => {
            btn.disabled = false;
            btn.innerHTML = original;
            alert("Could not get your location: " + err.message);
        },
        { enableHighAccuracy: true, timeout: 10000 }
    );
}

function setupSearch() {
    const input = document.getElementById("ward-search");
    if (!input) return;

    input.addEventListener("input", () => renderResults(input.value));

    input.addEventListener("focus", () => {
        if (input.value.trim()) renderResults(input.value);
    });

    input.addEventListener("keydown", (e) => {
        const items = getResultItems();
        if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveItem(Math.min(activeIndex + 1, items.length - 1));
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveItem(Math.max(activeIndex - 1, 0));
        } else if (e.key === "Enter") {
            e.preventDefault();
            activateItem(activeIndex >= 0 ? items[activeIndex] : items[0]);
        } else if (e.key === "Escape") {
            closeResults();
        }
    });

    // Close the dropdown when clicking outside the search box.
    document.addEventListener("click", (e) => {
        if (!e.target.closest(".search-box")) closeResults();
    });

    const locateBtn = document.getElementById("locate-btn");
    if (locateBtn) locateBtn.addEventListener("click", locateMe);
}

fetch("delhi_wards.geojson")
    .then(response => response.json())
    .then(data => {
        geoData = data;

        // Start every ward at zero; real counts are loaded from the API below.
        data.features.forEach(feature => {
            wardComplaints[feature.properties.Ward_No] = 0;
        });

        wardsLayer = L.geoJSON(data, {
            style: function (feature) {
                const complaints = wardComplaints[feature.properties.Ward_No];
                return {
                    color: "#0d1117",
                    weight: 1,
                    fillColor: getWardColor(complaints),
                    fillOpacity: 0.65
                };
            },
            onEachFeature: function (feature, layer) {
                layersByWard[feature.properties.Ward_No] = layer;
                layer.bindPopup(popupHtml(feature.properties));
                layer.on({
                    mouseover: highlightFeature,
                    mouseout: resetHighlight
                });
            }
        }).addTo(map);

        map.fitBounds(wardsLayer.getBounds());
        renderStats();
        setupSearch();
        loadComplaintCounts();
    });

// Pull real complaint counts from the API and recolour the heatmap.
async function loadComplaintCounts() {
    if (!wardsLayer) return;
    try {
        const counts = await fetch("/api/complaints/counts").then(r => r.json());

        Object.keys(wardComplaints).forEach(w => {
            wardComplaints[w] = counts[w] || 0;
        });

        wardsLayer.setStyle(feature => ({
            color: "#0d1117",
            weight: 1,
            fillColor: getWardColor(wardComplaints[feature.properties.Ward_No]),
            fillOpacity: 0.65
        }));

        // refresh popups so complaint numbers stay in sync
        wardsLayer.eachLayer(l => l.setPopupContent(popupHtml(l.feature.properties)));

        renderStats();
    } catch (err) {
        // leave wards at zero if the API is unreachable
        console.error("Could not load complaint counts:", err);
    }
}

// let the report modal refresh the heatmap after a new complaint
window.reloadComplaintCounts = loadComplaintCounts;
