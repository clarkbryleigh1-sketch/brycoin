let currentUser = null;
let miningKey = null;
let poolId = null;

function log(msg) {
  const el = document.getElementById("log");
  el.textContent += msg + "\n";
  el.scrollTop = el.scrollHeight;
}

async function postJSON(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json();
}

document.getElementById("regBtn").onclick = async () => {
  const username = document.getElementById("regUser").value;
  const password = document.getElementById("regPass").value;

  const resp = await postJSON("/api/register", { username, password });
  log("Register: " + (resp.message || resp.status));
};

document.getElementById("loginBtn").onclick = async () => {
  const username = document.getElementById("loginUser").value;
  const password = document.getElementById("loginPass").value;

  const resp = await postJSON("/api/login", { username, password });
  if (resp.status !== "ok") {
    log("Login: " + (resp.message || resp.status));
    return;
  }

  currentUser = username;
  miningKey = resp.miningKey;
  poolId = resp.poolId;

  document.getElementById("miningKey").textContent = miningKey;
  document.getElementById("poolName").textContent = poolId || "solo";

  await updateBalance();
  log("Logged in as " + username);
};

async function updateBalance() {
  if (!currentUser) return;
  const resp = await postJSON("/api/balance", { username: currentUser });
  if (resp.status === "ok") {
    document.getElementById("balanceValue").textContent = resp.balanceBry;
  }
}

document.getElementById("mineBtn").onclick = () => {
  if (!currentUser) {
    log("Login first");
    return;
  }
  // pass username + miningKey via query so miner can prefill
  const url = `/mine?u=${encodeURIComponent(currentUser)}&k=${encodeURIComponent(miningKey)}&p=${encodeURIComponent(poolId || "")}`;
  window.location.href = url;
};

document.getElementById("bonusBtn").onclick = async () => {
  if (!currentUser) {
    log("Login first");
    return;
  }
  const resp = await postJSON("/api/store/buyBonus", { username: currentUser });
  log(resp.message || resp.status);
  await updateBalance();
};