let mining = false;
let stats = { totalHashes: 0, totalCorrect: 0 };

function log(msg) {
  const el = document.getElementById("log");
  el.textContent += msg + "\n";
  el.scrollTop = el.scrollHeight;
}

// same BryHash as backend, but in pure JS
function bryHash(str) {
  let h1 = 0x12345678;
  let h2 = 0x9abcdef0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = (h1 ^ c) >>> 0;
    h1 = ((h1 << 5) | (h1 >>> 27)) >>> 0;
    h2 = (h2 + c * 17) >>> 0;
    h2 = ((h2 << 3) | (h2 >>> 29)) >>> 0;
  }
  const x = (h1 ^ h2) >>> 0;
  return x.toString(16).padStart(8, "0");
}

function randomHex(len) {
  let out = "";
  for (let i = 0; i < len; i++) {
    const v = Math.floor(Math.random() * 16);
    out += v.toString(16);
  }
  return out;
}

function getQueryParam(name) {
  const params = new URLSearchParams(window.location.search);
  return params.get(name);
}

window.addEventListener("load", () => {
  const u = getQueryParam("u");
  const k = getQueryParam("k");
  const p = getQueryParam("p");

  if (u) document.getElementById("username").value = u;
  if (k) document.getElementById("miningKey").value = k;
  if (p) document.getElementById("poolId").value = p;
});

async function mineBatch(username, miningKey, poolId, threads) {
  const nonces = [];
  let correct = 0;
  const start = performance.now();

  const perThread = 64;

  for (let t = 0; t < threads; t++) {
    for (let i = 0; i < perThread; i++) {
      const nonce = randomHex(16);
      const h = bryHash(nonce + ":" + username);
      stats.totalHashes++;
      if (h.startsWith("0")) {
        correct++;
        stats.totalCorrect++;
        nonces.push(nonce);
      }
    }
  }

  const end = performance.now();
  const seconds = (end - start) / 1000;
  const batchHashes = threads * perThread;
  const hps = seconds > 0 ? Math.round(batchHashes / seconds) : 0;

  document.getElementById("hps").textContent = hps + " H/s";
  document.getElementById("correct").textContent = correct.toString();

  if (nonces.length === 0) return;

  const resp = await fetch("/api/mine", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username,
      miningKey,
      nonces,
      correctHashes: correct,
      totalHashes: batchHashes,
      poolId
    })
  }).then(r => r.json());

  if (resp.status !== "ok") {
    log("Mine: " + (resp.message || resp.status));
    return;
  }

  document.getElementById("progress").textContent = resp.miniProgress;
  document.getElementById("target").textContent = resp.miniTarget;
}

async function updateRoundStatus() {
  const d = await fetch("/api/roundStatus").then(r => r.json());
  if (d.leaderType === "pool" && d.leaderName) {
    document.getElementById("leader").textContent =
      `pool (${d.leaderName}) is winning with ${d.leaderCorrect} correct hashes`;
  } else if (d.leaderType === "user" && d.leaderName) {
    document.getElementById("leader").textContent =
      `${d.leaderName} is winning with ${d.leaderCorrect} correct hashes`;
  } else {
    document.getElementById("leader").textContent = "no leader yet";
  }
}

document.getElementById("startBtn").onclick = async () => {
  const username = document.getElementById("username").value;
  const miningKey = document.getElementById("miningKey").value;
  const poolId = document.getElementById("poolId").value || null;
  const threads = parseInt(document.getElementById("threads").value || "2", 10);

  if (!username || !miningKey) {
    log("Enter username + mining key");
    return;
  }

  if (poolId) {
    await fetch("/api/joinPool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, poolId })
    });
  }

  mining = true;
  stats = { totalHashes: 0, totalCorrect: 0 };

  async function loop() {
    while (mining) {
      await mineBatch(username, miningKey, poolId, threads);
      await updateRoundStatus();
    }
  }

  loop();
};

document.getElementById("stopBtn").onclick = async () => {
  mining = false;
  const username = document.getElementById("username").value;
  if (!username) return;
  const resp = await fetch("/api/stopMining", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username })
  }).then(r => r.json());
  log(`Partial payout: ${resp.payoutBry || 0} Bry (completion ${resp.completion || 0})`);
};