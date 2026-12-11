// Theme toggle, dialogs, toast, countdowns, wallet connection and menu, sponsored claim, stake and collect, copy
// buttons and the rules sidebar. Every page is readable
// without this script. Wallets are discovered through the wallet standard (Phantom, Solflare and Backpack register
// themselves); injected providers are a fallback for older wallets.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const S = window.STRATA || {};
  const store = { get: (k, s = localStorage) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v, s = localStorage) => { try { s.setItem(k, v); } catch {} } };
  const shortAddr = (a) => `${a.slice(0, 4)}...${a.slice(-4)}`;

  // Theme: data-theme was set before first paint by the head script; here only the toggle.
  const themeBtn = $("#theme-btn");
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    $('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0B0E11" : "#F3F5F7");
    themeBtn?.setAttribute("aria-label", t === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }
  applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light");
  themeBtn?.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    store.set("strata-theme", next);
    applyTheme(next);
  });

  // Dialogs: native <dialog>, focus goes back to the trigger on close.
  let lastTrigger = null;
  function openDialog(id, trigger) {
    const d = document.getElementById(id);
    if (!d || d.open) return d;
    lastTrigger = trigger || document.activeElement;
    d.showModal();
    return d;
  }
  $$("dialog").forEach((d) => {
    d.addEventListener("close", () => { if (lastTrigger && document.contains(lastTrigger)) lastTrigger.focus(); });
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); }); // backdrop
  });
  document.addEventListener("click", (e) => {
    const c = e.target.closest("[data-close]"); if (c) c.closest("dialog")?.close();
    const o = e.target.closest("[data-open]"); if (o) openDialog(o.dataset.open, o);
  });

  // Toast: shown once per session until dismissed.
  const toast = $("#replay-toast");
  if (toast && store.get("strata-toast", sessionStorage) !== "off") {
    toast.hidden = false;
    const off = () => { store.set("strata-toast", "off", sessionStorage); toast.classList.add("leaving"); setTimeout(() => { toast.hidden = true; }, 220); };
    $$("[data-dismiss]", toast).forEach((b) => b.addEventListener("click", off));
    $("[data-dismiss-go]", toast)?.addEventListener("click", () => store.set("strata-toast", "off", sessionStorage));
  }

  // Countdowns (hh:mm:ss); on the arena, reload once a deadline passes and every minute while idle.
  const p2 = (n) => String(n).padStart(2, "0");
  const clock = (s) => { s = Math.max(0, s); return `${p2(Math.floor(s / 3600))}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`; };
  const onArena = location.pathname === "/";
  let busy = false, reloaded = false;
  const idle = () => !busy && !$$("dialog").some((d) => d.open);
  setInterval(() => {
    const now = Math.floor(Date.now() / 1000);
    $$("[data-until]").forEach((el) => {
      const left = Number(el.dataset.until) - now;
      el.textContent = clock(left);
      if (onArena && left <= -5 && !reloaded && idle()) { reloaded = true; setTimeout(() => location.reload(), 3000); }
    });
    tickPhases(now);
  }, 1000);
  // Early boost (version 2 rounds): 1.25x when entries open, down in a straight line to 1.00x at the start; the same
  // floor in basis points as the program.
  const boostBps = (open, start, now) => now <= open || start <= open ? 12500 : now >= start ? 10000 : 12500 - Math.ceil((2500 * (now - open)) / (start - open));
  const boostText = (bps) => `${(Math.floor(bps / 100) / 100).toFixed(2)}x`;
  function tickPhases(now) {
    const P = window.STRATA_TEXT?.phases;
    if (!P) return;
    $$("[data-phase-strip]").forEach((box) => {
      const { times, settled } = JSON.parse(box.dataset.phaseStrip);
      const cur = settled || now >= times[5] ? 5 : now >= times[4] ? 4 : now >= times[3] ? 3 : now >= times[2] ? 2 : 0;
      $$(".phase", box).forEach((li, i) => {
        li.dataset.state = i === cur ? "now" : i < cur || (i === 1 && cur >= 2) ? "done" : "next";
        if (i === cur) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      });
      let nx = -1;
      for (let i = cur + 1; i < times.length; i++) if (times[i] > now) { nx = i; break; }
      const out = $(".phase-next", box);
      if (out) out.textContent = settled ? P.labels[5] : nx < 0 ? P.settling : fill(P.next, { phase: P.labels[nx], t: clock(times[nx] - now) });
    });
    $$("[data-boost-open]").forEach((el) => {
      const t = boostText(boostBps(Number(el.dataset.boostOpen), Number(el.dataset.boostStart), now));
      const v = el.lastChild;
      if (v && v.nodeType === 3) v.textContent = ` ${t}`;
    });
  }
  if (onArena) setInterval(() => { if (!document.hidden && idle()) location.reload(); }, 60000);

  // ---- Round rail: a slow ticker only when the items do not fit; never with reduced motion ----
  const rail = $(".round-rail");
  if (rail) {
    const track = $(".rail-track", rail), box = $(".rail-in", rail), still = matchMedia("(prefers-reduced-motion: reduce)");
    let resume = 0, t = 0;
    const fit = () => {
      $$(".rail-clone", track).forEach((c) => c.remove());
      rail.classList.remove("ticker", "paused");
      if (still.matches || track.offsetWidth <= box.clientWidth + 1) return;
      [...track.children].forEach((li) => { const c = li.cloneNode(true); c.classList.add("rail-clone"); c.setAttribute("aria-hidden", "true"); track.appendChild(c); });
      rail.classList.add("ticker");
      track.style.setProperty("--rail-dur", `${Math.max(12, Math.round(track.offsetWidth / 2 / 28))}s`); // about 28px a second
    };
    addEventListener("resize", () => { clearTimeout(t); t = setTimeout(fit, 200); });
    still.addEventListener?.("change", fit);
    rail.addEventListener("touchstart", () => { clearTimeout(resume); rail.classList.add("paused"); }, { passive: true });
    rail.addEventListener("touchend", () => { clearTimeout(resume); resume = setTimeout(() => rail.classList.remove("paused"), 2500); }, { passive: true });
    fit();
  }

  // ---- Figure cards on phones: the dot under the row follows the card in view ----
  const kRow = $(".kpis"), kDots = $$(".kpi-dots i");
  if (kRow && kDots.length) {
    const cards = [...kRow.children];
    kRow.addEventListener("scroll", () => {
      const step = cards[1] ? cards[1].offsetLeft - cards[0].offsetLeft : 1;
      const end = kRow.scrollLeft >= kRow.scrollWidth - kRow.clientWidth - 2;
      const i = end ? cards.length - 1 : Math.min(cards.length - 1, Math.round(kRow.scrollLeft / step));
      kDots.forEach((d, j) => d.classList.toggle("on", j === i));
    }, { passive: true });
  }

  // ---- Wallets ----
  const CHAIN = `solana:${S.cluster || "devnet"}`;
  const found = new Map(); // name -> { name, icon, kind: "standard" | "injected", wallet }
  function register(w) {
    if (!w || !w.name || found.has(w.name)) return;
    const solana = (w.chains || []).some((c) => c.startsWith("solana:"));
    if (!solana || !w.features?.["standard:connect"] || !w.features?.["solana:signTransaction"]) return;
    found.set(w.name, { name: w.name, icon: w.icon, kind: "standard", wallet: w });
    renderWalletList();
  }
  const api = Object.freeze({ register(...ws) { ws.forEach(register); return () => {}; } });
  window.addEventListener("wallet-standard:register-wallet", (e) => { try { e.detail(api); } catch {} });
  try { window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api })); } catch {}
  function injected() {
    const out = [];
    if (window.phantom?.solana) out.push(["Phantom", window.phantom.solana]);
    if (window.solflare?.isSolflare) out.push(["Solflare", window.solflare]);
    if (window.backpack?.connect) out.push(["Backpack", window.backpack]);
    if (!out.length && window.solana?.connect) out.push(["Solana wallet", window.solana]);
    return out;
  }
  function allWallets() {
    const list = [...found.values()];
    for (const [name, p] of injected()) if (!found.has(name)) list.push({ name, icon: null, kind: "injected", wallet: p });
    return list;
  }

  let conn = null; // { name, address, sign(bytes) -> bytes, provider? }
  let afterConnect = null;
  function renderWalletList() {
    const ul = $("#wallet-list"); if (!ul) return;
    const ws = allWallets();
    ul.innerHTML = "";
    for (const w of ws) {
      const li = document.createElement("li"), b = document.createElement("button");
      b.type = "button";
      if (w.icon) { const img = document.createElement("img"); img.src = w.icon; img.alt = ""; b.appendChild(img); }
      b.appendChild(document.createTextNode(w.name));
      b.addEventListener("click", () => connectWith(w).then(() => $("#wallet-dialog").close()).catch((e) => walletError(e)));
      li.appendChild(b); ul.appendChild(li);
    }
    const none = $("#wallet-none");
    if (none) {
      none.hidden = ws.length > 0;
      const u = encodeURIComponent(location.href), ref = encodeURIComponent(location.origin);
      const ph = $("#open-phantom"), sf = $("#open-solflare");
      if (ph) ph.href = `https://phantom.app/ul/browse/${u}?ref=${ref}`;
      if (sf) sf.href = `https://solflare.com/ul/v1/browse/${u}?ref=${ref}`;
    }
  }
  const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const bytesToB64 = (u) => { let s = ""; u.forEach((x) => (s += String.fromCharCode(x))); return btoa(s); };

  async function connectWith(w, silent = false) {
    if (w.kind === "standard") {
      const r = await w.wallet.features["standard:connect"].connect(silent ? { silent: true } : undefined);
      const acct = (r?.accounts || w.wallet.accounts || [])[0];
      if (!acct) throw new Error("The wallet returned no account.");
      const signer = w.wallet.features["solana:signTransaction"];
      conn = { name: w.name, address: acct.address, sign: async (bytes) => {
        const [out] = await signer.signTransaction({ account: acct, transaction: bytes, chain: CHAIN });
        return out.signedTransaction;
      } };
    } else {
      const p = w.wallet;
      const r = silent ? await p.connect({ onlyIfTrusted: true }) : await p.connect();
      const pk = r?.publicKey || p.publicKey;
      if (!pk) throw new Error("The wallet returned no account.");
      conn = { name: w.name, address: pk.toString(), provider: p, sign: async (bytes) => {
        const tx = solanaWeb3.Transaction.from(bytes);
        const signed = await p.signTransaction(tx);
        return signed.serialize({ requireAllSignatures: false });
      } };
    }
    store.set("strata-wallet", w.name);
    const btn = $("#wallet-btn");
    btn.classList.add("connected");
    $(".wallet-label", btn).textContent = shortAddr(conn.address);
    btn.setAttribute("aria-label", `${T.walletOpen}, ${shortAddr(conn.address)}`);
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", "wallet-drop");
    $("#drop-addr").textContent = shortAddr(conn.address);
    $("#drop-addr").title = conn.address;
    const cl = $(".wallet-wrap")?.dataset.cluster || "devnet";
    $("#drop-explorer").href = `https://explorer.solana.com/address/${conn.address}${cl === "mainnet" ? "" : `?cluster=${cl}`}`;
    document.body.classList.add("connected");
    await loadMine();
    const next = afterConnect; afterConnect = null;
    if (next) next();
    return conn;
  }
  // wallet dropdown: a disclosure; Escape or a click outside closes it and focus returns to the button
  const drop = $("#wallet-drop"), wbtn = $("#wallet-btn");
  function setDrop(open, focusBack) {
    if (!drop) return;
    drop.hidden = !open;
    wbtn.setAttribute("aria-expanded", String(open));
    if (open) { loadMine(); $("button:not([aria-disabled]), a[href]", drop)?.focus(); } else if (focusBack) wbtn.focus();
  }
  wbtn?.addEventListener("click", (e) => {
    if (!conn) { renderWalletList(); openDialog("wallet-dialog", e.currentTarget); return; }
    setDrop(drop.hidden);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && drop && !drop.hidden) setDrop(false, true); });
  document.addEventListener("click", (e) => { if (drop && !drop.hidden && !e.target.closest(".wallet-wrap")) setDrop(false); });
  $("#drop-copy")?.addEventListener("click", async (e) => {
    const b = e.currentTarget;
    try { await navigator.clipboard.writeText(conn.address); b.classList.add("done"); setTimeout(() => b.classList.remove("done"), 1500); } catch {}
  });
  $$(".wallet-drop [aria-disabled]").forEach((b) => b.addEventListener("click", (e) => e.preventDefault()));
  $("#wallet-disconnect")?.addEventListener("click", async () => {
    try { const w = allWallets().find((x) => x.name === conn?.name); await w?.wallet?.features?.["standard:disconnect"]?.disconnect?.(); await w?.wallet?.disconnect?.(); } catch {}
    try { localStorage.removeItem("strata-wallet"); } catch {}
    location.reload();
  });
  // silent reconnect to the wallet used last time
  setTimeout(() => {
    const last = store.get("strata-wallet");
    const w = last && allWallets().find((x) => x.name === last);
    if (w) connectWith(w, true).catch(() => {});
  }, 400);

  // ---- Server calls ----
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: "bad response" }));
    if (!r.ok) { const e = new Error(j.error || `error ${r.status}`); e.status = r.status; throw e; }
    return j;
  }
  async function signAndSubmit(b64) {
    // Phantom documents switchNetwork for its browser SDK; try it only if this provider has it, never depend on it.
    try { if (conn.provider && typeof conn.provider.switchNetwork === "function") await conn.provider.switchNetwork("devnet"); } catch {}
    // Some phone wallets throw a generic "Internal error" before showing anything (nothing was signed); ask once more.
    const ask = async () => { try { return await conn.sign(b64ToBytes(b64)); } catch (e) { const w = e instanceof Error ? e : new Error(String(e?.message || e)); w.wallet = true; throw w; } };
    let signed;
    try { signed = await ask(); } catch (e) {
      if (!walletGlitch(e)) throw e;
      await new Promise((r) => setTimeout(r, 1500));
      signed = await ask();
    }
    return post("/api/submit", { tx: bytesToB64(signed) });
  }
  const walletGlitch = (e) => !!e?.wallet && /internal error|unexpected error|-32603/i.test(String(e.message) + " " + String(e.code ?? ""));
  // a failure the server never sees (raised in the wallet) goes to the server log too, as one short line
  function report(kind, e) {
    if (!e?.wallet || !conn) return;
    fetch("/api/log", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, wallet: conn.address, reason: String(e.message || e).slice(0, 160), code: e.code ?? null }) }).catch(() => {});
  }
  // only errors raised by the wallet itself, e.g. Solflare's "Your current network is set to ... but this transaction is for ..."
  const isNetworkError = (e) => !!e?.wallet && /network|cluster|mainnet|testnet|devnet/i.test(String(e.message));
  function capText() {
    const now = new Date(), next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const m = Math.max(1, Math.round((next - now) / 60000));
    return `Free play is paused: today's network fee budget is used up. It resets at 00:00 UTC, in ${Math.floor(m / 60)} h ${m % 60} min.`;
  }
  function friendly(e) {
    if (e?.status === 503) return capText();
    if (/reject|denied|cancel/i.test(String(e?.message))) return "You declined in the wallet. Nothing was sent.";
    return e?.message || String(e);
  }
  function walletError(e) {
    if (isNetworkError(e) || (e && /network|cluster/i.test(String(e.message)) && (e.wallet = true))) { $$("dialog").forEach((d) => d.open && d.close()); openDialog("network-dialog"); return; }
    say(friendly(e), true);
  }
  function say(text, err, where = "#join-dialog[open] #join-msg") {
    const m = $(where) || $("#arena-msg");
    if (!m) return;
    m.hidden = !text; m.textContent = text || ""; m.className = `msg${err ? " err" : text ? " ok" : ""}`;
  }

  // ---- Your points and entries ----
  const T = window.STRATA_TEXT || {};
  const fill = (t, v) => String(t || "").replace(/\{(\w+)\}/g, (_, k) => (k in v ? v[k] : ""));
  const fmt = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
  let me = null; // { points, stakeable, claimed, entries }
  async function loadMine() {
    if (!conn) return;
    const r = await fetch(`/api/me?wallet=${conn.address}`).then((x) => x.json()).catch(() => null);
    if (!r) return;
    me = r;
    const pts = $("#my-points"), sub = $("#my-points-sub");
    const mine = (r.entries || []).find((e) => e.id === S.open);
    if (pts) pts.textContent = `${fmt(r.points)} pts`;
    const dp = $("#drop-points"); if (dp) dp.textContent = `${fmt(r.points)} pts`;
    const dw = $("#drop-wins"); if (dw) dw.textContent = fmt(r.wins);
    loadPositions();
    primaryState(r.claimed);
    if (sub && T.subOpen) sub.textContent = mine ? fill(T.onTeam, { amount: fmt(mine.amount), team: S.teams[mine.team], n: mine.no }) : !r.claimed ? T.subClaim : S.open && S.custom ? T.subOpen : T.subNone;
    const box = $(".collects");
    if (box) {
      box.innerHTML = "";
      for (const e of (r.entries || []).filter((x) => x.collectable)) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "pill-btn";
        b.textContent = e.status === "cancelledRefundable" ? `Collect refund, Round #${e.no}` : `Collect win, Round #${e.no}`;
        b.addEventListener("click", () => run(b, async () => {
          const { tx } = await post("/api/collect", { wallet: conn.address, round: e.id });
          const s = await signAndSubmit(tx);
          say(`Collected. Devnet transaction ${s.signature.slice(0, 12)}...`, false, "#arena-msg");
          await loadMine();
        }, "#arena-msg"));
        box.appendChild(b);
      }
    }
    if (mine) markBacked(mine.team, mine.amount);
    if ($("#join-dialog")?.open) joinView();
  }
  // ---- Positions (Settled Proofs): one row per round this wallet staked in, newest first, all figures from chain ----
  // Anything to collect shows in three places: a count on the wallet button, "Collect N" at the top of the wallet menu
  // and a notice on the Arena, all linking to /positions. Nothing shows when there is nothing to collect.
  function collectSignals(n) {
    const P = T.positions, badge = $("#wallet-badge"), dc = $("#drop-collect"), nt = $("#collect-notice");
    if (badge) { badge.hidden = !n; badge.textContent = String(n); }
    if (wbtn && conn) wbtn.setAttribute("aria-label", `${T.walletOpen}, ${shortAddr(conn.address)}${n ? `, ${fill(P.badge, { n })}` : ""}`);
    if (dc) { dc.hidden = !n; $("#drop-collect-text").textContent = fill(P.collectN, { n }); }
    if (nt) { nt.hidden = !n; $("#collect-notice-text").textContent = fill(P.notice, { n }); }
  }
  $("#pos-connect")?.addEventListener("click", () => { if (!conn) wbtn?.click(); });
  async function loadPositions() {
    if (!conn) return;
    const P = T.positions;
    const r = await fetch(`/api/positions?wallet=${conn.address}`).then((x) => x.json()).catch(() => null);
    if (!r || !Array.isArray(r.positions)) return;
    posById = new Map(r.positions.map((p) => [p.id, p]));
    moveRows();
    collectSignals(r.positions.filter((p) => p.collectable).length);
    const sec = $("#positions");
    if (!sec) return;
    $("#pos-nowallet").hidden = true;
    $("#pos-empty").hidden = r.positions.length > 0;
    $("#pos-table").hidden = r.positions.length === 0;
    const body = $("#pos-body");
    body.textContent = "";
    for (const p of r.positions) {
      const tr = document.createElement("tr");
      tr.dataset.round = p.id;
      const cell = (text, cls) => { const td = document.createElement("td"); if (cls) td.className = cls; td.textContent = text; tr.appendChild(td); return td; };
      const th = document.createElement("th"); th.scope = "row";
      if (p.status === "won" || p.status === "lost") { const a = document.createElement("a"); a.href = `/replay?round=${p.id}`; a.textContent = `Round #${p.no}`; th.appendChild(a); } else th.textContent = `Round #${p.no}`;
      tr.appendChild(th);
      if (p.teams && p.teams.length > 1) {
        // after a move: both teams with their points, and the stake column shows the total
        const td = cell("");
        td.className = "pos-teams";
        p.teams.forEach((t, k) => {
          const sp = document.createElement("span");
          sp.dataset.team = ["vault", "trend", "micro", "fade"][t.team] || "";
          sp.textContent = `${P.teams[t.team]} ${fmt(t.stake)}`;
          if (k) td.appendChild(document.createTextNode(" · "));
          td.appendChild(sp);
        });
      } else cell(P.teams[p.team] || `#${p.team}`).dataset.team = ["vault", "trend", "micro", "fade"][p.team] || "";
      cell(`${fmt(p.stake)} pts`, "num");
      cell(P.status[p.status] || p.status, `pos-status pos-${p.status}`);
      cell(p.payout === null ? "" : `${fmt(p.payout)} pts`, "num");
      const act = cell("");
      if (p.collectable) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mini-btn"; b.textContent = P.collect;
        b.addEventListener("click", async () => {
          if (busy) return; busy = true; b.disabled = true; line($("#pos-msg"), T.claimWorking);
          try {
            const { tx } = await post("/api/collect", { wallet: conn.address, round: p.id });
            const s = await signAndSubmit(tx);
            line($("#pos-msg"), fill(P.collectedOk, { n: fmt(p.payout), sig: s.signature.slice(0, 12) }));
            busy = false; await loadMine();
          } catch (e) { line($("#pos-msg"), fill(P.collectFailed, { reason: reasonOf(e) }), true); report("join", e); b.disabled = false; }
          finally { busy = false; }
        });
        act.appendChild(b);
      } else if (p.claimed) act.textContent = P.collected;
      else if (p.movable) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mini-btn"; b.dataset.moveOpen = p.id;
        b.innerHTML = `<i class="fa-solid fa-right-left" aria-hidden="true"></i> ${T.move.button}`;
        act.appendChild(b);
      }
      body.appendChild(tr);
    }
  }
  // ---- Move points (version 2 rounds): one move per position, checkpoints 6 to 18 ----
  let posById = new Map(), mv = null; // mv: the position the move sheet is open for
  function moveRows() {
    const M = T.move;
    $$(".move-row").forEach((row) => {
      const p = posById.get(row.dataset.moveRound), team = Number(row.dataset.team);
      const t = p?.teams?.find((x) => x.team === team);
      row.textContent = "";
      row.hidden = !t;
      if (!t) return;
      row.closest(".team-card")?.classList.add("backed");
      const lab = document.createElement("span");
      lab.className = "move-backed";
      lab.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> `;
      lab.appendChild(document.createTextNode(fill(M.backed, { n: fmt(t.stake) })));
      row.appendChild(lab);
      if (p.movable) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mini-btn"; b.dataset.moveOpen = p.id; b.dataset.moveFrom = String(team);
        b.innerHTML = `<i class="fa-solid fa-right-left" aria-hidden="true"></i> ${M.button}`;
        row.appendChild(b);
      } else if (p.moved || p.move) {
        const s = document.createElement("span");
        s.className = "move-note"; s.textContent = p.moved ? M.used : Math.floor(Date.now() / 1000) >= p.move.close ? M.closed : "";
        if (s.textContent) row.appendChild(s);
      }
    });
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-move-open]");
    if (b) openMove(b.dataset.moveOpen, b.dataset.moveFrom, b);
  });
  const mvFrom = $("#move-from"), mvTo = $("#move-to"), mvAmt = $("#move-amt"), mvGo = $("#move-go");
  function openMove(id, from, trigger) {
    const p = posById.get(id);
    if (!p || !p.movable || !mvFrom) return;
    mv = p;
    const M = T.move, P = T.positions;
    $("#move-round").textContent = `Round #${p.no}`;
    const opt = (t, label) => { const o = document.createElement("option"); o.value = String(t); o.textContent = label; return o; };
    mvFrom.textContent = "";
    p.teams.forEach((t) => mvFrom.appendChild(opt(t.team, `${P.teams[t.team]} (${fmt(t.stake)} pts)`)));
    const f = from !== undefined && p.teams.some((t) => t.team === Number(from)) ? Number(from) : [...p.teams].sort((a, b) => b.stake - a.stake)[0].team;
    mvFrom.value = String(f);
    fillTo();
    mvAmt.value = "1";
    say("", false, "#move-msg");
    moveView();
    openDialog("move-dialog", trigger);
  }
  function fillTo() {
    const n = mv.move.pools.length, f = Number(mvFrom.value), keep = Number(mvTo.value);
    mvTo.textContent = "";
    for (let k = 0; k < n; k++) if (k !== f) { const o = document.createElement("option"); o.value = String(k); o.textContent = T.positions.teams[k]; mvTo.appendChild(o); }
    if (keep !== f && keep >= 0 && keep < n && mvTo.querySelector(`option[value="${keep}"]`)) mvTo.value = String(keep);
  }
  const mine = (team) => mv.teams.find((t) => t.team === team) || { stake: 0, shares: 0 };
  function moveView() {
    if (!mv) return;
    const M = T.move, P = T.positions, m = mv.move;
    const f = Number(mvFrom.value), to = Number(mvTo.value), src = mine(f), dst = mine(to);
    const max = Math.floor(src.stake / 2);
    mvAmt.max = String(Math.max(1, max));
    mvAmt.disabled = max < 1;
    const a = Math.min(Math.max(1, Math.floor(Number(mvAmt.value) || 1)), Math.max(1, max));
    mvAmt.value = String(a);
    $("#move-amt-v").textContent = fmt(max < 1 ? 0 : a);
    $("#move-help").textContent = max < 1 ? M.tooSmall : fill(M.help, { max: fmt(max), team: P.teams[f] });
    // the program's maths: fee 4% rounded down; shares leave pro rata and arrive scaled by (amount - fee) / amount
    const fee = max < 1 ? 0 : (a * 400) / 10000, net = max < 1 ? 0 : a - fee;
    const out = max < 1 || !src.stake ? 0 : (src.shares * a) / src.stake, inn = a ? (out * net) / a : 0;
    $("#move-fee").textContent = `${fmt(fee)} pts`;
    $("#move-net").textContent = `${fmt(net)} pts`;
    $("#move-sf-k").textContent = fill(M.sharesFrom, { team: P.teams[f] });
    $("#move-st-k").textContent = fill(M.sharesTo, { team: P.teams[to] });
    $("#move-sf").textContent = `${fmt(src.shares)} → ${fmt(src.shares - out)}`;
    $("#move-st").textContent = `${fmt(dst.shares)} → ${fmt(dst.shares + inn)}`;
    // if each team wins: all points in the round x my shares on it / its shares (the total does not change: the fee stays)
    const win = (mineS, teamS) => (teamS > 0 ? (m.total * mineS) / teamS : 0);
    $("#move-wf-k").textContent = fill(M.ifWins, { team: P.teams[f] });
    $("#move-wt-k").textContent = fill(M.ifWins, { team: P.teams[to] });
    $("#move-wf").textContent = `${fmt(win(src.shares, m.shares[f]))} → ${fmt(win(src.shares - out, m.shares[f] - out))} pts`;
    $("#move-wt").textContent = `${fmt(win(dst.shares, m.shares[to]))} → ${fmt(win(dst.shares + inn, m.shares[to] + inn))} pts`;
    $("#move-go-label").textContent = max < 1 ? M.confirmEmpty : fill(M.confirm, { n: fmt(a) });
    mvGo.disabled = max < 1 || busy;
  }
  mvFrom?.addEventListener("change", () => { fillTo(); mvAmt.value = "1"; moveView(); });
  mvTo?.addEventListener("change", moveView);
  mvAmt?.addEventListener("input", moveView);
  mvGo?.addEventListener("click", async () => {
    if (!mv || !conn || busy) return;
    const M = T.move, P = T.positions, f = Number(mvFrom.value), to = Number(mvTo.value), a = Number(mvAmt.value);
    busy = true; mvGo.disabled = true; say(T.claimWorking, false, "#move-msg");
    try {
      const { tx } = await post("/api/move", { wallet: conn.address, round: mv.id, from: f, to, amount: a });
      const s = await signAndSubmit(tx);
      $("#move-dialog").close();
      const text = fill(M.moved, { n: fmt(a), from: P.teams[f], to: P.teams[to], sig: s.signature.slice(0, 12) });
      say(text, false, "#arena-msg");
      line($("#pos-msg"), text);
      busy = false;
      await loadMine();
    } catch (e) {
      say(fill(M.failed, { reason: reasonOf(e) }), true, "#move-msg");
      report("join", e);
    } finally { busy = false; moveView(); }
  });

  function markBacked(team, amount) {
    $$(".join-btn").forEach((b) => {
      const card = b.closest(".team-card");
      if (Number(b.dataset.team) === team) {
        card.classList.add("backed");
        b.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> <span class="backed-label">Backed: ${fmt(amount)} pts</span>`;
        b.disabled = true;
        // while entries are open: "+ Top up" sits beside Backed on one row and opens the same sheet to top up
        let add = $(".add-btn", card);
        if (joinData && joinData.round === S.open) {
          if (!add) {
            add = document.createElement("button");
            add.type = "button"; add.className = "mini-btn add-btn";
            add.innerHTML = `<i class="fa-solid fa-plus" aria-hidden="true"></i> ${T.topUp}`;
            add.addEventListener("click", () => openSheet(team, add, Number(add.dataset.stake)));
            b.after(add);
          }
          add.dataset.stake = String(amount);
        } else if (add) add.remove();
        fitBacked(b);
      } else {
        b.disabled = true;
        b.title = "One team per wallet per round";
      }
    });
  }
  // "Backed: N pts" never wraps and is never cut off: its text shrinks step by step down to 13px to fit the button
  function fitBacked(b) {
    b.style.fontSize = "";
    let size = parseFloat(getComputedStyle(b).fontSize);
    while (b.scrollWidth > b.clientWidth + 1 && size > 13) { size = Math.max(13, size - 0.5); b.style.fontSize = `${size}px`; }
  }
  window.addEventListener("resize", () => $$(".team-card.backed .join-btn").forEach(fitBacked));
  async function run(btn, fn, where) {
    if (busy) return; busy = true; btn.disabled = true; say("Check your wallet to approve.", false, where);
    try { await fn(); } catch (e) { if (isNetworkError(e)) walletError(e); else say(friendly(e), true, where); btn.disabled = false; } finally { busy = false; }
  }

  // ---- Claim (once per wallet). Every outcome shows as one line under the button that started it; never silent. ----
  function reasonOf(e) {
    const m = String(e?.message || "");
    if (e?.status === 503) return T.reasonBudget;
    if (/reject|denied|cancel|declin/i.test(m)) return T.reasonDeclined;
    if (isNetworkError(e)) return T.reasonNetwork;
    if (/expired/i.test(m)) return T.reasonExpired;
    if (walletGlitch(e)) return T.reasonWallet;
    const t = m.replace(/\.$/, "").trim();
    return t ? (t[0].toLowerCase() + t.slice(1)).slice(0, 90) : T.reasonUnknown;
  }
  function line(el, text, err) { if (!el) return; el.textContent = text || ""; el.title = text || ""; el.classList.toggle("err", !!err); }
  async function claim(btn, out) {
    if (busy) return;
    if (!conn) {
      afterConnect = () => { if (me && !me.claimed) claim(btn, out); };
      renderWalletList(); openDialog("wallet-dialog", btn); return;
    }
    busy = true; btn.disabled = true;
    line(out, T.claimWorking);
    try {
      const { tx } = await post("/api/claim", { wallet: conn.address });
      await signAndSubmit(tx);
      line(out, T.claimDone);
      setTimeout(() => { if (out && out.textContent === T.claimDone) line(out, ""); }, 4000);
      busy = false;
      await loadMine();
    } catch (e) {
      line(out, fill(T.claimFailed, { reason: reasonOf(e) }), true);
      report("claim", e);
      if (isNetworkError(e)) openDialog("network-dialog");
    } finally { busy = false; btn.disabled = false; }
  }
  $("#sheet-claim")?.addEventListener("click", (e) => claim(e.currentTarget, $("#sheet-claim-msg")));
  // the primary button beside the wallet: "Claim 500 free points" until claimed, then a grey Deposit that is not live
  const pbtn = $("#primary-btn");
  function primaryState(claimed) {
    if (!pbtn) return;
    pbtn.hidden = false;
    const long = $(".pb-long", pbtn), shortL = $(".pb-short", pbtn);
    document.body.classList.toggle("claimed", !!claimed);
    if (!claimed) {
      pbtn.dataset.mode = "claim";
      long.textContent = T.claim; shortL.textContent = T.claimShort;
      pbtn.setAttribute("aria-label", T.claim);
      pbtn.removeAttribute("aria-disabled"); pbtn.title = "";
    } else {
      pbtn.dataset.mode = "deposit";
      long.textContent = T.deposit2; shortL.textContent = T.deposit2;
      pbtn.setAttribute("aria-disabled", "true"); pbtn.title = T.depositSoon; pbtn.setAttribute("aria-label", T.depositSoon);
    }
  }
  pbtn?.addEventListener("click", () => { if (pbtn.dataset.mode === "claim") claim(pbtn, $("#claim-msg")); });

  // ---- Stake ----
  const joinData = $("#join-data") ? JSON.parse($("#join-data").textContent) : null;
  let joinTeam = null, addCur = null; // addCur: the current stake when the sheet adds to it, else null
  const amt = $("#stake-amt"), goLabel = $("#join-go-label"), goBtn = $("#join-go");
  const maxStake = () => Math.max(0, Math.floor(Number(me?.stakeable || 0)));
  function amount() { const v = Number(amt?.value); return Number.isInteger(v) ? v : NaN; }
  function joinView() {
    if (!joinData) return;
    const claimStep = $("#claim-step"), stakeStep = $("#stake-step");
    $("#join-bal").textContent = conn && me ? `${fmt(me.points)} pts` : "n/a";
    if (!conn) {
      claimStep.hidden = true; stakeStep.hidden = true; $("#join-actions").hidden = false;
      goLabel.textContent = T.connect; goBtn.disabled = false; return;
    }
    if (!me) { goBtn.disabled = true; return; }
    if (!me.claimed) {
      claimStep.hidden = false; stakeStep.hidden = true; $("#join-actions").hidden = true; return;
    }
    claimStep.hidden = true; stakeStep.hidden = false; $("#join-actions").hidden = false;
    const max = maxStake();
    amt.max = String(max);
    $("#stake-help").textContent = max >= 1 ? fill(T.amountHelp, { max: fmt(max) }) : T.noBalance;
    const v = amount();
    const ok = max >= 1 && v >= 1 && v <= max;
    amt.setAttribute("aria-invalid", String(!!amt.value && !ok));
    const jb = $("#join-boost");
    if (jb && joinData.version === 2) {
      const bps = boostBps(joinData.openTs, joinData.startTs, Math.floor(Date.now() / 1000));
      jb.textContent = ok ? `${boostText(bps)}, ${fmt(Math.floor((v * bps) / 10000 * 100) / 100)} shares` : boostText(bps);
    }
    if (addCur !== null) {
      $("#join-cur").textContent = `${fmt(addCur)} pts`;
      $("#join-total").textContent = `${fmt(addCur + (ok ? v : 0))} pts`;
      goLabel.textContent = ok ? fill(T.topUpN, { n: fmt(v) }) : T.topUp;
    } else goLabel.textContent = ok ? fill(T.stake, { n: fmt(v) }) : T.stakeEmpty;
    goBtn.disabled = !ok || busy;
  }
  amt?.addEventListener("input", joinView);
  $$(".pct").forEach((b) => b.addEventListener("click", () => {
    const max = maxStake();
    if (max < 1) return;
    amt.value = String(Math.max(1, Math.floor((max * Number(b.dataset.pct)) / 100)));
    joinView();
  }));
  $$(".join-btn").forEach((b) => b.addEventListener("click", () => openSheet(Number(b.dataset.team), b, null)));
  function openSheet(team, b, cur) {
    const t = joinData?.teams.find((x) => x.idx === team);
    if (!t) return;
    joinTeam = t.idx; addCur = cur;
    $("#join-h").textContent = cur !== null ? fill(T.topUpTitle, { team: t.short }) : `${T.joinVerb} ${t.short}`;
    $("#join-cur-row").hidden = cur === null;
    $("#join-total-row").hidden = cur === null;
    $("#join-assets").textContent = t.assets.join(" · ");
    $("#join-pool-k").textContent = fill(T.teamPool, { team: t.short });
    $("#join-pool").textContent = joinData.poolFmt[t.idx];
    if (amt) amt.value = "";
    say("");
    joinView();
    openDialog("join-dialog", b);
    if (conn) loadMine();
  }
  goBtn?.addEventListener("click", () => {
    if (!conn) {
      afterConnect = () => { openDialog("join-dialog"); joinView(); };
      $("#join-dialog").close();
      renderWalletList();
      openDialog("wallet-dialog", goBtn);
      return;
    }
    if (me && !me.claimed) return $("#join-dialog").close();
    const v = amount();
    if (!(v >= 1 && v <= maxStake())) return joinView();
    // every failure shows as "Join failed: <reason>. Try again." in the sheet
    if (busy) return; busy = true; goBtn.disabled = true; say(T.claimWorking);
    (async () => {
      try {
        const adding = addCur !== null;
        const { tx } = adding
          ? await post("/api/add", { wallet: conn.address, round: joinData.round, amount: v })
          : await post("/api/stake", { wallet: conn.address, team: joinTeam, round: joinData.round, amount: v });
        const s = await signAndSubmit(tx);
        $("#join-dialog").close();
        const sig = s.signature.slice(0, 12), team = S.teams[joinTeam];
        say(adding ? fill(T.toppedUp, { n: fmt(v), team, total: fmt(addCur + v), sig }) : fill(T.staked, { n: fmt(v), team, sig }), false, "#arena-msg");
        busy = false;
        await loadMine();
      } catch (e) {
        say(fill(T.joinFailed, { reason: reasonOf(e) }), true);
        report("join", e);
      } finally { busy = false; joinView(); }
    })();
  });

  // ---- Copy the full round id ----
  document.addEventListener("click", async (e) => {
    const b = e.target.closest && e.target.closest("[data-copy]");
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); } catch { return; }
    b.classList.add("done");
    const label = b.getAttribute("aria-label");
    b.setAttribute("aria-label", T.copied || "Copied");
    setTimeout(() => { b.classList.remove("done"); b.setAttribute("aria-label", label); }, 1500);
  });

  // ---- Pager: pages a table in place (the server renders every row; links work without this script) ----
  function pagerSetup(nav) {
    const table = document.getElementById(nav.dataset.pager);
    if (!table) return;
    const size = Number(nav.dataset.size) || 20, label = $(".pager-label", nav);
    const rows = () => $$("tbody > tr", table);
    const count = () => Math.max(1, Math.ceil(rows().length / size));
    let page = Number(nav.dataset.page) || 1;
    const href = (p) => { const u = new URL(location.href); if (p > 1) u.searchParams.set("page", String(p)); else u.searchParams.delete("page"); return u.pathname + u.search + u.hash; };
    function show(p, scroll) {
      page = Math.min(Math.max(1, p), count());
      const all = rows(), from = (page - 1) * size;
      all.forEach((tr, i) => { tr.hidden = i < from || i >= from + size; });
      nav.dataset.page = String(page);
      nav.hidden = all.length <= size;
      label.textContent = fill(T.pager.range, { from: all.length ? from + 1 : 0, to: Math.min(all.length, from + size), total: all.length });
      $$("[data-pager-go]", nav).forEach((b) => {
        const to = b.dataset.pagerGo === "prev" ? page - 1 : page + 1, off = to < 1 || to > count();
        if (off) { b.removeAttribute("href"); b.setAttribute("aria-disabled", "true"); b.setAttribute("role", "link"); b.tabIndex = 0; }
        else { b.href = href(to); b.removeAttribute("aria-disabled"); b.removeAttribute("role"); b.removeAttribute("tabindex"); }
      });
      if (scroll) {
        history.replaceState(null, "", href(page));
        (table.closest(".table-wrap") || table).scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    }
    nav.addEventListener("click", (e) => {
      const b = e.target.closest("[data-pager-go]");
      if (!b) return;
      e.preventDefault();
      if (b.getAttribute("aria-disabled") === "true") return;
      show(page + (b.dataset.pagerGo === "prev" ? -1 : 1), true);
    });
    nav.addEventListener("keydown", (e) => {
      const b = e.target.closest("[data-pager-go]");
      if (b && b.getAttribute("aria-disabled") === "true" && (e.key === "Enter" || e.key === " ")) e.preventDefault();
    });
    show(page, false);
    return { show: () => show(page, false) };
  }
  const pagers = $$("[data-pager]").map(pagerSetup).filter(Boolean);
  // Finished rounds: new rounds arrive at the top of page 1 once a minute; the page you are on stays. Skipped while a
  // check runs or shows its result, or while focus is in the table.
  const proofsTable = $("#proofs-table");
  if (proofsTable && pagers.length) setInterval(async () => {
    if (document.hidden || proofsTable.contains(document.activeElement) || $$(".check-out", proofsTable).some((o) => o.textContent.trim())) return;
    try {
      const html = await fetch("/proofs", { cache: "no-store" }).then((r) => r.text());
      const fresh = new DOMParser().parseFromString(html, "text/html").querySelector("#proofs-table tbody");
      const body = $("tbody", proofsTable);
      if (!fresh || !body || fresh.firstElementChild?.dataset.round === body.firstElementChild?.dataset.round) return;
      const known = new Set($$("tr", body).map((tr) => tr.dataset.round));
      [...fresh.children].reverse().forEach((tr) => { if (!known.has(tr.dataset.round)) body.prepend(document.importNode(tr, true)); });
      pagers.forEach((p) => p.show());
    } catch {}
  }, 60000);

  // ---- Small tooltips ([data-tip]): hover or keyboard focus shows them; on touch the first tap on a link shows the
  // tip and the second follows the link; a tap on a copy chip copies and shows the tip ----
  const coarse = matchMedia("(pointer: coarse)");
  let tipTimer = 0;
  document.addEventListener("click", (e) => {
    const el = e.target.closest && e.target.closest("[data-tip]");
    $$(".tip-on").forEach((x) => { if (x !== el) x.classList.remove("tip-on"); });
    if (!el || !coarse.matches) return;
    if (el.tagName === "A" && !el.classList.contains("tip-on")) e.preventDefault();
    el.classList.add("tip-on");
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => el.classList.remove("tip-on"), 3500);
  }, true);

  // ---- Rules: mark the section in view in the sidebar ----
  const docLinks = $$(".docs-side .docs-links a");
  if (docLinks.length && "IntersectionObserver" in window) {
    const secs = docLinks.map((a) => document.getElementById(a.getAttribute("href").slice(1))).filter(Boolean);
    const mark = (id) => docLinks.forEach((a) => a.setAttribute("aria-current", String(a.getAttribute("href") === `#${id}`)));
    const vis = new Map();
    const io = new IntersectionObserver((es) => {
      es.forEach((x) => vis.set(x.target.id, x.isIntersecting));
      const top = secs.find((x) => vis.get(x.id));
      if (top) mark(top.id);
    }, { rootMargin: "-90px 0px -55% 0px" });
    secs.forEach((x) => io.observe(x));
    if (secs[0]) mark(location.hash ? location.hash.slice(1) : secs[0].id);
    $$(".docs-mobile a").forEach((a) => a.addEventListener("click", () => a.closest("details").removeAttribute("open")));
  }

  // ---- Race Replay: search settled races by number or date (combobox with a listbox) ----
  const rIdx = $("#race-index") ? JSON.parse($("#race-index").textContent) : null;
  if (rIdx) {
    const q = $("#race-q"), list = $("#race-results"), count = $("#race-count");
    const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const norm = (v) => v.toLowerCase().replace(/[,.]/g, " ").replace(/\s+/g, " ").trim();
    let items = [], active = -1;
    function find(v) {
      const t = norm(v);
      if (!t) return rIdx.races.slice(0, 5);
      const n = /^(?:round\s*)?#?\s*(\d+)$/.exec(t);
      if (n) return rIdx.races.filter((r) => String(r.no).startsWith(n[1]));
      return rIdx.races.filter((r) => r.keys.some((k) => k.includes(t)));
    }
    function setActive(i) {
      active = i;
      $$("[role=option]", list).forEach((o, j) => o.setAttribute("aria-selected", String(j === i)));
      if (i >= 0 && items[i]) { q.setAttribute("aria-activedescendant", `race-opt-${i}`); $(`#race-opt-${i}`)?.scrollIntoView({ block: "nearest" }); }
      else q.removeAttribute("aria-activedescendant");
    }
    function render() {
      items = find(q.value);
      list.innerHTML = items.length
        ? items.map((r, i) => `<li id="race-opt-${i}" role="option" aria-selected="false" data-i="${i}"><b>${esc(r.label)}</b><span class="num">${esc(r.date)}</span><span class="race-won">${esc(r.won)}</span></li>`).join("")
        : `<li class="race-none" role="option" aria-disabled="true" aria-selected="false">${esc(rIdx.text.none)}</li>`;
      list.hidden = false; q.setAttribute("aria-expanded", "true");
      count.textContent = norm(q.value) ? (items.length === 1 ? rIdx.text.count1 : fill(rIdx.text.countN, { n: items.length })) : rIdx.text.recent;
      setActive(-1);
    }
    function close() { list.hidden = true; q.setAttribute("aria-expanded", "false"); setActive(-1); }
    function choose(r) { if (r) location.href = `/replay?round=${encodeURIComponent(r.id)}`; }
    q.addEventListener("focus", () => { q.select(); render(); });
    q.addEventListener("input", render);
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); if (list.hidden) render(); setActive(Math.min(items.length - 1, active + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(0, active - 1)); }
      else if (e.key === "Enter") { e.preventDefault(); choose(items[active >= 0 ? active : 0]); }
      else if (e.key === "Escape") { if (!list.hidden) { e.preventDefault(); close(); } }
    });
    list.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus in the box
    list.addEventListener("click", (e) => { const o = e.target.closest("[data-i]"); if (o) choose(items[Number(o.dataset.i)]); });
    q.addEventListener("blur", () => setTimeout(close, 120));
  }
})();
