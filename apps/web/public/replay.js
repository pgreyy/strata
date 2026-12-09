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

  const signedPct = (frac, dp = 2) => { const v = Number(frac) * 100; return Math.abs(v) < 0.5 * 10 ** -dp ? (0).toFixed(dp) + "%" : `${v > 0 ? "+" : ""}${v.toFixed(dp)}%`; };
  function rows(f, max, winners) {
    return data.teams.map((name, i) => {
      const v = f ? Number(f.scores[i]) : 0;
      const w = f ? Math.round((Math.abs(v) / max) * 100) : 0;
      const cls = v < 0 ? "neg" : "pos";
      return `<tr class="${winners && winners.includes(i) ? "win" : ""}"><th>${esc(name)}<small>price move ${f ? signedPct(f.moves[i]) : "0.00%"}</small></th><td class="bar"><i class="${cls}" style="width:${w}%"></i></td><td class="num ${f ? cls : ""}">${f ? pct(v) : "0.000"}</td></tr>`;
    }).join("");
  }
  function breakdown() {
    const r = data.results;
    return `<div class="rp-table"><table class="breakdown"><thead><tr><th>Team</th><td class="num">Return</td><td class="num">Max drop</td><td class="num">Risk<br>scale</td><td class="num">Bonus</td><td class="num">Score</td></tr></thead><tbody>${data.teams.map((name, i) => `
<tr class="${data.winners.includes(i) ? "win" : ""}"><th>${esc(name)}</th><td class="num">${signedPct(r[i].twapReturn, 3)}</td><td class="num">${(Number(r[i].mdd) * 100).toFixed(3)}%</td><td class="num">${Number(r[i].kappa).toFixed(3)}</td><td class="num">${Number(r[i].bonus) ? signedPct(r[i].bonus, 3) : "none"}</td><td class="num">${pct(r[i].scoreScaled)}</td></tr>`).join("")}</tbody></table></div>
<p class="fine">Score = risk scale x (return minus ${esc(data.lambdaDd)} x max drop) + bonus, shown x 100. Return is the average of the last 3 price checks against the start; max drop is the biggest fall from a high during the race. These are the settled values.</p>`;
  }
  function frame(i) {
    const max = Math.max(1, ...data.frames.flatMap((f) => f.scores.map((x) => Math.abs(Number(x)))));
    const f = i < 0 ? null : data.frames[i];
    dlg.querySelector(".rp-when").textContent = f ? `Price check ${f.k} of ${data.checkpoints}, ${utc(f.t)}` : `Start, ${utc(data.startTs)}: all teams level`;
    dlg.querySelector(".rp-live tbody").innerHTML = rows(f, max, null);
  }
  function result() {
    clearTimeout(timer);
    const max = Math.max(1, ...data.frames.flatMap((f) => f.scores.map((x) => Math.abs(Number(x)))));
    const last = data.frames[data.frames.length - 1];
    dlg.querySelector(".rp-when").textContent = `Final, ${utc(data.endTs)}`;
    dlg.querySelector(".rp-live tbody").innerHTML = rows(last, max, data.winners);
    const names = data.winners.map((i) => data.teams[i]).join(" and ");
    const who = data.winnerPlayers === 1 ? "1 player" : `${data.winnerPlayers} players`;
    const ex = `https://explorer.solana.com/tx/${data.settleSig}${data.cluster === "mainnet" ? "" : `?cluster=${data.cluster}`}`;
    dlg.querySelector(".rp-end").innerHTML = `
<p><b>${esc(names)} won.</b> Its backers (${data.winnerPlayers === 0 ? "the house only" : `${who}${data.houseOnWinners ? " and the house" : ""}`}) split ${num(data.prize)} points: ${num(data.perPoint)} points back for each point entered.</p>
${breakdown()}
<p class="check"><button class="check-result ghost" data-round="${esc(data.roundId)}" data-hash="${esc(data.settlementHash)}"${data.settleSig ? ` data-tx="${esc(ex)}"` : ""}>Check this result</button> <span class="check-out" role="status"></span></p>
<p class="fine">The check reruns the scoring code in your browser on every saved price (<a href="/rounds/${esc(data.roundId)}/settled.json">settled.json</a>) and compares the fingerprint with the one stored on-chain. From a terminal: <code>npm run round:verify -- settled.json ${esc(data.settlementHash)}</code> prints MATCH.</p>`;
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
<p class="fine">Score if the race ended here. Small number: each team's price move since the start (Fade the Crowd counts falls as gains).</p>
<table class="standings rp-live"><tbody></tbody></table>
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
