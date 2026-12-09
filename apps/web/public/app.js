// Wallet, sponsored join and collect, live countdowns. The page is fully usable to read without this script.
(() => {
  const $ = (s) => document.querySelector(s);
  const S = window.STRATA || {};
  let wallet = null, provider = null;
  const msg = (t, err) => { const m = $("#msg"); m.hidden = !t; m.textContent = t || ""; m.className = "msg" + (err ? " err" : ""); };
  const fmt = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`; };
  let reloaded = false;
  setInterval(() => {
    const now = Math.floor(Date.now() / 1000);
    document.querySelectorAll("[data-until]").forEach((el) => {
      const left = Number(el.dataset.until) - now;
      el.textContent = fmt(left);
      if (left <= -5 && !reloaded) { reloaded = true; setTimeout(() => location.reload(), 3000); }
    });
  }, 1000);
  setInterval(() => { if (!document.hidden && !busy) location.reload(); }, 60000);

  const getProvider = () => window.phantom?.solana || window.solflare || window.backpack || window.solana || null;
  const b64ToBytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const bytesToB64 = (u) => { let s = ""; u.forEach((x) => (s += String.fromCharCode(x))); return btoa(s); };
  async function post(path, body) {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: "bad response" }));
    if (!r.ok) throw new Error(j.error || `error ${r.status}`);
    return j;
  }
  let busy = false;
  async function signAndSubmit(b64) {
    const tx = solanaWeb3.Transaction.from(b64ToBytes(b64));
    const signed = await provider.signTransaction(tx);
    return post("/api/submit", { tx: bytesToB64(signed.serialize({ requireAllSignatures: false })) });
  }
  function openInWallet() {
    const u = encodeURIComponent(location.href), ref = encodeURIComponent(location.origin);
    msg("");
    const m = $("#msg"); m.hidden = false; m.className = "msg";
    m.innerHTML = `No Solana wallet found in this browser. Open this page in <a href="https://phantom.app/ul/browse/${u}?ref=${ref}">Phantom</a> or <a href="https://solflare.com/ul/v1/browse/${u}?ref=${ref}">Solflare</a>.`;
  }
  async function connect() {
    provider = getProvider();
    if (!provider) return openInWallet(), null;
    const r = await provider.connect();
    wallet = (r?.publicKey || provider.publicKey).toString();
    const b = $("#wallet"); b.textContent = `Connected ${wallet.slice(0, 4)}…${wallet.slice(-4)}`; b.classList.remove("btn-primary"); b.disabled = true;
    document.body.classList.add("connected"); // step 2: the join buttons appear
    msg("Wallet connected. Pick a team below.");
    await loadMine();
    return wallet;
  }
  async function loadMine() {
    if (!wallet) return;
    const r = await fetch(`/api/me?wallet=${wallet}`).then((x) => x.json()).catch(() => ({ entries: [] }));
    const list = $("#mine-list"); list.innerHTML = "";
    const names = ["Wall Street Vault", "Trend Leaders", "Micro-Cap Pack", "Fade the Crowd"];
    for (const e of r.entries || []) {
      const li = document.createElement("li");
      const state = e.claimed ? "collected" : e.status === "open" ? "in play" : e.status === "cancelledRefundable" ? "refund ready" : e.won ? "won" : "lost";
      li.innerHTML = `<span>Round ${e.id}: ${names[e.team]}, ${e.amount} points, ${state}</span>`;
      if (e.collectable) {
        const b = document.createElement("button"); b.className = "btn btn-primary"; b.textContent = e.status === "cancelledRefundable" ? "Collect refund" : "Collect win";
        b.onclick = () => run(b, async () => { const { tx } = await post("/api/collect", { wallet, round: e.id }); const s = await signAndSubmit(tx); msg(`Collected. Transaction ${s.signature.slice(0, 12)}…`); await loadMine(); });
        li.appendChild(b);
      }
      if (e.id === S.open) document.querySelectorAll(".join").forEach((b) => { b.disabled = true; if (Number(b.dataset.team) === e.team) { b.textContent = "Joined"; b.closest(".lane").classList.add("picked"); } });
      list.appendChild(li);
    }
    $("#mine").hidden = !(r.entries || []).length;
  }
  async function run(btn, fn) {
    if (busy) return; busy = true; btn.disabled = true; msg("Check your wallet to approve.");
    try { await fn(); } catch (e) { msg(e.message || String(e), true); btn.disabled = false; } finally { busy = false; }
  }
  $("#wallet").onclick = () => connect().catch((e) => msg(e.message, true));
  document.querySelectorAll(".join").forEach((b) => (b.onclick = () => run(b, async () => {
    if (!wallet && !(await connect())) throw new Error("Connect a wallet first.");
    const team = Number(b.dataset.team);
    const { tx } = await post("/api/join", { wallet, team, round: S.open });
    const s = await signAndSubmit(tx);
    msg(`You joined ${S.teams[team]} with 100 points. Transaction ${s.signature.slice(0, 12)}…`);
    await loadMine();
  })));
  const p = getProvider();
  if (p?.isConnected || p?.publicKey) connect().catch(() => {});
  else p?.connect?.({ onlyIfTrusted: true }).then(() => connect()).catch(() => {});
})();
