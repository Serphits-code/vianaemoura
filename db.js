const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'painel.db');

const PLANNED_FIELDS = ['cadastros', 'montados', 'avaliados', 'aprovados', 'lotes', 'contratados'];
const METRIC_FIELDS = [
  'cadastros', 'montados', 'avaliados', 'aprovados', 'reversao',
  'lotes', 'nato', 'contratados', 'condicionados', 'reprovados', 'desistentes'
];

const ESTEIRA_FIELDS = [
  { key: 'paraEnquadrar', col: 'para_enquadrar', label: 'Para Enquadrar' },
  { key: 'enquadrado', col: 'enquadrado', label: 'Enquadrado' },
  { key: 'conforme', col: 'conforme', label: 'Conforme' },
  { key: 'pendente', col: 'pendente', label: 'Pendente para Enquadrar' },
  { key: 'inconforme', col: 'inconforme', label: 'Inconforme' },
  { key: 'contratado', col: 'contratado', label: 'Contratado' }
];

const INITIAL_USERS = [
  { username: 'Maria', displayName: 'Maria', role: 'Central de Vendas', pass: 'm@ria2026' },
  { username: 'Allexia', displayName: 'Allexia', role: 'Central de Vendas', pass: 'all&xia2026' },
  { username: 'Romario', displayName: 'Romario', role: 'Central de Vendas', pass: 'r0mario2026' },
  { username: 'Larissa', displayName: 'Larissa', role: 'Central de Vendas', pass: 'L@rissa2026' },
  { username: 'Eva', displayName: 'Eva', role: 'Central de Vendas', pass: '&va2026' },
  { username: 'Berg', displayName: 'Berg', role: 'Central de Vendas', pass: 'be*g2026' },
  { username: 'Aylla', displayName: 'Aylla', role: 'Central de Vendas', pass: 'ayll@2026' },
  { username: 'William', displayName: 'William', role: 'Central de Vendas', pass: 'Willia#2026' },
  { username: 'Daniela', displayName: 'Daniela', role: 'Central de Vendas', pass: 'd@niela2026' }
];

const CARUA_HISTORY = [
  { m: 'Jul/25', montP: 96, montR: 69, avalR: 67, aprovP: 29, aprovR: 32, revR: 0, loteR: 25, natoR: 0, contP: 22, contR: 26, cond: 29, repr: 6, des: 5 },
  { m: 'Ago/25', montP: 90, montR: 72, avalR: 71, aprovP: 31, aprovR: 31, revR: 0, loteR: 18, natoR: 7, contP: 23, contR: 17, cond: 28, repr: 2, des: 10 },
  { m: 'Set/25', montP: 97, montR: 79, avalR: 75, aprovP: 38, aprovR: 33, revR: 15, loteR: 25, natoR: 7, contP: 29, contR: 22, cond: 26, repr: 15, des: 7 },
  { m: 'Out/25', montP: 87, montR: 95, avalR: 95, aprovP: 35, aprovR: 34, revR: 8, loteR: 33, natoR: 3, contP: 27, contR: 26, cond: 68, repr: 22, des: 5 },
  { m: 'Nov/25', montP: 96, montR: 116, avalR: 117, aprovP: 39, aprovR: 50, revR: 4, loteR: 36, natoR: 2, contP: 39, contR: 25, cond: 46, repr: 21, des: 14 },
  { m: 'Dez/25', montP: 66, montR: 66, avalR: 71, aprovP: 30, aprovR: 31, revR: 5, loteR: 25, natoR: 1, contP: 28, contR: 32, cond: 22, repr: 16, des: 13 },
  { m: 'Jan/26', montP: 68, montR: 77, avalR: 76, aprovP: 26, aprovR: 30, revR: 7, loteR: 14, natoR: 2, contP: 16, contR: 7, cond: 25, repr: 14, des: 7 },
  { m: 'Fev/26', montP: 60, montR: 61, avalR: 61, aprovP: 24, aprovR: 20, revR: 6, loteR: 20, natoR: 14, contP: 33, contR: 20, cond: 23, repr: 18, des: 9 },
  { m: 'Mar/26', montP: 77, montR: 80, avalR: 78, aprovP: 31, aprovR: 38, revR: 14, loteR: 36, natoR: 17, contP: 28, contR: 29, cond: 36, repr: 8, des: 5 },
  { m: 'Abr/26', montP: 76, montR: 79, avalR: 80, aprovP: 30, aprovR: 29, revR: 9, loteR: 21, natoR: 14, contP: 28, contR: 20, cond: 30, repr: 22, des: 10 },
  { m: 'Mai/26', montP: 47, montR: 48, avalR: 53, aprovP: 19, aprovR: 22, revR: 7, loteR: 18, natoR: 11, contP: 17, contR: 17, cond: 16, repr: 13, des: 13 },
  { m: 'Jun/26', montP: 35, montR: 45, avalR: 45, aprovP: 14, aprovR: 24, revR: 14, loteR: 17, natoR: 15, contP: 10, contR: 15, cond: 12, repr: 10, des: 7 },
  { m: 'Jul/26', montP: 30, montR: 33, avalR: 32, aprovP: 14, aprovR: 15, revR: 8, loteR: 13, natoR: 0, contP: 8, contR: 9, cond: 10, repr: 7, des: 5 },
  { m: 'Ago/26', montP: 50, montR: 38, avalR: 38, aprovP: 20, aprovR: 13, revR: 3, loteR: 11, natoR: 0, contP: 15, contR: 8, cond: 16, repr: 11, des: 3 },
  { m: 'Set/26', montP: 51, montR: 32, avalR: 28, aprovP: 20, aprovR: 11, revR: 4, loteR: 9, natoR: 4, contP: 13, contR: 7, cond: 11, repr: 6, des: 2 },
  { m: 'Out/26', montP: 53, montR: 43, avalR: 43, aprovP: 24, aprovR: 19, revR: 10, loteR: 17, natoR: 8, contP: 14, contR: 13, cond: 20, repr: 4, des: 6 },
  { m: 'Nov/26', montP: 60, montR: 33, avalR: 31, aprovP: 23, aprovR: 10, revR: 0, loteR: 19, natoR: 15, contP: 25, contR: 17, cond: 13, repr: 8, des: 2 }
];

// ============================================================
// CRYPTO PASSWORD HASHING (SCRYPT + TIMING-SAFE COMPARE)
// ============================================================
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

// ============================================================
// FUNNEL MATH HELPERS (SHARED SERVER-SIDE)
// ============================================================
function distributeProportionally(total, teams) {
  const totalP = teams.reduce((a, b) => a + Math.max(1, Number(b.team || 1)), 0);
  if (totalP === 0 || teams.length === 0) return {};
  const raw = teams.map((t) => {
    const exact = (total * Math.max(1, Number(t.team || 1))) / totalP;
    return { id: t.id, floor: Math.floor(exact), frac: exact - Math.floor(exact), team: t.team };
  });
  let rem = total - raw.reduce((a, b) => a + b.floor, 0);
  const sorted = [...raw].sort((a, b) => (b.frac - a.frac) || (b.team - a.team));
  const res = {};
  raw.forEach((r) => { res[r.id] = r.floor; });
  for (let i = 0; i < sorted.length && rem > 0; i++) {
    res[sorted[i].id] += 1;
    rem -= 1;
  }
  return res;
}

function computeTeamGoalsFromRule(rules, teams) {
  const aprovTotal = Math.round(rules.montadosTotal * (rules.aprovRate / 100));
  const cadDist = distributeProportionally(rules.cadastrosTotal, teams);
  const montDist = distributeProportionally(rules.montadosTotal, teams);
  const aprovDist = distributeProportionally(aprovTotal, teams);
  const w1Dist = distributeProportionally(rules.weeklyCont[0], teams);
  const w2Dist = distributeProportionally(rules.weeklyCont[1], teams);
  const w3Dist = distributeProportionally(rules.weeklyCont[2], teams);
  const w4Dist = distributeProportionally(rules.weeklyCont[3], teams);
  const goals = {};
  teams.forEach((t) => {
    goals[t.id] = {
      cadastros: cadDist[t.id] || 0,
      montados: montDist[t.id] || 0,
      avaliados: montDist[t.id] || 0,
      aprovados: aprovDist[t.id] || 0,
      lotes: aprovDist[t.id] || 0,
      contratados: w4Dist[t.id] || 0,
      weeklyCont: [w1Dist[t.id] || 0, w2Dist[t.id] || 0, w3Dist[t.id] || 0, w4Dist[t.id] || 0]
    };
  });
  return { goals, aprovTotal };
}

function generatePlannedRows(days, weeklyDays, goalObj, exactMontArr, exactAprovArr) {
  const n = days.length;
  const wDays = weeklyDays && weeklyDays.length === 4
    ? weeklyDays
    : [days[Math.floor((n - 1) * 0.22)], days[Math.floor((n - 1) * 0.5)], days[Math.floor((n - 1) * 0.78)], days[n - 1]];
  const wCont = goalObj.weeklyCont && goalObj.weeklyCont.length === 4
    ? goalObj.weeklyCont
    : [Math.round(goalObj.contratados * 0.162), Math.round(goalObj.contratados * 0.382), Math.round(goalObj.contratados * 0.662), goalObj.contratados];

  return days.map((d, idx) => {
    const frac = (idx + 1) / n;
    const montVal = exactMontArr && exactMontArr.length === n ? exactMontArr[idx] : Math.round(goalObj.montados * frac);
    const aprovVal = exactAprovArr && exactAprovArr.length === n ? exactAprovArr[idx] : Math.round(goalObj.aprovados * frac);
    const wIdx = wDays.indexOf(d);
    return {
      day: d,
      cadastros: idx === n - 1 ? goalObj.cadastros : null,
      montados: montVal,
      avaliados: montVal,
      aprovados: aprovVal,
      lotes: aprovVal,
      contratados: wIdx >= 0 ? wCont[wIdx] : null
    };
  });
}

// ============================================================
// DATABASE INITIALIZATION & SCHEMA
// ============================================================
let dbInstance = null;

function openDb(useWal = true) {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (useWal) {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  createSchema(db);
  dbInstance = db;
  return db;
}

function createSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Central de Vendas',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      promotores INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS months (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'calendar',
      deadline_day INTEGER NOT NULL,
      days_json TEXT NOT NULL,
      day_weekdays_json TEXT NOT NULL,
      weekly_days_json TEXT NOT NULL,
      geral_mode TEXT NOT NULL DEFAULT 'direct',
      rules_json TEXT NOT NULL,
      goals_json TEXT NOT NULL DEFAULT '{}',
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS daily_planned (
      month_id TEXT NOT NULL REFERENCES months(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      day INTEGER NOT NULL,
      cadastros INTEGER,
      montados INTEGER,
      avaliados INTEGER,
      aprovados INTEGER,
      lotes INTEGER,
      contratados INTEGER,
      updated_by TEXT,
      updated_at TEXT,
      PRIMARY KEY (month_id, project_id, day)
    );

    CREATE TABLE IF NOT EXISTS daily_realized (
      month_id TEXT NOT NULL REFERENCES months(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL,
      day INTEGER NOT NULL,
      cadastros INTEGER,
      montados INTEGER,
      avaliados INTEGER,
      aprovados INTEGER,
      reversao INTEGER,
      lotes INTEGER,
      nato INTEGER,
      contratados INTEGER,
      condicionados INTEGER,
      reprovados INTEGER,
      desistentes INTEGER,
      obs TEXT DEFAULT '',
      updated_by TEXT,
      updated_at TEXT,
      PRIMARY KEY (month_id, project_id, day)
    );

    CREATE TABLE IF NOT EXISTS history_months (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      m TEXT NOT NULL,
      montP INTEGER NOT NULL,
      montR INTEGER NOT NULL,
      avalR INTEGER NOT NULL,
      aprovP INTEGER NOT NULL,
      aprovR INTEGER NOT NULL,
      revR INTEGER NOT NULL,
      loteR INTEGER NOT NULL,
      natoR INTEGER NOT NULL,
      contP INTEGER NOT NULL,
      contR INTEGER NOT NULL,
      cond INTEGER NOT NULL,
      repr INTEGER NOT NULL,
      des INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      actor_display_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_label TEXT NOT NULL,
      old_value TEXT DEFAULT '',
      new_value TEXT DEFAULT '',
      details TEXT DEFAULT '',
      ip_address TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS month_esteira (
      month_id TEXT PRIMARY KEY REFERENCES months(id) ON DELETE CASCADE,
      para_enquadrar INTEGER NOT NULL DEFAULT 0,
      enquadrado INTEGER NOT NULL DEFAULT 0,
      conforme INTEGER NOT NULL DEFAULT 0,
      pendente INTEGER NOT NULL DEFAULT 0,
      inconforme INTEGER NOT NULL DEFAULT 0,
      contratado INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT,
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created_at ON audit_logs (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs (actor_username);
  `);
}

function seedInitialData(db, forceReset = false) {
  const now = new Date().toISOString();

  if (forceReset) {
    db.exec(`
      DELETE FROM audit_logs;
      DELETE FROM sessions;
      DELETE FROM users;
      DELETE FROM month_esteira;
      DELETE FROM daily_planned;
      DELETE FROM daily_realized;
      DELETE FROM months;
      DELETE FROM teams;
      DELETE FROM history_months;
      DELETE FROM settings;
    `);
  }

  // 1. Retrato share key setting
  const existingKey = db.prepare('SELECT value FROM settings WHERE key = ?').get('retrato_key');
  if (!existingKey) {
    const shareKey = crypto.randomBytes(12).toString('hex');
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('retrato_key', shareKey);
  }

  // 2. Seed Users (only if empty so edits/deletions persist!)
  const userCnt = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (userCnt === 0) {
    const insUser = db.prepare(
      'INSERT INTO users (username, display_name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    INITIAL_USERS.forEach((u) => {
      insUser.run(u.username, u.displayName, u.role, hashPassword(u.pass), now, now);
    });
  }

  // 3. Seed Teams & Dec/26 (only if months is empty)
  const monthCnt = db.prepare('SELECT COUNT(*) AS c FROM months').get().c;
  if (monthCnt === 0) {
    const teams = [
      { id: 'carua', name: 'Caruá', team: 4 },
      { id: 'lampiao', name: 'Lampião', team: 4 },
      { id: 'gonzagao', name: 'Gonzagão', team: 4 },
      { id: 'mandacaru', name: 'Mandacaru', team: 3 },
      { id: 'maracatu', name: 'Maracatu', team: 3 }
    ];
    const insTeam = db.prepare('INSERT OR REPLACE INTO teams (id, name, promotores, sort_order) VALUES (?, ?, ?, ?)');
    teams.forEach((t, idx) => insTeam.run(t.id, t.name, t.team, idx));

    const days = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23];
    const dayWeekdays = ['T', 'Q', 'Q', 'S', 'S', 'T', 'Q', 'Q', 'S', 'S', 'T', 'Q', 'Q', 'S', 'T', 'Q', 'Q'];
    const weeklyDays = [4, 11, 18, 23];
    const rules = {
      cadastrosTotal: 2500,
      montadosTotal: 388,
      aprovRate: 40,
      desistRate: 25,
      restrRate: 11,
      contratadosTotal: 136,
      weeklyCont: [22, 52, 90, 136]
    };
    const goals = {
      carua: { cadastros: 556, montados: 86, avaliados: 86, aprovados: 34, lotes: 34, contratados: 30, weeklyCont: [7, 14, 22, 30] },
      lampiao: { cadastros: 556, montados: 86, avaliados: 86, aprovados: 34, lotes: 34, contratados: 30, weeklyCont: [5, 12, 20, 30] },
      gonzagao: { cadastros: 556, montados: 86, avaliados: 86, aprovados: 34, lotes: 34, contratados: 30, weeklyCont: [4, 10, 20, 30] },
      mandacaru: { cadastros: 416, montados: 65, avaliados: 65, aprovados: 26, lotes: 26, contratados: 23, weeklyCont: [3, 8, 14, 23] },
      maracatu: { cadastros: 416, montados: 65, avaliados: 65, aprovados: 26, lotes: 26, contratados: 23, weeklyCont: [3, 8, 14, 23] }
    };

    db.prepare(`
      INSERT INTO months (id, name, mode, deadline_day, days_json, day_weekdays_json, weekly_days_json, geral_mode, rules_json, goals_json, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      '2026-12',
      'Dezembro 2026',
      'calendar',
      23,
      JSON.stringify(days),
      JSON.stringify(dayWeekdays),
      JSON.stringify(weeklyDays),
      'direct',
      JSON.stringify(rules),
      JSON.stringify(goals),
      0
    );

    const exactGeralMont = [22, 44, 67, 90, 113, 136, 159, 182, 205, 228, 251, 274, 297, 320, 343, 366, 388];
    const exactGeralAprov = [9, 18, 27, 36, 45, 54, 63, 72, 81, 90, 100, 109, 119, 128, 137, 146, 155];
    const exactCaruaMont = [0, 5, 10, 15, 20, 26, 32, 37, 42, 47, 53, 59, 64, 69, 75, 81, 86];
    const exactCaruaAprov = [0, 2, 4, 6, 8, 11, 13, 15, 17, 20, 22, 24, 26, 28, 30, 32, 34];

    const insP = db.prepare(`
      INSERT OR REPLACE INTO daily_planned
      (month_id, project_id, day, cadastros, montados, avaliados, aprovados, lotes, contratados, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const geralRowsP = generatePlannedRows(days, weeklyDays, {
      cadastros: 2500, montados: 388, avaliados: 388, aprovados: 155, lotes: 155, contratados: 136, weeklyCont: [22, 52, 90, 136]
    }, exactGeralMont, exactGeralAprov);
    geralRowsP.forEach((r) => insP.run('2026-12', 'geral', r.day, r.cadastros, r.montados, r.avaliados, r.aprovados, r.lotes, r.contratados, 'Sistema', now));

    teams.forEach((t) => {
      const rows = generatePlannedRows(
        days,
        weeklyDays,
        goals[t.id],
        t.id === 'carua' ? exactCaruaMont : null,
        t.id === 'carua' ? exactCaruaAprov : null
      );
      rows.forEach((r) => insP.run('2026-12', t.id, r.day, r.cadastros, r.montados, r.avaliados, r.aprovados, r.lotes, r.contratados, 'Sistema', now));
    });

    const insR = db.prepare(`
      INSERT OR REPLACE INTO daily_realized
      (month_id, project_id, day, cadastros, montados, avaliados, aprovados, reversao, lotes, nato, contratados, condicionados, reprovados, desistentes, obs, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insR.run('2026-12', 'geral', 1, 0, 8, 2, 2, 0, 0, 0, 0, 1, 0, 0, 'Largada Dez/26 (importado Consolidado)', 'Sistema', now);
    insR.run('2026-12', 'geral', 2, 0, 17, 2, 2, 0, 2, 1, 0, 1, 0, 0, '15 dossiês aguardando avaliação', 'Sistema', now);
    insR.run('2026-12', 'carua', 1, 0, 2, 0, 1, 1, 0, 0, 0, 0, 0, 0, 'Importado da aba Caruá (01/12)', 'Sistema', now);

    db.prepare(`
      INSERT OR REPLACE INTO month_esteira
      (month_id, para_enquadrar, enquadrado, conforme, pendente, inconforme, contratado, updated_by, updated_at)
      VALUES (?, 0, 0, 0, 0, 0, 0, 'Sistema', ?)
    `).run('2026-12', now);
  }

  // 4. Seed History
  const histCnt = db.prepare('SELECT COUNT(*) AS c FROM history_months').get().c;
  if (histCnt === 0) {
    const insH = db.prepare(`
      INSERT INTO history_months (m, montP, montR, avalR, aprovP, aprovR, revR, loteR, natoR, contP, contR, cond, repr, des, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    CARUA_HISTORY.forEach((h, idx) => {
      insH.run(h.m, h.montP, h.montR, h.avalR, h.aprovP, h.aprovR, h.revR, h.loteR, h.natoR, h.contP, h.contR, h.cond, h.repr, h.des, idx);
    });
  }
}

function initAndSeed(forceReset = false) {
  const db = openDb(!forceReset);
  seedInitialData(db, forceReset);
  if (forceReset) {
    // Ensure single clean self-contained SQLite file on disk ready for Git commit
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.exec('PRAGMA journal_mode = DELETE;');
  }
  return db;
}

function checkpointDb() {
  if (!dbInstance) return;
  try {
    dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore if journal mode is DELETE
  }
}

// ============================================================
// FULL STATE SERIALIZER FOR FRONTEND
// ============================================================
function getFullState(db) {
  const teamsRows = db.prepare('SELECT id, name, promotores FROM teams ORDER BY sort_order ASC, name ASC').all();
  const projects = teamsRows.map((r) => ({ id: r.id, name: r.name, team: r.promotores }));

  const monthRows = db.prepare('SELECT * FROM months ORDER BY sort_order ASC, id ASC').all();
  const plannedRows = db.prepare('SELECT * FROM daily_planned').all();
  const realizedRows = db.prepare('SELECT * FROM daily_realized').all();
  const esteiraRows = db.prepare('SELECT * FROM month_esteira').all();
  const esteiraByMonth = {};
  esteiraRows.forEach((r) => {
    esteiraByMonth[r.month_id] = {
      paraEnquadrar: r.para_enquadrar || 0,
      enquadrado: r.enquadrado || 0,
      conforme: r.conforme || 0,
      pendente: r.pendente || 0,
      inconforme: r.inconforme || 0,
      contratado: r.contratado || 0,
      updatedBy: r.updated_by || null,
      updatedAt: r.updated_at || null
    };
  });

  const plannedByMonth = {};
  plannedRows.forEach((r) => {
    if (!plannedByMonth[r.month_id]) plannedByMonth[r.month_id] = {};
    if (!plannedByMonth[r.month_id][r.project_id]) plannedByMonth[r.month_id][r.project_id] = {};
    plannedByMonth[r.month_id][r.project_id][String(r.day)] = {
      cadastros: r.cadastros,
      montados: r.montados,
      avaliados: r.avaliados,
      aprovados: r.aprovados,
      lotes: r.lotes,
      contratados: r.contratados
    };
  });

  const realizedByMonth = {};
  realizedRows.forEach((r) => {
    if (!realizedByMonth[r.month_id]) realizedByMonth[r.month_id] = {};
    if (!realizedByMonth[r.month_id][r.project_id]) realizedByMonth[r.month_id][r.project_id] = {};
    realizedByMonth[r.month_id][r.project_id][String(r.day)] = {
      cadastros: r.cadastros,
      montados: r.montados,
      avaliados: r.avaliados,
      aprovados: r.aprovados,
      reversao: r.reversao,
      lotes: r.lotes,
      nato: r.nato,
      contratados: r.contratados,
      condicionados: r.condicionados,
      reprovados: r.reprovados,
      desistentes: r.desistentes,
      obs: r.obs || ''
    };
  });

  const months = monthRows.map((m) => ({
    id: m.id,
    name: m.name,
    mode: m.mode,
    deadlineDay: m.deadline_day,
    days: JSON.parse(m.days_json),
    dayWeekdays: JSON.parse(m.day_weekdays_json),
    weeklyDays: JSON.parse(m.weekly_days_json),
    geralMode: m.geral_mode,
    rules: JSON.parse(m.rules_json),
    goals: JSON.parse(m.goals_json || '{}'),
    planned: plannedByMonth[m.id] || {},
    entries: realizedByMonth[m.id] || {},
    esteira: esteiraByMonth[m.id] || {
      paraEnquadrar: 0,
      enquadrado: 0,
      conforme: 0,
      pendente: 0,
      inconforme: 0,
      contratado: 0,
      updatedBy: null,
      updatedAt: null
    }
  }));

  const history = db.prepare('SELECT m, montP, montR, avalR, aprovP, aprovR, revR, loteR, natoR, contP, contR, cond, repr, des FROM history_months ORDER BY sort_order ASC, id ASC').all();
  const retratoSetting = db.prepare('SELECT value FROM settings WHERE key = ?').get('retrato_key');

  return {
    projects,
    months,
    history,
    retratoKey: retratoSetting ? retratoSetting.value : ''
  };
}

function savePlannedForMonthProject(db, monthId, projectId, rows, updatedBy) {
  const now = new Date().toISOString();
  db.prepare('DELETE FROM daily_planned WHERE month_id = ? AND project_id = ?').run(monthId, projectId);
  const ins = db.prepare(`
    INSERT INTO daily_planned (month_id, project_id, day, cadastros, montados, avaliados, aprovados, lotes, contratados, updated_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  rows.forEach((r) => {
    ins.run(monthId, projectId, r.day, r.cadastros, r.montados, r.avaliados, r.aprovados, r.lotes, r.contratados, updatedBy, now);
  });
}

function appendAuditLog(db, entry) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO audit_logs (created_at, actor_username, actor_display_name, action, entity_type, entity_label, old_value, new_value, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    now,
    String(entry.actorUsername || 'Sistema'),
    String(entry.actorDisplayName || entry.actorUsername || 'Sistema'),
    String(entry.action || 'EDITAR'),
    String(entry.entityType || 'Sistema'),
    String(entry.entityLabel || ''),
    entry.oldValue === null || entry.oldValue === undefined ? '' : String(entry.oldValue),
    entry.newValue === null || entry.newValue === undefined ? '' : String(entry.newValue),
    entry.details ? String(entry.details) : '',
    entry.ipAddress ? String(entry.ipAddress) : ''
  );
}

function queryAuditLogs(db, { search = '', actor = '', action = '', entityType = '', limit = 250 } = {}) {
  const where = [];
  const params = [];

  if (actor) {
    where.push('LOWER(actor_username) = LOWER(?)');
    params.push(actor);
  }
  if (action) {
    where.push('action = ?');
    params.push(action);
  }
  if (entityType) {
    where.push('entity_type = ?');
    params.push(entityType);
  }
  if (search) {
    const like = `%${search}%`;
    where.push('(actor_username LIKE ? OR entity_type LIKE ? OR entity_label LIKE ? OR old_value LIKE ? OR new_value LIKE ? OR details LIKE ?)');
    params.push(like, like, like, like, like, like);
  }

  const sqlWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const safeLimit = Math.min(2000, Math.max(10, Number(limit || 250)));

  const rows = db.prepare(`
    SELECT id, created_at AS createdAt, actor_username AS actorUsername, actor_display_name AS actorDisplayName,
           action, entity_type AS entityType, entity_label AS entityLabel,
           old_value AS oldValue, new_value AS newValue, details, ip_address AS ipAddress
    FROM audit_logs
    ${sqlWhere}
    ORDER BY id DESC
    LIMIT ?
  `).all(...params, safeLimit);

  const totalCount = db.prepare('SELECT COUNT(*) AS c FROM audit_logs').get().c;
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const todayCount = db.prepare('SELECT COUNT(*) AS c FROM audit_logs WHERE created_at LIKE ? AND action != ?').get(`${todayPrefix}%`, 'LOGIN').c;
  const distinctActors = db.prepare('SELECT DISTINCT actor_username AS username FROM audit_logs ORDER BY actor_username ASC').all().map((r) => r.username);
  const distinctEntities = db.prepare('SELECT DISTINCT entity_type AS entityType FROM audit_logs ORDER BY entity_type ASC').all().map((r) => r.entityType);

  return { rows, totalCount, todayCount, distinctActors, distinctEntities };
}

module.exports = {
  DB_PATH,
  PLANNED_FIELDS,
  METRIC_FIELDS,
  ESTEIRA_FIELDS,
  openDb,
  initAndSeed,
  checkpointDb,
  hashPassword,
  verifyPassword,
  computeTeamGoalsFromRule,
  generatePlannedRows,
  getFullState,
  savePlannedForMonthProject,
  appendAuditLog,
  queryAuditLogs
};
