const CFG = window.STOCKTAKE_CONFIG || { url: 'https://kkgeoydzjukohkooxddd.supabase.co', anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImtrZ2VveWR6anVrb2hrb294ZGRkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjcyMTA0MjYsImV4cCI6MjA4Mjc4NjQyNn0.7drFdNzywPzfG0XkvvK9VeYLp9MpgU9Eor_wocwZ_hc' };
/* جرد متجري — client for everyone (login, list, count sheet, sync). ES2019, no deps, no DOM at load in Node.
	 manager.js (screens 4–7) is injected lazily for #/m/... routes and talks to this file ONLY through window.ST. */
(() => {
'use strict';
const APP_VERSION = '2026.11.30-2';
const NOCO = 'بدون شركة', NOCAT = 'بدون قسم', NONAME = 'بدون اسم';

// == pure helpers (exported for dev/test-client.mjs) ==
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// rAF never fires in a hidden/background tab → fall back to a timer so a screen can never hang on «عم يحمّل…»
function rafSoon(fn) {
	let done = false;
	const run = () => { if (!done) { done = true; fn(); } };
	if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
	setTimeout(run, 120);
}
function esc(s) { return s == null ? '' : String(s).replace(/[&<>"']/g, c => ESC[c]); }

function digits(s) {
	return s.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))
					.replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0));
}
// §3.3 — must equal SQL stocktake_norm_core
function norm(s) {
	if (s == null) return '';
	return digits(String(s).toLowerCase().replace(/[ً-ٰٟـ]/g, ''))
		.replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
		.replace(/[^ء-ي0-9a-z]+/g, ' ').trim();
}

// Count input: digits (Latin/Arabic-Indic), '.' '٫' ',' decimal point, + - × * x. No parentheses/division, '-' binary only.
const NUM = '(?:\\d+(?:\\.\\d*)?|\\.\\d+)';
const EXPR_RE = new RegExp('^' + NUM + '(?:[-+*]' + NUM + ')*$');
function evalExpr(raw) {
	const s0 = raw == null ? '' : digits(String(raw)).replace(/\s+/g, '');
	if (!s0) return { empty: true };
	const s = s0.replace(/[٫,]/g, '.').replace(/[×xX*]/g, '*').replace(/[−–]/g, '-');
	if (s.length > 60 || !EXPR_RE.test(s)) return { ok: false };
	const tk = s.split(/([-+*])/);
	for (let i = 0; i < tk.length; i += 2) { const d = tk[i].split('.')[1]; if (d && d.length > 3) return { ok: false }; }
	let total = 0, sign = 1, term = +tk[0];
	for (let i = 1; i < tk.length; i += 2) {
		const n = +tk[i + 1];
		if (tk[i] === '*') term *= n; else { total += sign * term; sign = tk[i] === '+' ? 1 : -1; term = n; }
	}
	total += sign * term;
	const m = total * 1000, v = Math.round(m) / 1000;
	if (!isFinite(v) || v < 0 || v > 999999 || Math.abs(m - Math.round(m)) > 1e-6) return { ok: false };
	const op = tk.length > 1;
	return { ok: true, value: v, expr: op ? s.replace(/\*/g, '×') : null };
}

function keyOf(p, v) { return p + '|' + (v || ''); }
// merge rule: newer t wins; tie → larger id (local pending rows have no id yet = newest)
function idv(r) { return r.id == null ? Infinity : +r.id; }
function newer(a, b) {
	if (!a) return false;
	if (!b) return true;
	if (a.t !== b.t) return a.t > b.t;
	return idv(a) > idv(b);
}

// Outbox — every mutation is a read-modify-write on fresh storage, merged by k (two tabs never erase each other).
function makeOutbox(store, KEY) {
	KEY = KEY || 'st_outbox_v2';
	let mem = [], memOnly = false;
	function read() {
		if (memOnly) return mem.slice();
		try { const v = store.getItem(KEY); const a = v ? JSON.parse(v) : []; return Array.isArray(a) ? a : []; }
		catch (e) { return mem.slice(); }
	}
	function write(list) {
		mem = list;
		try { store.setItem(KEY, JSON.stringify(list)); memOnly = false; return true; }
		catch (e) { memOnly = true; return false; }
	}
	function update(fn) { const cur = read(); const next = fn(cur) || cur; return { list: next, ok: write(next) }; }
	return {
		read: read, update: update,
		add: entries => {
			return update(list => {
				const at = {};
				list.forEach((e, i) => { at[e.k] = i; });
				entries.forEach(e => { if (at[e.k] != null) list[at[e.k]] = e; else { at[e.k] = list.length; list.push(e); } });
				return list;
			});
		},
		remove: keys => { const set = new Set(keys); return update(l => { return l.filter(e => !set.has(e.k)); }); },
		patch: (keys, obj) => {
			const set = new Set(keys);
			return update(l => { return l.map(e => set.has(e.k) ? Object.assign({}, e, obj) : e); });
		}
	};
}

// V110 «كمية مفتوحة» (خضار/فواكه): المنتج بيضل بالقائمة بسطر «كمية مفتوحة — ما بتنعد»، بلا خانة، وبرّا العدّاد والفروقات.
// stocktake_catalog بيبعت 'oq' = 1 (وبنقبل open_qty كمان)؛ قبل V110 المفتاح غايب = كل شي متل قبل.
function isOpenItem(it) { return !!(it && (it.oq || it.open_qty)); }

// Grouping: company sections by name (ar collation), «بدون شركة» LAST with category sub-groups; or by category.
let coll = null;
function cmp(a, b) { if (!coll) coll = new Intl.Collator('ar'); return coll.compare(a, b); }
function nameCmp(a, b) { return a == null ? (b == null ? 0 : 1) : b == null ? -1 : cmp(a, b); }
function buildSections(items, companies, mode) {
	const cname = {};
	(companies || []).forEach(c => { cname[c.id] = c.name; });
	const byKey = new Map();
	items.forEach((it, i) => {
		const key = mode === 'category' ? 'c:' + (it.c == null ? '' : it.c) : (it.s && cname[it.s] != null ? 's:' + it.s : '-');
		let b = byKey.get(key);
		if (!b) { b = []; byKey.set(key, b); }
		b.push(i);
	});
	function rowCmp(i, j) {
		const a = items[i], b = items[j];
		return nameCmp(a.n, b.n) || (a.p < b.p ? -1 : a.p > b.p ? 1 : 0) || ((a.v ? 1 : 0) - (b.v ? 1 : 0)) || (i - j);
	}
	const secs = [];
	byKey.forEach((rows, key) => {
		let title, sort, last = false;
		if (key === '-') { title = NOCO; last = true; }
		else if (key.charAt(0) === 'c') { title = key.slice(2) || NOCAT; last = !key.slice(2); }
		else title = cname[key.slice(2)];
		sort = title;
		let groups;
		if (key === '-') {
			const cats = new Map();
			rows.forEach(i => { const c = items[i].c == null ? '' : items[i].c; if (!cats.has(c)) cats.set(c, []); cats.get(c).push(i); });
			groups = Array.from(cats.keys()).sort((a, b) => a === '' ? 1 : b === '' ? -1 : cmp(a, b))
				.map(c => ({ title: c || NOCAT, rows: cats.get(c).sort(rowCmp) }));
		} else groups = [{ title: null, rows: rows.sort(rowCmp) }];
		secs.push({ key: key, id: key.charAt(0) === 's' ? key.slice(2) : null, title: title, last: last, sort: sort, groups: groups,
			rows: [].concat.apply([], groups.map(g => g.rows)) });
	});
	return secs.sort((a, b) => (a.last - b.last) || cmp(a.sort, b.sort));
}

function csvCell(v) {
	if (v == null) return '';
	if (typeof v === 'number') return isFinite(v) ? String(v) : '';
	let s = String(v);
	if (/^[=@\t\r]|^[+-][^\d.]/.test(s)) s = "'" + s;   // spreadsheet formula injection
	return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function csvText(rows) { return '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; }

// Time — Asia/Damascus, Latin digits. offset = server clock correction.
let offset = 0;
function nowMs() { return Date.now() + offset; }
const WD = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
let dtf = null;
const pcache = new Map();
function pad(n) { return (n < 10 ? '0' : '') + n; }
function parts(ms) {
	const key = Math.floor(ms / 60000);
	let o = pcache.get(key);
	if (o) return o;
	o = {};
	try {
		if (!dtf) dtf = new Intl.DateTimeFormat('ar-SY-u-nu-latn', { timeZone: 'Asia/Damascus', weekday: 'long', year: 'numeric',
			month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
		dtf.formatToParts(new Date(ms)).forEach(p => { o[p.type] = p.type === 'weekday' ? p.value : digits(p.value).replace(/\D/g, ''); });
		o.H = (+o.hour) % 24;
	} catch (e) { o = null; }
	if (!o || !o.year || !o.weekday) {   // fallback: Syria is UTC+3 all year since 2022
		const d = new Date(ms + 3 * 3600000);
		o = { weekday: WD[d.getUTCDay()], year: String(d.getUTCFullYear()), month: pad(d.getUTCMonth() + 1), day: pad(d.getUTCDate()),
			minute: pad(d.getUTCMinutes()), H: d.getUTCHours() };
	}
	o.day = pad(+o.day); o.month = pad(+o.month); o.minute = pad(+o.minute);
	if (pcache.size > 5000) pcache.clear();
	pcache.set(key, o);
	return o;
}
function hm(o) { return (o.H % 12 || 12) + ':' + o.minute + (o.H < 12 ? 'ص' : 'م'); }
function fmtDate(ms) { if (ms == null) return '—'; const o = parts(ms); return o.weekday + ' ' + o.day + '/' + o.month + '/' + o.year; }
function fmtTime(ms) { return ms == null ? '—' : hm(parts(ms)); }
function fmtDateTime(ms) { if (ms == null) return '—'; const o = parts(ms); return o.weekday + ' ' + o.day + '/' + o.month + ' ' + hm(o); }
function fmtStamp(ms) { if (ms == null) return ''; const o = parts(ms); return o.year + '-' + o.month + '-' + o.day + ' ' + pad(o.H) + ':' + o.minute; }
function fmtRel(ms, now) {
	if (ms == null) return '—';
	const d = ((now || nowMs()) - ms) / 1000;
	if (d < 60) return 'الآن';
	if (d < 3600) return 'منذ ' + Math.floor(d / 60) + ' د';
	if (d < 86400) return 'منذ ' + Math.floor(d / 3600) + ' س';
	return fmtDate(ms);
}
let nf = null;
function fmtNum(n) {
	if (n == null || n === '' || isNaN(+n)) return '—';
	if (!nf) nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
	return nf.format(+n);
}
// Thumbnails via Supabase image render endpoint (object paths come stripped from the catalog)
function imageUrl(i, size) {
	if (!i) return '';
	size = size || 80;
	let s = String(i).replace(/#+$/, '');
	if (/^https?:\/\//i.test(s)) {
		const m = s.match(/^https?:\/\/[^/]+\/storage\/v1\/object\/public\/(.+)$/);
		if (!m) return s;
		s = m[1];
	}
	s = s.replace(/^\/+/, '').split('/').map(seg => {
		try { seg = decodeURIComponent(seg); } catch (e) { }
		return encodeURIComponent(seg);
	}).join('/');
	return String(CFG.url).replace(/\/+$/, '') + '/storage/v1/render/image/public/' + s + '?width=' + size + '&height=' + size + '&resize=cover&quality=45';
}
// Full-screen view: same render endpoint, bigger + uncropped (still far lighter than the original file on slow internet)
function imageBig(i) {
	const u = imageUrl(i, 900);
	return u.indexOf('/render/image/') < 0 ? u : u.replace('resize=cover&quality=45', 'resize=contain&quality=70');
}
function imageRaw(i) {
	const u = imageUrl(i, 900);
	return u.indexOf('/render/image/public/') < 0 ? u : u.replace('/render/image/public/', '/object/public/').split('?')[0];
}
function itemLabel(it) { return it ? (it.n || NONAME) + (it.vn ? ' — ' + it.vn : '') : ''; }

const PURE = { APP_VERSION: APP_VERSION, esc: esc, norm: norm, evalExpr: evalExpr, keyOf: keyOf, newer: newer, makeOutbox: makeOutbox,
	buildSections: buildSections, csvText: csvText, fmtDate: fmtDate, fmtTime: fmtTime, fmtDateTime: fmtDateTime, fmtStamp: fmtStamp,
	fmtRel: fmtRel, fmtNum: fmtNum, imageUrl: imageUrl, itemLabel: itemLabel };
if (typeof module !== 'undefined' && module.exports) module.exports = PURE;
if (typeof document === 'undefined') return;

// == browser runtime ==
const LS = {
	get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
	set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
	del: k => { try { localStorage.removeItem(k); } catch (e) { } }
};
const K_SES = 'st_session_v2', K_OB = 'st_outbox_v2', K_CAT = 'st_catalog_v2', K_LIST = 'st_list_v2',
	K_LAST = 'st_last_st', K_PREF = 'st_prefs_v2', K_STATES = 'st_state_ids';
const OB = makeOutbox({ getItem: k => localStorage.getItem(k), setItem: (k, v) => { localStorage.setItem(k, v); } }, K_OB);
offset = +LS.get('st_offset', 0) || 0;

let app = null, CAT = null, LIST = LS.get(K_LIST, null), NET = true;
const PREF = Object.assign({ sort: 'company', img: !((navigator.connection || {}).saveData || /2g/.test((navigator.connection || {}).effectiveType || '')) }, LS.get(K_PREF, {}));
function savePref() { LS.set(K_PREF, PREF); }

function mkErr(code, msg) { const e = new Error(msg || code); e.code = code; return e; }
function setNet(v) { if (NET !== v) { NET = v; syncUI(); } }
function clock(sn, t0, t1) {
	if (typeof sn !== 'number' || t1 - t0 > 15000) return;
	const o = Math.round(sn - (t0 + t1) / 2);
	if (Math.abs(o - offset) > 500) LS.set('st_offset', o);
	offset = o;
}
let unloading = false;
async function rpcRaw(fn, args, opt) {
	opt = opt || {};
	const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
	const timer = setTimeout(() => { if (ctl) ctl.abort(); }, opt.timeout || 25000);
	const t0 = Date.now();
	let res, text;
	try {
		res = await fetch(String(CFG.url).replace(/\/+$/, '') + '/rest/v1/rpc/' + fn, {
			method: 'POST', cache: 'no-store', credentials: 'omit', keepalive: !!opt.keepalive, signal: ctl ? ctl.signal : undefined,
			headers: { apikey: CFG.anonKey, Authorization: 'Bearer ' + CFG.anonKey, 'Content-Type': 'application/json' },
			body: JSON.stringify(args || {})
		});
		text = await res.text();
	} catch (e) { setNet(false); throw mkErr('NETWORK', 'network'); }
	finally { clearTimeout(timer); }
	let body = null;
	try { body = text ? JSON.parse(text) : null; } catch (e) { }
	setNet(true);
	if (!res.ok) {
		const m = body && typeof body.message === 'string' ? body.message : '';
		throw mkErr(/^[A-Z][A-Z_]{2,}$/.test(m) ? m : 'HTTP_' + res.status, m || 'HTTP ' + res.status);
	}
	if (body && typeof body === 'object') clock(body.server_now, t0, Date.now());
	return body;
}

function session() {
	const s = LS.get(K_SES, null);
	if (!s || !s.token || !s.counter) return null;
	if (s.expires_at && s.expires_at < nowMs()) return null;
	return s;
}
function isMgr() { const s = session(); return !!(s && s.counter.is_manager); }
function onSessionLost(tok) {
	const s = LS.get(K_SES, null);
	if (tok && s && s.token !== tok) return;
	LS.del(K_SES);
	if (location.hash.indexOf('#/login') !== 0) { toast('انتهت الجلسة — ادخل من جديد', 'warn'); go('#/login'); }
}
async function api(fn, args, opt) {
	const s = session();
	if (!s) { onSessionLost(); throw mkErr('SESSION_INVALID'); }
	try { return await rpcRaw(fn, Object.assign({ p_token: s.token }, args || {}), opt); }
	catch (e) { if (e.code === 'SESSION_INVALID') onSessionLost(s.token); throw e; }
}
const ERRS = { NETWORK: 'ما في إنترنت، جرّب كمان شوي', FORBIDDEN: 'هالشي للإدارة بس', NOT_FOUND: 'مو موجود', CLOSED: 'هالجرد مسكّر',
	INVALID_NAME: 'الاسم مو صحيح', NAME_TAKEN: 'الاسم موجود من قبل', HAS_ENTRIES: 'ما فينا نحذفه، في عليه إدخالات',
	NO_PRODUCT: 'المنتج مو موجود', NO_VARIANT: 'النوع مو موجود', BAD_QTY: 'رقم غلط', BAD_KEY: 'إدخال غلط', NO_COMPANY: 'الشركة مو موجودة',
	INVALID_ENTRIES: 'إدخالات غلط', TOO_MANY: 'إدخالات كتير', SESSION_INVALID: 'انتهت الجلسة' };
function errText(e) { const c = e && e.code ? e.code : e; return ERRS[c] || 'صار خطأ (' + c + ')'; }

// == UI primitives ==
const IC = {
	back: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	more: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="5" r="1.9" fill="currentColor"/><circle cx="12" cy="12" r="1.9" fill="currentColor"/><circle cx="12" cy="19" r="1.9" fill="currentColor"/></svg>',
	search: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4.2-4.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
	x: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
	bksp: '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M9 5h11a1 1 0 011 1v12a1 1 0 01-1 1H9l-6-7z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12.5 9.5l5 5m0-5l-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
};
function h(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function toast(msg, kind) {
	const box = document.getElementById('toasts');
	if (!box) return;
	const t = h('div', 'toast' + (kind ? ' toast-' + kind : ''));
	t.textContent = msg;
	box.appendChild(t);
	while (box.children.length > 3) box.removeChild(box.firstChild);
	setTimeout(() => { t.classList.add('out'); setTimeout(() => { t.remove(); }, 300); }, kind === 'err' ? 4500 : 2800);
}
// overlays: back button closes the top one (history entry per overlay)
const OVL = [];
let skipPop = 0;
window.addEventListener('popstate', () => {
	if (skipPop) { skipPop--; return; }
	const o = OVL.pop();
	if (o) o(true);
});
function overlay(node, onClose) {
	document.body.appendChild(node);
	document.body.classList.add('ovl');
	let done = false;
	function close(fromPop) {
		if (done) return;
		done = true;
		const i = OVL.indexOf(close);
		if (i >= 0) OVL.splice(i, 1);
		if (!fromPop && fromPop !== 'route' && i >= 0) { skipPop++; try { history.back(); } catch (e) { skipPop--; } }
		node.remove();
		if (!OVL.length) document.body.classList.remove('ovl');
		if (onClose) onClose();
	}
	OVL.push(close);
	try { history.pushState({ ovl: OVL.length }, ''); } catch (e) { }
	return close;
}
function closeOverlays() { while (OVL.length) OVL[OVL.length - 1]('route'); }
function dialog(inner, setup) {
	return new Promise(resolve => {
		const bd = h('div', 'dlg-bd', '<div class="dlg" role="dialog" aria-modal="true">' + inner + '</div>');
		let val = null;
		const close = overlay(bd, () => { document.removeEventListener('keydown', key, true); resolve(val); });
		function fin(v) { val = v; close(); }
		function key(e) { if (e.key === 'Escape') { e.preventDefault(); fin(null); } }
		document.addEventListener('keydown', key, true);
		bd.addEventListener('click', e => {
			if (e.target === bd) return fin(null);
			const b = e.target.closest('[data-d]');
			if (b) fin(b.getAttribute('data-d') === 'ok' ? setup.ok() : null);
		});
		setup.init(bd, fin);
	});
}
function confirmBox(msg, o) {
	o = o || {};
	return dialog('<p class="dlg-m">' + esc(msg) + '</p><div class="dlg-b"><button class="btn" data-d="no">إلغاء</button><button class="btn ' +
		(o.danger ? 'btn-danger-solid' : 'btn-primary') + '" data-d="ok">' + esc(o.okText || 'تمام') + '</button></div>',
	{ ok: () => true, init: bd => { bd.querySelector('[data-d=ok]').focus(); } })
		.then(v => v === true);
}
function promptBox(msg, o) {
	o = o || {};
	let inp;
	return dialog('<label class="dlg-m" for="dlg-i">' + esc(msg) + '</label><input id="dlg-i" class="dlg-i" autocomplete="off" value="' + esc(o.value || '') +
		'" placeholder="' + esc(o.placeholder || '') + '"' + (o.inputmode ? ' inputmode="' + esc(o.inputmode) + '"' : '') +
		'><div class="dlg-b"><button class="btn" data-d="no">إلغاء</button><button class="btn btn-primary" data-d="ok">' + esc(o.okText || 'تمام') + '</button></div>',
	{ ok: () => inp.value, init: (bd, fin) => {
		inp = bd.querySelector('input');
		inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); fin(inp.value); } });
		setTimeout(() => { inp.focus(); inp.select(); }, 30);
	} });
}
// full-screen image viewer: shows the small cached thumbnail at once, swaps to the big one when it arrives
function viewImage(i, label) {
	if (!i) return;
	const bd = h('div', 'iv', '<button class="iv-x" aria-label="سكّر">' + IC.x + '</button><img class="iv-img" alt="" src="' + esc(imageUrl(i)) + '">' +
		'<div class="iv-cap">' + esc(label || '') + '</div>');
	bd.setAttribute('role', 'dialog');
	bd.setAttribute('aria-modal', 'true');
	const img = bd.querySelector('.iv-img'), big = new Image();
	let triedRaw = false;
	big.onload = () => { img.src = big.src; bd.classList.add('ok'); };
	big.onerror = () => { if (!triedRaw) { triedRaw = true; big.src = imageRaw(i); } else bd.classList.add('ok'); };
	big.src = imageBig(i);
	const close = overlay(bd, () => { document.removeEventListener('keydown', key, true); big.onload = big.onerror = null; });
	function key(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
	document.addEventListener('keydown', key, true);
	bd.addEventListener('click', () => close());
}
function sheet(html, onClose) {
	const bd = h('div', 'bs-bd', '<div class="bs" role="dialog" aria-modal="true"><div class="bs-h"><span class="bs-grip"></span><button class="bs-x" aria-label="سكّر">' +
		IC.x + '</button></div><div class="bs-c">' + (html || '') + '</div></div>');
	const close = overlay(bd, () => { document.removeEventListener('keydown', key, true); if (onClose) onClose(); });
	function key(e) { if (e.key === 'Escape') { e.preventDefault(); close(); } }
	document.addEventListener('keydown', key, true);
	bd.addEventListener('click', e => { if (e.target === bd || e.target.closest('.bs-x')) close(); });
	return { el: bd.querySelector('.bs-c'), close: () => { close(); } };
}
function download(name, text, mime) {
	const url = URL.createObjectURL(new Blob([text], { type: mime || 'text/csv;charset=utf-8' }));
	const a = h('a');
	a.href = url; a.download = name; a.style.display = 'none';
	document.body.appendChild(a);
	a.click();
	setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 5000);
}
function topbar(o) {
	return '<header class="top"><div class="top-in">' + (o.back ? '<a class="top-i" href="' + o.back + '" aria-label="رجوع">' + IC.back + '</a>' : '<span class="top-sp"></span>') +
		'<div class="top-t"><b id="top-title">' + o.title + '</b>' + (o.sub ? '<small>' + o.sub + '</small>' : '') + '</div>' + (o.right || '') + '</div></header>';
}
function companyName(id) {
	if (id && CAT) for (let i = 0; i < CAT.companies.length; i++) if (CAT.companies[i].id === id) return CAT.companies[i].name;
	return NOCO;
}

// == router ==
const SCREENS = {};
let CUR = null, SEQ = 0;
function go(hash, n) {   // wait for an overlay's own history.back() to land first, or it would undo this navigation
	if (skipPop && (n || 0) < 15) { setTimeout(() => go(hash, (n || 0) + 1), 30); return; }
	skipPop = 0;
	if (location.hash === hash) route(); else location.hash = hash;
}
function redirect(hash) { try { history.replaceState(null, '', hash); } catch (e) { location.replace(hash); return; } route(); }
function route() {
	closeOverlays();
	if (CUR && CUR.unmount) { try { CUR.unmount(); } catch (e) { } }
	CUR = null;
	const seq = ++SEQ;
	const parts = (location.hash || '#/').replace(/^#\/?/, '').split('/').filter(Boolean).map(x => {
		try { return decodeURIComponent(x); } catch (e) { return x; }
	});
	const s = session();
	document.body.className = '';
	if (parts[0] === 'login') return s ? redirect('#/') : mountLogin(seq);
	if (!s) return redirect('#/login');
	if (parts[0] === 'st' && parts[1]) return mountSheet(parts[1], seq);
	if (parts[0] === 'm') return s.counter.is_manager ? mountManager(parts[1], parts.slice(2), seq) : redirect('#/');
	if (parts.length) return redirect('#/');
	mountList(seq);
}

let mgrP = null;
function loadManager() {
	if (mgrP) return mgrP;
	mgrP = new Promise((res, rej) => {
		const sc = document.createElement('script');
		sc.src = 'manager.js?v=' + encodeURIComponent(APP_VERSION);
		sc.onload = () => { res(); };
		sc.onerror = () => { mgrP = null; sc.remove(); rej(mkErr('NETWORK')); };
		document.head.appendChild(sc);
	});
	return mgrP;
}
async function mountManager(name, params, seq) {
	const wide = name === 'stats' || name === 'person' || name === 'diff';
	app.innerHTML = '<div class="scr' + (wide ? ' wide' : '') + '">' + topbar({ back: '#/', title: 'الإدارة' }) +
		'<main class="page" id="mc"><div class="empty">عم يحمّل…</div></main></div>';
	const mc = document.getElementById('mc');
	try { await loadManager(); } catch (e) {
		if (seq !== SEQ) return;
		mc.innerHTML = '<div class="empty"><p>ما قدرنا نحمّل صفحة الإدارة — تأكد من النت</p><button class="btn btn-primary" id="mc-r">جرّب كمان مرة</button></div>';
		document.getElementById('mc-r').onclick = route;
		return;
	}
	if (seq !== SEQ) return;
	const scr = SCREENS[name];
	if (!scr) { mc.innerHTML = '<div class="empty">الصفحة مو موجودة</div>'; return; }
	let title = '';
	try { title = scr.title ? scr.title(params) : ''; } catch (e) { }
	document.getElementById('top-title').textContent = title || 'الإدارة';
	document.title = (title || 'الإدارة') + ' · جرد متجري';
	mc.innerHTML = '';
	onSyncHook = null;
	CUR = { unmount: () => { if (scr.unmount) scr.unmount(); } };
	try { await scr.render(mc, params); } catch (e) {
		if (seq === SEQ && e && e.code !== 'SESSION_INVALID') mc.innerHTML = '<div class="empty">' + esc(errText(e)) + '</div>';
	}
}

// == sync engine (§3.4) ==
const INFL = new Set(), WAIT = new Set(), SAVED = new Map();
let flushP = null, flushAgain = false, flushT = 0, retryT = 0, backoff = 0, SHEET = null, onSyncHook = null;
function newKey() {
	try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* insecure context */ }
	const a = new Uint8Array(16);
	crypto.getRandomValues(a);
	return Array.prototype.map.call(a, b => (b < 16 ? '0' : '') + b.toString(16)).join('');
}
function pruneStates(keep) {
	const ids = LS.get(K_STATES, []);
	ids.forEach(id => { if (id !== keep) LS.del('st_state_' + id); });
	LS.set(K_STATES, keep ? [keep] : []);
}
function queue(entry) {
	let r = OB.add([entry]);
	if (!r.ok) { pruneStates(entry.s); r = OB.update(l => l); }
	if (!r.ok) toast('ذاكرة المتصفح ممتلئة — لا تسكّر الصفحة قبل ما ينبعت العدّ', 'err');
	scheduleFlush(300);
}
function scheduleFlush(ms) { clearTimeout(flushT); flushT = setTimeout(flush, ms); }
function scheduleRetry() {
	backoff = backoff ? Math.min(60000, backoff * 2) : 2000;
	clearTimeout(retryT);
	retryT = setTimeout(flush, backoff);
}
function flush() {
	if (flushP) { flushAgain = true; return flushP; }
	const run = () => doFlush();
	const L = navigator.locks;
	flushP = (L && L.request ? L.request('st-flush', run) : run()).catch(() => { /* kept for retry */ }).then(() => {
		flushP = null;
		if (flushAgain) { flushAgain = false; scheduleFlush(50); }
	});
	return flushP;
}
async function doFlush() {
	for (let guard = 0; guard < 40; guard++) {
		const list = OB.read();
		const pend = list.filter(e => e.st === 'pending' && !WAIT.has(e.tk) && !INFL.has(e.k));
		if (!pend.length) break;
		const g = pend[0];
		const batch = pend.filter(e => e.tk === g.tk && e.s === g.s).slice(0, 100);
		batch.forEach(e => { INFL.add(e.k); });
		syncUI();
		let res;
		try {
			res = await rpcRaw('stocktake_submit', { p_token: g.tk, p_stocktake_id: g.s, p_entries: batch.map(e => {
				const o = { k: e.k, p: e.p, v: e.v || null, q: e.q, t: e.t };
				if (e.e) o.e = e.e;
				return o;
			}) }, { keepalive: unloading });
		} catch (err) {
			batch.forEach(e => { INFL.delete(e.k); });
			const c = err.code, s = session();
			if (c === 'SESSION_INVALID') {
				if (s && s.token === g.tk) { onSessionLost(g.tk); syncUI(); return; }
				if (s && s.counter.id === g.cid) {   // same person logged in again → re-tag with the current token and retry
					OB.update(l => { return l.map(e => e.tk === g.tk && e.cid === g.cid ? Object.assign({}, e, { tk: s.token }) : e); });
					continue;
				}
				WAIT.add(g.tk); syncUI(); continue;
			}
			if (c === 'CLOSED' || c === 'NOT_FOUND' || c === 'INVALID_ENTRIES' || c === 'TOO_MANY') {
				const keys = c === 'CLOSED' || c === 'NOT_FOUND'
					? list.filter(e => e.st === 'pending' && e.tk === g.tk && e.s === g.s).map(e => e.k)
					: batch.map(e => e.k);
				OB.patch(keys, { st: 'rejected', reason: c });
				toast(c === 'CLOSED' ? 'الجرد انسكّر — في إدخالات ما انقبلت' : c === 'NOT_FOUND' ? 'الجرد انحذف — في إدخالات ما انقبلت' : errText(c), 'err');
				syncUI(); continue;
			}
			scheduleRetry(); syncUI(); return;    // offline / 5xx / timeout: keep everything, back off
		}
		batch.forEach(e => { INFL.delete(e.k); });
		backoff = 0;
		const done = new Set((res.accepted || []).concat(res.duplicate || []));
		const rej = {};
		(res.rejected || []).forEach(r => { rej[r.k] = r.reason || 'REJECTED'; });
		OB.update(l => {
			return l.filter(e => !done.has(e.k)).map(e => {
				return rej[e.k] ? Object.assign({}, e, { st: 'rejected', reason: rej[e.k] }) : e;
			});
		});
		batch.forEach(e => { if (done.has(e.k)) SAVED.set(keyOf(e.p, e.v), Date.now()); });
		if (SHEET && SHEET.id === g.s) SHEET.applyRows(res.rows || [], false);
		syncUI();
		if (!done.size && !Object.keys(rej).length) { scheduleRetry(); return; }
	}
}
// outbox summary for indicators
function obStats(sid) {
	const l = OB.read(), me = session(), r = { pending: 0, here: 0, rejected: 0, rejHere: 0, wait: {} };
	l.forEach(e => {
		if (e.st === 'rejected') { r.rejected++; if (e.s === sid) r.rejHere++; return; }
		r.pending++;
		if (e.s === sid) r.here++;
		if (WAIT.has(e.tk) && !(me && me.counter.id === e.cid)) r.wait[e.cn || '؟'] = (r.wait[e.cn || '؟'] || 0) + 1;
	});
	return r;
}
function waitText(w) {
	return Object.keys(w).map(n => 'في ' + w[n] + ' إدخالات بانتظار دخول ' + n).join(' · ');
}
function syncUI() { if (onSyncHook) { try { onSyncHook(); } catch (e) { } } }
function syncBadge(st) {
	if (!NET) return { cls: 'sy-off', txt: st.here ? 'ما في نت — رح ينبعت لحالو' : 'ما في نت' };
	if (st.here) return { cls: 'sy-pend', txt: '⟳ ' + st.here + ' بانتظار الإرسال' };
	return { cls: 'sy-ok', txt: '✓ محفوظ' };
}
function retagFor(s) {
	OB.update(l => {
		return l.map(e => { if (e.cid === s.counter.id && e.tk !== s.token) { WAIT.delete(e.tk); return Object.assign({}, e, { tk: s.token }); } return e; });
	});
}
function switchUser() {
	const s = session();
	if (s) {
		const mine = OB.read().some(e => e.tk === s.token && e.st === 'pending');
		if (!mine) rpcRaw('stocktake_logout', { p_token: s.token }).catch(() => { });
	}
	LS.del(K_SES);
	go('#/login');
}
function rejectedSheet(sid) {
	const REASON = Object.assign({}, ERRS, { CLOSED: 'الجرد مسكّر', NOT_FOUND: 'الجرد انحذف' });
	const list = OB.read().filter(e => e.st === 'rejected' && (!sid || e.s === sid));
	const sh = sheet('<h3 class="bs-t">إدخالات ما انقبلت (' + list.length + ')</h3><div class="list">' + (list.map(e => {
		return '<div class="list-item"><div style="flex:1"><b>' + esc(e.name) + '</b><div class="muted">' + esc(e.q == null ? 'مسح' : fmtNum(e.q)) + ' · ' + esc(e.cn) + ' · ' +
			fmtDateTime(e.t) + '</div></div><span class="chip chip-danger">' + esc(REASON[e.reason] || e.reason) + '</span></div>';
	}).join('') || '<div class="empty">ما في شي</div>') + '</div><div class="row-between" style="margin-top:12px"><button class="btn btn-primary" data-a="retry">أعد المحاولة</button>' +
		'<button class="btn btn-danger" data-a="drop">امسحهم من القائمة</button></div>');
	sh.el.addEventListener('click', async ev => {
		const b = ev.target.closest('[data-a]');
		if (!b) return;
		const keys = list.map(e => e.k);
		if (b.getAttribute('data-a') === 'retry') { OB.patch(keys, { st: 'pending', reason: null }); sh.close(); syncUI(); flush(); return; }
		if (await confirmBox('رح تنمسح هالإدخالات نهائياً من هالجهاز. متأكد؟', { okText: 'امسح', danger: true })) {
			OB.remove(keys); sh.close(); syncUI();
		}
	});
}
function bannersHtml(st, sid) {
	let b = '';
	const w = waitText(st.wait);
	if (w) b += '<div class="note note-warn">' + esc(w) + '</div>';
	const n = sid ? st.rejHere : st.rejected;
	if (n) b += '<button class="note note-err" data-a="rej">⚠︎ ' + n + ' إدخال ما انقبل — اضغط لتشوف السبب</button>';
	return b;
}

// == catalog (blind; cached, etag-refreshed) ==
let catP = null, catAt = 0;
function refreshCatalog(full) {
	if (catP) return full ? catP.catch(() => { }).then(() => refreshCatalog(true)) : catP;
	catP = api('stocktake_catalog', { p_etag: full || !CAT ? null : CAT.etag }, { timeout: 60000 }).then(r => {
		catAt = Date.now();
		if (r && !r.unchanged && Array.isArray(r.items)) {
			CAT = { etag: r.etag, companies: r.companies || [], items: r.items };
			if (!LS.set(K_CAT, { etag: r.etag, data: CAT })) { pruneStates(SHEET && SHEET.id); LS.set(K_CAT, { etag: r.etag, data: CAT }); }
			if (SHEET) SHEET.onCatalog(); else if (CUR && CUR.onCatalog) CUR.onCatalog();
		}
	}).finally(() => { catP = null; });
	return catP;
}
function loadCatalogCache() {
	if (!CAT) { const c = LS.get(K_CAT, null); if (c && c.data && Array.isArray(c.data.items)) CAT = c.data; }
	return CAT;
}

// == screen 1: login «أدخل الرمز تبعك» — code only: NO names before login, the server finds the person from the code (SPEC §1) ==
function waitTxt(sec) {
	const m = Math.max(1, Math.ceil((sec || 60) / 60)), hr = Math.ceil(m / 60);
	return m >= 120 ? hr + (hr <= 10 ? ' ساعات' : ' ساعة') : m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتين' : m + (m <= 10 ? ' دقايق' : ' دقيقة');
}
function mountLogin(seq) {
	document.title = 'جرد متجري';
	const pend = obStats(null).pending;
	app.innerHTML = '<div class="scr lg"><header class="lg-hd"><div class="lg-logo"><img src="icon.svg" alt="" width="40" height="40"><div><b>جرد متجري</b><small>جرد المحل بالعدّ</small></div></div></header>' +
		'<main class="page" id="lg"><section class="card lg-card"><h1 class="lg-q">أدخل الرمز تبعك</h1><div class="dots" role="img" aria-label="خانات الرمز"></div>' +
		'<p class="pin-m" role="status" aria-live="polite">&nbsp;</p><div class="kp">' + ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map(k => {
			return k === '' ? '<span></span>' : k === 'del' ? '<button type="button" class="kp-k kp-s" data-k="del" aria-label="امسح">' + IC.bksp + '</button>' :
				'<button type="button" class="kp-k" data-k="' + k + '">' + k + '</button>';
		}).join('') + '</div><p class="muted lg-n">كل موظف إلو رمز خاص — اطلبه من الإدارة</p>' +
		(pend ? '<p class="muted lg-p">في ' + pend + ' إدخالات محفوظة على هالجهاز بانتظار الإرسال</p>' : '') + '</section><p class="muted ls-v">نسخة ' + APP_VERSION + '</p></main></div>';
	const root = document.getElementById('lg');
	let pin = '', busy = false;
	function dots(msg, cls) {
		const d = root.querySelector('.dots');
		d.innerHTML = [0, 1, 2, 3, 4, 5].map(i => '<i' + (i < pin.length ? ' class="on"' : '') + '></i>').join('');
		if (msg != null) { const m = root.querySelector('.pin-m'); m.textContent = msg; m.className = 'pin-m ' + (cls || ''); }
	}
	function setBusy(v) { busy = v; root.querySelector('.kp').classList.toggle('busy', v); }
	async function submit() {
		const code = pin;
		setBusy(true);
		dots('عم نتحقق…', '');
		let r, err;
		try { r = await rpcRaw('stocktake_login_code', { p_pin: code, p_device: String(navigator.userAgent || '').slice(0, 120) }); }
		catch (e) { err = e; }
		if (seq !== SEQ) return;
		if (r && r.ok && r.token && r.counter) {
			LS.set(K_SES, { token: r.token, expires_at: r.expires_at, counter: r.counter });
			retagFor({ token: r.token, counter: r.counter });
			flush();
			toast('أهلاً ' + r.counter.name, 'ok');
			go('#/');
			return;
		}
		pin = '';
		setBusy(false);
		const e = r && r.error, n = r && r.remaining;
		let msg;
		if (err) msg = err.code === 'NETWORK' ? 'ما في إنترنت — جرّب كمان شوي' : errText(err);
		else if (e === 'BAD_PIN') msg = 'الرمز غلط' + (n > 2 ? ' — باقي ' + n + ' محاولات' : n === 2 ? ' — باقي محاولتين' : n === 1 ? ' — باقي محاولة وحدة' : n === 0 ? ' — خلصت المحاولات' : '');
		else if (e === 'LOCKED') msg = 'محاولات كتير من هالجهاز/الشبكة — جرّب بعد ' + waitTxt(r.retry_after);
		else if (e === 'RATE_LIMITED') msg = 'محاولات كتير، استنى ' + (r.retry_after ? waitTxt(r.retry_after) : 'شوي') + ' وجرّب';
		else msg = 'صار خطأ، جرّب كمان مرة';
		dots(msg, 'err');
		if (e === 'BAD_PIN') { const d = root.querySelector('.dots'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); }
	}
	function press(k) {
		if (busy) return;
		if (k === 'del') { pin = pin.slice(0, -1); return dots('\u00a0', ''); }
		if (pin.length >= 6) return;
		pin += k;
		dots('\u00a0', '');
		if (pin.length === 6) submit();
	}
	root.addEventListener('click', e => {
		const b = e.target.closest('button');
		if (b && b.hasAttribute('data-k')) press(b.getAttribute('data-k'));
	});
	function key(e) {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const d = digits(e.key || '');
		if (/^[0-9]$/.test(d)) { e.preventDefault(); press(d); }
		else if (e.key === 'Backspace') { e.preventDefault(); press('del'); }
		else if (e.key === 'Escape' && !busy) { pin = ''; dots('\u00a0', ''); }
	}
	document.addEventListener('keydown', key);
	CUR = { unmount: () => { pin = ''; document.removeEventListener('keydown', key); } };
	dots(NET && navigator.onLine !== false ? null : 'ما في إنترنت', 'err');
}

// == screen 2: stocktakes list ==
function mountList(seq) {
	const s = session(), mgr = s.counter.is_manager;
	document.title = 'جرد متجري';
	app.innerHTML = '<div class="scr">' + topbar({ title: 'الجرد', sub: esc(s.counter.name) + (mgr ? ' · الإدارة' : ''),
		right: '<button class="top-btn" data-a="switch">تبديل المستخدم</button>' }) + '<main class="page stack" id="ls"><div id="ls-b"></div>' +
		(mgr ? '<section class="card mg"><div class="row-between"><b>الإدارة</b><button class="btn btn-primary btn-sm" data-a="new">+ بدء جرد جديد</button></div>' +
			'<div class="mg-l"><button class="btn btn-sm" data-m="stats">الإحصائيات</button><button class="btn btn-sm" data-m="diff">الفروقات</button>' +
			'<a class="btn btn-sm" href="#/m/companies">الشركات</a><a class="btn btn-sm" href="#/m/people">الموظفين والرموز</a></div></section>' : '') +
		'<div id="ls-c" class="stack"></div><p class="muted ls-v">نسخة ' + APP_VERSION + '</p></main></div>';
	const root = app.querySelector('.scr'), box = document.getElementById('ls-c');
	let note = '';
	function card(t) {
		const total = CAT ? CAT.items.length : 0, pct = total ? Math.min(100, Math.floor(100 * t.items_counted / total)) : 0, open = t.status === 'open';
		return '<article class="card stc" data-id="' + esc(t.id) + '"><div class="row-between"><h2 class="stc-n">' + esc(t.name) + '</h2><span class="chip ' +
			(open ? 'chip-ok">مفتوح' : 'chip-muted">مغلق') + '</span></div>' + (t.note ? '<p class="muted stc-note">' + esc(t.note) + '</p>' : '') +
			'<div class="muted">بدأ: ' + fmtDate(t.created_at) + ' ' + fmtTime(t.created_at) + (t.created_by_name ? ' · ' + esc(t.created_by_name) : '') + '</div>' +
			'<div class="stc-p"><div class="bar"><i style="width:' + pct + '%"></i></div><span>انعدّ <b>' + fmtNum(t.items_counted) + '</b> من ' + (total ? fmtNum(total) : '—') + '</span></div>' +
			'<div class="row-between"><span class="muted">' + (t.counters ? t.counters + (t.counters > 1 ? ' أشخاص' : ' شخص') + ' · ' : '') +
			(t.last_entry_at ? 'آخر إدخال ' + fmtRel(t.last_entry_at) : 'لسا ما في إدخالات') + '</span><span class="stc-go">افتح ›</span></div>' +
			(mgr ? '<div class="stc-a"><a class="btn btn-sm" href="#/m/stats/' + esc(t.id) + '">الإحصائيات</a><a class="btn btn-sm" href="#/m/diff/' + esc(t.id) + '">الفروقات</a>' +
				'<button class="btn btn-sm" data-a="' + (open ? 'close' : 'open') + '">' + (open ? 'إغلاق' : 'إعادة فتح') + '</button>' +
				(t.entries ? '' : '<button class="btn btn-sm btn-danger" data-a="del">حذف</button>') + '</div>' : '') + '</article>';
	}
	function render() {
		if (seq !== SEQ) return;
		const st = obStats(null);
		document.getElementById('ls-b').innerHTML = (note ? '<div class="note note-warn">' + esc(note) + '</div>' : '') +
			(st.pending ? '<div class="note">في ' + st.pending + ' إدخالات بانتظار الإرسال' + (NET ? '' : ' — ما في نت، رح ينبعتوا لحالن') + '</div>' : '') + bannersHtml(st);
		box.innerHTML = LIST == null ? '<div class="empty">عم يحمّل…</div>' : LIST.length ? LIST.map(card).join('') :
			'<div class="empty card">' + (mgr ? 'ما في جرد لسا — اضغط «بدء جرد جديد»' : 'ما في جرد لسا — استنى الإدارة تبدأ جرد') + '</div>';
	}
	function load() {
		return api('stocktake_list').then(r => {
			LIST = r.stocktakes || [];
			LS.set(K_LIST, LIST);
			note = '';
			render();
		}).catch(e => {
			if (e.code === 'SESSION_INVALID') return;
			note = e.code !== 'NETWORK' ? errText(e) : LIST ? 'ما في إنترنت — عم نعرض آخر نسخة محفوظة' : 'ما في إنترنت';
			render();
		});
	}
	function pickId() { const o = (LIST || []).filter(t => t.status === 'open')[0] || (LIST || [])[0]; return o && o.id; }
	root.addEventListener('click', async e => {
		const a = e.target.closest('[data-a],[data-m]'), cardEl = e.target.closest('.stc');
		if (a && a.hasAttribute('data-m')) {
			const id = pickId();
			if (!id) return toast('ما في جرد لسا', 'warn');
			return go('#/m/' + a.getAttribute('data-m') + '/' + id);
		}
		if (!a) { if (cardEl && !e.target.closest('a,button')) go('#/st/' + cardEl.getAttribute('data-id')); return; }
		const act = a.getAttribute('data-a'), id = cardEl && cardEl.getAttribute('data-id');
		const t = id && (LIST || []).filter(x => x.id === id)[0];
		try {
			if (act === 'switch') return switchUser();
			if (act === 'rej') return rejectedSheet(null);
			if (act === 'new') {
				const o = parts(nowMs());
				const name = await promptBox('اسم الجرد الجديد', { value: 'جرد ' + o.day + '/' + o.month + '/' + o.year, okText: 'ابدأ' });
				if (name == null) return;
				if (!name.trim()) return toast('اكتب اسم للجرد', 'warn');
				const r = await api('stocktake_create', { p_name: name.trim(), p_note: null });
				toast('بلّشنا جرد جديد', 'ok');
				return go('#/st/' + r.id);
			}
			if (!t) return;
			if (act === 'close' || act === 'open') {
				if (!(await confirmBox(act === 'close' ? 'تسكير «' + t.name + '»؟ ما حدا رح يقدر يعدّ فيه بعدها.' : 'إعادة فتح «' + t.name + '»؟', { okText: act === 'close' ? 'سكّر' : 'افتح' }))) return;
				await api('stocktake_set_status', { p_stocktake_id: id, p_status: act === 'close' ? 'closed' : 'open' });
				toast('تم الحفظ', 'ok');
			} else if (act === 'del') {
				if (!(await confirmBox('حذف «' + t.name + '» نهائياً؟', { okText: 'احذف', danger: true }))) return;
				await api('stocktake_delete', { p_stocktake_id: id });
				if (LS.get(K_LAST, null) === id) LS.del(K_LAST);
				toast('انحذف', 'ok');
			}
			load();
		} catch (err) { if (err.code !== 'SESSION_INVALID') toast(errText(err), 'err'); }
	});
	onSyncHook = render;
	CUR = { unmount: () => { onSyncHook = null; }, onCatalog: render, reload: load };
	loadCatalogCache();
	render();
	load().then(() => { if (seq === SEQ && (!CAT || Date.now() - catAt > 60000)) refreshCatalog().catch(() => { }); });
}

// == screen 3: count sheet ==
// V113: «xb» = الأكواد الإضافية للصنف (تغليف تاني لنفس المنتج) — المسح/البحث بيلاقيه بأي واحد منهن.
// كتالوج قبل V113 ما فيه المفتاح ⇒ مصفوفة فاضية والبحث متل قبل حرفياً.
function extraCodes(it) {
	return Array.isArray(it && it.xb) ? it.xb.filter(c => typeof c === 'string' && c) : [];
}
let IDX = null;
function indexCatalog() {
	if (IDX && IDX.cat === CAT) return IDX;
	const cn = {};
	CAT.companies.forEach(c => { cn[c.id] = c.name; });
	const keyIdx = new Map(), hay = new Array(CAT.items.length);
	CAT.items.forEach((it, i) => {
		keyIdx.set(keyOf(it.p, it.v), i);
		const xb = extraCodes(it);
		hay[i] = ' ' + norm([it.n, it.vn, it.s ? cn[it.s] : ''].join(' ')) + ' ' + (it.b || '') + (xb.length ? ' ' + xb.join(' ') : '');
	});
	IDX = { cat: CAT, keyIdx: keyIdx, hay: hay };
	return IDX;
}
function mountSheet(id, seq) {
	const me = session().counter, mgr = me.is_manager;
	LS.set(K_LAST, id);
	const meta = (LIST || []).filter(t => t.id === id)[0] || null, cache = LS.get('st_state_' + id, null);
	const S = { id: id, rows: new Map(), pend: new Map(), rej: new Map(), counters: [], status: meta ? meta.status : (cache && cache.status) || 'open',
		name: meta ? meta.name : (cache && cache.name) || 'الجرد', created: meta ? meta.created_at : cache && cache.created, lastNow: 0, focus: -1, focusVal: '',
		filter: 'all', q: '', sig: [], vis: null, order: [], pos: null, secs: [], secOf: null, polling: false, busy: false, re: false, timer: 0, saveT: 0 };
	let ITEMS = [];
	const dead = () => seq !== SEQ;
	document.title = S.name + ' · جرد متجري';
	app.innerHTML = '<div class="scr sheet" id="sh">' + topbar({ back: '#/', title: '<span id="sh-n"></span>', sub: '<span id="sh-sub"></span>',
		right: '<button class="sy" id="sh-sy" aria-live="polite"></button><button class="top-i" data-a="menu" aria-label="القائمة">' + IC.more + '</button>' }) +
		'<div class="tb" id="sh-tb"><div class="tb-in"><label class="srch">' + IC.search + '<input id="sh-q" type="search" placeholder="دوّر باسم أو باركود أو شركة" autocomplete="off" enterkeyhint="search" aria-label="بحث">' +
		'<button class="srch-x" data-a="clr" aria-label="امسح البحث" hidden>' + IC.x + '</button></label><select id="sh-j" class="jmp" aria-label="انتقل لقسم"></select><div class="fr"><div class="seg" id="sh-f"><button data-f="all" aria-pressed="true">الكل</button><button data-f="todo" aria-pressed="false">لسا ما انعدّ</button>' +
		'<button data-f="done" aria-pressed="false">انعدّ</button></div><button class="btn btn-sm" data-a="sort" id="sh-so"></button></div></div></div>' +
		'<div class="sh-info"><div id="sh-b"></div><div class="prog"><div class="bar"><i id="sh-pb" style="width:0"></i></div><div class="prog-t"><span id="sh-p"></span><span id="sh-pr" class="pres"></span></div></div></div>' +
		'<main class="rows" id="sh-l"><div class="empty">عم يحمّل…</div></main></div>';
	const root = document.getElementById('sh'), list = document.getElementById('sh-l'), jump = document.getElementById('sh-j'), qIn = document.getElementById('sh-q');
	const $id = x => document.getElementById(x);
	function header() {
		$id('sh-n').textContent = S.name;
		let sub = '';
		if (S.created) { const o = parts(S.created); sub = o.weekday + ' ' + o.day + '/' + o.month + ' · '; }
		$id('sh-sub').textContent = sub + me.name;
		$id('sh-so').textContent = 'حسب القسم';
		$id('sh-so').setAttribute('aria-pressed', PREF.sort === 'category' ? 'true' : 'false');
		jump.setAttribute('aria-label', PREF.sort === 'category' ? 'انتقل لقسم' : 'انتقل لشركة');
	}
	function measure() {
		const b = root.querySelector('.top').offsetHeight, t = $id('sh-tb').offsetHeight;
		root.style.setProperty('--bar', b + 'px');
		root.style.setProperty('--tbh', t + 'px');
		S.barH = b; S.tbH = t;
	}
	function cur(k) { const p = S.pend.get(k), r = S.rows.get(k); return newer(p, r) ? p : r; }
	function kI(i) { return keyOf(ITEMS[i].p, ITEMS[i].v); }
	function tfmt(t) { return nowMs() - t < 18 * 3600000 ? fmtTime(t) : fmtDateTime(t); }
	function metaHtml(i, c) {
		const it = ITEMS[i];
		let m = c && c.q != null ? '<span class="cv">' + fmtNum(c.q) + ' — ' + esc(c.by) + ' · ' + tfmt(c.t) + '</span>'
			: '<span class="cv nc">لسا ما انعدّ' + (c ? ' · مسحه ' + esc(c.by) + ' ' + tfmt(c.t) : '') + '</span>';
		if (it.k) m += '<span class="hk">الكرتونة = ' + it.k + '</span>';
		if (it.h) m += '<span class="tg">مخفي</span>';
		return m;
	}
	function iconCls(k, c) {
		const p = S.pend.get(k), rj = S.rej.get(k);
		if (p) return INFL.has(p.k) ? ' s-send' : ' s-q';
		if (rj && (!c || rj.t >= c.t)) return ' s-rej';
		const sv = SAVED.get(k);
		return sv && Date.now() - sv < 2500 ? ' s-ok' : '';
	}
	function sigOf(k, c) { return (c ? c.q + '|' + c.t + '|' + c.by : '') + iconCls(k, c); }
	function rowHtml(i) {
		const it = ITEMS[i], k = kI(i), c = cur(k), done = c && c.q != null;
		S.sig[i] = sigOf(k, c);
		if (isOpenItem(it)) {
			return '<div class="r oq" id="r' + i + '">' +
				(PREF.img ? (it.i ? '<img class="th" src="' + esc(imageUrl(it.i)) + '" loading="lazy" decoding="async" alt="">' : '<span class="th"></span>') : '') +
				'<div class="nm"><div class="n"><b>' + esc(it.n || NONAME) + '</b>' + (it.vn ? ' <span class="vn">' + esc(it.vn) + '</span>' : '') + '</div><div class="mt"><span class="oqt">كمية مفتوحة — ما بتنعد</span>' +
				(it.h ? '<span class="tg">مخفي</span>' : '') + '</div></div><div class="qv"><span class="oqb">∞</span></div><i class="si"></i></div>';
		}
		return '<div class="r' + (done ? ' dn' : '') + '" id="r' + i + '">' +
			(PREF.img ? (it.i ? '<img class="th" src="' + esc(imageUrl(it.i)) + '" loading="lazy" decoding="async" alt="">' : '<span class="th"></span>') : '') +
			'<div class="nm"><div class="n"><b>' + esc(it.n || NONAME) + '</b>' + (it.vn ? ' <span class="vn">' + esc(it.vn) + '</span>' : '') + '</div><div class="mt">' + metaHtml(i, c) +
			'</div></div><div class="qv"><input class="q" data-i="' + i + '" value="' + (done ? c.q : '') + '" inputmode="decimal" enterkeyhint="next" autocomplete="off" spellcheck="false" aria-label="' +
			esc(itemLabel(it)) + '"' + (S.status === 'closed' ? ' readonly' : '') + '><span class="pv"></span></div><i class="si' + iconCls(k, c) + '"></i></div>';
	}
	function note(row, txt) {
		let n = row.querySelector('.nt');
		if (!txt) { if (n) n.remove(); return; }
		if (!n) { n = h('div', 'nt'); row.querySelector('.nm').appendChild(n); }
		n.textContent = txt;
	}
	function patchRow(i) {
		if (isOpenItem(ITEMS[i])) return;   // V110: سطر «كمية مفتوحة» بلا خانة
		const k = kI(i), c = cur(k), sig = sigOf(k, c);
		if (S.sig[i] === sig) return;
		S.sig[i] = sig;
		const row = $id('r' + i);
		if (!row) return;
		row.classList.toggle('dn', !!(c && c.q != null));
		row.querySelector('.mt').innerHTML = metaHtml(i, c);
		row.querySelector('.si').className = 'si' + iconCls(k, c);
		const inp = row.querySelector('.q'), v = c && c.q != null ? String(c.q) : '';
		if (S.focus === i) {
			if (c && !c.pend && c.cid !== me.id && inp.value !== v) note(row, c.q == null ? c.by + ' مسح العدّ هلق' : c.by + ' كتب ' + fmtNum(c.q) + ' هلق');
		} else {
			inp.value = v; inp.classList.remove('bad'); inp.nextElementSibling.textContent = ''; note(row, '');
		}
	}
	function renderList() {
		ITEMS = CAT.items;
		indexCatalog();
		const secs = S.secs = buildSections(ITEMS, CAT.companies, PREF.sort);
		S.secOf = new Int32Array(ITEMS.length); S.pos = new Int32Array(ITEMS.length); S.vis = new Uint8Array(ITEMS.length).fill(1);
		S.order = []; S.sig = new Array(ITEMS.length);
		const out = [];
		secs.forEach((sec, si) => {
			out.push('<section class="sec" id="s' + si + '"><div class="sh"><span class="sh-t">' + esc(sec.title) + '</span><span class="sh-p" id="p' + si + '"></span><span class="sh-c" id="c' + si + '"></span></div>');
			sec.groups.forEach((g, gi) => {
				if (g.title != null) out.push('<div class="ssh" id="g' + si + '_' + gi + '">' + esc(g.title) + '</div>');
				g.rows.forEach(i => { S.secOf[i] = si; S.pos[i] = S.order.length; S.order.push(i); out.push(rowHtml(i)); });
			});
			out.push('</section>');
		});
		out.push('<div class="empty" id="sh-none" hidden>ما في نتائج</div>');
		list.innerHTML = out.join('');
		applyFilter(); updateCounts(); presence();
	}
	function applyFilter() {
		if (!S.vis) return;
		const toks = norm(S.q).split(' ').filter(Boolean), f = S.filter, hay = IDX.hay;
		let shown = 0;
		S.secs.forEach((sec, si) => {
			let any = 0;
			sec.groups.forEach((g, gi) => {
				let ga = 0;
				g.rows.forEach(i => {
					let ok = true;
					for (let t = 0; t < toks.length && ok; t++) ok = hay[i].indexOf(toks[t]) >= 0;
					if (ok && f !== 'all') { if (isOpenItem(ITEMS[i])) ok = false; else { const c = cur(kI(i)), d = !!(c && c.q != null); ok = f === 'done' ? d : !d; } }
					if (!!S.vis[i] !== ok) { S.vis[i] = ok ? 1 : 0; const r = $id('r' + i); if (r) r.classList.toggle('x', !ok); }
					if (ok) ga++;
				});
				if (g.title != null) { const ge = $id('g' + si + '_' + gi); if (ge) ge.classList.toggle('x', !ga); }
				any += ga;
			});
			const se = $id('s' + si);
			if (se) se.classList.toggle('x', !any);
			shown += any;
		});
		const none = $id('sh-none');
		if (none) none.hidden = !!shown;
	}
	let cntQ = false, jumpDirty = false;
	function updateCounts() {
		if (cntQ) return;
		cntQ = true;
		rafSoon(() => {
			cntQ = false;
			if (dead() || !S.vis) return;
			let tot = 0, dn = 0;
			const opts = ['<option value="">' + (PREF.sort === 'category' ? 'انتقل لقسم…' : 'انتقل لشركة…') + '</option>'];
			S.secs.forEach((sec, si) => {
				let d = 0, n = 0;
				// V110: المفتوح ما بينعد ⇒ برّا «انعدّ N من M»
				sec.rows.forEach(i => { if (isOpenItem(ITEMS[i])) return; n++; const c = cur(kI(i)); if (c && c.q != null) d++; });
				tot += n; dn += d;
				const el = $id('c' + si);
				if (el) { el.textContent = d + '/' + n; el.classList.toggle('full', d === n); }
				opts.push('<option value="' + si + '">' + esc(sec.title) + ' (' + d + '/' + n + ')</option>');
			});
			if (document.activeElement !== jump) { jump.innerHTML = opts.join(''); jumpDirty = false; } else jumpDirty = true;
			const pct = tot ? Math.floor(100 * dn / tot) : 0;
			$id('sh-p').textContent = 'انعدّ ' + fmtNum(dn) + ' من ' + fmtNum(tot) + ' · ' + pct + '%';
			$id('sh-pb').style.width = pct + '%';
		});
	}
	function presence() {
		const lim = nowMs() - 600000;
		const names = S.counters.filter(c => c.cid !== me.id && c.last > lim).map(c => c.by);
		$id('sh-pr').textContent = names.length ? 'عم يعدّوا هلق: ' + names.join('، ') : '';
		if (!S.vis) return;
		const per = {};
		S.rows.forEach((r, k) => {
			if (r.cid === me.id || r.t <= lim) return;
			const i = IDX.keyIdx.get(k);
			if (i != null) (per[S.secOf[i]] || (per[S.secOf[i]] = {}))[r.by] = 1;
		});
		S.secs.forEach((sec, si) => {
			const el = $id('p' + si), n = per[si] ? Object.keys(per[si]) : [];
			const t = !n.length ? '' : n.length === 1 ? n[0] + ' عم يعدّ هون' : n.join(' و') + ' عم يعدّوا هون';
			if (el && el.textContent !== t) el.textContent = t;
		});
	}
	function banners() {
		const st = obStats(S.id), b = syncBadge(st), sy = $id('sh-sy');
		if (!sy) return;
		sy.className = 'sy ' + (st.rejHere ? 'sy-rej' : b.cls);
		sy.textContent = st.rejHere ? '⚠︎ ' + st.rejHere + ' ما انقبل' : b.txt;
		$id('sh-b').innerHTML = (S.status === 'closed' ? '<div class="note note-muted">هالجرد مسكّر — فيك تشوف بس، ما فيك تعدّل</div>' : '') + bannersHtml(st, S.id);
	}
	function loadPend() {
		const oldP = S.pend, oldR = S.rej;
		S.pend = new Map(); S.rej = new Map();
		OB.read().forEach(e => {
			if (e.s !== S.id) return;
			const k = keyOf(e.p, e.v), m = e.st === 'rejected' ? S.rej : S.pend, x = m.get(k);
			if (!x || e.t >= x.t) m.set(k, { q: e.q, e: e.e, t: e.t, by: e.cn, cid: e.cid, k: e.k, pend: 1 });
		});
		const keys = new Set();
		[oldP, oldR, S.pend, S.rej].forEach(m => { m.forEach((v, k) => { keys.add(k); }); });
		return keys;
	}
	function onSync() {
		const keys = loadPend();
		const now = Date.now();
		SAVED.forEach((t, k) => { if (now - t > 3000) SAVED.delete(k); else keys.add(k); });
		if (S.vis) keys.forEach(k => { const i = IDX.keyIdx.get(k); if (i != null) patchRow(i); });
		updateCounts();
		banners();
	}
	function applyRows(rows, full) {
		const changed = new Set();
		if (full) {
			const m = new Map();
			rows.forEach(r => { const k = keyOf(r.p, r.v); if (newer(r, m.get(k))) m.set(k, r); });
			S.rows.forEach((v, k) => { if (!m.has(k)) changed.add(k); });
			m.forEach((v, k) => { const o = S.rows.get(k); if (!o || o.id !== v.id) changed.add(k); });
			S.rows = m;
		} else rows.forEach(r => { const k = keyOf(r.p, r.v); if (newer(r, S.rows.get(k))) { S.rows.set(k, r); changed.add(k); } });
		if (!changed.size || !S.vis) return;
		changed.forEach(k => { const i = IDX.keyIdx.get(k); if (i != null) patchRow(i); });
		updateCounts(); presence(); saveState();
	}
	function saveState(now) {
		clearTimeout(S.saveT);
		S.saveT = setTimeout(() => {
			const rows = [];
			S.rows.forEach(r => { const o = Object.assign({}, r); delete o.sq; delete o.me; rows.push(o); });
			const val = { rows: rows, server_now: S.lastNow, name: S.name, status: S.status, created: S.created, counters: S.counters };
			if (!LS.set('st_state_' + S.id, val)) { pruneStates(S.id); LS.set('st_state_' + S.id, val); return; }
			const ids = LS.get(K_STATES, []).filter(x => x !== S.id);
			ids.unshift(S.id);
			ids.slice(3).forEach(x => { LS.del('st_state_' + x); });
			LS.set(K_STATES, ids.slice(0, 3));
		}, now ? 0 : 1500);
	}
	function setStatus(st) {
		if (!st || st === S.status) return;
		S.status = st;
		const ro = st === 'closed';
		root.classList.toggle('closed', ro);
		list.querySelectorAll('.q').forEach(x => { x.readOnly = ro; });
		banners();
	}
	async function poll(force) {
		if (dead() || S.polling || (document.hidden && !force)) return;
		if (navigator.onLine === false && !force) { setNet(false); return; }
		S.polling = true;
		try {
			const r = await api('stocktake_changes', { p_stocktake_id: S.id, p_since: S.lastNow && !force ? new Date(S.lastNow - 60000).toISOString() : null });
			if (dead()) return;
			S.counters = r.counters || [];
			if (r.name && r.name !== S.name) { S.name = r.name; header(); }
			setStatus(r.status);
			applyRows(r.rows || [], !!r.full);
			S.lastNow = !r.full && (r.rows || []).length >= 5000 ? 0 : r.server_now;
			presence(); saveState();
		} catch (e) {
			if (e.code === 'NOT_FOUND' && !dead()) { toast('هالجرد مو موجود أو انحذف', 'warn'); LS.del(K_LAST); LS.del('st_state_' + S.id); go('#/'); }
		} finally { S.polling = false; }
		flush();
	}
	// re-render keeping scroll anchor + focused input (catalog change / sort / images)
	function rerender() {
		if (!CAT) return;
		let ak = null, atop = 0, fk = null, fval = '', fv0 = S.focusVal;
		const top = (S.barH || 52) + (root.classList.contains('typing') ? 0 : S.tbH || 0) + 40;
		let row = S.focus >= 0 ? $id('r' + S.focus) : null;
		if (row) { fk = kI(S.focus); fval = row.querySelector('.q').value; }
		else {
			const x = Math.round(list.getBoundingClientRect().left + list.offsetWidth / 2);
			for (let y = top; y < top + 200 && !row; y += 20) { const el = document.elementFromPoint(x, y); row = el && el.closest('.r'); }
		}
		if (row) { ak = kI(+row.id.slice(1)); atop = row.getBoundingClientRect().top; }
		S.re = true;
		renderList();
		S.focus = -1;
		const ai = ak != null ? IDX.keyIdx.get(ak) : null, nr = ai != null ? $id('r' + ai) : null;
		if (nr) window.scrollBy(0, nr.getBoundingClientRect().top - atop);
		const fi = fk != null ? IDX.keyIdx.get(fk) : null, fr = fi != null ? $id('r' + fi) : null;
		if (fr) {
			const inp = fr.querySelector('.q');
			inp.value = fval;
			try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
			S.focus = fi; S.focusVal = fv0;
		}
		S.re = false;
	}
	function stickyH() { return (S.barH || 52) + (root.classList.contains('typing') ? 0 : S.tbH || 0) + 36; }
	function ensureVisible(row) {
		const vv = window.visualViewport, vh = vv ? vv.height : window.innerHeight, top = stickyH(), r = row.getBoundingClientRect();
		if (r.top < top || r.bottom > vh - 8) window.scrollBy(0, r.top - (top + Math.max(0, (vh - top - r.height) / 3)));
	}
	function focusNext(i) {
		for (let j = S.pos[i] + 1; j < S.order.length; j++) {
			const n = S.order[j];
			if (!S.vis[n]) continue;
			const row = $id('r' + n);
			if (!row) continue;
			const inp = row.querySelector('.q');
			if (!inp) continue;   // V110: «كمية مفتوحة» بلا خانة
			try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
			ensureVisible(row);
			return;
		}
		if (document.activeElement) document.activeElement.blur();
		toast('وصلت لآخر القائمة', 'ok');
	}
	function save(i, q, e) {
		const s = session();
		if (!s) return onSessionLost();
		const it = ITEMS[i];
		queue({ k: newKey(), s: S.id, p: it.p, v: it.v || null, q: q, e: e || null, t: Math.round(nowMs()), name: itemLabel(it),
			tk: s.token, cid: s.counter.id, cn: s.counter.name, st: 'pending' });
		onSync();
	}
	async function commit(i, next) {
		if (S.busy || S.re) return;
		const row = $id('r' + i);
		if (!row || !row.querySelector('.q')) return;
		const inp = row.querySelector('.q'), c = cur(kI(i)), raw = inp.value, untouched = raw === S.focusVal;
		if (S.status !== 'closed' && !untouched) {
			const r = evalExpr(raw);
			if (r.empty) {
				if (c && c.q != null) {
					S.busy = true;
					const ok = await confirmBox('بدك تمسح العدّ؟', { okText: 'امسح', danger: true });
					S.busy = false;
					if (dead()) return;
					if (ok) save(i, null, null); else inp.value = String(c.q);
				}
			} else if (!r.ok) { inp.classList.add('bad'); toast('الرقم مو صحيح — ما انحفظ', 'warn'); return; }
			else if (c && c.q != null && +c.q === r.value) inp.value = String(c.q);
			else save(i, r.value, r.expr);
			inp.nextElementSibling.textContent = '';
		}
		note(row, '');
		if (next) { S.focus = -1; S.sig[i] = null; patchRow(i); focusNext(i); }
	}
	// item bottom sheet
	async function openItem(i) {
		const it = ITEMS[i], k = kI(i), c = cur(k), comp = it.s ? companyName(it.s) : NOCO;
		let html = (it.i ? '<img class="bs-img" data-a="zoom" alt="" loading="lazy" src="' + esc(imageUrl(it.i, 160)) + '">' : '') + '<h3 class="bs-t">' + esc(it.n || NONAME) + '</h3>' + (it.vn ? '<p class="bs-v">' + esc(it.vn) + '</p>' : '') + '<dl class="kv"><dt>الشركة</dt><dd>' + esc(comp) +
			' <span class="chip ' + (it.sm ? 'chip-warn">محدد يدوياً' : 'chip-muted">تلقائي من الاسم') + '</span></dd><dt>القسم</dt><dd>' + esc(it.c || NOCAT) + '</dd>' +
			(it.b ? '<dt>الباركود</dt><dd dir="ltr">' + esc(it.b) + '</dd>' : '') +
			(extraCodes(it).length ? '<dt>أكواد إضافية</dt><dd dir="ltr">' + esc(extraCodes(it).join('، ')) + '</dd>' : '') + (it.k ? '<dt>الكرتونة</dt><dd>' + it.k + ' قطعة</dd>' : '') +
			(it.h ? '<dt>بالمتجر</dt><dd><span class="chip chip-warn">مخفي</span></dd>' : '') +
			(isOpenItem(it) ? '<dt>العدّ</dt><dd><span class="chip chip-muted">كمية مفتوحة — ما بتنعد</span></dd></dl>' : '<dt>العدّ هلق</dt><dd>' +
			(c && c.q != null ? '<b>' + fmtNum(c.q) + '</b> — ' + esc(c.by) + ' · ' + fmtDateTime(c.t) : 'لسا ما انعدّ') + '</dd></dl>');
		if (mgr) {
			const sel = it.sm ? (it.s || 'none') : 'auto';
			html += '<div class="field it-c"><label for="it-c">شركة المنتج (مع كل أنواعه)</label><select id="it-c"><option value="auto">تلقائي من الاسم</option><option value="none"' +
				(sel === 'none' ? ' selected' : '') + '>بدون شركة</option>' + CAT.companies.slice().sort((a, b) => cmp(a.name, b.name)).map(co => {
				return '<option value="' + esc(co.id) + '"' + (sel === co.id ? ' selected' : '') + '>' + esc(co.name) + '</option>';
			}).join('') + '</select><button class="btn btn-primary btn-sm" data-a="comp">حفظ الشركة</button></div>';
		}
		html += '<h4 class="bs-s">السجل</h4><div id="it-h" class="muted">عم يحمّل…</div>';
		const sh = sheet(html);
		const hist = sh.el.querySelector('#it-h');
		sh.el.addEventListener('click', async e => {
			if (e.target.closest('[data-a=zoom]')) { viewImage(it.i, itemLabel(it)); return; }
			if (!e.target.closest('[data-a=comp]')) return;
			const v = sh.el.querySelector('#it-c').value, mode = v === 'auto' ? 'auto' : v === 'none' ? 'none' : 'set';
			try {
				await api('stocktake_set_product_company', { p_product_id: it.p, p_company_id: mode === 'set' ? v : null, p_mode: mode });
				toast('تم الحفظ', 'ok'); sh.close();
				refreshCatalog(true).catch(() => { });
			} catch (err) { if (err.code !== 'SESSION_INVALID') toast(errText(err), 'err'); }
		});
		const pend = OB.read().filter(e => e.s === S.id && e.p === it.p && (e.v || null) === (it.v || null));
		function tr(r, extra) {
			return '<tr><td>' + esc(r.by) + extra + '</td><td class="num"><b>' + (r.q == null ? 'مسح' : fmtNum(r.q)) + '</b></td><td class="num">' + esc(r.e || '') +
				'</td><td>' + fmtDateTime(r.t) + '</td>' + (mgr ? '<td class="num">' + fmtNum(r.sq) + '</td>' : '') + '</tr>';
		}
		let rows = [];
		try { rows = (await api('stocktake_item_history', { p_stocktake_id: S.id, p_product_id: it.p, p_variant_id: it.v || null })).rows || []; }
		catch (e) { if (hist.isConnected) hist.textContent = e.code === 'NETWORK' ? 'ما في إنترنت — السجل بيبين لما يرجع النت' : errText(e); if (!pend.length) return; }
		if (!hist.isConnected) return;
		const body = pend.map(e => tr({ by: e.cn, q: e.q, e: e.e, t: e.t }, ' <span class="chip ' + (e.st === 'rejected' ? 'chip-danger">ما انقبل' : 'chip-warn">بانتظار الإرسال') + '</span>')).join('') +
			rows.map(r => tr(r, '')).join('');
		hist.className = '';
		hist.innerHTML = body ? '<div class="table-wrap"><table class="table"><thead><tr><th>مين</th><th class="num">العدد</th><th class="num">الحساب</th><th>الوقت</th>' +
			(mgr ? '<th class="num">النظام وقتها</th>' : '') + '</tr></thead><tbody>' + body + '</tbody></table></div>' : '<div class="empty">ما حدا عدّه لسا</div>';
	}
	function menu() {
		const sh = sheet('<h3 class="bs-t">القائمة</h3><div class="list"><button class="list-item" data-a="refresh">تحديث</button>' +
			'<button class="list-item" data-a="img">الصور: ' + (PREF.img ? 'تشغيل' : 'إيقاف') + '<span class="chip ' + (PREF.img ? 'chip-ok">شغّالة' : 'chip-muted">موقفة') + '</span></button>' +
			'<div class="list-item">ترتيب:<div class="seg"><button data-a="s-company" aria-pressed="' + (PREF.sort !== 'category') + '">حسب الشركة</button><button data-a="s-category" aria-pressed="' +
			(PREF.sort === 'category') + '">حسب القسم</button></div></div>' +
			(mgr ? '<a class="list-item" href="#/m/stats/' + esc(S.id) + '">الإحصائيات</a><a class="list-item" href="#/m/diff/' + esc(S.id) + '">الفروقات</a>' +
				'<a class="list-item" href="#/m/companies">الشركات</a><a class="list-item" href="#/m/people">الموظفين والرموز</a>' : '') +
			'<button class="list-item" data-a="switch">تبديل المستخدم <span class="muted">(' + esc(me.name) + ')</span></button></div>');
		sh.el.addEventListener('click', e => {
			const b = e.target.closest('[data-a]');
			if (!b) return;
			const a = b.getAttribute('data-a');
			sh.close();
			if (a === 'refresh') { poll(true); refreshCatalog(false).catch(() => { toast('ما في إنترنت', 'warn'); }); toast('عم نحدّث…'); }
			else if (a === 'img') { PREF.img = !PREF.img; savePref(); rerender(); }
			else if (a === 's-company' || a === 's-category') setSort(a.slice(2));
			else if (a === 'switch') switchUser();
		});
	}
	function setSort(m) { if (PREF.sort === m) return; PREF.sort = m; savePref(); header(); rerender(); }
	// events
	let qT = 0;
	qIn.addEventListener('input', () => {
		root.querySelector('.srch-x').hidden = !qIn.value;
		clearTimeout(qT);
		qT = setTimeout(() => { S.q = qIn.value; applyFilter(); }, 150);
	});
	qIn.addEventListener('keydown', e => { if (e.key === 'Enter') qIn.blur(); });
	jump.addEventListener('change', () => {
		const se = $id('s' + jump.value);
		jump.value = '';
		if (!se) return;
		se.scrollIntoView();
		window.scrollBy(0, -(S.barH + S.tbH));
	});
	jump.addEventListener('blur', () => { if (jumpDirty) updateCounts(); });
	root.addEventListener('click', e => {
		const b = e.target.closest('[data-a],[data-f],#sh-sy');
		if (b) {
			const a = b.getAttribute('data-a');
			if (b.id === 'sh-sy') { if (obStats(S.id).rejHere) rejectedSheet(S.id); else { backoff = 0; flush(); poll(); } }
			else if (b.hasAttribute('data-f')) {
				S.filter = b.getAttribute('data-f');
				$id('sh-f').querySelectorAll('button').forEach(x => { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
				applyFilter();
			} else if (a === 'menu') menu();
			else if (a === 'clr') { qIn.value = ''; b.hidden = true; S.q = ''; applyFilter(); qIn.focus(); }
			else if (a === 'sort') setSort(PREF.sort === 'category' ? 'company' : 'category');
			else if (a === 'rej') rejectedSheet(S.id);
			return;
		}
		const nm = e.target.closest('.nm,.th');
		if (!nm) return;
		const ri = +nm.closest('.r').id.slice(1);
		if (nm.tagName === 'IMG' && !nm.classList.contains('noimg') && ITEMS[ri] && ITEMS[ri].i) viewImage(ITEMS[ri].i, itemLabel(ITEMS[ri]));
		else openItem(ri);
	});
	list.addEventListener('focusin', e => {
		const t = e.target;
		if (!t.classList.contains('q')) return;
		S.focus = +t.getAttribute('data-i');
		S.focusVal = t.value;
		root.classList.add('typing');
		setTimeout(() => { try { t.setSelectionRange(0, t.value.length); } catch (x) { } }, 0);
	});
	list.addEventListener('focusout', e => {
		const t = e.target;
		if (!t.classList.contains('q') || S.re) return;
		const i = +t.getAttribute('data-i');
		if (S.focus === i) { commit(i, false); S.focus = -1; if (!S.busy && !t.classList.contains('bad')) { S.sig[i] = null; patchRow(i); } }
		const rt = e.relatedTarget;
		if (!rt || !rt.classList || !rt.classList.contains('q')) root.classList.remove('typing');
	});
	list.addEventListener('input', e => {
		const t = e.target;
		if (!t.classList.contains('q')) return;
		const r = evalExpr(t.value), bad = !r.empty && !r.ok, pv = t.nextElementSibling;
		t.classList.toggle('bad', bad);
		pv.className = 'pv' + (bad ? ' bad' : '');
		pv.textContent = bad ? 'غلط' : r.ok && r.expr ? '= ' + fmtNum(r.value) : '';
	});
	list.addEventListener('keydown', e => {
		if (e.key === 'Enter' && e.target.classList.contains('q')) { e.preventDefault(); commit(+e.target.getAttribute('data-i'), true); }
	});
	list.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.classList.add('noimg'); }, true);
	window.addEventListener('resize', measure);
	// boot the sheet
	SHEET = { id: id, applyRows: applyRows, onCatalog: () => { if (!dead()) rerender(); }, poll: poll, save: () => { saveState(true); } };
	onSyncHook = onSync;
	CUR = { unmount: () => {
		clearInterval(S.timer); clearTimeout(qT); window.removeEventListener('resize', measure);
		if (S.vis) saveState(true);
		SHEET = null; onSyncHook = null;
	} };
	if (S.status === 'closed') root.classList.add('closed');
	header(); measure(); loadPend(); banners();
	if (cache && Array.isArray(cache.rows)) {
		cache.rows.forEach(r => { const k = keyOf(r.p, r.v); if (newer(r, S.rows.get(k))) S.rows.set(k, r); });
		S.lastNow = cache.server_now || 0; S.counters = cache.counters || [];
	}
	function start() {
		if (dead()) return;
		rafSoon(() => { if (!dead()) { renderList(); measure(); } });
		if (Date.now() - catAt > 60000) refreshCatalog().catch(() => { /* offline: cached catalog */ });
	}
	if (loadCatalogCache()) start();
	else {
		const tryLoad = () => {
			list.innerHTML = '<div class="empty">عم نحمّل قائمة المنتجات لأول مرة…</div>';
			refreshCatalog(true).then(() => { if (!dead() && CAT && !S.vis) start(); }).catch(e => {
				if (dead() || e.code === 'SESSION_INVALID') return;
				list.innerHTML = '<div class="empty"><p>' + (e.code === 'NETWORK' ? 'ما في إنترنت — لازم نحمّل قائمة المنتجات أول مرة' : esc(errText(e))) +
					'</p><button class="btn btn-primary" id="sh-retry">جرّب كمان مرة</button></div>';
				$id('sh-retry').onclick = tryLoad;
			});
		};
		tryLoad();
	}
	poll();
	S.timer = setInterval(poll, 15000);
}

// == window.ST (the ONLY interface manager.js uses — SPEC §3.7) ==
window.ST = {
	version: APP_VERSION,
	rpc: (fn, args) => api(fn, args),
	session: session,
	esc: esc, norm: norm,
	fmtDate: fmtDate, fmtTime: fmtTime, fmtDateTime: fmtDateTime, fmtStamp: fmtStamp, fmtRel: fmtRel, fmtNum: fmtNum,
	csvText: csvText, download: download,
	toast: toast,
	confirm: (msg, o) => confirmBox(msg, o),
	prompt: (msg, o) => { return promptBox(msg, o).then(v => v == null ? null : String(v)); },
	sheet: html => sheet(html),
	catalog: () => loadCatalogCache() || null,
	reloadCatalog: () => refreshCatalog(true).then(() => { }),
	itemLabel: itemLabel, companyName: companyName,
	stocktakes: () => LIST,
	go: go,
	registerScreen: (name, def) => { SCREENS[name] = def; },
	imageUrl: imageUrl
};

// == boot ==
function boot() {
	app = document.getElementById('app');
	LS.del('st_login_opts_v2');   // v2 cached the login name list; v3 keeps no names on the device
	window.addEventListener('hashchange', route);
	window.addEventListener('online', () => { backoff = 0; setNet(true); flush(); if (SHEET) SHEET.poll(); else if (CUR && CUR.reload) CUR.reload(); });
	window.addEventListener('offline', () => { setNet(false); });
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') { unloading = false; flush(); if (SHEET) SHEET.poll(); else if (CUR && CUR.reload) CUR.reload(); }
		else { if (SHEET) SHEET.save(); flush(); }
	});
	window.addEventListener('pagehide', () => { unloading = true; if (SHEET) SHEET.save(); flush(); });
	window.addEventListener('pageshow', () => { unloading = false; });
	window.addEventListener('beforeunload', e => {
		if (!OB.read().some(x => x.st === 'pending')) return;
		unloading = true;
		flush();
		e.preventDefault();
		e.returnValue = '';
	});
	window.addEventListener('storage', e => {
		if (e.key === K_OB) syncUI();
		else if (e.key === K_SES) {
			const a = JSON.parse(e.oldValue || 'null'), b = JSON.parse(e.newValue || 'null');
			if ((a && a.token) !== (b && b.token)) route();
		}
	});
	if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) {
		const had = !!navigator.serviceWorker.controller;
		navigator.serviceWorker.register('sw.js').catch(() => { });
		navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) toast('في تحديث جديد — رح يشتغل لما تفتح الصفحة من جديد'); });
	}
	const h0 = location.hash, last = LS.get(K_LAST, null);
	if (session() && last && (!h0 || h0 === '#' || h0 === '#/')) { try { history.replaceState(null, '', '#/st/' + encodeURIComponent(last)); } catch (e) { } }
	route();
	flush();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
