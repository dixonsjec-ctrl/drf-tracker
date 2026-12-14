/* DRF Tracker — accounts → sales review → DRF → approved / rejected / pending.
   Storage: Firebase Firestore when a config is present, otherwise this browser (demo mode). */
{
'use strict';

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = s => { if (!s) return ''; const d = D(s); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
const fmtShort = s => { if (!s) return '—'; const d = D(s); return `${d.getDate()} ${MON[d.getMonth()]}`; };
// Weeks are counted inside each month, like the Excel sheet: W1 = 1–7, W2 = 8–14, W3 = 15–21, W4 = 22–28, W5 = 29–end.
// Weeks run Monday–Sunday inside each month, like the Weekly Update sheet. Week 1 starts on the 1st.
const weekStart = s => {
  const ms = s.slice(0, 8) + '01', m = addDays(s, -((D(s).getDay() + 6) % 7)), d1 = D(ms).getDay();
  if (m <= ms) return ms;
  if ((d1 === 6 || d1 === 0) && m <= addDays(ms, d1 === 6 ? 2 : 1)) return ms; // a month starting on a weekend folds it into Week 1
  return m;
};
const weekNo = s => { let n = 1, k = s.slice(0, 8) + '01'; while (weekEnd(k) < s) { k = addDays(weekEnd(k), 1); n++; } return n; };
const monthEnd = s => { const d = D(s); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
const weekEnd = k => { const dk = D(k).getDay(); let sun = addDays(k, 6 - (dk + 6) % 7); if (k.endsWith('-01') && (dk === 6 || dk === 0)) sun = addDays(sun, 7); const me = monthEnd(k); return sun > me ? me : sun; };
const weekRange = k => { const e = weekEnd(k); return `${+k.slice(8, 10)}–${+e.slice(8, 10)} ${MON[+k.slice(5, 7) - 1]}`; };
const monthLabel = k => `${['January','February','March','April','May','June','July','August','September','October','November','December'][+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
const monthStart = s => s.slice(0, 8) + '01';
const quarterStart = s => { const d = D(s); return iso(new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1)); };
const yearStart = s => s.slice(0, 4) + '-01-01';
const bucketKey = (s, g) => g === 'week' ? weekStart(s) : monthStart(s);
const nextBucket = (k, g) => g === 'week' ? addDays(weekEnd(k), 1) : iso(new Date(D(k).getFullYear(), D(k).getMonth() + 1, 1));
const bucketEnd = (k, g) => g === 'week' ? weekEnd(k) : monthEnd(k);
const bucketLabel = (k, g) => { const d = D(k); return g === 'week' ? `W${weekNo(k)} ${MON[d.getMonth()]}` : `${MON[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`; };
const inR = (s, f, t) => !!s && (!f || s >= f) && (!t || s <= t);
const pct = (a, b) => b ? Math.round(a / b * 100) : null;
const pctTxt = (a, b) => { const p = pct(a, b); return p === null ? '—' : p + '%'; };
const keyOf = name => name.toLowerCase().replace(/\(.*?\)/g, ' ')
  .replace(/\b(pvt|private|ltd|limited|llp|inc|india|technologies|technology|tech|systems|solutions|labs|the)\b/g, ' ')
  .replace(/[^a-z0-9]/g, '') || name.toLowerCase();
const newId = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nowISO = () => new Date().toISOString();
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const LS = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};
const K_DATA = 'drf-tracker:demo:v1', K_SET = 'drf-tracker:demo-settings:v1', K_CFG = 'drf-tracker:firebase-config', K_UI = 'drf-tracker:ui:v1';

/* ---------- vocabulary ---------- */
const REVIEW = { awaiting: 'Awaiting review', positive: 'Positive', negative: 'Negative', hold: 'On hold', irrelevant: 'Found not relevant' };
const DRF = { none: 'Not sent', pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };
const STAGES = [['won', 'Won'], ['sql', 'SQL'], ['mql', 'MQL'], ['new', 'New (not shared)'], ['with-sales', 'With sales'], ['shortlisted', 'Shortlisted for DRF'], ['dropped', 'Not a fit'], ['drf-pending', 'DRF pending'], ['drf-approved', 'DRF approved'], ['drf-rejected', 'DRF rejected'], ['drf-any', 'Any DRF submitted'], ['approved-no-mql', 'Approved, not MQL'], ['stale-pending', 'DRF pending 30+ days']];
const stageOf = a => a.won ? 'won' : a.sql ? 'sql' : a.mql ? 'mql' : a.drf && a.drf !== 'none' ? 'drf-' + a.drf : a.review === 'positive' ? 'shortlisted' : a.review === 'negative' || a.review === 'irrelevant' ? 'dropped' : !a.sharedOn ? 'new' : 'with-sales';
const matchStage = (a, s) => {
  if (!s) return true;
  if (s === 'drf-any') return a.drf !== 'none';
  if (s.startsWith('now:')) return stageOf(a) === s.slice(4);
  if (s.startsWith('drf-') && s !== 'drf-any') return a.drf === s.slice(4);
  if (s === 'mql') return !!a.mql; if (s === 'sql') return !!a.sql; if (s === 'won') return !!a.won;
  if (s === 'approved-no-mql') return a.drf === 'approved' && !a.mql;
  if (s === 'stale-pending') return a.drf === 'pending' && a.drfSubmittedOn && a.drfSubmittedOn <= addDays(today(), -30);
  return stageOf(a) === s;
};
const ICON = {
  ok: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  bad: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" stroke-width="2"/></svg>',
  warn: '<svg viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 3.7V6l1.5 1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'
};
const STAGE_PILL = { won: ['ok', 'Won'], sql: ['acc', 'SQL'], mql: ['acc', 'MQL'], 'drf-approved': ['ok', 'DRF approved'], 'drf-rejected': ['bad', 'DRF rejected'], 'drf-pending': ['warn', 'DRF pending'], shortlisted: ['acc', 'Shortlisted'], dropped: ['', 'Not a fit'], 'with-sales': ['', 'With sales'], new: ['', 'New'] };
const stagePill = a => { const [c, l] = STAGE_PILL[stageOf(a)]; return `<span class="pill ${c}">${ICON[c] || ''}${l}</span>`; };
const COLORS = { approved: 'var(--ok)', pending: 'var(--warn)', rejected: 'var(--bad)' };

/* ---------- state ---------- */
const DEFAULT_SETTINGS = () => ({
  owners: [...(window.DRF_SEED?.owners || [])],
  sources: ['Rahul', 'Dixon', 'Leadfeeder', 'LinkedIn page visit', 'Inbound', 'IndiaMART', 'Event / Expo', 'Automation tool', 'Not recorded'],
  targets: { week: 5, month: 20, quarter: 60 }
});
const S = { accounts: [], settings: DEFAULT_SETTINGS(), mode: 'demo', user: null, ready: false, fbProject: '' };
const savedUi = LS.get(K_UI) || {};
const ui = {
  view: 'dashboard',
  dash: savedUi.dash || 'quarter',
  rpt: Object.assign({ tab: 'process', preset: '6m', grain: 'month', from: '', to: '' }, savedUi.rpt), wk: '',
  per: Object.assign({ accounts: 'month', drf: 'month' }, savedUi.per), anchor: { accounts: '', drf: '' }, month: { accounts: '', drf: '' }, proc: '', vis: { per: 'month', anchor: '', cty: '', ind: '', src: '', sort: 'last' }, q: { accounts: '', drf: '' }, fsrc: { accounts: '', drf: '' }, fown: { accounts: '', drf: '' }, list: { accounts: null, drf: null }
};
const saveUi = () => LS.set(K_UI, { dash: ui.dash, rpt: ui.rpt, per: ui.per });

function fromSeed(Sd = window.DRF_SEED) {
  if (!Sd) return [];
  const RV = { p: 'positive', n: 'negative', w: 'hold', '': 'awaiting' }, DR = { n: 'none', p: 'pending', a: 'approved', r: 'rejected' };
  const at = nowISO();
  return Sd.rows.map((r, i) => {
    const [name, si, gen, rv, rvd, oi, d, dd, fl, notes] = r;
    return {
      id: 'seed-' + String(i + 1).padStart(4, '0'), name, nameKey: keyOf(name), source: Sd.sources[si] || 'Not recorded',
      generatedOn: gen, sharedOn: gen, review: RV[rv] || 'awaiting', reviewedOn: rvd || '', owner: oi >= 0 ? Sd.owners[oi] : '',
      drf: DR[d] || 'none', drfSubmittedOn: dd || '', drfDecidedOn: d === 'a' || d === 'r' ? dd : '', mql: !!(fl & 1), sql: !!(fl & 2), notes: notes || '',
      createdAt: at, updatedAt: at, updatedBy: 'Import', history: [{ at, by: 'Import', text: 'Imported from Progress.xlsx' }]
    };
  });
}

/* ---------- listings: every time an account is put in front of sales ---------- */
const listingsOf = a => Array.isArray(a.listings) ? a.listings : (a.generatedOn && a.source !== 'Not recorded' ? [{ on: a.generatedOn, source: a.source, review: a.review || 'awaiting' }] : []);
function reviewSummary(ls, a) {
  const done = ls.filter(l => l.review !== 'awaiting').sort((x, y) => x.on < y.on ? -1 : 1), last = done[done.length - 1];
  const review = a.drf && a.drf !== 'none' ? 'positive' : last ? last.review : 'awaiting';
  return { review, reviewedOn: last ? last.on : (a.drf && a.drf !== 'none' ? a.reviewedOn || a.drfSubmittedOn : '') };
}

/* ---------- stores ---------- */
const LocalStore = {
  async init() {
    let d = LS.get(K_DATA);
    if (!Array.isArray(d)) { d = fromSeed(); LS.set(K_DATA, d); }
    S.accounts = d;
    const st = LS.get(K_SET); if (st) S.settings = Object.assign(DEFAULT_SETTINGS(), st);
    this.loadVisits?.(); S.mode = 'demo'; S.ready = true; render();
  },
  persist() { if (!LS.set(K_DATA, S.accounts)) toast('This browser blocks saving, so changes last until you reload.'); },
  async add(docs) { S.accounts.push(...docs); this.persist(); },
  async updateMany(list) {
    for (const { id, patch, hist } of list) {
      const a = S.accounts.find(x => x.id === id); if (!a) continue;
      Object.assign(a, patch); if (hist) a.history = (a.history || []).concat(hist).slice(-60);
    }
    this.persist();
  },
  async remove(id) { S.accounts = S.accounts.filter(x => x.id !== id); this.persist(); },
  async saveSettings(st) { S.settings = st; LS.set(K_SET, st); },
  async replaceAll(docs) { S.accounts = docs; this.persist(); }
};

const FB_V = '10.12.2';
const FirebaseStore = {
  async init(cfg) {
    const base = `https://www.gstatic.com/firebasejs/${FB_V}/`;
    const [app, auth, fs] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js')]);
    this.m = { ...auth, ...fs };
    this.app = app.initializeApp(cfg);
    this.auth = auth.getAuth(this.app);
    try { this.db = fs.initializeFirestore(this.app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) }); }
    catch { this.db = fs.getFirestore(this.app); }
    S.mode = 'firebase'; S.fbProject = cfg.projectId || '';
    auth.onAuthStateChanged(this.auth, u => {
      S.user = u; S.authKnown = true; S.denied = false;
      S.needVerify = !!u && !u.emailVerified;
      if (!u || S.needVerify) { this.unsub?.(); S.ready = false; S.accounts = []; render(); return; }
      this.listen();
    });
  },
  listen() {
    const { collection, onSnapshot, doc } = this.m; this.unsub?.();
    const denied = err => { if (err.code === 'permission-denied') { S.denied = true; S.ready = false; render(); } else fbError(err); };
    const u1 = onSnapshot(collection(this.db, 'accounts'), snap => {
      S.denied = false; S.accounts = snap.docs.map(d => ({ id: d.id, ...d.data() })); S.ready = true; render();
    }, denied);
    const u3 = onSnapshot(collection(this.db, 'team'), snap => { S.team = snap.docs.map(d => d.id).sort(); if (S.ready && ui.view === 'settings') render(); }, () => { });
    const u2 = onSnapshot(doc(this.db, 'meta', 'settings'), d => {
      if (d.exists()) S.settings = Object.assign(DEFAULT_SETTINGS(), d.data()); if (S.ready) render();
    }, fbError);
    const u4 = this.listenVisits();
    this.unsub = () => { u1(); u2(); u3(); u4(); };
  },
  signIn(email, pw) { return this.m.signInWithEmailAndPassword(this.auth, email, pw); },
  google() { return this.m.signInWithPopup(this.auth, new this.m.GoogleAuthProvider()); },
  async signUp(email, pw) { const c = await this.m.createUserWithEmailAndPassword(this.auth, email, pw); await this.m.sendEmailVerification(c.user); },
  resendVerify() { return this.m.sendEmailVerification(this.auth.currentUser); },
  async recheck() { await this.auth.currentUser?.reload(); const u = this.auth.currentUser; S.needVerify = !!u && !u.emailVerified; if (!S.needVerify && u) this.listen(); else render(); },
  addTeam(email) { return this.m.setDoc(this.m.doc(this.db, 'team', email), { addedBy: who(), addedAt: nowISO() }); },
  removeTeam(email) { return this.m.deleteDoc(this.m.doc(this.db, 'team', email)); },
  reset(email) { return this.m.sendPasswordResetEmail(this.auth, email); },
  signOut() { return this.m.signOut(this.auth); },
  async batched(items, fn) {
    const { writeBatch } = this.m;
    for (let i = 0; i < items.length; i += 400) { const b = writeBatch(this.db); items.slice(i, i + 400).forEach(x => fn(b, x)); await b.commit(); }
  },
  async add(docs) { const { doc } = this.m; await this.batched(docs, (b, d) => { const { id, ...rest } = d; b.set(doc(this.db, 'accounts', id), rest); }); },
  async updateMany(list) {
    const { doc, arrayUnion } = this.m;
    await this.batched(list, (b, { id, patch, hist }) => { const p = { ...patch }; if (hist?.length) p.history = arrayUnion(...hist); b.update(doc(this.db, 'accounts', id), p); });
  },
  async remove(id) { await this.m.deleteDoc(this.m.doc(this.db, 'accounts', id)); },
  async saveSettings(st) { S.settings = st; await this.m.setDoc(this.m.doc(this.db, 'meta', 'settings'), st); },
  async replaceAll(docs) {
    const { doc } = this.m;
    await this.batched(S.accounts.map(a => a.id), (b, id) => b.delete(doc(this.db, 'accounts', id)));
    await this.add(docs);
  }
};
let store = LocalStore;

function fbError(err) {
  console.error(err);
  const msg = err.code === 'permission-denied'
    ? 'Firebase refused access. Check that your email is in the team list in firestore.rules.'
    : 'Firebase error: ' + err.message;
  toast(msg);
}

/* ---------- mutations ---------- */
const who = () => S.user?.email || 'You';
const refresh = () => { if (S.mode === 'demo') render(); };

async function mutate(ids, fn, label, undoable = true) {
  const list = [], before = [];
  for (const id of ids) {
    const a = S.accounts.find(x => x.id === id); if (!a) continue;
    const p = fn(a); if (!p) continue;
    const changed = {}, prev = {};
    for (const k in p) if ((a[k] ?? '') !== (p[k] ?? '')) { changed[k] = p[k]; prev[k] = a[k] ?? (typeof p[k] === 'boolean' ? false : ''); }
    if (!Object.keys(changed).length) continue;
    const at = nowISO();
    list.push({ id, patch: { ...changed, updatedAt: at, updatedBy: who() }, hist: [{ at, by: who(), text: label }] });
    before.push({ id, patch: prev });
  }
  if (!list.length) { toast('Nothing changed'); return; }
  try { await store.updateMany(list); } catch (e) { toast('Could not save: ' + e.message); return; }
  refresh();
  if (undoable) toast(`${label} · ${plural(list.length, 'account')}`, 'Undo', async () => {
    const at = nowISO();
    await store.updateMany(before.map(b => ({ id: b.id, patch: { ...b.patch, updatedAt: at, updatedBy: who() }, hist: [{ at, by: who(), text: 'Undo: ' + label }] })));
    refresh();
  });
}

const act = {
  review: (ids, v) => mutate(ids, a => ({
    review: v, reviewedOn: v === 'awaiting' ? '' : (a.review === v && a.reviewedOn ? a.reviewedOn : today()), sharedOn: a.sharedOn || today()
  }), `Sales review → ${REVIEW[v]}`),
  drf: (ids, v) => mutate(ids, a => v === 'none'
    ? { drf: 'none', drfSubmittedOn: '', drfDecidedOn: '' }
    : {
      drf: v, review: 'positive', reviewedOn: a.reviewedOn || today(), sharedOn: a.sharedOn || today(),
      drfSubmittedOn: a.drfSubmittedOn || today(),
      drfDecidedOn: v === 'pending' ? '' : (a.drf === v && a.drfDecidedOn ? a.drfDecidedOn : today())
    }, v === 'pending' ? 'Sent for DRF' : `DRF → ${DRF[v]}`),
  share: ids => mutate(ids, a => ({ sharedOn: a.sharedOn || today() }), 'Shared with sales'),
  owner: (ids, o) => mutate(ids, () => ({ owner: o }), `Owner → ${o || 'none'}`),
  desc: (id, t) => mutate([id], () => ({ description: t }), 'Intent updated'),
  flag: (id, f) => {
    const a = S.accounts.find(x => x.id === id); if (!a) return;
    const v = !a[f], t = today(), on = k => a[k + 'On'] || t;
    const p = f === 'won' ? { won: v, wonOn: v ? on('won') : '' }
      : f === 'sql' ? { sql: v, sqlOn: v ? on('sql') : '', ...(v && !a.mql ? { mql: true, mqlOn: t } : {}) }
        : { mql: v, mqlOn: v ? on('mql') : '', ...(!v ? { sql: false, sqlOn: '', won: false, wonOn: '' } : {}) };
    return mutate([id], () => p, `${f === 'won' ? 'Won' : f.toUpperCase()} ${v ? 'on' : 'off'}`);
  },
  listReview: (id, i, v) => {
    const a = S.accounts.find(x => x.id === id); if (!a) return;
    const ls = listingsOf(a).map((l, j) => { if (j !== +i) return l; const r = l.review === v ? 'awaiting' : v, o = { ...l, review: r }; if (r === 'awaiting') delete o.rOn; else o.rOn = today(); return o; });
    return mutate([id], x => ({ listings: ls, ...reviewSummary(ls, x), sharedOn: x.sharedOn || today() }), `Sales review → ${REVIEW[ls[+i].review]}`);
  }
};

/* ---------- stats ---------- */
function stats(f, t, list = S.accounts) {
  const r = { gen: 0, rev: 0, pos: 0, neg: 0, hold: 0, irr: 0, drf: 0, ap: 0, rj: 0, pe: 0, mql: 0, sql: 0 };
  for (const a of list) {
    for (const l of listingsOf(a)) if (inR(l.on, f, t)) { r.gen++; if (l.review !== 'awaiting') { r.rev++; r[{ positive: 'pos', negative: 'neg', hold: 'hold', irrelevant: 'irr' }[l.review]]++; } }
    if (a.drf !== 'none' && inR(a.drfSubmittedOn, f, t)) { r.drf++; r[{ approved: 'ap', rejected: 'rj', pending: 'pe' }[a.drf]]++; if (a.mql) r.mql++; if (a.sql) r.sql++; }
  }
  return r;
}
function buckets(f, t, g) {
  const out = []; let k = bucketKey(f, g);
  while (k <= t) { const e = bucketEnd(k, g); out.push({ key: k, from: k < f ? f : k, to: e > t ? t : e, label: bucketLabel(k, g), ...stats(k < f ? f : k, e > t ? t : e) }); k = nextBucket(k, g); }
  return out;
}

/* ---------- small UI pieces ---------- */
let toastT;
function toast(msg, btn, fn) {
  const l = $('#layer'); $('.toast', l)?.remove(); clearTimeout(toastT);
  const el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${btn ? `<button type="button">${esc(btn)}</button>` : ''}`;
  if (btn) el.querySelector('button').onclick = () => { el.remove(); fn(); };
  l.append(el); toastT = setTimeout(() => el.remove(), btn ? 7000 : 4500);
}
const tip = $('#tip');
function showTip(html, x, y) {
  tip.innerHTML = html; tip.classList.remove('hidden');
  const r = tip.getBoundingClientRect();
  let lx = x + 14, ly = y + 14;
  if (lx + r.width > innerWidth - 8) lx = x - r.width - 14;
  if (ly + r.height > innerHeight - 8) ly = y - r.height - 14;
  tip.style.left = Math.max(8, lx) + 'px'; tip.style.top = Math.max(8, ly) + 'px';
}
const hideTip = () => tip.classList.add('hidden');
const opts = (arr, cur, blank) => (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') + arr.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
const ownersList = () => [...new Set([...S.settings.owners, ...S.accounts.map(a => a.owner).filter(Boolean)])].sort();
const sourcesList = () => [...new Set([...S.settings.sources, ...S.accounts.map(a => a.source).filter(Boolean)])];
const tgt = g => { const d = PT().drf; return g === 'week' ? d.w : g === 'month' ? d.m : g === 'quarter' ? d.m * 3 : 0; };

/* ---------- charts ---------- */
const niceTicks = v => { const step = niceMax(Math.max(v, 1) / 4); const top = Math.max(step, Math.ceil(v / step) * step); return { top, step: step < 1 ? 1 : step }; };
const niceMax = v => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; };
const topRound = (x, y, w, h, r) => { r = Math.min(r, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; };
function mountChart(el, drawFn) {
  el._ro?.disconnect();
  const svg = el.querySelector('svg');
  const draw = () => { if (el.clientWidth) drawFn(svg, el.clientWidth, el.clientHeight); };
  el._ro = new ResizeObserver(draw); el._ro.observe(el); draw();
}
function stackChart(el, bs, target) {
  mountChart(el, (svg, W, H) => {
    const narrow = W < 520, m = { l: 30, r: target ? 60 : 8, t: 18, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const { top, step } = niceTicks(Math.ceil(Math.max(target || 0, ...bs.map(b => b.drf), 1)));
    const y = v => m.t + ih - v / top * ih, n = bs.length || 1, bw = iw / n, barW = Math.max(6, Math.min(44, bw * .6));
    const every = Math.ceil(n / Math.max(1, Math.floor(iw / (narrow ? 52 : 64))));
    let s = '';
    for (let v = 0; v <= top + 1e-9; v += step) { const yy = y(v); s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--faint)">${Math.round(v)}</text>`; }
    bs.forEach((b, i) => {
      const x = m.l + bw * i + (bw - barW) / 2; let base = b.ap + b.pe + b.rj, acc = 0;
      const segs = [['ap', 'approved'], ['pe', 'pending'], ['rj', 'rejected']].filter(([k]) => b[k] > 0);
      segs.forEach(([k, c], j) => {
        const y0 = y(acc), y1 = y(acc + b[k]); acc += b[k];
        const h = Math.max(0, y0 - y1 - (j < segs.length - 1 ? 2 : 0));
        s += j === segs.length - 1 ? `<path d="${topRound(x, y1, barW, h, 4)}" fill="${COLORS[c]}"/>` : `<rect x="${x}" y="${y1 + 2}" width="${barW}" height="${h}" fill="${COLORS[c]}"/>`;
      });
      if (base && (!narrow || n <= 8)) s += `<text x="${x + barW / 2}" y="${y(base) - 5}" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--ink)" stroke="var(--bg)" stroke-width="3" paint-order="stroke">${base}</text>`;
      if (i % every === 0) s += `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(b.label)}</text>`;
      s += `<rect data-i="${i}" x="${m.l + bw * i}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>`;
    });
    if (target) { const ty = y(target); s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${ty}" y2="${ty}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${m.l + iw + 6}" y="${ty + 4}" font-size="11.5" fill="var(--ink)">Target ${target}</text>`; }
    s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}" stroke="var(--line2)"/>`;
    svg.innerHTML = s;
    svg.onmousemove = e => {
      const i = e.target.dataset?.i; if (i === undefined) return hideTip(); const b = bs[i];
      showTip(`<b>${esc(b.label)}</b>${[['Approved', b.ap, 'approved'], ['Pending', b.pe, 'pending'], ['Rejected', b.rj, 'rejected']].map(([l, v, c]) => `<div class="tr"><span><i style="background:${COLORS[c]}"></i>${l}</span><span>${v}</span></div>`).join('')}<div class="tr"><span>DRF sent</span><b>${b.drf}</b></div>${target ? `<div class="tr"><span>Target</span><span>${target}</span></div>` : ''}`, e.clientX, e.clientY);
    };
    svg.onmouseleave = hideTip;
  });
}
function lineChart(el, bs, series) {
  mountChart(el, (svg, W, H) => {
    const narrow = W < 520, m = { l: 30, r: 12, t: 16, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    const { top, step } = niceTicks(Math.ceil(Math.max(1, ...bs.flatMap(b => series.map(s => b[s.key])))));
    const n = bs.length, x = i => m.l + (n === 1 ? iw / 2 : iw * i / (n - 1)), y = v => m.t + ih - v / top * ih;
    const every = Math.ceil(n / Math.max(1, Math.floor(iw / (narrow ? 52 : 64))));
    let s = '';
    for (let v = 0; v <= top + 1e-9; v += step) { const yy = y(v); s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--faint)">${Math.round(v)}</text>`; }
    bs.forEach((b, i) => { if (i % every === 0) s += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(b.label)}</text>`; });
    s += `<line id="xh" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--line2)" visibility="hidden"/>`;
    series.forEach(se => {
      s += `<polyline fill="none" stroke="${se.color}" stroke-width="2" stroke-linejoin="round" points="${bs.map((b, i) => `${x(i)},${y(b[se.key])}`).join(' ')}"/>`;
      bs.forEach((b, i) => { s += `<circle cx="${x(i)}" cy="${y(b[se.key])}" r="4" fill="${se.color}" stroke="var(--bg)" stroke-width="2"/>`; });
    });
    s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}" stroke="var(--line2)"/><rect id="hit" x="${m.l - 10}" y="${m.t}" width="${iw + 20}" height="${ih}" fill="transparent"/>`;
    svg.innerHTML = s;
    const xh = svg.querySelector('#xh');
    svg.onmousemove = e => {
      const r = svg.getBoundingClientRect(), px = e.clientX - r.left;
      const i = Math.max(0, Math.min(n - 1, Math.round(n === 1 ? 0 : (px - m.l) / iw * (n - 1)))), b = bs[i];
      xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('visibility', 'visible');
      showTip(`<b>${esc(b.label)}</b>${series.map(se => `<div class="tr"><span><i style="background:${se.color}"></i>${se.label}</span><span>${b[se.key]}</span></div>`).join('')}<div class="tr"><span>Positive rate</span><span>${pctTxt(b.pos, b.rev)}</span></div>`, e.clientX, e.clientY);
    };
    svg.onmouseleave = () => { hideTip(); xh.setAttribute('visibility', 'hidden'); };
  });
}
const legendStack = target => `<div class="legend"><span><i class="sw" style="background:var(--ok)"></i>Approved</span><span><i class="sw" style="background:var(--warn)"></i>Pending</span><span><i class="sw" style="background:var(--bad)"></i>Rejected</span>${target ? '<span><i class="ln"></i>Target</span>' : ''}</div>`;

/* ---------- web visitors (Leadfeeder uploads) ---------- */
// Stored as one row per company per day: VS.rows[`${date}_${companyKey}`]; company profiles in VS.co[companyKey].
// Firebase: meta/visits-YYYY-MM-1 (days 1-15) and -2 (16-31) hold { rows }, meta/visit-companies holds { co }.
const VS = { rows: {}, co: {}, ready: false };
const K_VIS = 'drf-tracker:visits:v1';
const slug = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const visDoc = d => `visits-${d.slice(0, 7)}-${+d.slice(8, 10) <= 15 ? 1 : 2}`;

LocalStore.loadVisits = function () { const v = LS.get(K_VIS) || {}; VS.rows = v.rows || {}; VS.co = v.co || {}; VS.ready = true; };
LocalStore.saveVisits = async function (rows, co) {
  Object.assign(VS.rows, rows); for (const k in co) VS.co[k] = { ...VS.co[k], ...co[k] };
  if (!LS.set(K_VIS, { rows: VS.rows, co: VS.co })) toast('This browser blocks saving, so visitor data lasts until you reload.');
};
LocalStore.removeVisits = async function (keys) { keys.forEach(k => delete VS.rows[k]); LS.set(K_VIS, { rows: VS.rows, co: VS.co }); };
FirebaseStore.saveVisits = async function (rows, co) {
  const { doc, writeBatch } = this.m, groups = {};
  for (const [k, r] of Object.entries(rows)) (groups[visDoc(r.d)] ||= {})[k] = r;
  const ops = Object.entries(groups).map(([id, rr]) => [doc(this.db, 'meta', id), { rows: rr }]);
  if (Object.keys(co).length) ops.push([doc(this.db, 'meta', 'visit-companies'), { co }]);
  for (let i = 0; i < ops.length; i += 400) { const b = writeBatch(this.db); ops.slice(i, i + 400).forEach(([ref, data]) => b.set(ref, data, { merge: true })); await b.commit(); }
};
FirebaseStore.removeVisits = async function (keys) {
  const { doc, writeBatch, FieldPath, deleteField } = this.m;
  for (let i = 0; i < keys.length; i += 400) { const b = writeBatch(this.db); keys.slice(i, i + 400).forEach(k => b.update(doc(this.db, 'meta', visDoc(k.slice(0, 10))), new FieldPath('rows', k), deleteField())); await b.commit(); }
};
FirebaseStore.listenVisits = function () {
  const { collection, onSnapshot } = this.m;
  return onSnapshot(collection(this.db, 'meta'), snap => {
    const rows = {}, co = {};
    snap.docs.forEach(d => { if (d.id.startsWith('visits-')) Object.assign(rows, d.data().rows || {}); else if (d.id === 'visit-companies') Object.assign(co, d.data().co || {}); });
    VS.rows = rows; VS.co = co; VS.ready = true; if (S.ready && ui.view === 'visitors') render();
  }, () => { VS.ready = true; });
};

/* reading files */
let xlsxP;
const loadXlsx = () => xlsxP ||= new Promise((ok, bad) => {
  if (window.XLSX) return ok(window.XLSX);
  const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
  s.onload = () => ok(window.XLSX); s.onerror = () => { xlsxP = null; bad(new Error('Could not load the Excel reader. Check your internet connection, or upload a CSV.')); };
  document.head.append(s);
});
function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = [',', ';', '\t'].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
async function readSheet(file) {
  if (/\.(csv|txt|tsv)$/i.test(file.name)) return parseCsv(await file.text());
  const X = await loadXlsx();
  const wb = X.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  let best = [];
  for (const n of wb.SheetNames) { const r = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }); if (r.length > best.length) best = r; }
  return best;
}
const num = v => typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[, ]/g, '')) || 0;
function toSec(v) {
  if (v instanceof Date) return v.getHours() * 3600 + v.getMinutes() * 60 + v.getSeconds();
  if (typeof v === 'number') return v > 0 && v < 1 ? Math.round(v * 86400) : Math.round(v);
  const s = String(v ?? '').trim(); if (!s) return 0;
  if (/^\d+(:\d+){1,2}$/.test(s)) return s.split(':').reduce((t, x) => t * 60 + +x, 0);
  const h = s.match(/(\d+)\s*h/), m = s.match(/(\d+)\s*m(?!s)/), sc = s.match(/(\d+)\s*s/);
  if (h || m || sc) return (h ? +h[1] * 3600 : 0) + (m ? +m[1] * 60 : 0) + (sc ? +sc[1] : 0);
  return Math.round(num(s));
}
function toDay(v, dmy) {
  if (v instanceof Date) return isNaN(v) ? '' : iso(v);
  if (typeof v === 'number') return v > 20000 && v < 80000 ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : '';
  const s = String(v ?? '').trim(); if (!s) return '';
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) { let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += 2000; let d = dmy ? a : b, mo = dmy ? b : a; if (mo > 12) [d, mo] = [mo, d]; return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`; }
  const t = Date.parse(s); return isNaN(t) ? '' : iso(new Date(t));
}
const VCOLS = {
  name: ['name', 'company name', 'company', 'lead name', 'organization'],
  cid: ['company id', 'lead id'],
  last: ['last visit', 'last seen', 'last visit date', 'latest visit', 'last visited'],
  vdate: ['visit start date', 'visit started date', 'visit date', 'date'],
  vtime: ['visit start time', 'time'],
  vid: ['visit id'],
  url: ['url', 'page url', 'page', 'page path'],
  vis: ['number of visits', 'visits', 'sessions'],
  pv: ['number of pageviews', 'pageviews', 'page views'],
  sec: ["visits' length", 'visits length', 'visit length', 'time on page', 'duration'],
  src: ['source'],
  med: ['medium'],
  lp: ['landing page path', 'landing page'],
  ind: ['industry', 'lead industry'],
  emp: ['employee range', 'approx. employees', 'employees', 'company size', 'employee count'],
  cty: ['country', 'lead country', 'visit country'],
  city: ['city', 'lead city', 'visit city'],
  reg: ['region', 'lead region'],
  web: ['web address', 'website', 'website url', 'domain', 'lead website url'],
  li: ['linkedin page', 'linkedin'],
  link: ['dealfront view link', 'leadfeeder link', 'link'],
  who: ['assignee'],
  tags: ['tags']
};
const VLABEL = { name: 'Company name', last: 'Last visit (date)', vdate: 'Visit date', vtime: 'Visit time', vid: 'Visit ID', url: 'Page URL', vis: 'Visits', pv: 'Pageviews', sec: 'Time on site', src: 'Source', med: 'Medium', lp: 'Landing page', ind: 'Industry', emp: 'Company size', cty: 'Country', city: 'City', web: 'Website' };
const normH = h => String(h ?? '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
function detectHeader(rows) {
  let best = { i: -1, map: {}, n: 0 };
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const hs = rows[i].map(normH), map = {}, used = new Set();
    for (const [f, syn] of Object.entries(VCOLS)) for (const s of syn) { const j = hs.indexOf(s); if (j >= 0 && !used.has(j)) { map[f] = j; used.add(j); break; } }
    const n = Object.keys(map).length; if (n > best.n) best = { i, map, n };
  }
  return best;
}
const pathOf = u => { let s = String(u || '').trim(); if (!s) return ''; s = s.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0]; if (s.length > 1) s = s.replace(/\/+$/, ''); return s || '/'; };
function buildVisits(rows, hi, map) {
  const type = map.vid != null || (map.url != null && map.vdate != null) ? 'visit' : 'company';
  const dateCol = type === 'visit' ? map.vdate : map.last;
  if (map.name == null) return { error: 'No company name column found. Pick it below.' , type };
  if (dateCol == null) return { error: `No ${type === 'visit' ? 'visit date' : '"Last visit"'} column found. Pick it below.`, type };
  const data = rows.slice(hi + 1).filter(r => r && r.some(c => String(c ?? '').trim()));
  const ds = data.map(r => String(r[dateCol] ?? '')).filter(s => /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(s));
  const dmy = !ds.some(s => +s.split(/[./-]/)[1] > 12) || ds.some(s => +s.split(/[./-]/)[0] > 12);
  const get = (r, f) => map[f] == null ? '' : r[map[f]];
  const str = (r, f) => String(get(r, f) ?? '').trim();
  const out = {}, co = {}; let skipped = 0;
  const prof = (r, ck) => {
    const p = { n: str(r, 'name') }; for (const f of ['cid', 'ind', 'emp', 'cty', 'city', 'reg', 'web', 'li', 'link', 'who', 'tags']) { const v = str(r, f); if (v && v !== 'N/A') p[f] = v.slice(0, 300); }
    co[ck] = { ...co[ck], ...p };
  };
  const srcOf = r => [str(r, 'src'), str(r, 'med')].filter(Boolean).join(' / ');
  if (type === 'company') {
    for (const r of data) {
      const n = str(r, 'name'), d = toDay(get(r, 'last'), dmy); if (!n || !d) { skipped++; continue; }
      const ck = slug(n); if (!ck) { skipped++; continue; } prof(r, ck);
      const k = `${d}_${ck}`, o = out[k];
      const row = { d, ck, n, ex: 'c', vis: num(get(r, 'vis')) || 1, pv: num(get(r, 'pv')), sec: toSec(get(r, 'sec')), src: srcOf(r), lp: pathOf(str(r, 'lp')) };
      out[k] = o ? { ...o, vis: o.vis + row.vis, pv: o.pv + row.pv, sec: o.sec + row.sec } : row;
    }
  } else {
    const g = {};
    for (const r of data) {
      const n = str(r, 'name'), d = toDay(get(r, 'vdate'), dmy); if (!n || !d) { skipped++; continue; }
      const ck = slug(n); if (!ck) { skipped++; continue; } prof(r, ck);
      const k = `${d}_${ck}`, x = g[k] ||= { d, ck, n, visits: new Set(), pv: 0, sec: 0, pages: {}, first: null };
      const t = str(r, 'vtime'), vid = str(r, 'vid') || (d + t);
      x.visits.add(vid); x.pv++; x.sec += toSec(get(r, 'sec'));
      const p = pathOf(str(r, 'url')); if (p) x.pages[p] = (x.pages[p] || 0) + 1;
      if (!x.first || t < x.first.t) x.first = { t, src: srcOf(r), lp: p };
    }
    for (const [k, x] of Object.entries(g)) out[k] = { d: x.d, ck: x.ck, n: x.n, ex: 'v', vis: x.visits.size, pv: x.pv, sec: x.sec, src: x.first?.src || '', lp: x.first?.lp || '',
      pages: Object.entries(x.pages).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([p, c]) => ({ p, c })) };
  }
  // merge with what is already stored: a visit export (page-level) beats a company export for the same company and day
  let added = 0, updated = 0;
  for (const [k, r] of Object.entries(out)) {
    const e = VS.rows[k]; if (!e) { added++; continue; } updated++;
    if (r.ex === 'c' && e.ex === 'v') out[k] = { ...e, src: e.src || r.src, lp: e.lp || r.lp };
    else if (r.ex === 'v' && e.ex === 'c') out[k] = { ...r, src: r.src || e.src, lp: r.lp || e.lp };
  }
  const dates = Object.values(out).map(r => r.d).sort();
  return { type, rows: out, co, added, updated, skipped, from: dates[0], to: dates[dates.length - 1], companies: new Set(Object.values(out).map(r => r.ck)).size, total: data.length };
}

function openVisitImport(file) {
  const l = $('#layer');
  l.innerHTML = `<div class="scrim" data-act="close"></div><div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="viT">
    <header><div><h2 id="viT">Import web visitors</h2><p class="small muted" style="margin:4px 0 0">${esc(file.name)}</p></div><button class="x" data-act="close" aria-label="Close">×</button></header>
    <div class="body" id="viB"><p class="muted">Reading the file…</p></div>
    <footer><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="button" id="viGo" disabled>Import</button></footer></div>`;
  let rows, hdr, map, res;
  const show = () => {
    res = buildVisits(rows, hdr.i, map);
    const heads = (rows[hdr.i] || []).map((h, j) => [String(j), String(h || `Column ${j + 1}`)]);
    const fields = ['name', res.type === 'visit' ? 'vdate' : 'last', 'vis', 'pv', 'sec', 'src', 'med', ...(res.type === 'visit' ? ['url', 'vid'] : ['lp']), 'cty', 'city', 'ind', 'emp', 'web'];
    const sample = res.rows ? Object.values(res.rows).sort((a, b) => b.d < a.d ? -1 : 1).slice(0, 6) : [];
    $('#viB').innerHTML = `
      ${res.error ? `<div class="dup bad-t"><b>${esc(res.error)}</b></div>` : `<div class="vi-sum">
        <div><div class="k">File type</div><div class="v sm">${res.type === 'visit' ? 'Visit export (page views)' : 'Company export'}</div></div>
        <div><div class="k">Dates</div><div class="v sm">${res.from ? `${fmtShort(res.from)} – ${fmtShort(res.to)} ${res.to.slice(0, 4)}` : '—'}</div></div>
        <div><div class="k">Companies</div><div class="v">${res.companies}</div></div>
        <div><div class="k">New day records</div><div class="v">${res.added}</div></div>
        <div><div class="k">Already imported</div><div class="v">${res.updated}</div></div></div>
        <p class="small muted" style="margin:8px 0 0">${res.updated ? `${res.updated} company-days were in an earlier upload and will be updated, not counted twice. ` : ''}${res.skipped ? `${res.skipped} rows have no company name or date and will be skipped. ` : ''}${res.type === 'company' ? 'Company exports count each company on its “Last visit” date. For page-by-page analytics, upload the Visit export too.' : ''}</p>`}
      <details class="vi-map" ${res.error ? 'open' : ''}><summary>Columns (${Object.keys(map).length} matched automatically)</summary>
        <div class="vi-grid">${fields.map(f => `<label class="f"><span>${VLABEL[f]}</span><select data-vf="${f}">${opts(heads, map[f] == null ? '' : String(map[f]), '— not in file —')}</select></label>`).join('')}</div></details>
      ${sample.length ? `<h3 class="small muted" style="margin:14px 0 6px;font-weight:600">Preview</h3><div class="tbl-wrap"><table class="sheet"><thead><tr><th>Date</th><th>Company</th><th class="r">Visits</th><th class="r">Pageviews</th><th>Source</th></tr></thead><tbody>${sample.map(r => `<tr><td class="num">${fmtShort(r.d)}</td><td>${esc(r.n)}</td><td class="r num">${r.vis}</td><td class="r num">${r.pv || '—'}</td><td>${esc(r.src || '—')}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    $('#viGo').disabled = !!res.error || !res.rows || !Object.keys(res.rows).length;
    $('#viGo').textContent = res.rows ? `Import ${plural(Object.keys(res.rows).length, 'record')}` : 'Import';
    $$('#viB [data-vf]').forEach(s => s.onchange = () => { const f = s.dataset.vf; if (s.value === '') delete map[f]; else map[f] = +s.value; show(); });
  };
  readSheet(file).then(r => {
    rows = r; hdr = detectHeader(rows);
    if (hdr.i < 0) { hdr = { i: 0, map: {} }; }
    map = { ...hdr.map }; show();
  }).catch(err => { $('#viB').innerHTML = `<div class="dup bad-t"><b>Could not read this file.</b> ${esc(err.message)}</div>`; });
  $('#viGo').onclick = async () => {
    const b = $('#viGo'); b.disabled = true; b.textContent = 'Importing…';
    try {
      await store.saveVisits(res.rows, res.co); closeLayer();
      ui.vis.anchor = vKey(res.to, ui.vis.per); render();
      toast(`Imported ${res.companies} ${res.companies === 1 ? 'company' : 'companies'} from ${fmtShort(res.from)} to ${fmtShort(res.to)}`);
    } catch (err) { b.disabled = false; b.textContent = 'Try again'; toast('Could not import: ' + err.message); }
  };
}

/* analytics */
const vKey = (d, per) => per === 'day' ? d : per === 'week' ? weekStart(d) : per === 'month' ? monthStart(d) : yearStart(d);
const vName = (k, per) => per === 'day' ? `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][D(k).getDay()]} ${fmtShort(k)} ${k.slice(0, 4)}` : per === 'week' ? `Week ${weekNo(k)} · ${weekRange(k)} ${k.slice(0, 4)}` : per === 'month' ? monthLabel(k) : k.slice(0, 4);
const vEnd = (k, per) => per === 'day' ? k : per === 'week' ? weekEnd(k) : per === 'month' ? monthEnd(k) : k.slice(0, 4) + '-12-31';
const dur = s => { s = Math.round(s || 0); if (!s) return '—'; const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}h ${m}m` : m ? `${m}m ${String(x).padStart(2, '0')}s` : `${x}s`; };
const vSrc = r => r.src || 'Not recorded';
function vRowsAll() { return Object.entries(VS.rows).map(([k, r]) => ({ k, ...r, co: VS.co[r.ck] || {} })); }
const vPass = r => (!ui.vis.cty || (r.co.cty || 'Unknown') === ui.vis.cty) && (!ui.vis.ind || (r.co.ind || 'Unknown') === ui.vis.ind) && (!ui.vis.src || vSrc(r) === ui.vis.src);
function hbars(title, items, total, unit) {
  const top = items.slice(0, 8), more = items.length - top.length;
  return `<div class="card"><h2 class="h3">${title}</h2>${top.length ? `<div class="hb">${top.map(([l, c, sub]) => { const p = total ? Math.round(c / total * 100) : 0;
    return `<div class="hb-r" title="${esc(l)}: ${c} ${unit}${sub ? ' · ' + esc(sub) : ''}"><i style="width:${Math.max(p, 1)}%"></i><span class="l">${esc(l)}</span><span class="c num">${c}<small> · ${p}%</small></span></div>`; }).join('')}</div>${more > 0 ? `<p class="small muted" style="margin:8px 0 0">+ ${more} more</p>` : ''}` : '<p class="muted small" style="margin:0">No data for this period.</p>'}</div>`;
}
function countBy(rows, fn) { const m = new Map(); for (const r of rows) { const k = fn(r) || 'Unknown'; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(r.ck); } return [...m].map(([k, s]) => [k, s.size]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); }
function vBarChart(el, bs) {
  mountChart(el, (svg, W, H) => {
    const m = { l: 30, r: 8, t: 18, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    let { top, step } = niceTicks(Math.max(1, ...bs.map(b => b.c))); if (step % 1) { step = Math.ceil(step); top = Math.ceil(top / step) * step; }
    const y = v => m.t + ih - v / top * ih, n = bs.length || 1, bw = iw / n, barW = Math.max(6, Math.min(40, bw * .62));
    const every = Math.ceil(n / Math.max(1, Math.floor(iw / 56)));
    let s = '';
    for (let v = 0; v <= top + 1e-9; v += step) { const yy = y(v); s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--faint)">${Math.round(v)}</text>`; }
    bs.forEach((b, i) => {
      const x = m.l + bw * i + (bw - barW) / 2, h = y(0) - y(b.c);
      if (b.c) s += `<path d="${topRound(x, y(b.c), barW, h, 4)}" fill="var(--accent)"/>`;
      if (b.c && n <= 16) s += `<text x="${x + barW / 2}" y="${y(b.c) - 5}" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--ink)" stroke="var(--bg)" stroke-width="3" paint-order="stroke">${b.c}</text>`;
      if (i % every === 0) s += `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(b.label)}</text>`;
      s += `<rect data-i="${i}" x="${m.l + bw * i}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>`;
    });
    s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}" stroke="var(--line2)"/>`;
    svg.innerHTML = s;
    svg.onmousemove = e => { const i = e.target.dataset?.i; if (i === undefined) return hideTip(); const b = bs[i];
      showTip(`<b>${esc(b.full)}</b><div class="tr"><span>Companies</span><b>${b.c}</b></div><div class="tr"><span>Visits</span><span>${b.v}</span></div><div class="tr"><span>Pageviews</span><span>${b.pv}</span></div>`, e.clientX, e.clientY); };
    svg.onmouseleave = hideTip;
  });
}
function vCompanies(rows) {
  const m = new Map();
  for (const r of rows) {
    const x = m.get(r.ck) || { ck: r.ck, n: r.co.n || r.n, co: r.co, vis: 0, pv: 0, sec: 0, last: '', first: '9', src: '', pages: {}, days: 0 };
    x.vis += r.vis || 0; x.pv += r.pv || 0; x.sec += r.sec || 0; x.days++;
    if (r.d >= x.last) { x.last = r.d; x.src = r.src || x.src; } if (r.d < x.first) x.first = r.d;
    (r.pages || []).forEach(p => { x.pages[p.p] = (x.pages[p.p] || 0) + p.c; }); if (r.lp && !r.pages) x.pages[r.lp] = (x.pages[r.lp] || 0) + 1;
    m.set(r.ck, x);
  }
  return [...m.values()];
}
const acctByKey = () => new Map(S.accounts.map(a => [a.nameKey || keyOf(a.name), a]));
function renderVisitors(v) {
  ui.vis ||= { per: 'month', anchor: '', cty: '', ind: '', src: '', sort: 'last' };
  const all = vRowsAll(), per = ui.vis.per;
  const head = `<div class="view-h"><div><h1>Web visitors</h1><p>Companies visiting the website, from Leadfeeder exports. Upload an Excel or CSV export and it adds to the analytics.</p></div>
    <div class="row no-print"><input type="file" id="viFile" accept=".xlsx,.xls,.csv,.txt" hidden>
    <button class="btn primary" type="button" data-vact="upload">↑ Upload Leadfeeder export</button></div></div>`;
  if (!VS.ready) { v.innerHTML = head + '<div class="card empty">Loading visitor data…</div>'; return vWire(v); }
  if (!all.length) {
    v.innerHTML = head + `<div class="card vi-empty" data-drop="1"><h2>No visitor data yet</h2>
      <ol><li>In Leadfeeder, open <b>Web Visitors → All companies</b> and pick a date range (e.g. Last 7 days).</li>
      <li>Click the <b>download</b> icon and export as <b>Excel</b> or <b>CSV</b>. Choose <b>Companies</b> for company analytics, or <b>Visits</b> to also get page-by-page analytics. You can upload both.</li>
      <li>Upload the file here, or drag it onto this box. Uploading the same dates again won't double count.</li></ol>
      <button class="btn primary" type="button" data-vact="upload">↑ Upload Leadfeeder export</button></div>`;
    return vWire(v);
  }
  const periods = [...new Set(all.map(r => vKey(r.d, per)))].sort().reverse();
  const k = periods.includes(ui.vis.anchor) ? ui.vis.anchor : periods[0]; ui.vis.anchor = k;
  const idx = periods.indexOf(k), e = vEnd(k, per);
  const inP = all.filter(r => r.d >= k && r.d <= e), rows = inP.filter(vPass);
  const firstSeen = new Map(); for (const r of all) if (!firstSeen.has(r.ck) || r.d < firstSeen.get(r.ck)) firstSeen.set(r.ck, r.d);
  const cos = vCompanies(rows), acc = acctByKey();
  const nCo = cos.length, visits = rows.reduce((t, r) => t + (r.vis || 0), 0), pvs = rows.reduce((t, r) => t + (r.pv || 0), 0), secs = rows.reduce((t, r) => t + (r.sec || 0), 0);
  const elapsed = per === 'day' ? 1 : Math.max(1, daysIn(k, e < today() ? e : today()) + 1);
  const fresh = cos.filter(c => firstSeen.get(c.ck) >= k).length, inTracker = cos.filter(c => acc.has(keyOf(c.n))).length;
  // trend buckets (only ones with data)
  let chart = '';
  if (per !== 'day') {
    const sub = per === 'year' ? 'month' : 'day', g = new Map();
    for (const r of rows) { const sk = sub === 'month' ? monthStart(r.d) : r.d; const x = g.get(sk) || { set: new Set(), v: 0, pv: 0 }; x.set.add(r.ck); x.v += r.vis || 0; x.pv += r.pv || 0; g.set(sk, x); }
    const bs = [...g.keys()].sort().map(sk => { const x = g.get(sk); return { label: sub === 'month' ? MON[+sk.slice(5, 7) - 1] : fmtShort(sk), full: sub === 'month' ? monthLabel(sk) : vName(sk, 'day'), c: x.set.size, v: x.v, pv: x.pv }; });
    chart = `<div class="card"><h2 class="h3">Companies visiting per ${sub}</h2><div class="fig" id="viChart" style="height:220px"><svg role="img" aria-label="Unique companies per ${sub}"></svg></div></div>`;
    setTimeout(() => { const el = $('#viChart'); if (el) vBarChart(el, bs); });
  }
  const pageItems = (() => { const m = new Map(); for (const r of rows) { const ps = r.pages?.length ? r.pages : r.lp ? [{ p: r.lp, c: r.pv || 1 }] : []; for (const p of ps) { const x = m.get(p.p) || { c: 0, s: new Set() }; x.c += p.c; x.s.add(r.ck); m.set(p.p, x); } } return [...m].map(([p, x]) => [p, x.s.size, `${x.c} views`]).sort((a, b) => b[1] - a[1]); })();
  const hasPages = rows.some(r => r.pages?.length);
  const fv = (key, fn) => [...new Set(inP.map(fn))].sort((a, b) => a.localeCompare(b));
  const sorter = { last: (a, b) => b.last.localeCompare(a.last) || b.vis - a.vis, visits: (a, b) => b.vis - a.vis, pv: (a, b) => b.pv - a.pv, time: (a, b) => b.sec - a.sec, name: (a, b) => a.n.localeCompare(b.n) }[ui.vis.sort] || ((a, b) => 0);
  cos.sort(sorter);
  const anyF = ui.vis.cty || ui.vis.ind || ui.vis.src;
  v.innerHTML = head + `
    <div class="monthbar no-print">
      <div class="seg" role="group" aria-label="Period">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']].map(([p0, l]) => `<button type="button" class="acc" data-vact="per" data-v="${p0}" aria-pressed="${per === p0}">${l}</button>`).join('')}</div>
      <button class="btn sm" type="button" data-vact="go" data-v="${periods[idx + 1] || ''}" ${periods[idx + 1] ? '' : 'disabled'} aria-label="Previous">‹</button>
      <select data-vchg="anchor" aria-label="Choose ${per}">${periods.map(x => `<option value="${x}"${x === k ? ' selected' : ''}>${esc(vName(x, per))}</option>`).join('')}</select>
      <button class="btn sm" type="button" data-vact="go" data-v="${periods[idx - 1] || ''}" ${idx > 0 ? '' : 'disabled'} aria-label="Next">›</button>
      <span class="fsep"></span>
      <select data-vchg="cty" aria-label="Country"${ui.vis.cty ? ' class="on"' : ''}><option value="">All countries</option>${fv('cty', r => r.co.cty || 'Unknown').map(x => `<option${x === ui.vis.cty ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <select data-vchg="ind" aria-label="Industry"${ui.vis.ind ? ' class="on"' : ''}><option value="">All industries</option>${fv('ind', r => r.co.ind || 'Unknown').map(x => `<option${x === ui.vis.ind ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <select data-vchg="src" aria-label="Traffic source"${ui.vis.src ? ' class="on"' : ''}><option value="">All sources</option>${fv('src', vSrc).map(x => `<option${x === ui.vis.src ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      ${anyF ? '<button class="btn sm" type="button" data-vact="fclr">Clear filters</button>' : ''}
    </div>
    <div class="msum">${[['Companies', nCo, 'var(--accent)'], ['Visits', visits, ''], ['Pageviews', pvs || '—', ''], [per === 'day' ? 'Time on site' : per === 'year' ? 'Avg companies / month' : 'Avg companies / day', per === 'day' ? dur(secs) : per === 'year' ? (nCo / Math.max(1, new Set(rows.map(r => r.d.slice(0, 7))).size)).toFixed(1).replace(/\.0$/, '') : (nCo / elapsed).toFixed(1).replace(/\.0$/, ''), ''], ['New this ' + per, fresh, 'var(--ok)'], ['Already in tracker', inTracker, 'var(--s1)']].map(([l, val, c]) => `<div><div class="k">${c ? `<i class="dot" style="background:${c}"></i>` : ''}${l}</div><div class="v">${val}</div></div>`).join('')}</div>
    ${!rows.length ? `<div class="card empty">No visitors match these filters in this ${per}.</div>` : `
    ${chart}
    <div class="grid g3 vi-cards">
      ${hbars('Top countries', countBy(rows, r => r.co.cty), nCo, 'companies')}
      ${hbars('Top industries', countBy(rows, r => r.co.ind), nCo, 'companies')}
      ${hbars('Top traffic sources', countBy(rows, vSrc), nCo, 'companies')}
      ${hbars(hasPages ? 'Top pages' : 'Top landing pages', pageItems, nCo, 'companies')}
      ${hbars('Top cities', countBy(rows, r => r.co.city), nCo, 'companies')}
      ${hbars('Company size', countBy(rows, r => r.co.emp), nCo, 'companies')}
    </div>
    <div class="card" style="margin-top:16px;padding:0">
      <div class="listbar" style="padding:14px 18px;margin:0"><div><b>Companies this ${per}</b> <span class="muted">· ${nCo}</span></div>
        <div class="no-print" style="display:flex;gap:8px;align-items:center"><label class="small muted" for="viSort">Sort</label><select id="viSort" data-vchg="sort" style="width:auto;min-height:32px;font-size:13px">${[['last', 'Last seen'], ['visits', 'Most visits'], ['pv', 'Most pageviews'], ['time', 'Most time'], ['name', 'Name']].map(([a, b]) => `<option value="${a}"${ui.vis.sort === a ? ' selected' : ''}>${b}</option>`).join('')}</select>
        <button class="btn sm" type="button" data-vact="csv">Download CSV</button></div></div>
      <div class="tbl-wrap"><table class="stack sheet vi-tbl"><thead><tr><th class="r" style="width:40px">#</th><th>Company</th><th>Location</th><th>Industry</th><th class="r">Visits</th><th class="r">Pages</th><th class="r">Time</th><th>Source</th><th>Last seen</th><th>Top page</th><th>In tracker</th></tr></thead><tbody>${cos.map((c, i) => {
        const a = acc.get(keyOf(c.n)), tp = Object.entries(c.pages).sort((x, y) => y[1] - x[1])[0], isNew = firstSeen.get(c.ck) >= k;
        return `<tr><td class="r muted">${i + 1}</td>
          <td class="nm"><b>${esc(c.n)}</b>${isNew ? ' <span class="pill acc" style="font-size:11px;padding:0 7px">New</span>' : ''}${c.co.web ? `<span class="src">${esc(c.co.web.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</span>` : ''}</td>
          <td data-l="Location">${esc([c.co.city, c.co.cty].filter(Boolean).join(', ') || '—')}</td>
          <td data-l="Industry">${esc(c.co.ind || '—')}</td>
          <td data-l="Visits" class="r num">${c.vis}</td><td data-l="Pages" class="r num">${c.pv || '—'}</td><td data-l="Time" class="r num">${dur(c.sec)}</td>
          <td data-l="Source">${esc(c.src || '—')}</td>
          <td data-l="Last seen" class="num">${fmtShort(c.last)}${c.days > 1 ? `<span class="src">${c.days} days</span>` : ''}</td>
          <td data-l="Top page" class="vi-page">${tp ? `<span title="${esc(tp[0])}">${esc(tp[0])}</span>` : '—'}</td>
          <td data-l="In tracker">${a ? `<button type="button" class="linkish" data-act="open" data-id="${esc(a.id)}">${stagePill(a)}</button>` : `<button class="btn sm" type="button" data-vact="send" data-ck="${esc(c.ck)}">Send to sales review</button>`}</td></tr>`; }).join('')}</tbody></table></div></div>`}
    ${isOwner() || S.mode === 'demo' ? `<p class="small muted no-print" style="margin-top:18px">Uploaded the wrong file? <button type="button" class="linkish danger-t" data-vact="wipe">Delete all visitor data for ${esc(vName(k, per))}</button></p>` : ''}`;
  v._vis = { cos, rows, inP, k, per };
  vWire(v);
}
function vWire(v) {
  const file = $('#viFile', v);
  if (file) file.onchange = () => { const f = file.files[0]; file.value = ''; if (f) openVisitImport(f); };
  v.onclick = async e => {
    const el = e.target.closest('[data-vact]'); if (!el) return;
    const A = el.dataset.vact, st = v._vis;
    if (A === 'upload') return file?.click();
    if (A === 'per') { ui.vis.per = el.dataset.v; ui.vis.anchor = ''; return render(); }
    if (A === 'go') { ui.vis.anchor = el.dataset.v; return render(); }
    if (A === 'fclr') { ui.vis.cty = ui.vis.ind = ui.vis.src = ''; return render(); }
    if (A === 'csv') {
      const q = x => `"${String(x ?? '').replace(/"/g, '""')}"`;
      const lines = [['Company', 'Website', 'City', 'Country', 'Industry', 'Company size', 'Visits', 'Pageviews', 'Time (sec)', 'Source', 'First seen', 'Last seen', 'Top page'], ...st.cos.map(c => [c.n, c.co.web, c.co.city, c.co.cty, c.co.ind, c.co.emp, c.vis, c.pv, c.sec, c.src, c.first, c.last, (Object.entries(c.pages).sort((x, y) => y[1] - x[1])[0] || [''])[0]])];
      return download(`web-visitors-${st.k}-${st.per}.csv`, lines.map(r => r.map(q).join(',')).join('\n'));
    }
    if (A === 'send') {
      const c = st.cos.find(x => x.ck === el.dataset.ck); if (!c) return;
      if (acctByKey().has(keyOf(c.n))) return toast(`${c.n} is already in the tracker`);
      const at = nowISO(), d = today(), tp = (Object.entries(c.pages).sort((x, y) => y[1] - x[1])[0] || [])[0];
      const desc = `Visited the website ${plural(c.vis, 'time')}${c.pv ? `, ${c.pv} pageviews` : ''} (${fmtShort(c.first)}–${fmtShort(c.last)})${tp ? `; top page ${tp}` : ''}${c.co.ind ? `. ${c.co.ind}` : ''}${c.co.city ? `, ${c.co.city}` : ''}.`;
      const doc0 = { id: newId(), name: c.n, nameKey: keyOf(c.n), description: desc, source: 'Leadfeeder', generatedOn: c.first, sharedOn: d, listings: [{ on: d, source: 'Leadfeeder', review: 'awaiting' }],
        review: 'awaiting', reviewedOn: '', owner: '', drf: 'none', drfSubmittedOn: '', drfDecidedOn: '', mql: false, mqlOn: '', sql: false, sqlOn: '', won: false, wonOn: '', notes: '',
        createdAt: at, updatedAt: at, updatedBy: who(), history: [{ at, by: who(), text: 'Added from Web visitors and sent to sales' }] };
      el.disabled = true;
      try { await store.add([doc0]); refresh(); toast(`${c.n} sent to sales review`); } catch (err) { el.disabled = false; toast('Could not add: ' + err.message); }
      return;
    }
    if (A === 'wipe') {
      if (!el.classList.contains('armed')) { el.classList.add('armed'); el.textContent = `Click again to delete ${st.inP.length} records for ${vName(st.k, st.per)}`; setTimeout(() => { if (el.isConnected) { el.classList.remove('armed'); el.textContent = `Delete all visitor data for ${vName(st.k, st.per)}`; } }, 5000); return; }
      try { await store.removeVisits(st.inP.map(r => r.k)); ui.vis.anchor = ''; render(); toast('Deleted visitor data for ' + vName(st.k, st.per)); } catch (err) { toast('Could not delete: ' + err.message); }
    }
  };
  v.onchange = e => { const el = e.target.closest('[data-vchg]'); if (!el) return; ui.vis[el.dataset.vchg] = el.value; render(); };
  v.ondragover = e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); v.classList.add('dropping'); } };
  v.ondragleave = e => { if (e.target === v || !v.contains(e.relatedTarget)) v.classList.remove('dropping'); };
  v.ondrop = e => { e.preventDefault(); v.classList.remove('dropping'); const f = e.dataTransfer?.files?.[0]; if (f) openVisitImport(f); };
}

/* ---------- routing / render ---------- */
const VIEWS = ['dashboard', 'accounts', 'drf', 'visitors', 'reports', 'settings'];
function route() { const h = location.hash.slice(1); ui.view = VIEWS.includes(h) ? h : 'dashboard'; render(); window.scrollTo(0, 0); }
function render() {
  $('#boot')?.remove();
  const badge = $('#modeBadge');
  badge.textContent = S.mode === 'firebase' ? (S.user ? 'Live · Firebase' : S.authKnown ? 'Firebase · signed out' : 'Connecting…') : 'Demo · this browser';
  badge.classList.toggle('live', S.mode === 'firebase' && !!S.user);
  const needLogin = S.mode === 'firebase' && S.authKnown && (!S.user || S.needVerify || S.denied);
  $('#addBtn').classList.toggle('hidden', needLogin || !S.ready || ui.view === 'accounts' || ui.view === 'drf' || ui.view === 'visitors');
  $$('.nav a').forEach(a => { if (a.dataset.v === ui.view && !needLogin) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  $$('main>section').forEach(s => s.classList.add('hidden'));
  if (needLogin) { const v = $('#v-login'); v.classList.remove('hidden'); renderLogin(v); return; }
  if (!S.ready) { const v = $('#v-login'); v.classList.remove('hidden'); v.innerHTML = '<p class="muted">Loading your accounts…</p>'; return; }
  const v = $('#v-' + ui.view); v.classList.remove('hidden');
  ({ dashboard: renderDashboard, accounts: x => renderSheet(x, 'accounts'), drf: x => renderSheet(x, 'drf'), visitors: renderVisitors, reports: renderReports, settings: renderSettings })[ui.view](v);
}

/* ---------- login ---------- */
const OWNER = () => (window.TRACKER_OWNER || '').toLowerCase();
const isOwner = () => !!S.user && (S.user.email || '').toLowerCase() === OWNER();
function renderLogin(v) {
  const state = !S.user ? 'login' : S.needVerify ? 'verify' : 'denied';
  if (v.dataset.state === state && $('.login', v)) return;
  v.dataset.state = state;
  if (state === 'verify') {
    v.innerHTML = `<div class="login card"><h1>Check your inbox</h1><p>We sent a verification link to <b>${esc(S.user.email)}</b>. Open it, then come back and click Continue. Check spam if you don't see it.</p>
      <button class="btn primary" type="button" id="vfGo">I've verified, continue</button>
      <div class="row"><button class="btn" type="button" id="vfRe">Send the link again</button><button class="btn ghost" type="button" data-act="signout">Use another account</button></div></div>`;
    $('#vfGo').onclick = () => FirebaseStore.recheck();
    $('#vfRe').onclick = async () => { try { await FirebaseStore.resendVerify(); toast('Sent again'); } catch (e) { toast(e.message); } };
    return;
  }
  if (state === 'denied') {
    v.innerHTML = `<div class="login card"><h1>Almost there</h1><p>You're signed in as <b>${esc(S.user.email)}</b>, but this email isn't on the DRF Tracker team yet.</p>
      <p class="muted">Ask ${esc(OWNER() || 'the tracker owner')} to add it under Settings → Team. Then reload this page.</p>
      <div class="row"><button class="btn primary" type="button" onclick="location.reload()">Reload</button><button class="btn" type="button" data-act="signout">Use another account</button></div></div>`;
    return;
  }
  v.innerHTML = `<div class="login card">
    <h1>Sign in</h1><p class="muted" style="margin:0">DRF Tracker. Only people added to the team can see the data.</p>
    <button class="btn primary" type="button" id="lgG"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Continue with Google</button>
    <div class="or"><span>or use your work email</span></div>
    <form id="loginForm" style="display:grid;gap:12px">
      <label class="f"><span>Email</span><input type="email" id="lgE" autocomplete="username" required></label>
      <label class="f"><span>Password</span><input type="password" id="lgP" autocomplete="current-password" minlength="6" required></label>
      <p id="lgErr" class="small" style="color:var(--bad-ink);margin:0" role="alert"></p>
      <div class="row"><button class="btn" type="submit">Sign in</button><button class="btn" type="button" id="lgNew">Create my login</button></div>
      <button class="btn ghost sm" type="button" id="lgReset">Forgot password?</button>
    </form>
    <p class="small muted" style="margin:0">First time with a work email? Type your email and choose a password, then click <b>Create my login</b>. We'll email you a link to confirm it's you.</p></div>`;
  const err = m => { $('#lgErr').textContent = m; };
  const nice = e => /popup-closed|cancelled-popup/.test(e.code || '') ? '' : /invalid|wrong|not-found|credential/.test(e.code || '') ? 'That email and password do not match.' : /email-already-in-use/.test(e.code || '') ? 'This email already has a login. Click Sign in instead.' : /weak-password/.test(e.code || '') ? 'Use at least 6 characters for the password.' : e.message;
  $('#lgG').onclick = async () => { err(''); try { await FirebaseStore.google(); } catch (e) { err(nice(e)); } };
  $('#loginForm').onsubmit = async e => { e.preventDefault(); err(''); try { await FirebaseStore.signIn($('#lgE').value.trim(), $('#lgP').value); } catch (x) { err(nice(x)); } };
  $('#lgNew').onclick = async () => {
    const em = $('#lgE').value.trim(), pw = $('#lgP').value; err('');
    if (!em || pw.length < 6) { err('Type your work email and a password of at least 6 characters.'); return; }
    try { await FirebaseStore.signUp(em, pw); } catch (x) { err(nice(x)); }
  };
  $('#lgReset').onclick = async () => {
    const em = $('#lgE').value.trim(); if (!em) { err('Type your email first.'); return; }
    try { await FirebaseStore.reset(em); toast('Password reset email sent to ' + em); } catch (x) { err(nice(x)); }
  };
}

/* ---------- dashboard ---------- */
const PERIODS = [['week', 'This week'], ['month', 'This month'], ['quarter', 'This quarter'], ['year', 'This year'], ['all', 'All time']];
function periodRange(p, t = today()) {
  if (p === 'week') { const f = weekStart(t), pf = weekStart(addDays(f, -1)); const pt = addDays(pf, daysIn(f, t)); return [f, t, pf, pt > weekEnd(pf) ? weekEnd(pf) : pt]; }
  if (p === 'month') { const f = monthStart(t); const pf = monthStart(addDays(f, -1)); return [f, t, pf, addDays(pf, daysIn(f, t))]; }
  if (p === 'quarter') { const f = quarterStart(t); const pf = quarterStart(addDays(f, -1)); return [f, t, pf, addDays(pf, daysIn(f, t))]; }
  if (p === 'year') { const f = yearStart(t); const pf = yearStart(addDays(f, -1)); return [f, t, pf, addDays(pf, daysIn(f, t))]; }
  return ['', t, null, null];
}
function daysIn(f, t) { return Math.round((D(t) - D(f)) / 864e5); }
const periodTarget = p => p === 'week' ? tgt('week') : p === 'month' ? tgt('month') : p === 'quarter' ? tgt('quarter') : p === 'year' ? tgt('month') * 12 : 0;

function renderDashboard(v) {
  const [f, t, pf, pt] = periodRange(ui.dash);
  const st = stats(f, t), pv = pf ? stats(pf, pt) : null;
  const pLabel = PERIODS.find(p => p[0] === ui.dash)[1].toLowerCase();
  const target = periodTarget(ui.dash);
  const allPending = S.accounts.filter(a => a.drf === 'pending').length;
  const delta = (k) => pv ? (() => { const d = st[k] - pv[k]; return `<span class="d">${d === 0 ? 'same as' : (d > 0 ? '+' : '') + d + ' vs'} last period</span>`; })() : '<span class="d">since January</span>';
  const kp = [
    ['Accounts generated', st.gen, delta('gen'), ''],
    ['Reviewed by sales', st.rev, `<span class="d">${pctTxt(st.pos, st.rev)} positive</span>`, ''],
    ['Sent for DRF', st.drf, target ? `<span class="d">${st.drf} of ${target} target</span>` : delta('drf'), 'var(--accent)'],
    ['DRF approved', st.ap, `<span class="d">${pctTxt(st.ap, st.ap + st.rj)} approval rate</span>`, 'var(--ok)'],
    ['DRF rejected', st.rj, delta('rj'), 'var(--bad)'],
    ['DRF pending', st.pe, `<span class="d">${allPending} pending overall</span>`, 'var(--warn)']
  ];
  // cohort funnel: accounts generated in the period
  const co = S.accounts.filter(a => inR(a.generatedOn, f, t));
  const fn = [
    ['Generated', co.length, ''], ['Shared with sales', co.filter(a => a.sharedOn).length, ''],
    ['Reviewed', co.filter(a => a.review !== 'awaiting').length, ''], ['Positive', co.filter(a => a.review === 'positive').length, ''],
    ['Sent for DRF', co.filter(a => a.drf !== 'none').length, ''], ['DRF approved', co.filter(a => a.drf === 'approved').length, 'ok'],
    ['MQL', co.filter(a => a.mql).length, 's1'], ['SQL', co.filter(a => a.sql).length, 's1']
  ];
  const fmax = Math.max(1, fn[0][1]);
  // attention
  const old = d => d && d <= addDays(today(), -30);
  const L = {
    waiting: S.accounts.filter(a => stageOf(a) === 'with-sales').sort((a, b) => a.sharedOn < b.sharedOn ? -1 : 1),
    short: S.accounts.filter(a => stageOf(a) === 'shortlisted').sort((a, b) => a.reviewedOn < b.reviewedOn ? -1 : 1),
    stale: S.accounts.filter(a => a.drf === 'pending' && old(a.drfSubmittedOn)).sort((a, b) => a.drfSubmittedOn < b.drfSubmittedOn ? -1 : 1),
    nomql: S.accounts.filter(a => a.drf === 'approved' && !a.mql)
  };
  const att = (t, d, list, stage) => `<div class="att-i"><div><div class="t">${t}</div><div class="names">${list.length ? esc(list.slice(0, 4).map(a => a.name).join(', ')) + (list.length > 4 ? '…' : '') : d}</div></div>
    <div style="display:flex;gap:10px;align-items:center"><span class="n">${list.length}</span>${list.length ? `<button class="btn sm" data-act="goto" data-f='${esc(JSON.stringify({ stage }))}' data-t="${esc(t)}">Open</button>` : ''}</div></div>`;
  const last12 = (() => { const t2 = today(); const f2 = monthStart(addDays(monthStart(t2), -334)); return buckets(f2, t2, 'month'); })();

  v.innerHTML = processSection() + `<div class="view-h" style="margin-top:28px"><div><h1 style="font-size:26px">DRF pipeline</h1><p>${st.drf} accounts sent for DRF ${ui.dash === 'all' ? 'so far' : pLabel}${target ? `, against a target of ${target}` : ''}. ${st.ap} approved, ${st.rj} rejected, ${st.pe} still pending.</p></div>
    <div class="chips" role="group" aria-label="Period">${PERIODS.map(([k, l]) => `<button class="chip" type="button" data-act="period" data-v="${k}" aria-pressed="${k === ui.dash}">${l}</button>`).join('')}</div></div>
    <div class="kpis">${kp.map(([k, val, d, c]) => `<div class="kpi"><div class="k">${c ? `<i class="dot" style="background:${c}"></i>` : ''}${k}</div><div class="v">${val}</div>${d}</div>`).join('')}</div>
    <div class="grid g-dash">
      <div class="card"><h2>Where ${ui.dash === 'all' ? 'all accounts' : `${pLabel}'s accounts`} got to</h2><p class="small muted" style="margin:-6px 0 12px">Accounts generated ${ui.dash === 'all' ? 'since January' : pLabel}, by the furthest stage they reached.</p>
        <div class="funnel">${fn.map(([l, n, c], i) => `<div class="fn"><span>${l}</span><div class="bar"><i class="${c}" style="width:${n / fmax * 100}%"></i></div><span class="c">${n}</span><span class="cv">${i ? pctTxt(n, fn[i - 1][1]) : ''}</span></div>`).join('')}</div>
        <p class="small muted" style="margin:10px 0 0">Right column: share of the step above.</p></div>
      <div class="card"><h2>DRF sent each month</h2>${legendStack(tgt('month'))}<div class="fig" id="dashChart"><svg role="img" aria-label="DRF submissions per month, stacked by outcome"></svg></div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>Needs attention</h2><div class="att">
      ${att('Waiting for a sales review', 'Nothing waiting', L.waiting, 'with-sales')}
      ${att('Shortlisted, not yet sent for DRF', 'Every positive account has a DRF', L.short, 'shortlisted')}
      ${att('DRF pending for over 30 days', 'No old pending DRFs', L.stale, 'stale-pending')}
      ${att('DRF approved, not yet marked MQL', 'All approved accounts are MQL', L.nomql, 'approved-no-mql')}
    </div></div>`;
  stackChart($('#dashChart'), last12, tgt('month'));
}

/* ---------- the monthly process: fetched → shared with sales → reviewed → shared for DR → DR approved ---------- */
// Each step is counted by the date that step happened, so a DR approved this month counts this month
// even when the account was fetched or shared for DR last month.
const PROC_DEF = { fetched: { w: 15, m: 60 }, shared: { w: 15, m: 60 }, reviewed: { w: 15, m: 60 }, drf: { w: 15, w2: 20, m: 60, m2: 80 }, approved: { w: 3, m: 13 } };
const PSTEPS = [
  ['fetched', 'Accounts fetched', 'Found from any source (date found)'],
  ['shared', 'Shared with sales', 'Sent to sales for review'],
  ['reviewed', 'Reviewed by sales', 'Sales gave Positive / Negative / On hold'],
  ['drf', 'Shared for DR', 'DR / DRF submitted'],
  ['approved', 'DR approved', 'Approval received (any submit date)']
];
const PT = () => { const p = S.settings.process || {}, o = {}; for (const k in PROC_DEF) o[k] = { ...PROC_DEF[k], ...(p[k] || {}) }; return o; };
const reviewedOn = l => l.rOn || l.on;
function procCounts(f, t) {
  const c = { fetched: 0, shared: 0, reviewed: 0, pos: 0, drf: 0, approved: 0, rejected: 0, L: { fetched: [], shared: [], reviewed: [], drf: [], approved: [] } };
  for (const a of S.accounts) {
    if (inR(a.generatedOn, f, t)) { c.fetched++; c.L.fetched.push(a); }
    const ls = listingsOf(a);
    const sh = ls.filter(l => inR(l.on, f, t)).length; if (sh) { c.shared += sh; c.L.shared.push(a); }
    const rv = ls.filter(l => l.review !== 'awaiting' && inR(reviewedOn(l), f, t)); if (rv.length) { c.reviewed += rv.length; c.pos += rv.filter(l => l.review === 'positive').length; c.L.reviewed.push(a); }
    if (a.drf !== 'none' && inR(a.drfSubmittedOn, f, t)) { c.drf++; c.L.drf.push(a); }
    const dd = decidedOn(a);
    if (inR(dd, f, t)) { if (a.drf === 'approved') { c.approved++; c.L.approved.push(a); } else if (a.drf === 'rejected') c.rejected++; }
  }
  return c;
}
// target for a date range: a full week gets the weekly target, a short week (the bit of a month on either end) gets a share of it
function procTarget(step, per, f, t) {
  const p = PT()[step];
  if (per === 'week') { const d = daysIn(f, t) + 1, k = d >= 5 ? 1 : d / 7; return { lo: Math.ceil(p.w * k), hi: p.w2 ? Math.ceil(p.w2 * k) : 0 }; }
  if (per === 'year') return { lo: p.m * 12, hi: p.m2 ? p.m2 * 12 : 0 };
  if (per === 'quarter') return { lo: p.m * 3, hi: p.m2 ? p.m2 * 3 : 0 };
  return { lo: p.m, hi: p.m2 || 0 };
}
const tgtTxt = tg => tg.hi && tg.hi > tg.lo ? `${tg.lo}–${tg.hi}` : String(tg.lo);
// how a step is doing: hit / on pace / behind, with how many more are needed
function procStatus(n, tg, f, t) {
  const now = today();
  if (!tg.lo) return { cls: '', txt: '', pct: 0, exp: null };
  const pct = Math.min(100, n / tg.lo * 100);
  if (n >= tg.lo) return { cls: 'ok', txt: tg.hi && n < tg.hi ? `Target met · stretch ${tg.hi}` : 'Target met', pct, exp: null };
  if (now > t) return { cls: 'bad', txt: `Missed by ${tg.lo - n}`, pct, exp: null };
  if (now < f) return { cls: '', txt: 'Not started', pct, exp: 0 };
  const frac = (daysIn(f, now) + 1) / (daysIn(f, t) + 1), exp = tg.lo * frac, left = tg.lo - n, daysLeft = daysIn(now, t) + 1;
  const per = daysLeft > 7 ? ` · about ${Math.ceil(left / (daysLeft / 7))} a week` : '';
  return n >= Math.floor(exp) ? { cls: 'acc', txt: `On pace · ${left} more to go${per}`, pct, exp: exp / tg.lo * 100 } : { cls: 'warn', txt: `Behind · need ${left} more in ${plural(daysLeft, 'day')}${per}`, pct, exp: exp / tg.lo * 100 };
}
function procTiles(c, per, f, t, hl) {
  return `<div class="proc">${PSTEPS.map(([k, l, d], i) => {
    const tg = procTarget(k, per, f, t), st = procStatus(c[k], tg, f, t);
    const extra = k === 'reviewed' ? `${c.pos} positive${c.reviewed ? ` (${pctTxt(c.pos, c.reviewed)})` : ''}` : k === 'approved' ? `${c.rejected} rejected${c.approved + c.rejected ? ` · ${pctTxt(c.approved, c.approved + c.rejected)} approval rate` : ''}` : k === 'drf' ? `${S.accounts.filter(a => a.drf === 'pending').length} pending overall` : '';
    return `${i ? '<span class="parr" aria-hidden="true">›</span>' : ''}<div class="pt ${hl && !hl.includes(k) ? 'dim' : ''} ${k === 'approved' ? 'goal' : ''}" title="${esc(d)}">
      <div class="k"><span class="n">${i + 1}</span>${l}</div>
      <div class="v">${c[k]}<small> / ${tgtTxt(tg)}</small></div>
      <div class="meter" role="img" aria-label="${c[k]} of ${tgtTxt(tg)}"><i class="${st.cls}" style="width:${st.pct}%"></i>${st.exp ? `<b style="left:${Math.min(100, st.exp)}%" title="Where you should be by today"></b>` : ''}</div>
      <div class="s ${st.cls}-t">${st.txt || '&nbsp;'}</div>${extra ? `<div class="pxt">${extra}</div>` : ''}</div>`;
  }).join('')}</div>`;
}
// compact strip used on the sheet pages
function procStrip(f, t, per, hl, label) {
  if (!f || !t) return '';
  return `<div class="pstrip">
    <div class="ph"><b>Process · ${esc(label)}</b><span class="small muted">Each step counted by the date it happened. <a href="#dashboard">Full view</a></span></div>
    ${procTiles(procCounts(f, t), per === 'month' || per === 'week' || per === 'year' ? per : 'month', f, t, hl)}</div>`;
}
const monthsBack = n => { const out = []; let k = monthStart(today()); for (let i = 0; i < n; i++) { out.push(k); k = monthStart(addDays(k, -1)); } return out; };
const firstMonth = () => { const ds = S.accounts.flatMap(a => [a.generatedOn, a.drfSubmittedOn, ...listingsOf(a).map(l => l.on)]).filter(Boolean).sort(); return ds[0] ? monthStart(ds[0]) : monthStart(today()); };
function processSection() {
  const fm = firstMonth(), months = []; for (let k = monthStart(today()); k >= fm; k = monthStart(addDays(k, -1))) months.push(k);
  const k = months.includes(ui.proc) ? ui.proc : months[0], idx = months.indexOf(k), e = monthEnd(k), c = procCounts(k, e), P0 = PT();
  // weeks of the month, empty ones left out
  const weeks = []; for (let w = k; w <= e; w = addDays(weekEnd(w), 1)) { const we = weekEnd(w); if (w > today()) break; const wc = procCounts(w, we); if (PSTEPS.some(([s]) => wc[s])) weeks.push([w, we, wc]); }
  const cell = (n, tg) => `<td class="r num"><span class="pc ${tg.lo ? (n >= tg.lo ? 'ok' : '') : ''}">${n}</span><small class="muted"> / ${tgtTxt(tg)}</small></td>`;
  // where this month's approvals came from
  const ap = c.L.approved.slice().sort((a, b) => (a.drfSubmittedOn || '').localeCompare(b.drfSubmittedOn || ''));
  const mix = new Map(); ap.forEach(a => { const m = a.drfSubmittedOn ? monthStart(a.drfSubmittedOn) : ''; mix.set(m, (mix.get(m) || 0) + 1); });
  const firstReview = a => { const l = listingsOf(a).filter(x => x.review !== 'awaiting').sort((x, y) => reviewedOn(x).localeCompare(reviewedOn(y)))[0]; return l ? reviewedOn(l) : ''; };
  const firstShare = a => { const l = listingsOf(a).map(x => x.on).sort()[0]; return l || a.sharedOn || ''; };
  const dd = (x, y) => x && y ? Math.max(0, daysIn(x, y)) : null;
  // pending DRs that could still land this month
  const pend = S.accounts.filter(a => a.drf === 'pending'), recentDec = S.accounts.filter(a => inR(decidedOn(a), addDays(k, -90), e));
  const rate = recentDec.length ? recentDec.filter(a => a.drf === 'approved').length / recentDec.length : 0;
  const isNow = k === monthStart(today()), need = Math.max(0, P0.approved.m - c.approved);
  return `<div class="card proc-card">
    <div class="proc-h"><div><h2 style="margin:0">Monthly process</h2><p class="small muted" style="margin:4px 0 0">Goal: <b>${P0.approved.m} DR approved</b> a month. Plan: fetch ${P0.fetched.m}+ accounts, share ${tgtTxt({ lo: P0.drf.w, hi: P0.drf.w2 })} for DR every week. Each step counts on the date it happened, so approvals this month can come from accounts fetched earlier.</p></div>
      <div class="mnav no-print"><button class="btn sm" type="button" data-act="pmon" data-v="${months[idx + 1] || ''}" ${months[idx + 1] ? '' : 'disabled'} aria-label="Previous month">‹</button>
        <select data-chg="pmon" aria-label="Month">${months.map(m => `<option value="${m}"${m === k ? ' selected' : ''}>${esc(monthLabel(m))}</option>`).join('')}</select>
        <button class="btn sm" type="button" data-act="pmon" data-v="${months[idx - 1] || ''}" ${idx > 0 ? '' : 'disabled'} aria-label="Next month">›</button></div></div>
    ${procTiles(c, 'month', k, e)}
    ${isNow && need ? `<p class="pfc small">To reach ${P0.approved.m}: <b>${need} more approvals</b> needed. ${pend.length} DRs are pending right now${rate ? `; at the last 3 months' approval rate (${Math.round(rate * 100)}%) about <b>${Math.round(pend.length * rate)}</b> of them may be approved` : ''}. ${Math.round(pend.length * rate) < need ? 'Sharing more accounts for DR this week will help close the gap.' : 'The pending DRs could cover it, so chase approvals with the sales team.'}</p>` : ''}
    <div class="grid g2" style="margin-top:16px">
      <div><h3 class="h4">Week by week</h3>${weeks.length ? `<div class="tbl-wrap"><table class="sheet ptbl"><thead><tr><th>Week</th>${['Fetched', 'To sales', 'Reviewed', 'Shared for DR', 'DR approved'].map(l => `<th class="r">${l}</th>`).join('')}</tr></thead><tbody>
        ${weeks.map(([w, we, wc]) => `<tr><td>Week ${weekNo(w)} <span class="muted small">${weekRange(w)}</span></td>${PSTEPS.map(([s]) => cell(wc[s], procTarget(s, 'week', w, we))).join('')}</tr>`).join('')}
        <tr class="tot"><td><b>Month</b></td>${PSTEPS.map(([s]) => cell(c[s], procTarget(s, 'month', k, e))).join('')}</tr></tbody></table></div>
        <p class="small muted" style="margin:6px 0 0">Green = weekly target met. Weeks with no activity are left out.</p>` : '<p class="muted small">No activity yet this month.</p>'}</div>
      <div><h3 class="h4">Where ${isNow ? "this month's" : `${MON[+k.slice(5, 7) - 1]}'s`} ${plural(c.approved, 'approval')} came from</h3>
        ${ap.length ? `<div class="hb" style="margin-bottom:12px">${[...mix].sort((a, b) => b[0].localeCompare(a[0])).map(([m, n]) => `<div class="hb-r"><i style="width:${n / ap.length * 100}%"></i><span class="l">Shared for DR in ${m ? esc(monthLabel(m)) : 'an unknown month'}${m === k ? ' (this month)' : ''}</span><span class="c num">${n}<small> · ${Math.round(n / ap.length * 100)}%</small></span></div>`).join('')}</div>
        <div class="tbl-wrap"><table class="sheet ptbl"><thead><tr><th>Account</th><th>Fetched</th><th>To sales</th><th>Reviewed</th><th>DR shared</th><th>Approved</th><th class="r">Days</th></tr></thead><tbody>
        ${ap.map(a => { const g = a.generatedOn, s1 = firstShare(a), r1 = firstReview(a), d1 = a.drfSubmittedOn, d2 = decidedOn(a), tot = dd(g || s1 || d1, d2);
          return `<tr><td class="nm"><button type="button" data-act="open" data-id="${esc(a.id)}">${esc(a.name)}</button></td><td class="num">${fmtShort(g)}</td><td class="num">${fmtShort(s1)}</td><td class="num">${fmtShort(r1)}</td><td class="num">${fmtShort(d1)}</td><td class="num">${a.drfDecidedOn ? fmtShort(d2) : '<span class="muted" title="Decision date not recorded, so the DR shared date is used">≈ ' + fmtShort(d2) + '</span>'}</td><td class="r num">${tot === null ? '—' : tot}</td></tr>`; }).join('')}
        </tbody></table></div>` : `<p class="muted small">No DR approvals ${isNow ? 'yet this month' : 'in this month'}.</p>`}</div>
    </div></div>`;
}

/* reports: process by month */
function targetBars(el, bs, target) {
  mountChart(el, (svg, W, H) => {
    const m = { l: 30, r: target ? 64 : 8, t: 18, b: 26 }, iw = W - m.l - m.r, ih = H - m.t - m.b;
    let { top, step } = niceTicks(Math.max(target || 0, 1, ...bs.map(b => b.c))); if (step % 1) { step = Math.ceil(step); top = Math.ceil(top / step) * step; }
    const y = v => m.t + ih - v / top * ih, n = bs.length || 1, bw = iw / n, barW = Math.max(6, Math.min(44, bw * .6));
    let s = '';
    for (let v = 0; v <= top + 1e-9; v += step) { const yy = y(v); s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${yy}" y2="${yy}" stroke="var(--line)"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--faint)">${Math.round(v)}</text>`; }
    bs.forEach((b, i) => {
      const x = m.l + bw * i + (bw - barW) / 2;
      if (b.c) s += `<path d="${topRound(x, y(b.c), barW, y(0) - y(b.c), 4)}" fill="${target && b.c >= target ? 'var(--ok)' : 'var(--accent)'}"/>`;
      s += `<text x="${x + barW / 2}" y="${y(b.c) - 5}" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--ink)" stroke="var(--bg)" stroke-width="3" paint-order="stroke">${b.c}</text>`;
      s += `<text x="${x + barW / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(b.label)}</text>`;
      s += `<rect data-i="${i}" x="${m.l + bw * i}" y="${m.t}" width="${bw}" height="${ih}" fill="transparent"/>`;
    });
    if (target) { const ty = y(target); s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${ty}" y2="${ty}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${m.l + iw + 6}" y="${ty + 4}" font-size="11.5" fill="var(--ink)">Target ${target}</text>`; }
    s += `<line x1="${m.l}" x2="${m.l + iw}" y1="${m.t + ih}" y2="${m.t + ih}" stroke="var(--line2)"/>`;
    svg.innerHTML = s;
    svg.onmousemove = e => { const i = e.target.dataset?.i; if (i === undefined) return hideTip(); showTip(bs[i].tip, e.clientX, e.clientY); };
    svg.onmouseleave = hideTip;
  });
}
function renderProcessReport(v) {
  const n = +(ui.rpt.pm || 6), fm = firstMonth(), months = monthsBack(n).filter(m => m >= fm).reverse(), P0 = PT();
  const rows = months.map(m => [m, procCounts(m, monthEnd(m))]);
  // approvals by how long after the DR was shared
  const lag = months.map(m => { const L = procCounts(m, monthEnd(m)).L.approved, o = { same: 0, one: 0, two: 0, unk: 0 };
    L.forEach(a => { if (!a.drfSubmittedOn || !a.drfDecidedOn) return o.unk++; const d = (+m.slice(0, 4) - +a.drfSubmittedOn.slice(0, 4)) * 12 + (+m.slice(5, 7) - +a.drfSubmittedOn.slice(5, 7)); d <= 0 ? o.same++ : d === 1 ? o.one++ : o.two++; }); return [m, o, L.length]; });
  const hit = s => rows.filter(([m, c]) => c[s] >= procTarget(s, 'month', m, monthEnd(m)).lo).length;
  v.innerHTML = `<div class="view-h"><div><h1>Reports</h1><p>The monthly process, step by step, against your targets.</p></div>
    <div class="row no-print"><select data-chg="pm" aria-label="Range" style="width:auto">${[[3, 'Last 3 months'], [6, 'Last 6 months'], [12, 'Last 12 months']].map(([a, b]) => `<option value="${a}"${a === n ? ' selected' : ''}>${b}</option>`).join('')}</select>
    <button class="btn" type="button" data-act="print">Print / PDF</button></div></div>
    <div class="card"><h2>DR approved each month</h2><p class="small muted" style="margin:-6px 0 8px">Counted in the month the approval came in. Green bars met the ${P0.approved.m} target.</p><div class="fig" id="procChart" style="height:240px"><svg role="img" aria-label="DR approved per month against the target"></svg></div></div>
    <div class="card" style="margin-top:16px;padding:0"><div class="tbl-wrap"><table class="sheet ptbl"><thead><tr><th>Month</th>${PSTEPS.map(([s, l]) => `<th class="r">${l}</th>`).join('')}<th class="r">Positive rate</th><th class="r">Approval rate</th></tr></thead><tbody>
      ${rows.slice().reverse().map(([m, c]) => `<tr><td><b>${esc(monthLabel(m))}</b>${m === monthStart(today()) ? ' <span class="pill acc" style="font-size:11px;padding:0 7px">so far</span>' : ''}</td>${PSTEPS.map(([s]) => { const tg = procTarget(s, 'month', m, monthEnd(m)); return `<td class="r num"><span class="pc ${c[s] >= tg.lo ? 'ok' : ''}">${c[s]}</span><small class="muted"> / ${tgtTxt(tg)}</small></td>`; }).join('')}<td class="r num">${pctTxt(c.pos, c.reviewed)}</td><td class="r num">${pctTxt(c.approved, c.approved + c.rejected)}</td></tr>`).join('')}
      <tr class="tot"><td><b>Months on target</b></td>${PSTEPS.map(([s]) => `<td class="r num">${hit(s)} of ${rows.length}</td>`).join('')}<td></td><td></td></tr></tbody></table></div></div>
    <div class="card" style="margin-top:16px"><h2>When were this month's approvals shared for DR?</h2><p class="small muted" style="margin:-6px 0 12px">Approvals often come from DRs shared a month or two earlier. This shows how much of each month's result was earlier effort.</p>
      <div class="tbl-wrap"><table class="sheet ptbl"><thead><tr><th>Approved in</th><th class="r">Total</th><th class="r">Shared same month</th><th class="r">1 month earlier</th><th class="r">2+ months earlier</th><th class="r">Date not recorded</th></tr></thead><tbody>
      ${lag.slice().reverse().map(([m, o, t]) => `<tr><td><b>${esc(monthLabel(m))}</b></td><td class="r num"><b>${t}</b></td>${['same', 'one', 'two', 'unk'].map(x => `<td class="r num">${o[x] ? `${o[x]} <small class="muted">${Math.round(o[x] / t * 100)}%</small>` : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  targetBars($('#procChart'), rows.map(([m, c]) => ({ label: MON[+m.slice(5, 7) - 1], c: c.approved, tip: `<b>${esc(monthLabel(m))}</b><div class="tr"><span>DR approved</span><b>${c.approved}</b></div><div class="tr"><span>Shared for DR</span><span>${c.drf}</span></div><div class="tr"><span>Rejected</span><span>${c.rejected}</span></div><div class="tr"><span>Target</span><span>${P0.approved.m}</span></div>` })), P0.approved.m);
}

/* ---------- the two sheets: Accounts (sales review) and DRF ---------- */
function filtered(F) {
  const q = (F.q || '').trim().toLowerCase();
  return S.accounts.filter(a =>
    (!q || a.name.toLowerCase().includes(q) || (a.notes || '').toLowerCase().includes(q)) &&
    matchStage(a, F.stage) && (!F.source || a.source === F.source) &&
    (!F.owner || (F.owner === '__none' ? !a.owner : a.owner === F.owner)) &&
    (!F.from && !F.to || inR(a[F.field || 'generatedOn'], F.from, F.to)));
}
const SHEET = {
  accounts: { field: 'generatedOn', title: 'Accounts shared for sales review', sub: 'Accounts found by marketing and shared with the sales team. Mark each sales review; positive ones can be shared for DR.' },
  drf: { field: 'drfSubmittedOn', title: 'Accounts shared for DR', sub: 'Accounts shared for DR registration. Set the owner, mark Approved, Rejected or Pending, then MQL, SQL and Won.' }
};
function monthsWithData(field) {
  const set = new Set([monthStart(today())]);
  for (const a of S.accounts) if (a[field]) set.add(monthStart(a[field]));
  return [...set].sort().reverse();
}
const reviewSeg = (a, i, cur) => `<span class="seg">${[['positive', 'Positive', 'a'], ['negative', 'Negative', 'r'], ['hold', 'On hold', 'p'], ['irrelevant', 'Found not relevant', 'n']].map(([k, l, c]) => `<button type="button" class="${c}" data-act="lrev" title="${k === 'irrelevant' ? 'Found not relevant' : l}" data-id="${esc(a.id)}" data-i="${i}" data-v="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</span>`;
const drfSeg = a => `<span class="seg">${['pending', 'approved', 'rejected'].map(k => `<button type="button" class="${k[0]}" data-act="drf" data-id="${esc(a.id)}" data-v="${k}" aria-pressed="${a.drf === k}">${DRF[k]}</button>`).join('')}</span>`;
const drfNext = a => a.drf !== 'none' ? `<span class="pill ${{ approved: 'ok', rejected: 'bad', pending: 'warn' }[a.drf]}">${ICON[{ approved: 'ok', rejected: 'bad', pending: 'warn' }[a.drf]]}DRF ${DRF[a.drf].toLowerCase()}</span>`
  : a.review === 'positive' ? `<button class="btn sm primary" type="button" data-act="drf" data-id="${esc(a.id)}" data-v="pending">Send for DRF</button>` : '<span class="muted small">—</span>';
const delBtn = a => `<button type="button" class="del-b" data-act="del" data-id="${esc(a.id)}" aria-label="Delete ${esc(a.name)}" title="Delete account"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;
async function deleteAccount(id, btn) {
  const a = S.accounts.find(x => x.id === id); if (!a) return;
  if (!btn.classList.contains('armed')) {
    document.querySelectorAll('.del-b.armed').forEach(b => b.classList.remove('armed'));
    btn.classList.add('armed'); setTimeout(() => btn.classList.remove('armed'), 4500); toast(`Click the red bin again to delete ${a.name}`); return;
  }
  const copy = JSON.parse(JSON.stringify(a));
  try {
    await store.remove(id); refresh();
    toast(`Deleted ${a.name}`, 'Undo', async () => { try { await store.add([copy]); refresh(); toast(`Restored ${copy.name}`); } catch (err) { toast('Could not restore: ' + err.message); } });
  } catch (err) { toast('Could not delete: ' + err.message); }
}
// rows: [{a, l (listing), i (listing index)}]
function accTable(rows) {
  return `<div class="tbl-wrap"><table class="stack sheet"><thead><tr><th class="r" style="width:40px">#</th><th>Account</th><th>Source</th><th>Added</th><th>Sales review</th><th>Now</th><th class="no-print" style="width:44px"><span class="sr">Delete</span></th></tr></thead><tbody>${rows.map(({ a, l, i }, n) => {
    const times = listingsOf(a).length;
    return `<tr>
    <td class="r muted">${n + 1}</td>
    <td class="nm"><button type="button" data-act="open" data-id="${esc(a.id)}">${esc(a.name)}</button>${times > 1 ? `<span class="src">Listed ${times}× · see journey</span>` : a.description ? `<span class="src">${esc(a.description.length > 70 ? a.description.slice(0, 68) + '…' : a.description)}</span>` : ''}</td>
    <td data-l="Source">${esc(l ? l.source : a.source)}</td>
    <td data-l="Added" class="num">${fmtShort(l ? l.on : a.generatedOn)}</td>
    <td data-l="Review">${l ? reviewSeg(a, i, l.review) : `<span class="pill">${esc(REVIEW[a.review] || '')}</span>`}</td>
    <td data-l="Now">${['won', 'sql', 'mql'].includes(stageOf(a)) ? stagePill(a) : drfNext(a)}</td>
    <td class="del-c no-print">${delBtn(a)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
const flagBtns = a => `<span style="display:inline-flex;gap:4px">${[['mql', 'MQL'], ['sql', 'SQL'], ['won', 'Won']].map(([f, l]) => `<button type="button" class="flag" data-act="flag" data-f="${f}" data-id="${esc(a.id)}" aria-pressed="${!!a[f]}" title="${a[f + 'On'] ? l + ' on ' + fmt(a[f + 'On']) : ''}">${l}</button>`).join('')}</span>`;
function drfTable(list) {
  const owners = ownersList();
  return `<div class="tbl-wrap"><table class="stack sheet"><thead><tr><th class="r" style="width:40px">#</th><th>Account</th><th>Intent of the account</th><th>Sent on</th><th>Account owner</th><th>DRF status</th><th>MQL / SQL / Won</th><th>Notes</th><th class="no-print" style="width:44px"><span class="sr">Delete</span></th></tr></thead><tbody>${list.map((a, i) => `<tr>
    <td class="r muted">${i + 1}</td>
    <td class="nm"><button type="button" data-act="open" data-id="${esc(a.id)}">${esc(a.name)}</button></td>
    <td data-l="Intent" class="intent-c"><textarea rows="2" data-chg="desc" data-id="${esc(a.id)}" placeholder="Add intent…" aria-label="Intent of ${esc(a.name)}">${esc(a.description || '')}</textarea></td>
    <td data-l="Sent on" class="num">${fmtShort(a.drfSubmittedOn)}</td>
    <td data-l="Owner"><select class="inl" data-chg="owner" data-id="${esc(a.id)}" aria-label="Account owner">${opts(owners.includes(a.owner) || !a.owner ? owners : [...owners, a.owner], a.owner, 'Choose…')}</select></td>
    <td data-l="Status">${drfSeg(a)}</td>
    <td data-l="Progress">${flagBtns(a)}</td>
    <td data-l="Notes" class="note-c"><button type="button" data-act="open" data-id="${esc(a.id)}" title="${esc(a.notes)}">${a.notes ? esc(a.notes.length > 60 ? a.notes.slice(0, 58) + '…' : a.notes) : '<span class="muted">Add note</span>'}</button></td>
    <td class="del-c no-print">${delBtn(a)}</td></tr>`).join('')}</tbody></table></div>`;
}
const sortBy = field => (a, b) => (a[field] || '') < (b[field] || '') ? -1 : (a[field] || '') > (b[field] || '') ? 1 : a.name.localeCompare(b.name);
function listingRows(f, t) {
  const rows = [];
  for (const a of S.accounts) listingsOf(a).forEach((l, i) => { if (inR(l.on, f, t)) rows.push({ a, l, i }); });
  return rows.sort((x, y) => x.l.on < y.l.on ? -1 : x.l.on > y.l.on ? 1 : x.a.name.localeCompare(y.a.name));
}

function renderSheet(v, kind) {
  const cfg = SHEET[kind];
  if (v.dataset.mounted !== '1') {
    v.dataset.mounted = '1';
    v.innerHTML = `<div class="view-h"><div><h1>${cfg.title}</h1><p>${cfg.sub}</p></div>
      <div class="row no-print"><input type="search" class="sq" placeholder="Find an account in any month" aria-label="Find an account" style="width:260px">
      <button class="btn primary" type="button" data-act="add-${kind}">+ Add ${kind === 'drf' ? 'DR accounts' : 'accounts'}</button></div></div>
      <div class="sheet-body"></div>`;
    let deb; $('.sq', v).oninput = e => { clearTimeout(deb); deb = setTimeout(() => { ui.q[kind] = e.target.value; updateSheet(v, kind); }, 150); };
  }
  updateSheet(v, kind);
}
function rowsIn(kind, f, t) {
  return kind === 'accounts' ? listingRows(f, t) : S.accounts.filter(a => a.drf !== 'none' && inR(a.drfSubmittedOn, f, t)).sort(sortBy('drfSubmittedOn'));
}
const rowDate = (kind, r) => kind === 'accounts' ? r.l.on : r.drfSubmittedOn;
// sales-review weeks follow the sheet's own Week 1-5 columns (sw = 'YYYY-MM-N'); DR weeks follow dates
const swOf = l => l.sw || (l.on.slice(0, 7) + '-' + weekNo(l.on));
const swKey = sw => { const [y, m, n] = sw.split('-'); return `${y}-${m}-W${n}`; };
function perKey(kind, r, per) {
  if (kind === 'accounts') { const sw = swOf(r.l); return per === 'week' ? swKey(sw) : per === 'month' ? sw.slice(0, 7) + '-01' : sw.slice(0, 4) + '-01-01'; }
  const d = rowDate(kind, r); return (per === 'week' ? weekStart : per === 'month' ? monthStart : yearStart)(d);
}
const todayKey = (kind, per) => kind === 'accounts' ? perKey(kind, { l: { on: today() } }, per) : (per === 'week' ? weekStart : per === 'month' ? monthStart : yearStart)(today());
const rowSource = (kind, r) => kind === 'accounts' ? (r.l.source || r.a.source || '') : (r.source || '');
const rowOwner = (kind, r) => (kind === 'accounts' ? r.a.owner : r.owner) || '';
const passF = kind => r => (!ui.fsrc[kind] || rowSource(kind, r) === ui.fsrc[kind]) && (!ui.fown[kind] || (ui.fown[kind] === '__none' ? !rowOwner(kind, r) : rowOwner(kind, r) === ui.fown[kind]));
function periodsFor(kind, per) {
  const set = new Set([todayKey(kind, per)]);
  for (const r of rowsIn(kind, '', '')) set.add(perKey(kind, r, per));
  return [...set].sort().reverse();
}
const isSw = k => /-W\d$/.test(k);
const periodName = (k, per) => per === 'week' ? (isSw(k) ? `Week ${k.slice(-1)} · ${MON[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}` : `Week ${weekNo(k)} · ${weekRange(k)} ${k.slice(0, 4)}`) : per === 'month' ? monthLabel(k) : k.slice(0, 4);
const rangeTxt = rows => { const ds = rows.map(r => r.l.on).sort(), a = ds[0], b = ds[ds.length - 1]; if (!a) return ''; const f = d => `${+d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1]}`; return a === b ? f(a) : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(8, 10)}–${f(b)}` : `${f(a)} – ${f(b)}`; };
function sheetSummary(kind, rows) {
  if (kind === 'accounts') {
    const c = k => rows.filter(r => r.l.review === k).length, sent = new Set(rows.filter(r => r.a.drf !== 'none').map(r => r.a.id)).size;
    return [['Shared for review', rows.length, ''], ['Positive', c('positive'), 'var(--ok)'], ['Negative', c('negative'), 'var(--bad)'], ['On hold', c('hold'), 'var(--warn)'], ...(c('irrelevant') ? [['Not relevant', c('irrelevant'), 'var(--none)']] : []), ['Awaiting review', c('awaiting'), 'var(--none)'], ['Now shared for DR', sent, 'var(--accent)']];
  }
  const c = k => rows.filter(a => a.drf === k).length, t = tgt(ui.per.drf === 'year' ? 'month' : ui.per.drf), tl = ui.per.drf === 'year' ? (t ? t * 12 : 0) : t;
  return [['Shared for DR', rows.length + (tl ? `<small> / ${tl}</small>` : ''), 'var(--accent)'], ['Approved', c('approved'), 'var(--ok)'], ['Rejected', c('rejected'), 'var(--bad)'], ['Pending', c('pending'), 'var(--warn)'], ['Approval rate', pctTxt(c('approved'), c('approved') + c('rejected')), ''], ['MQL / SQL / Won', `${rows.filter(a => a.mql).length} / ${rows.filter(a => a.sql).length} / ${rows.filter(a => a.won).length}`, 'var(--s1)']];
}
function sectionMeta(kind, rows, tg) {
  if (kind === 'accounts') {
    const c = r => rows.filter(x => x.l.review === r).length;
    return `${plural(rows.length, 'account')} · <span class="ok-t">${c('positive')} positive</span> · ${c('negative')} negative${c('hold') ? ` · ${c('hold')} on hold` : ''}${c('irrelevant') ? ` · ${c('irrelevant')} not relevant` : ''}${c('awaiting') ? ` · <b>${c('awaiting')} awaiting review</b>` : ''}`;
  }
  const c = r => rows.filter(a => a.drf === r).length;
  return `${rows.length} shared${tg ? ` (target ${tg}${rows.length >= tg ? ' ✓' : ''})` : ''} · <span class="ok-t">${c('approved')} approved</span> · <span class="bad-t">${c('rejected')} rejected</span> · ${c('pending')} pending`;
}
const filterVals = (kind, fn) => [...new Set(rowsIn(kind, '', '').map(r => fn(kind, r)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
function updateSheet(v, kind) {
  const cfg = SHEET[kind], body = $('.sheet-body', v), q = ui.q[kind].trim();
  const list = q.length >= 2 ? { title: `Accounts matching “${q}”`, F: { q } } : ui.list[kind];
  if (list) {
    const F = { ...list.F }; if (kind === 'drf' && !F.stage) F.stage = 'drf-any';
    const rows = filtered(F).sort(sortBy(cfg.field)).reverse().filter(a => (!ui.fsrc[kind] || a.source === ui.fsrc[kind]) && (!ui.fown[kind] || (ui.fown[kind] === '__none' ? !a.owner : a.owner === ui.fown[kind])));
    body.innerHTML = `<div class="listbar"><div><b>${esc(list.title)}</b> <span class="muted">· ${plural(rows.length, 'account')}</span></div>
      <button class="btn sm" type="button" data-act="list-close" data-k="${kind}">Back</button></div>
      ${rows.length ? (kind === 'drf' ? drfTable(rows) : accTable(rows.map(a => { const ls = listingsOf(a), i = ls.length - 1; return { a, l: ls[i], i }; }))) : '<div class="card empty">No accounts found.</div>'}`;
    return;
  }
  const per = ui.per[kind], periods = periodsFor(kind, per);
  const k = ui.anchor[kind] && periods.includes(ui.anchor[kind]) ? ui.anchor[kind] : periods[0]; ui.anchor[kind] = k;
  const idx = periods.indexOf(k), rows = rowsIn(kind, '', '').filter(r => perKey(kind, r, per) === k).filter(passF(kind));
  // split into sections: a week = one table, a month = its weeks, a year = its months (empty ones never appear)
  const subPer = per === 'month' ? 'week' : 'month', tg = kind === 'drf' ? tgt(per === 'year' ? 'month' : 'week') : 0;
  const secs = [];
  if (per === 'week') { if (rows.length) secs.push([null, rows]); }
  else { const g = new Map(); rows.forEach(r => { const sk = perKey(kind, r, subPer); g.has(sk) || g.set(sk, []); g.get(sk).push(r); }); [...g.keys()].sort().forEach(sk => secs.push([sk, g.get(sk)])); }
  const wkTitle = (s0, rr) => isSw(s0) ? `Week ${s0.slice(-1)} <span class="muted">· ${rangeTxt(rr)}</span>` : `Week ${weekNo(s0)} <span class="muted">· ${weekRange(s0)}</span>`;
  const html = secs.map(([s0, rr]) => {
    const table = kind === 'drf' ? drfTable(rr) : accTable(rr);
    if (!s0) return `<section class="week card"><header class="wk-h"><h2>${kind === 'accounts' ? `${esc(periodName(k, 'week'))} <span class="muted">· ${rangeTxt(rr)}</span>` : esc(periodName(k, 'week'))}</h2><div class="wk-m small">${sectionMeta(kind, rr, kind === 'drf' ? tgt('week') : 0)}</div></header>${table}</section>`;
    const title = subPer === 'week' ? wkTitle(s0, rr) : esc(monthLabel(s0));
    return per === 'year'
      ? `<details class="week card" ${s0 === secs[secs.length - 1][0] ? 'open' : ''}><summary class="wk-h"><h2>${title}</h2><div class="wk-m small">${sectionMeta(kind, rr, tg)}</div></summary>${table}</details>`
      : `<section class="week card"><header class="wk-h"><h2>${title}</h2><div class="wk-m small">${sectionMeta(kind, rr, tg)}</div></header>${table}</section>`;
  });
  if (per === 'year') html.reverse();
  body.innerHTML = `<div class="monthbar">
      <div class="seg" role="group" aria-label="Period">${[['week', 'Week'], ['month', 'Month'], ['year', 'Year']].map(([p0, l]) => `<button type="button" class="acc" data-act="per" data-k="${kind}" data-v="${p0}" aria-pressed="${per === p0}">${l}</button>`).join('')}</div>
      <button class="btn sm" type="button" data-act="mon" data-k="${kind}" data-v="${periods[idx + 1] || ''}" ${periods[idx + 1] ? '' : 'disabled'} aria-label="Previous">‹</button>
      <select data-chg="mon" data-k="${kind}" aria-label="Choose ${per}">${periods.map(x => `<option value="${x}"${x === k ? ' selected' : ''}>${esc(periodName(x, per))}</option>`).join('')}</select>
      <button class="btn sm" type="button" data-act="mon" data-k="${kind}" data-v="${periods[idx - 1] || ''}" ${idx > 0 ? '' : 'disabled'} aria-label="Next">›</button>
      <span class="fsep"></span>
      <select data-chg="fsrc" data-k="${kind}" aria-label="Source"${ui.fsrc[kind] ? ' class="on"' : ''}><option value="">All sources</option>${filterVals(kind, rowSource).map(x => `<option${x === ui.fsrc[kind] ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      <select data-chg="fown" data-k="${kind}" aria-label="Account manager"${ui.fown[kind] ? ' class="on"' : ''}><option value="">All account managers</option>${filterVals(kind, rowOwner).map(x => `<option${x === ui.fown[kind] ? ' selected' : ''}>${esc(x)}</option>`).join('')}<option value="__none"${ui.fown[kind] === '__none' ? ' selected' : ''}>Not assigned</option></select>
      ${ui.fsrc[kind] || ui.fown[kind] ? `<button class="btn sm" type="button" data-act="fclr" data-k="${kind}">Clear filters</button>` : ''}
    </div>
    ${(() => { let f0 = k, t0 = vEnd(k, per); if (kind === 'accounts' && per === 'week') { const ds = rows.map(r => r.l.on).sort(); f0 = ds[0]; t0 = ds[ds.length - 1]; }
      return procStrip(f0, t0, per, kind === 'accounts' ? ['fetched', 'shared', 'reviewed'] : ['drf', 'approved'], periodName(k, per)); })()}
    <div class="msum">${sheetSummary(kind, rows).map(([l, val, c]) => `<div><div class="k">${c ? `<i class="dot" style="background:${c}"></i>` : ''}${l}</div><div class="v">${val}</div></div>`).join('')}</div>
    ${html.join('') || `<div class="card empty">${ui.fsrc[kind] || ui.fown[kind] ? 'No accounts match these filters in this ' + per + '.' : 'Nothing in this ' + per + ' yet.'}</div>`}`;
}

/* ---------- drawer: edit one account ---------- */
function journey(a) {
  const ls = listingsOf(a), dec = a.drf === 'approved' || a.drf === 'rejected';
  const steps = [
    ['Account found', a.generatedOn, a.source ? `Source: ${a.source}` : '', 'done'],
    ['Sent to sales team', a.sharedOn, '', a.sharedOn ? 'done' : ''],
    ...(ls.length ? ls.map((l, i) => [ls.length > 1 ? `Sales review ${i + 1}` : 'Sales review', l.on, REVIEW[l.review] + (l.source && l.source !== a.source ? ` · via ${l.source}` : ''), l.review === 'positive' ? 'done' : l.review === 'negative' || l.review === 'irrelevant' ? 'bad' : 'wait'])
      : [['Sales review', a.reviewedOn, REVIEW[a.review] || '', a.review === 'positive' ? 'done' : a.review === 'negative' ? 'bad' : 'wait']]),
    ['Shared for DRF', a.drfSubmittedOn, a.owner ? `Owner: ${a.owner}` : '', a.drf !== 'none' ? 'done' : ''],
    [a.drf === 'rejected' ? 'DRF rejected' : 'DRF approved', a.drfDecidedOn, dec ? (a.drfDecidedOn ? '' : 'Decided, date not recorded') : a.drf === 'pending' ? 'Waiting for decision' : '', a.drf === 'approved' ? 'done' : a.drf === 'rejected' ? 'bad' : a.drf === 'pending' ? 'wait' : ''],
    ['Moved to MQL', a.mqlOn, a.mql && !a.mqlOn ? 'Date not recorded' : '', a.mql ? 'done' : ''],
    ['Moved to SQL', a.sqlOn, a.sql && !a.sqlOn ? 'Date not recorded' : '', a.sql ? 'done' : ''],
    ['Won', a.wonOn, a.won && !a.wonOn ? 'Date not recorded' : '', a.won ? 'done' : '']
  ];
  let k0 = ''; const keyed = steps.map((x, i) => { if (x[1]) k0 = x[1]; return [k0, i, x]; });
  keyed.sort((p, q) => p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : p[1] - q[1]);
  let prev = '';
  return `<ol class="jr">${keyed.map(x => x[2]).map(([t, d, sub, st]) => { const gap = d && prev ? Math.round((D(d) - D(prev)) / 864e5) : null; if (d) prev = d;
    return `<li class="${st}"><i></i><div><b>${esc(t)}</b><span class="num">${d ? fmt(d) : st ? '' : 'Not yet'}${gap !== null && gap >= 0 ? ` <em>+${gap} day${gap === 1 ? '' : 's'}</em>` : ''}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div></li>`; }).join('')}</ol>`;
}
function openDrawer(id) {
  const a = S.accounts.find(x => x.id === id); if (!a) return;
  const owners = ownersList(), sources = sourcesList(), ls = listingsOf(a);
  const l = $('#layer');
  l.innerHTML = `<div class="scrim" data-act="close"></div><aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="dwT">
    <header><div><h2 id="dwT">${esc(a.name)}</h2><div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">${stagePill(a)}${a.won ? '' : a.drf === 'approved' ? '<span class="pill">Next: MQL</span>' : ''}</div></div><button class="x" data-act="close" aria-label="Close">×</button></header>
    <form class="body" id="dwF">
      <div class="sec"><h3>Journey</h3>${journey(a)}</div>
      <div class="sec"><h3>Account</h3>
        <label class="f"><span>Account name</span><input type="text" name="name" value="${esc(a.name)}" required></label>
        <label class="f"><span>Intent / description</span><textarea name="description" rows="3" placeholder="Why this account? e.g. hiring CFD engineers, new EV battery line, funding round">${esc(a.description)}</textarea></label>
        <div class="row"><label class="f"><span>Source</span><select name="source">${opts(sources.includes(a.source) ? sources : [...sources, a.source], a.source)}</select></label>
        <label class="f"><span>Account found on</span><input type="date" name="generatedOn" value="${esc(a.generatedOn)}" required></label></div>
        <label class="f"><span>Sent to sales team on</span><input type="date" name="sharedOn" value="${esc(a.sharedOn)}"></label></div>
      <div class="sec"><h3>Sales reviews</h3>
        ${ls.map((x, i) => `<div class="row lrow"><label class="f"><span>Listed on</span><input type="date" name="l_on_${i}" value="${esc(x.on)}"></label><label class="f"><span>Review</span><select name="l_rv_${i}">${opts(Object.entries(REVIEW), x.review)}</select></label></div>`).join('') || '<p class="small muted" style="margin:0">Not listed in the weekly sheet (went straight to DRF).</p>'}
        <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="relist"> Send to sales again today (adds a new review)</label></div>
      <div class="sec"><h3>DRF</h3>
        <div class="row"><label class="f"><span>DRF status</span><select name="drf">${opts(Object.entries(DRF), a.drf)}</select></label>
        <label class="f"><span>Account owner (sales)</span><select name="owner">${opts(owners.includes(a.owner) || !a.owner ? owners : [...owners, a.owner], a.owner, '—')}</select></label></div>
        <div class="row"><label class="f"><span>Shared for DRF on</span><input type="date" name="drfSubmittedOn" value="${esc(a.drfSubmittedOn)}"></label>
        <label class="f"><span>Approved / rejected on</span><input type="date" name="drfDecidedOn" value="${esc(a.drfDecidedOn)}"></label></div></div>
      <div class="sec"><h3>After DRF</h3>
        ${[['mql', 'MQL'], ['sql', 'SQL'], ['won', 'Won']].map(([f, lb]) => `<div class="row" style="align-items:end"><label style="display:flex;gap:8px;align-items:center;flex:0 0 90px;min-height:40px"><input type="checkbox" name="${f}" ${a[f] ? 'checked' : ''}> ${lb}</label><label class="f"><span>${lb} on</span><input type="date" name="${f}On" value="${esc(a[f + 'On'])}"></label></div>`).join('')}</div>
      <div class="sec"><h3>Notes</h3><textarea name="notes" aria-label="Notes">${esc(a.notes)}</textarea></div>
      <div class="sec"><h3>Change log</h3><ul class="hist">${(a.history || []).slice().reverse().slice(0, 15).map(h => `<li><span>${fmtShort(h.at.slice(0, 10))}</span><span>${esc(h.text)} <span class="muted">· ${esc(h.by)}</span></span></li>`).join('') || '<li><span></span><span>No changes yet</span></li>'}</ul></div>
    </form>
    <footer><button class="btn danger" type="button" id="dwDel" style="margin-right:auto">Delete</button><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit" form="dwF">Save</button></footer></aside>`;
  $('#dwF').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target), g = k => (fd.get(k) || '').toString().trim();
    const listings = ls.map((x, i) => ({ ...x, on: g('l_on_' + i) || x.on, review: g('l_rv_' + i) || x.review }));
    if (fd.get('relist')) listings.push({ on: today(), source: g('source'), review: 'awaiting' });
    const p = { name: g('name'), nameKey: keyOf(g('name')), description: g('description'), source: g('source'), generatedOn: g('generatedOn'), sharedOn: g('sharedOn'), listings, drf: g('drf'), owner: g('owner'), drfSubmittedOn: g('drfSubmittedOn'), drfDecidedOn: g('drfDecidedOn'), notes: g('notes') };
    for (const f of ['mql', 'sql', 'won']) { p[f] = !!fd.get(f); p[f + 'On'] = p[f] ? g(f + 'On') : ''; }
    if (p.won && !p.sql) { p.sql = true; } if (p.sql && !p.mql) p.mql = true;
    if (p.drf !== 'none') { p.drfSubmittedOn ||= today(); if (p.drf === 'pending') p.drfDecidedOn = ''; }
    if (p.drf === 'none') { p.drfSubmittedOn = ''; p.drfDecidedOn = ''; }
    Object.assign(p, reviewSummary(listings, p));
    if (listings.length) p.sharedOn ||= p.generatedOn;
    closeLayer(); await mutate([id], () => p, 'Edited details');
  };
  $('#dwDel').onclick = async e => {
    if (e.target.dataset.armed) { closeLayer(); try { await store.remove(id); refresh(); toast(`Deleted ${a.name}`); } catch (err) { toast('Could not delete: ' + err.message); } return; }
    e.target.dataset.armed = 1; e.target.textContent = 'Click again to delete';
  };
}
function closeLayer() { $('#layer').innerHTML = ''; }

/* ---------- add accounts ---------- */
function openAdd(drfMode = false) {
  const l = $('#layer'), sources = sourcesList(), owners = ownersList();
  l.innerHTML = `<div class="scrim" data-act="close"></div><div class="modal" role="dialog" aria-modal="true" aria-labelledby="adT">
    <header><div><h2 id="adT">${drfMode ? 'Add DRF accounts' : 'Add accounts'}</h2><p class="small muted" style="margin:4px 0 0">One account per line. Paste a whole list from Excel or LinkedIn.</p></div><button class="x" data-act="close" aria-label="Close">×</button></header>
    <form class="body" id="adF">
      <label class="f"><span>Account names</span><textarea id="adN" rows="7" placeholder="Tata Electronics&#10;Weir Minerals India&#10;ACME Solar" required></textarea></label>
      <label class="f"><span>Intent / description (optional, applies to every name above)</span><textarea id="adI" rows="2" placeholder="e.g. Hiring CFD engineers, new EV battery line, funding round"></textarea></label>
      <div class="row"><label class="f"><span>Source</span><select id="adS">${opts(sources, 'Rahul')}</select></label>
      <label class="f"><span>Account found on</span><input type="date" id="adD" value="${today()}" required></label></div>
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="adSh" checked> Sent to the sales team</label>
      <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="adDrf" ${drfMode ? 'checked' : ''}> Already sent for DRF (review = positive)</label>
      <div class="row ${drfMode ? '' : 'hidden'}" id="adDrfRow"><label class="f"><span>DRF sent on</span><input type="date" id="adDD" value="${today()}"></label>
        <label class="f"><span>Account owner</span><select id="adO">${opts(owners, '', 'Choose later')}</select></label></div>
      <div id="adDup"></div>
    </form>
    <footer><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit" form="adF" id="adGo">Add</button></footer></div>`;
  const names = () => [...new Set($('#adN').value.split(/\n|\t/).map(s => s.replace(/^\s*\d+[.)]\s+/, '').trim()).filter(Boolean))];
  const check = () => {
    const ns = names(), byKey = new Map(S.accounts.map(a => [a.nameKey || keyOf(a.name), a]));
    const d = ns.map(n => [n, byKey.get(keyOf(n))]).filter(x => x[1]);
    $('#adDup').innerHTML = d.length ? `<div class="dup"><b>${plural(d.length, 'name')} already in the tracker</b> and will be skipped: ${d.slice(0, 8).map(([n, a]) => `${esc(n)} (${STAGE_PILL[stageOf(a)][1].toLowerCase()})`).join(', ')}${d.length > 8 ? '…' : ''}
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="adKeep"> Send them to sales again (adds a new review to their existing history)</label></div>` : '';
    const add = ns.length - (d.length && !$('#adKeep')?.checked ? d.length : 0);
    $('#adGo').textContent = add ? `Add ${plural(add, 'account')}` : 'Add'; $('#adGo').disabled = !add;
  };
  $('#adN').oninput = check; l.addEventListener('change', e => { if (e.target.id === 'adKeep') check(); if (e.target.id === 'adDrf') $('#adDrfRow').classList.toggle('hidden', !e.target.checked); });
  $('#adN').focus(); check();
  $('#adF').onsubmit = async e => {
    e.preventDefault();
    const keep = $('#adKeep')?.checked, keys = new Set(S.accounts.map(a => a.nameKey || keyOf(a.name)));
    const at = nowISO(), date = $('#adD').value || today(), shared = $('#adSh').checked, sent = $('#adDrf').checked, dd = $('#adDD').value || today();
    const desc = $('#adI').value.trim(), src = $('#adS').value, byKey = new Map(S.accounts.map(a => [a.nameKey || keyOf(a.name), a]));
    const relist = keep ? names().map(n => byKey.get(keyOf(n))).filter(Boolean) : [];
    const docs = names().filter(n => !keys.has(keyOf(n))).map(n => ({
      id: newId(), name: n, nameKey: keyOf(n), description: desc, source: src, generatedOn: sent && dd < date ? dd : date, sharedOn: shared || sent ? date : '',
      listings: shared || sent ? [{ on: date, source: src, review: sent ? 'positive' : 'awaiting' }] : [],
      review: sent ? 'positive' : 'awaiting', reviewedOn: sent ? date : '', owner: sent ? $('#adO').value : '', drf: sent ? 'pending' : 'none', drfSubmittedOn: sent ? dd : '', drfDecidedOn: '',
      mql: false, mqlOn: '', sql: false, sqlOn: '', won: false, wonOn: '', notes: '',
      createdAt: at, updatedAt: at, updatedBy: who(), history: [{ at, by: who(), text: sent ? 'Added and sent for DRF' : 'Added' + (shared ? ' and sent to sales' : '') }]
    }));
    if (!docs.length && !relist.length) return;
    closeLayer();
    try {
      if (docs.length) await store.add(docs);
      if (relist.length) await mutate(relist.map(a => a.id), a => { const ls = [...listingsOf(a), { on: date, source: src, review: 'awaiting' }]; return { listings: ls, ...(desc && !a.description ? { description: desc } : {}) }; }, 'Sent to sales again', false);
      refresh(); toast(`Added ${plural(docs.length, 'account')}${relist.length ? `, re-listed ${relist.length}` : ''}`);
    } catch (err) { toast('Could not add: ' + err.message); }
  };
}

/* ---------- reports ---------- */
const PRESETS = [['8w', 'Last 8 weeks'], ['6m', 'Last 6 months'], ['q', 'This quarter'], ['ytd', 'This year'], ['custom', 'Custom']];
function rptRange() {
  const t = today(), R = ui.rpt;
  if (R.preset === '8w') { let k = weekStart(t); for (let i = 0; i < 7; i++) k = weekStart(addDays(k, -1)); return [k, t]; }
  if (R.preset === '6m') return [monthStart(addDays(monthStart(t), -150)), t];
  if (R.preset === 'q') return [quarterStart(t), t];
  if (R.preset === 'ytd') return [yearStart(t), t];
  return [R.from || yearStart(t), R.to || t];
}
function groupRows(keyFn, f, t, labelFn) {
  const m = new Map();
  for (const a of S.accounts) {
    const k = keyFn(a) || '—'; if (!m.has(k)) m.set(k, { k, gen: 0, rev: 0, pos: 0, drf: 0, ap: 0, rj: 0, pe: 0, mql: 0, sql: 0 });
    const r = m.get(k);
    for (const l of listingsOf(a)) if (inR(l.on, f, t)) { r.gen++; if (l.review !== 'awaiting') { r.rev++; if (l.review === 'positive') r.pos++; } }
    if (a.drf !== 'none' && inR(a.drfSubmittedOn, f, t)) { r.drf++; r[{ approved: 'ap', rejected: 'rj', pending: 'pe' }[a.drf]]++; if (a.mql) r.mql++; if (a.sql) r.sql++; }
  }
  return [...m.values()].filter(r => r.gen || r.rev || r.drf).sort((a, b) => b.drf - a.drf || b.gen - a.gen);
}
let lastCsv = '';
function stageCard() {
  const order = [['with-sales', 'With sales'], ['dropped', 'Not a fit'], ['shortlisted', 'Shortlisted'], ['drf-pending', 'DRF pending'], ['drf-rejected', 'DRF rejected'], ['drf-approved', 'DRF approved'], ['mql', 'MQL'], ['sql', 'SQL'], ['won', 'Won']];
  const cnt = Object.fromEntries(order.map(([k]) => [k, 0])); for (const a of S.accounts) { const st = stageOf(a); if (st in cnt) cnt[st]++; }
  const med = arr => { if (!arr.length) return null; const x = arr.slice().sort((p, q) => p - q), m = x.length >> 1; return x.length % 2 ? x[m] : Math.round((x[m - 1] + x[m]) / 2); };
  const gap = (f1, f2, cond = () => true) => { const v = S.accounts.filter(a => cond(a) && a[f1] && a[f2]).map(a => Math.round((D(a[f2]) - D(a[f1])) / 864e5)).filter(d => d >= 0); return [med(v), v.length]; };
  const firstListing = a => (listingsOf(a)[0] || {}).on;
  const reviewToDrf = (() => { const v = S.accounts.filter(a => a.drf !== 'none' && a.drfSubmittedOn && firstListing(a)).map(a => Math.round((D(a.drfSubmittedOn) - D(firstListing(a))) / 864e5)).filter(d => d >= 0); return [med(v), v.length]; })();
  const timings = [['Sent to sales → shared for DRF', reviewToDrf], ['Shared for DRF → approved / rejected', gap('drfSubmittedOn', 'drfDecidedOn')], ['DRF approved → MQL', gap('drfDecidedOn', 'mqlOn')], ['MQL → SQL', gap('mqlOn', 'sqlOn')], ['SQL → Won', gap('sqlOn', 'wonOn')]];
  return `<div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Where every account is now</h2><p class="small muted" style="margin:-6px 0 12px">Current stage of all ${S.accounts.length} accounts. Click a number to see them.</p>
      <div class="stages">${order.map(([k, l]) => `<button type="button" class="stg" data-act="goto" data-f='${esc(JSON.stringify({ stage: 'now:' + k }))}' data-t="${esc('Current stage: ' + l)}"><span>${l}</span><b>${cnt[k]}</b></button>`).join('')}</div></div>
    <div class="card"><h2>How long each stage takes</h2><p class="small muted" style="margin:-6px 0 12px">Typical (median) days, from accounts that have both dates recorded.</p>
      <div class="tbl-wrap"><table class="rpt"><thead><tr><th>Stage</th><th class="r">Typical days</th><th class="r">Based on</th></tr></thead><tbody>
      ${timings.map(([l, [m, n]]) => `<tr><td style="white-space:normal">${l}</td><td class="r">${m === null ? '—' : m}</td><td class="r muted">${n ? plural(n, 'account') : 'no dates yet'}</td></tr>`).join('')}</tbody></table></div>
      <p class="small muted" style="margin:10px 0 0">Approval, MQL, SQL and Won dates start filling in as your team marks them in the tracker.</p></div></div>`;
}
function periodRows(bs, g, target, cell, meter) {
  const row = (b, cls, label) => `<tr class="${cls}"><td>${label}</td>${cell(b.gen, { field: 'generatedOn', from: b.from, to: b.to }, `Added ${b.lbl}`)}${cell(b.rev, { field: 'reviewedOn', from: b.from, to: b.to }, `Reviewed ${b.lbl}`)}<td class="r">${b.pos}</td><td class="r">${b.neg}</td><td class="r">${pctTxt(b.pos, b.rev)}</td>
    <td class="r ${b.drf ? 'clk' : ''}" ${b.drf ? `data-act="goto" data-f='${esc(JSON.stringify({ field: 'drfSubmittedOn', from: b.from, to: b.to, stage: 'drf-any' }))}' data-t="DRF sent ${esc(b.lbl)}"` : ''}>${b.drf}${meter(b.drf, b.tg)}</td>${cell(b.ap, { field: 'drfSubmittedOn', from: b.from, to: b.to, stage: 'drf-approved' }, `DRF approved, sent ${b.lbl}`)}${cell(b.rj, { field: 'drfSubmittedOn', from: b.from, to: b.to, stage: 'drf-rejected' }, `DRF rejected, sent ${b.lbl}`)}${cell(b.pe, { field: 'drfSubmittedOn', from: b.from, to: b.to, stage: 'drf-pending' }, `DRF pending, sent ${b.lbl}`)}
    <td class="r">${pctTxt(b.ap, b.ap + b.rj)}</td><td class="r">${b.mql}</td><td class="r">${b.sql}</td></tr>`;
  const soFar = b => b.to < bucketEnd(b.key, g) ? ' <span class="muted small">(so far)</span>' : '';
  if (g === 'month') return bs.slice().reverse().map(b => row({ ...b, tg: target, lbl: monthLabel(b.key) }, '', esc(monthLabel(b.key)) + soFar(b))).join('');
  const byM = new Map(); bs.forEach(b => { const m = monthStart(b.key); if (!byM.has(m)) byM.set(m, []); byM.get(m).push(b); });
  const keys = ['gen', 'rev', 'pos', 'neg', 'hold', 'drf', 'ap', 'rj', 'pe', 'mql', 'sql'];
  const any = b => b.gen || b.rev || b.drf;
  return [...byM.entries()].reverse().map(([m, ws]) => { ws = ws.filter(any); if (!ws.length) return '';
    const tot = { key: m, from: ws[0].from, to: ws[ws.length - 1].to, tg: tgt('month'), lbl: monthLabel(m) }; keys.forEach(k => tot[k] = ws.reduce((s, w) => s + w[k], 0));
    return row(tot, 'mrow', `<b>${esc(monthLabel(m))}</b>`) + ws.map(b => row({ ...b, tg: target, lbl: `${monthLabel(m)} week ${weekNo(b.key)}` }, 'wrow', `Week ${weekNo(b.key)} <span class="muted small">${weekRange(b.key)}</span>${soFar(b)}`)).join('');
  }).join('');
}
function renderTrends(v) {
  const [f, t] = rptRange(), g = ui.rpt.grain, bs = buckets(f, t, g).filter(b => g !== "week" || b.gen || b.rev || b.drf), tot = stats(f, t), target = tgt(g);
  const srcRows = groupRows(a => a.source, f, t), ownRows = groupRows(a => a.owner || 'No owner', f, t);
  const cell = (n, filt, title) => n ? `<td class="r clk" data-act="goto" data-f='${esc(JSON.stringify(filt))}' data-t="${esc(title || '')}">${n}</td>` : `<td class="r muted">0</td>`;
  const meter = (n, tg) => tg ? `<span class="meter"><i class="${n >= tg ? 'hit' : ''}" style="width:${Math.min(100, n / tg * 100)}%"></i></span>` : '';
  v.innerHTML = `<div class="view-h"><div><h1>Reports</h1><p>${fmt(f)} – ${fmt(t)} · ${tot.gen} generated, ${tot.rev} reviewed (${pctTxt(tot.pos, tot.rev)} positive), ${tot.drf} sent for DRF, ${tot.ap} approved (${pctTxt(tot.ap, tot.ap + tot.rj)} approval rate).</p></div>
    <div class="row no-print" style="flex:0 0 auto"><button class="btn" type="button" data-act="csv-copy">Copy CSV</button><button class="btn" type="button" data-act="csv-dl">Download CSV</button><button class="btn" type="button" data-act="print">Print</button></div></div>
    <div class="card no-print" style="margin-bottom:16px;display:flex;gap:14px;flex-wrap:wrap;align-items:center;padding:12px 14px">
      <div class="chips" role="group" aria-label="Date range">${PRESETS.map(([k, l]) => `<button class="chip" type="button" data-act="rpreset" data-v="${k}" aria-pressed="${k === ui.rpt.preset}">${l}</button>`).join('')}</div>
      <div class="dates ${ui.rpt.preset === 'custom' ? '' : 'hidden'}" style="flex:1 1 260px"><input type="date" id="rFrom" value="${f}" aria-label="From"><span class="muted">to</span><input type="date" id="rTo" value="${t}" aria-label="To"></div>
      <div class="seg" role="group" aria-label="Group by" style="margin-left:auto">${[['week', 'Weekly'], ['month', 'Monthly']].map(([k, l]) => `<button type="button" class="acc" data-act="rgrain" data-v="${k}" aria-pressed="${g === k}">${l}</button>`).join('')}</div></div>
    <div class="grid g2">
      <div class="card"><h2>DRF sent per ${g}</h2>${legendStack(target)}<div class="fig" id="rChart1"><svg role="img" aria-label="DRF sent per period by outcome"></svg></div></div>
      <div class="card"><h2>Accounts generated vs positive reviews</h2><div class="legend"><span><i class="sw" style="background:var(--s1)"></i>Generated</span><span><i class="sw" style="background:var(--s2)"></i>Positive reviews</span></div><div class="fig" id="rChart2"><svg role="img" aria-label="Accounts generated and positive reviews per period"></svg></div></div>
    </div>
    <div class="card" style="margin-top:16px"><h2>${g === 'week' ? 'Each month, week by week' : 'Month by month'}</h2><p class="small muted" style="margin:-6px 0 12px">Each count sits in the period its own date falls in: generated date, review date, DRF sent date. Click a number to see those accounts.</p>
      <div class="tbl-wrap"><table class="rpt"><thead><tr><th>${g === 'week' ? 'Month / week' : 'Month'}</th><th class="r">Generated</th><th class="r">Reviewed</th><th class="r">Positive</th><th class="r">Negative</th><th class="r">Positive rate</th><th class="r">DRF sent</th><th class="r">Approved</th><th class="r">Rejected</th><th class="r">Pending</th><th class="r">Approval rate</th><th class="r">MQL</th><th class="r">SQL</th></tr></thead>
      <tbody>${periodRows(bs, g, target, cell, meter)}</tbody>
      <tfoot><tr><td>Total</td><td class="r">${tot.gen}</td><td class="r">${tot.rev}</td><td class="r">${tot.pos}</td><td class="r">${tot.neg}</td><td class="r">${pctTxt(tot.pos, tot.rev)}</td><td class="r">${tot.drf}</td><td class="r">${tot.ap}</td><td class="r">${tot.rj}</td><td class="r">${tot.pe}</td><td class="r">${pctTxt(tot.ap, tot.ap + tot.rj)}</td><td class="r">${tot.mql}</td><td class="r">${tot.sql}</td></tr></tfoot></table></div>
      ${target ? `<p class="small muted" style="margin:10px 0 0">Bars in the DRF sent column fill toward the ${g}ly target of ${target}; green means the target was met.</p>` : ''}</div>
    ${stageCard()}
    <div class="grid" style="margin-top:16px">
      <div class="card"><h2>By source</h2><div class="tbl-wrap"><table class="rpt"><thead><tr><th>Source</th><th class="r">Generated</th><th class="r">Positive</th><th class="r">Positive rate</th><th class="r">DRF sent</th><th class="r">Approved</th><th class="r">Approval rate</th></tr></thead>
        <tbody>${srcRows.map(r => `<tr><td>${esc(r.k)}</td>${cell(r.gen, { field: 'generatedOn', from: f, to: t, source: r.k })}<td class="r">${r.pos}</td><td class="r">${pctTxt(r.pos, r.rev)}</td>${cell(r.drf, { field: 'drfSubmittedOn', from: f, to: t, source: r.k, stage: 'drf-any' })}<td class="r">${r.ap}</td><td class="r">${pctTxt(r.ap, r.ap + r.rj)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No activity in this range</td></tr>'}</tbody></table></div></div>
      <div class="card"><h2>By account owner</h2><div class="tbl-wrap"><table class="rpt"><thead><tr><th>Owner</th><th class="r">DRF sent</th><th class="r">Approved</th><th class="r">Rejected</th><th class="r">Pending</th><th class="r">Approval rate</th><th class="r">MQL</th><th class="r">SQL</th></tr></thead>
        <tbody>${ownRows.filter(r => r.drf).map(r => { const o = r.k === 'No owner' ? '__none' : r.k; return `<tr><td>${esc(r.k)}</td>${cell(r.drf, { field: 'drfSubmittedOn', from: f, to: t, owner: o, stage: 'drf-any' })}${cell(r.ap, { field: 'drfSubmittedOn', from: f, to: t, owner: o, stage: 'drf-approved' })}${cell(r.rj, { field: 'drfSubmittedOn', from: f, to: t, owner: o, stage: 'drf-rejected' })}${cell(r.pe, { field: 'drfSubmittedOn', from: f, to: t, owner: o, stage: 'drf-pending' })}<td class="r">${pctTxt(r.ap, r.ap + r.rj)}</td><td class="r">${r.mql}</td><td class="r">${r.sql}</td></tr>`; }).join('') || '<tr><td colspan="8" class="empty">No DRFs in this range</td></tr>'}</tbody></table></div></div>
    </div>`;
  stackChart($('#rChart1'), bs, target);
  lineChart($('#rChart2'), bs, [{ key: 'gen', label: 'Generated', color: 'var(--s1)' }, { key: 'pos', label: 'Positive reviews', color: 'var(--s2)' }]);
  const onDate = () => { ui.rpt.from = $('#rFrom').value; ui.rpt.to = $('#rTo').value; saveUi(); render(); };
  $('#rFrom').onchange = onDate; $('#rTo').onchange = onDate;
  // CSV
  const q = x => /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x;
  const lines = [[`DRF Tracker report ${f} to ${t}`], [], [g === 'week' ? 'Week of' : 'Month', 'Generated', 'Reviewed', 'Positive', 'Negative', 'Positive rate', 'DRF sent', 'Approved', 'Rejected', 'Pending', 'Approval rate', 'MQL', 'SQL'],
  ...bs.map(b => [b.key, b.gen, b.rev, b.pos, b.neg, pctTxt(b.pos, b.rev), b.drf, b.ap, b.rj, b.pe, pctTxt(b.ap, b.ap + b.rj), b.mql, b.sql]),
  ['Total', tot.gen, tot.rev, tot.pos, tot.neg, pctTxt(tot.pos, tot.rev), tot.drf, tot.ap, tot.rj, tot.pe, pctTxt(tot.ap, tot.ap + tot.rj), tot.mql, tot.sql], [],
  ['Source', 'Generated', 'Positive', 'Positive rate', 'DRF sent', 'Approved', 'Approval rate'], ...srcRows.map(r => [r.k, r.gen, r.pos, pctTxt(r.pos, r.rev), r.drf, r.ap, pctTxt(r.ap, r.ap + r.rj)]), [],
  ['Owner', 'DRF sent', 'Approved', 'Rejected', 'Pending', 'Approval rate', 'MQL', 'SQL'], ...ownRows.filter(r => r.drf).map(r => [r.k, r.drf, r.ap, r.rj, r.pe, pctTxt(r.ap, r.ap + r.rj), r.mql, r.sql])];
  lastCsv = lines.map(l => l.map(q).join(',')).join('\n');
}
function accountsCsv() {
  const q = x => /[",\n]/.test(String(x ?? '')) ? `"${String(x).replace(/"/g, '""')}"` : (x ?? '');
  return [['Account', 'Source', 'Generated on', 'Shared on', 'Sales review', 'Reviewed on', 'Owner', 'DRF status', 'DRF sent on', 'Decision on', 'MQL', 'SQL', 'Notes'],
  ...S.accounts.slice().sort(sortBy('generatedOn')).map(a => [a.name, a.source, a.generatedOn, a.sharedOn, REVIEW[a.review], a.reviewedOn, a.owner, DRF[a.drf], a.drfSubmittedOn, a.drfDecidedOn, a.mql ? 'Yes' : '', a.sql ? 'Yes' : '', a.notes])].map(r => r.map(q).join(',')).join('\n');
}
async function copyText(t, what) { try { await navigator.clipboard.writeText(t); toast(`${what} copied. Paste it into Excel or Google Sheets.`); } catch { toast('Copy was blocked by the browser.'); } }
function download(name, text, type = 'text/csv') {
  try { const u = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); toast('Download started. If nothing appears, use Copy instead.'); }
  catch { toast('Downloads are blocked here. Use Copy instead.'); }
}

/* ---------- weekly review ---------- */
const decidedOn = a => a.drfDecidedOn || (a.drf === 'approved' || a.drf === 'rejected' ? a.drfSubmittedOn : '');
function weekStats(f, t) {
  const r = { gen: 0, rev: 0, pos: 0, neg: 0, hold: 0, irr: 0, drf: 0, ap: 0, rj: 0, sentPending: 0 };
  for (const a of S.accounts) {
    for (const l of listingsOf(a)) if (inR(l.on, f, t)) { r.gen++; if (l.review !== 'awaiting') { r.rev++; r[{ positive: 'pos', negative: 'neg', hold: 'hold', irrelevant: 'irr' }[l.review]]++; } }
    if (a.drf !== 'none' && inR(a.drfSubmittedOn, f, t)) { r.drf++; if (a.drf === 'pending') r.sentPending++; }
    if (inR(decidedOn(a), f, t)) { if (a.drf === 'approved') r.ap++; if (a.drf === 'rejected') r.rj++; }
  }
  return r;
}
const tabsHtml = () => `<div class="seg tabs no-print" role="tablist" aria-label="Report type">${[['process', 'Monthly process'], ['weekly', 'Weekly review'], ['trends', 'Trends']].map(([k, l]) => `<button type="button" role="tab" class="acc" data-act="rtab" data-v="${k}" aria-pressed="${(ui.rpt.tab || 'process') === k}">${l}</button>`).join('')}</div>`;
function renderReports(v) {
  const tb = ui.rpt.tab || 'process'; if (tb === 'trends') renderTrends(v); else if (tb === 'weekly') renderWeekly(v); else renderProcessReport(v);
  $('.view-h', v).insertAdjacentHTML('afterend', tabsHtml());
}
let lastSummary = '';
function renderWeekly(v) {
  const cur = weekStart(today()), k = ui.wk && ui.wk <= cur ? ui.wk : cur; ui.wk = k;
  const e = weekEnd(k), to = e > today() ? today() : e, partial = e > today();
  const pk = weekStart(addDays(k, -1)), pe = weekEnd(pk);
  const w = weekStats(k, to), p = weekStats(pk, pe), tw = tgt('week');
  const title = `Week ${weekNo(k)} · ${weekRange(k)} ${k.slice(0, 4)}`;
  const delta = (a, b) => { const d = a - b; return d === 0 ? '<span class="muted">same</span>' : `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</span>`; };
  const metrics = [
    ['Accounts added', w.gen, p.gen, '', { field: 'generatedOn', from: k, to }, 'accounts'],
    ['Reviewed by sales', w.rev, p.rev, '', { field: 'reviewedOn', from: k, to }, 'accounts'],
    ['Positive reviews', w.pos, p.pos, '', { field: 'reviewedOn', from: k, to, stage: '' }, 'accounts'],
    ['Positive rate', pctTxt(w.pos, w.rev), pctTxt(p.pos, p.rev), '', null],
    ['Sent for DRF', w.drf, p.drf, tw, { field: 'drfSubmittedOn', from: k, to, stage: 'drf-any' }, 'drf'],
    ['DRF approved (decided this week)', w.ap, p.ap, '', null],
    ['DRF rejected (decided this week)', w.rj, p.rj, '', null],
    ['Approval rate of decisions', pctTxt(w.ap, w.ap + w.rj), pctTxt(p.ap, p.ap + p.rj), '', null]
  ];
  const decided = S.accounts.filter(a => inR(decidedOn(a), k, to) && (a.drf === 'approved' || a.drf === 'rejected')).sort((a, b) => a.drf.localeCompare(b.drf) || a.name.localeCompare(b.name));
  const sent = S.accounts.filter(a => a.drf !== 'none' && inR(a.drfSubmittedOn, k, to)).sort(sortBy('drfSubmittedOn'));
  // by owner (DRF activity) and by source (account activity) for the week
  const own = new Map(), src = new Map();
  for (const a of S.accounts) {
    const o = a.owner || 'No owner';
    const sentW = a.drf !== 'none' && inR(a.drfSubmittedOn, k, to), decW = inR(decidedOn(a), k, to);
    if (sentW || decW) {
      if (!own.has(o)) own.set(o, { k: o, sent: 0, ap: 0, rj: 0, pe: 0, open: 0 });
      const r = own.get(o); if (sentW) { r.sent++; if (a.drf === 'pending') r.pe++; } if (decW && a.drf === 'approved') r.ap++; if (decW && a.drf === 'rejected') r.rj++;
    }
    const sr = s0 => { if (!src.has(s0)) src.set(s0, { k: s0, gen: 0, rev: 0, pos: 0, drf: 0 }); return src.get(s0); };
    for (const l of listingsOf(a)) if (inR(l.on, k, to)) { const r = sr(l.source || 'Not recorded'); r.gen++; if (l.review !== 'awaiting') { r.rev++; if (l.review === 'positive') r.pos++; } }
    if (sentW) sr(a.source || 'Not recorded').drf++;
  }
  for (const a of S.accounts) if (a.drf === 'pending' && own.has(a.owner || 'No owner')) own.get(a.owner || 'No owner').open++;
  const ownRows = [...own.values()].sort((a, b) => b.sent - a.sent || b.ap - a.ap), srcRows = [...src.values()].sort((a, b) => b.gen - a.gen);
  const pill = a => `<span class="pill ${{ approved: 'ok', rejected: 'bad', pending: 'warn' }[a.drf]}">${ICON[{ approved: 'ok', rejected: 'bad', pending: 'warn' }[a.drf]]}${DRF[a.drf]}</span>`;
  const nameBtn = a => `<button type="button" class="lnk" data-act="open" data-id="${esc(a.id)}">${esc(a.name)}</button>`;
  const weeks = []; { let x = cur; for (let i = 0; i < 40; i++) { const st = weekStats(x, weekEnd(x)); if (x === cur || st.gen || st.drf || st.ap || st.rj) weeks.push(x); x = weekStart(addDays(x, -1)); } }
  if (!weeks.includes(k)) { weeks.push(k); weeks.sort().reverse(); }
  const drfHit = tw ? (w.drf >= tw ? `<span class="pill ok">${ICON.ok}Target met</span>` : `<span class="pill warn">${ICON.warn}${tw - w.drf} short of target</span>`) : '';

  v.innerHTML = `<div class="view-h"><div><h1>Reports</h1><p>${esc(title)}${partial ? ' (so far)' : ''}: ${w.gen} added, ${w.rev} reviewed, ${w.drf} sent for DRF${tw ? ` of ${tw}` : ''}, ${w.ap} approved and ${w.rj} rejected.</p></div>
    <div class="row no-print"><button class="btn" type="button" data-act="wk-copy">Copy summary</button><button class="btn" type="button" data-act="print">Print</button></div></div>
    <div class="monthbar no-print">
      <button class="btn sm" type="button" data-act="wk" data-v="${weeks[weeks.indexOf(k) + 1] || ''}" ${weeks[weeks.indexOf(k) + 1] ? '' : 'disabled'} aria-label="Previous week">‹</button>
      <select data-chg="wk" aria-label="Week">${weeks.map(x => `<option value="${x}"${x === k ? ' selected' : ''}>Week ${weekNo(x)} · ${weekRange(x)} ${x.slice(0, 4)}</option>`).join('')}</select>
      <button class="btn sm" type="button" data-act="wk" data-v="${weeks[weeks.indexOf(k) - 1] || ''}" ${k >= cur ? 'disabled' : ''} aria-label="Next week">›</button>
      ${k !== cur ? '<button class="btn sm" type="button" data-act="wk" data-v="">Back to this week</button>' : ''}
    </div>
    <div class="grid g-dash">
      <div class="card"><h2>This week vs last week</h2><p class="small muted" style="margin:-6px 0 12px">Last week: Week ${weekNo(pk)} · ${weekRange(pk)}. Decisions count in the week they were marked.</p>
        <div class="tbl-wrap"><table class="rpt score"><thead><tr><th></th><th class="r">This week</th><th class="r">Last week</th><th class="r">Change</th><th class="r">Target</th></tr></thead><tbody>
        ${metrics.map(([l, a, b, t, F, kind]) => `<tr><td>${l}</td><td class="r big ${F && a ? 'clk' : ''}" ${F && a ? `data-act="goto" data-f='${esc(JSON.stringify(F))}' data-t="${esc(l + ', ' + title)}"` : ''}>${a}</td><td class="r">${b}</td><td class="r">${typeof a === 'number' ? delta(a, b) : ''}</td><td class="r">${t || ''}</td></tr>`).join('')}
        </tbody></table></div>${drfHit ? `<p style="margin:12px 0 0">${drfHit}</p>` : ''}</div>
      <div class="card"><h2>Decisions made this week</h2>
        ${decided.length ? `<div class="tbl-wrap"><table class="rpt"><thead><tr><th>Account</th><th>Outcome</th><th>Owner</th><th class="r">Sent on</th></tr></thead><tbody>${decided.map(a => `<tr><td>${nameBtn(a)}</td><td>${pill(a)}</td><td>${esc(a.owner || '—')}</td><td class="r">${fmtShort(a.drfSubmittedOn)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p class="muted">No DRFs were approved or rejected this week.</p>'}
        <h3 style="margin:18px 0 8px">Sent for DRF this week (${sent.length})</h3>
        ${sent.length ? `<div class="tbl-wrap"><table class="rpt"><thead><tr><th>Account</th><th>Owner</th><th>Status now</th><th class="r">Sent on</th></tr></thead><tbody>${sent.map(a => `<tr><td>${nameBtn(a)}</td><td>${esc(a.owner || '—')}</td><td>${pill(a)}</td><td class="r">${fmtShort(a.drfSubmittedOn)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">None sent this week.</p>'}
      </div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      <div class="card"><h2>By account owner</h2><p class="small muted" style="margin:-6px 0 12px">DRFs sent and decided this week, plus everything still pending with them.</p>
        <div class="tbl-wrap"><table class="rpt"><thead><tr><th>Owner</th><th class="r">Sent</th><th class="r">Approved</th><th class="r">Rejected</th><th class="r">All pending</th></tr></thead><tbody>
        ${ownRows.map(r => `<tr><td>${esc(r.k)}</td><td class="r">${r.sent}</td><td class="r">${r.ap}</td><td class="r">${r.rj}</td><td class="r clk" data-act="goto" data-f='${esc(JSON.stringify({ stage: 'drf-pending', owner: r.k === 'No owner' ? '__none' : r.k }))}' data-t="${esc('DRF pending with ' + r.k)}">${r.open}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No DRF activity this week</td></tr>'}</tbody></table></div></div>
      <div class="card"><h2>By source</h2><p class="small muted" style="margin:-6px 0 12px">Accounts added, reviewed and sent for DRF this week, by where they came from.</p>
        <div class="tbl-wrap"><table class="rpt"><thead><tr><th>Source</th><th class="r">Added</th><th class="r">Reviewed</th><th class="r">Positive</th><th class="r">Positive rate</th><th class="r">Sent for DRF</th></tr></thead><tbody>
        ${srcRows.map(r => `<tr><td>${esc(r.k)}</td><td class="r">${r.gen}</td><td class="r">${r.rev}</td><td class="r">${r.pos}</td><td class="r">${pctTxt(r.pos, r.rev)}</td><td class="r">${r.drf}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No account activity this week</td></tr>'}</tbody></table></div></div>
    </div>`;
  const ap = decided.filter(a => a.drf === 'approved'), rj = decided.filter(a => a.drf === 'rejected');
  lastSummary = [`DRF weekly review – ${title}${partial ? ' (so far)' : ''}`, '',
    `Accounts added: ${w.gen} (last week ${p.gen})`,
    `Reviewed by sales: ${w.rev}, ${w.pos} positive (${pctTxt(w.pos, w.rev)})`,
    `Sent for DRF: ${w.drf}${tw ? ` / target ${tw}` : ''} (last week ${p.drf})`,
    `Decisions: ${w.ap} approved, ${w.rj} rejected`,
    ...(ap.length ? ['', 'Approved:', ...ap.map(a => `• ${a.name}${a.owner ? ' (' + a.owner + ')' : ''}`)] : []),
    ...(rj.length ? ['', 'Rejected:', ...rj.map(a => `• ${a.name}${a.owner ? ' (' + a.owner + ')' : ''}`)] : []),
    ...(ownRows.length ? ['', 'By owner (sent / approved / rejected / all pending):', ...ownRows.map(r => `• ${r.k}: ${r.sent} / ${r.ap} / ${r.rj} / ${r.open}`)] : [])].join('\n');
}

/* ---------- settings ---------- */
function renderSettings(v) {
  const st = S.settings, fb = S.mode === 'firebase';
  const listEd = (k, label) => `<div class="card"><h2>${label}</h2><div class="set-list">${st[k].map((x, i) => `<span class="pill">${esc(x)}<button type="button" data-act="set-del" data-k="${k}" data-i="${i}" aria-label="Remove ${esc(x)}">×</button></span>`).join('')}</div>
    <form class="row" data-add="${k}" style="margin-top:12px"><input type="text" placeholder="Add ${label.toLowerCase().replace(/s$/, '')}" aria-label="New ${label}"><button class="btn" type="submit" style="flex:0 0 auto">Add</button></form></div>`;
  v.innerHTML = `<div class="view-h"><div><h1>Settings</h1><p>Where your data lives, your team lists and your targets.</p></div></div>
  <div class="grid g2">
    <div class="card"><h2>Data storage</h2>${fb
      ? `<p><span class="pill ok">${ICON.ok}Connected to Firebase</span></p><p class="small">Project <code>${esc(S.fbProject)}</code> · signed in as <b>${esc(S.user?.email)}</b>. Every change saves to Firestore and shows up for the whole team instantly.</p>
         <div class="row"><button class="btn" type="button" data-act="signout" style="flex:0 0 auto">Sign out</button>${!window.FIREBASE_CONFIG ? '<button class="btn ghost" type="button" data-act="fb-disconnect" style="flex:0 0 auto">Disconnect this browser</button>' : ''}</div>
         ${S.accounts.length ? '' : `<div class="note" style="margin-top:12px">Your Firestore is empty. ${window.DRF_SEED ? `<button class="btn sm primary" type="button" data-act="seed-fb">Upload the Progress.xlsx data (${window.DRF_SEED.rows.length} accounts)</button>` : `To load your Progress.xlsx data, choose <code>progress-data.json</code> from the tracker folder:<br><input type="file" id="seedFile" accept=".json,application/json" style="margin-top:8px">`}</div>`}`
      : `<p><span class="pill warn">${ICON.warn}Demo mode</span></p><p class="small">Data is saved only in this browser, so your team can't see it yet. Connect Firebase to share one live tracker. The setup guide in <code>SETUP.md</code> walks you through it in about 15 minutes.</p>
         <label class="f"><span>Paste your Firebase config</span><textarea id="cfgT" rows="6" placeholder='{ apiKey: "AIza…", authDomain: "…", projectId: "…", appId: "…" }'></textarea></label>
         <div class="row" style="margin-top:8px"><button class="btn primary" type="button" data-act="fb-connect" style="flex:0 0 auto">Connect Firebase</button></div>
         <p class="small muted">The config isn't secret: Firebase security rules and team logins protect your data.</p>`}</div>
    ${fb ? `<div class="card"><h2>Team</h2><p class="small muted">People who can sign in and see the tracker. They sign in with Google, or create a login with their work email.</p>
      <div class="set-list"><span class="pill">${esc(OWNER())} · owner</span>${(S.team || []).map(e => `<span class="pill">${esc(e)}${isOwner() ? `<button type="button" data-act="team-del" data-e="${esc(e)}" aria-label="Remove ${esc(e)}">×</button>` : ''}</span>`).join('')}</div>
      ${isOwner() ? `<form class="row" id="teamF" style="margin-top:12px"><input type="email" placeholder="teammate@kaizenat.com" aria-label="Teammate email" required><button class="btn" type="submit" style="flex:0 0 auto">Add to team</button></form>
      <p class="small muted" style="margin:8px 0 0">Then send them the tracker link: <code>${esc(location.origin)}</code></p>` : '<p class="small muted">Only the owner can add or remove people.</p>'}</div>` : ''}
    <div class="card"><h2>Process targets</h2><p class="small muted" style="margin:-6px 0 12px">Used on the Dashboard, the sheet pages and Reports. Leave "up to" empty if there's no range.</p>
      <form id="tgtF"><div class="tbl-wrap"><table class="sheet tgt-t"><thead><tr><th>Step</th><th>Per week</th><th>Up to</th><th>Per month</th><th>Up to</th></tr></thead><tbody>
      ${PSTEPS.map(([k, l]) => { const p = PT()[k]; return `<tr><td><b>${l}</b></td><td><input type="number" min="0" name="${k}.w" value="${p.w || 0}"></td><td><input type="number" min="0" name="${k}.w2" value="${p.w2 || ''}" placeholder="—"></td><td><input type="number" min="0" name="${k}.m" value="${p.m || 0}"></td><td><input type="number" min="0" name="${k}.m2" value="${p.m2 || ''}" placeholder="—"></td></tr>`; }).join('')}
      </tbody></table></div><button class="btn" type="submit" style="margin-top:12px">Save targets</button></form></div>
    ${listEd('owners', 'Account owners')}
    ${listEd('sources', 'Sources')}
    <div class="card"><h2>Backup &amp; data</h2><p class="small muted">${S.accounts.length} accounts. Keep a backup before big changes.</p>
      <div class="row"><button class="btn" type="button" data-act="bk-dl" style="flex:0 0 auto">Download backup (JSON)</button><button class="btn" type="button" data-act="bk-copy" style="flex:0 0 auto">Copy all as CSV</button></div>
      ${fb ? '' : `<div class="row" style="margin-top:10px"><button class="btn danger" type="button" data-act="reset-demo" style="flex:0 0 auto">Reset to the Progress.xlsx data</button></div>`}</div>
    <div class="card"><h2>How the pipeline works</h2><ol class="small" style="margin:0;padding-left:18px;display:grid;gap:4px">
      <li><b>Generated</b>: marketing adds accounts with their source.</li><li><b>With sales</b>: accounts shared for review.</li>
      <li><b>Sales review</b>: Positive, Negative or On hold.</li><li><b>Shortlisted</b>: positive accounts waiting to be sent for DRF.</li>
      <li><b>DRF</b>: Pending → Approved or Rejected, with the sales account owner.</li><li><b>MQL / SQL</b>: flags on approved accounts.</li></ol></div>
  </div>`;
  const sf = $('#seedFile', v); if (sf) sf.onchange = async () => {
    try { const Sd = JSON.parse(await sf.files[0].text()); if (!Array.isArray(Sd.rows)) throw new Error('not a tracker data file'); await store.add(fromSeed(Sd)); toast(`Uploaded ${Sd.rows.length} accounts`); }
    catch (err) { toast('Could not import: ' + err.message); }
  };
  const tf = $('#teamF', v); if (tf) tf.onsubmit = async e => {
    e.preventDefault(); const em = tf.querySelector('input').value.trim().toLowerCase(); if (!em) return;
    try { await FirebaseStore.addTeam(em); tf.reset(); toast(`Added ${em}`); } catch (x) { toast('Could not add: ' + x.message); }
  };
  $('#tgtF').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target), process = {};
    for (const [k] of PSTEPS) { process[k] = { w: +fd.get(k + '.w') || 0, m: +fd.get(k + '.m') || 0 }; const w2 = +fd.get(k + '.w2') || 0, m2 = +fd.get(k + '.m2') || 0; if (w2 > process[k].w) process[k].w2 = w2; if (m2 > process[k].m) process[k].m2 = m2; }
    await saveSettings({ ...st, process, targets: { week: process.drf.w, month: process.drf.m, quarter: process.drf.m * 3 } }); toast('Targets saved');
  };
  $$('form[data-add]', v).forEach(fm => fm.onsubmit = async e => {
    e.preventDefault(); const k = fm.dataset.add, val = fm.querySelector('input').value.trim(); if (!val || st[k].includes(val)) return;
    await saveSettings({ ...st, [k]: [...st[k], val] });
  });
}
async function saveSettings(st) { try { await store.saveSettings(st); render(); } catch (e) { toast('Could not save settings: ' + e.message); } }
function parseConfig(txt) {
  const m = txt.match(/\{[\s\S]*\}/); if (!m) throw new Error('No { … } block found');
  const json = m[0].replace(/\/\/.*$/gm, '').replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":').replace(/'([^']*)'/g, '"$1"').replace(/,\s*([}\]])/g, '$1');
  const c = JSON.parse(json); if (!c.apiKey || !c.projectId) throw new Error('apiKey and projectId are required'); return c;
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const A = el.dataset.act, id = el.dataset.id;
  switch (A) {
    case 'open': openDrawer(id); break;
    case 'del': deleteAccount(id, el); break;
    case 'close': closeLayer(); break;
    case 'drf': act.drf([id], el.dataset.v); break;
    case 'flag': act.flag(id, el.dataset.f); break;
    case 'period': ui.dash = el.dataset.v; saveUi(); render(); break;
    case 'goto': {
      const F = JSON.parse(el.dataset.f), kind = F.field === 'drfSubmittedOn' || /^(now:)?(drf|approved|stale|mql|sql|won)/.test(F.stage || '') ? 'drf' : 'accounts';
      ui.list[kind] = { title: el.dataset.t || 'Selected accounts', F }; ui.q[kind] = '';
      const sq = $(`#v-${kind} .sq`); if (sq) sq.value = '';
      if (location.hash === '#' + kind) render(); else location.hash = '#' + kind; break;
    }
    case 'list-close': { const k = el.dataset.k; ui.list[k] = null; ui.q[k] = ''; const sq = $(`#v-${k} .sq`); if (sq) sq.value = ''; render(); break; }
    case 'mon': ui.anchor[el.dataset.k] = el.dataset.v; render(); break;
    case 'fclr': ui.fsrc[el.dataset.k] = ''; ui.fown[el.dataset.k] = ''; render(); break;
    case 'per': { const k0 = el.dataset.k; ui.per[k0] = el.dataset.v; ui.anchor[k0] = todayKey(k0, el.dataset.v); saveUi(); render(); break; }
    case 'lrev': act.listReview(id, el.dataset.i, el.dataset.v); break;
    case 'rev': { const a = S.accounts.find(x => x.id === id); if (a) act.review([id], a.review === el.dataset.v ? 'awaiting' : el.dataset.v); break; }
    case 'add-accounts': openAdd(false); break;
    case 'add-drf': openAdd(true); break;
    case 'rpreset': ui.rpt.preset = el.dataset.v; if (el.dataset.v === '8w') ui.rpt.grain = 'week'; if (['6m', 'ytd'].includes(el.dataset.v)) ui.rpt.grain = 'month'; saveUi(); render(); break;
    case 'rtab': ui.rpt.tab = el.dataset.v; saveUi(); render(); break;
    case 'wk': ui.wk = el.dataset.v; render(); break;
    case 'wk-copy': copyText(lastSummary, 'Weekly summary'); break;
    case 'rgrain': ui.rpt.grain = el.dataset.v; saveUi(); render(); break;
    case 'csv-copy': copyText(lastCsv, 'Report'); break;
    case 'csv-dl': download(`drf-report-${today()}.csv`, lastCsv); break;
    case 'pmon': ui.proc = el.dataset.v; render(); break;
    case 'print': try { window.print(); } catch { toast('Printing is blocked here. Open the tracker in its own tab to print.'); } break;
    case 'set-del': { const k = el.dataset.k, i = +el.dataset.i; await saveSettings({ ...S.settings, [k]: S.settings[k].filter((_, j) => j !== i) }); break; }
    case 'bk-dl': download(`drf-backup-${today()}.json`, JSON.stringify({ exportedAt: nowISO(), settings: S.settings, accounts: S.accounts }, null, 1), 'application/json'); break;
    case 'bk-copy': copyText(accountsCsv(), 'All accounts'); break;
    case 'reset-demo':
      if (!el.dataset.armed) { el.dataset.armed = 1; el.textContent = 'Click again: this replaces all demo data'; break; }
      await store.replaceAll(fromSeed()); refresh(); toast('Demo data reset to the Progress.xlsx import'); break;
    case 'seed-fb':
      el.disabled = true; el.textContent = 'Uploading…';
      try { await store.add(fromSeed()); toast('Uploaded the Progress.xlsx data'); } catch (err) { toast('Upload failed: ' + err.message); el.disabled = false; }
      break;
    case 'fb-connect':
      try { const c = parseConfig($('#cfgT').value); LS.set(K_CFG, c); toast('Saved. Connecting…'); setTimeout(() => location.reload(), 600); }
      catch (err) { toast('That config could not be read: ' + err.message); }
      break;
    case 'fb-disconnect': LS.del(K_CFG); location.reload(); break;
    case 'signout': FirebaseStore.signOut(); break;
    case 'team-del': if (!el.dataset.armed) { el.dataset.armed = 1; el.textContent = 'remove?'; break; } try { await FirebaseStore.removeTeam(el.dataset.e); toast('Removed ' + el.dataset.e); } catch (x) { toast(x.message); } break;
  }
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-chg]'); if (!el) return;
  const C = el.dataset.chg, id = el.dataset.id;
  if (C === 'review') act.review([id], el.value);
  else if (C === 'owner') act.owner([id], el.value);
  else if (C === 'desc') { const a = S.accounts.find(x => x.id === id), t = el.value.trim(); if (a && (a.description || '') !== t) act.desc(id, t); }
  else if (C === 'wk') { ui.wk = el.value; render(); }
  else if (C === 'mon') { ui.anchor[el.dataset.k] = el.value; render(); }
  else if (C === 'pmon') { ui.proc = el.value; render(); }
  else if (C === 'pm') { ui.rpt.pm = +el.value; saveUi(); render(); }
  else if (C === 'fsrc' || C === 'fown') { ui[C][el.dataset.k] = el.value; render(); }
});
$('#addBtn').onclick = () => openAdd(ui.view === 'drf');
$('#modeBadge').onclick = () => { location.hash = '#settings'; };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#layer').innerHTML) { closeLayer(); return; }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || $('#layer').innerHTML) return;
  if (e.key === '/' && (ui.view === 'accounts' || ui.view === 'drf')) { e.preventDefault(); $(`#v-${ui.view} .sq`)?.focus(); }
  if (e.key === 'n' && !(S.mode === 'firebase' && !S.user)) { e.preventDefault(); openAdd(ui.view === 'drf'); }
});
addEventListener('hashchange', route);

/* ---------- boot ---------- */
(async () => {
  const cfg = window.FIREBASE_CONFIG || LS.get(K_CFG);
  ui.view = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'dashboard';
  if (cfg && cfg.apiKey) {
    try { store = FirebaseStore; await FirebaseStore.init(cfg); render(); return; }
    catch (err) { console.error(err); store = LocalStore; toast('Could not reach Firebase from here, so you are seeing demo data. (' + err.message + ')'); }
  }
  await LocalStore.init();
})();
}
