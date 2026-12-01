/* جرد متجري — manager.js: شاشات الإدارة (الإحصائيات · شو عدّ · الفروقات · الشركات · الموظفين والرموز).
   Lazy-loaded by app.js for managers only (SPEC §3.7). Uses ONLY window.ST. ES2019, no globals. All DB text → ST.esc. */
(function () {
'use strict';
const ST = window.ST;
if (!ST || typeof ST.registerScreen !== 'function') return;

// --- helpers ---
const NOCO = 'بدون شركة';
const esc = (s) => ST.esc(s);
const N = (n) => { const s = esc(ST.fmtNum(n == null || n === '' ? null : Number(n))); return n < 0 ? '<span dir="ltr">' + s + '</span>' : s; }; // −2 not 2−
const uuid = (s) => (typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s.toLowerCase() : null);
const key = (p, v) => p + '|' + (v || '');
const cmpAr = (a, b) => String(a || '').localeCompare(String(b || ''), 'ar');
const pct = (a, b) => (!b ? 0 : a >= b ? 100 : Math.floor((a * 100) / b));
const round3 = (x) => Math.round(x * 1000) / 1000;
const raw = (n) => (n == null || n === '' || isNaN(n) ? '' : String(round3(Number(n))));
const day = (ms) => (ms == null ? '' : String(ST.fmtStamp(ms)).slice(0, 10));
const dm = (ms) => { const d = day(ms); return d ? d.slice(8, 10) + '/' + d.slice(5, 7) + ' ' + ST.fmtTime(ms) : '—'; }; // «08/10 9:04م»
const latin = (s) => String(s == null ? '' : s).replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
const fname = (s) => String(s).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) + '.csv';
const myId = () => { const s = ST.session(); return (s && s.counter && s.counter.id) || null; };
const hasExpr = (e, q) => !!e && String(e).replace(/\s+/g, '') !== raw(q);

function dur(min) {
	if (min == null || isNaN(min)) return '—';
	const m = Math.round(min), h = Math.floor(m / 60), r = m % 60;
	if (m < 1) return min > 0 ? 'أقل من دقيقة' : '0 د';
	return h ? h + ' س' + (r ? ' ' + r + ' د' : '') : m + ' د';
}
// «3:40م – 7:10م» on one Damascus day, else full date-times
function span(a, b) {
	if (a == null) return '—';
	if (b == null || a === b) return ST.fmtDateTime(a);
	return day(a) === day(b) ? ST.fmtTime(a) + ' – ' + ST.fmtTime(b) : ST.fmtDateTime(a) + ' – ' + ST.fmtDateTime(b);
}
// مبلغ بالليرة مع إشارة: −12,500 (أحمر) / +3,000
function money(v, plain) {
	if (v == null) return '<span class="m-zero">—</span>';
	if (!v) return '<span class="m-zero">0</span>';
	return '<span dir="ltr" class="' + (v < 0 ? 'm-neg">−' : 'm-pos">+') + esc(ST.fmtNum(Math.abs(v))) + '</span>' + (plain ? '' : ' <span class="m-cur">ل.س</span>');
}
function signed(d) {
	if (d == null || d === 0) return '<span class="m-zero">' + (d == null ? '—' : '0') + '</span>';
	return '<span dir="ltr" class="' + (d < 0 ? 'm-neg">−' : 'm-pos">+') + N(Math.abs(d)) + '</span>';
}
function debounce(fn, ms) {
	let t = 0;
	return function () { const a = arguments; clearTimeout(t); t = setTimeout(() => fn.apply(null, a), ms); };
}

const ERR = {
	NETWORK: 'ما في إنترنت', FORBIDDEN: 'هالشي للإدارة بس', NAME_TAKEN: 'الاسم موجود', BAD_PIN_FORMAT: 'الرمز لازم يكون 6 أرقام', PIN_TAKEN: 'هالرمز مستخدم — اختار غيره',
	LAST_MANAGER: 'لازم يضل في مدير واحد عالأقل', INVALID_NAME: 'الاسم فاضي أو طويل كتير', NOT_FOUND: 'مو موجود — يمكن انحذف',
	NO_COMPANY: 'الشركة مو موجودة — حدّث الصفحة', NO_PRODUCT: 'المنتج مو موجود — يمكن انحذف', INVALID_MODE: 'طلب غلط',
	CLOSED: 'هالجرد مسكّر', SESSION_INVALID: 'انتهت الجلسة — ادخل من جديد',
	NO_COUNT: 'هالمنتج ما إلو عدّ حالي بهالجرد — حدّثنا الأرقام', BAD_QTY: 'رقم غلط', STALE: 'في عدّ أحدث لهالمنتج — حدّثنا الأرقام',
	NOT_ENOUGH_STOCK: 'رقم النظام أقل من النقص — ما تغيّر شي، حدّث الأرقام', NO_COST: 'ما في تكلفة صحيحة لهالمنتج — صلّحها بلوحة التحكم أول',
	QTY_MISMATCH: 'الرقم ما طلع متل المتوقع فما انطبّق شي — حدّث وجرّب كمان مرة', NO_ACTOR: 'حسابك مو موجود — ادخل من جديد',
	QTY_CHANGED: 'رقم النظام تغيّر من وقت ما فتحت الشاشة — ما تغيّر شي، حدّثنا الأرقام',
};
function errText(e) {
	const c = String((e && e.code) || '');
	if (ERR[c]) return ERR[c];
	if (/^HTTP_5/.test(c)) return 'السيرفر عم يعلّق — جرّب بعد شوي';
	return 'صار خطأ' + (c ? ' (' + c.replace(/^HTTP_/, '') + ')' : '');
}
function fail(e) { if (!(e && e.code === 'SESSION_INVALID')) ST.toast(errText(e), 'err'); }
function errBox(e) {
	const nf = e && e.code === 'NOT_FOUND';
	return '<div class="empty"><p>' + esc(nf ? 'هالجرد مو موجود — يمكن انحذف' : errText(e)) + '</p>' +
		(nf ? b('go', 'رجوع للقائمة', '', ' data-h="#/"') : b('retry', 'جرّب مرة تانية')) + '</div>';
}
const LOADING = '<div class="empty">عم يحمّل…</div>';

// per-viewer UI prefs only
const PREF = 'st_mgr_prefs_v1';
let prefs = {};
try { prefs = JSON.parse(localStorage.getItem(PREF) || '{}') || {}; } catch (e) { prefs = {}; }
function setPref(k, v) { prefs[k] = v; try { localStorage.setItem(PREF, JSON.stringify(prefs)); } catch (e) { /* ignore */ } }

const mem = {};   // last response per screen → instant back-navigation on slow networks
const names = {}; // counter id → name (for the «شو عدّ» title)

// --- mounting, events, small UI builders ---
const CSS = '.m-scr{max-width:1000px;margin:0 auto;padding:12px 0 40px}' +
	'.m-scr h2{font-size:15px;font-weight:700;margin:22px 0 10px}' +
	'.m-head{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;margin-bottom:12px}' +
	'.m-bar,.m-chips{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.m-chips{gap:6px}.m-end{justify-content:flex-end}' +
	'.m-sel,.m-in{height:40px;border:1px solid #E5E7EB;border-radius:10px;padding:0 10px;font:inherit;font-size:15px;background:#fff;color:inherit;min-width:0;max-width:100%;box-sizing:border-box}' +
	'.m-head>.m-in{flex:1 1 200px}.m-sel:focus,.m-in:focus{outline:2px solid #059669;outline-offset:-1px}' +
	'.m-sub{font-size:12.5px;color:#6B7280;font-weight:400;line-height:1.5}.m-big{font-size:17px;font-weight:700}.m-mt{margin-top:10px}' +
	'.m-grow{flex:1 1 auto;min-width:0}.m-nm{font-weight:600;line-height:1.4;overflow-wrap:anywhere}' +
	'.m-sort{background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;white-space:nowrap}.m-sort.on{color:#059669}' +
	'.m-t{min-width:560px;width:100%}.m-pt{min-width:760px}.m-dt{min-width:430px}.m-scr .m-dt th{white-space:normal;line-height:1.3;vertical-align:bottom}' +
	'.m-dt .num{padding-left:6px!important;padding-right:6px!important}.m-dt tr>:first-child{min-width:150px;width:45%}' +
	'.m-t th:first-child,.m-t td:first-child{position:sticky;right:0;background:#fff;z-index:1;box-shadow:-1px 0 0 #E5E7EB;max-width:200px;min-width:120px}' +
	'.m-t thead th:first-child{z-index:3}.m-t tfoot td{font-weight:700;border-top:1px solid #D1D5DB}' +
	'.m-t tr.m-g td{position:static;max-width:none;width:auto;min-width:0;box-shadow:none;background:#F3F4F6}.m-gs{position:sticky;right:10px;display:inline-block}' +
	'.m-click{cursor:pointer}.m-click:hover td{background:#F9FAFB}.m-ovb{margin:12px 0 2px}' +
	'.m-co{padding:10px 0;border-top:1px solid #F3F4F6}.m-co:first-child{border-top:0}.m-co .bar{margin:6px 0 4px}' +
	'.m-hours{display:flex;align-items:flex-end;gap:3px;overflow-x:auto;padding:4px 0}' +
	'.m-hc{flex:1 0 30px;max-width:64px;display:flex;flex-direction:column;align-items:center;gap:2px}' +
	'.m-hw{height:110px;width:60%;min-width:16px;display:flex;align-items:flex-end;background:#F3F4F6;border-radius:3px}' +
	'.m-hw i{display:block;width:100%;background:#059669;border-radius:3px}' +
	'.m-hc span{font-size:10.5px;color:#6B7280;line-height:1.25;white-space:nowrap;min-height:13px}' +
	'.m-card{padding:0!important;overflow:hidden;margin-bottom:10px}.m-gh{padding:10px 12px;background:#F9FAFB;border-bottom:1px solid #E5E7EB}' +
	'.m-ent{display:flex;gap:10px;align-items:center;padding:9px 12px;border-top:1px solid #F3F4F6;min-height:44px}.m-gh+.m-ent{border-top:0}' +
	'.m-val{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;gap:3px}.m-val b{font-size:17px}' +
	'.m-li{display:flex;gap:10px;align-items:center;justify-content:space-between}.m-li[role=button]{cursor:pointer}' +
	'.m-acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;flex:0 0 auto;max-width:55%}' +
	'.m-cat{font-size:13px;font-weight:700;color:#374151;margin:16px 0 6px}' +
	'.m-x{border:0;background:none;padding:0;margin:0 6px 0 0;font:inherit;font-size:16px;line-height:1;color:#6B7280;cursor:pointer}' +
	'.m-row{display:flex;gap:8px;align-items:center}.m-row>input{flex:1 1 auto;min-width:0}' +
	'.m-pick{max-height:46vh;overflow-y:auto;border:1px solid #E5E7EB;border-radius:10px}' +
	'.m-opt{display:block;width:100%;text-align:right;padding:12px;border:0;border-top:1px solid #F3F4F6;background:#fff;font:inherit;color:inherit;cursor:pointer}' +
	'.m-opt:first-child{border-top:0}.m-opt[hidden]{display:none}.m-opt:hover{background:#F0FDF4}' +
	'.m-pin{display:block;width:100%;box-sizing:border-box;font:700 40px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.25em;text-align:center;direction:ltr;border:2px solid #059669;border-radius:12px;padding:14px 0;background:#F0FDF4;color:#064E3B}' +
	'.m-note{background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;border-radius:10px;padding:10px 12px;font-size:14px;font-weight:600}' +
	'.m-neg{color:#B91C1C}.m-pos{color:#B45309}.m-zero{color:#9CA3AF}.m-cur{font-size:11px;color:#6B7280;font-weight:400}.m-est{color:#9CA3AF;font-size:11px}' +
	'.m-check{display:flex;gap:8px;align-items:center;font-size:15px}.m-check input{width:20px;height:20px;margin:0}' +
	'.m-foot{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center}' +
	'.m-h3{font-size:14px;font-weight:700;margin-top:10px;color:#374151}.m-sheet>.btn{width:100%}' +
	'.m-dta{min-width:540px}.m-apc{min-width:118px}.m-apb{white-space:nowrap}.m-apb.on{background:#ECFDF5;color:#047857;border-color:#A7F3D0}.m-t tr.m-apd td{background:#F9FAFB;color:#6B7280}.m-t tr.m-oq td{background:#F0FDFA}.m-oqt{color:#0F766E;font-weight:600;font-size:12.5px}' +
	'.m-dtx{min-width:680px}.m-apx{min-width:156px;max-width:230px}.m-apx .m-apb{margin-top:4px}.m-arow{display:flex;gap:6px;align-items:center;margin-top:4px}' +
	'.m-ain{flex:1 1 72px;width:72px;min-width:0;height:36px;border:1px solid #D1D5DB;border-radius:8px;padding:0 8px;font:inherit;font-size:15px;box-sizing:border-box;background:#fff;color:inherit}' +
	'.m-ain:focus{outline:2px solid #059669;outline-offset:-1px}.m-why{font-size:11.5px;line-height:1.45;color:#92400E;white-space:normal}';

let gen = 0;
function unmount() { gen++; }
function on(node, type, fn) { if (node && node.addEventListener) node.addEventListener(type, fn); }
function $(node, sel) { return node && node.querySelector ? node.querySelector(sel) : null; }
function $$(node, sel) { return node && node.querySelectorAll ? Array.prototype.slice.call(node.querySelectorAll(sel)) : []; }
function setPart(node, name, html) { const n = $(node, '[data-part="' + name + '"]'); if (n) n.innerHTML = html; }
function pressed(x) { if (x && x.parentNode) $$(x.parentNode, 'button').forEach((y) => y.setAttribute('aria-pressed', String(y === x))); }

// delegated events: h = {click:{act:fn}, input:{…}, change:{…}}, fn(elementWithDataAct, event)
function wire(node, h, alive) {
	['click', 'input', 'change'].forEach((type) => {
		if (h[type]) on(node, type, (ev) => {
			if (alive && !alive()) return;
			const t = ev.target, a = t && t.closest ? t.closest('[data-act]') : null;
			if (!a || (node.contains && !node.contains(a))) return;
			const fn = h[type][a.getAttribute('data-act')];
			if (fn) fn(a, ev);
		});
	});
	on(node, 'keydown', (ev) => {
		const t = ev.target;
		if ((ev.key === 'Enter' || ev.key === ' ') && t && t.getAttribute && t.getAttribute('role') === 'button') { ev.preventDefault(); t.click(); }
	});
}
function mount(el) {
	const my = ++gen;
	el.innerHTML = '<style>' + CSS + '</style><div class="m-scr"></div>';
	const m = { root: $(el, '.m-scr') || el, alive: () => my === gen, click: { go: (a) => ST.go(a.getAttribute('data-h')) }, input: {}, change: {} };
	wire(m.root, m, m.alive);
	return m;
}
// shared load/refresh/retry: fetch() → Promise, done(result) draws; m.has = true once something is on screen
function loader(m, fetch, done) {
	const load = (x) => {
		if (x) x.disabled = true;
		return fetch().then((r) => {
			if (!m.alive()) return;
			done(r);
			m.has = true;
			if (x) ST.toast('تحدّثت الأرقام', 'ok');
		}).catch((e) => {
			if (!m.alive()) return;
			if (x) x.disabled = false;
			if (m.has) fail(e); else m.root.innerHTML = errBox(e);
		});
	};
	m.click.retry = () => { m.root.innerHTML = LOADING; load(); };
	m.click.refresh = load;
	return load;
}
function seg(act, opts, cur) {
	return '<div class="seg" role="group">' + opts.map((o) => '<button data-act="' + act + '" data-v="' + o[0] + '" aria-pressed="' + (o[0] === cur) + '">' + o[1] + '</button>').join('') + '</div>';
}
function tile(label, val, sub, cls) {
	return '<div class="tile"><div class="tile-label">' + label + '</div><div class="tile-value' + (cls ? ' ' + cls : '') + '">' + val + '</div>' + (sub ? '<div class="m-sub">' + sub + '</div>' : '') + '</div>';
}
function B(act, label, cls, extra) { return '<button class="btn' + (cls ? ' ' + cls : '') + '" data-act="' + act + '"' + (extra || '') + '>' + label + '</button>'; }
function b(act, label, cls, extra) { return B(act, label, 'btn-sm' + (cls ? ' ' + cls : ''), extra); }
// تنبيه مهم لازم ينقرا (التوست بيختفي بثواني)
function notice(title, msg) {
	const sh = ST.sheet('<div class="stack m-sheet"><div class="m-big">' + esc(title) + '</div><div class="m-note">' + esc(msg) + '</div>' + B('close', 'فهمت', 'btn-primary') + '</div>');
	wire(sh.el, { click: { close: () => sh.close() } });
}
function goB(h, label, cls) { return b('go', label, cls, ' data-h="' + esc(h) + '"'); }
const chip = (txt, cls) => '<span class="chip' + (cls ? ' ' + cls : '') + '">' + txt + '</span>';

// --- stocktake picker ---
function stList() {
	const l = ST.stocktakes();
	return l && l.length ? Promise.resolve(l) : ST.rpc('stocktake_list', {}).then((r) => (r && r.stocktakes) || []);
}
function stName(id) { const s = (ST.stocktakes() || []).filter((x) => x.id === id)[0]; return s ? s.name : ''; }
function picker(list, cur, curObj) {
	const arr = (list || []).slice();
	if (curObj && curObj.id && !arr.some((s) => s.id === curObj.id)) arr.unshift(curObj);
	if (arr.length < 2) return '';
	return '<select class="m-sel" data-act="pick" aria-label="اختار الجرد">' + arr.map((s) => '<option value="' + esc(s.id) + '"' + (s.id === cur ? ' selected' : '') + '>' +
		esc(s.name) + (s.status === 'closed' ? ' (مغلق)' : '') + ' — ' + esc(ST.fmtDate(s.created_at)) + '</option>').join('') + '</select>';
}
function stHead(s) {
	return '<div><div class="m-big">' + esc(s.name) + ' ' + (s.status === 'closed' ? chip('مغلق', 'chip-muted') : chip('مفتوح', 'chip-ok')) + '</div>' +
		(s.created_at ? '<div class="m-sub">بدأ: ' + esc(ST.fmtDateTime(s.created_at)) + (s.created_by_name ? ' · ' + esc(s.created_by_name) : '') + '</div>' : '') + '</div>';
}
function redirectSt(m, prefix) {
	m.root.innerHTML = LOADING;
	m.click.retry = () => redirectSt(m, prefix);
	stList().then((l) => {
		if (!m.alive()) return;
		const s = l.filter((x) => x.status === 'open')[0] || l[0];
		if (s) ST.go(prefix + s.id); else m.root.innerHTML = '<div class="empty">ما في ولا جرد لسا — ابدأ جرد من القائمة الرئيسية</div>';
	}, (e) => { if (m.alive()) m.root.innerHTML = errBox(e); });
}

// === 4. الإحصائيات ===
const PCOLS = [['name', 'الاسم'], ['current', 'منتجات حالية'], ['entries', 'إدخالات'], ['pieces', 'قطع'], ['corrections', 'تصحيحات'],
	['overwritten', 'تعدّل عليه'], ['first_at', 'أول/آخر إدخال'], ['active_min', 'وقت فعلي'], ['rate', 'سرعة/ساعة']];
function sortPeople(rows, k, d) {
	return rows.slice().sort((a, c) => {
		if (k === 'name') return d * cmpAr(a.name, c.name);
		const x = a[k], y = c[k];
		if (x == null || y == null) return x == null && y == null ? cmpAr(a.name, c.name) : x == null ? 1 : -1;
		return d * (x - y) || cmpAr(a.name, c.name);
	});
}

const Stats = {
	title: () => 'الإحصائيات',
	unmount,
	render(el, params) {
		const m = mount(el), root = m.root, st = uuid(params && params[0]);
		if (!st) return redirectSt(m, '#/m/stats/');
		const ui = { k: prefs.sk || 'current', d: prefs.sd === 1 ? 1 : -1, co: prefs.co === 'low' ? 'low' : 'name', cq: '' };
		let data = mem['stats|' + st] || null, list = ST.stocktakes() || null;

		function peopleHtml() {
			const cs = data.counters || [], t = data.totals || {}, sum = { entries: 0, current: 0, pieces: 0, corrections: 0, overwritten: 0, active_min: 0 };
			if (!cs.length) return '<div class="empty">لسا ما حدا عدّ بهالجرد</div>';
			let h = '<div class="table-wrap"><table class="table m-t m-pt"><thead><tr>';
			PCOLS.forEach((c) => {
				const on1 = ui.k === c[0];
				h += '<th' + (c[0] === 'name' ? '' : ' class="num"') + (on1 ? ' aria-sort="' + (ui.d > 0 ? 'ascending' : 'descending') + '"' : '') + '><button class="m-sort' +
					(on1 ? ' on' : '') + '" data-act="sort" data-k="' + c[0] + '">' + c[1] + (on1 ? (ui.d > 0 ? ' ▲' : ' ▼') : '') + '</button></th>';
			});
			h += '</tr></thead><tbody>';
			sortPeople(cs, ui.k, ui.d).forEach((c) => {
				Object.keys(sum).forEach((k) => { sum[k] += Number(c[k]) || 0; });
				h += '<tr class="m-click" data-act="go" data-h="' + esc('#/m/person/' + st + '/' + c.cid) + '"><td><b>' + esc(c.name) + '</b></td><td class="num"><b>' + N(c.current) +
					'</b><span class="m-sub">/' + N(c.items) + '</span></td><td class="num">' + N(c.entries) + '</td><td class="num">' + N(c.pieces) + '</td><td class="num">' +
					N(c.corrections) + '</td><td class="num">' + N(c.overwritten) + '</td><td class="num">' + esc(span(c.first_at, c.last_at)) + '</td><td class="num">' +
					esc(dur(c.active_min)) + '</td><td class="num">' + N(c.rate) + '</td></tr>';
			});
			return h + '</tbody><tfoot><tr><td>المجموع</td><td class="num">' + N(sum.current) + '</td><td class="num">' + N(sum.entries) + '</td><td class="num">' + N(sum.pieces) +
				'</td><td class="num">' + N(sum.corrections) + '</td><td class="num">' + N(sum.overwritten) + '</td><td class="num">' + esc(span(t.first_at, t.last_at)) +
				'</td><td class="num">' + esc(dur(sum.active_min)) + '</td><td class="num">—</td></tr></tfoot></table></div><div class="m-sub m-mt">اضغط على اسم لتشوف شو عدّ. ' +
				'«تعدّل عليه» = عدّه وبعدين حدا تاني كتب قيمة مختلفة · «وقت فعلي» = مجموع الفترات بين إدخالاته الأقل من 10 دقايق.</div>';
		}
		function cosHtml() {
			const q = ST.norm(ui.cq);
			const cos = (data.companies || []).filter((c) => !q || ST.norm(c.name || NOCO).indexOf(q) >= 0);
			if (ui.co === 'low') cos.sort((a, c) => (a.items ? 0 : 1) - (c.items ? 0 : 1) || pct(a.counted || 0, a.items) - pct(c.counted || 0, c.items) || c.items - a.items);
			if (!cos.length) return '<div class="empty">ما في شركة بهالاسم</div>';
			return cos.map((c) => {
				const p = pct(c.counted || 0, c.items || 0);
				const who = (c.counters || []).slice().sort((x, y) => y.n - x.n).map((x) => esc(x.name) + ' ' + N(x.n)).join(' · ');
				return '<div class="m-co"><div class="row-between"><b>' + esc(c.name || NOCO) + '</b><span class="m-sub">' + N(c.counted) + ' من ' + N(c.items) + ' · ' + p +
					'%</span></div><div class="bar"><i style="width:' + p + '%"></i></div><div class="m-sub">' + (who || (c.items ? 'لسا ما حدا عدّ فيها' : 'ما إلها منتجات')) + '</div></div>';
			}).join('');
		}
		function hoursHtml() {
			let hs = (data.hourly || []).filter((x) => x && x.h != null).sort((x, y) => x.h - y.h);
			if (!hs.length) return '<div class="empty">ما في نشاط لسا</div>';
			const H = 3600000, first = hs[0].h, last = hs[hs.length - 1].h, by = {};
			if ((last - first) / H <= 96) { // fill empty hours so the bars read as a timeline
				hs.forEach((x) => { by[x.h] = x; });
				hs = [];
				for (let h = first; h <= last; h += H) hs.push(by[h] || { h, n: 0, c: 0 });
			}
			const max = hs.reduce((a, x) => Math.max(a, x.n || 0), 1);
			let prev = '';
			return '<div class="m-hours" role="img" aria-label="النشاط بالساعة">' + hs.map((x) => {
				const d = day(x.h), dm = d !== prev ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
				prev = d;
				return '<div class="m-hc" title="' + esc(ST.fmtDateTime(x.h) + ' — ' + ST.fmtNum(x.n || 0) + ' إدخال · ' + ST.fmtNum(x.c || 0) + ' موظف') + '"><span>' +
					(x.n ? N(x.n) : '') + '</span><div class="m-hw"><i style="height:' + (x.n ? Math.max(3, Math.round((x.n * 100) / max)) : 0) + '%"></i></div><span>' +
					esc(String(ST.fmtTime(x.h)).replace(':00', '')) + '</span><span>' + esc(dm) + '</span></div>';
			}).join('') + '</div><div class="m-sub">كل عمود = ساعة (بتوقيت دمشق) · الرقم فوق = عدد الإدخالات</div>';
		}
		function draw() {
			const t = data.totals || {}, s = data.stocktake || { id: st, name: stName(st) }, p = pct(t.counted || 0, t.items || 0);
			(data.counters || []).forEach((c) => { if (c.cid) names[c.cid] = c.name; });
			const act = (data.counters || []).reduce((a, c) => a + (Number(c.active_min) || 0), 0);
			root.innerHTML = '<div class="m-head">' + stHead(s) + '<div class="m-bar">' + picker(list, st, s) + b('refresh', 'تحديث', 'btn-ghost') +
				goB('#/m/diff/' + st, 'الفروقات') + goB('#/st/' + st, 'فتح الجرد', 'btn-ghost') + '</div></div><div class="tiles">' +
				tile('انعدّ', N(t.counted), 'من ' + N(t.items) + ' · ' + p + '%') +
				tile('باقي', N(t.remaining), t.cleared ? 'منهم ' + N(t.cleared) + ' انمسح عدّهم' : 'لسا ما انعدّوا') +
				tile('إدخالات', N(t.entries), N(t.counters) + ' موظف') +
				tile('قطع معدودة', N(t.pieces), 'مجموع آخر قيمة لكل منتج') +
				tile('تصحيحات', N(t.corrections), 'قيمة انكتبت فوق قيمة مختلفة') +
				tile('مدة العمل', t.first_at ? esc(dur((t.last_at - t.first_at) / 60000)) : '—', t.first_at ? esc(span(t.first_at, t.last_at)) + '<br>وقت فعلي للكل: ' + esc(dur(act)) : '') +
				'</div><div class="bar m-ovb"><i style="width:' + p + '%"></i></div><div class="m-sub">آخر تحديث: ' + esc(ST.fmtTime(data.server_now || Date.now())) + '</div>' +
				'<h2>الموظفين</h2><div data-part="people">' + peopleHtml() + '</div><h2>الشركات</h2><div class="card"><div class="m-head">' +
				'<input class="m-in" data-act="co-q" type="search" placeholder="دوّر على شركة" autocomplete="off" value="' + esc(ui.cq) + '">' +
				seg('co-sort', [['name', 'بالاسم'], ['low', 'الأقل انعدّ']], ui.co) + '</div><div data-part="cos">' + cosHtml() + '</div></div>' +
				'<h2>النشاط بالساعة</h2><div class="card">' + hoursHtml() + '</div>';
		}
		const load = loader(m, () => Promise.all([ST.rpc('stocktake_stats', { p_stocktake_id: st }), list ? null : stList().catch(() => null)]), (r) => {
			if (r[1]) list = r[1];
			data = mem['stats|' + st] = r[0] || {};
			draw();
		});
		const coSearch = debounce(() => { if (m.alive()) setPart(root, 'cos', cosHtml()); }, 150);
		m.click.sort = (a) => {
			const k = a.getAttribute('data-k');
			if (ui.k === k) ui.d = -ui.d; else { ui.k = k; ui.d = k === 'name' || k === 'first_at' ? 1 : -1; }
			setPref('sk', ui.k); setPref('sd', ui.d);
			setPart(root, 'people', peopleHtml());
		};
		m.click['co-sort'] = (a) => { ui.co = a.getAttribute('data-v'); setPref('co', ui.co); pressed(a); setPart(root, 'cos', cosHtml()); };
		m.change.pick = (a) => ST.go('#/m/stats/' + a.value);
		m.input['co-q'] = (a) => { ui.cq = a.value; coSearch(); };
		if (data) { m.has = true; draw(); } else root.innerHTML = LOADING;
		load();
	},
};

// === شو عدّ <name> ===
const Person = {
	title: (p) => { const n = names[uuid(p && p[1])]; return n ? 'شو عدّ ' + n : 'شو عدّ الموظف'; },
	unmount,
	render(el, params) {
		const m = mount(el), root = m.root, st = uuid(params && params[0]), cid = uuid(params && params[1]), mk = 'person|' + st + '|' + cid;
		if (!st || !cid) { root.innerHTML = '<div class="empty">الرابط ناقص</div>'; return; }
		const ui = { f: 'all', q: '' };
		let data = mem[mk] || null, md = null;

		function prep(r) {
			const cat = ST.catalog(), cmap = {};
			((cat && cat.items) || []).forEach((it) => { cmap[key(it.p, it.v)] = it; });
			const who = (r.counter && r.counter.name) || names[cid] || '';
			if (who) names[cid] = who;
			const rows = (r.rows || []).map((x) => {
				const it = cmap[key(x.p, x.v)], co = (x.company != null ? x.company : it && it.s ? ST.companyName(it.s) : null) || NOCO;
				const nm = x.name || (it ? ST.itemLabel(it) : 'منتج مو موجود بالقائمة');
				return Object.assign({}, x, { co, nm, k: key(x.p, x.v), s: ST.norm(nm + ' ' + co + ' ' + (x.e || '')) });
			});
			const items = new Set(rows.map((x) => x.k)), curItems = new Set(rows.filter((x) => x.current).map((x) => x.k));
			const cur = rows.filter((x) => x.current && x.q != null), ts = rows.map((x) => x.t).filter((t) => t != null);
			const first = ts.length ? Math.min.apply(null, ts) : null, last = ts.length ? Math.max.apply(null, ts) : null;
			return { who, rows, items: items.size, cur: cur.length, pieces: round3(cur.reduce((a, x) => a + Number(x.q), 0)), changed: items.size - curItems.size,
				first, last, oneDay: first == null || day(first) === day(last) };
		}
		function visible() {
			const q = ST.norm(ui.q);
			return md.rows.filter((x) => (ui.f === 'cur' ? x.current : ui.f === 'chg' ? !x.current : true) && (!q || x.s.indexOf(q) >= 0));
		}
		function groups(rows) {
			const g = {}, order = [];
			rows.forEach((x) => { if (!g[x.co]) { g[x.co] = []; order.push(x.co); } g[x.co].push(x); });
			order.sort((x, y) => (x === NOCO) - (y === NOCO) || cmpAr(x, y));
			return order.map((name) => ({ name, rows: g[name].sort((x, y) => cmpAr(x.nm, y.nm) || y.t - x.t) }));
		}
		function state(x) {
			if (x.current) return chip('حالي', 'chip-ok');
			const self = x.latest_by && x.latest_by === md.who;
			const v = x.latest_q == null ? (self ? 'مسحه بعدين' : 'انمسح') : (self ? 'صحّحه لـ ' : 'تغيّر لـ ') + N(x.latest_q);
			return chip(v + (!self && x.latest_by ? ' (' + esc(x.latest_by) + ')' : ''), self ? 'chip-muted' : 'chip-warn');
		}
		function listHtml() {
			const rows = visible();
			if (!rows.length) return '<div class="empty">' + (md.rows.length ? 'ما في نتائج' : 'ما عدّ شي بهالجرد') + '</div>';
			return groups(rows).map((g) => '<section class="card m-card"><div class="row-between m-gh"><b>' + esc(g.name) + '</b><span class="m-sub">' + N(g.rows.length) +
				' إدخال</span></div>' + g.rows.map((x) => '<div class="m-ent"><div class="m-grow"><div class="m-nm">' + esc(x.nm) + '</div><div class="m-sub">' +
				(hasExpr(x.e, x.q) ? '<span dir="ltr">' + esc(x.e) + '</span> · ' : '') + esc(x.t == null ? '' : md.oneDay ? ST.fmtTime(x.t) : ST.fmtDateTime(x.t)) +
				'</div></div><div class="m-val"><b>' + (x.q == null ? '<span class="m-zero">ممسوح</span>' : N(x.q)) + '</b>' + state(x) + '</div></div>').join('') + '</section>').join('');
		}
		function draw() {
			md = prep(data);
			const sn = stName(st);
			root.innerHTML = '<div class="m-head"><div><div class="m-big">شو عدّ ' + esc(md.who) + '</div><div class="m-sub">' + (sn ? esc(sn) + ' · ' : '') + N(md.rows.length) +
				' إدخال · ' + N(md.items) + ' منتج · ' + N(md.cur) + ' حالي (' + N(md.pieces) + ' قطعة) · ' + N(md.changed) + ' تغيّروا بعده' +
				(md.first != null ? ' · ' + esc(span(md.first, md.last)) : '') + '</div></div><div class="m-bar">' + goB('#/m/stats/' + st, 'الإحصائيات', 'btn-ghost') +
				b('csv', 'تصدير CSV') + '</div></div><div class="m-head"><input class="m-in" data-act="q" type="search" placeholder="دوّر: منتج أو شركة" autocomplete="off" value="' +
				esc(ui.q) + '">' + seg('f', [['all', 'الكل'], ['cur', 'حالي'], ['chg', 'تغيّر بعده']], ui.f) + '</div><div data-part="list">' + listHtml() + '</div>';
		}
		const load = loader(m, () => ST.rpc('stocktake_counter_entries', { p_stocktake_id: st, p_counter_id: cid }), (r) => { data = mem[mk] = r || {}; draw(); });
		const search = debounce(() => { if (m.alive() && md) setPart(root, 'list', listHtml()); }, 150);
		m.click.f = (a) => { ui.f = a.getAttribute('data-v'); pressed(a); setPart(root, 'list', listHtml()); };
		m.click.csv = () => {
			const rows = [['الشركة', 'المنتج', 'القيمة', 'العملية', 'وقت العدّ', 'الحالة', 'القيمة الحالية', 'آخر واحد عدّه']];
			groups(visible()).forEach((g) => g.rows.forEach((x) => rows.push([g.name, x.nm, raw(x.q), x.e || '', x.t == null ? '' : ST.fmtStamp(x.t),
				x.current ? 'حالي' : 'تغيّر بعده', raw(x.current ? x.q : x.latest_q), x.current ? md.who : x.latest_by || ''])));
			ST.download(fname('عدّ-' + (md.who || 'موظف') + '-' + (stName(st) || ST.fmtStamp(Date.now()).slice(0, 10))), ST.csvText(rows));
		};
		m.input.q = (a) => { ui.q = a.value; search(); };
		if (data) { m.has = true; draw(); } else root.innerHTML = LOADING;
		load();
	},
};

// === 5. الفروقات ===
// mode: 'cost' (التكلفة) | 'sale' (سعر البيع). سعر الوحدة = لقطة وقت العدّ (sc/sp)، وإن غابت (إدخال قديم) فالسعر الحالي مع علامة «تقديري».
// ap (V72): مفتاح الصنف → علامة «مُطبَّق» {p, v, d, by, at, eid} أو null = V72 مو مطبّق (العمود مخفي).
//   العلامة سارية فقط إذا eid = آخر إدخال للصنف؛ عدّ أحدث ⇒ «قديمة» (apOld) والفرق الجديد بيرجع يبين.
//   المُطبَّق ما بينحسب بـ«فيها فرق» ولا بمجاميع النقص/الزيادة (t.apN / t.apM لحالهم).
// cx (V74): مفتاح الصنف → سياق التطبيق {e, q, sq, cur, bs, lag_min, mc, mn, bn, rc, ap, ad, sg} أو null = V74 مو مطبّق.
//   x.cx = السياق بس إذا e = إدخال الصف نفسه (وإلا «حدّث الأرقام»)؛ x.rc = «مطلوب إعادة عدّ»
//   (للمعدود: e = إدخال الصف؛ للي ما انعدّ أو انمسح عدّه: عنصر السيرفر بـ e = null).
const LAG = 10 * 60000;   // عدّ وصل للسيرفر بعد أكتر من ١٠ د من كتابته (جهاز بلا نت) ⇒ لقطة النظام مو لحظة العدّ
// V110 «كمية مفتوحة»: المنتج ما بينعد — برّا الفروقات والنقص والمجاميع (catalog 'oq'، وسياق «طبّق» 'oq' كمان)
function isOpenQ(it, c0) { return !!((it && (it.oq || it.open_qty)) || (c0 && c0.oq)); }
function buildDiff(cat, rows, sys, mode, ap, cx) {
	const latest = {}, now = {}, cur = {}, groups = {}, order = [], seen = {}, byK = {}, t = { items: 0, counted: 0, todo: 0, diffN: 0, same: 0, neg: 0, negN: 0, pos: 0, posN: 0,
		negM: 0, posM: 0, noPrice: 0, est: 0, apN: 0, apM: 0, rcN: 0 };
	const sale = mode === 'sale', num = (v) => (v == null || v === '' || isNaN(v) ? null : Number(v));
	rows.forEach((r) => { const k = key(r.p, r.v), o = latest[k]; if (!o || r.t > o.t || (r.t === o.t && r.id > o.id)) latest[k] = r; });
	sys.forEach((a) => { if (a && a.length) { now[key(a[0], a[1])] = a[2]; cur[key(a[0], a[1])] = [num(a[3]), num(a[4])]; } });
	function add(gk, gname, it, r, nq, i, k) {
		const g = groups[gk] || (groups[gk] = { k: gk, name: gname, rows: [], counted: 0, sum: 0, money: 0, apN: 0, n: 0 });
		if (!g.rows.length) order.push(g);
		const q = r && r.q != null ? Number(r.q) : null, sq = r && r.sq != null ? Number(r.sq) : null, label = it ? ST.itemLabel(it) : 'منتج مو موجود بالقائمة';
		const c2 = cur[k] || [null, null];
		const sc = r ? num(r.sc) : null, sp = r ? num(r.sp) : null, uc = sc != null ? sc : c2[0], up = sp != null ? sp : c2[1];
		const d0 = q != null && sq != null ? round3(q - sq) : null, u = sale ? up : uc, estU = !!r && (sale ? sp == null : sc == null);
		const a0 = (ap && ap[k]) || null, live = !!a0 && q != null && a0.eid === r.id, c0 = (cx && cx[k]) || null;
		if (isOpenQ(it, c0)) {
			// V110: سطر «كمية مفتوحة — ما بتنعد»: ولا فرق ولا تطبيق
			g.rows.push(byK[k] = { i, k, p: it ? it.p : r.p, v: (it ? it.v : r.v) || null, rid: null, ap: null, apOld: null, cx: null, rc: false, oq: true,
				label, pn: it ? String(it.n || it.vn || '') : label, vn: it && it.v ? String(it.vn || '') : '', c: (it && it.c) || '', b: (it && it.b) || '', h: !!(it && it.h),
				q: null, sq: null, now: null, d: null, uc: null, up: null, u: null, est: false, mc: null, ms: null, m: null, by: '', t: null, e: '', lag: 0, cleared: false,
				nm: ST.norm(label + ' ' + gname + ' ' + ((it && it.b) || '') + ' ' + ((it && Array.isArray(it.xb)) ? it.xb.join(' ') : '') + ' ' + ((it && it.c) || '')) });
			return;
		}
		g.rows.push(byK[k] = { i, k, p: it ? it.p : r.p, v: (it ? it.v : r.v) || null, rid: r ? r.id : null, ap: live ? a0 : null, apOld: a0 && !live ? a0 : null,
			cx: c0 && r && q != null && c0.e === r.id ? c0 : null, rc: !!(c0 && c0.rc && (q == null ? c0.e == null : !!r && c0.e === r.id)),
			label, pn: it ? String(it.n || it.vn || '') : label, vn: it && it.v ? String(it.vn || '') : '', c: (it && it.c) || '', b: (it && it.b) || '', h: !!(it && it.h),
			q, sq, now: nq != null ? Number(nq) : null, d: d0, uc, up, u, est: estU && u != null && u > 0,
			mc: d0 != null && uc != null && uc > 0 ? Math.round(d0 * uc) : null, ms: d0 != null && up != null && up > 0 ? Math.round(d0 * up) : null,
			m: d0 != null && u != null && u > 0 ? Math.round(d0 * u) : null, by: (r && r.by) || '', t: r ? r.t : null, e: (r && r.e) || '',
			lag: r && q != null && r.r != null && r.t != null && r.r - r.t > LAG ? r.r - r.t : 0,
			cleared: !!r && q == null, nm: ST.norm(label + ' ' + gname + ' ' + ((it && it.b) || '') + ' ' + ((it && Array.isArray(it.xb)) ? it.xb.join(' ') : '') + ' ' + ((it && it.c) || '')) });
	}
	((cat && cat.items) || []).forEach((it, i) => { const k = key(it.p, it.v); seen[k] = 1; add(it.s || '', it.s ? ST.companyName(it.s) : NOCO, it, latest[k], now[k], i, k); });
	Object.keys(latest).forEach((k) => { if (!seen[k]) add('~', 'خارج القائمة', null, latest[k], now[k], 1e9, k); });
	const rank = (g) => (g.k === '~' ? 2 : g.k === '' ? 1 : 0);
	order.sort((x, y) => rank(x) - rank(y) || cmpAr(x.name, y.name));
	let first = null, last = null;
	order.forEach((g) => {
		g.rows.sort((x, y) => cmpAr(x.pn, y.pn) || x.i - y.i);
		g.rows.forEach((x) => {
			if (x.oq) { t.oqN = (t.oqN || 0) + 1; return; }   // V110: ما بينعد
			t.items++; g.n++;
			if (x.rc) t.rcN++;
			if (x.q == null) { t.todo++; return; }
			t.counted++; g.counted++;
			if (x.t != null) { first = first == null || x.t < first ? x.t : first; last = last == null || x.t > last ? x.t : last; }
			if (x.d == null) return;
			if (x.ap && x.d !== 0) { t.apN++; g.apN++; t.apM += x.m || 0; return; }
			g.sum += x.d;
			if (x.d !== 0) { if (x.m == null) t.noPrice++; else { g.money += x.m; if (x.m < 0) t.negM -= x.m; else t.posM += x.m; if (x.est) t.est++; } }
			if (x.d === 0) t.same++; else if (x.d < 0) { t.diffN++; t.neg -= x.d; t.negN++; } else { t.diffN++; t.pos += x.d; t.posN++; }
		});
		g.sum = round3(g.sum);
		g.money = Math.round(g.money);
	});
	t.neg = round3(t.neg); t.pos = round3(t.pos); t.apM = Math.round(t.apM);
	return { groups: order, t, oneDay: first == null || day(first) === day(last), ap: !!ap, cx: !!(ap && cx), byK };
}

// V74: سياق «طبّق» من stocktake_apply_context (مصفوفة) → خريطة بالمفتاح؛ غير هيك null
function cxMap(arr) {
	if (!Array.isArray(arr)) return null;
	const o = {};
	arr.forEach((c) => { if (c && c.p) o[key(c.p, c.v)] = c; });
	return o;
}
// ±N بإشارة واضحة (نص عادي للرسائل)
const sgnTxt = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + ST.fmtNum(Math.abs(n));

// V72: علامات «مُطبَّق» من stocktake_changes (المفتاح غايب = V72 مو مطبّق → null)
function apMap(ch) {
	if (!ch || !Array.isArray(ch.applied)) return null;
	const o = {};
	ch.applied.forEach((a) => { if (a && a.p) o[key(a.p, a.v)] = a; });
	return o;
}
const NEEDNET = 'علامة «مُطبَّق» بدها إنترنت — ما انحفظت، جرّب لما يرجع النت';
// انقطع النت بعد ما انبعت الطلب: يمكن السيرفر حفظها ويمكن لا
const LOSTNET = 'انقطع النت — ما عرفنا إذا انحفظت علامة «مُطبَّق». لما يرجع النت اضغط «تحديث» وتأكّد قبل ما تعيد';
// V74 «طبّق»: بيغيّر المخزون عالسيرفر فوراً — ما في تطبيق بلا نت
const NEEDNET_AP = 'تطبيق الفرق بيغيّر المخزون عالسيرفر فوراً فبدّه إنترنت — ما تغيّر شي، جرّب لما يرجع النت';
const LOSTNET_AP = 'انقطع النت بعد ما انبعت الطلب — ما عرفنا إذا انطبّق. لما يرجع النت اضغط «تحديث»: إذا صار «✓ مُطبَّق» يعني انطبّق. ' +
	'إذا رجعت ضغطت «طبّق» على نفس العدّ ما بينطبّق مرتين (السيرفر بيرفض التكرار).';

const Diff = {
	title: () => 'الفروقات',
	unmount,
	render(el, params) {
		const m = mount(el), root = m.root, st = uuid(params && params[0]);
		if (!st) return redirectSt(m, '#/m/diff/');
		const ui = { f: ['all', 'diff', 'done', 'todo', 'rc'].indexOf(prefs.df) >= 0 ? prefs.df : 'all', q: '', mode: prefs.dm === 'sale' ? 'sale' : 'cost' };
		let src = mem['diff|' + st] || null, md = null, list = ST.stocktakes() || null;
		let autoF = !prefs.df;   // V74: أول مرة (بلا اختيار محفوظ) قائمة الشغل «بحاجة تطبيق» هي الافتراضية
		const busy = {}, typed = {}, me = (ST.session() || {}).counter || {};

		// «diff» = قائمة الشغل: فيها فرق ولم يُطبَّق (نفس رقم البلاطة؛ قبل V72 = كل الفروقات؛ V74 اسمها «بحاجة تطبيق») ·
		// «done» = المُطبَّق (V72 بس) · «rc» = مطلوب إعادة عدّ (V74 بس)
		const fOf = () => ((ui.f === 'done' && !md.ap) || (ui.f === 'rc' && !md.cx) ? 'diff' : ui.f);
		const pass = (x, qn) => {
			const f = fOf(), dd = x.d != null && x.d !== 0;
			// V110: «كمية مفتوحة» بيبين بـ«الكل» بس (مش ناقص عدّ ولا فرق)
			if (x.oq && f !== 'all') return false;
			return (f === 'diff' ? dd && !x.ap : f === 'done' ? !!x.ap : f === 'todo' ? x.q == null : f === 'rc' ? x.rc : true) && (!qn || x.nm.indexOf(qn) >= 0);
		};
		// خانة «مُطبَّق؟»: زر تبديل؛ المُطبَّق «✓ مُطبَّق» + «بتاريخ … بواسطة …»
		function apCell(x) {
			const a = x.ap || x.apOld, when = a ? 'بتاريخ ' + esc(dm(a.at)) + ' بواسطة ' + esc(a.by || '—') : '';
			if (!x.ap && (x.d == null || x.d === 0)) return '';
			return '<button class="btn btn-sm m-apb' + (x.ap ? ' on' : ' btn-ghost') + '" data-act="ap" data-k="' + esc(x.k) + '" aria-pressed="' + !!x.ap + '"' + (busy[x.k] ? ' disabled' : '') + '>' +
				(x.ap ? '✓ مُطبَّق' : 'علّم مُطبَّق') + '</button>' + (busy[x.k] ? '<div class="m-sub">عم يحفظ…</div>' : x.ap ? '<div class="m-sub">' + when.replace(' بواسطة ', '<br>بواسطة ') + '</div>' :
				x.apOld ? '<div class="m-sub">انعلّم على عدّ أقدم (' + when + ') — في عدّ أحدث</div>' : '') +
				(x.ap && x.ap.note && !busy[x.k] ? '<div class="m-sub">' + esc(x.ap.note) + '</div>' : '');
		}
		// V74: ليش ما في «طبّق ±N» تلقائي لهالصنف
		function why(x, c) {
			const r = [];
			if (c.rc) r.push('مطلوب إعادة عدّ');
			if (c.ad != null) r.push('انطبّق عليه تصحيح من قبل على نفس العدّ (' + esc(sgnTxt(c.ad)) + ')');
			if (c.mc) r.push('حدا عدّل الكمية بإيده بعد العدّ (' + N(c.mc) + (c.mc === 1 ? ' مرة' : ' مرات') + (c.mn ? '، صافي ' + signed(Number(c.mn)) : '') + ')');
			if (c.bn) r.push('انضافت بضاعة بعد العدّ (' + N(c.bn) + ' قطعة)');
			if (c.lag_min != null && c.lag_min > 2) r.push('العدّ وصل للسيرفر متأخر (بعد ' + esc(dur(c.lag_min)) + ')');
			if (c.sq == null) r.push('ما في رقم نظام وقت العدّ');
			else if (x.d != null && x.d !== Math.round(x.d)) r.push('الفرق فيه كسور');
			else if (c.cur != null && x.d != null && c.cur + x.d < 0) r.push('النقص أكبر من رقم النظام هلق');
			return 'ما في اقتراح تلقائي' + (r.length ? ': ' + r.join(' · ') : '') + '. عدّ الرف هلق واكتب الرقم — منحسب الفرق من «النظام هلق» (' + N(c.cur) + ').';
		}
		// V74: خانة «التطبيق»: «طبّق ±N» أو «الكمية الصحيحة الآن»، و«علّم مُطبَّق» للي انصلح برّا
		function applyCell(x) {
			const c = x.cx, k = x.k, ek = esc(k);
			if (busy[k] === 'apply') return '<div class="m-sub">عم يطبّق…</div>';
			if (x.rc && !x.ap && (x.q == null || x.d == null || x.d === 0)) return '<div class="m-why">مطلوب إعادة عدّ — عدّوه من الورقة</div>' + apCell(x);
			if (x.ap || x.q == null || x.d == null || x.d === 0) return apCell(x);
			if (!c) return '<div class="m-sub">حدّث الأرقام لتطبّق هالفرق</div>' + apCell(x);
			if (c.cur == null) return '<div class="m-sub">المنتج مو موجود بالنظام</div>' + apCell(x);
			if (c.sg != null && c.sg === x.d) {
				return '<button class="btn btn-sm btn-primary m-apb" data-act="apply" data-k="' + ek + '"' + (busy[k] ? ' disabled' : '') + '>طبّق <span dir="ltr">' + esc(sgnTxt(c.sg)) +
					'</span></button><div class="m-sub">رح يصير ' + N(c.cur + c.sg) + ' بدل ' + N(c.cur) + '</div>' + apCell(x);
			}
			return '<div class="m-why">' + why(x, c) + '</div><div class="m-sub m-mt">الكمية الصحيحة الآن:</div><div class="m-arow"><input class="m-ain" data-act="aq" data-k="' + ek +
				'" inputmode="numeric" autocomplete="off" dir="ltr" placeholder="من الرف" aria-label="' + esc('الكمية الصحيحة الآن — ' + x.label) + '" value="' + esc(typed[k] || '') + '"' + (busy[k] ? ' disabled' : '') + '>' +
				b('applyq', 'طبّق', 'btn-primary', ' data-k="' + ek + '"' + (busy[k] ? ' disabled' : '')) + '</div>' + apCell(x);
		}
		function tableHtml() {
			const qn = ST.norm(ui.q), ap = md.ap;
			let h = '', shown = 0;
			md.groups.forEach((g) => {
				const rs = g.rows.filter((x) => pass(x, qn));
				if (!rs.length) return;
				shown += rs.length;
				h += '<tr class="m-g"><td colspan="' + (ap ? 7 : 6) + '"><span class="m-gs"><b>' + esc(g.name) + '</b> <span class="m-sub">انعدّ ' + N(g.counted) + ' من ' + N(g.n) +
					(g.sum ? ' · الفرق ' + signed(g.sum) : '') + (g.money ? ' · ' + money(g.money) : '') + (g.apN ? ' · مُطبَّق ' + N(g.apN) : '') + '</span></span></td></tr>';
				rs.forEach((x) => {
					if (x.oq) {
						h += '<tr class="m-oq"><td><div class="m-nm">' + esc(x.label) + (x.h ? ' ' + chip('مخفي', 'chip-muted') : '') + '</div></td><td class="num" colspan="5"><span class="m-oqt">كمية مفتوحة — ما بتنعد</span></td>' +
							(ap ? '<td></td>' : '') + '</tr>';
						return;
					}
					h += '<tr' + (x.ap ? ' class="m-apd"' : '') + '><td><div class="m-nm">' + esc(x.label) + (x.h ? ' ' + chip('مخفي', 'chip-muted') : '') + '</div><div class="m-sub">' +
						(x.q != null ? esc(x.by) + (x.t != null ? ' · ' + esc(md.oneDay ? ST.fmtTime(x.t) : ST.fmtDateTime(x.t)) : '') : x.cleared ? 'انمسح العدّ' : 'لسا ما انعدّ') +
						(x.lag ? ' · <span class="m-pos">انبعت بعد ' + esc(dur(x.lag / 60000)) + '</span>' : '') +
						'</div></td><td class="num"' + (hasExpr(x.e, x.q) ? ' title="' + esc(x.e) + '"' : '') + '><b>' + N(x.q) + '</b></td><td class="num">' + N(x.sq) +
						'</td><td class="num">' + N(x.now) + '</td><td class="num">' + signed(x.d) + '</td><td class="num"' + (x.u != null && x.u > 0 ? ' title="' + (ui.mode === 'sale' ? 'سعر البيع' : 'التكلفة') +
						' للقطعة: ' + esc(ST.fmtNum(x.u)) + '"' : '') + '>' + (x.d ? money(x.m, true) + (x.est ? '<div class="m-est">تقديري</div>' : '') : x.d === 0 ? money(0) : '') + '</td>' +
						(ap ? (md.cx ? '<td class="m-apc m-apx">' + applyCell(x) : '<td class="m-apc">' + apCell(x)) + '</td>' : '') + '</tr>';
				});
			});
			const f = fOf();
			if (!shown) return '<div class="empty">' + (qn ? 'ما في نتائج' : f === 'diff' && md.t.apN ? 'كل الفروقات انطبّقت' : f === 'diff' ? 'ما في فروقات بالمعدود لهلق' :
				f === 'done' ? 'لسا ما حدا علّم شي «مُطبَّق»' : f === 'todo' ? 'كل شي انعدّ' : f === 'rc' ? 'ما في منتجات مطلوب إعادة عدّها' : 'ما في منتجات') + '</div>';
			return '<div class="m-sub">عم يبين ' + N(shown) + ' من ' + N(md.t.items) + '</div><div class="table-wrap"><table class="table m-t m-dt' + (ap ? ' m-dta' : '') + (md.cx ? ' m-dtx' : '') + '"><thead><tr><th>الاسم</th>' +
				'<th class="num">المعدود</th><th class="num">النظام وقت الإرسال</th><th class="num">النظام هلق</th><th class="num">الفرق</th><th class="num">فرق المصاري (ل.س)</th>' + (ap ? '<th>' + (md.cx ? 'التطبيق' : 'مُطبَّق؟') + '</th>' : '') + '</tr></thead><tbody>' + h +
				'</tbody></table></div><div class="m-sub m-mt">الفرق = المعدود − النظام وقت الإرسال. كمية النظام بتنأخد لحظة ما يوصل العدّ للسيرفر (مو لحظة الكتابة)، فإذا صار بيع بين العدّ والإرسال، ' +
				'أو كان في الطلبات المفتوحة شي لسا ما انجهّز (منقوص من النظام وبضاعته بعدها عالرف)، بيطلع فرق زيادة مو حقيقي — جهّزوا الطلبات المفتوحة قبل العدّ. «النظام هلق» بيختلف إذا صار بيع أو إدخال بضاعة بعد الإرسال.' +
				'<br>«انبعت بعد …» = العدّ وصل متأخر (الجهاز كان بلا نت)، فلقطة النظام مو لحظة العدّ وفرقه ممكن يكون غلط — عدّه من جديد أو قارن مع «النظام هلق» قبل ما تصلّح.' +
				(ap && !md.cx ? '<br>«مُطبَّق» = حدا صلّح الكمية بلوحة التحكم — علّم المنتج أول ما تصلّحه مشان ما ينصلّح مرتين، واشتغلوا من «فيها فرق ولم يُطبَّق» بس. المُطبَّق بيطلع من «فيها فرق ولم يُطبَّق» ومن مجاميع النقص والزيادة (بتلاقيه تحت «مُطبَّق»)، وإذا انعدّ من جديد بيرجع يبين فرقه الجديد.' : '') +
				(md.cx ? '<br>اشتغلوا من «بحاجة تطبيق» صنف صنف. «طبّق ±N» بيطلع بس إذا ما في شي غيّر رقم النظام بعد العدّ (ما حدا عدّل بإيده، ما انضافت بضاعة، والعدّ وصل عالوقت): ' +
					'بيغيّر المخزون فوراً — الزيادة على أحدث دفعة تكلفتها صحيحة والنقص من أقدم الدفعات (متل البيع) — وبيعلّم الصنف «مُطبَّق». إذا رقم النظام تغيّر من وقت ما فتحت الشاشة ما بينطبّق شي وبتتحدّث الأرقام. غير هيك بيطلع مربّع «الكمية الصحيحة الآن»: ' +
					'عدّ الرف هلق واكتب الرقم، ومنحسب الفرق من «النظام هلق». «علّم مُطبَّق» لحالها = انصلح بلوحة التحكم، وما بتغيّر المخزون. ' +
					'التطبيق بدّه إنترنت وما بينطبّق مرتين على نفس العدّ؛ وإذا انعدّ الصنف من جديد بيرجع يبين فرقه الجديد. «مطلوب إعادة عدّ» = صنف انعدّل بإيد قبل — عدّوه من جديد من الورقة قبل ما تطبّقوا.' : '') +
				'<br>فرق المصاري = الفرق × ' + (ui.mode === 'sale' ? 'سعر البيع' : 'تكلفة القطعة') + ' لحظة العدّ. «تقديري» = الإدخال أقدم من هالميزة فانحسب عالسعر الحالي.</div>';
		}
		function tilesHtml() {
			const t = md.t, mm = ui.mode === 'sale' ? 'بسعر البيع' : 'بالتكلفة';
			return tile('انعدّ', N(t.counted), 'من ' + N(t.items) + ' · ' + pct(t.counted, t.items) + '%' + (t.oqN ? ' · ' + N(t.oqN) + ' كمية مفتوحة ما بتنعد' : '')) + tile('لسا ما انعدّ', N(t.todo), '') +
				tile('فيها فرق', N(t.diffN), N(t.same) + ' مطابق' + (md.ap ? ' · بدون المُطبَّق' : '')) +
				(md.ap ? tile('مُطبَّق', N(t.apN), t.apN ? 'صافي ' + money(t.apM) + ' · برّا المجاميع' : 'لسا ما حدا علّم شي') : '') +
				(md.cx ? tile('مطلوب إعادة عدّ', N(t.rcN), t.rcN ? 'عدّوهن من جديد قبل التطبيق' : 'ما في', t.rcN ? 'm-pos' : '') : '') +
				tile('مجموع النقص', t.neg ? '<span dir="ltr">−' + N(t.neg) + '</span>' : '0', N(t.negN) + ' منتج', t.neg ? 'm-neg' : '') +
				tile('مجموع الزيادة', t.pos ? '<span dir="ltr">+' + N(t.pos) + '</span>' : '0', N(t.posN) + ' منتج', t.pos ? 'm-pos' : '') +
				tile('قيمة النقص', t.negM ? money(-t.negM) : '0', mm, t.negM ? 'm-neg' : '') +
				tile('قيمة الزيادة', t.posM ? money(t.posM) : '0', mm, t.posM ? 'm-pos' : '') +
				tile('صافي فرق المصاري', money(Math.round(t.posM - t.negM)), (t.noPrice ? N(t.noPrice) + ' منتج بلا سعر ما انحسب' : 'زيادة − نقص') + (t.est ? ' · ' + N(t.est) + ' تقديري' : ''), '');
		}
		function draw() {
			ui.f = fOf();
			const s = (list || []).filter((x) => x.id === st)[0] || { id: st, name: src.ch.name, status: src.ch.status };
			root.innerHTML = '<div class="m-head">' + stHead(s) + '<div class="m-bar">' + picker(list, st, s) + b('refresh', 'تحديث', 'btn-ghost') + b('csv', 'تصدير CSV') +
				goB('#/m/stats/' + st, 'الإحصائيات', 'btn-ghost') + '</div></div><div class="tiles" data-part="tiles">' + tilesHtml() +
				'</div><div class="m-sub m-mt">آخر تحديث: ' + esc(ST.fmtTime(src.ch.server_now || Date.now())) + '</div>' +
				(src.cxErr ? '<div class="m-note m-mt">ما قدرنا نجيب معلومات «طبّق» (' + esc(src.cxErr) + ') — الفروقات تحت صحيحة، بس التطبيق مخفي. اضغط «تحديث».</div>' : '') +
				'<div class="m-head m-mt">' +
				seg('f', md.cx ? [['all', 'الكل'], ['diff', 'بحاجة تطبيق'], ['rc', 'مطلوب إعادة عدّ'], ['done', 'مُطبَّق'], ['todo', 'لسا ما انعدّ']]
					: [['all', 'الكل'], ['diff', md.ap ? 'فيها فرق ولم يُطبَّق' : 'فيها فرق']].concat(md.ap ? [['done', 'مُطبَّق']] : [], [['todo', 'لسا ما انعدّ']]), fOf()) +
				seg('dm', [['cost', 'بالتكلفة'], ['sale', 'بسعر البيع']], ui.mode) +
				'<input class="m-in" data-act="q" type="search" placeholder="دوّر: اسم، باركود، شركة" autocomplete="off" value="' + esc(ui.q) + '"></div><div data-part="table">' + tableHtml() + '</div>';
		}
		function build() {
			const cat = ST.catalog();
			if (!cat) throw { code: 'NETWORK' };
			if (src.ap === undefined) src.ap = apMap(src.ch);
			if (src.cx === undefined) src.cx = null;
			if (autoF && src.cx && src.ap) { ui.f = 'diff'; autoF = false; }
			md = buildDiff(cat, (src.ch && src.ch.rows) || [], (src.sys && src.sys.items) || [], ui.mode, src.ap, src.cx);
		}
		// V74: «النظام هلق» بعد التطبيق (من جواب السيرفر)
		function setNow(k, q) {
			((src.sys && src.sys.items) || []).forEach((a) => { if (a && a.length && key(a[0], a[1]) === k) a[2] = q; });
		}
		// بعد تبديل «مُطبَّق»: المجاميع + الجدول بس (التمرير الأفقي للجدول بيضل مكانه)
		function rebuild() {
			build();
			setPart(root, 'tiles', tilesHtml());
			const w = $(root, '.table-wrap'), sl = w ? w.scrollLeft : 0;
			setPart(root, 'table', tableHtml());
			const w2 = $(root, '.table-wrap');
			if (w2 && sl) w2.scrollLeft = sl;
		}
		// V74: سياق «طبّق». الدالة غايبة (V74 مو مطبّق) ⇒ null بصمت؛ خطأ تاني ⇒ الشاشة بتشتغل بلا تطبيق + ملاحظة
		const ctxCall = () => ST.rpc('stocktake_apply_context', { p_stocktake_id: st }).then((r) => (Array.isArray(r) ? r : null), (e) => {
			const c = e && e.code;
			if (c === 'PGRST202' || c === 'HTTP_404') return null;
			if (c === 'SESSION_INVALID' || c === 'NETWORK') throw e;
			return { err: String(c || 'خطأ').replace(/^HTTP_/, '') };
		});
		const load = loader(m, () => Promise.all([ST.rpc('stocktake_changes', { p_stocktake_id: st }), ST.rpc('stocktake_system_qty', {}),
			ST.catalog() ? null : ST.reloadCatalog(), list ? null : stList().catch(() => null), ctxCall()]), (r) => {
			if (r[3]) list = r[3];
			src = mem['diff|' + st] = { ch: r[0] || {}, sys: r[1] || {}, ap: apMap(r[0]), cx: cxMap(r[4]), cxErr: r[4] && r[4].err ? r[4].err : null };
			build();
			draw();
		});
		const search = debounce(() => { if (m.alive() && md) setPart(root, 'table', tableHtml()); }, 200);
		m.click.f = (a) => { ui.f = a.getAttribute('data-v'); autoF = false; setPref('df', ui.f); pressed(a); setPart(root, 'table', tableHtml()); };
		// V74: تطبيق فرق صنف عالمخزون — تأكيد بيقول شو رح يصير، بلا تفاؤل (المخزون ما بينعرض قبل جواب السيرفر)
		function doApply(k, delta, viaInput) {
			const x = md && md.byK[k], c = x && x.cx;
			if (!x || !c || busy[k] || x.ap || c.cur == null) return;
			if (typeof navigator !== 'undefined' && navigator.onLine === false) { ST.toast(NEEDNET_AP, 'warn'); return; }
			const from = Number(c.cur), to = from + delta, f = (n) => ST.fmtNum(n);
			if (to < 0) { ST.toast('الكمية الناتجة أقل من صفر — حدّث الأرقام', 'warn'); return; }
			const how = delta > 0 ? 'الزيادة بتنضاف على أحدث دفعة تكلفتها صحيحة (أو دفعة جديدة بتكلفة المنتج إذا ما في).'
				: delta < 0 ? 'النقص بينسحب من أقدم الدفعات أول (متل البيع).' : 'ما بيتغيّر شي بالمخزون.';
			const msg = '«' + x.label + '» — ' + (viaInput ? 'الكمية الصحيحة الآن ' + f(to) + '. ' : 'المعدود ' + f(x.q) + ' ناقص النظام وقت الإرسال ' + f(x.sq) + ' = ' + sgnTxt(delta) + '. ') +
				(delta ? 'رح يصير رقم النظام ' + f(to) + ' بدل ' + f(from) + ' (' + sgnTxt(delta) + '). ' : 'رقم النظام ' + f(from) + ' صحيح. ') + how + ' وبعدها بينعلّم «مُطبَّق».';
			ST.confirm(msg, { okText: delta ? 'طبّق' : 'علّمه مُطبَّق' }).then((y) => {
				if (!y || busy[k] || !m.alive()) return;
				busy[k] = 'apply';
				rebuild();
				// p_expect_qty = «النظام هلق» اللي انحسب منه الفرق: إذا تغيّر (بيع أو تصليح بلوحة التحكم) السيرفر بيرفض QTY_CHANGED
				ST.rpc('stocktake_apply_correction', { p_stocktake_id: st, p_product_id: x.p, p_variant_id: x.v || null, p_entry_id: x.rid, p_delta: delta, p_note: null,
					p_expect_qty: from }).then((r) => {
					delete busy[k];
					if (r && r.already) {
						const it = r.item || {};
						notice('كان مُطبَّق من قبل', 'هالفرق كان مُطبَّق أو معلَّم «مُطبَّق» من قبل (' + (it.by || '—') + ' — ' + (it.at != null ? ST.fmtDateTime(it.at) : '—') +
							')، فما غيّرنا شي بالمخزون. رح نحدّث الأرقام.');
						if (m.alive()) load();
						return;
					}
					const after = r && r.qty_after != null ? Number(r.qty_after) : to;
					if (src.ap && r && r.item) src.ap[k] = r.item;
					setNow(k, after);
					c.cur = after; c.ap = true; c.ad = (c.ad || 0) + delta; c.sg = null;
					delete typed[k];
					ST.toast(delta ? 'تمام — صار رقم النظام ' + f(after) + ' وانعلّم مُطبَّق' : 'تمام — انعلّم مُطبَّق', 'ok');
					if (after !== to) notice('انتبه: الرقم تغيّر بالنص', 'صار رقم النظام ' + f(after) + ' مو ' + f(to) + ' — تغيّر رقم النظام بين ما فتحت الشاشة وهلق (بيع أو تعديل). الفرق ' +
						sgnTxt(delta) + ' انطبّق على الرقم الجديد. إذا الرف مو متل الرقم، اكتب «الكمية الصحيحة الآن» بعد ما تشيل العلامة.');
					if (m.alive()) rebuild();
				}, (e) => {
					delete busy[k];
					const code = e && e.code;
					if (code === 'NETWORK') notice('انقطع النت', LOSTNET_AP);
					else if (code === 'STALE' || code === 'NO_COUNT') notice('في عدّ أحدث لهالمنتج', 'وصل عدّ أحدث لـ«' + x.label + '» بعد ما فتحت الشاشة، فما طبّقنا شي. رح نحدّث الأرقام — شوف الفرق الجديد قبل ما تطبّق.');
					else if (code === 'QTY_CHANGED') notice('رقم النظام تغيّر', 'رقم النظام لـ«' + x.label + '» تغيّر من وقت ما فتحت الشاشة (انباع شي أو حدا صلّحه بلوحة التحكم)، فما طبّقنا شي. ' +
						'رح نحدّث الأرقام — راجع الصف: إذا حدا صلّحه بإيده بيختفي «طبّق ±N» وبتكتب «الكمية الصحيحة الآن» من الرف.');
					else if (code === 'NOT_ENOUGH_STOCK') notice('ما في كمية كافية', 'رقم النظام هلق أقل من النقص اللي بدك تطبّقه (يمكن انباع من وقت ما فتحت الشاشة)، فما تغيّر شي. اضغط «تحديث» واكتب «الكمية الصحيحة الآن» من الرف.');
					else if (code === 'NO_COST') notice('ما في تكلفة صحيحة', 'ما فينا نطبّق هالفرق: تكلفة الدفعة اللي رح تصير أول دفعة (أو تكلفة المنتج لدفعة جديدة) فاضية أو 1 ل.س — هيك بيخرب سعر البيع والأرباح. ' +
						'صلّح التكلفة بلوحة التحكم (الدفعات) وارجع طبّق. ما تغيّر شي.');
					else fail(e);
					if (!m.alive()) return;
					if (code === 'STALE' || code === 'NO_COUNT' || code === 'QTY_CHANGED') load(); else rebuild();
				});
			});
		}
		m.click.apply = (a) => {
			const k = a.getAttribute('data-k'), x = md && md.byK[k];
			if (x && x.cx && x.cx.sg != null && x.cx.sg === x.d) doApply(k, x.cx.sg, false);
		};
		m.click.applyq = (a) => {
			const k = a.getAttribute('data-k'), x = md && md.byK[k];
			if (!x || !x.cx || x.cx.cur == null) return;
			const inp = $$(root, 'input[data-act="aq"]').filter((n) => n.getAttribute('data-k') === k)[0];
			const s = latin(inp && inp.value != null ? inp.value : typed[k] || '').trim();
			if (!/^\d{1,6}$/.test(s)) { ST.toast('اكتب الكمية اللي عالرف هلق: رقم صحيح بلا كسور', 'warn'); return; }
			const delta = parseInt(s, 10) - Number(x.cx.cur);
			if (Math.abs(delta) > 100000) { ST.toast(ERR.BAD_QTY, 'warn'); return; }
			typed[k] = s;
			doApply(k, delta, true);
		};
		m.input.aq = (a) => { typed[a.getAttribute('data-k')] = a.value; };
		on(root, 'keydown', (ev) => {
			const t = ev.target;
			if (ev.key === 'Enter' && t && t.getAttribute && t.getAttribute('data-act') === 'aq' && m.alive()) { ev.preventDefault(); m.click.applyq(t); }
		});
		m.click.dm = (a) => { ui.mode = a.getAttribute('data-v') === 'sale' ? 'sale' : 'cost'; setPref('dm', ui.mode); build(); draw(); };
		// تبديل «مُطبَّق» — متفائل (يبين فوراً) ويرجع لورا إذا فشل؛ بلا نت ما منبعت شي
		m.click.ap = (a) => {
			const k = a.getAttribute('data-k'), x = md && md.byK[k];
			if (!x || busy[k] || !src.ap || (!x.ap && (x.d == null || x.d === 0))) return;
			if (typeof navigator !== 'undefined' && navigator.onLine === false) { ST.toast(NEEDNET, 'warn'); return; }
			const on = !x.ap, ad = x.cx && x.cx.ad != null && x.cx.ad !== 0 ? x.cx.ad : null;
			// V74: إذا الفرق انطبّق عالمخزون من هون، شيل العلامة ما بيرجّع المخزون — لازم ينقال بوضوح
			(on ? Promise.resolve(true) : ST.confirm(ad != null
				? 'انتبه: فرق «' + x.label + '» انطبّق عالمخزون من موقع الجرد (' + sgnTxt(ad) + '). شيل العلامة ما بيرجّع المخزون — بس بيرجّع الصنف لـ«بحاجة تطبيق». ' +
					'إذا التصحيح كان غلط، شيل العلامة واكتب «الكمية الصحيحة الآن» من الرف.'
				: 'بدك تشيل علامة «مُطبَّق» عن «' + x.label + '»؟ رح يرجع يبين بـ«' + (md.cx ? 'بحاجة تطبيق' : 'فيها فرق ولم يُطبَّق') + '».',
			{ okText: 'شيل العلامة', danger: ad != null })).then((y) => {
				if (!y || busy[k] || !m.alive()) return;
				const prev = src.ap[k], mine = on ? { p: x.p, v: x.v, d: x.d, by: me.name || '', cid: me.id, at: Date.now(), eid: x.rid } : null;
				busy[k] = 1;
				if (on) src.ap[k] = mine; else delete src.ap[k];
				rebuild();
				// p_entry_id = العدّ اللي عالشاشة: إذا وصل عدّ أحدث السيرفر بيرفض (STALE) بدل ما يعلّم فرق ما حدا شافه
				ST.rpc('stocktake_mark_applied', { p_stocktake_id: st, p_product_id: x.p, p_variant_id: x.v || null, p_applied: on, p_delta: on ? x.d : null, p_note: null,
					p_entry_id: on ? x.rid : null }).then((r) => {
					delete busy[k];
					const it = r && r.item;
					if (on && it && src.ap) src.ap[k] = it;
					if (r && r.already && it) {
						const when = (it.by || '—') + ' — ' + ST.fmtDateTime(it.at);
						if (it.cid && it.cid === me.id) notice('كان مُعلَّم «مُطبَّق» من قبل', 'هالفرق كان معلَّم «مُطبَّق» من قبل من نفس الحساب (' + when + '). إذا انت اللي علّمته (ضغطت مرتين أو انقطع النت) ما في شي تعمله. ' +
							'إذا حدا تاني عالحساب صلّحه قبلك وانت هلق صلّحته مرة تانية بلوحة التحكم، رجّع تصليحك.');
						else notice('انتبه: كان مُطبَّق من قبل', 'هالفرق صلّحه ' + when + '. إذا انت هلق عدّلت المخزون بلوحة التحكم، رجّع تعديلك — وإلا بينصلّح مرتين.');
					} else ST.toast(on ? 'تمام — انعلّم مُطبَّق' : 'انشالت علامة «مُطبَّق»', 'ok');
					if (!m.alive()) return;
					if (on && it && it.eid !== x.rid) load(); else rebuild();   // في عدّ أحدث عالسيرفر → حدّث
				}, (e) => {
					delete busy[k];
					const c = e && e.code, again = c === 'STALE' || c === 'NO_COUNT';
					// منرجّع لورا بس إذا ما حدا غيّر العلامة بالنص (مثلاً «تحديث» جاب نسخة أحدث)
					if (src.ap && (on ? src.ap[k] === mine : !src.ap[k])) { if (prev) src.ap[k] = prev; else delete src.ap[k]; }
					if (c === 'NETWORK') ST.toast(LOSTNET, 'err');
					else if (c === 'STALE') notice('في عدّ أحدث لهالمنتج', 'وصل عدّ أحدث لـ«' + x.label + '» بعد ما فتحت الشاشة، فما علّمناه. رح نحدّث الأرقام: ' +
						'قارن الفرق الجديد مع «النظام هلق» — إذا تصليحك بيغطّيه علّمه «مُطبَّق»، وإلا صلّح الباقي بس.');
					else fail(e);
					if (!m.alive()) return;
					if (again) load(); else rebuild();
				});
			});
		};
		m.click.csv = () => {
			const qn = ST.norm(ui.q), ap = md.ap, rows = [['الشركة', 'المنتج', 'النوع', 'القسم', 'الباركود', 'المعدود', 'النظام وقت الإرسال', 'النظام هلق', 'الفرق', 'تكلفة القطعة وقت العدّ', 'فرق المصاري بالتكلفة', 'سعر البيع وقت العدّ', 'فرق المصاري بسعر البيع', 'عدّه', 'وقت العدّ']
				.concat(ap ? ['مُطبَّق', 'الفرق المُطبَّق', 'طبّقه', 'وقت التطبيق'] : [],
					md.cx ? ['الفرق المقترح', 'تعديلات يدوية بعد العدّ', 'صافي التعديلات اليدوية', 'بضاعة جديدة بعد العدّ', 'مطلوب إعادة عدّ', 'تأخر الإرسال (د)', 'مجموع الدفعات', 'انطبّق عالمخزون'] : [])];
			md.groups.forEach((g) => g.rows.forEach((x) => {
				const a = x.ap || x.apOld, c = x.cx;
				if (x.oq) return;   // V110: المفتوح ما بينعد — برّا ملف الفروقات
				if (pass(x, qn)) rows.push([g.name, x.pn, x.vn, x.c, x.b, raw(x.q), raw(x.sq), raw(x.now), raw(x.d), raw(x.uc), raw(x.mc), raw(x.up), raw(x.ms), x.q != null ? x.by : '', x.q != null && x.t != null ? ST.fmtStamp(x.t) : '']
					.concat(ap ? [x.ap ? 'نعم' : x.apOld ? 'على عدّ أقدم' : '', a ? raw(a.d) : '', a ? a.by || '' : '', a && a.at != null ? ST.fmtStamp(a.at) : ''] : [],
						md.cx ? (c ? [raw(c.sg), raw(c.mc), raw(c.mn), raw(c.bn), c.rc ? 'نعم' : '', raw(c.lag_min), raw(c.bs), raw(c.ad)] : ['', '', '', '', x.rc ? 'نعم' : '', '', '', '']) : []));
			}));
			ST.download(fname('جرد-' + (stName(st) || src.ch.name || '') + '-' + ST.fmtStamp(Date.now()).slice(0, 10)), ST.csvText(rows));
		};
		m.change.pick = (a) => ST.go('#/m/diff/' + a.value);
		m.input.q = (a) => { ui.q = a.value; search(); };
		root.innerHTML = LOADING;
		if (src && ST.catalog()) { build(); m.has = true; draw(); }
		load();
	},
};

// === 6. الشركات ===
// local overlay of product→company changes so quick assigns show instantly; dropped once the catalog reload lands
const overlay = {};
let oseq = 0, reloadT = 0;
function queueReload(after) {
	clearTimeout(reloadT);
	reloadT = setTimeout(() => {
		const upto = oseq;
		ST.reloadCatalog().then(() => {
			Object.keys(overlay).forEach((p) => { if (overlay[p].seq <= upto) delete overlay[p]; });
			after();
		}, () => ST.toast('انحفظ، بس ما قدرت حدّث القائمة — رح تتحدّث بعدين', 'warn'));
	}, 1200);
}
// same rule as the server: padded normalized name/alias inside the padded product name; longest wins, tie → company name
function autoCompany(cat, name) {
	const hay = ' ' + ST.norm(name) + ' ';
	let best = null, len = 0;
	(cat.companies || []).forEach((c) => [c.name].concat(c.a || []).forEach((a) => {
		const k = ST.norm(a);
		if (k && hay.indexOf(' ' + k + ' ') >= 0 && (k.length > len || (k.length === len && cmpAr(c.name, best.name) < 0))) { best = c; len = k.length; }
	}));
	return best ? best.id : null;
}

const Companies = {
	title: () => 'الشركات',
	unmount,
	render(el) {
		const m = mount(el), root = m.root, ui = { tab: ['cos', 'none', 'manual'].indexOf(prefs.ct) >= 0 ? prefs.ct : 'cos', q: '' };
		let prods = [], pmap = {};
		const sortedCos = (cat) => (cat.companies || []).slice().sort((x, y) => cmpAr(x.name, y.name));

		function products(cat) { // one row per product (company is per product; variants inherit)
			const out = [];
			pmap = {};
			(cat.items || []).forEach((it) => {
				if (pmap[it.p]) { pmap[it.p].vars += it.v ? 1 : 0; return; }
				const o = overlay[it.p];
				const p = { p: it.p, n: String(it.n || it.vn || ''), c: it.c || '', b: it.b || '', h: !!it.h, s: o ? o.s : it.s || null, sm: o ? o.sm : it.sm ? 1 : 0, vars: it.v ? 1 : 0 };
				p.k = ST.norm(p.n + ' ' + p.b + ' ' + p.c);
				pmap[it.p] = p; out.push(p);
			});
			return out;
		}
		function prodRow(p, manual) {
			const sub = [p.c, p.b].filter(Boolean).map(esc).concat(p.vars ? [N(p.vars) + ' أنواع'] : []).join(' · ');
			return '<div class="list-item m-li"><div class="m-grow"><div class="m-nm">' + esc(p.n) + (p.h ? ' ' + chip('مخفي', 'chip-muted') : '') + '</div>' +
				(sub ? '<div class="m-sub">' + sub + '</div>' : '') + (manual ? '<div class="m-sub">' + (p.s ? 'محددة على: <b>' + esc(ST.companyName(p.s)) + '</b>' : 'محددة: بدون شركة') + '</div>'
				: p.sm ? '<div class="m-sub">محددة يدوياً: بدون شركة</div>' : '') + '</div><div class="m-acts">' + b('assign', manual ? 'غيّر' : 'حطها بشركة', '', ' data-p="' + esc(p.p) + '"') +
				(p.sm ? b('auto', 'رجّعها تلقائي', 'btn-ghost', ' data-p="' + esc(p.p) + '"') : '') + '</div></div>';
		}
		function bodyHtml() {
			const cat = ST.catalog(), q = ST.norm(ui.q), manual = ui.tab === 'manual';
			if (ui.tab === 'cos') {
				const cos = sortedCos(cat).filter((c) => !q || (ST.norm(c.name) + ' ' + (c.a || []).join(' ')).indexOf(q) >= 0);
				if (!cos.length) return '<div class="empty">' + (q ? 'ما في شركة بهالاسم' : 'ما في شركات لسا — زيد أول شركة') + '</div>';
				return '<div class="list">' + cos.map((c) => '<div class="list-item m-li" role="button" tabindex="0" data-act="edit" data-id="' + esc(c.id) + '"><div class="m-grow"><div class="m-nm">' +
					esc(c.name) + '</div>' + (c.a && c.a.length ? '<div class="m-sub">كمان: ' + c.a.map(esc).join(' · ') + '</div>' : '') + '</div>' +
					(c.n ? chip(N(c.n) + ' منتج') : chip('ولا منتج', 'chip-muted')) + '</div>').join('') + '</div>';
			}
			const rows = prods.filter((p) => (manual ? p.sm : !p.s) && (!q || p.k.indexOf(q) >= 0));
			if (!rows.length) return '<div class="empty">' + (q ? 'ما في نتائج' : manual ? 'ما في منتجات محددة يدوياً' : 'كل المنتجات إلها شركة') + '</div>';
			if (manual) return '<div class="list">' + rows.sort((x, y) => cmpAr(ST.companyName(x.s), ST.companyName(y.s)) || cmpAr(x.n, y.n)).map((p) => prodRow(p, true)).join('') + '</div>';
			const byCat = {}, cats = [];
			rows.forEach((p) => { const c = p.c || 'بدون قسم'; if (!byCat[c]) { byCat[c] = []; cats.push(c); } byCat[c].push(p); });
			return '<div class="m-sub">ما لقينا اسم شركة بإسمها. الأسرع تزيد الشركة (أو اسم تاني إلها) بتبويب الشركات.</div>' +
				cats.sort(cmpAr).map((c) => '<div class="m-cat">' + esc(c) + ' <span class="m-sub">(' + N(byCat[c].length) + ')</span></div><div class="list">' +
				byCat[c].sort((x, y) => cmpAr(x.n, y.n)).map((p) => prodRow(p, false)).join('') + '</div>').join('');
		}
		function draw() {
			const cat = ST.catalog();
			if (!cat) { root.innerHTML = errBox({ code: 'NETWORK' }); return; }
			prods = products(cat);
			root.innerHTML = '<div class="m-head">' + seg('tab', [['cos', 'الشركات (' + N((cat.companies || []).length) + ')'], ['none', 'بدون شركة (' + N(prods.filter((p) => !p.s).length) + ')'],
				['manual', 'محددة يدوياً (' + N(prods.filter((p) => p.sm).length) + ')']], ui.tab) + '<div class="m-bar">' + b('new', '+ شركة جديدة', 'btn-primary') +
				b('refresh', 'تحديث', 'btn-ghost') + '</div></div><div class="m-head"><input class="m-in" data-act="q" type="search" autocomplete="off" placeholder="دوّر…" value="' +
				esc(ui.q) + '"></div><div data-part="body">' + bodyHtml() + '</div>';
		}
		const refresh = loader(m, () => ST.reloadCatalog(), draw);
		const again = (msg) => ST.reloadCatalog().then(() => { if (m.alive()) draw(); }, () => ST.toast(msg || 'ما قدرت حدّث القائمة', 'warn'));
		function setCompany(p, mode, cid, sh) {
			return ST.rpc('stocktake_set_product_company', { p_product_id: p.p, p_company_id: mode === 'set' ? cid : null, p_mode: mode }).then(() => {
				if (sh) sh.close();
				const cat = ST.catalog();
				overlay[p.p] = { seq: ++oseq, s: mode === 'set' ? cid : mode === 'auto' && cat ? autoCompany(cat, p.n) : null, sm: mode === 'auto' ? 0 : 1 };
				ST.toast(mode === 'set' ? 'انحطت بـ ' + ST.companyName(cid) : mode === 'auto' ? 'رجعت تلقائي' : 'صارت بدون شركة', 'ok');
				if (m.alive()) draw();
				queueReload(() => { if (m.alive()) draw(); });
			}).catch(fail);
		}
		function assignSheet(p) {
			const sh = ST.sheet('<div class="stack m-sheet"><div><div class="m-big">' + esc(p.n) + '</div><div class="m-sub">اختار الشركة' + (p.s ? ' — هلق: ' + esc(ST.companyName(p.s)) : '') +
				'</div></div><input class="m-in" data-act="cq" type="search" autocomplete="off" placeholder="دوّر على شركة"><div class="m-pick">' +
				sortedCos(ST.catalog() || {}).map((c) => '<button class="m-opt" data-act="pick" data-id="' + esc(c.id) + '" data-k="' + esc(ST.norm(c.name + ' ' + (c.a || []).join(' '))) + '">' +
				esc(c.name) + (c.id === p.s ? ' ✓' : '') + '</button>').join('') + '</div><div class="m-foot">' + B('none', 'خليها بدون شركة', 'btn-ghost') + B('newco', '+ شركة جديدة', 'btn-ghost') + '</div></div>');
			wire(sh.el, {
				click: {
					pick: (a) => { a.disabled = true; setCompany(p, 'set', a.getAttribute('data-id'), sh).then(() => { a.disabled = false; }); },
					none: () => setCompany(p, 'none', null, sh),
					newco: () => { sh.close(); editCo(null); },
				},
				input: { cq: (a) => { const q = ST.norm(a.value); $$(sh.el, '.m-opt').forEach((o) => { o.hidden = !!q && String(o.getAttribute('data-k')).indexOf(q) < 0; }); } },
			});
		}
		function editCo(c) {
			const al = c && c.a ? c.a.slice() : [];
			const sh = ST.sheet('<div class="stack m-sheet"><div class="m-big">' + (c ? 'تعديل شركة' : 'شركة جديدة') + '</div><div class="field"><label>اسم الشركة</label>' +
				'<input data-f="name" maxlength="60" autocomplete="off" placeholder="مثلاً: أبو محمود" value="' + esc(c ? c.name : '') + '"></div><div class="field">' +
				'<label>أسماء تانية بتنكتب فيها بالمنتجات</label><div class="m-chips" data-part="al"></div><div class="m-row m-mt"><input data-f="alias" data-act="alias" maxlength="40" ' +
				'autocomplete="off" placeholder="مثلاً: ابو محمود">' + b('add', 'زيد') + '</div></div><div class="m-sub">المنتج بينحط بالشركة إذا اسمها أو واحد من هالأسماء موجود ' +
				'بإسم المنتج ككلمة كاملة. الهمزات والتاء المربوطة والتشكيل ما بتفرق.' + (c ? ' عليها هلق: ' + N(c.n) + ' منتج.' : '') + '</div><div class="m-foot">' +
				(c ? B('del', 'حذف الشركة', 'btn-danger') : '<span></span>') + '<div class="m-bar">' + B('close', 'إلغاء', 'btn-ghost') + B('save', 'احفظ', 'btn-primary') + '</div></div></div>');
			const inp = () => $(sh.el, '[data-f="alias"]');
			const drawAl = () => setPart(sh.el, 'al', al.length ? al.map((a, i) => chip(esc(a) + '<button class="m-x" data-act="rm" data-i="' + i + '" aria-label="شيل">×</button>')).join('')
				: '<span class="m-sub">ما في — الاسم لحالو بيكفي غالباً</span>');
			function addAl() {
				const x = inp(), v = x ? String(x.value).replace(/[,،]/g, ' ').trim() : '', k = ST.norm(v);
				if (!v) return true;
				if (k.length < 2) { ST.toast('الاسم التاني لازم يكون حرفين عالأقل', 'warn'); return false; }
				if (!al.some((y) => ST.norm(y) === k)) {
					if (al.length >= 20) { ST.toast('الحد 20 اسم', 'warn'); return false; }
					al.push(v);
				}
				x.value = '';
				drawAl();
				return true;
			}
			drawAl();
			on(sh.el, 'keydown', (ev) => { if (ev.key === 'Enter' && ev.target === inp()) { ev.preventDefault(); addAl(); } });
			wire(sh.el, {
				click: {
					add: () => { addAl(); const x = inp(); if (x && x.focus) x.focus(); },
					rm: (a) => { al.splice(Number(a.getAttribute('data-i')), 1); drawAl(); },
					close: () => sh.close(),
					save: (a) => {
						const name = String(($(sh.el, '[data-f="name"]') || {}).value || '').trim();
						if (!name) { ST.toast('اكتب اسم الشركة', 'warn'); return; }
						if (!addAl()) return;
						a.disabled = true;
						ST.rpc('stocktake_company_save', { p_id: c ? c.id : null, p_name: name, p_aliases: al }).then((r) => {
							sh.close();
							ST.toast('تم الحفظ' + (r && r.n != null ? ' — عليها ' + ST.fmtNum(r.n) + ' منتج' : ''), 'ok');
							again('انحفظت، بس ما قدرت حدّث القائمة — اضغط تحديث');
						}).catch((e) => { a.disabled = false; fail(e); });
					},
					del: () => {
						sh.close();
						ST.confirm('تحذف شركة «' + c.name + '»؟ منتجاتها بترجع تنفرز تلقائي من الاسم، والتحديد اليدوي عليها بينشال.', { okText: 'احذف', danger: true }).then((ok) => {
							if (ok) ST.rpc('stocktake_company_delete', { p_id: c.id }).then(() => { ST.toast('انحذفت الشركة', 'ok'); again(); }).catch(fail);
						});
					},
				},
				input: { alias: (a) => { if (/[,،]/.test(a.value)) addAl(); } },
			});
		}
		const search = debounce(() => { if (m.alive() && ST.catalog()) setPart(root, 'body', bodyHtml()); }, 150);
		m.click.tab = (a) => { ui.tab = a.getAttribute('data-v'); setPref('ct', ui.tab); pressed(a); setPart(root, 'body', bodyHtml()); };
		m.click.new = () => editCo(null);
		m.click.edit = (a) => { const c = ((ST.catalog() || {}).companies || []).filter((x) => x.id === a.getAttribute('data-id'))[0]; if (c) editCo(c); };
		m.click.assign = (a) => { const p = pmap[a.getAttribute('data-p')]; if (p) assignSheet(p); };
		m.click.auto = (a) => { const p = pmap[a.getAttribute('data-p')]; if (p) { a.disabled = true; setCompany(p, 'auto', null, null).then(() => { a.disabled = false; }); } };
		m.input.q = (a) => { ui.q = a.value; search(); };
		if (ST.catalog()) { m.has = true; draw(); } else { root.innerHTML = LOADING; refresh(); }
	},
};

// === 7. الموظفين والرموز ===
function genPin() {
	const a = new Uint32Array(1);
	for (let i = 0; i < 1000; i++) {
		window.crypto.getRandomValues(a);
		if (a[0] >= 4294000000) continue; // rejection sampling → uniform 000000..999999
		const s = String(a[0] % 1000000).padStart(6, '0');
		if (!/^(\d)\1{5}$/.test(s) && '01234567890'.indexOf(s) < 0 && '09876543210'.indexOf(s) < 0) return s; // skip 111111 / 123456 / 654321
	}
	throw new Error('RNG');
}
// يولّد رمزاً ويجرّب الحفظ؛ إذا صادف رمزاً مستخدماً (PIN_TAKEN) يعيد برمز جديد — حتى 5 مرات
function genFresh(call, n) {
	const pin = genPin();
	return call(pin).then((r) => ({ r, pin })).catch((e) => { if (e && e.code === 'PIN_TAKEN' && (n || 0) < 4) return genFresh(call, (n || 0) + 1); throw e; });
}
function pinBox(name, pin) {
	const sh = ST.sheet('<div class="stack m-sheet"><div class="m-big">الرمز الجديد لـ ' + esc(name) + '</div><input class="m-pin" readonly value="' + esc(pin) +
		'" aria-label="الرمز">' + B('copy', 'نسخ الرمز', 'btn-primary') + '<div class="m-note">احفظ الرمز وأعطيه للموظف — ما رح يبين مرة تانية</div>' + B('close', 'تم', 'btn-ghost') + '</div>');
	const ok = () => ST.toast('انتسخ الرمز', 'ok');
	const fallback = () => {
		const x = $(sh.el, '.m-pin');
		try { if (x) x.select(); if (document.execCommand('copy')) { ok(); return; } } catch (e) { /* ignore */ }
		ST.toast('ما قدرت انسخ — اكتبه عالورقة', 'warn');
	};
	wire(sh.el, { click: {
		copy: () => { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(pin).then(ok, fallback); else fallback(); },
		close: () => sh.close(),
	} });
}
function chipsOf(c) {
	return (c.id === myId() ? chip('أنت') : '') + (c.is_manager ? chip('مدير', 'chip-ok') : '') + (c.active === false ? chip('موقوف', 'chip-muted') : '') +
		(c.has_pin ? '' : chip('ما إلو رمز', 'chip-warn')) + '';
}
const pinOk = (s) => /^\d{6}$/.test(s);
const sortOk = (s) => !s || /^-?\d{1,6}$/.test(s);

const People = {
	title: () => 'الموظفين والرموز',
	unmount,
	render(el) {
		const m = mount(el), root = m.root;
		let list = mem.people || null;
		const byOrder = (x, y) => (Number(x.sort_order) || 0) - (Number(y.sort_order) || 0) || cmpAr(x.name, y.name);

		function draw() {
			list.forEach((c) => { names[c.id] = c.name; });
			root.innerHTML = '<div class="m-head"><div class="m-sub">كل واحد بيدخل برمزو الشخصي بس (6 أرقام) — الرمز هو يلي بيحدد مين. إذا نسي رمزو اعمله رمز جديد.</div>' +
				'<div class="m-bar">' + b('add', '+ موظف جديد', 'btn-primary') + b('refresh', 'تحديث', 'btn-ghost') + b('clearlock', 'فك حظر المحاولات', 'btn-ghost') + '</div></div>' + (list.length ? '<div class="list">' +
				list.slice().sort(byOrder).map((c) => '<div class="list-item m-li" role="button" tabindex="0" data-act="edit" data-id="' + esc(c.id) + '"><div class="m-grow"><div class="m-nm">' +
				esc(c.name) + '</div><div class="m-sub">آخر دخول: ' + (c.last_login_at ? esc(ST.fmtRel(c.last_login_at)) : 'ما دخل لسا') + ' · أجهزة فعّالة: ' + N(c.sessions || 0) +
				' · الترتيب ' + N(c.sort_order) + '</div></div><div class="m-chips m-end">' + chipsOf(c) + '</div></div>').join('') + '</div>' : '<div class="empty">ما في موظفين لسا</div>');
		}
		const load = loader(m, () => ST.rpc('stocktake_admin_counters', {}), (r) => { list = mem.people = (r && r.counters) || []; draw(); });
		function upd(nc) {
			if (!nc || !nc.id) return;
			const i = list.findIndex((x) => x.id === nc.id);
			if (i >= 0) list[i] = Object.assign({}, list[i], nc); else list.push(nc);
			if (m.alive()) draw();
		}
		const save = (c, x) => ST.rpc('stocktake_admin_save_counter', { p_id: c.id, p_name: x.name != null ? x.name : c.name, p_pin: x.pin || null,
			p_is_manager: x.mgr != null ? x.mgr : !!c.is_manager, p_active: x.active != null ? x.active : c.active !== false,
			p_sort_order: x.sort != null ? x.sort : c.sort_order != null ? c.sort_order : null });
		const run = (a, p, ok) => { if (a) a.disabled = true; return p.then(ok).catch((e) => { if (a) a.disabled = false; fail(e); }); };
		function editSheet(c) {
			const me = c.id === myId(), active = c.active !== false;
			const sh = ST.sheet('<div class="stack m-sheet"><div><div class="m-big">' + esc(c.name) + '</div><div class="m-chips m-mt">' + chipsOf(c) + '</div><div class="m-sub m-mt">آخر دخول: ' +
				(c.last_login_at ? esc(ST.fmtDateTime(c.last_login_at)) : 'ما دخل لسا') + ' · أجهزة فعّالة: ' + N(c.sessions || 0) + '</div></div>' +
				'<div class="field"><label>الاسم</label><input data-f="name" maxlength="40" autocomplete="off" value="' + esc(c.name) + '"></div>' +
				'<div class="field"><label>الترتيب بشاشة الدخول (الأصغر أول)</label><input data-f="sort" inputmode="numeric" autocomplete="off" dir="ltr" value="' + esc(c.sort_order) + '"></div>' +
				B('basic', 'احفظ الاسم والترتيب') + '<div class="m-h3">الرمز</div><div class="m-row"><input class="m-in" data-f="pin" inputmode="numeric" maxlength="6" autocomplete="off" ' +
				'dir="ltr" placeholder="رمز جديد: 6 أرقام">' + B('setpin', 'احفظ الرمز') + '</div>' + B('genpin', 'ولّد رمز', 'btn-primary') +
				'<div class="m-sub">أي رمز جديد بيبطّل القديم وبيطلّعه من كل أجهزته' + (me ? ' (إلا هالجهاز)' : '') + '.</div><div class="m-h3">الحساب</div>' +
				B('mgr', c.is_manager ? 'شيل صلاحية الإدارة' : 'خليه مدير') +
				B('revoke', 'طلّع من كل الأجهزة') + B('active', active ? 'وقّف الحساب' : 'فعّل الحساب', active ? 'btn-danger' : '') + B('close', 'إغلاق', 'btn-ghost') + '</div>');
			const val = (f) => { const v = String(($(sh.el, '[data-f="' + f + '"]') || {}).value || '').trim(); return f === 'name' ? v : latin(v); };
			const ask = (msg, okText, danger, fn) => { sh.close(); ST.confirm(msg, { okText, danger }).then((y) => { if (y) fn(); }); };
			wire(sh.el, { click: {
				close: () => sh.close(),
				basic: (a) => {
					const name = val('name'), so = val('sort');
					if (!name) return ST.toast('اكتب الاسم', 'warn');
					if (!sortOk(so)) return ST.toast('الترتيب لازم يكون رقم', 'warn');
					run(a, save(c, { name, sort: so ? parseInt(so, 10) : null }), (nc) => { sh.close(); upd(nc); ST.toast('تم الحفظ', 'ok'); });
				},
				setpin: (a) => {
					const pin = val('pin');
					if (!pinOk(pin)) return ST.toast(ERR.BAD_PIN_FORMAT, 'warn');
					run(a, save(c, { pin }), (nc) => { sh.close(); upd(nc); ST.toast('تغيّر الرمز — لازم يدخل بالرمز الجديد', 'ok'); });
				},
				genpin: () => ask('تعمل رمز جديد لـ ' + c.name + '؟ القديم بيبطل.', 'ولّد رمز', false, () => {
					let p;
					try { p = genFresh((pin) => save(c, { pin })); } catch (e) { return ST.toast('المتصفح ما بيدعم توليد رمز آمن — اكتبه بإيدك', 'err'); }
					run(null, p, (x) => { upd(x.r); pinBox((x.r && x.r.name) || c.name, x.pin); });
				}),
				mgr: () => ask(c.is_manager ? 'تشيل صلاحية الإدارة عن ' + c.name + '؟' + (me ? ' رح تفقد وصولك لشاشات الإدارة.' : '')
					: 'تعطي ' + c.name + ' صلاحية الإدارة؟ رح يشوف الإحصائيات والفروقات ويعدّل الموظفين والشركات.', c.is_manager ? 'شيل' : 'خليه مدير', !!c.is_manager, () =>
					run(null, save(c, { mgr: !c.is_manager }), (nc) => { upd(nc); ST.toast('تم', 'ok'); if (me && c.is_manager) ST.go('#/'); })),
				active: () => ask(active ? 'توقيف حساب ' + c.name + '؟ ما رح يقدر يدخل وبيطلع من كل أجهزته. عدّاته القديمة بتضل.' + (me ? ' وأنت كمان رح تطلع.' : '')
					: 'تفعيل حساب ' + c.name + '؟', active ? 'وقّف' : 'فعّل', active, () =>
					run(null, save(c, { active: !active }), (nc) => { upd(nc); ST.toast(active ? 'توقف الحساب' : 'تفعّل الحساب', 'ok'); })),
				revoke: () => ask('تطلّع ' + c.name + ' من كل الأجهزة؟ لازم يدخل من جديد بالرمز.' + (me ? ' (هالجهاز ما بيطلع)' : ''), 'طلّعه', true, () =>
					run(null, ST.rpc('stocktake_admin_revoke_sessions', { p_counter_id: c.id }), (r) => { ST.toast('طلع من ' + ST.fmtNum((r && r.revoked) || 0) + ' جهاز', 'ok'); load(); })),
			} });
		}
		function addSheet() {
			const next = list.filter((c) => !c.is_manager).reduce((a, c) => Math.max(a, Number(c.sort_order) || 0), 0) + 1;
			let mode = 'gen';
			const sh = ST.sheet('<div class="stack m-sheet"><div class="m-big">موظف جديد</div><div class="field"><label>الاسم</label><input data-f="name" maxlength="40" autocomplete="off" ' +
				'placeholder="مثلاً: حسين"></div><label class="m-check"><input type="checkbox" data-f="mgr"> مدير (بيشوف الإحصائيات وبيعدّل الموظفين والشركات)</label>' +
				'<div class="m-h3">الرمز</div>' + seg('pm', [['gen', 'ولّد رمز'], ['manual', 'بكتبه أنا'], ['later', 'بعدين']], mode) + '<div data-part="pin"></div>' +
				'<div class="field"><label>الترتيب بالقوائم</label><input data-f="sort" inputmode="numeric" dir="ltr" autocomplete="off" value="' + next + '"></div>' +
				'<div class="m-foot"><span></span><div class="m-bar">' + B('close', 'إلغاء', 'btn-ghost') + B('save', 'احفظ', 'btn-primary') + '</div></div></div>');
			const f = (k) => $(sh.el, '[data-f="' + k + '"]') || {};
			const pinPart = () => setPart(sh.el, 'pin', mode === 'manual' ? '<input class="m-in" data-f="pin" inputmode="numeric" maxlength="6" autocomplete="off" dir="ltr" placeholder="6 أرقام">'
				: '<div class="m-sub">' + (mode === 'gen' ? 'رح يتولّد رمز عشوائي بعد الحفظ ويبين مرة وحدة.' : 'ما رح يقدر يدخل لحتى تعطيه رمز.') + '</div>');
			pinPart();
			wire(sh.el, { click: {
				close: () => sh.close(),
				pm: (a) => { mode = a.getAttribute('data-v'); pressed(a); pinPart(); },
				save: (a) => {
					const name = String(f('name').value || '').trim(), so = latin(f('sort').value).trim();
					let pin = null;
					if (!name) return ST.toast('اكتب الاسم', 'warn');
					if (!sortOk(so)) return ST.toast('الترتيب لازم يكون رقم', 'warn');
					if (mode === 'manual' && !pinOk(pin = latin(f('pin').value).trim())) return ST.toast(ERR.BAD_PIN_FORMAT, 'warn');
					const mgr = !!f('mgr').checked;
					const call = (p) => ST.rpc('stocktake_admin_save_counter', { p_id: null, p_name: name, p_pin: p, p_is_manager: mgr, p_active: true,
						p_sort_order: so ? parseInt(so, 10) : null });
					let pr;
					if (mode === 'gen') { try { pr = genFresh(call); } catch (e) { return ST.toast('المتصفح ما بيدعم توليد رمز آمن — اختار «بكتبه أنا»', 'err'); } }
					else pr = call(pin).then((r) => ({ r, pin }));
					run(a, pr, (x) => {
						sh.close();
						upd(x.r);
						if (mode === 'gen') pinBox((x.r && x.r.name) || name, x.pin); else ST.toast('انضاف ' + name, 'ok');
					});
				},
			} });
		}
		m.click.add = () => { if (list) addSheet(); };
		m.click.clearlock = (a) => { a.disabled = true; ST.rpc('stocktake_admin_clear_lockouts', {}).then((r) => { a.disabled = false; ST.toast('تم — انفك الحظر عن ' + ST.fmtNum((r && r.cleared) || 0) + ' محاولة', 'ok'); }).catch((e) => { a.disabled = false; fail(e); }); };
		m.click.edit = (a) => { const c = (list || []).filter((x) => x.id === a.getAttribute('data-id'))[0]; if (c) editSheet(c); };
		if (list) { m.has = true; draw(); } else root.innerHTML = LOADING;
		load();
	},
};

ST.registerScreen('stats', Stats);
ST.registerScreen('person', Person);
ST.registerScreen('diff', Diff);
ST.registerScreen('companies', Companies);
ST.registerScreen('people', People);
})();
