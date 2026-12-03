const path = require('path');
const crypto = require('crypto');
const express = require('express');
const {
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
} = require('./db');

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_DAYS = Number(process.env.SESSION_TTL_DAYS || 7);
const COOKIE_NAME = 'vm_session';

const db = initAndSeed(false);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Static assets only (HTML pages live in ./views behind auth/key guards)
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// COOKIE, SESSION & AUTH HELPERS
// ============================================================
function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  });
  return out;
}

function setSessionCookie(req, res, token, maxAgeMs) {
  const isHttps = process.env.COOKIE_SECURE === 'true'
    ? true
    : process.env.COOKIE_SECURE === 'false'
      ? false
      : Boolean(req.secure);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`
  ];
  if (isHttps) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  setSessionCookie(req, res, '', 0);
}

function getAuthUser(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  const nowIso = new Date().toISOString();
  const row = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.role
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?
  `).get(token, nowIso);
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    token
  };
}

function requireAuth(req, res, next) {
  const user = getAuthUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Sessão expirada ou não autenticada.' });
  }
  req.user = user;
  next();
}

function safeCompareKey(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function hasValidRetratoAccess(req) {
  const user = getAuthUser(req);
  if (user) return true;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('retrato_key');
  const provided = req.query.chave || req.headers['x-retrato-key'] || '';
  return row ? safeCompareKey(provided, row.value) : false;
}

// Simple in-memory rate limit for login attempts
const loginAttempts = new Map();
function checkRateLimit(ip) {
  const now = Date.now();
  const win = 10 * 60 * 1000;
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.first > win) {
    return { blocked: false };
  }
  if (rec.count >= 20) {
    return { blocked: true };
  }
  return { blocked: false };
}
function recordLoginFailure(ip) {
  const now = Date.now();
  const win = 10 * 60 * 1000;
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.first > win) {
    loginAttempts.set(ip, { count: 1, first: now });
  } else {
    rec.count += 1;
  }
}

function runTx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

const FIELD_LABELS = {
  cadastros: 'Cadastros',
  montados: 'Montados',
  avaliados: 'Avaliados',
  aprovados: 'Aprovados',
  reversao: 'Aprov. Reversão (20%)',
  lotes: 'Lote Escolhido',
  nato: 'Nato Digital (60%)',
  contratados: 'Contratados',
  condicionados: 'Condicionado',
  reprovados: 'Reprovado',
  desistentes: 'Desistentes',
  obs: 'Observação do dia'
};

function describeScope(monthId, projectId) {
  const mRow = db.prepare('SELECT name FROM months WHERE id = ?').get(monthId);
  const mName = mRow ? mRow.name : monthId;
  let tName = 'Consolidado Geral';
  if (projectId !== 'geral') {
    const tRow = db.prepare('SELECT name FROM teams WHERE id = ?').get(projectId);
    tName = tRow ? `Equipe ${tRow.name}` : projectId;
  }
  return { mName, tName };
}

function getClientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (xf) return String(xf).split(',')[0].trim();
  return req.ip || '';
}

function logAudit(req, { actor, action, entityType, entityLabel, oldValue = '', newValue = '', details = '' }) {
  const act = actor || req.user || { username: 'Sistema', displayName: 'Sistema' };
  appendAuditLog(db, {
    actorUsername: act.username,
    actorDisplayName: act.displayName || act.username,
    action,
    entityType,
    entityLabel,
    oldValue,
    newValue,
    details,
    ipAddress: getClientIp(req)
  });
}

// ============================================================
// HTML PAGE ROUTES & FAVICON
// ============================================================
app.get('/favicon.ico', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'assets', 'logo-viana-moura.svg'));
});

app.get('/login', (req, res) => {
  if (getAuthUser(req)) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'views', 'login.html'));
});

app.get('/retrato', (req, res) => {
  if (!hasValidRetratoAccess(req)) return res.redirect('/login');
  res.sendFile(path.join(__dirname, 'views', 'retrato.html'));
});

// Página oculta de auditoria (não aparece em nenhum menu; acessível apenas via URL direta)
app.get('/auditoria', (req, res) => {
  if (!getAuthUser(req)) return res.redirect('/login');
  res.sendFile(path.join(__dirname, 'views', 'auditoria.html'));
});

app.get('/', (req, res) => {
  if (!getAuthUser(req)) return res.redirect('/login');
  res.sendFile(path.join(__dirname, 'views', 'index.html'));
});

// ============================================================
// HEALTH & AUTH API
// ============================================================
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.post('/api/auth/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (checkRateLimit(ip).blocked) {
    return res.status(429).json({ error: 'Muitas tentativas de login. Aguarde alguns minutos.' });
  }
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!username || !password) {
    return res.status(400).json({ error: 'Informe login e senha.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE LOWER(username) = LOWER(?)').get(username);
  if (!user || !verifyPassword(password, user.password_hash)) {
    recordLoginFailure(ip);
    return res.status(401).json({ error: 'Login ou senha inválidos.' });
  }

  loginAttempts.delete(ip);
  const now = new Date();
  const ttlMs = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  const expires = new Date(now.getTime() + ttlMs);
  const token = crypto.randomBytes(32).toString('hex');

  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, user.id, now.toISOString(), expires.toISOString());

  setSessionCookie(req, res, token, ttlMs);
  logAudit(req, {
    actor: { username: user.username, displayName: user.display_name },
    action: 'LOGIN',
    entityType: 'Sessão',
    entityLabel: `Acesso de ${user.username}`,
    details: 'Login efetuado no painel'
  });
  res.json({
    user: { id: user.id, username: user.username, displayName: user.display_name, role: user.role }
  });
});

app.post('/api/auth/logout', (req, res) => {
  const user = getAuthUser(req);
  if (user && user.token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(user.token);
    logAudit(req, {
      actor: user,
      action: 'LOGOUT',
      entityType: 'Sessão',
      entityLabel: `Saída de ${user.username}`,
      details: 'Sessão encerrada'
    });
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: { id: req.user.id, username: req.user.username, displayName: req.user.displayName, role: req.user.role } });
});

// ============================================================
// RETRATO PUBLIC PRESENTATION DATA (READ-ONLY)
// ============================================================
app.get('/api/retrato/data', (req, res) => {
  if (!hasValidRetratoAccess(req)) {
    return res.status(401).json({ error: 'Acesso não autorizado ao Retrato.' });
  }
  const state = getFullState(db);
  // Keep only read-only dashboard data
  res.json({
    projects: state.projects,
    months: state.months
  });
});

app.post('/api/retrato/regenerate-key', requireAuth, (req, res) => {
  const newKey = crypto.randomBytes(12).toString('hex');
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('retrato_key', newKey);
  logAudit(req, {
    action: 'EDITAR',
    entityType: 'Retrato',
    entityLabel: 'Link de Apresentação (Retrato)',
    newValue: 'Chave rotacionada',
    details: 'Gerado novo link de acesso apenas visualização'
  });
  res.json({ retratoKey: newKey });
});

// ============================================================
// AUDIT LOG API (OCULTA — ACESSÍVEL VIA /auditoria)
// ============================================================
app.get('/api/audit', requireAuth, (req, res) => {
  const result = queryAuditLogs(db, {
    search: String(req.query.search || '').trim(),
    actor: String(req.query.actor || '').trim(),
    action: String(req.query.action || '').trim(),
    entityType: String(req.query.entityType || '').trim(),
    limit: req.query.limit
  });
  res.json(result);
});

// ============================================================
// DASHBOARD & ENTRY DATA API
// ============================================================
app.get('/api/state', requireAuth, (req, res) => {
  const state = getFullState(db);
  res.json({
    user: { id: req.user.id, username: req.user.username, displayName: req.user.displayName, role: req.user.role },
    state
  });
});

app.post('/api/entry/cell', requireAuth, (req, res) => {
  const { monthId, projectId, day, pr, field, value } = req.body || {};
  const d = Number(day);
  if (!monthId || !projectId || !Number.isInteger(d) || d < 1 || d > 31) {
    return res.status(400).json({ error: 'Parâmetros de dia/mês inválidos.' });
  }

  const now = new Date().toISOString();
  const { mName, tName } = describeScope(monthId, projectId);
  const fLabel = FIELD_LABELS[field] || field;

  if (pr === 'P') {
    if (!PLANNED_FIELDS.includes(field)) {
      return res.status(400).json({ error: 'Campo Previsto (P) inválido.' });
    }
    const numVal = (value === null || value === undefined || value === '') ? null : Math.max(0, Math.round(Number(value)));
    if (numVal !== null && Number.isNaN(numVal)) {
      return res.status(400).json({ error: 'Valor numérico inválido.' });
    }
    runTx(() => {
      const prevRow = db.prepare(`SELECT ${field} AS prev FROM daily_planned WHERE month_id = ? AND project_id = ? AND day = ?`).get(monthId, projectId, d);
      const oldVal = prevRow ? prevRow.prev : null;
      db.prepare(`
        INSERT INTO daily_planned (month_id, project_id, day, ${field}, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(month_id, project_id, day) DO UPDATE SET
          ${field} = excluded.${field},
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(monthId, projectId, d, numVal, req.user.username, now);

      if (oldVal !== numVal) {
        logAudit(req, {
          action: oldVal === null ? 'CRIAR' : (numVal === null ? 'EXCLUIR' : 'EDITAR'),
          entityType: 'Previsto P',
          entityLabel: `${mName} · ${tName} · Dia ${String(d).padStart(2, '0')} · ${fLabel}`,
          oldValue: oldVal === null ? 'vazio' : oldVal,
          newValue: numVal === null ? 'vazio' : numVal
        });
      }
    });
    return res.json({ ok: true });
  }

  if (pr === 'R') {
    if (field === 'obs') {
      const obsVal = String(value || '').trim();
      runTx(() => {
        const prevRow = db.prepare('SELECT obs FROM daily_realized WHERE month_id = ? AND project_id = ? AND day = ?').get(monthId, projectId, d);
        const oldObs = prevRow ? (prevRow.obs || '') : '';
        db.prepare(`
          INSERT INTO daily_realized (month_id, project_id, day, obs, updated_by, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(month_id, project_id, day) DO UPDATE SET
            obs = excluded.obs,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at
        `).run(monthId, projectId, d, obsVal, req.user.username, now);

        if (oldObs !== obsVal) {
          logAudit(req, {
            action: !oldObs ? 'CRIAR' : (!obsVal ? 'EXCLUIR' : 'EDITAR'),
            entityType: 'Realizado R',
            entityLabel: `${mName} · ${tName} · Dia ${String(d).padStart(2, '0')} · Observação`,
            oldValue: oldObs || 'vazio',
            newValue: obsVal || 'vazio'
          });
        }
      });
      return res.json({ ok: true });
    }

    if (!METRIC_FIELDS.includes(field)) {
      return res.status(400).json({ error: 'Campo Realizado (R) inválido.' });
    }
    const numVal = (value === null || value === undefined || value === '') ? null : Math.max(0, Math.round(Number(value)));
    if (numVal !== null && Number.isNaN(numVal)) {
      return res.status(400).json({ error: 'Valor numérico inválido.' });
    }
    runTx(() => {
      const prevRow = db.prepare(`SELECT ${field} AS prev FROM daily_realized WHERE month_id = ? AND project_id = ? AND day = ?`).get(monthId, projectId, d);
      const oldVal = prevRow ? prevRow.prev : null;
      db.prepare(`
        INSERT INTO daily_realized (month_id, project_id, day, ${field}, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(month_id, project_id, day) DO UPDATE SET
          ${field} = excluded.${field},
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(monthId, projectId, d, numVal, req.user.username, now);

      if (oldVal !== numVal) {
        logAudit(req, {
          action: oldVal === null ? 'CRIAR' : (numVal === null ? 'EXCLUIR' : 'EDITAR'),
          entityType: 'Realizado R',
          entityLabel: `${mName} · ${tName} · Dia ${String(d).padStart(2, '0')} · ${fLabel}`,
          oldValue: oldVal === null ? 'vazio' : oldVal,
          newValue: numVal === null ? 'vazio' : numVal
        });
      }
    });
    return res.json({ ok: true });
  }

  res.status(400).json({ error: 'Tipo P/R inválido.' });
});

app.post('/api/entry/day', requireAuth, (req, res) => {
  const { monthId, projectId, day, planned = {}, realized = {} } = req.body || {};
  const d = Number(day);
  if (!monthId || !projectId || !Number.isInteger(d) || d < 1 || d > 31) {
    return res.status(400).json({ error: 'Parâmetros inválidos.' });
  }
  const now = new Date().toISOString();
  const cleanP = {};
  PLANNED_FIELDS.forEach((f) => {
    const v = planned[f];
    cleanP[f] = (v === null || v === undefined || v === '') ? null : Math.max(0, Math.round(Number(v)));
  });
  const cleanR = {};
  METRIC_FIELDS.forEach((f) => {
    const v = realized[f];
    cleanR[f] = (v === null || v === undefined || v === '') ? null : Math.max(0, Math.round(Number(v)));
  });
  const obs = String(realized.obs || '').trim();
  const { mName, tName } = describeScope(monthId, projectId);

  runTx(() => {
    const oldP = db.prepare('SELECT * FROM daily_planned WHERE month_id = ? AND project_id = ? AND day = ?').get(monthId, projectId, d) || {};
    const oldR = db.prepare('SELECT * FROM daily_realized WHERE month_id = ? AND project_id = ? AND day = ?').get(monthId, projectId, d) || {};

    db.prepare(`
      INSERT INTO daily_planned (month_id, project_id, day, cadastros, montados, avaliados, aprovados, lotes, contratados, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(month_id, project_id, day) DO UPDATE SET
        cadastros = excluded.cadastros,
        montados = excluded.montados,
        avaliados = excluded.avaliados,
        aprovados = excluded.aprovados,
        lotes = excluded.lotes,
        contratados = excluded.contratados,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(monthId, projectId, d, cleanP.cadastros, cleanP.montados, cleanP.avaliados, cleanP.aprovados, cleanP.lotes, cleanP.contratados, req.user.username, now);

    db.prepare(`
      INSERT INTO daily_realized (month_id, project_id, day, cadastros, montados, avaliados, aprovados, reversao, lotes, nato, contratados, condicionados, reprovados, desistentes, obs, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(month_id, project_id, day) DO UPDATE SET
        cadastros = excluded.cadastros,
        montados = excluded.montados,
        avaliados = excluded.avaliados,
        aprovados = excluded.aprovados,
        reversao = excluded.reversao,
        lotes = excluded.lotes,
        nato = excluded.nato,
        contratados = excluded.contratados,
        condicionados = excluded.condicionados,
        reprovados = excluded.reprovados,
        desistentes = excluded.desistentes,
        obs = excluded.obs,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(
      monthId, projectId, d,
      cleanR.cadastros, cleanR.montados, cleanR.avaliados, cleanR.aprovados,
      cleanR.reversao, cleanR.lotes, cleanR.nato, cleanR.contratados,
      cleanR.condicionados, cleanR.reprovados, cleanR.desistentes,
      obs, req.user.username, now
    );

    const changes = [];
    PLANNED_FIELDS.forEach((f) => {
      const ov = oldP[f] ?? null;
      if (ov !== cleanP[f]) changes.push(`${FIELD_LABELS[f]} (P): ${ov ?? 'vazio'}→${cleanP[f] ?? 'vazio'}`);
    });
    METRIC_FIELDS.forEach((f) => {
      const ov = oldR[f] ?? null;
      if (ov !== cleanR[f]) changes.push(`${FIELD_LABELS[f]} (R): ${ov ?? 'vazio'}→${cleanR[f] ?? 'vazio'}`);
    });
    if ((oldR.obs || '') !== obs) changes.push(`Obs: "${oldR.obs || ''}"→"${obs}"`);

    if (changes.length > 0) {
      logAudit(req, {
        action: oldR.day ? 'EDITAR' : 'CRIAR',
        entityType: 'Realizado R',
        entityLabel: `${mName} · ${tName} · Dia ${String(d).padStart(2, '0')}`,
        newValue: changes.slice(0, 4).join(' | '),
        details: changes.join(' ; ')
      });
    }
  });

  res.json({ ok: true });
});

app.delete('/api/entry/day', requireAuth, (req, res) => {
  const { monthId, projectId, day } = req.body || {};
  const d = Number(day);
  const { mName, tName } = describeScope(monthId, projectId);
  const oldRow = db.prepare('SELECT * FROM daily_realized WHERE month_id = ? AND project_id = ? AND day = ?').get(monthId, projectId, d);
  db.prepare('DELETE FROM daily_realized WHERE month_id = ? AND project_id = ? AND day = ?')
    .run(monthId, projectId, d);
  if (oldRow) {
    logAudit(req, {
      action: 'EXCLUIR',
      entityType: 'Realizado R',
      entityLabel: `${mName} · ${tName} · Dia ${String(d).padStart(2, '0')}`,
      oldValue: `Mont:${oldRow.montados ?? 0}, Aval:${oldRow.avaliados ?? 0}, Aprov:${oldRow.aprovados ?? 0}, Cont:${oldRow.contratados ?? 0}`,
      newValue: 'Dia limpo'
    });
  }
  res.json({ ok: true });
});

// ============================================================
// MONTHS & FUNNEL RULES API
// ============================================================
app.post('/api/months', requireAuth, (req, res) => {
  const { id, name, mode, days, dayWeekdays, weeklyDays, rules } = req.body || {};
  if (!id || !name || !Array.isArray(days) || days.length < 4) {
    return res.status(400).json({ error: 'Dados do mês inválidos (mínimo 4 dias úteis).' });
  }
  const exists = db.prepare('SELECT id FROM months WHERE id = ?').get(id);
  if (exists) {
    return res.status(409).json({ error: 'Já existe um mês cadastrado com esse código.' });
  }

  const teams = db.prepare('SELECT id, name, promotores AS team FROM teams ORDER BY sort_order ASC').all();
  const baseRules = rules || { cadastrosTotal: 2500, montadosTotal: 388, aprovRate: 40, desistRate: 25, restrRate: 11, contratadosTotal: 136, weeklyCont: [22, 52, 90, 136] };
  const { goals, aprovTotal } = computeTeamGoalsFromRule(baseRules, teams);
  const sortOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS nxt FROM months').get().nxt) || 1;

  runTx(() => {
    db.prepare(`
      INSERT INTO months (id, name, mode, deadline_day, days_json, day_weekdays_json, weekly_days_json, geral_mode, rules_json, goals_json, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      String(name).trim(),
      mode || 'calendar',
      days[days.length - 1],
      JSON.stringify(days),
      JSON.stringify(dayWeekdays || days.map(() => '')),
      JSON.stringify(weeklyDays || []),
      'auto',
      JSON.stringify(baseRules),
      JSON.stringify(goals),
      sortOrder
    );

    const geralRows = generatePlannedRows(days, weeklyDays, {
      cadastros: baseRules.cadastrosTotal,
      montados: baseRules.montadosTotal,
      avaliados: baseRules.montadosTotal,
      aprovados: aprovTotal,
      lotes: aprovTotal,
      contratados: baseRules.contratadosTotal,
      weeklyCont: baseRules.weeklyCont
    });
    savePlannedForMonthProject(db, id, 'geral', geralRows, req.user.username);

    teams.forEach((t) => {
      const rows = generatePlannedRows(days, weeklyDays, goals[t.id]);
      savePlannedForMonthProject(db, id, t.id, rows, req.user.username);
    });

    logAudit(req, {
      action: 'CRIAR',
      entityType: 'Mês',
      entityLabel: `${String(name).trim()} (${id})`,
      newValue: `${days.length} dias úteis · fechamento dia ${days[days.length - 1]}`,
      details: `Marcos semanais: ${weeklyDays.join(', ')}`
    });
  });

  res.json({ ok: true });
});

app.delete('/api/months/:id', requireAuth, (req, res) => {
  const cnt = db.prepare('SELECT COUNT(*) AS c FROM months').get().c;
  if (cnt <= 1) {
    return res.status(400).json({ error: 'Não é possível excluir o único mês existente.' });
  }
  const m = db.prepare('SELECT name FROM months WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM months WHERE id = ?').run(req.params.id);
  if (m) {
    logAudit(req, {
      action: 'EXCLUIR',
      entityType: 'Mês',
      entityLabel: `${m.name} (${req.params.id})`,
      oldValue: m.name,
      newValue: 'Removido'
    });
  }
  res.json({ ok: true });
});

app.post('/api/months/:id/mode', requireAuth, (req, res) => {
  const m = db.prepare('SELECT name, geral_mode FROM months WHERE id = ?').get(req.params.id);
  const gmode = req.body.geralMode === 'auto' ? 'auto' : 'direct';
  db.prepare('UPDATE months SET geral_mode = ? WHERE id = ?').run(gmode, req.params.id);
  if (m && m.geral_mode !== gmode) {
    logAudit(req, {
      action: 'EDITAR',
      entityType: 'Mês',
      entityLabel: `${m.name} · Modo Consolidado`,
      oldValue: m.geral_mode === 'auto' ? 'Soma Automática' : 'Edição Direta',
      newValue: gmode === 'auto' ? 'Soma Automática' : 'Edição Direta'
    });
  }
  res.json({ ok: true });
});

app.post('/api/months/:id/days', requireAuth, (req, res) => {
  const m = db.prepare('SELECT * FROM months WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Mês não encontrado.' });
  const { days, dayWeekdays, weeklyDays } = req.body || {};
  if (!Array.isArray(days) || days.length < 4) {
    return res.status(400).json({ error: 'Informe pelo menos 4 dias úteis.' });
  }
  const oldDays = JSON.parse(m.days_json);
  const oldWeekly = JSON.parse(m.weekly_days_json);
  const rules = JSON.parse(m.rules_json);
  const teams = db.prepare('SELECT id, name, promotores AS team FROM teams ORDER BY sort_order ASC').all();
  const { goals, aprovTotal } = computeTeamGoalsFromRule(rules, teams);

  runTx(() => {
    db.prepare(`
      UPDATE months SET days_json = ?, day_weekdays_json = ?, weekly_days_json = ?, deadline_day = ?, goals_json = ? WHERE id = ?
    `).run(
      JSON.stringify(days),
      JSON.stringify(dayWeekdays || days.map(() => '')),
      JSON.stringify(weeklyDays || []),
      days[days.length - 1],
      JSON.stringify(goals),
      m.id
    );

    const geralRows = generatePlannedRows(days, weeklyDays, {
      cadastros: rules.cadastrosTotal,
      montados: rules.montadosTotal,
      avaliados: rules.montadosTotal,
      aprovados: aprovTotal,
      lotes: aprovTotal,
      contratados: rules.contratadosTotal,
      weeklyCont: rules.weeklyCont
    });
    savePlannedForMonthProject(db, m.id, 'geral', geralRows, req.user.username);

    teams.forEach((t) => {
      const rows = generatePlannedRows(days, weeklyDays, goals[t.id]);
      savePlannedForMonthProject(db, m.id, t.id, rows, req.user.username);
    });

    if (JSON.stringify(oldDays) !== JSON.stringify(days) || JSON.stringify(oldWeekly) !== JSON.stringify(weeklyDays)) {
      logAudit(req, {
        action: 'EDITAR',
        entityType: 'Mês',
        entityLabel: `${m.name} · Dias Úteis e Marcos`,
        oldValue: `${oldDays.length} dias (${oldWeekly.join(',')})`,
        newValue: `${days.length} dias (${(weeklyDays || []).join(',')})`
      });
    }
  });

  res.json({ ok: true });
});

app.post('/api/months/:id/add-day', requireAuth, (req, res) => {
  const m = db.prepare('SELECT * FROM months WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Mês não encontrado.' });
  const days = JSON.parse(m.days_json);
  const dayWeekdays = JSON.parse(m.day_weekdays_json);
  const weeklyDays = JSON.parse(m.weekly_days_json);
  const nextNum = (days[days.length - 1] || 0) + 1;
  if (nextNum > 31) return res.status(400).json({ error: 'Limite máximo de 31 dias atingido.' });

  days.push(nextNum);
  dayWeekdays.push('');
  if (weeklyDays.length === 4) weeklyDays[3] = nextNum;

  db.prepare('UPDATE months SET days_json = ?, day_weekdays_json = ?, weekly_days_json = ?, deadline_day = ? WHERE id = ?')
    .run(JSON.stringify(days), JSON.stringify(dayWeekdays), JSON.stringify(weeklyDays), nextNum, m.id);
  logAudit(req, {
    action: 'EDITAR',
    entityType: 'Mês',
    entityLabel: `${m.name} · Adicionar Dia Útil`,
    oldValue: `${days.length - 1} dias`,
    newValue: `${days.length} dias (Dia ${nextNum})`
  });
  res.json({ ok: true, addedDay: nextNum });
});

app.post('/api/months/:id/apply-rule', requireAuth, (req, res) => {
  const m = db.prepare('SELECT * FROM months WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Mês não encontrado.' });

  const oldRules = JSON.parse(m.rules_json);
  const days = JSON.parse(m.days_json);
  const weeklyDays = JSON.parse(m.weekly_days_json);
  const rules = req.body.rules || oldRules;
  const teams = db.prepare('SELECT id, name, promotores AS team FROM teams ORDER BY sort_order ASC').all();
  const { goals, aprovTotal } = computeTeamGoalsFromRule(rules, teams);

  runTx(() => {
    db.prepare('UPDATE months SET rules_json = ?, goals_json = ? WHERE id = ?')
      .run(JSON.stringify(rules), JSON.stringify(goals), m.id);

    const geralRows = generatePlannedRows(days, weeklyDays, {
      cadastros: rules.cadastrosTotal,
      montados: rules.montadosTotal,
      avaliados: rules.montadosTotal,
      aprovados: aprovTotal,
      lotes: aprovTotal,
      contratados: rules.contratadosTotal,
      weeklyCont: rules.weeklyCont
    });
    savePlannedForMonthProject(db, m.id, 'geral', geralRows, req.user.username);

    teams.forEach((t) => {
      const rows = generatePlannedRows(days, weeklyDays, goals[t.id]);
      savePlannedForMonthProject(db, m.id, t.id, rows, req.user.username);
    });

    logAudit(req, {
      action: 'EDITAR',
      entityType: 'Regra do Funil',
      entityLabel: `${m.name} · Metas e Previstos (P)`,
      oldValue: `Cad:${oldRules.cadastrosTotal} | Mont:${oldRules.montadosTotal} | Aprov:${oldRules.aprovRate}% | Cont:${oldRules.contratadosTotal}`,
      newValue: `Cad:${rules.cadastrosTotal} | Mont:${rules.montadosTotal} | Aprov:${rules.aprovRate}% | Cont:${rules.contratadosTotal} (${(rules.weeklyCont || []).join('→')})`
    });
  });

  res.json({ ok: true });
});

// ============================================================
// ESTEIRA DE CONTRATAÇÃO API (STATUS POR MÊS)
// ============================================================
app.put('/api/esteira/:monthId', requireAuth, (req, res) => {
  const monthId = req.params.monthId;
  const m = db.prepare('SELECT id, name FROM months WHERE id = ?').get(monthId);
  if (!m) {
    return res.status(404).json({ error: 'Mês não encontrado.' });
  }

  const body = req.body || {};
  const oldRow = db.prepare('SELECT * FROM month_esteira WHERE month_id = ?').get(monthId);
  const now = new Date().toISOString();
  const next = {};
  ESTEIRA_FIELDS.forEach((f) => {
    const hasField = Object.prototype.hasOwnProperty.call(body, f.key);
    const raw = hasField ? body[f.key] : (oldRow ? oldRow[f.col] : 0);
    const num = Number(raw);
    next[f.key] = Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  });

  runTx(() => {
    db.prepare(`
      INSERT INTO month_esteira
      (month_id, para_enquadrar, enquadrado, conforme, pendente, inconforme, contratado, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(month_id) DO UPDATE SET
        para_enquadrar = excluded.para_enquadrar,
        enquadrado = excluded.enquadrado,
        conforme = excluded.conforme,
        pendente = excluded.pendente,
        inconforme = excluded.inconforme,
        contratado = excluded.contratado,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    `).run(
      monthId,
      next.paraEnquadrar,
      next.enquadrado,
      next.conforme,
      next.pendente,
      next.inconforme,
      next.contratado,
      req.user.username,
      now
    );

    ESTEIRA_FIELDS.forEach((f) => {
      const oldVal = oldRow ? (oldRow[f.col] || 0) : 0;
      const newVal = next[f.key];
      if (oldVal !== newVal) {
        logAudit(req, {
          action: oldRow ? 'EDITAR' : 'CRIAR',
          entityType: 'Esteira de Contratação',
          entityLabel: `${m.name} · ${f.label}`,
          oldValue: String(oldVal),
          newValue: String(newVal)
        });
      }
    });
  });

  res.json({
    ok: true,
    esteira: { ...next, updatedBy: req.user.username, updatedAt: now }
  });
});

// ============================================================
// TEAMS API (EQUIPES & PROMOTORES)
// ============================================================
app.put('/api/teams', requireAuth, (req, res) => {
  const updates = req.body.teams;
  if (!Array.isArray(updates) || updates.length === 0) {
    return res.status(400).json({ error: 'Nenhuma equipe informada.' });
  }
  const getPrev = db.prepare('SELECT id, name, promotores FROM teams WHERE id = ?');
  const stmt = db.prepare('UPDATE teams SET name = ?, promotores = ? WHERE id = ?');
  runTx(() => {
    updates.forEach((t) => {
      const name = String(t.name || '').trim();
      const prom = Math.max(1, Math.round(Number(t.team || 1)));
      if (!t.id || !name) return;
      const old = getPrev.get(t.id);
      stmt.run(name, prom, t.id);
      if (old && (old.name !== name || old.promotores !== prom)) {
        logAudit(req, {
          action: 'EDITAR',
          entityType: 'Equipe',
          entityLabel: `Equipe ${name}`,
          oldValue: `${old.name} (${old.promotores} promotores)`,
          newValue: `${name} (${prom} promotores)`
        });
      }
    });
  });
  res.json({ ok: true });
});

app.post('/api/teams', requireAuth, (req, res) => {
  const name = String(req.body.name || '').trim();
  const promotores = Math.max(1, Math.round(Number(req.body.team || 4)));
  if (!name) return res.status(400).json({ error: 'Informe o nome da equipe.' });

  const id = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_') + '_' + Date.now().toString().slice(-3);
  const sortOrder = (db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS nxt FROM teams').get().nxt) || 1;

  runTx(() => {
    db.prepare('INSERT INTO teams (id, name, promotores, sort_order) VALUES (?, ?, ?, ?)').run(id, name, promotores, sortOrder);
    const teams = db.prepare('SELECT id, name, promotores AS team FROM teams ORDER BY sort_order ASC').all();
    const months = db.prepare('SELECT * FROM months').all();
    months.forEach((m) => {
      const days = JSON.parse(m.days_json);
      const weeklyDays = JSON.parse(m.weekly_days_json);
      const rules = JSON.parse(m.rules_json);
      const { goals } = computeTeamGoalsFromRule(rules, teams);
      db.prepare('UPDATE months SET goals_json = ? WHERE id = ?').run(JSON.stringify(goals), m.id);
      const rows = generatePlannedRows(days, weeklyDays, goals[id]);
      savePlannedForMonthProject(db, m.id, id, rows, req.user.username);
    });

    logAudit(req, {
      action: 'CRIAR',
      entityType: 'Equipe',
      entityLabel: `Equipe ${name}`,
      newValue: `${name} (${promotores} promotores)`
    });
  });

  res.json({ ok: true, id });
});

app.delete('/api/teams/:id', requireAuth, (req, res) => {
  const cnt = db.prepare('SELECT COUNT(*) AS c FROM teams').get().c;
  if (cnt <= 1) {
    return res.status(400).json({ error: 'Não é possível remover a última equipe.' });
  }
  const pid = req.params.id;
  const old = db.prepare('SELECT name, promotores FROM teams WHERE id = ?').get(pid);
  runTx(() => {
    db.prepare('DELETE FROM teams WHERE id = ?').run(pid);
    db.prepare('DELETE FROM daily_planned WHERE project_id = ?').run(pid);
    db.prepare('DELETE FROM daily_realized WHERE project_id = ?').run(pid);
    if (old) {
      logAudit(req, {
        action: 'EXCLUIR',
        entityType: 'Equipe',
        entityLabel: `Equipe ${old.name}`,
        oldValue: `${old.name} (${old.promotores} promotores)`,
        newValue: 'Removida'
      });
    }
  });
  res.json({ ok: true });
});

// ============================================================
// USERS CRUD API
// ============================================================
app.get('/api/users', requireAuth, (_req, res) => {
  const users = db.prepare('SELECT id, username, display_name AS displayName, role, created_at AS createdAt, updated_at AS updatedAt FROM users ORDER BY id ASC').all();
  res.json({ users });
});

app.post('/api/users', requireAuth, (req, res) => {
  const username = String(req.body.username || '').trim();
  const displayName = String(req.body.displayName || username).trim();
  const role = String(req.body.role || 'Central de Vendas').trim();
  const password = String(req.body.password || '');

  if (username.length < 2) {
    return res.status(400).json({ error: 'Login precisa ter pelo menos 2 caracteres.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'A senha precisa ter pelo menos 4 caracteres.' });
  }
  const dup = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username);
  if (dup) {
    return res.status(409).json({ error: 'Já existe um usuário com esse login.' });
  }

  const now = new Date().toISOString();
  const info = db.prepare(`
    INSERT INTO users (username, display_name, role, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(username, displayName, role || 'Central de Vendas', hashPassword(password), now, now);

  logAudit(req, {
    action: 'CRIAR',
    entityType: 'Usuário',
    entityLabel: `Usuário ${username}`,
    newValue: `${username} (${displayName} · ${role || 'Central de Vendas'})`
  });

  res.json({ ok: true, id: info.lastInsertRowid });
});

app.put('/api/users/:id', requireAuth, (req, res) => {
  const uid = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado.' });

  const username = String(req.body.username || '').trim();
  const displayName = String(req.body.displayName || username).trim();
  const role = String(req.body.role || 'Central de Vendas').trim();
  const password = String(req.body.password || '');

  if (username.length < 2) {
    return res.status(400).json({ error: 'Login precisa ter pelo menos 2 caracteres.' });
  }
  const dup = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?').get(username, uid);
  if (dup) {
    return res.status(409).json({ error: 'Já existe outro usuário com esse login.' });
  }
  if (password && password.length < 4) {
    return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 4 caracteres.' });
  }

  const now = new Date().toISOString();
  if (password) {
    db.prepare('UPDATE users SET username = ?, display_name = ?, role = ?, password_hash = ?, updated_at = ? WHERE id = ?')
      .run(username, displayName, role, hashPassword(password), now, uid);
  } else {
    db.prepare('UPDATE users SET username = ?, display_name = ?, role = ?, updated_at = ? WHERE id = ?')
      .run(username, displayName, role, now, uid);
  }

  logAudit(req, {
    action: 'EDITAR',
    entityType: 'Usuário',
    entityLabel: `Usuário ${username}`,
    oldValue: `${existing.username} (${existing.display_name} · ${existing.role})`,
    newValue: `${username} (${displayName} · ${role})${password ? ' · Senha redefinida' : ''}`
  });

  res.json({ ok: true });
});

app.delete('/api/users/:id', requireAuth, (req, res) => {
  const uid = Number(req.params.id);
  if (uid === req.user.id) {
    return res.status(400).json({ error: 'Você não pode remover o usuário com o qual está logado agora.' });
  }
  const cnt = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (cnt <= 1) {
    return res.status(400).json({ error: 'Deve existir pelo menos 1 usuário cadastrado.' });
  }
  const existing = db.prepare('SELECT username, display_name, role FROM users WHERE id = ?').get(uid);
  const info = db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  if (info.changes === 0) return res.status(404).json({ error: 'Usuário não encontrado.' });

  if (existing) {
    logAudit(req, {
      action: 'EXCLUIR',
      entityType: 'Usuário',
      entityLabel: `Usuário ${existing.username}`,
      oldValue: `${existing.username} (${existing.display_name} · ${existing.role})`,
      newValue: 'Removido'
    });
  }
  res.json({ ok: true });
});

// ============================================================
// GRACEFUL SHUTDOWN (CHECKPOINT SQLITE WAL CLEANLY)
// ============================================================
const server = app.listen(PORT, () => {
  console.log(`Painel Viana e Moura rodando em http://localhost:${PORT}`);
});

function shutdown() {
  checkpointDb();
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
