// "Check this result": loads the round's published files and the scoring engine's own modules, rescores every team
// from the saved prices in this browser, and compares the recomputed settlement fingerprint with the one stored on-chain.
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = (h) => `${h.slice(0, 10)}...${h.slice(-6)}`;
const tell = (round, state) => document.dispatchEvent(new CustomEvent("strata:check", { detail: { round, state } }));

async function getJson(url) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url} is not available`);
  return r.json();
}

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest && ev.target.closest(".check-result");
  if (!b) return;
  const out = b.parentElement.querySelector(".check-out");
  const { round, hash, tx } = b.dataset;
  b.disabled = true;
  tell(round, "running");
  out.className = "check-out muted";
  out.textContent = "Recomputing in your browser...";
  try {
    const [{ verifySettlement }, draft, settled] = await Promise.all([
      import("/engine/index.ts"), getJson(`/rounds/${round}/snapshot.json`), getJson(`/rounds/${round}/settled.json`),
    ]);
    // snapshot.json is the draft as published at creation: { snapshot, snapshotHash }
    const v = verifySettlement(draft.snapshot, settled.payload);
    const link = tx ? ` <a href="${esc(tx)}">Settlement transaction</a>` : "";
    if (v.ok && v.hash === hash) {
      out.className = "check-out ok";
      out.innerHTML = `<b>MATCH</b>: every score rebuilt from settled.json gives fingerprint <code>${esc(short(v.hash))}</code>, the one stored on-chain.${link}`;
      tell(round, "ok");
    } else {
      out.className = "check-out err";
      tell(round, "bad");
      out.innerHTML = `<b>NO MATCH</b>: recomputed <code>${esc(short(v.hash))}</code>, on-chain <code>${esc(short(hash))}</code>. ${esc(v.problems.join("; "))}${link}`;
    }
  } catch (e) {
    out.className = "check-out err";
    out.textContent = `Could not run the check: ${e.message}`;
    tell(round, "idle");
  } finally { b.disabled = false; }
});
