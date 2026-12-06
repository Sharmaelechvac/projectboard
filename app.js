import * as C from "./crm-crypto.mjs";
import { STAGES, INSP, STAGE_STATES, INSP_STATES, applies, seedProjects, trackFeed, isArchived } from "./model.js";

const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const BASE = LOCAL ? location.origin : "https://sharma-books.sharma-crew.workers.dev";
const TRACK = "https://sharmaelechvac.github.io/exj-root-tracker/projectboard/";
const SALT = new TextEncoder().encode("sharma-crm-device-cache-v1");
const $ = s => document.querySelector(s);
const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = { key: null, clients: [], byId: {}, projects: [], rev: {}, q: "", chip: "all", cq: "", cchip: "projects", sort: { k: "addr", dir: 1 }, seedGaps: null, needsSeed: false };

/* ---------- small native helpers ---------- */
const ICON = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  board: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M9 10v10"/></svg>',
  people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14.3c2.6.2 4.4 2 5 4.7"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2 1.2M17.8 15.3l2 1.2M4.2 16.5l2-1.2M17.8 8.7l2-1.2"/></svg>',
  link: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>'
};
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("in"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("in"), 1800); }
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = d => { if (!d) return ""; const [y, m, dd] = d.split("-").map(Number); return MON[m - 1] + " " + dd + (y !== new Date().getFullYear() ? ", " + y : ""); };
const iso = dt => dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0") + "-" + String(dt.getDate()).padStart(2, "0");
function initials(n) { const w = String(n || "?").replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(x => x && !/^(llc|inc|the|of|and|mr|mrs|ms)$/i.test(x)); return ((w[0] || "?")[0] + ((w[1] || "")[0] || "")).toUpperCase(); }
const BUILDER_LOGOS = { "exj root": "img/logo-exj.svg", "exj root llc": "img/logo-exj.svg" };
function logoFor(name, client) {
  const n = String(name || "").toLowerCase().replace(/,?\s+(llc|inc\.?)$/, "");
  if (BUILDER_LOGOS[n]) return BUILDER_LOGOS[n];
  if (/morgan weston/.test(n)) return "img/logo-morgan-weston.svg";
  if (/^infinity/.test(n)) return "img/logo-infinity.svg";
  if (client && client.logo && /^data:image\//.test(client.logo) && (client.company || client.name || "").toLowerCase().replace(/,?\s+(llc|inc\.?)$/, "") === n) return client.logo;
  return "";
}
function badge(name, client, sm) { const src = logoFor(name, client); if (src) return '<span class="logo' + (sm ? " sm" : "") + '"><img alt="" src="' + esc(src) + '"></span>'; return '<span class="badge' + (sm ? " sm" : "") + '">' + esc(initials(name)) + "</span>"; }
const clientName = c => c ? (c.company && c.company !== c.name ? shout(c.name) + " · " + c.company : shout(c.name)) : "Unknown client";
const shout = n => { n = String(n || ""); return n.length > 3 && n === n.toUpperCase() && /[A-Z]/.test(n) ? n.toLowerCase().replace(/(^|[\s.&'-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : n; };
const shortAddr = a => String(a || "").split(",")[0];

/* ---------- books server (same connect code + passcode as the CRM; read-only for CRM rows) ---------- */
function connectCode() { try { return localStorage.getItem("pb-books-secret") || localStorage.getItem("sharma-crm-books-secret") || ""; } catch (e) { return ""; } }
async function api(path, opts = {}, code) {
  const res = await fetch(BASE + path, { method: opts.method || "GET", headers: Object.assign({ "x-sharma-books-secret": code || S.code || connectCode() }, opts.body ? { "content-type": "application/json" } : {}), body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (res.status === 401 || res.status === 403) { const e = new Error("denied"); e.code = "denied"; throw e; }
  if (!res.ok) throw new Error("offline");
  return res.json();
}
async function pullBooks(code, key) {
  const rows = []; let cur = "";
  for (let g = 0; g < 100; g++) { const b = await api("/v1/records?limit=200" + (cur ? "&cursor=" + encodeURIComponent(cur) : ""), {}, code); rows.push(...(b.records || [])); if (!b.cursor) break; cur = b.cursor; }
  const clients = [], jobs = [];
  for (const r of rows) {
    if (r.kind !== "clients" && r.kind !== "jobs") continue;
    let rec; try { rec = await C.decryptWithKey(key, JSON.parse(r.ct)); } catch (e) { const x = new Error("auth"); x.code = "auth"; throw x; }
    (r.kind === "clients" ? clients : jobs).push(rec);
  }
  return { clients, jobs };
}
async function pullProjects(key) {
  const b = await api("/v1/projects"); const out = [];
  for (const r of b.records || []) { try { const p = await C.decryptWithKey(key, JSON.parse(r.ct)); S.rev[p.id] = r.rev; out.push(p); } catch (e) {} }
  return out;
}
async function saveProjects(list) {
  const records = [];
  for (const p of list) records.push({ id: p.id, baseRev: S.rev[p.id] || 0, ct: JSON.stringify(await C.encryptWithKey(S.key, p)) });
  const b = await api("/v1/projects", { method: "POST", body: { records } });
  let conflict = false;
  (b.results || []).forEach(r => { if (r.conflict) conflict = true; else S.rev[r.id] = r.rev; });
  if (conflict) { toast("Changed on another device. Reloaded."); S.projects = await pullProjects(S.key); }
  if (list.some(p => p.linkTrack || p._linkChanged)) { list.forEach(p => delete p._linkChanged); await api("/v1/track-feed", { method: "POST", body: { projects: trackFeed(S.projects) } }).catch(() => {}); }
}
async function saveOne(p) { p.updatedAt = new Date().toISOString(); try { await saveProjects([p]); toast("Saved"); } catch (e) { toast(e.code === "denied" ? "Connect code not accepted" : "Not saved. Check signal."); } render(); }

/* remember this device: the derived key is stored non-extractable in IndexedDB; the passcode itself is never stored */
function idb() { return new Promise((ok, no) => { const r = indexedDB.open("projectboard", 1); r.onupgradeneeded = () => r.result.createObjectStore("k"); r.onsuccess = () => ok(r.result); r.onerror = no; }); }
async function idbDo(mode, fn) { const db = await idb(); return new Promise((ok, no) => { const tx = db.transaction("k", mode); const st = tx.objectStore("k"); const r = fn(st); tx.oncomplete = () => ok(r && r.result); tx.onerror = no; }); }
const keyGet = () => idbDo("readonly", st => st.get("books")).catch(() => null);
const keyPut = k => idbDo("readwrite", st => st.put(k, "books")).catch(() => {});
const keyDel = () => idbDo("readwrite", st => st.delete("books")).catch(() => {});

async function openWith(key, code) {
  S.code = code; const books = await pullBooks(code, key);
  S.key = key; S.clients = books.clients; S.jobs = books.jobs; S.byId = Object.fromEntries(books.clients.map(c => [c.id, c]));
  S.projects = await pullProjects(key);
  S.needsSeed = !S.projects.length;
}

/* ---------- sign-in ---------- */
function renderLock(err) {
  const saved = connectCode();
  $("#app").innerHTML = '<div class="lock">' + (LOCAL ? "" : "") +
    '<img class="pb-big" src="img/icon.svg" alt="">' +
    '<h1>ProjectBoard</h1><p>Every client and project, in one place.</p>' +
    '<div class="err">' + esc(err || "") + "</div>" +
    '<form class="card" id="lockf" autocomplete="off">' +
    (saved ? "" : '<div class="field"><label for="code">Connect code</label><input id="code" type="password" inputmode="numeric" autocomplete="off" placeholder="Same code as the CRM"></div>') +
    '<div class="field"><label for="pass">Passcode</label><input id="pass" type="password" autocomplete="current-password" placeholder="Your CRM passcode"></div>' +
    '<label class="check"><span class="sw on" id="rem" role="switch" aria-checked="true"></span>Remember this iPhone</label></form>' +
    '<button class="btn" id="go" form="lockf" type="submit">Open ProjectBoard</button>' +
    '<div class="by"><img src="' + (document.documentElement.dataset.theme === "dark" ? "img/sharma-logo-white.svg" : "img/sharma-logo.svg") + '" alt="Sharma Electric & HVAC"><span>Sharma Electric &amp; HVAC</span></div></div>';
  const rem = $("#rem"); rem.parentElement.onclick = e => { e.preventDefault(); rem.classList.toggle("on"); };
  $("#lockf").onsubmit = async e => {
    e.preventDefault();
    const code = saved || ($("#code").value || "").trim(); const pass = $("#pass").value;
    if (!code || !pass) return renderLock("Enter the connect code and passcode.");
    const go = $("#go"); go.disabled = true; go.innerHTML = '<span class="spin"></span>Opening the books…';
    try {
      const key = await C.deriveKey(C.PASSCODE_USER, pass, SALT, C.KDF_ITERS, false);
      await openWith(key, code);
      try { localStorage.setItem("pb-books-secret", code); } catch (x) {}
      if (rem.classList.contains("on")) await keyPut(key);
      location.hash = "#/"; render();
    } catch (x) {
      if (x.code === "denied") { try { localStorage.removeItem("pb-books-secret"); } catch (y) {} renderLock("That connect code wasn't accepted."); }
      else if (x.code === "auth") renderLock("That passcode didn't open the books.");
      else renderLock("Couldn't reach the books. Check signal and try again.");
    }
  };
}

/* ---------- shared pieces ---------- */
function header(title, opts = {}) {
  return '<header class="hdr"><div class="hdr-row">' + (opts.back ? '<button class="back" data-back>' + ICON.back + esc(opts.back) + "</button><h1></h1>" : '<img class="pb-mark" src="img/icon.svg" alt=""><h1>' + esc(title) + "</h1>") +
    '<img class="sharma" alt="Sharma Electric & HVAC" src="' + (document.documentElement.dataset.theme === "dark" ? "img/sharma-logo-white.svg" : "img/sharma-logo.svg") + '"></div>' + (opts.extra || "") + "</header>";
}
const tabs = on => '<nav class="tabs">' + [["#/", "Projects", ICON.board, "p"], ["#/clients", "Clients", ICON.people, "c"], ["#/settings", "Settings", ICON.gear, "s"]].map(t => '<button data-go="' + t[0] + '" class="' + (on === t[3] ? "on" : "") + '">' + t[2] + t[1] + "</button>").join("") + "</nav>";
const curProjects = () => S.projects.filter(p => p.status !== "Done" && !isArchived(S.byId[p.clientId]));
function nextStage(p) { const s = STAGES.filter(d => applies(p, d)).find(d => (p.stages[d.id] || {}).s !== "done"); return s ? { def: s, st: p.stages[s.id] || { s: "todo" } } : null; }
function cellStage(p, d) { if (!applies(p, d)) return '<span class="na">·</span>'; const x = p.stages[d.id] || { s: "todo" }; return '<span class="cell"><span class="dot ' + x.s + '"></span>' + (x.d ? esc(fmt(x.d)) : '<span class="dash">' + (x.s === "todo" ? "—" : esc(STAGE_STATES.find(z => z[0] === x.s)[1])) + "</span>") + "</span>"; }
function cellInsp(p, d) { if (!applies(p, d)) return '<span class="na">·</span>'; const x = p.insp[d.id]; if (!x || x.s === "none") return '<span class="dash">—</span>'; return '<span class="cell"><span class="dot ' + x.s + '"></span>' + esc(INSP_STATES.find(z => z[0] === x.s)[1]) + (x.d ? " " + esc(fmt(x.d)) : "") + "</span>"; }
function sortVal(p, k) {
  if (k === "addr") return shortAddr(p.address || "~").replace(/^\d+\s*/, "").toLowerCase() + " " + (p.address || "");
  if (k === "client") return shout((S.byId[p.clientId] || {}).name);
  if (k === "builder") return p.builder || "";
  if (k === "next") { const n = nextStage(p); return n ? STAGES.indexOf(n.def) : 99; }
  if (k === "track") return p.linkTrack ? 0 : 1;
  const sd = STAGES.find(d => d.id === k); if (sd) { const x = p.stages[k]; return applies(p, sd) && x && x.d ? x.d : "9999"; }
  const x = p.insp[k]; return x && x.d ? x.d : "9999";
}
function table(list, { showClient = true } = {}) {
  if (!list.length) return '<div class="empty">No projects match.</div>';
  const { k, dir } = S.sort;
  list = list.slice().sort((a, b) => { const x = sortVal(a, k), y = sortVal(b, k); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  const th = (key, label, cls = "") => '<th class="' + cls + '" data-sort="' + key + '">' + esc(label) + (k === key ? '<span class="ar">' + (dir > 0 ? "▲" : "▼") + "</span>" : "") + "</th>";
  const nS = STAGES.length, nI = INSP.length;
  return '<div class="tbl-wrap"><table class="pb"><thead><tr>' +
    th("addr", "Address", "stk") + th("builder", "Builder") + th("next", "Next") + STAGES.map(d => th(d.id, d.short)).join("") + INSP.map(d => th(d.id, d.short)).join("") + th("track", "SharmaTrack") + (showClient ? th("client", "Client") : "") + "</tr></thead><tbody>" +
    list.map(p => { const c = S.byId[p.clientId]; const n = nextStage(p);
      return '<tr data-open="' + esc(p.id) + '"><td class="stk"><b>' + (p.address ? esc(shortAddr(p.address)) : '<span class="dash">Address needed</span>') + "</b><span>" + esc(showClient && c ? shout(c.name) : (p.title || (p.trades || []).join(" + "))) + "</span></td>" +
        '<td title="' + esc(p.builder) + '">' + badge(p.builder, c, true) + "</td>" +
        "<td>" + (n ? '<span class="pill ' + n.st.s + '">' + esc(n.def.short) + (n.st.d ? " · " + esc(fmt(n.st.d)) : "") + "</span>" : '<span class="pill done">All done</span>') + "</td>" +
        STAGES.map(d => "<td>" + cellStage(p, d) + "</td>").join("") + INSP.map(d => "<td>" + cellInsp(p, d) + "</td>").join("") +
        "<td>" + (p.linkTrack ? '<span class="track-ic">' + ICON.link + "On</span>" : '<span class="dash">Off</span>') + "</td>" + (showClient ? '<td class="cl">' + esc(c ? shout(c.name) : "") + "</td>" : "") + "</tr>"; }).join("") + "</tbody></table></div>";
}
const matchQ = (p, q) => !q || [p.address, p.title, p.builder, (S.byId[p.clientId] || {}).name, (S.byId[p.clientId] || {}).company].join(" ").toLowerCase().includes(q.toLowerCase());
function needsDates(p) { return STAGES.some(d => applies(p, d) && ["ready", "started"].includes((p.stages[d.id] || {}).s) && !(p.stages[d.id] || {}).d) || !STAGES.some(d => (p.stages[d.id] || {}).d); }

/* ---------- screens ---------- */
function viewProjects() {
  const all = curProjects();
  const builders = [...new Set(all.map(p => p.builder).filter(Boolean))].sort();
  const chips = [["all", "All", all.length], ["track", "On SharmaTrack", all.filter(p => p.linkTrack).length], ["Electric", "Electric", all.filter(p => p.trades.includes("Electric")).length], ["HVAC", "HVAC", all.filter(p => p.trades.includes("HVAC")).length], ["dates", "Needs dates", all.filter(needsDates).length], ["addr", "Needs address", all.filter(p => !p.address).length]]
    .concat(builders.map(b => ["b:" + b, b, all.filter(p => p.builder === b).length]));
  const f = S.chip; const list = all.filter(p => matchQ(p, S.q) && (f === "all" || (f === "track" && p.linkTrack) || (f === "dates" && needsDates(p)) || (f === "addr" && !p.address) || (f.startsWith("b:") && p.builder === f.slice(2)) || p.trades.includes(f) && f.length > 3 && !f.startsWith("b:")));
  return header("ProjectBoard", { extra: '<label class="search">' + ICON.search + '<input id="q" type="search" placeholder="Search address, client, builder" value="' + esc(S.q) + '" enterkeyhint="search"></label><div class="chips">' + chips.map(c => '<button class="chip' + (f === c[0] ? " on" : "") + '" data-chip="' + esc(c[0]) + '">' + esc(c[1]) + ' <span class="n">' + c[2] + "</span></button>").join("") + "</div>" }) +
    "<main>" + (S.needsSeed ? seedCard() : '<div class="sec">' + list.length + " current project" + (list.length === 1 ? "" : "s") + " · tap a column to sort</div>" + table(list)) + "</main>" + tabs("p");
}
function seedCard() { return '<div class="card"><div class="row"><div class="t"><b>Set up ProjectBoard</b><span style="white-space:normal">Create projects once from the CRM\'s current jobs and the SharmaTrack houses.</span></div></div><div class="btns"><button class="btn" data-seed>Create projects</button></div></div>'; }
function viewClients() {
  const cnt = id => curProjects().filter(p => p.clientId === id).length;
  const f = S.cchip;
  const base = S.clients.filter(c => f === "archived" ? isArchived(c) : !isArchived(c));
  const list = base.filter(c => (f !== "projects" || cnt(c.id)) && (!S.cq || (c.name + " " + (c.company || "") + " " + (c.properties || []).map(x => x.address).join(" ")).toLowerCase().includes(S.cq.toLowerCase())))
    .sort((a, b) => (cnt(b.id) - cnt(a.id)) || shout(a.name).localeCompare(shout(b.name)));
  const chips = [["projects", "With current projects", S.clients.filter(c => !isArchived(c) && cnt(c.id)).length], ["all", "All clients", S.clients.filter(c => !isArchived(c)).length], ["archived", "Archived", S.clients.filter(isArchived).length]];
  return header("Clients", { extra: '<label class="search">' + ICON.search + '<input id="cq" type="search" placeholder="Search clients or addresses" value="' + esc(S.cq) + '"></label><div class="chips">' + chips.map(c => '<button class="chip' + (f === c[0] ? " on" : "") + '" data-cchip="' + c[0] + '">' + c[1] + ' <span class="n">' + c[2] + "</span></button>").join("") + "</div>" }) +
    '<main><div class="card">' + (list.map(c => '<button class="row" data-go="#/client/' + esc(c.id) + '">' + badge(c.company || c.name, c) + '<span class="t"><b>' + esc(shout(c.name)) + "</b><span>" + esc([c.company, c.type === "homeowner" ? "Homeowner" : c.type === "commercial" ? "Commercial" : "Builder", isArchived(c) ? "Archived" : ""].filter(Boolean).join(" · ")) + '</span></span><span class="count' + (cnt(c.id) ? " has" : "") + '">' + cnt(c.id) + '</span><span class="chev">›</span></button>').join("") || '<div class="empty">No clients match.</div>') + "</div>" +
    (f === "archived" ? '<div class="foot">Archived clients keep their CRM jobs, but they are not current projects and are left out of the board.</div>' : "") + "</main>" + tabs("c");
}
function viewClient(id) {
  const c = S.byId[id]; if (!c) return viewClients();
  const list = S.projects.filter(p => p.clientId === id && (p.status !== "Done" || S.showDone));
  return header("", { back: "Clients" }) + '<main><div class="phead">' + badge(c.company || c.name, c) + '<div class="t"><b>' + esc(shout(c.name)) + "</b><span>" + esc([c.company, (c.properties || []).length + " propert" + ((c.properties || []).length === 1 ? "y" : "ies"), isArchived(c) ? "Archived in the CRM" : ""].filter(Boolean).join(" · ")) + "</span></div></div>" +
    '<div class="sec">' + list.length + " current project" + (list.length === 1 ? "" : "s") + "</div>" + table(list, { showClient: false }) +
    '<div class="btns"><button class="btn" data-new="' + esc(id) + '">New project</button></div></main>' + tabs("c");
}
function stageRow(p, d) { const x = p.stages[d.id] || { s: "todo", d: "" }; return '<button class="row" data-stage="' + d.id + '"><span class="t"><b>' + esc(d.label) + "</b>" + (x.note ? "<span>" + esc(x.note) + "</span>" : "") + '</span><span class="pill ' + x.s + '">' + esc(STAGE_STATES.find(z => z[0] === x.s)[1]) + '</span><span class="v">' + (x.d ? esc(fmt(x.d)) : '<span class="dash">No date</span>') + '</span><span class="chev">›</span></button>'; }
function inspRow(p, d) { const x = p.insp[d.id] || { s: "none" }; return '<button class="row" data-insp="' + d.id + '"><span class="t"><b>' + esc(d.label) + "</b>" + (x.no ? "<span>#" + esc(x.no) + "</span>" : x.note ? "<span>" + esc(x.note) + "</span>" : "") + '</span><span class="pill ' + x.s + '">' + esc(INSP_STATES.find(z => z[0] === x.s)[1]) + '</span><span class="v">' + (x.d ? esc(fmt(x.d)) : "") + '</span><span class="chev">›</span></button>'; }
const TRACK_STAGES = ["ug", "tug", "er", "hr", "et", "hm"], TRACK_INSP = ["iug", "itug", "ier", "ihr"];
function trackCard(p) {
  const st = TRACK_STAGES.map(id => { const d = STAGES.find(x => x.id === id), x = p.stages[id] || { s: "todo" }; return '<div class="tc"><span class="dot ' + x.s + '"></span><span><b>' + esc(d.label) + "</b><i>" + esc(STAGE_STATES.find(z => z[0] === x.s)[1]) + (x.d ? " · " + esc(fmt(x.d)) : "") + "</i></span></div>"; }).join("");
  const ins = TRACK_INSP.map(id => { const d = INSP.find(x => x.id === id), x = p.insp[id] || { s: "none" }; return '<div class="tc"><span class="dot ' + x.s + '"></span><span><b>' + esc(d.short.replace(" insp.", "")) + "</b><i>" + (x.s === "none" ? "Not yet" : esc(INSP_STATES.find(z => z[0] === x.s)[1]) + (x.d ? " · " + esc(fmt(x.d)) : "")) + "</i></span></div>"; }).join("");
  return '<div class="sec">What SharmaTrack shows</div><div class="card st-card"><div class="tc-h">Stages</div><div class="tc-grid">' + st + '</div><div class="tc-h">Sharma inspections</div><div class="tc-grid">' + ins + '</div><div class="foot">Updates SharmaTrack when you save. No prices are sent.</div></div>';
}
function viewProject(id) {
  const p = S.projects.find(x => x.id === id); if (!p) return viewProjects();
  const c = S.byId[p.clientId];
  const jobs = (S.jobs || []).filter(j => (p.crmJobIds || []).includes(j.id));
  return header("", { back: "Back" }) + '<main><div class="phead">' + badge(p.builder, c) + '<div class="t"><b>' + (p.address ? esc(shortAddr(p.address)) : "Address needed") + "</b><span>" + esc(clientName(c)) + "</span><span>" + esc([p.title, (p.trades || []).join(" + ")].filter(Boolean).join(" · ")) + "</span></div></div>" +
    '<div style="padding:0 16px 10px"><div class="seg" id="pstatus">' + ["Active", "On hold", "Done"].map(s => '<button class="' + (p.status === s ? "on" : "") + '" data-pstatus="' + s + '">' + s + "</button>").join("") + "</div></div>" +
    '<div class="card"><button class="row" data-link><span class="t"><b>Link to SharmaTrack</b><span>' + (p.linkTrack ? "Shows on SharmaTrack" + (p.trackDir ? " · house " + esc(p.trackDir) : "") : "Off · not shown on SharmaTrack") + '</span></span><span class="sw' + (p.linkTrack ? " on" : "") + '" role="switch" aria-checked="' + !!p.linkTrack + '"></span></button></div>' +
    (p.linkTrack ? trackCard(p) : "") +
    '<div class="sec">Stages</div><div class="card">' + STAGES.filter(d => applies(p, d)).map(d => stageRow(p, d)).join("") + "</div>" +
    '<div class="sec">Inspections</div><div class="card">' + INSP.filter(d => applies(p, d)).map(d => inspRow(p, d)).join("") + "</div>" +
    '<div class="sec">Details</div><div class="card"><button class="row" data-details><span class="t"><b>Address, title, trades, builder</b><span>' + esc(p.address || "Address needed") + '</span></span><span class="chev">›</span></button>' +
    (jobs.length ? jobs.map(j => '<div class="row"><span class="t"><b>CRM job ' + esc(j.jobberNumber ? "#" + j.jobberNumber : j.id) + "</b><span>" + esc(j.title || j.trade) + '</span></span><span class="v">' + esc(j.status) + "</span></div>").join("") : '<div class="row"><span class="t"><b>CRM job</b><span>Not linked to a CRM job yet</span></span></div>') + "</div>" +
    '<div class="foot">Project ' + esc(p.id) + " · updated " + esc(fmt((p.updatedAt || "").slice(0, 10))) + "</div></main>" + tabs("p");
}
function viewSettings() {
  let m = "light"; try { m = localStorage.getItem("pb-appearance") || "light"; } catch (e) {}
  return header("Settings") + '<main><div class="sec">Appearance</div><div style="padding:0 16px"><div class="seg">' + [["light", "Light"], ["dark", "Dark"], ["auto", "Match iPhone"]].map(a => '<button class="' + (m === a[0] ? "on" : "") + '" data-appear="' + a[0] + '">' + a[1] + "</button>").join("") + "</div></div>" +
    '<div class="sec">Data</div><div class="card"><div class="row"><span class="t"><b>Clients</b><span>From the CRM shared books, live</span></span><span class="v">' + S.clients.length + '</span></div><div class="row"><span class="t"><b>CRM jobs</b><span>Read only</span></span><span class="v">' + (S.jobs || []).length + '</span></div><div class="row"><span class="t"><b>Projects</b><span>Kept sealed with your passcode</span></span><span class="v">' + S.projects.length + '</span></div><div class="row"><span class="t"><b>On SharmaTrack</b></span><span class="v">' + S.projects.filter(p => p.linkTrack).length + "</span></div></div>" +
    '<div class="btns"><button class="btn ghost" data-lock>Lock ProjectBoard</button></div>' + (LOCAL ? '<div class="foot">Preview copy on this computer. Nothing here changes the live books.</div>' : "") + "</main>" + tabs("s");
}

/* ---------- sheets (fast entry) ---------- */
function sheet(html, mount) {
  const root = $("#sheet-root"); root.innerHTML = '<div class="scrim"></div><div class="sheet" role="dialog"><div class="grab"></div>' + html + "</div>";
  const sc = root.querySelector(".scrim"), sh = root.querySelector(".sheet");
  requestAnimationFrame(() => { sc.classList.add("in"); sh.classList.add("in"); });
  const close = () => { sc.classList.remove("in"); sh.classList.remove("in"); setTimeout(() => { root.innerHTML = ""; }, 250); };
  sc.onclick = close; mount(sh, close);
}
function segPick(sh, sel, cb) { sh.querySelectorAll(sel + " button").forEach(b => b.onclick = () => { sh.querySelectorAll(sel + " button").forEach(x => x.classList.toggle("on", x === b)); cb && cb(b.dataset.v); }); }
const dateLabel = s => s === "done" ? "Done date" : s === "started" ? "Start date" : s === "ready" ? "Ready date" : "Planned date";
function editStage(p, id) {
  const d = STAGES.find(x => x.id === id); const x = Object.assign({ s: "todo", d: "", note: "" }, p.stages[id]);
  sheet("<h2>" + esc(d.label) + '</h2><div style="padding:0 16px 12px"><div class="seg" id="ss">' + STAGE_STATES.map(s => '<button data-v="' + s[0] + '" class="' + (x.s === s[0] ? "on" : "") + '">' + s[1] + "</button>").join("") + '</div></div><div class="card"><div class="field"><label id="dl">' + dateLabel(x.s) + '</label><input type="date" id="sd" value="' + esc(x.d) + '"><div class="quick"><button data-q="0">Today</button><button data-q="1">Tomorrow</button><button data-q="7">In a week</button><button data-q="x">Clear</button></div></div><div class="field"><label>Note</label><input id="sn" value="' + esc(x.note || "") + '" placeholder="Optional"></div></div><div class="btns"><button class="btn ghost" data-x>Cancel</button><button class="btn" data-ok>Save</button></div>', (sh, close) => {
    let s = x.s; segPick(sh, "#ss", v => { s = v; sh.querySelector("#dl").textContent = dateLabel(v); if ((v === "done" || v === "started") && !sh.querySelector("#sd").value) sh.querySelector("#sd").value = iso(new Date()); });
    sh.querySelectorAll("[data-q]").forEach(b => b.onclick = () => { const dt = new Date(); if (b.dataset.q === "x") return sh.querySelector("#sd").value = ""; dt.setDate(dt.getDate() + +b.dataset.q); sh.querySelector("#sd").value = iso(dt); });
    sh.querySelector("[data-x]").onclick = close;
    sh.querySelector("[data-ok]").onclick = () => { p.stages[id] = { s, d: sh.querySelector("#sd").value, note: sh.querySelector("#sn").value.trim() }; close(); saveOne(p); };
  });
}
function editInsp(p, id) {
  const d = INSP.find(x => x.id === id); const x = Object.assign({ s: "none", d: "", no: "", note: "" }, p.insp[id]);
  sheet("<h2>" + esc(d.label) + ' inspection</h2><div style="padding:0 16px 12px"><div class="seg" id="is">' + INSP_STATES.map(s => '<button data-v="' + s[0] + '" class="' + (x.s === s[0] ? "on" : "") + '">' + s[1] + "</button>").join("") + '</div></div><div class="card"><div class="field"><label>Inspection date</label><input type="date" id="idt" value="' + esc(x.d) + '"><div class="quick"><button data-q="0">Today</button><button data-q="1">Tomorrow</button><button data-q="x">Clear</button></div></div><div class="field"><label>Inspection number</label><input id="ino" inputmode="numeric" value="' + esc(x.no) + '" placeholder="e.g. 261558-2026"></div><div class="field"><label>Note</label><input id="inote" value="' + esc(x.note) + '" placeholder="Optional"></div></div><div class="btns"><button class="btn ghost" data-x>Cancel</button><button class="btn" data-ok>Save</button></div>', (sh, close) => {
    let s = x.s; segPick(sh, "#is", v => { s = v; if ((v === "passed" || v === "failed") && !sh.querySelector("#idt").value) sh.querySelector("#idt").value = iso(new Date()); });
    sh.querySelectorAll("[data-q]").forEach(b => b.onclick = () => { const dt = new Date(); if (b.dataset.q === "x") return sh.querySelector("#idt").value = ""; dt.setDate(dt.getDate() + +b.dataset.q); sh.querySelector("#idt").value = iso(dt); });
    sh.querySelector("[data-x]").onclick = close;
    sh.querySelector("[data-ok]").onclick = () => { p.insp[id] = { s, d: sh.querySelector("#idt").value, no: sh.querySelector("#ino").value.trim(), note: sh.querySelector("#inote").value.trim() }; close(); saveOne(p); };
  });
}
function editDetails(p, isNew) {
  const c = S.byId[p.clientId]; const props = (c && c.properties || []).filter(x => x.address);
  sheet("<h2>" + (isNew ? "New project" : "Project details") + '</h2><div class="card"><div class="field"><label>Address</label><input id="da" list="dal" value="' + esc(p.address) + '" placeholder="Street address"><datalist id="dal">' + props.map(x => '<option value="' + esc(x.address) + '">').join("") + '</datalist></div><div class="field"><label>Title</label><input id="dt" value="' + esc(p.title) + '" placeholder="e.g. New build electrical"></div><div class="field"><label>Builder</label><input id="db" value="' + esc(p.builder) + '"></div><div class="field"><label>Trades</label><div class="seg" id="dtr">' + [["Electric", "Electric"], ["HVAC", "HVAC"], ["both", "Both"]].map(t => '<button data-v="' + t[0] + '" class="' + (((p.trades || []).length === 2 ? "both" : (p.trades || [])[0]) === t[0] ? "on" : "") + '">' + t[1] + "</button>").join("") + '</div></div></div><div class="btns"><button class="btn ghost" data-x>Cancel</button><button class="btn" data-ok>' + (isNew ? "Create" : "Save") + "</button></div>", (sh, close) => {
    let tr = (p.trades || []).length === 2 ? "both" : (p.trades || ["Electric"])[0]; segPick(sh, "#dtr", v => tr = v);
    sh.querySelector("[data-x]").onclick = close;
    sh.querySelector("[data-ok]").onclick = () => {
      Object.assign(p, { address: sh.querySelector("#da").value.trim(), title: sh.querySelector("#dt").value.trim(), builder: sh.querySelector("#db").value.trim(), trades: tr === "both" ? ["Electric", "HVAC"] : [tr] });
      if (isNew) { S.projects.push(p); location.hash = "#/project/" + p.id; }
      close(); saveOne(p);
    };
  });
}

/* ---------- router + events ---------- */
function render() {
  if (!S.key) return renderLock();
  const h = location.hash || "#/"; const [, a, b] = h.split("/");
  const html = a === "clients" ? viewClients() : a === "client" ? viewClient(decodeURIComponent(b)) : a === "project" ? viewProject(decodeURIComponent(b)) : a === "settings" ? viewSettings() : viewProjects();
  const same = render.last === h; const y = same ? scrollY : 0; const keepX = same && render.keepX; render.keepX = true;
  const tx = keepX && document.querySelector(".tbl-wrap") ? document.querySelector(".tbl-wrap").scrollLeft : 0;
  const cx = same && document.querySelector(".chips") ? document.querySelector(".chips").scrollLeft : 0;
  $("#app").innerHTML = html; render.last = h; { const hd = document.querySelector(".hdr"); if (hd) document.documentElement.style.setProperty("--hdrh", hd.offsetHeight + "px"); } scrollTo(0, y); const w = document.querySelector(".tbl-wrap"); if (w) w.scrollLeft = tx;
  const ch = document.querySelector(".chips"); if (ch) { ch.scrollLeft = cx; const on = ch.querySelector(".chip.on"); if (on && (on.offsetLeft + on.offsetWidth > ch.scrollLeft + ch.clientWidth || on.offsetLeft < ch.scrollLeft)) ch.scrollLeft = on.offsetLeft - 16; }
}
document.addEventListener("click", async e => {
  const t = e.target.closest("[data-go],[data-back],[data-chip],[data-cchip],[data-sort],[data-open],[data-stage],[data-insp],[data-link],[data-details],[data-pstatus],[data-appear],[data-lock],[data-new],[data-seed]"); if (!t) return;
  const ds = t.dataset; const pid = (location.hash.match(/^#\/project\/(.+)$/) || [])[1]; const p = pid && S.projects.find(x => x.id === decodeURIComponent(pid));
  if (ds.go) location.hash = ds.go;
  else if ("back" in ds) history.length > 1 ? history.back() : (location.hash = "#/");
  else if (ds.chip) { render.keepX = false; S.chip = S.chip === ds.chip && ds.chip !== "all" ? "all" : ds.chip; render(); }
  else if (ds.cchip) { S.cchip = ds.cchip; render(); }
  else if (ds.sort) { S.sort = { k: ds.sort, dir: S.sort.k === ds.sort ? -S.sort.dir : 1 }; render(); }
  else if (ds.open) location.hash = "#/project/" + encodeURIComponent(ds.open);
  else if (ds.stage && p) editStage(p, ds.stage);
  else if (ds.insp && p) editInsp(p, ds.insp);
  else if ("link" in ds && p) { p.linkTrack = !p.linkTrack; p._linkChanged = true; render(); saveOne(p); }
  else if ("details" in ds && p) editDetails(p);
  else if (ds.pstatus && p) { p.status = ds.pstatus; saveOne(p); }
  else if (ds.new) { const stages = {}; STAGES.forEach(s => stages[s.id] = { s: "todo", d: "" }); editDetails({ id: "pb-" + crypto.randomUUID().slice(0, 12), clientId: ds.new, crmJobIds: [], address: "", title: "", builder: (S.byId[ds.new] || {}).company || (S.byId[ds.new] || {}).name || "", trades: ["Electric"], status: "Active", stages, insp: {}, linkTrack: false, trackDir: "", notes: "", source: "projectboard", createdAt: new Date().toISOString() }, true); }
  else if (ds.appear) { try { localStorage.setItem("pb-appearance", ds.appear); } catch (x) {} applyTheme(); render(); }
  else if ("lock" in ds) { await keyDel(); S.key = null; S.code = ""; S.clients = []; S.projects = []; location.hash = "#/"; renderLock(); }
  else if ("seed" in ds) {
    t.disabled = true; t.textContent = "Creating…";
    try {
      const [tb, dj] = await Promise.all([fetch(TRACK + "table.json", { cache: "no-store" }).then(r => r.json()), fetch(TRACK + "data.json", { cache: "no-store" }).then(r => r.json())]);
      const r = seedProjects(S.clients, S.jobs, tb, dj); S.seedGaps = r.gaps; S.projects = r.projects; await saveProjects(r.projects); S.needsSeed = false; toast(r.projects.length + " projects created"); render();
    } catch (x) { toast("Couldn't create projects. Try again."); t.disabled = false; t.textContent = "Create projects"; }
  }
});
document.addEventListener("input", e => {
  if (e.target.id === "q" || e.target.id === "cq") { S[e.target.id] = e.target.value; render.keepX = false; const pos = e.target.selectionStart; render(); const el = $("#" + e.target.id); el.focus(); try { el.setSelectionRange(pos, pos); } catch (x) {} }
});
function applyTheme() {
  let m = "light"; try { m = localStorage.getItem("pb-appearance") || "light"; } catch (e) {}
  const d = m === "dark" || (m === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = d ? "dark" : "light";
  $("#themeColor").content = d ? "#141b29" : "#ffffff"; document.body.style.background = d ? "#0f1522" : "#f4f6fa";
}
addEventListener("hashchange", render);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { applyTheme(); render(); });
(async () => {
  applyTheme();
  const k = await keyGet(); const code = connectCode();
  if (k && code) { try { await openWith(k, code); return render(); } catch (e) { if (e.code === "auth") await keyDel(); } }
  renderLock();
})();
