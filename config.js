/* ============================================================================
   Ericka Portal — Supabase connection config
   ----------------------------------------------------------------------------
   PASTE YOUR TWO VALUES BELOW (from Supabase → Project Settings → API):
     1. Project URL      → SUPABASE_URL
     2. anon public key  → SUPABASE_ANON_KEY
   Both are safe to ship in a public webpage — the anon key is designed for this.
   ============================================================================ */

const SUPABASE_URL      = "https://bewfcqcmleuznaaptqiq.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJld2ZjcWNtbGV1em5hYXB0cWlxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODczOTA5OTEsImV4cCI6MjEwMjk2Njk5MX0.b7nkzxmrm_FO-f8avYk7D1_t2YoEl0UfPqXR25RWavo";

// --- do not edit below ------------------------------------------------------
const _configured = !SUPABASE_URL.startsWith("PASTE_") && !SUPABASE_ANON_KEY.startsWith("PASTE_");
window.ERICKA_CONFIGURED = _configured;
// The database decides what each person may read from this token (migration 27).
// Also gives up after 20 seconds, so a dropped connection says so instead of hanging.
function portalFetch(url, opt) {
  const o = Object.assign({}, opt), h = new Headers(o.headers);
  try {
    const s = JSON.parse(localStorage.getItem("ericka_session_v3"));
    if (s && s.token) h.set("x-ericka-token", s.token);
  } catch (e) {}
  o.headers = h;
  if (o.signal) return fetch(url, o);
  const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
  o.signal = c.signal;
  return fetch(url, o).finally(() => clearTimeout(t));
}
window.sb = _configured
  ? supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { fetch: portalFetch } })
  : null;
