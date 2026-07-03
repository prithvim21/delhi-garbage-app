/*
 * auth.js — Supabase Magic Link authentication for Delhi Garbage Map
 *
 * Setup (one-time):
 * 1. Fill in your Supabase credentials below.
 *    Supabase Dashboard → Project Settings → API
 *    - SUPABASE_URL:      your project URL (same as in backend/.env)
 *    - SUPABASE_ANON_KEY: the "anon / public" key — safe to embed in frontend code
 *                         !! Do NOT use the service_role key here !!
 *
 * 2. Set your Site URL in Supabase Dashboard → Authentication → URL Configuration
 *    → Site URL: http://localhost:8000  (or your production domain)
 */

const SUPABASE_URL = 'https://wivejrpqpwjdjmcdfesl.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndpdmVqcnBxcHdqZGptY2RmZXNsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI0NTAxMjgsImV4cCI6MjA5ODAyNjEyOH0.A6sXgO_Ps0sUyMu25Axdjd9m0o8ClnOyMsclFJrcB3k';

const _client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Send a magic sign-in link to the given email address.
async function sendOtp(email) {
    const { error } = await _client.auth.signInWithOtp({
        email,
        options: {
            emailRedirectTo: window.location.origin + '/index.html',
        },
    });
    if (error) throw error;
}

// Verify the OTP and return the session on success.
async function verifyOtp(email, token) {
    const { data, error } = await _client.auth.verifyOtp({
        email,
        token,
        type: 'email',
    });
    if (error) throw error;
    return data.session;
}

// Sign the current user out.
async function logout() {
    const { error } = await _client.auth.signOut();
    if (error) throw error;
}

// Return the current user object, or null if not signed in.
// Races against a 3-second timeout so a stalled token-refresh never blocks the UI.
async function getCurrentUser() {
    try {
        const session = await Promise.race([
            _client.auth.getSession().then(({ data }) => data?.session?.user ?? null),
            new Promise(resolve => setTimeout(resolve, 3000, null)),
        ]);
        return session;
    } catch {
        return null;
    }
}

// Return true if a user is currently signed in.
async function isLoggedIn() {
    const user = await getCurrentUser();
    return !!user;
}

// Subscribe to auth state changes (login, logout, token refresh).
// Returns an unsubscribe function.
function onAuthStateChange(callback) {
    const { data } = _client.auth.onAuthStateChange(callback);
    return data.subscription.unsubscribe;
}

// ---- Header nav rendering ----

async function _renderAuthNav() {
    const nav = document.getElementById('auth-nav');
    if (!nav) return;

    // Show login link immediately so it never appears broken.
    nav.innerHTML = `<a href="login.html" class="app-nav-login">Login</a>`;

    const user = await getCurrentUser();
    if (!user) return;

    nav.innerHTML = `
        <span class="auth-email" title="${user.email}">${user.email}</span>
        <button class="btn ghost auth-logout-btn" id="auth-logout-btn">Logout</button>
    `;
    document.getElementById('auth-logout-btn').addEventListener('click', async () => {
        await logout();
        window.location.href = 'login.html';
    });
}

_client.auth.onAuthStateChange(() => _renderAuthNav());
_renderAuthNav();

async function getAccessToken() {
    const { data: { session } } = await _client.auth.getSession();
    return session?.access_token ?? null;
}

window.Auth = { sendOtp, verifyOtp, logout, getCurrentUser, isLoggedIn, onAuthStateChange, getAccessToken };
