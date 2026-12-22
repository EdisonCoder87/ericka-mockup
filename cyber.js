/* Cyber Safety. The same file runs on both portals (ericka-mockup/cyber.js is a copy).
   Cyber.mount(element, { api(action, data) -> Promise, voice(text, gender) -> Promise<audio url> (optional) })
   There are no answers in here and none arrive until the person has given theirs. */
(function () {
  "use strict";
  const esc = t => String(t == null ? "" : t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const initials = n => String(n).replace(/[^A-Za-z ]/g, "").split(" ").filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";
  const day = t => new Date(t).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "Australia/Melbourne" });
  const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  const grade = o => o.f ? ["bad", "Breach"] : o.p >= .9 ? ["good", "Good call"] : o.p >= .3 ? ["", "Safe, not the best"] : ["bad", "Missed"];

  window.Cyber = { mount(root, host) {
    root.classList.add("cy");
    let home = null, run = null, clock = null, audio = null;
    const $ = s => root.querySelector(s), $$ = s => Array.from(root.querySelectorAll(s));
    const go = h => { if (location.hash.slice(1) === h) route(); else location.hash = h; };
    const draw = html => { root.innerHTML = html; window.scrollTo(0, 0); };
    const api = async (action, data) => { const r = await host.api(action, data || {}); if (r && r.error) throw Object.assign(new Error(r.error), r); return r; };
    const oops = e => /fetch|network|load failed/i.test(e.message) ? "No connection. Check your internet and try again." : e.message;

    /* ── front page ── */
    async function front() {
      home = await api("home");
      const done = home.lessons.filter(l => home.done.includes(l.practice)).length, all = home.lessons.length;
      const next = home.lessons.find(l => !home.done.includes(l.practice));
      const mins = Math.ceil(home.wait / 60);
      const shift = home.passed ? `<div class="cy-card won"><h3>Passed with ${home.best}%</h3><p>You can run it again any time. It is a different day each time, and your pass stays.</p><button class="btn-quiet" data-go="shift">Run another shift</button></div>`
        : home.wait && !home.running ? `<div class="cy-card"><h3>Ready again in ${mins} minute${mins === 1 ? "" : "s"}</h3><p>Use the time to look over the lessons you missed. The next shift will have different scams.</p></div>`
        : home.ready ? `<div class="cy-card next"><h3>${home.running ? "Your shift is still running" : "You are ready"}</h3><p>${home.slots} things will happen to you in one work day. Some are scams. Some are real, and need your help. Set aside 20 quiet minutes.</p>
            <ul class="quiet"><li>Each one has a timer, and no hints.</li><li>Do it alone, without AI. A scammer on the phone won't wait while you ask it.</li><li>Stay on this page. Leaving it is recorded, and the third time ends the shift.</li><li>You need 80%, with no breach. One leaked code or password is a breach.</li></ul>
            <button class="btn-go wide" data-go="shift">${home.running ? "Carry on" : "Start my shift"}</button></div>`
        : `<div class="cy-card"><h3>Opens after the lessons</h3><p>A simulated work day with ${home.slots} things to deal with. Some are scams and some are real.</p></div>`;
      const live = home.signed ? `<div class="cy-card won"><h3>Signed off by ${esc(home.signed)}</h3><p>You are done. Thank you for keeping our patients safe.</p></div>`
        : `<div class="cy-card"><h3>${home.passed ? "Your manager will call you" : "After you pass the shift"}</h3><p>A manager rings you and plays a scammer for five minutes, without telling you which kind. Handle it the way you have learned, and they sign you off.</p></div>`;
      draw(`<div class="cy-top"><h1>Cyber Safety</h1><p>Criminals are ringing and emailing people in jobs like yours, right now. Here is how to stop them.</p>
          <div class="cy-rule"><div><b>Stop</b>Being rushed is a sign.</div><div><b>Check</b>Money, codes, access or patients?</div><div><b>Call</b>Use the number you already have.</div></div></div>
        ${home.manages ? `<p style="margin-top:18px"><button class="btn-quiet" data-go="team">See the team and do live calls</button></p>` : ""}
        <div class="cy-part"><div class="head"><h2>1. Learn and practise</h2><span class="quiet">${done} of ${all} done</span></div><div class="cy-list">
          ${home.lessons.map(l => { const d = home.done.includes(l.practice); return `<button class="cy-row ${d ? "done" : ""}" data-go="${l.id}"><span class="ic" aria-hidden="true">${l.icon}</span><span class="t">${esc(l.title)}</span><span class="s">${d ? "✓ Done" : l === next ? "Start" : ""}</span></button>`; }).join("")}</div></div>
        <div class="cy-part"><div class="head"><h2>2. The Shift</h2></div>${shift}</div>
        <div class="cy-part"><div class="head"><h2>3. The live call</h2></div>${live}</div>
        <div class="cy-part"><div class="head"><h2>Our rules, any day</h2></div><div class="cy-list">${home.rules.map(r => `<div class="cy-keep"><b>${esc(r[0])}</b>${esc(r[1])}</div>`).join("")}</div></div>
        <div class="cy-part"><p class="quiet">Checked against current Australian alerts on ${esc(home.updated)}. Where the stories come from:</p><ul class="src">${home.sources.map(s => `<li><a href="${esc(s[1])}" target="_blank" rel="noopener noreferrer">${esc(s[0])}</a></li>`).join("")}</ul></div>`);
    }

    /* ── lesson ── */
    async function lesson(id) {
      home = home || await api("home");
      const l = home.lessons.find(x => x.id === id);
      if (!l) return go("");
      const items = list => { const nums = list.every(x => /^\d\. /.test(x)), tag = nums ? "ol" : "ul";
        return `<${tag}>${list.map(x => `<li>${esc(nums ? x.slice(3) : x).replace(/^(STOP|CHECK|CALL)\./, "<b>$1.</b>")}</li>`).join("")}</${tag}>`; };
      draw(`<button class="back" data-go="">← Cyber Safety</button><article class="cy-lesson"><div class="quiet">Lesson ${home.lessons.indexOf(l) + 1} of ${home.lessons.length}</div><h1>${esc(l.title)}</h1>
        ${l.blocks.map(b => b.note ? `<div class="cy-note">${esc(b.note)}</div>` : `<section>${b.h ? `<h2>${esc(b.h)}</h2>` : ""}${b.p ? `<p>${esc(b.p)}</p>` : ""}${b.list ? items(b.list) : ""}${(b.stories || []).map(s => `<div class="cy-story"><b>${esc(s[0])}</b>${esc(s[1])}</div>`).join("")}</section>`).join("")}
        <div class="cy-try"><h2>Now try it</h2><p>One situation. No timer, and you see how you went straight away.</p><button class="btn-go" data-go="${l.practice}">Start practice</button></div></article>`);
    }

    /* ── simulator ── */
    async function start(what) {
      home = home || await api("home");
      const r = await api("start", { what });
      run = { id: r.id, what, shift: what === "shift", left: r.left, n: 0 };
      show(r.step);
    }

    const views = {
      call: v => `<div class="cy-call"><div class="cy-ava">${esc(initials(v.who))}</div><div class="caller">${esc(v.who)}</div><div class="num">${esc(v.app)} · ${esc(v.number)}</div>
        <div class="ctl"><button class="pick" data-answer>${run.talking ? "Listen again" : "Answer the call"}</button><button class="words" data-words>Show the words</button></div><p class="said" hidden>${esc(v.line)}</p></div>`,
      chat: v => `<div class="cy-dev"><div class="bar"><span class="cy-ava">${esc(initials(v.name))}</span><span><b>${esc(v.name)}</b>${esc(v.app)} · ${esc(v.sub)}</span></div>
        <div class="cy-chat ${v.app === "WhatsApp" ? "" : "plain"}">${v.msgs.map(m => `<div class="${m[1] ? "me" : ""}">${esc(m[0])}</div>`).join("")}</div></div>`,
      web: v => { const p = v.page; return `<div class="cy-dev"><div class="bar"><span aria-hidden="true">🔒</span><span class="cy-url">${esc(v.url)}</span></div><div class="cy-page ${p.kind}"><h3>${esc(p.title)}</h3>${p.lines.map(x => `<p>${esc(x)}</p>`).join("")}
        ${p.kind === "login" ? `<div class="box">Email</div><div class="box">Password</div>` : ""}${p.kind === "pictures" ? `<div class="pics" aria-hidden="true">${"🚲 🌳 🚌 🏠 🚲 🚦 🌳 🚗 🚲".split(" ").map(x => `<span>${x}</span>`).join("")}</div>` : ""}<span class="fake" aria-hidden="true">${esc(p.button)}</span></div></div>`; },
      prompt: v => `${v.screen ? `<div class="cy-pc">🖥️ ${esc(v.screen)}</div>` : ""}<div class="cy-push"><p>📱 Your phone · ${esc(v.app)}</p><h3>${esc(v.title)}</h3>${v.lines.map(x => `<p>${esc(x)}</p>`).join("")}</div>`,
      note: v => `<div class="cy-card"><h3>${esc(v.title)}</h3>${v.lines.map(x => `<p style="margin-top:8px">${esc(x)}</p>`).join("")}</div>`,
      bill: v => `<div class="cy-dev"><table><thead><tr><th scope="col">${esc(v.title)}</th><th scope="col">Last one we paid</th><th scope="col">New invoice</th></tr></thead><tbody>${v.rows.map(r => `<tr><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td><button class="cell" data-mark="${r[0]}" aria-pressed="false">${esc(r[3])}</button></td></tr>`).join("")}</tbody></table></div>`,
      signs: v => `<div class="cy-dev"><div class="cy-read"><button class="part" data-mark="addr" aria-pressed="false"><b>${esc(v.name)}</b><br>${esc(v.addr)}</button>${v.parts.map(p => `<button class="part" data-mark="${p[0]}" aria-pressed="false">${p[1] === "btn" ? `<b>[ ${esc(p[2])} ]</b><br><span class="quiet">goes to ${esc(p[3])}</span>` : p[1] === "file" ? `📎 ${esc(p[2])}` : esc(p[2])}</button>`).join("")}</div></div>`,
      inbox: () => ""
    };

    function show(st) {
      stopClock(); hush();
      run.step = st; run.n++;
      if (st.intro) run.talking = false;            // a new call has to be answered
      const v = st.view, sel = run.sel = st.ui === "inbox" ? {} : st.ui === "choice" ? null : [];
      const opts = st.opts.map(o => ({ o, k: Math.random() })).sort((a, b) => a.k - b.k).map(x => x.o);
      draw(`<div class="cy-sim"><div class="cy-strip"><span>Simulation. Not real.</span><span>${run.shift ? `${st.clock} · ${st.index} of ${st.total}` : "Practice"}</span></div>
        ${run.shift ? `<div class="cy-time" role="timer" aria-label="Time left"><i></i></div>` : `<div style="height:14px"></div>`}
        ${st.intro ? `<p class="cy-intro">${esc(st.intro.replace(/^Practice\. /, ""))}</p>` : ""}
        ${st.ask && st.ui !== "pick" ? `<p class="cy-ask">${esc(st.ask)}</p>` : ""}
        <div class="cy-stage">${views[v.type](v)}</div>
        ${st.ui === "pick" || st.ui === "choice" ? `<p class="cy-ask">${esc(st.ask || "What do you do?")}</p>` : ""}
        <div class="cy-opts">${st.ui === "choice" || st.ui === "pick" ? opts.map(o => `<button class="cy-opt" data-opt="${o.id}" aria-pressed="false">${esc(o.t)}</button>`).join("") : ""}</div>
        <p class="cy-err" role="alert"></p>
        <button class="btn-go wide" data-send disabled>${st.none ? "Nothing wrong" : st.ui === "inbox" ? "Finish the inbox" : st.ui === "choice" ? "Do this" : "That's my answer"}</button>
        ${run.shift ? "" : `<p style="margin-top:14px"><button class="back" data-go="${esc((home.lessons.find(l => l.practice === run.what) || {}).id || "")}">Leave practice</button></p>`}</div>`);
      const send = $("[data-send]");
      const ready = () => { send.disabled = !(st.ui === "choice" ? run.sel : st.ui === "pick" ? run.sel.length === 3 : st.ui === "inbox" ? Object.keys(run.sel).length === v.mails.length : st.none || run.sel.length);
        if (st.none) send.textContent = run.sel.length ? "These worry me" : "Nothing wrong"; };
      run.ready = () => !send.disabled;
      ready();
      send.onclick = () => submit(run.sel);
      $$("[data-opt]").forEach(b => b.onclick = () => {
        if (st.ui === "choice") { run.sel = b.dataset.opt; $$("[data-opt]").forEach(x => x.setAttribute("aria-pressed", x === b)); }
        else toggle(b, b.dataset.opt, 3);
        ready();
      });
      $$("[data-mark]").forEach(b => b.onclick = () => { toggle(b, b.dataset.mark, 99); ready(); });
      function toggle(b, id, max) {
        const at = run.sel.indexOf(id);
        if (at >= 0) run.sel.splice(at, 1); else if (run.sel.length < max) run.sel.push(id); else return;
        b.setAttribute("aria-pressed", at < 0);
      }
      if (v.type === "inbox") inbox(v, sel, st.opts, ready);
      if (v.type === "call") phone(v);
      if (run.shift) startClock(st);
    }

    function inbox(v, sel, verdicts, ready) {
      const stage = $(".cy-stage"), name = id => (verdicts.find(x => x.id === id) || {}).t;
      function list() {
        stage.innerHTML = `<div class="cy-dev"><div class="bar"><b>Inbox</b></div>${v.mails.map((m, i) => `<button class="cy-mail" data-i="${i}">${sel[m.id] ? `<span class="v">${esc(name(sel[m.id]))}</span>` : ""}<b>${esc(m.name)}</b>${esc(m.subj)}</button>`).join("")}</div>`;
        stage.querySelectorAll("[data-i]").forEach(b => b.onclick = () => open(v.mails[+b.dataset.i]));
        $("[data-send]").hidden = $(".cy-ask").hidden = false; ready();
      }
      function open(m) {
        stage.innerHTML = `<button class="back" data-list>← Inbox</button><div class="cy-dev"><div class="cy-read"><h3>${esc(m.subj)}</h3><button class="cy-from" data-addr><b>${esc(m.name)}</b><small>Tap to see the real address</small></button>
          ${m.body.map(x => `<p>${esc(x)}</p>`).join("")}${m.link ? `<button class="cy-link" data-link>${esc(m.link[0])}<small>Tap to see where it goes</small></button>` : ""}${m.attach ? `<div class="cy-file">📎 ${esc(m.attach)}</div>` : ""}</div></div>
          <div class="cy-verdict">${verdicts.map(x => `<button class="cy-opt" data-v="${x.id}" aria-pressed="${sel[m.id] === x.id}">${esc(x.t)}</button>`).join("")}</div>`;
        stage.querySelector("[data-addr] small").textContent = "Tap to see the real address";
        stage.querySelector("[data-addr]").onclick = e => { e.currentTarget.querySelector("small").textContent = m.addr; };
        const l = stage.querySelector("[data-link]"); if (l) l.onclick = () => { l.querySelector("small").textContent = "Goes to " + m.link[1]; };
        stage.querySelector("[data-list]").onclick = list;
        stage.querySelectorAll("[data-v]").forEach(b => b.onclick = () => { sel[m.id] = b.dataset.v; list(); });
        $("[data-send]").hidden = $(".cy-ask").hidden = true;
        window.scrollTo(0, 0);
      }
      list();
    }

    /* ── the caller's voice ── */
    function hush() { if (audio) audio.pause(); if (window.speechSynthesis) speechSynthesis.cancel(); }
    function phone(v) {
      const words = $(".said"), btn = $("[data-answer]"), mine = run.n;
      const reveal = () => { words.hidden = false; $("[data-words]").hidden = true; };
      $("[data-words]").onclick = reveal;
      const url = host.voice ? host.voice(v.line, v.voice).catch(() => null) : Promise.resolve(null);
      const here = () => run && run.n === mine;
      async function talk() {
        btn.textContent = "Listen again"; run.talking = true;
        const src = await Promise.race([url, new Promise(r => setTimeout(r, 9000, null))]);
        if (!here()) return;
        hush();
        if (src) { try { audio.src = src; await audio.play(); return; } catch (e) { /* fall through to the phone's own voice */ } }
        if (!here() || !window.speechSynthesis) return reveal();
        const all = speechSynthesis.getVoices(), en = all.filter(x => /^en[-_]AU/i.test(x.lang)).concat(all.filter(x => /^en/i.test(x.lang)));
        const u = new SpeechSynthesisUtterance(v.line);
        const want = v.voice === "female" ? /karen|catherine|natasha|zira|female|samantha|hazel/i : /lee|james|william|david|daniel|george|\bmale/i;
        u.voice = en.find(x => want.test(x.name)) || en[0] || null; u.lang = "en-AU"; u.rate = .95;
        u.onerror = e => { if (!/cancel|interrupt/.test(e.error)) reveal(); };
        speechSynthesis.speak(u);
        setTimeout(() => { if (here() && !speechSynthesis.speaking) reveal(); }, 2500);
      }
      btn.onclick = () => {
        // iPhones only play sound that starts from a tap, so wake the player now.
        if (!audio) { audio = new Audio(SILENT); audio.play().catch(() => {}); }
        talk();
      };
      if (run.talking && audio) talk();
    }

    /* ── time, and staying on the page ── */
    function stopClock() { clearInterval(clock); clock = null; }
    function startClock(st) {
      const end = Date.now() + st.left_secs * 1000, bar = $(".cy-time"), fill = $(".cy-time i"), mine = run.n;
      const tick = () => { const s = Math.max(0, (end - Date.now()) / 1000);
        fill.style.transform = `scaleX(${Math.min(1, s / st.secs)})`; bar.classList.toggle("low", s < 15);
        if (s <= 0) { stopClock(); if (run && run.n === mine) submit(run.ready() && !(st.none && !run.sel.length) ? run.sel : null); } };
      tick(); clock = setInterval(tick, 250);
    }
    let away = false, blurred = null;
    async function left() {
      if (away || !run || !run.shift || run.ended) return;
      away = true;
      try { const r = await api("left", { id: run.id }); run.left = r.left; if (r.result) { run.ended = true; run.after = () => results(r.result); } else run.after = warn; } catch (e) { run.after = null; }
      if (!document.hidden && document.hasFocus()) back();
    }
    function back() { clearTimeout(blurred); if (!away) return; const f = run && run.after; if (!f) return; away = false; run.after = null; f(); }
    function warn() {
      const o = document.createElement("div"); o.className = "cy-over";
      o.innerHTML = `<div class="cy-card" role="alertdialog"><h2>You left the shift</h2><p>That is ${run.left} of 3. The third one ends it, and your manager can see how many times it happened. The timer is still running.</p><button class="btn-go wide">Back to work</button></div>`;
      root.appendChild(o); o.querySelector("button").onclick = () => o.remove(); o.querySelector("button").focus();
    }
    document.addEventListener("visibilitychange", () => document.hidden ? left() : back());
    window.addEventListener("blur", () => { clearTimeout(blurred); blurred = setTimeout(left, 3000); });
    window.addEventListener("focus", back);
    ["copy", "cut", "contextmenu", "dragstart"].forEach(k => root.addEventListener(k, e => { if (run) e.preventDefault(); }));

    /* ── sending an answer ── */
    async function submit(answer) {
      if (!run || run.busy) return;
      run.busy = true;
      const send = $("[data-send]"), label = send.textContent;
      send.disabled = true; send.textContent = "One moment";
      const me = run;
      try {
        const r = await api("act", { id: run.id, no: run.step.no, answer });
        if (run !== me) return;
        if (r.step && !r.feedback) show(r.step);
        else if (r.feedback) feedback(r, answer);
        else if (r.result) { run.ended = true; results(r.result); }
      } catch (e) {
        if (run !== me) return;
        if (e.gone) { run = null; stopClock(); return draw(`<div class="cy-card"><h2>${esc(e.message)}</h2><p></p><button class="btn-go" data-go="">Back to Cyber Safety</button></div>`); }
        $(".cy-err").textContent = oops(e); send.disabled = false; send.textContent = label;
        if (answer === null) setTimeout(() => { if (run === me && !run.busy) submit(null); }, 4000);
      } finally { me.busy = false; }
    }

    function feedback(r, answer) {
      const f = r.feedback, inboxed = f.parts.length > 0;
      hush();
      const [cls] = grade(f);
      const head = f.f ? "That would have let them in" : inboxed ? `${f.parts.filter(p => p.p >= .9).length} of ${f.parts.length} right` : f.p >= .9 ? "Good call" : f.p >= .3 ? "Safe, but there is a better move" : "Not the right move";
      $("[data-send]").remove(); $(".cy-err").remove(); const lv = $("[data-go]"); if (lv) lv.remove();
      $$("[data-opt],[data-mark],[data-i]").forEach(b => { b.disabled = true; const id = b.dataset.opt || b.dataset.mark; if (f.right.includes(id)) b.classList.add("hit"); });
      const i = home.lessons.findIndex(l => l.practice === run.what), nxt = home.lessons[i + 1], failed = r.result && !r.result.saved;
      $(".cy-sim").insertAdjacentHTML("beforeend", `<div class="cy-fb ${cls}" role="status" tabindex="-1"><h3>${head}</h3>${f.a ? `<p><b>${esc(f.a)}</b></p>` : ""}${f.w ? `<p>${esc(f.w)}</p>` : ""}
        ${f.parts.map(p => `<div class="each"><b>${p.p >= .9 ? "✓" : "✗"} ${esc(p.t)}</b><br>${esc(p.w)}</div>`).join("")}</div>
        ${failed ? `<p class="cy-err">This did not save. Please do the practice again in a minute.</p>` : ""}
        <button class="btn-go wide" data-go="${nxt ? nxt.id : ""}">${nxt ? "Next lesson" : "Back to Cyber Safety"}</button>${f.p < .9 ? `<p style="margin-top:10px"><button class="btn-quiet" data-go="${run.what}">Try it again</button></p>` : ""}`);
      const box = $(".cy-fb"); box.scrollIntoView({ block: "center" }); box.focus({ preventScroll: true });
      run = null; home = null;
      api("home").then(h => { home = h; }).catch(() => {});
    }

    function results(r) {
      stopClock(); hush(); run = null;
      const title = r.passed ? "You got through the day" : r.over === "left" ? "The shift ended early" : r.breaches ? "They got in" : "Not this time";
      const text = r.passed ? "Your manager will ring you for the live call. They won't say when, or what kind of scam it is."
        : r.over === "left" ? "You left the page three times. When you are ready, find a quiet 20 minutes and start again."
        : r.breaches ? `${r.breaches === 1 ? "One answer" : r.breaches + " answers"} would have let a criminal in. In real life one is enough, so it doesn't pass, whatever the score.` : "You need 80%. Look over the parts below, then try a new shift.";
      const lessons = (home && home.lessons) || [];
      draw(`<div class="cy-score ${r.passed ? "good" : ""}"><div class="n">${r.score}%</div><div><h1>${title}</h1><p style="margin:6px 0 0">${text}</p></div></div>
        ${r.saved ? "" : `<p class="cy-err">Your result did not save properly. Please tell your manager.</p>`}
        ${r.rows.map(o => { const [c, t] = grade(o), l = lessons.find(x => x.id === o.lesson); return `<div class="cy-res"><div class="h"><span>${esc(o.label)}</span><span class="cy-tag ${c}">${t}</span></div>${o.a ? `<p><b>${esc(o.a)}</b></p>` : ""}${o.w ? `<p>${esc(o.w)}</p>` : ""}${o.parts.map(p => `<p><b>${esc(p.t)}</b><br>${esc(p.w)}</p>`).join("")}${o.p < .9 && l ? `<button class="back" style="margin:0" data-go="${l.id}">Look over: ${esc(l.title)}</button>` : ""}</div>`; }).join("")}
        <p style="margin-top:24px"><button class="btn-go wide" data-go="">${r.passed ? "Finish" : "Back to Cyber Safety"}</button></p>`);
    }

    /* ── managers ── */
    async function team() {
      const t = await api("team");
      const state = p => p.signed ? `<span class="cy-tag good">✓ ${esc(p.signed)}, ${day(p.signed_at)}</span>` : p.me ? `<span class="quiet">Another manager calls you</span>` : p.passed ? `<button class="btn-quiet" data-call="${esc(p.id)}">Do the call</button>` : `<span class="quiet">Not yet</span>`;
      const tries = p => p.tries.map(x => `<li>${day(x.at)}: ${x.over === "left" ? "left the page three times" : `${x.score}% in ${x.mins} min${x.breaches ? `, ${x.breaches} breach${x.breaches > 1 ? "es" : ""}` : ""}${x.left ? `, left the page ${x.left} time${x.left > 1 ? "s" : ""}` : ""}`}${x.weak && x.weak.length ? `. Missed: ${esc(x.weak.join(", "))}` : ""}</li>`).concat(p.live.map(x => `<li>${day(x.at)}: live call by ${esc(x.by)}, ${esc(x.card)}, ${x.ok ? "passed" : "not yet"}${x.note ? `. ${esc(x.note)}` : ""}</li>`)).join("");
      const passed = t.people.filter(p => p.passed).length, signed = t.people.filter(p => p.signed).length;
      draw(`<button class="back" data-go="">← Cyber Safety</button><h1>Team</h1><p class="quiet" style="margin:6px 0 18px">${passed} of ${t.people.length} passed the shift. ${signed} signed off. Do the live call without warning, and a few days after they pass.</p>
        <div class="cy-list"><table><thead><tr><th scope="col">Name</th><th scope="col">Lessons</th><th scope="col">Shift</th><th scope="col">Live call</th></tr></thead><tbody>
        ${t.people.map(p => `<tr><td style="font-weight:700;padding:14px 10px">${esc(p.name)}</td><td>${p.lessons} of ${t.lessons}</td><td>${p.passed ? `<span class="cy-tag good">✓ ${p.best}%</span>` : p.tries.length ? `<span class="cy-tag bad">Best ${p.best}%</span>` : `<span class="quiet">Not yet</span>`}</td><td>${state(p)}</td></tr>`).join("")}</tbody></table></div>
        <div class="cy-part"><h2 style="margin-bottom:12px">Tries and calls so far</h2>${t.people.some(p => p.tries.length || p.live.length) ? `<div class="cy-list">${t.people.filter(p => p.tries.length || p.live.length).map(p => `<details><summary>${esc(p.name)}</summary><ul class="src" style="margin-bottom:14px">${tries(p)}</ul></details>`).join("")}</div>` : `<p class="quiet">Nobody has tried the shift yet.</p>`}</div>`);
      $$("[data-call]").forEach(b => b.onclick = () => card(t, t.people.find(p => p.id === b.dataset.call)));
    }
    function card(t, p) {
      const used = p.live.map(x => x.card), pool = t.cards.map((c, i) => i).filter(i => !used.includes(t.cards[i].title));
      const i = (pool.length ? pool : t.cards.map((c, k) => k))[Math.floor(Math.random() * (pool.length || t.cards.length))], c = t.cards[i];
      draw(`<button class="back" data-go="team">← Team</button><h1>Live call with ${esc(p.name)}</h1><p style="margin-top:10px">Ring from a number they don't know if you can, or ask someone they haven't met. Don't say it is a test. Play this part:</p>
        <h2 style="margin:18px 0 10px">${esc(c.title)}</h2>${c.say.map(s => { const m = /^If they hesitate: (.*)/.exec(s); return `${m ? `<p class="quiet" style="margin:14px 0 6px">If they hesitate, say:</p>` : ""}<div class="cy-line">${esc(m ? m[1] : s)}</div>`; }).join("")}
        <div class="cy-fb good"><h3>They pass if</h3><p>${esc(c.passed)}</p></div><div class="cy-fb bad"><h3>Not yet if</h3><p>${esc(c.failed)}</p></div>
        <p>Then tell them it was the live call, and say what they did well.</p>
        <label class="cy-ask" for="cy-note" style="display:block">Note (optional)</label><textarea id="cy-note" maxlength="400"></textarea><p class="cy-err" role="alert"></p>
        <button class="btn-go wide" data-ok="1">They passed. Sign them off</button><p style="margin-top:10px"><button class="btn-quiet" data-ok="0">Not yet. We talked it through</button></p>`);
      $$("[data-ok]").forEach(b => b.onclick = async () => {
        $$("[data-ok]").forEach(x => x.disabled = true);
        try { const r = await api("live", { who: p.id, card: i, ok: b.dataset.ok === "1", note: $("#cy-note").value.trim() });
          if (!r.saved) throw new Error("This did not save. Please try again in a minute."); go("team"); }
        catch (e) { $(".cy-err").textContent = oops(e); $$("[data-ok]").forEach(x => x.disabled = false); }
      });
    }

    /* ── moving around ── */
    async function route() {
      const h = location.hash.slice(1);
      stopClock(); hush(); run = null; away = false;
      root.setAttribute("aria-busy", "true");
      try { if (h === "team") await team(); else if (/^l\d$/.test(h)) await lesson(h); else if (h === "shift" || /^p\d$/.test(h)) await start(h); else await front(); }
      catch (e) { draw(`<div class="cy-card"><h2>That didn't work</h2><p style="margin-top:8px">${esc(oops(e))}</p><button class="btn-go" data-go="">Back to Cyber Safety</button></div>`); }
      root.removeAttribute("aria-busy");
    }
    root.addEventListener("click", e => { const b = e.target.closest("[data-go]"); if (b) go(b.dataset.go); });
    window.addEventListener("hashchange", route);
    if (/view=team/.test(location.search) && !location.hash) history.replaceState(null, "", location.pathname + "#team");
    draw(`<p class="quiet">Loading</p>`); route();
  } };
})();
