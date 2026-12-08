// Race replay: steps through the saved checkpoints of the last round with a winner. Values come from /api/replay
// (computed by the server with the settlement's own scoring code); nothing is interpolated between checkpoints.
(() => {
  const open = document.getElementById("replay-open"), dlg = document.getElementById("replay");
  if (!open || !dlg) return;
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const utc = (t) => new Date(t * 1000).toISOString().slice(11, 16) + " UTC";
  const pct = (scaled) => (Number(scaled) / 1e6).toFixed(3); // same units as the Last result table (score x 100)
  const num = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  let data = null, timer = null;

  function rows(scores, max, winners) {
    return data.teams.map((name, i) => {
      const v = scores ? Number(scores[i]) : 0;
      const w = scores ? Math.round((Math.abs(v) / max) * 100) : 0;
      const cls = v < 0 ? "neg" : "pos";
      return `<tr class="${winners && winners.includes(i) ? "win" : ""}"><th>${esc(name)}</th><td class="bar"><i class="${cls}" style="width:${w}%"></i></td><td class="num ${scores ? cls : ""}">${scores ? pct(v) : "0.000"}</td></tr>`;
    }).join("");
  }
  function frame(i) {
    const max = Math.max(1, ...data.frames.flatMap((f) => f.scores.map((x) => Math.abs(Number(x)))));
    const f = i < 0 ? null : data.frames[i];
    dlg.querySelector(".rp-when").textContent = f ? `Price check ${f.k} of ${data.checkpoints}, ${utc(f.t)}` : `Start, ${utc(data.startTs)}: all teams level`;
    dlg.querySelector("tbody").innerHTML = rows(f && f.scores, max, null);
  }
  function result() {
    clearTimeout(timer);
    const max = Math.max(1, ...data.frames.flatMap((f) => f.scores.map((x) => Math.abs(Number(x)))));
    const last = data.frames[data.frames.length - 1];
    dlg.querySelector(".rp-when").textContent = `Final, ${utc(data.endTs)}`;
    dlg.querySelector("tbody").innerHTML = rows(last.scores, max, data.winners);
    const names = data.winners.map((i) => data.teams[i]).join(" and ");
    const who = data.winnerPlayers === 1 ? "1 player" : `${data.winnerPlayers} players`;
    const ex = `https://explorer.solana.com/tx/${data.settleSig}${data.cluster === "mainnet" ? "" : `?cluster=${data.cluster}`}`;
    dlg.querySelector(".rp-end").innerHTML = `
<p><b>${esc(names)} won.</b> Its backers (${who}${data.houseOnWinners ? " and the house" : ""}) split ${num(data.prize)} points: ${num(data.perPoint)} points back for each point entered.</p>
<p class="fine">Check it: the settlement fingerprint <code>${esc(data.settlementHash.slice(0, 10))}…${esc(data.settlementHash.slice(-6))}</code> is stored on-chain${data.settleSig ? ` (<a href="${ex}">transaction</a>)` : ""}. Download <a href="/rounds/${esc(data.roundId)}/settled.json">settled.json</a> and run <code>npm run round:verify -- settled.json ${esc(data.settlementHash)}</code> to recompute these scores; it prints MATCH.</p>`;
    dlg.querySelector(".rp-end").hidden = false;
    dlg.querySelector(".rp-skip").hidden = true;
    dlg.querySelector(".rp-again").hidden = false;
  }
  function play() {
    clearTimeout(timer);
    dlg.querySelector(".rp-end").hidden = true;
    dlg.querySelector(".rp-skip").hidden = false;
    dlg.querySelector(".rp-again").hidden = true;
    const step = Math.max(600, Math.floor(26000 / data.frames.length)); // about 30 seconds in all
    let i = -1;
    frame(i);
    const next = () => { i++; if (i >= data.frames.length) return result(); frame(i); timer = setTimeout(next, i === data.frames.length - 1 ? 1500 : step); };
    timer = setTimeout(next, 2000);
  }
  function shell() {
    dlg.innerHTML = `
<div class="rp-head"><h2>Race replay <span class="when">Round ${esc(data.roundId)}, ${utc(data.startTs)} to ${utc(data.endTs)}</span></h2></div>
<p class="rp-when muted"></p>
<p class="fine">Score if the race ended here</p>
<table class="standings"><tbody></tbody></table>
<div class="rp-end" hidden></div>
<p class="rp-actions"><button class="rp-skip ghost">Skip to result</button><button class="rp-again ghost" hidden>Watch again</button><button class="rp-close">Close replay</button></p>`;
    dlg.querySelector(".rp-skip").onclick = result;
    dlg.querySelector(".rp-again").onclick = play;
    dlg.querySelector(".rp-close").onclick = () => dlg.close();
  }
  dlg.addEventListener("close", () => clearTimeout(timer));
  open.onclick = async () => {
    open.disabled = true;
    try {
      if (!data || data.roundId !== open.dataset.round) {
        const r = await fetch("/api/replay");
        if (!r.ok) throw new Error("Replay is not available right now.");
        data = await r.json();
      }
      shell();
      dlg.showModal();
      play();
    } catch (e) {
      const m = document.getElementById("msg"); m.hidden = false; m.className = "msg err"; m.textContent = e.message;
    } finally { open.disabled = false; }
  };
})();
