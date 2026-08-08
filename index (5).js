const express = require("express");
const path = require("path");
const crypto = require("crypto");
const sqlite3 = require("sqlite3").verbose();

const app = express();
app.use(express.json());

// --- SQLite Init ---
const db = new sqlite3.Database("brycoin.db");

// --- Create tables ---
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      username TEXT PRIMARY KEY,
      passwordHash TEXT,
      miningKey TEXT,
      blockBonus INTEGER,
      poolId TEXT,
      miniProgress INTEGER,
      miniTarget INTEGER,
      createdAt INTEGER
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS balances (
      username TEXT PRIMARY KEY,
      balance REAL,
      lastUpdated INTEGER
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS rounds (
      id TEXT PRIMARY KEY,
      startTime INTEGER,
      endTime INTEGER
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS roundStats (
      roundId TEXT,
      key TEXT,
      totalHashes INTEGER,
      totalCorrect INTEGER,
      PRIMARY KEY (roundId, key)
    )
  `);
});

// --- Constants ---
const MINI_REWARD = 0.25;
const FULL_REWARD = 10;
const BONUS_MULT = 1.25;
const POOLS = ["brycoin_pool", "crypto_cool", "bytes_the_hash"];
const ROUND_LENGTH_MS = 10 * 60 * 1000;

// --- BryHash ---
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

function hashPassword(pw) {
  return crypto.createHash("sha256").update(pw).digest("hex");
}
function genMiningKey() {
  return crypto.randomBytes(8).toString("hex");
}

// --- SQLite Helpers (Promise wrappers) ---
function getUser(username) {
  return new Promise((resolve, reject) => {
    db.get("SELECT * FROM users WHERE username = ?", [username], (err, row) => {
      if (err) reject(err);
      else resolve(row || null);
    });
  });
}

function setUser(username, data) {
  return new Promise((resolve, reject) => {
    db.get("SELECT username FROM users WHERE username = ?", [username], (err, row) => {
      if (err) return reject(err);

      if (!row) {
        db.run(`
          INSERT INTO users (username, passwordHash, miningKey, blockBonus, poolId, miniProgress, miniTarget, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          username,
          data.passwordHash,
          data.miningKey,
          data.blockBonus,
          data.poolId,
          data.miniProgress,
          data.miniTarget,
          data.createdAt
        ],
        err2 => err2 ? reject(err2) : resolve());
      } else {
        db.run(`
          UPDATE users SET
            passwordHash=?, miningKey=?, blockBonus=?, poolId=?, miniProgress=?, miniTarget=?, createdAt=?
          WHERE username=?
        `,
        [
          data.passwordHash,
          data.miningKey,
          data.blockBonus,
          data.poolId,
          data.miniProgress,
          data.miniTarget,
          data.createdAt,
          username
        ],
        err2 => err2 ? reject(err2) : resolve());
      }
    });
  });
}

function getBalance(username) {
  return new Promise((resolve, reject) => {
    db.get("SELECT balance FROM balances WHERE username = ?", [username], (err, row) => {
      if (err) reject(err);
      else resolve(row ? row.balance : 0);
    });
  });
}

function setBalance(username, bry) {
  return new Promise((resolve, reject) => {
    db.run(`
      INSERT INTO balances (username, balance, lastUpdated)
      VALUES (?, ?, ?)
      ON CONFLICT(username) DO UPDATE SET balance = excluded.balance, lastUpdated = excluded.lastUpdated
    `,
    [username, bry, Date.now()],
    err => err ? reject(err) : resolve());
  });
}

function getCurrentRound() {
  return new Promise((resolve, reject) => {
    db.get("SELECT * FROM rounds WHERE id='current'", [], (err, row) => {
      if (err) return reject(err);

      if (!row) {
        const now = Date.now();
        db.run(
          "INSERT INTO rounds (id, startTime, endTime) VALUES ('current', ?, ?)",
          [now, now + ROUND_LENGTH_MS],
          err2 => err2 ? reject(err2) : resolve({ id: "current", startTime: now, endTime: now + ROUND_LENGTH_MS })
        );
      } else {
        resolve(row);
      }
    });
  });
}

function resetRound() {
  return new Promise((resolve, reject) => {
    const now = Date.now();
    db.run(
      "UPDATE rounds SET startTime=?, endTime=? WHERE id='current'",
      [now, now + ROUND_LENGTH_MS],
      err => err ? reject(err) : resolve({ id: "current", startTime: now, endTime: now + ROUND_LENGTH_MS })
    );
  });
}

// --- Static files ---
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.get("/main.js", (req, res) => res.sendFile(path.join(__dirname, "main.js")));
app.get("/mine", (req, res) => res.sendFile(path.join(__dirname, "mining.html")));
app.get("/mining.js", (req, res) => res.sendFile(path.join(__dirname, "mining.js")));

// --- Auth ---
app.post("/api/register", async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.json({ status: "error", message: "Missing fields" });

  if (await getUser(username)) return res.json({ status: "error", message: "User exists" });

  const user = {
    passwordHash: hashPassword(password),
    miningKey: genMiningKey(),
    blockBonus: 0,
    poolId: null,
    miniProgress: 0,
    miniTarget: 100,
    createdAt: Date.now()
  };

  await setUser(username, user);
  await setBalance(username, 0);

  res.json({ status: "ok", message: "Registered" });
});

app.post("/api/login", async (req, res) => {
  const { username, password } = req.body;
  const user = await getUser(username);
  if (!user) return res.json({ status: "error", message: "User not found" });
  if (hashPassword(password) !== user.passwordHash)
    return res.json({ status: "error", message: "Wrong password" });

  res.json({
    status: "ok",
    miningKey: user.miningKey,
    poolId: user.poolId,
    miniTarget: user.miniTarget,
    blockBonus: !!user.blockBonus
  });
});

// --- Balance ---
app.post("/api/balance", async (req, res) => {
  const { username } = req.body;
  const bry = await getBalance(username);
  res.json({ status: "ok", balanceBry: bry.toFixed(12) });
});

// --- Join pool ---
app.post("/api/joinPool", async (req, res) => {
  const { username, poolId } = req.body;
  const user = await getUser(username);
  if (!user) return res.json({ status: "error", message: "User not found" });
  if (poolId && !POOLS.includes(poolId))
    return res.json({ status: "error", message: "Invalid pool" });

  user.poolId = poolId || null;
  await setUser(username, user);
  res.json({ status: "ok", poolId: user.poolId });
});

// --- Store ---
app.post("/api/store/buyBonus", async (req, res) => {
  const { username } = req.body;
  const user = await getUser(username);
  if (!user) return res.json({ status: "error", message: "User not found" });
  if (user.blockBonus) return res.json({ status: "error", message: "Bonus already active" });

  const bal = await getBalance(username);
  if (bal < 20000) return res.json({ status: "error", message: "Not enough Brycoin" });

  await setBalance(username, bal - 20000);
  user.blockBonus = 1;
  await setUser(username, user);

  res.json({ status: "ok", message: "25% bonus purchased" });
});

// --- Mining ---
app.post("/api/mine", async (req, res) => {
  const { username, miningKey, nonces, correctHashes, totalHashes, poolId } = req.body;
  const user = await getUser(username);
  if (!user) return res.json({ status: "error", message: "User not found" });
  if (user.miningKey !== miningKey)
    return res.json({ status: "error", message: "Bad mining key" });

  if (!Array.isArray(nonces) || nonces.length === 0)
    return res.json({ status: "error", message: "No nonces" });

  let sampleCorrect = 0;
  for (let i = 0; i < nonces.length; i += 8) {
    const h = bryHash(nonces[i] + ":" + username);
    if (h.startsWith("0")) sampleCorrect++;
  }
  if (sampleCorrect === 0)
    return res.json({ status: "error", message: "Invalid sample" });

  const target = user.miniTarget || 100;
  let progress = user.miniProgress || 0;
  progress += correctHashes;

  let payout = 0;
  if (progress >= target) {
    let base = MINI_REWARD;
    if (user.blockBonus) base *= BONUS_MULT;
    payout += base;
    progress -= target;
  }

  user.miniProgress = progress;

  if (poolId && POOLS.includes(poolId)) {
    user.poolId = poolId;
  }

  await setUser(username, user);

  if (payout > 0) {
    const bal = await getBalance(username);
    await setBalance(username, bal + payout);
  }

  const round = await getCurrentRound();

  const key = user.poolId ? `pool:${user.poolId}` : `user:${username}`;

  db.get(
    "SELECT * FROM roundStats WHERE roundId=? AND key=?",
    [round.id, key],
    (err, existing) => {
      if (!existing) {
        db.run(
          "INSERT INTO roundStats (roundId, key, totalHashes, totalCorrect) VALUES (?, ?, ?, ?)",
          [round.id, key, totalHashes, correctHashes]
        );
      } else {
        db.run(
          "UPDATE roundStats SET totalHashes = totalHashes + ?, totalCorrect = totalCorrect + ? WHERE roundId=? AND key=?",
          [totalHashes, correctHashes, round.id, key]
        );
      }
    }
  );

  res.json({
    status: "ok",
    miniProgress: user.miniProgress,
    miniTarget: target,
    payoutBry: payout
  });
});

// --- Stop mining ---
app.post("/api/stopMining", async (req, res) => {
  const { username } = req.body;
  const user = await getUser(username);
  if (!user) return res.json({ status: "error", message: "User not found" });

  const target = user.miniTarget || 100;
  const progress = user.miniProgress || 0;
  if (progress <= 0) return res.json({ status: "ok", message: "No progress" });

  const completion = progress / target;
  let base = MINI_REWARD * completion;
  if (user.blockBonus) base *= BONUS_MULT;

  const bal = await getBalance(username);
  await setBalance(username, bal + base);

  user.miniProgress = 0;
  await setUser(username, user);

  res.json({
    status: "ok",
    payoutBry: base,
    completion
  });
});

// --- Round status ---
app.get("/api/roundStatus", async (req, res) => {
  const round = await getCurrentRound();

  db.all("SELECT * FROM roundStats WHERE roundId=?", [round.id], (err, rows) => {
    let bestKey = null;
    let bestCorrect = 0;

    for (const r of rows) {
      if (r.totalCorrect > bestCorrect) {
        bestCorrect = r.totalCorrect;
        bestKey = r.key;
      }
    }

    let leaderType = null;
    let leaderName = null;

    if (bestKey) {
      if (bestKey.startsWith("pool:")) {
        leaderType = "pool";
        leaderName = bestKey.split(":")[1];
      } else {
        leaderType = "user";
        leaderName = bestKey.split(":")[1];
      }
    }

    res.json({
      status: "ok",
      roundId: round.id,
      endTime: round.endTime,
      leaderType,
      leaderName,
      leaderCorrect: bestCorrect
    });
  });
});

// --- Finalize round ---
app.post("/api/finalizeRound", async (req, res) => {
  const round = await getCurrentRound();
  if (Date.now() < round.endTime)
    return res.json({ status: "error", message: "Round not finished yet" });

  db.all("SELECT * FROM roundStats WHERE roundId=?", [round.id], async (err, rows) => {
    let bestKey = null;
    let bestCorrect = 0;

    for (const r of rows) {
      if (r.totalCorrect > bestCorrect) {
        bestCorrect = r.totalCorrect;
        bestKey = r.key;
      }
    }

    if (!bestKey) {
      await resetRound();
      return res.json({ status: "ok", message: "No winner, new round started" });
    }

    if (bestKey.startsWith("user:")) {
      const username = bestKey.split(":")[1];
      const user = await getUser(username);
      let reward = FULL_REWARD;
      if (user && user.blockBonus) reward *= BONUS_MULT;
      const bal = await getBalance(username);
      await setBalance(username, bal + reward);
    } else {
      const poolId = bestKey.split(":")[1];
      db.all("SELECT username FROM users WHERE poolId=?", [poolId], async (err2, members) => {
        if (members.length > 0) {
          const per = FULL_REWARD / members.length;
          for (const m of members) {
            const user = await getUser(m.username);
            let reward = per;
            if (user && user.blockBonus) reward *= BONUS_MULT;
            const bal = await getBalance(m.username);
            await setBalance(m.username, bal + reward);
          }
        }
      });
    }

    await resetRound();
    res.json({ status: "ok", message: "Round finalized, new round started" });
  });
});

const PORT = 20170;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Brycoin running on port ${PORT}`);
});