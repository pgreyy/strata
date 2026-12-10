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
  }, 1000);
  if (onArena) setInterval(() => { if (!document.hidden && idle()) location.reload(); }, 60000);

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
    let signed;
    try { signed = await conn.sign(b64ToBytes(b64)); } catch (e) { const w = e instanceof Error ? e : new Error(String(e?.message || e)); w.wallet = true; throw w; }
    return post("/api/submit", { tx: bytesToB64(signed) });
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
  function markBacked(team, amount) {
    $$(".join-btn").forEach((b) => {
      const card = b.closest(".team-card");
      if (Number(b.dataset.team) === team) {
        card.classList.add("backed");
        b.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> Backed: ${fmt(amount)} pts`;
        b.disabled = true;
      } else {
        b.disabled = true;
        b.title = "One team per wallet per round";
      }
    });
  }
  async function run(btn, fn, where) {
    if (busy) return; busy = true; btn.disabled = true; say("Check your wallet to approve.", false, where);
    try { await fn(); } catch (e) { if (isNetworkError(e)) walletError(e); else say(friendly(e), true, where); btn.disabled = false; } finally { busy = false; }
  }

  // ---- Claim (once per wallet) ----
  async function claim(btn, where) {
    await run(btn, async () => {
      const { tx } = await post("/api/claim", { wallet: conn.address });
      const s = await signAndSubmit(tx);
      say(fill(T.claimed, { sig: s.signature.slice(0, 12) }), false, where);
      await loadMine();
    }, where);
  }
  // the primary button beside the wallet: "Claim 500 free points" until claimed, then a grey Deposit that is not live
  const pbtn = $("#primary-btn");
  function primaryState(claimed) {
    if (!pbtn) return;
    pbtn.hidden = false;
    const long = $(".pb-long", pbtn), shortL = $(".pb-short", pbtn);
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
  pbtn?.addEventListener("click", () => { if (conn && pbtn.dataset.mode === "claim" && !busy) claim(pbtn, "#arena-msg"); });

  // ---- Stake ----
  const joinData = $("#join-data") ? JSON.parse($("#join-data").textContent) : null;
  let joinTeam = null;
  const amt = $("#stake-amt"), goLabel = $("#join-go-label"), goBtn = $("#join-go");
  const maxStake = () => Math.max(0, Math.floor(Number(me?.stakeable || 0)));
  function amount() { const v = Number(amt?.value); return Number.isInteger(v) ? v : NaN; }
  function joinView() {
    if (!joinData) return;
    const claimStep = $("#claim-step"), stakeStep = $("#stake-step");
    $("#join-bal").textContent = conn && me ? `${fmt(me.points)} pts` : "n/a";
    if (!conn) {
      claimStep.hidden = true; stakeStep.hidden = true;
      goLabel.textContent = T.connect; goBtn.disabled = false; return;
    }
    if (!me) { goBtn.disabled = true; return; }
    if (!me.claimed) {
      claimStep.hidden = false; stakeStep.hidden = true;
      goLabel.textContent = T.close; goBtn.disabled = false; return;
    }
    claimStep.hidden = true; stakeStep.hidden = false;
    const max = maxStake();
    amt.max = String(max);
    $("#stake-help").textContent = max >= 1 ? fill(T.amountHelp, { max: fmt(max) }) : T.noBalance;
    const v = amount();
    const ok = max >= 1 && v >= 1 && v <= max;
    amt.setAttribute("aria-invalid", String(!!amt.value && !ok));
    goLabel.textContent = ok ? fill(T.stake, { n: fmt(v) }) : T.stakeEmpty;
    goBtn.disabled = !ok || busy;
  }
  amt?.addEventListener("input", joinView);
  $$(".pct").forEach((b) => b.addEventListener("click", () => {
    const max = maxStake();
    if (max < 1) return;
    amt.value = String(Math.max(1, Math.floor((max * Number(b.dataset.pct)) / 100)));
    joinView();
  }));
  $$(".join-btn").forEach((b) => b.addEventListener("click", () => {
    const t = joinData?.teams.find((x) => x.idx === Number(b.dataset.team));
    if (!t) return;
    joinTeam = t.idx;
    $("#join-team").textContent = t.short;
    $("#join-assets").textContent = t.assets.join(" · ");
    $("#join-pool-k").textContent = fill(T.teamPool, { team: t.short });
    $("#join-pool").textContent = joinData.poolFmt[t.idx];
    if (amt) amt.value = "";
    say("");
    joinView();
    openDialog("join-dialog", b);
    if (conn) loadMine();
  }));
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
    run(goBtn, async () => {
      const { tx } = await post("/api/stake", { wallet: conn.address, team: joinTeam, round: joinData.round, amount: v });
      const s = await signAndSubmit(tx);
      $("#join-dialog").close();
      say(fill(T.staked, { n: fmt(v), team: S.teams[joinTeam], sig: s.signature.slice(0, 12) }), false, "#arena-msg");
      await loadMine();
    });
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

  // ---- Replay: the round picker loads on change ----
  $("#round-pick")?.addEventListener("change", (e) => e.target.form.submit());
})();
