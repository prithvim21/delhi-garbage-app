const params = new URLSearchParams(window.location.search);

const wardNo = params.get("ward");
const acName = params.get("ac");
const WardName = params.get("WardName");

let wardMap = null;          // the ward detail map (module-scoped so we can refresh)
let complaintLayer = null;   // red dots for complaints in this ward
let _lastMarkerClickMs = 0;  // timestamp guard: prevents map click from closing drawer on mobile

document.getElementById("ward-title").innerText = WardName ?? "Ward";
document.getElementById("ward-sub").innerText =
    `Ward No. ${wardNo} · ${acName} Assembly Constituency`;

function repCard(role, person, fields) {
    const rows = fields.map(([label, value]) =>
        `<p class="field"><strong>${label}:</strong> ${value ?? "Not found"}</p>`
    ).join("");

    return `
        <div class="rep-card">
            <h3>${role}</h3>
            <div class="name">${person ?? "Not found"}</div>
            ${rows}
        </div>
    `;
}

function plotComplaints(complaints) {
    if (!wardMap) return;
    if (complaintLayer) {
        wardMap.removeLayer(complaintLayer);
        complaintLayer = null;
    }

    complaintLayer = L.layerGroup();

    complaints.forEach(c => {
        if (c.latitude == null || c.longitude == null) return;
        const marker = L.circleMarker([c.latitude, c.longitude], {
            radius: 7,
            color: "#f0506e",
            weight: 2,
            fillColor: "#f0506e",
            fillOpacity: 0.9
        });
        marker.on('click', function() {
            _lastMarkerClickMs = Date.now();
            openComplaintDrawer(c);
        });
        marker.addTo(complaintLayer);
    });

    complaintLayer.addTo(wardMap);
}

async function loadRepresentatives() {
    const [councillor, mla, complaints] = await Promise.all([
        fetch(`/api/councillors/${encodeURIComponent(wardNo)}`)
            .then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`/api/mlas/${encodeURIComponent(acName ?? "")}`)
            .then(r => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`/api/complaints?ward_no=${encodeURIComponent(wardNo)}`)
            .then(r => (r.ok ? r.json() : [])).catch(() => [])
    ]);

    // ---- ward map ----
    wardMap = L.map("ward-map", { zoomControl: true });

    L.tileLayer(
        "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
        {
            attribution: "&copy; OpenStreetMap &copy; CARTO",
            subdomains: "abcd",
            maxZoom: 20
        }
    ).addTo(wardMap);

    const geojson = await fetch("delhi_wards.geojson").then(r => r.json());

    const selectedWard = {
        type: "FeatureCollection",
        features: geojson.features.filter(
            f => Number(f.properties.Ward_No) === Number(wardNo)
        )
    };

    const wardLayer = L.geoJSON(selectedWard, {
        style: {
            color: "#2dd4bf",
            weight: 3,
            fillColor: "#2dd4bf",
            fillOpacity: 0.25
        }
    }).addTo(wardMap);

    if (selectedWard.features.length > 0) {
        wardMap.fitBounds(wardLayer.getBounds());
    } else {
        wardMap.setView([28.6139, 77.2090], 11);
    }

    // Close drawers when tapping empty map area.
    wardMap.on('click', function() {
        if (Date.now() - _lastMarkerClickMs < 300) return;
        document.getElementById('rep-drawer')?.classList.remove('drawer-open');
        document.getElementById('complaint-drawer')?.classList.remove('drawer-open');
    });

    plotComplaints(complaints);

    // ---- ward details panel ----
    const activeCount = complaints.length;

    document.getElementById("representatives").innerHTML = `
        <h2 class="panel-section-label">Statistics</h2>
        <div class="stat-grid">
            <div class="stat-card">
                <div class="stat-value accent">${activeCount}</div>
                <div class="stat-label">Active Complaints</div>
            </div>
            <div class="stat-card">
                <div class="stat-value">0</div>
                <div class="stat-label">Resolved</div>
            </div>
            <div class="stat-card full">
                <div class="stat-value">—</div>
                <div class="stat-label">Avg Resolution Time</div>
            </div>
        </div>

        <h2 class="panel-section-label">Representatives</h2>
        ${repCard("Councillor", councillor?.councillor_name, [
            ["Party", councillor?.current_party
                ? `<span class="party-pill">${councillor.current_party}</span>` : null],
            ["Phone", councillor?.phone_numbers]
        ])}

        ${repCard("MLA", mla?.mla_name, [
            ["Party", mla?.party
                ? `<span class="party-pill">${mla.party}</span>` : null],
            ["Phone", mla?.phone_number]
        ])}
    `;
}

function timeAgo(createdAt) {
    if (!createdAt) return "";
    const ms = Date.now() - new Date(createdAt).getTime();
    const mins = Math.floor(ms / 60000);
    if (mins < 1)  return "Just now";
    if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    const days = Math.floor(hours / 24);
    if (days < 30)  return `${days} day${days === 1 ? "" : "s"} ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months} month${months === 1 ? "" : "s"} ago`;
    const years = Math.floor(days / 365);
    return `${years} year${years === 1 ? "" : "s"} ago`;
}

function escHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function openComplaintDrawer(c) {
    const body = document.getElementById('complaint-drawer-body');
    if (!body) return;

    const status = c.status || 'active';
    const statusLabel = status === 'pending' ? 'Pending Resolution' : 'Active';
    const statusClass = status === 'pending' ? 'status-pending' : 'status-active';

    body.innerHTML = `
        ${c.photo_url ? `<img src="${c.photo_url}" alt="complaint photo" class="complaint-detail-photo">` : ""}
        <div class="complaint-detail-header">
            <h3 class="complaint-detail-locality">${escHtml(c.area_locality ?? "Complaint")}</h3>
            <span class="status-badge ${statusClass}">${statusLabel}</span>
        </div>
        <p class="complaint-detail-age">Posted ${timeAgo(c.created_at)}</p>
        ${c.description ? `<p class="complaint-detail-desc">${escHtml(c.description)}</p>` : ""}
        <div id="social-section" class="social-section">
            <div class="social-loading">Loading…</div>
        </div>
        <div id="comments-section" class="comments-section"></div>
    `;

    document.getElementById('complaint-drawer')?.classList.add('drawer-open');
    document.getElementById('rep-drawer')?.classList.remove('drawer-open');

    loadComplaintSocial(c);
}

function showLoginToast() {
    const existing = document.getElementById('login-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'login-toast';
    toast.className = 'login-toast';
    toast.innerHTML = `Please <a href="login.html">log in</a> to interact with complaints.`;
    document.body.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add('login-toast-visible'));
    setTimeout(() => {
        toast.classList.remove('login-toast-visible');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

async function loadComplaintSocial(c) {
    const socialEl = document.getElementById('social-section');
    const commentsEl = document.getElementById('comments-section');
    if (!socialEl) return;

    const user = await Auth.getCurrentUser();
    const uid = user?.id ?? '';

    let social = { confirm_count: 0, resolve_count: 0, user_confirmed: false, user_resolved: false, comments: [] };
    try {
        const r = await fetch(`/api/complaints/${c.complaint_id}/social${uid ? `?user_id=${uid}` : ''}`);
        if (r.ok) social = await r.json();
    } catch {
        // network error — fall through with empty defaults so the UI still renders
    }

    const confirmActive = social.user_confirmed ? 'btn-social-active' : '';
    socialEl.innerHTML = `
        <div class="social-actions">
            <button class="btn-social confirm-btn ${confirmActive}" id="cd-confirm-btn">
                <span class="social-icon">👀</span>
                <span>Seen it</span>
                <span class="social-count" id="cd-confirm-count">${social.confirm_count ?? 0}</span>
            </button>
            ${social.user_resolved
                ? `<div class="btn-social resolve-done">
                       <span class="social-icon">✓</span>
                       <span>You marked resolved</span>
                       <span class="social-count">${social.resolve_count ?? 0}/3</span>
                   </div>`
                : `<button class="btn-social resolve-btn" id="cd-resolve-btn">
                       <span class="social-icon">✓</span>
                       <span>Mark Resolved</span>
                       <span class="social-count" id="cd-resolve-count">${social.resolve_count ?? 0}/3</span>
                   </button>`}
        </div>
    `;
    document.getElementById('cd-confirm-btn')?.addEventListener('click', () => handleConfirm(c));
    document.getElementById('cd-resolve-btn')?.addEventListener('click', () => handleResolve(c));

    renderComments(commentsEl, social.comments ?? [], user, c.complaint_id);
}

async function handleConfirm(c) {
    const user = await Auth.getCurrentUser();
    if (!user) { showLoginToast(); return; }

    const btn = document.getElementById('cd-confirm-btn');
    if (!btn || btn.disabled) return;
    btn.disabled = true;

    const token = await Auth.getAccessToken();
    try {
        const res = await fetch(`/api/complaints/${c.complaint_id}/confirm`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();

        const countEl = document.getElementById('cd-confirm-count');
        if (countEl) countEl.textContent = data.count;
        btn.classList.toggle('btn-social-active', data.confirmed);
    } catch (e) {
        console.error('Confirm failed', e);
    } finally {
        btn.disabled = false;
    }
}

async function handleResolve(c) {
    const user = await Auth.getCurrentUser();
    if (!user) { showLoginToast(); return; }

    const btn = document.getElementById('cd-resolve-btn');
    if (!btn || btn.disabled) return;
    if (!confirm('Mark this complaint as resolved? 3 confirmations will remove it.')) return;

    btn.disabled = true;
    const token = await Auth.getAccessToken();
    try {
        const res = await fetch(`/api/complaints/${c.complaint_id}/resolve`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();

        if (data.deleted) {
            document.getElementById('complaint-drawer')?.classList.remove('drawer-open');
            if (window.reloadWardComplaints) window.reloadWardComplaints();
            return;
        }
        btn.outerHTML = `
            <div class="btn-social resolve-done">
                <span class="social-icon">✓</span>
                <span>You marked resolved</span>
                <span class="social-count">${data.resolve_count}/3</span>
            </div>
        `;
    } catch (e) {
        alert('Could not mark as resolved: ' + e.message);
        btn.disabled = false;
    }
}

function renderComments(container, comments, user, complaintId) {
    if (!container) return;

    const list = comments.map(cm => `
        <div class="comment-item">
            <div class="comment-header">
                <span class="comment-author">${escHtml(cm.user_email ?? 'Anonymous')}</span>
                <span class="comment-age">${timeAgo(cm.created_at)}</span>
            </div>
            <div class="comment-body">${escHtml(cm.body)}</div>
        </div>
    `).join('');

    const addForm = `
        <div class="comment-form">
            <textarea id="cd-comment-input" class="comment-input" rows="2" placeholder="Add a comment…"></textarea>
            <button class="btn btn-comment-submit" id="cd-comment-submit">Post</button>
        </div>`;

    container.innerHTML = `
        <div class="comments-header">
            <span class="comments-label">Comments</span>
            <span class="comments-count">${comments.length}</span>
        </div>
        ${list || '<p class="no-comments">No comments yet.</p>'}
        ${addForm}
    `;

    document.getElementById('cd-comment-submit')?.addEventListener('click', () => handleAddComment(complaintId, user));
}

async function handleAddComment(complaintId, user) {
    const currentUser = user || await Auth.getCurrentUser();
    if (!currentUser) { showLoginToast(); return; }

    const input = document.getElementById('cd-comment-input');
    const submitBtn = document.getElementById('cd-comment-submit');
    if (!input || !submitBtn) return;

    const body = input.value.trim();
    if (!body) return;

    submitBtn.disabled = true;
    const token = await Auth.getAccessToken();
    try {
        const res = await fetch(`/api/complaints/${complaintId}/comments`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ body }),
        });
        if (!res.ok) throw new Error(await res.text());

        const uid = currentUser?.id ?? '';
        const r = await fetch(`/api/complaints/${complaintId}/social${uid ? `?user_id=${uid}` : ''}`);
        const social = await r.json();
        renderComments(document.getElementById('comments-section'), social.comments ?? [], currentUser, complaintId);
    } catch (e) {
        alert('Could not post comment: ' + e.message);
        submitBtn.disabled = false;
    }
}

// Fetch fresh complaints and re-plot (called after a new complaint is submitted).
async function loadWardComplaints() {
    const complaints = await fetch(`/api/complaints?ward_no=${encodeURIComponent(wardNo)}`)
        .then(r => (r.ok ? r.json() : []))
        .catch(() => []);
    plotComplaints(complaints);
}

// let the report modal refresh the dots after a new complaint
window.reloadWardComplaints = loadWardComplaints;

loadRepresentatives();
