/* ============================================================================
   Ericka Portal — shared front-end logic (login, session, data helpers)
   Talks directly to Supabase via the anon key (window.sb from config.js).
   Who can read what is enforced in the DATABASE (migration 27): each request
   carries the session token and the rules there decide. Filters in this file
   only shape what a page shows. pay_rate can never be read from here.
   ============================================================================ */
(function () {
  // Bumped with migration 16: a session stored before it carries no
  // is_operator, so Shane and Sharica would be locked out of their own
  // timesheet page until they signed out. Changing the key signs everyone out
  // once, which is the cheap version of refreshing the session.
  // Bumped again with migration 21: sessions now carry a database token that
  // every write must present, so a v2 session (no token) signs in once more.
  const SESSION_KEY = "ericka_session_v3";

  /* ---- session ---------------------------------------------------------- */
  function session() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY)); }
    catch (e) { return null; }
  }
  function setSession(u) { localStorage.setItem(SESSION_KEY, JSON.stringify(u)); }
  function logout() {
    const s = session();
    localStorage.removeItem(SESSION_KEY);
    const go = () => { location.href = "01_welcome.html"; };
    if (s && s.token && window.sb) sb.rpc("logout_session", { p_token: s.token }).then(go, go);
    else go();
  }

  // Every write goes through a database function that checks the caller's
  // session token and role (migration 21) — anon has no direct write rights.
  // An expired or revoked session sends the person back to sign in.
  async function call(fn, args) {
    const s = session();
    const { data, error } = await sb.rpc(fn, Object.assign({ p_token: s && s.token }, args));
    if (error) {
      if (/SESSION_EXPIRED/.test(error.message || "")) {
        localStorage.removeItem(SESSION_KEY);
        location.href = "01_welcome.html";
      }
      throw error;
    }
    return data;
  }

  // What to tell a person when something fails.
  function friendly(e) {
    const m = (e && e.message) || String(e || "");
    if (/fetch|network|abort|timed? ?out|load failed/i.test(m))
      return "No connection to the portal. Check your internet and try again.";
    return m;
  }

  // Ask the database who is signed in. An expired session goes back to sign in
  // (reads just come back empty for one), and a changed role or client reloads
  // the page with the new details.
  async function syncSession() {
    const s = session();
    if (!s || !window.sb) return;
    const { data, error } = await sb.rpc("my_session", { p_token: s.token || null });
    if (error) return;                               // offline: leave things alone
    const u = data && data[0];
    if (!u) {
      localStorage.removeItem(SESSION_KEY);
      if (!/01_welcome\.html$/.test(location.pathname)) location.href = "01_welcome.html";
      return;
    }
    const now = session();
    if (!now || now.token !== s.token) return;       // signed out or changed meanwhile
    if (Object.keys(u).some(k => u[k] !== now[k])) {
      setSession(Object.assign({}, now, u));
      if (["role","client_id","is_operator","must_change_pin","site"].some(k => u[k] !== now[k])) location.reload();
    }
  }
  if (session()) syncSession().catch(() => {});

  // Home page for each role
  function homeFor(role) {
    if (role === "admin")        return "02_home.html";
    if (role === "manager")      return "10_team.html";   // Ericka Manager (Shane/Sharica)
    if (role === "team_lead")    return "10_team.html";
    if (role === "client_admin") return "08_client_home.html";
    return "05_va_home.html"; // va
  }

  /* ---- reference data --------------------------------------------------- */
  // Assignment options for a remote member: SIA Medical's 9 clinics, plus
  // "General VA" for members not tied to a clinic (e.g. an owner's own VA).
  const GENERAL_VA = "General VA";
  const CLINICS = ["Box Hill","Burwood","Croydon","Essendon","Footscray",
                   "Moonee Ponds","Montrose","Mulgrave","Berwick", GENERAL_VA];
  // Only medical client today; a clinic member belongs here. A General VA has
  // no client (client_id null) — they don't appear on any client's board.
  const SIA_MEDICAL_CLIENT_ID = "11111111-1111-1111-1111-111111111111";
  // Ericka's own work (training, sales, admin). Set up in migration 26.
  const ERICKA_CLIENT_ID = "e0000000-0000-0000-0000-00000000000e";

  // Who a shift can be booked to. Demo clinics never appear.
  async function realClients() {
    const { data, error } = await sb.from("clients").select("id,name,vertical").eq("is_demo", false).order("name");
    if (error) throw error;
    return data || [];
  }

  // Billable rates as Map(user_id -> rate). Owners get everyone, a client gets
  // its own people, anyone else gets an empty map.
  async function billingRates() {
    const out = new Map();
    (await call("billing_rates", {}) || []).forEach(r => out.set(r.user_id, Number(r.rate || 0)));
    return out;
  }

  // A General VA (owner's own VA, no clinic) has NO KPI/performance dashboard.
  // Works for a session (role va + no client) or a board row (site tag).
  // Owners/managers/clients also lack a client_id, so the role check matters.
  function isGeneralVA(u) {
    if (!u) return false;
    if (u.site === GENERAL_VA) return true;
    return u.role === "va" && !u.client_id;
  }

  // A manager who also works a client seat (Shane at Footscray, Sharica at
  // Essendon). She keeps her manager powers AND clocks on like anyone else.
  function isOperator(u) { return !!(u && u.is_operator); }
  // Who may sign off timesheets. Operators still approve — holding a seat does
  // not take the approval away, it only adds their own row to the list.
  function canApprove(u) {
    return !!u && (u.role === "manager" || u.role === "team_lead" || u.role === "admin");
  }

  // Guard a page. Pass allowed roles, e.g. requireRole(['va']).
  function requireRole(roles) {
    const s = session();
    if (!s) { location.href = "01_welcome.html"; return null; }
    // Still on the handover PIN: change it before anything else.
    if (s.must_change_pin && !/account\.html$/.test(location.pathname)) {
      location.href = "account.html"; return null;
    }
    if (roles && roles.indexOf(s.role) === -1) { location.href = homeFor(s.role); return null; }
    return s;
  }

  /* ---- login ------------------------------------------------------------ */
  // The PIN check happens INSIDE the database (check_login, migration 15).
  // anon has no read access to users.pin or users.pay_rate, so the browser
  // can't pull PINs or pay economics even though the key is public.
  async function login(name, pin) {
    const { data, error } = await sb.rpc("check_login", {
      p_name: name, p_pin: String(pin)
    });
    // check_login only returns ACTIVE users. The demo accounts are deactivated
    // (migration 17) and re-created active by migration 13, which Grace runs
    // before a demo anyway — so the demo path needs no special login.
    if (error) throw error;
    const user = Array.isArray(data) ? data[0] : data;
    if (!user) return null;
    setSession(user);
    return user;
  }

  /* ---- dates ------------------------------------------------------------ */
  // Monday 00:00 of the week containing d (local).
  function mondayOf(d) {
    const x = new Date(d); x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));   // 0 = Monday
    return x;
  }
  function weekStart() { return mondayOf(new Date()); }
  // Midnight in Melbourne on a yyyy-mm-dd date, wherever the viewer is. Billing
  // weeks and periods run on Melbourne days, and half the team is in Manila.
  function melbMidnight(ymd) {
    const base = Date.parse(ymd + "T00:00:00Z");
    const eleven = new Date(base - 11 * 3.6e6);
    const hour = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hour: "2-digit", hourCycle: "h23" })
      .format(eleven);
    return Number(hour) === 0 ? eleven : new Date(base - 10 * 3.6e6);
  }
  function ymd(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function addDays(ymdStr, n) {
    const d = new Date(ymdStr + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d);
  }
  function hoursBetween(a, b) {
    return (new Date(b).getTime() - new Date(a).getTime()) / 3.6e6;
  }
  function weekLabelFor(d) {
    return "Week of " + mondayOf(d).toLocaleDateString("en-AU",
      { day: "numeric", month: "short", year: "numeric" });
  }

  // How far through the working week we are, 0..1. Used to judge whether a
  // VA is on pace — comparing 22 hrs against a 38-hr roster on a Tuesday is
  // meaningless without it.
  //
  // Note: the team works Manila time (AEST−2) and this reads the viewer's
  // clock. The tolerance band in paceFor() absorbs that gap — don't tighten
  // the band without handling the timezone properly first.
  function weekProgress(now) {
    now = now || new Date();
    const dow = (now.getDay() + 6) % 7;                 // 0 = Mon … 6 = Sun
    if (dow >= 5) return 1;                             // weekend: week is done
    const h = now.getHours() + now.getMinutes() / 60;
    const dayFrac = Math.min(1, Math.max(0, (h - 8) / 9));   // an 8am–5pm day
    return Math.min(1, (dow + dayFrac) / 5);
  }

  // Compare hours worked so far against the roster, pro-rated to today.
  // state: 'none' (no roster set) | 'behind' | 'on' | 'ahead'
  function paceFor(hours, rostered) {
    const r = Number(rostered || 0);
    if (!r) return { state: "none", pct: 0, expected: 0, delta: 0 };
    const expected = r * weekProgress();
    const tol = Math.max(1.5, expected * 0.1);
    const delta = hours - expected;
    return {
      state: delta > tol ? "ahead" : (delta < -tol ? "behind" : "on"),
      pct: Math.min(100, Math.round(hours / r * 100)),
      expected: expected,
      delta: delta
    };
  }

  /* ---- timesheets ------------------------------------------------------- */
  // The VA's currently-open shift (clocked in, not yet out), or null.
  async function openShift(vaId) {
    const { data, error } = await sb.from("timesheets")
      .select("*").eq("va_id", vaId).is("clock_out", null)
      .order("clock_in", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    return data;
  }
  // Two entry points can clock you in (the timesheet page and an operator's
  // team-page bar), and a stale tab is enough to hit both. A second open shift
  // never gets closed — it inflates the client board forever and blocks
  // "Approve week". So reuse the open one rather than inserting another.
  async function clockIn(vaId, clientId) {
    const existing = await openShift(vaId);
    if (existing) return existing;
    // vaId is always the signed-in person — the database uses the session's.
    return await call("clock_in", { p_client_id: clientId });
  }
  async function clockOut(shiftId) {
    return await call("clock_out", { p_shift_id: shiftId });
  }
  async function finishForgotten(shiftId, finishIso) {
    return await call("finish_forgotten_shift", { p_shift_id: shiftId, p_finish: finishIso });
  }

  // <input type="datetime-local"> wants local wall-clock with no zone.
  function toLocalInput(iso) {
    const d = new Date(iso);
    return ymd(d) + "T" + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function whenText(t) {
    return new Date(t).toLocaleString("en-AU",
      { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  }

  // The one clock, shown on three pages. o = { s, head, sub, btn, box, after }.
  // Whatever happens to the connection, the button always comes back and the
  // person is told what the portal actually has on record.
  function mountClock(o) {
    const s = o.s;
    let clients = null, busy = false, stuck = false;
    function say(t) { o.box.querySelector(".ck-msg").textContent = t || ""; }
    async function run(fn) {
      if (busy) return;
      busy = true; o.btn.disabled = true; say("");
      let err = "";
      try { await fn(); } catch (e) { err = friendly(e); }
      busy = false;
      await draw(err);
      if (!err && o.after) o.after();
    }
    async function draw(note) {
      let open;
      try {
        open = await openShift(s.id);
        if (!open && isOperator(s) && !clients) clients = await realClients();
        stuck = false;
      } catch (e) {
        stuck = true;
        o.head.textContent = "Can't reach the portal";
        o.sub.textContent = "Your clock can't be shown right now.";
        o.box.innerHTML = '<div class="ck-msg"></div>';
        say(friendly(e));
        o.btn.textContent = "Try again"; o.btn.disabled = false;
        o.btn.onclick = () => { o.btn.disabled = true; draw(); };
        return;
      }
      const forgot = open && hoursBetween(open.clock_in, new Date().toISOString()) > 12;
      o.box.innerHTML = '<div class="ck-msg"></div>';
      if (forgot) {
        o.head.textContent = "Did you forget to clock out?";
        o.sub.textContent = "You've been clocked in since " + whenText(open.clock_in) + ".";
        const id = "ck-fin";
        const guess = new Date(new Date(open.clock_in).getTime() + 8 * 3.6e6);
        o.box.insertAdjacentHTML("afterbegin", '<label for="' + id + '">When did you finish?</label>' +
          '<input id="' + id + '" type="datetime-local" value="' + toLocalInput(guess) + '">');
        o.btn.textContent = "Save finish time";
        o.btn.onclick = () => {
          const v = document.getElementById(id).value;
          if (!v) { say("Enter when you finished."); return; }
          run(() => finishForgotten(open.id, new Date(v).toISOString()));
        };
      } else if (open) {
        o.head.textContent = "🟢 You're clocked in";
        o.sub.textContent = "Since " + whenText(open.clock_in);
        o.btn.textContent = "■ Clock out";
        o.btn.onclick = () => run(() => clockOut(open.id));
      } else {
        o.head.textContent = "⚪ You're not clocked in";
        o.sub.textContent = "Ready to start your shift?";
        if (clients) {
          const list = clients.slice();
          o.box.insertAdjacentHTML("afterbegin", '<label for="ck-for">This shift is for</label><select id="ck-for">' +
            list.map(c => '<option value="' + c.id + '"' + (c.id === s.client_id ? " selected" : "") + ">" +
              c.name.replace(/[&<>"]/g, "") + "</option>").join("") + "</select>");
        }
        o.btn.textContent = "▶ Clock in";
        o.btn.onclick = () => {
          const pick = document.getElementById("ck-for");
          run(() => clockIn(s.id, pick ? pick.value : s.client_id));
        };
      }
      say(note);
      o.btn.disabled = false;
      if (o.state) o.state(open);
    }
    window.addEventListener("online", () => { if (stuck && !busy) draw(); });
    return draw();
  }
  // All shifts for a VA this week (most recent first).
  async function weekShifts(vaId) {
    return (await weekShiftsForMany([vaId])).get(vaId) || [];
  }
  // This week's shifts for a whole board, in one query.
  async function weekShiftsForMany(vaIds) {
    const out = new Map();
    vaIds.forEach(id => out.set(id, []));
    if (!vaIds.length) return out;
    const { data, error } = await sb.from("timesheets")
      .select("*").in("va_id", vaIds).neq("status", "dismissed")
      .gte("clock_in", weekStart().toISOString())
      .order("clock_in", { ascending: false });
    if (error) throw error;
    (data || []).forEach(r => out.get(r.va_id).push(r));
    return out;
  }
  // Sum of COMPLETED hours this week for a VA. Billing runs off this — an
  // in-progress shift is not billable until it's closed.
  function sumHours(shifts) {
    return shifts.reduce((t, s) => t + (s.clock_out ? hoursBetween(s.clock_in, s.clock_out) : 0), 0);
  }
  // Nobody forgets to clock out for only a few minutes. Without a cap, a VA who
  // clocked in on Monday and never clocked out shows the client "on the phones
  // since 9:00am" two days later with 50 hours against a 38-hour roster.
  const MAX_OPEN_SHIFT_H = 12;    // hours of an open shift we're willing to count
  const STALE_OPEN_SHIFT_H = 16;  // beyond this, they are not "on now", just adrift

  // Hours one shift contributes: closed shifts as recorded, open shifts capped.
  function shiftHours(s, nowIso) {
    if (s.clock_out) return hoursBetween(s.clock_in, s.clock_out);
    return Math.min(MAX_OPEN_SHIFT_H, hoursBetween(s.clock_in, nowIso));
  }
  // Is this open shift plausibly someone actually on the phones right now?
  function isLiveShift(s) {
    return !!s && !s.clock_out
      && hoursBetween(s.clock_in, new Date().toISOString()) <= STALE_OPEN_SHIFT_H;
  }
  // Hours worked so far INCLUDING an open shift, counted up to now. This is
  // the honest "hours this week" figure to show against a roster.
  function sumHoursLive(shifts) {
    const now = new Date().toISOString();
    return shifts.reduce((t, s) => t + shiftHours(s, now), 0);
  }
  // Hours per day, index 0 = Monday … 6 = Sunday. Drives the coverage bars.
  function hoursByDay(shifts) {
    const out = [0, 0, 0, 0, 0, 0, 0];
    const now = new Date().toISOString();
    shifts.forEach(function (s) {
      const d = new Date(s.clock_in);
      out[(d.getDay() + 6) % 7] += shiftHours(s, now);
    });
    return out;
  }
  // The currently-open shift in a set — only if it's fresh enough to believe.
  function openIn(shifts) { return shifts.find(isLiveShift) || null; }
  // Most recent clock-out in a set, if any.
  function lastOutIn(shifts) {
    const done = shifts.filter(s => s.clock_out)
      .sort((a, b) => new Date(b.clock_out) - new Date(a.clock_out));
    return done.length ? done[0].clock_out : null;
  }

  /* ---- training --------------------------------------------------------- */
  // Display order of the three tracks. NOT alphabetical — 'ai' would sort
  // first, and the AI track is the last thing a member earns.
  const CAT_ORDER = { onboarding: 0, training: 1, ai: 2 };

  // Modules for a vertical, plus the shared ones (vertical 'all' — the AI
  // certification track, which every member takes regardless of vertical).
  async function modulesFor(vertical) {
    const { data, error } = await sb.from("training_modules")
      .select("*").in("vertical", [vertical, "all"]);
    if (error) throw error;
    return (data || []).sort((a, b) =>
      (CAT_ORDER[a.category] ?? 9) - (CAT_ORDER[b.category] ?? 9) || a.ord - b.ord);
  }
  // A single module plus its ordered content sections (for the viewer).
  async function moduleWithSections(moduleId) {
    const { data: mod, error: e1 } = await sb.from("training_modules")
      .select("*").eq("id", moduleId).maybeSingle();
    if (e1) throw e1;
    if (!mod) return null;
    const { data: secs, error: e2 } = await sb.from("module_sections")
      .select("ord,heading,body").eq("module_id", moduleId).order("ord");
    if (e2) throw e2;
    mod.sections = secs || [];
    return mod;
  }
  // Cheat sheet sections for a site (e.g. Footscray).
  async function cheatsheetForSite(site) {
    const { data, error } = await sb.from("cheatsheets")
      .select("ord,heading,body").eq("site", site).order("ord");
    if (error) throw error;
    return data || [];
  }
  // Does this site have a cheat sheet at all? (drives the sidebar link)
  async function siteHasCheatsheet(site) {
    if (!site) return false;
    const { count } = await sb.from("cheatsheets")
      .select("id", { count: "exact", head: true }).eq("site", site);
    return (count || 0) > 0;
  }
  // Reveal a hidden #nav-cheat sidebar link for a VA whose site has a sheet.
  async function revealCheatsheetNav(s) {
    const el = document.getElementById("nav-cheat");
    if (!el || !s || s.role !== "va") return;
    if (await siteHasCheatsheet(s.site)) {
      el.style.display = "";
      const label = el.querySelector(".cs-site");
      if (label) label.textContent = s.site + " Cheat Sheet";
    }
  }
  async function progressFor(userId) {
    const { data, error } = await sb.from("training_progress")
      .select("module_id").eq("user_id", userId);
    if (error) throw error;
    return (data || []).map(r => r.module_id);
  }
  // Full progress rows keyed by module_id — needed wherever the practical
  // evidence and its verification matter (the AI certification badges).
  async function progressRowsFor(userId) {
    return (await progressRowsForMany([userId])).get(userId) || new Map();
  }
  // Same, for a whole board in ONE query. Boards used to fire three queries
  // per member, which made a 12-person team a 36-round-trip page load.
  async function progressRowsForMany(userIds) {
    const out = new Map();
    userIds.forEach(id => out.set(id, new Map()));
    if (!userIds.length) return out;
    const { data, error } = await sb.from("training_progress")
      .select("user_id,module_id,score,evidence_url,verified_by,verified_at,completed_at")
      .in("user_id", userIds);
    if (error) throw error;
    (data || []).forEach(r => out.get(r.user_id).set(r.module_id, r));
    return out;
  }
  // Is this a plain web link we're willing to store and render as an anchor?
  // Anything else is shown as text — the value reaches a manager's browser and
  // the database has no column-level guard until RLS lands.
  function isSafeUrl(u) {
    return typeof u === "string" && /^https?:\/\/[^\s"'<>`]+$/i.test(u);
  }
  // A member submits the practical for a module that requires evidence.
  async function submitEvidence(userId, moduleId, url) {
    const link = String(url || "").trim();
    if (!isSafeUrl(link)) throw new Error("Paste a plain link starting with http:// or https://");
    await call("submit_evidence", { p_module_id: moduleId, p_url: link });
  }
  // A manager verifies (or un-verifies) that practical.
  async function verifyEvidence(userId, moduleId, managerId, ok) {
    await call("verify_evidence", { p_user_id: userId, p_module_id: moduleId, p_ok: !!ok });
  }
  async function completeModule(userId, moduleId, score) {
    // Already complete is fine — the database keeps the first pass.
    await call("complete_module", {
      p_module_id: moduleId, p_score: typeof score === "number" ? score : null
    });
  }
  // Quiz questions for a module (empty array = no quiz, use mark-complete).
  async function quizFor(moduleId) {
    const { data, error } = await sb.from("quiz_questions")
      .select("ord,question,options,correct,explanation")
      .eq("module_id", moduleId).order("ord");
    if (error) throw error;
    return data || [];
  }

  /* ---- productivity (team-lead entered) --------------------------------- */
  // Latest productivity row for a VA (null if none / table not present yet).
  async function productivityFor(userId) {
    const h = await productivityHistory(userId);
    return h.length ? h[0] : null;
  }
  // Every recorded period for a VA, newest first. Ordered by period_start —
  // period_label is free text and sorts alphabetically, which is wrong.
  async function productivityHistory(userId) {
    return (await productivityHistoryForMany([userId])).get(userId) || [];
  }
  // Every recorded period for a whole board, in one query.
  async function productivityHistoryForMany(userIds) {
    const out = new Map();
    userIds.forEach(id => out.set(id, []));
    if (!userIds.length) return out;
    try {
      const { data, error } = await sb.from("productivity")
        .select("*").in("user_id", userIds)
        .order("period_start", { ascending: false, nullsFirst: false })
        .order("updated_at", { ascending: false });
      if (error) throw error;
      (data || []).forEach(r => out.get(r.user_id).push(r));
    } catch (e) {}                 // table may not exist until migration 05 runs
    return out;
  }
  // Pick the row for a given period (or the newest), plus the one before it
  // so the page can show a week-on-week delta.
  function pickPeriod(history, periodStart) {
    if (!history || !history.length) return { current: null, prev: null };
    let i = 0;
    if (periodStart) {
      i = history.findIndex(r => r.period_start === periodStart);
      // A member with no row for the week being viewed reads as "no week
      // entered" — never fall back to a different week's numbers under that
      // week's heading.
      if (i < 0) return { current: null, prev: null };
    }
    return { current: history[i], prev: history[i + 1] || null };
  }
  const PROD_FIELDS = [
    // shared
    "calls_inbound","calls_missed","confirmation_calls",
    "arrears_total","arrears_answered","arrears_collected",
    // medical
    "scans",
    "cpr_total","cpr_picked_up","cpr_booked",
    "ha_due","ha_picked_up","ha_booked",
    // dental
    "recall_due","recall_contacted","recall_booked",
    "fta_total","fta_contacted","fta_rebooked",
    "otp_due","otp_contacted","otp_booked","new_patients"
  ];
  async function saveProductivity(p) {
    const row = {
      user_id: p.userId, client_id: p.clientId || null, period_label: p.period,
      // period_label is free text and can't be ordered — period_start is what
      // makes week-on-week trends possible. Always write it.
      period_start: p.periodStart || mondayOf(new Date()).toISOString().slice(0, 10),
      notes: p.notes || null, updated_by: p.by || null,
      updated_at: new Date().toISOString()
    };
    // Left blank stays blank. A zero says "we counted and it was none".
    PROD_FIELDS.forEach(f => { row[f] = p[f] == null || isNaN(p[f]) ? null : p[f]; });
    // Conflict on the week, not its label: a label is display text and can be
    // re-typed, which would otherwise create a second row for the same week.
    await call("save_productivity", { p_row: row });
  }

  /* ---- metric sets (one per vertical) ------------------------------------
     What a GP practice measures and what a dental practice measures are not
     the same list — a dentist has never heard of a Care Plan Review. Both the
     entry form and the scoreboard render from this config, so adding a third
     vertical is a config change, not a code change.

     Each group is a block of columns. `rev` makes the group earn revenue:
       {from:'x', rate:'y'}  → count x × perf_rates.y
       {from:'x', entered:true} → x is already a dollar figure
     A field with `pctOf` shows a percentage of that other field beside it.
     ---------------------------------------------------------------------- */
  const METRIC_SETS = {
    medical: {
      label: "Medical",
      source: "Calls from 3CX · bookings from HotDoc/Pracsoft",
      groups: [
        { name: "Inbound", fields: [
          { k: "calls_inbound", label: "Answered", hint: "3CX" },
          { k: "calls_missed",  label: "Missed",   hint: "3CX" },
          { k: "scans",         label: "Scans",    hint: "" } ] },
        { name: "Confirmation", fields: [
          { k: "confirmation_calls", label: "Calls", hint: "drives FTA down" } ] },
        { name: "Arrears", rev: { from: "arrears_collected", entered: true }, fields: [
          { k: "arrears_total",     label: "Calls",  hint: "total" },
          { k: "arrears_answered",  label: "Ans",    hint: "picked up", pctOf: "arrears_total" },
          { k: "arrears_collected", label: "Coll $", hint: "entered", money: true } ] },
        { name: "Care Plan Review", rev: { from: "cpr_booked", rate: "cp_value" }, fields: [
          { k: "cpr_total",     label: "Calls", hint: "total" },
          { k: "cpr_picked_up", label: "Pick",  hint: "", pctOf: "cpr_total" },
          { k: "cpr_booked",    label: "Book",  hint: "→ revenue" } ] },
        { name: "Health Assessment", rev: { from: "ha_booked", rate: "ha_value" }, fields: [
          { k: "ha_due",       label: "Due",  hint: "count" },
          { k: "ha_picked_up", label: "Pick", hint: "", pctOf: "ha_due" },
          { k: "ha_booked",    label: "Book", hint: "→ revenue" } ] }
      ],
      booked: ["cpr_booked", "ha_booked"]
    },
    dental: {
      label: "Dental",
      source: "Calls from the phone system · bookings from the practice software",
      groups: [
        { name: "Inbound", fields: [
          { k: "calls_inbound", label: "Answered",     hint: "phone system" },
          { k: "calls_missed",  label: "Missed",       hint: "phone system" },
          { k: "new_patients",  label: "New patients", hint: "booked" } ] },
        { name: "Confirmation", fields: [
          { k: "confirmation_calls", label: "Calls", hint: "drives FTA down" } ] },
        { name: "Recalls", rev: { from: "recall_booked", rate: "recall_value" }, fields: [
          { k: "recall_due",       label: "Due",  hint: "overdue" },
          { k: "recall_contacted", label: "Cont", hint: "", pctOf: "recall_due" },
          { k: "recall_booked",    label: "Book", hint: "→ revenue" } ] },
        { name: "Failed appts", rev: { from: "fta_rebooked", rate: "fta_value" }, fields: [
          { k: "fta_total",     label: "FTAs", hint: "in period" },
          { k: "fta_contacted", label: "Cont", hint: "", pctOf: "fta_total" },
          { k: "fta_rebooked",  label: "Rebk", hint: "→ recovered" } ] },
        { name: "Unscheduled tx", rev: { from: "otp_booked", rate: "otp_value" }, fields: [
          { k: "otp_due",       label: "Open", hint: "not booked" },
          { k: "otp_contacted", label: "Cont", hint: "", pctOf: "otp_due" },
          { k: "otp_booked",    label: "Book", hint: "→ revenue" } ] },
        { name: "Arrears", rev: { from: "arrears_collected", entered: true }, fields: [
          { k: "arrears_total",     label: "Calls",  hint: "total" },
          { k: "arrears_answered",  label: "Ans",    hint: "picked up", pctOf: "arrears_total" },
          { k: "arrears_collected", label: "Coll $", hint: "entered", money: true } ] }
      ],
      booked: ["recall_booked", "fta_rebooked", "otp_booked"]
    }
  };
  function metricSet(vertical) { return METRIC_SETS[vertical] || METRIC_SETS.medical; }

  const RATE_DEFAULTS = {
    cp_value: 79.70, ha_value: 246.65,
    recall_value: 210.00, fta_value: 210.00, otp_value: 650.00
  };
  const RATE_KEYS = Object.keys(RATE_DEFAULTS);

  // Configurable values used to auto-calc revenue from booked counts.
  async function perfRates() {
    try {
      const { data } = await sb.from("perf_rates").select("*").eq("id", 1).maybeSingle();
      if (data) {
        const out = {};
        RATE_KEYS.forEach(k => { out[k] = Number(data[k] != null ? data[k] : RATE_DEFAULTS[k]); });
        return out;
      }
    } catch (e) {}
    return Object.assign({}, RATE_DEFAULTS);
  }
  async function savePerfRates(vals) {
    const row = {};
    RATE_KEYS.forEach(k => { if (vals[k] != null) row[k] = vals[k]; });
    await call("save_perf_rates", { p_vals: row });
  }

  // Revenue for one productivity row, broken down by the groups that earn it.
  function perfDerived(p, rates, vertical) {
    p = p || {};
    const set = metricSet(vertical);
    const parts = [];
    let total = 0, known = false;                    // known = at least one figure was entered
    set.groups.forEach(function (g) {
      if (!g.rev) return;
      if (p[g.rev.from] != null) known = true;
      const amt = g.rev.entered
        ? Number(p[g.rev.from] || 0)
        : Number(p[g.rev.from] || 0) * Number(rates[g.rev.rate] || 0);
      parts.push({ group: g.name, amount: amt });
      total += amt;
    });
    return { parts: parts, total: total, known: known, byGroup: function (n) {
      const f = parts.find(x => x.group === n); return f ? f.amount : 0; } };
  }

  // Calls answered as a share of calls offered. The most credible single
  // number an owner gets, because it comes off the phone system.
  function answerRate(p) {
    // calls_missed is null on any week entered before it existed. A missing
    // value is NOT zero — reporting 100% off a blank would fabricate the most
    // credible number on the page.
    if (!p || p.calls_missed == null || p.calls_inbound == null) return null;
    const ans = Number(p.calls_inbound || 0), miss = Number(p.calls_missed);
    if (!ans && !miss) return null;
    return ans / (ans + miss);
  }
  // Total appointments booked, per the vertical's definition of "booked".
  function bookedTotal(p, vertical) {
    if (!p || metricSet(vertical).booked.every(k => p[k] == null)) return null;   // nothing entered
    return metricSet(vertical).booked.reduce((t, k) => t + Number(p[k] || 0), 0);
  }
  // Week-on-week change, as a signed fraction. null when there's nothing to
  // compare against or the previous value was zero.
  function trend(now, before) {
    if (before == null || now == null) return null;
    const a = Number(now), b = Number(before);
    if (!b) return null;
    return (a - b) / b;
  }
  // Small ▲/▼ chip. `good` says which direction is the good one.
  function trendChip(t, good) {
    if (t == null || Math.abs(t) < 0.005) return "";
    const up = t > 0;
    const positive = good === "down" ? !up : up;
    const col = positive ? "var(--ok)" : "var(--danger)";
    return '<span style="font-size:11px;font-weight:700;color:' + col + ';margin-left:5px">'
      + (up ? "▲" : "▼") + Math.abs(Math.round(t * 100)) + "%</span>";
  }

  // Leaderboard for one vertical, rendered from that vertical's metric set.
  // Rows are board rows (.name/.site/.vertical/.productivity). Revenue desc.
  function scoreboardFor(list, rates, vertical) {
    const set   = metricSet(vertical);
    const money = v => "$" + Math.round(v).toLocaleString();
    const pct   = (a, b) => b ? Math.round(a / b * 100) + "%" : "–";
    const stick = "position:sticky;left:0;background:#fff;z-index:1;text-align:left";
    const rev   = "background:#faf4e8";                     // revenue column tint

    const rows = list.map(v => ({ v: v, d: perfDerived(v.productivity, rates, vertical) }))
                     .sort((a, b) => b.d.total - a.d.total);

    // A group whose revenue is entered directly (arrears) already shows that
    // dollar figure as one of its fields — it gets no separate rev column.
    const hasRevCol = g => !!(g.rev && !g.rev.entered);

    // Flatten the config into column definitions, one pass reused everywhere.
    const cols = [];
    set.groups.forEach(function (g) {
      g.fields.forEach(f => cols.push({ type: "field", g: g, f: f }));
      if (hasRevCol(g)) cols.push({ type: "rev", g: g });
    });

    const tot = {}; cols.forEach(c => { if (c.type === "field") tot[c.f.k] = 0; });
    const totRev = {}; set.groups.forEach(g => { if (g.rev) totRev[g.name] = 0; });
    let tAll = 0, counted = 0;

    const body = rows.map(function (r, i) {
      const p = r.v.productivity;
      const who = '<td style="' + stick + '"><b>' + (i === 0 && p ? "🥇 " : i === 1 && p ? "🥈 " : i === 2 && p ? "🥉 " : "")
        + r.v.name + '</b><div style="font-size:11px;color:var(--grey)">📍 ' + r.v.site + "</div></td>";
      if (!p) {
        // +1 for the Total $ column, which isn't in `cols`
        return "<tr>" + who + '<td colspan="' + (cols.length + 1) + '" style="color:var(--grey);text-align:center">'
          + "Awaiting team-lead entry</td></tr>";
      }
      counted++;
      tAll += r.d.total;
      set.groups.forEach(g => { if (g.rev) totRev[g.name] += r.d.byGroup(g.name); });
      const cells = cols.map(function (c) {
        if (c.type === "rev") return '<td style="' + rev + '">' +
          (p[c.g.rev.from] == null ? "–" : money(r.d.byGroup(c.g.name))) + "</td>";
        if (p[c.f.k] == null) return '<td style="color:var(--grey)">–</td>';   // not entered, not zero
        const raw = Number(p[c.f.k]);
        tot[c.f.k] += raw;
        const shown = c.f.money ? money(raw) : raw;
        const sub = c.f.pctOf
          ? ' <span style="color:var(--grey);font-size:11px">' + pct(raw, Number(p[c.f.pctOf] || 0)) + "</span>" : "";
        return "<td>" + shown + sub + "</td>";
      }).join("");
      return "<tr>" + who + cells + '<td style="' + rev + ';font-weight:700">' + (r.d.known ? money(r.d.total) : "–") + "</td></tr>";
    }).join("");

    const totalRow = counted
      ? '<tr style="border-top:2px solid var(--line);font-weight:700;background:var(--cream)">'
        + '<td style="' + stick + ';background:var(--cream)">Team total</td>'
        + cols.map(c => c.type === "rev"
            ? '<td style="' + rev + '">' + money(totRev[c.g.name]) + "</td>"
            : "<td>" + (c.f.money ? money(tot[c.f.k]) : tot[c.f.k]) + "</td>").join("")
        + '<td style="' + rev + '">' + money(tAll) + "</td></tr>"
      : "";

    // Two header rows: group spans on top, field labels underneath.
    const head1 = set.groups.map(g =>
      '<th colspan="' + (g.fields.length + (hasRevCol(g) ? 1 : 0)) + '">' + g.name + "</th>").join("");
    const head2 = cols.map(c => "<th>" + (c.type === "rev" ? "$" : c.f.label) + "</th>").join("");

    return '<div class="panel" style="overflow-x:auto"><table class="scoreboard">'
      + "<thead>"
      + '<tr><th rowspan="2" style="' + stick + '">' + set.label + " team</th>" + head1
      +   '<th rowspan="2">Total $</th></tr>'
      + "<tr>" + head2 + "</tr>"
      + "</thead><tbody>" + body + totalRow + "</tbody></table></div>";
  }

  // A board can mix verticals (the whole-team view does), and the two metric
  // sets don't share columns — so render one table per vertical present.
  function buildScoreboard(list, rates) {
    const verticals = [];
    list.forEach(v => { const t = v.vertical || "medical"; if (verticals.indexOf(t) === -1) verticals.push(t); });
    return verticals.map(function (t) {
      const rows = list.filter(v => (v.vertical || "medical") === t);
      const head = verticals.length > 1
        ? '<div class="section-h" style="margin-top:26px">' + metricSet(t).label
          + " <span>" + rows.length + " member" + (rows.length === 1 ? "" : "s") + "</span></div>"
        : "";
      return head + scoreboardFor(rows, rates, t);
    }).join("");
  }

  /* ---- client-admin board (view-only, scoped to one client) ------------- */
  // Returns each VA on the client with training volume, capabilities (from
  // completed modules), week hours + billable amount. NO pay_rate is fetched.
  async function clientBoard(clientId, periodStart) {
    const { data: vas, error: e1 } = await sb.from("users")
      // note: pay_rate NOT selected. rostered_hours is not pay data.
      .select("id,name,vertical,site,rostered_hours,role,is_operator")
      .eq("client_id", clientId).eq("active", true)
      // a VA, or a manager who holds a seat here — both bill, both show
      .or("role.eq.va,is_operator.eq.true")
      .order("site").order("name");
    if (e1) throw e1;
    if (!vas || !vas.length) return [];

    const verticals = [...new Set(vas.map(v => v.vertical))];
    const modsByVertical = {};
    for (const v of verticals) modsByVertical[v] = await modulesFor(v);

    const ids = vas.map(v => v.id);
    const [progressAll, shiftsAll, historyAll, rates] = await Promise.all([
      progressRowsForMany(ids), weekShiftsForMany(ids), productivityHistoryForMany(ids), billingRates()
    ]);

    const out = [];
    for (const va of vas) {
      const mods    = modsByVertical[va.vertical] || [];
      const rows    = progressAll.get(va.id) || new Map();
      const doneSet = new Set(rows.keys());
      // Only the shifts worked for THIS client, whatever else the person did.
      const shifts  = (shiftsAll.get(va.id) || []).filter(x => x.client_id === clientId);
      const billableHours = sumHours(shifts.filter(x => x.status === "approved"));
      const hours   = sumHoursLive(shifts);            // includes the open one
      const history = historyAll.get(va.id) || [];
      const period  = pickPeriod(history, periodStart);
      const open    = openIn(shifts);
      out.push(Object.assign(
        vaProgress(mods, doneSet, rows),
        {
          id: va.id, name: va.name, vertical: va.vertical,
          site: va.site || "Unassigned",
          hours: hours,
          billableHours: billableHours,
          rate: rates.get(va.id) || 0,
          billable: billableHours * (rates.get(va.id) || 0),
          rostered: Number(va.rostered_hours || 0),
          pace: paceFor(hours, va.rostered_hours),
          byDay: hoursByDay(shifts),
          openSince: open ? open.clock_in : null,
          lastOut: lastOutIn(shifts),
          history: history,
          productivity: period.current,
          prevProductivity: period.prev
        }
      ));
    }
    return out;
  }

  // Every period any of this client's VAs has data for, newest first.
  // Drives the period picker on the owner's page.
  async function periodsForClient(clientId) {
    const { data, error } = await sb.from("productivity")
      .select("period_label,period_start").eq("client_id", clientId)
      .order("period_start", { ascending: false, nullsFirst: false });
    if (error) return [];
    const seen = new Set(), out = [];
    (data || []).forEach(function (r) {
      const key = r.period_start || r.period_label;
      if (seen.has(key)) return;
      seen.add(key); out.push(r);
    });
    return out;
  }

  // The Cyber Safe badge. Passing the shift is not enough: a manager's live call
  // signs it off, and it lasts 365 days from that call. The SIA Dental staff
  // portal shows the same badge by the same rule (cyber.standing in ma-work).
  const CYBER_MODULE = "a5000000-0000-0000-0000-000000000002";
  function cyberSafe(rows) {
    const r = rows && rows.get(CYBER_MODULE);
    const until = r && r.verified_at ? new Date(new Date(r.verified_at).getTime() + 365 * 864e5) : null;
    return {
      icon: "🛡️", label: "Cyber Safe",
      earned: !!until && until > new Date(),
      callDue: !!r && !r.verified_at,
      until: until ? until.toLocaleDateString("en-AU", { month: "short", year: "numeric", timeZone: "Australia/Melbourne" }) : ""
    };
  }

  // Shared progress summary for a VA (used by client + team boards).
  // Splits onboarding / training / the AI track, and returns the checklist.
  function vaProgress(mods, doneSet, rows) {
    rows = rows || new Map();
    const onb = mods.filter(m => m.category === "onboarding");
    const trn = mods.filter(m => m.category === "training");
    const ai  = mods.filter(m => m.category === "ai");
    const doneMods = mods.filter(m => doneSet.has(m.id));
    return {
      modulesDone: doneMods.length, modulesTotal: mods.length,
      onbDone: onb.filter(m => doneSet.has(m.id)).length, onbTotal: onb.length,
      trnDone: trn.filter(m => doneSet.has(m.id)).length, trnTotal: trn.length,
      aiDone:  ai.filter(m => doneSet.has(m.id)).length,  aiTotal:  ai.length,
      // The AI track has its own badges — keep its labels out of the general
      // capability chips so the card doesn't turn into a wall of tags.
      // Cyber Safety is left out too: it only counts once the badge is earned.
      capabilities: [...new Set(doneMods.filter(m => m.category !== "ai" && m.id !== CYBER_MODULE)
                                        .map(m => m.capability_label))],
      badges: aiBadges(ai, doneSet, rows),
      cyber: cyberSafe(rows),
      modules: mods.map(m => {
        const r = rows.get(m.id) || null;
        return {
          id: m.id, ord: m.ord, title: m.title, icon: m.icon,
          category: m.category, tier: m.tier,
          requiresEvidence: !!m.requires_evidence,
          evidencePrompt: m.evidence_prompt,
          done: doneSet.has(m.id),
          evidenceUrl: r ? r.evidence_url : null,
          verifiedAt: r ? r.verified_at : null,
          score: r && r.score != null ? r.score : null,
          completedAt: r ? r.completed_at : null
        };
      })
    };
  }

  // The two AI certification tiers. A badge is earned only when every module
  // in the tier is complete AND the tier's practical has been verified by a
  // manager — a badge a quiz alone can mint is worth nothing to a client.
  const AI_TIERS = [
    { tier: "foundation", label: "AI Assisted", icon: "🤖" },
    { tier: "builder",    label: "AI Builder",  icon: "🛠️" }
  ];
  function aiBadges(aiMods, doneSet, rows) {
    return AI_TIERS.map(function (t) {
      const set  = aiMods.filter(m => m.tier === t.tier);
      const done = set.filter(m => doneSet.has(m.id)).length;
      const evi  = set.filter(m => m.requires_evidence);
      const verified = evi.length > 0 && evi.every(m => {
        const r = rows.get(m.id); return r && r.verified_at; });
      const submitted = evi.some(m => {
        const r = rows.get(m.id); return r && r.evidence_url && !r.verified_at; });
      return {
        tier: t.tier, label: t.label, icon: t.icon,
        done: done, total: set.length,
        earned: set.length > 0 && done === set.length && verified,
        awaitingVerification: submitted
      };
    });
  }

  // Whole-team board for admin / team_lead: every active VA across all
  // clients, with client + site + onboarding/training progress + drill-down.
  // includeDemo: owners see the seeded demo clinics; managers running the real
  // team do not, so demo people can't be mistaken for staff to follow up.
  async function teamBoard(includeDemo) {
    let q = sb.from("users")
      .select("id,name,vertical,site,client_id,rostered_hours,is_demo,role,is_operator")
      .eq("active", true).or("role.eq.va,is_operator.eq.true");
    if (!includeDemo) q = q.eq("is_demo", false);
    const { data: vas, error } = await q.order("name");
    if (error) throw error;
    if (!vas || !vas.length) return [];
    const { data: clients } = await sb.from("clients").select("id,name");
    const clientName = {};
    (clients || []).forEach(c => { clientName[c.id] = c.name; });
    const ids = vas.map(v => v.id);
    const [progressAll, shiftsAll, historyAll] = await Promise.all([
      progressRowsForMany(ids), weekShiftsForMany(ids), productivityHistoryForMany(ids)
    ]);
    const modsCache = {};
    const out = [];
    for (const va of vas) {
      if (!modsCache[va.vertical]) modsCache[va.vertical] = await modulesFor(va.vertical);
      const rows = progressAll.get(va.id) || new Map();
      const shifts = shiftsAll.get(va.id) || [];
      const hours = sumHoursLive(shifts);
      const hist = historyAll.get(va.id) || [];
      const prod = hist.length ? hist[0] : null;
      // full history so the entry form can load whichever week is selected
      out.push(Object.assign(
        vaProgress(modsCache[va.vertical], new Set(rows.keys()), rows),
        {
          id: va.id, name: va.name, vertical: va.vertical,
          site: va.site || "Unassigned",
          client: clientName[va.client_id] || "—",
          client_id: va.client_id,
          is_demo: !!va.is_demo,
          role: va.role, is_operator: !!va.is_operator,
          rostered: Number(va.rostered_hours || 0),
          hours: hours,
          pace: paceFor(hours, va.rostered_hours),
          history: hist,
          productivity: prod
        }
      ));
    }
    return out;
  }

  /* ---- roster (the visual Mon–Fri roster) -------------------------------- */
  const DAY_NAMES = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];

  // "09:00" / "09:00:00" -> 9.0. Anything unparseable is 0, never NaN — a bad
  // time must not poison a whole week's rostered total.
  function timeToHours(t) {
    if (!t) return 0;
    const p = String(t).split(":");
    const h = Number(p[0]), m = Number(p[1] || 0);
    if (isNaN(h) || isNaN(m)) return 0;
    return h + m / 60;
  }
  function shiftLength(s) {
    return Math.max(0, timeToHours(s.end_time) - timeToHours(s.start_time));
  }
  // 9.5 -> "9:30am". The roster card label.
  function fmtTime(t) {
    const h24 = Math.floor(timeToHours(t));
    const m = Math.round((timeToHours(t) - h24) * 60);
    const ap = h24 >= 12 ? "pm" : "am";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return h12 + (m ? ":" + String(m).padStart(2, "0") : "") + ap;
  }

  // Roster shifts for a set of members, as Map(va_id -> shifts[]) sorted by
  // day then start. One query, not one per person.
  async function rosterForMany(vaIds) {
    const out = new Map();
    (vaIds || []).forEach(id => out.set(id, []));
    if (!vaIds || !vaIds.length) return out;
    const { data, error } = await sb.from("roster_shifts")
      .select("*").in("va_id", vaIds)
      .order("weekday").order("start_time");
    if (error) throw error;
    (data || []).forEach(r => { if (out.has(r.va_id)) out.get(r.va_id).push(r); });
    return out;
  }

  // Replace one member's whole roster, then push the weekly total back onto
  // users.rostered_hours. The total is DERIVED — nobody types it twice, so the
  // client card and the roster grid can never disagree.
  async function saveRoster(vaId, shifts) {
    const list = shifts || [];
    // Reject, never silently drop. A dropped 22:00–06:00 shift used to vanish
    // with a success message and no explanation.
    for (const sh of list) {
      if (sh.weekday == null || sh.weekday < 0 || sh.weekday > 6) {
        throw new Error("That shift has no valid day.");
      }
      if (!sh.start_time || !sh.end_time) throw new Error("A shift needs a start and a finish.");
      if (timeToHours(sh.end_time) <= timeToHours(sh.start_time)) {
        throw new Error("Finish has to be later than start (overnight shifts aren't supported).");
      }
    }
    // Two shifts on one day must not overlap — that is how a day silently
    // becomes 16 hours and lifts the approvals ceiling with it.
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.weekday !== b.weekday) continue;
        if (timeToHours(a.start_time) < timeToHours(b.end_time) &&
            timeToHours(b.start_time) < timeToHours(a.end_time)) {
          throw new Error("Two shifts on " + DAY_NAMES[a.weekday] + " overlap.");
        }
      }
    }
    // Delete + insert + the rostered_hours write happen together inside the
    // database (migration 16), so a failure can't leave a half-saved roster.
    let data;
    try {
      data = await call("save_roster_s", {
        p_va_id: vaId,
        p_shifts: list.map(sh => ({
          weekday: sh.weekday, start_time: sh.start_time, end_time: sh.end_time
        }))
      });
    } catch (e) { throw new Error(e.message || "Could not save that roster."); }
    return Number(data || 0);
  }

  // Rostered hours per weekday for one member — 0=Mon … 6=Sun. Lets the client
  // coverage strip show actual against planned instead of actual alone.
  function rosterByDay(shifts) {
    const out = [0,0,0,0,0,0,0];
    (shifts || []).forEach(s => { out[s.weekday] += shiftLength(s); });
    return out;
  }

  /* ---- approvals -------------------------------------------------------- */
  // Everyone whose timesheets this manager signs off. A manager who also works
  // a seat points at herself, so she comes back in her own list.
  async function teamForManager(managerId) {
    const { data, error } = await sb.from("users")
      .select("id,name,site,vertical,client_id,rostered_hours,is_operator,role")
      .eq("manager_id", managerId).eq("active", true)
      .order("name");
    if (error) throw error;
    return data || [];
  }

  // Shifts for a set of members over an arbitrary date range (approvals screen
  // and the pay-cycle export both need this; weekShiftsForMany is week-only).
  async function shiftsInRange(vaIds, startIso, endIso) {
    const out = new Map();
    (vaIds || []).forEach(id => out.set(id, []));
    if (!vaIds || !vaIds.length) return out;
    const { data, error } = await sb.from("timesheets")
      .select("*").in("va_id", vaIds).neq("status", "dismissed")
      .gte("clock_in", startIso).lt("clock_in", endIso)
      .order("clock_in");
    if (error) throw error;
    (data || []).forEach(r => { if (out.has(r.va_id)) out.get(r.va_id).push(r); });
    return out;
  }

  // Approve / un-approve one shift. An OPEN shift can never be approved —
  // there is no finish time to approve, and billing runs off closed shifts.
  async function approveShift(shiftId, managerId) {
    // The open-shift check and the approver stamp both happen in the database.
    await call("approve_shift", { p_shift_id: shiftId, p_ok: true });
  }
  async function unapproveShift(shiftId) {
    await call("approve_shift", { p_shift_id: shiftId, p_ok: false });
  }

  // Correct a shift's times — the forgotten clock-out. Stamps who changed it
  // and when, and drops the shift back to pending: an edited shift has to be
  // approved again, so a correction can never slip through already signed off.
  async function editShift(shiftId, clockInIso, clockOutIso, clientId, note) {
    if (!clockInIso) throw new Error("A shift needs a start time.");
    if (clockOutIso && new Date(clockOutIso) <= new Date(clockInIso)) {
      throw new Error("Clock out has to be after clock in.");
    }
    if (clockOutIso && hoursBetween(clockInIso, clockOutIso) > 16) {
      throw new Error("That shift is over 16 hours — check the date on the times.");
    }
    if (String(note || "").trim().length < 5) throw new Error("Say why you are changing it.");
    await call("edit_shift", {
      p_shift_id: shiftId, p_clock_in: clockInIso,
      p_clock_out: clockOutIso || null, p_note: note, p_client_id: clientId || null
    });
  }
  // A clock record that was never real work. Kept on file, stops counting.
  async function dismissShift(shiftId, reason) {
    await call("dismiss_shift", { p_shift_id: shiftId, p_reason: reason });
  }
  // Rostered days nobody clocked but that were agreed (standby, paid notice).
  // Returns how many days were added.
  async function addAgreedHours(a) {
    return Number(await call("add_agreed_hours", {
      p_va_id: a.vaId, p_from: a.from, p_to: a.to, p_client_id: a.clientId || null, p_reason: a.reason
    }) || 0);
  }
  // Every finished shift still waiting for a signature, any week, oldest first.
  async function waitingShifts() {
    const { data: people, error: e1 } = await sb.from("users")
      .select("id,name,manager_id").eq("is_demo", false);
    if (e1) throw e1;
    const who = new Map((people || []).map(p => [p.id, p]));
    const { data, error } = await sb.from("timesheets")
      .select("id,va_id,clock_in,clock_out").eq("status", "pending")
      .not("clock_out", "is", null).order("clock_in").limit(1000);
    if (error) throw error;
    return (data || []).filter(x => who.has(x.va_id))
      .map(x => Object.assign(x, { name: who.get(x.va_id).name, manager_id: who.get(x.va_id).manager_id }));
  }

  /* ---- authorisation for hours above the roster ------------------------- */
  // Extra hours are the CLIENT's call, not the manager's. Shane can't approve a
  // week that runs over roster until Rad's or Nikki's message is on the record.
  async function authorisationsFor(vaIds, weekStartDate) {
    const out = new Map();
    (vaIds || []).forEach(id => out.set(id, []));
    if (!vaIds || !vaIds.length) return out;
    // Everything but the screenshot — that's a few hundred KB each, fetched
    // only when someone opens it (authorisationScreenshot).
    const { data, error } = await sb.from("hours_authorisations")
      .select("id,va_id,week_start,extra_hours,authorised_by,reason,evidence,recorded_by,created_at")
      .in("va_id", vaIds).eq("week_start", weekStartDate)
      .order("created_at");
    if (error) throw error;
    (data || []).forEach(r => { if (out.has(r.va_id)) out.get(r.va_id).push(r); });
    return out;
  }
  async function authorisationScreenshot(id) {
    const { data, error } = await sb.from("hours_authorisations")
      .select("screenshot").eq("id", id).single();
    if (error) throw error;
    return data && data.screenshot;
  }
  // The proof is a screenshot of the practice manager approving the hours, plus
  // the reason. Shrunk to a JPEG in the browser so a phone screenshot doesn't
  // land in the database at 4 MB.
  function compressScreenshot(file, maxSide = 1400, quality = 0.8) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//.test(file.type)) {
        return reject(new Error("That isn't an image. Attach a screenshot."));
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () {
        const k = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", quality));
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Couldn't read that image. Try a PNG or JPG screenshot."));
      };
      img.src = url;
    });
  }
  async function recordAuthorisation(a) {
    const reason = (a.reason || "").trim();
    const by = (a.authorisedBy || "").trim();
    const extra = Number(a.extraHours);
    if (!by) throw new Error("Say which practice manager approved it.");
    if (!a.screenshot) throw new Error("Attach the screenshot of the practice manager approving the hours.");
    if (reason.length < 10) throw new Error("Give the reason for the extra hours.");
    if (!(extra > 0)) throw new Error("Extra hours must be more than zero.");
    await call("record_authorisation", {
      p_va_id: a.vaId, p_week_start: a.weekStart, p_extra_hours: extra,
      p_authorised_by: by, p_reason: reason, p_screenshot: a.screenshot,
      p_evidence: (a.evidence || "").trim() || null
    });
  }
  // Hours this week that are covered: the roster, plus anything the client has
  // authorised on top of it.
  function authorisedCeiling(rostered, auths) {
    return Number(rostered || 0)
      + (auths || []).reduce((t, a) => t + Number(a.extra_hours || 0), 0);
  }

  /* ---- pay-cycle export -------------------------------------------------- */
  // One row per person PER CLIENT for a date range, from the client on each shift
  // (a manager can work for two in one week). Someone who has since left still
  // shows if they worked in the period. Approved hours are split into what is
  // still to invoice and what is already locked on an invoice.
  async function payCycle(startDate, endDate) {
    const [{ data: people, error }, rates] = await Promise.all([
      sb.from("users").select("id,name,site,role,is_operator,client_id,active").eq("is_demo", false)
        .order("site").order("name"),
      billingRates()
    ]);
    if (error) throw error;
    const shiftsAll = await shiftsInRange((people || []).map(p => p.id),
      melbMidnight(startDate).toISOString(), melbMidnight(addDays(endDate, 1)).toISOString());

    const r2 = n => Math.round(n * 100) / 100;
    const hrs = list => r2(list.reduce((t, s) => t + hoursBetween(s.clock_in, s.clock_out), 0));
    const rows = [];
    (people || []).forEach(function (p) {
      const shifts = shiftsAll.get(p.id) || [];
      const onSeat = p.active && (p.role === "va" || p.is_operator);
      if (!shifts.length && !onSeat) return;
      const forClients = [...new Set(shifts.map(x => x.client_id || null))];
      if (!forClients.length) forClients.push(p.client_id || null);
      forClients.forEach(function (cid) {
        const mine     = shifts.filter(x => (x.client_id || null) === cid);
        const closed   = mine.filter(x => x.clock_out);
        const approved = closed.filter(x => x.status === "approved");
        const rate     = rates.get(p.id) || 0;
        const h        = hrs(approved.filter(x => !x.invoice_id));
        rows.push({
          id: p.id, name: p.name, site: p.site || "Unassigned", client_id: cid, rate: rate,
          approvedHours: h, amount: r2(h * rate),
          invoicedHours: hrs(approved.filter(x => x.invoice_id)),
          agreedHours: hrs(approved.filter(x => x.kind === "standby")),
          pendingHours: hrs(closed.filter(x => x.status !== "approved")),
          openShifts: mine.length - closed.length
        });
      });
    });
    return { rows: rows, shifts: shiftsAll };
  }

  // Fix the hours and rates onto an invoice number. Nothing on it can change
  // after this unless an owner unlocks it, with a reason.
  async function lockInvoice(a) {
    return await call("lock_invoice", {
      p_client_id: a.clientId || null, p_site: a.site || null, p_from: a.from, p_to: a.to,
      p_number: a.number, p_expected_hours: a.hours
    });
  }
  async function voidInvoice(id, reason) {
    await call("void_invoice", { p_invoice_id: id, p_reason: reason });
  }
  async function listInvoices() {
    const { data, error } = await sb.from("invoices").select("*")
      .is("voided_at", null).order("created_at", { ascending: false }).limit(60);
    if (error) throw error;
    return data || [];
  }
  // The lines on a locked invoice, at the rate that was charged.
  async function invoiceRows(inv) {
    const { data, error } = await sb.from("timesheets")
      .select("va_id,clock_in,clock_out,billed_rate").eq("invoice_id", inv.id);
    if (error) throw error;
    const ids = [...new Set((data || []).map(x => x.va_id))];
    const { data: people, error: e2 } = await sb.from("users").select("id,name,site").in("id", ids)
      .order("site").order("name");
    if (e2) throw e2;
    return (people || []).map(function (p) {
      const mine = data.filter(x => x.va_id === p.id);
      const h = Math.round(mine.reduce((t, x) => t + hoursBetween(x.clock_in, x.clock_out), 0) * 100) / 100;
      const rate = Number(mine[0].billed_rate || 0);
      return { id: p.id, name: p.name, site: p.site || "Unassigned", rate: rate,
               approvedHours: h, amount: Math.round(h * rate * 100) / 100 };
    });
  }

  // CSV escaping: quote anything with a comma, quote or newline, and double up
  // inner quotes. A VA note pasted with a comma must not shift every column.
  function csvCell(v) {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(rows) {
    return rows.map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  }

  // Xero "Sales Invoices" import. Every line repeats ContactName and
  // InvoiceNumber — that is how Xero groups lines onto ONE invoice, which is
  // what we want: SIA Medical gets a single invoice with a line per person.
  const XERO_HEADER = [
    "*ContactName","EmailAddress","POAddressLine1","POAddressLine2","POAddressLine3",
    "POAddressLine4","POCity","PORegion","POPostalCode","POCountry","*InvoiceNumber",
    "Reference","*InvoiceDate","*DueDate","InventoryItemCode","*Description","*Quantity",
    "*UnitAmount","Discount","*AccountCode","*TaxType","TrackingName1","TrackingOption1",
    "TrackingName2","TrackingOption2","Currency","BrandingTheme"
  ];
  // dd/mm/yyyy — Xero AU's import date format.
  function auDate(d) {
    const x = d instanceof Date ? d : new Date(d + "T00:00:00");
    return String(x.getDate()).padStart(2,"0") + "/" +
           String(x.getMonth()+1).padStart(2,"0") + "/" + x.getFullYear();
  }
  function xeroInvoiceCsv(rows, opt) {
    const o = opt || {};
    const billable = rows.filter(r => r.approvedHours > 0);
    const out = [XERO_HEADER];
    billable.forEach(function (r) {
      out.push([
        o.contactName || "SIA Medical", o.email || "", "", "", "", "", "", "", "", "",
        o.invoiceNumber || "", o.reference || "",
        auDate(o.invoiceDate), auDate(o.dueDate),
        "",
        r.name + " — " + r.site + " — VA services " + o.periodLabel +
          " (" + r.approvedHours.toFixed(2) + " h @ $" + r.rate.toFixed(2) + "/h)",
        r.approvedHours.toFixed(2), r.rate.toFixed(2), "",
        o.accountCode || "200", o.taxType || "GST on Income",
        "", "", "", "", o.currency || "AUD", ""
      ]);
    });
    return toCsv(out);
  }
  // The contractor payout side — matches hours_<paydate>.csv in ericka-bpo/payroll,
  // which build_wise_batch.py reads.
  function payoutCsv(rows) {
    // One line per person, whoever the work was for and whether or not it has
    // been invoiced yet: approved hours are what the team is paid on.
    const by = new Map();
    rows.forEach(r => by.set(r.name, (by.get(r.name) || 0) + r.approvedHours + (r.invoicedHours || 0)));
    const out = [["va_name","hours","adjustment","note"]];
    by.forEach((h, name) => { if (h > 0) out.push([name, h.toFixed(2), "0", ""]); });
    return toCsv(out);
  }
  // A full audit line per shift, so a disputed invoice can be walked back to
  // the individual clock records that built it.
  function detailCsv(rows, shiftsByVa, clientNames) {
    const out = [["va_name","site","client","date","clock_in","clock_out","hours","status","type","edited","note"]];
    const seen = new Set();
    rows.forEach(function (r) {
      if (seen.has(r.id)) return;                    // one row per client, shifts listed once
      seen.add(r.id);
      (shiftsByVa.get(r.id) || []).filter(s => s.clock_out).forEach(function (s) {
        const d = new Date(s.clock_in);
        out.push([
          r.name, r.site, (clientNames && clientNames.get(s.client_id)) || "No client", auDate(d),
          new Date(s.clock_in).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}),
          new Date(s.clock_out).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}),
          hoursBetween(s.clock_in, s.clock_out).toFixed(2),
          s.invoice_id ? "invoiced" : (s.status || "pending"), s.kind === "standby" ? "agreed hours" : "clocked",
          s.edited_at ? "yes" : "", s.note || ""
        ]);
      });
    });
    return toCsv(out);
  }
  // Hand the browser a file. Not an <a download> on a data: URI — a blob URL
  // is what survives Safari on his phone.
  function downloadCsv(filename, text) {
    const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ---- admin aggregate (all VAs) ---------------------------------------- */
  async function adminStats() {
    const { data: vas } = await sb.from("users")
      .select("id,vertical").eq("active", true)
      .or("role.eq.va,is_operator.eq.true")
      .eq("is_demo", false);        // demo clinics never inflate the real stats
    let totalHours = 0, totalDone = 0, totalMods = 0;
    const modsCache = {};
    const ids = (vas || []).map(v => v.id);
    const [progressAll, shiftsAll] = await Promise.all([
      progressRowsForMany(ids), weekShiftsForMany(ids)
    ]);
    for (const va of (vas || [])) {
      if (!modsCache[va.vertical]) modsCache[va.vertical] = await modulesFor(va.vertical);
      const mods = modsCache[va.vertical];
      const done = progressAll.get(va.id) || new Map();
      totalMods += mods.length;
      totalDone += mods.filter(m => done.has(m.id)).length;
      totalHours += sumHours(shiftsAll.get(va.id) || []);
    }
    return {
      activeVAs: (vas || []).length,
      weekHours: totalHours,
      trainingPct: totalMods ? Math.round((totalDone / totalMods) * 100) : 0
    };
  }

  /* ---- admin: member management (admin + Ericka manager) ---------------- */
  // Everyone with a login, for the admin page. Never selects pay_rate —
  // managers must not see pay economics. Newest first.
  async function listMembers(includeDemo) {
    let q = sb.from("users")
      .select("id,name,role,site,vertical,active,created_at,rostered_hours,is_demo,is_operator,manager_id,client_id,pin_temp");
    if (!includeDemo) q = q.eq("is_demo", false);   // demo clinics are owner-only
    const { data, error } = await q
      .order("active", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) throw error;
    return data || [];
  }

  // Onboard a new remote team member. Managers create VAs at rate 0 (pay
  // economics stay with the owner); admin may pass billable/pay explicitly.
  async function createMember(m) {
    const row = {
      name: (m.name || "").trim(),
      pin: String(m.pin || "").trim(),
      role: m.role || "va",
      // explicit null = General VA (no client); undefined = default to SIA Medical
      client_id: (m.clientId === undefined ? SIA_MEDICAL_CLIENT_ID : m.clientId),
      vertical: m.vertical || "medical",
      site: m.site || null,
      billable_rate: m.billable_rate || 0,
      pay_rate: m.pay_rate || 0,
      rostered_hours: m.rostered_hours || 0,
      active: true
    };
    if (!row.name)            throw new Error("Name is required.");
    if (!/^\d{4,6}$/.test(row.pin)) throw new Error("PIN must be 4–6 digits.");
    const data = await call("create_member", { p_m: row });
    return Array.isArray(data) ? data[0] : data;
  }

  // Reassign clinic / activate-deactivate a member.
  async function updateMember(userId, fields) {
    const patch = {};
    if ("site"   in fields) patch.site   = fields.site || null;
    if ("active" in fields) patch.active = !!fields.active;
    // Who signs off this person's timesheets. null = nobody yet — the admin
    // home banner and the admin view of Approvals both call that out, because
    // an unassigned member's hours would otherwise never reach an invoice.
    if ("manager_id" in fields) patch.manager_id = fields.manager_id || null;
    if ("is_operator" in fields) patch.is_operator = !!fields.is_operator;
    if ("client_id" in fields) patch.client_id = fields.client_id || null;
    if ("billable_rate" in fields) {                 // owners only, checked in the database
      const r = Number(fields.billable_rate);
      if (fields.billable_rate === "" || isNaN(r) || r < 0) throw new Error("Enter a rate in dollars an hour.");
      patch.billable_rate = r;
    }
    await call("update_member", { p_user_id: userId, p_f: patch });
  }

  // A random PIN to hand over once. The database makes the person replace it.
  function oneTimePin() {
    const a = new Uint32Array(1);
    let p;
    do { crypto.getRandomValues(a); p = String(100000 + a[0] % 900000); } while (/^(\d)\1+$/.test(p));
    return p;
  }

  // Reset any member's PIN (admin/manager), or your own ("Change my PIN").
  async function resetPin(userId, newPin) {
    const pin = String(newPin || "").trim();
    if (!/^\d{4,6}$/.test(pin)) throw new Error("PIN must be 4–6 digits.");
    if (pin === "1234") throw new Error("Pick a PIN other than 1234.");
    await call("reset_pin", { p_user_id: userId, p_pin: pin });
    // Changing your own PIN clears the "choose your own PIN" gate.
    const s = session();
    if (s && s.id === userId && s.must_change_pin) { s.must_change_pin = false; setSession(s); }
  }
  const changeMyPin = resetPin;   // same operation, scoped to the caller's id

  /* ---- expose ----------------------------------------------------------- */
  window.ericka = {
    CLINICS, GENERAL_VA, SIA_MEDICAL_CLIENT_ID, ERICKA_CLIENT_ID, isGeneralVA,
    friendly, realClients, billingRates, oneTimePin, melbMidnight, ymd, addDays,
    mountClock, finishForgotten, toLocalInput, whenText,
    dismissShift, addAgreedHours, waitingShifts,
    lockInvoice, voidInvoice, listInvoices, invoiceRows,
    listMembers, createMember, updateMember, resetPin, changeMyPin,
    call, session, setSession, logout, requireRole, homeFor, login,
    weekStart, mondayOf, weekLabelFor, hoursBetween, weekProgress, paceFor,
    openShift, clockIn, clockOut, weekShifts, weekShiftsForMany, sumHours, sumHoursLive,
    shiftHours, isLiveShift, isSafeUrl,
    hoursByDay, openIn, lastOutIn,
    modulesFor, moduleWithSections, progressFor, progressRowsFor, progressRowsForMany,
    completeModule, quizFor, submitEvidence, verifyEvidence, AI_TIERS, cyberSafe,
    cheatsheetForSite, siteHasCheatsheet, revealCheatsheetNav,
    clientBoard, teamBoard, adminStats, periodsForClient,
    productivityFor, productivityHistory, productivityHistoryForMany,
    pickPeriod, saveProductivity, PROD_FIELDS,
    METRIC_SETS, metricSet, RATE_KEYS, RATE_DEFAULTS,
    perfRates, savePerfRates, perfDerived, buildScoreboard,
    answerRate, bookedTotal, trend, trendChip,
    DAY_NAMES, timeToHours, shiftLength, fmtTime, rosterForMany, saveRoster, rosterByDay,
    teamForManager, shiftsInRange, approveShift, unapproveShift, editShift,
    authorisationsFor, recordAuthorisation, authorisedCeiling,
    authorisationScreenshot, compressScreenshot,
    payCycle, xeroInvoiceCsv, payoutCsv, detailCsv, downloadCsv, toCsv, auDate,
    isOperator, canApprove,
    // small helper: bail out gracefully if keys aren't set yet
    ready() {
      if (!window.ERICKA_CONFIGURED) {
        document.body.innerHTML =
          '<div style="font-family:Inter,sans-serif;max-width:520px;margin:16vh auto;padding:32px;' +
          'text-align:center;color:#241b33"><h2 style="font-family:Georgia,serif">Almost there</h2>' +
          '<p style="color:#6a6076;line-height:1.6">Supabase keys aren\'t set yet. Paste your Project URL ' +
          'and anon key into <b>config.js</b>, then reload.</p></div>';
        return false;
      }
      return true;
    }
  };
})();
