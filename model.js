/* ProjectBoard data model: stages, inspections, seed from CRM + SharmaTrack, SharmaTrack feed. No prices anywhere. */
export const STAGES = [
  { id: "ug", label: "Underground", short: "Underground", trade: "Electric", crm: "underground" },
  { id: "tug", label: "TUG Install", short: "TUG", trade: "Electric", crm: "tug" },
  { id: "er", label: "Elec Rough-In", short: "Elec Rough", trade: "Electric", crm: "roughin" },
  { id: "hr", label: "HVAC Rough-In", short: "HVAC Rough", trade: "HVAC" },
  { id: "et", label: "Elec Trim", short: "Elec Trim", trade: "Electric", crm: "trim" },
  { id: "hm", label: "HVAC Machine & Trims", short: "HVAC Trim", trade: "HVAC" },
  { id: "fin", label: "Final", short: "Final", trade: "*", crm: "final" }
];
export const INSP = [
  { id: "iug", label: "Underground", short: "UG insp.", trade: "Electric" },
  { id: "itug", label: "TUG", short: "TUG insp.", trade: "Electric" },
  { id: "ier", label: "Rough electric", short: "Rough Elec insp.", trade: "Electric" },
  { id: "ihr", label: "Rough HVAC", short: "Rough HVAC insp.", trade: "HVAC" },
  { id: "ife", label: "Final electric", short: "Final Elec insp.", trade: "Electric" },
  { id: "ifh", label: "Final HVAC", short: "Final HVAC insp.", trade: "HVAC" }
];
export const STAGE_STATES = [["todo", "To do"], ["ready", "Ready"], ["started", "Started"], ["done", "Done"]];
export const INSP_STATES = [["none", "None"], ["scheduled", "Scheduled"], ["passed", "Passed"], ["failed", "Failed"]];
export const applies = (p, def) => def.trade === "*" || (p.trades || []).includes(def.trade);

const DIRS = { southwest: "sw", southeast: "se", northwest: "nw", northeast: "ne", north: "n", south: "s", east: "e", west: "w" };
export function addrKey(a) {
  const t = String(a || "").toLowerCase().replace(/[.,#]/g, " ").split(/\s+/).filter(Boolean);
  if (!t.length || !/^\d+$/.test(t[0])) return "";
  const rest = t.slice(1).map(w => DIRS[w] || w.replace(/^(\d+)(st|nd|rd|th)$/, "$1"));
  return t[0] + "|" + rest.slice(0, 2).join(" ");
}
function jobAddress(job, client) {
  const props = (client && client.properties) || [];
  if (job.propertyId) { const p = props.find(x => x.id === job.propertyId); if (p && p.address) return { address: p.address, how: "property" }; }
  const title = String(job.title || "");
  if (/^\d+\s/.test(title)) {
    const cut = title.split(/\s+(?:Elec|Electrical|HVAC|Rough|Service|[–-])\b/)[0].trim();
    const k = addrKey(cut); const p = props.find(x => addrKey(x.address) === k);
    return { address: p ? p.address : cut, how: "title" };
  }
  const real = props.filter(x => x.address && !/billing address/i.test(x.address));
  if (real.length === 1) return { address: real[0].address, how: "only-property" };
  return { address: "", how: "missing" };
}
const builderName = c => String((c && (c.company || c.name)) || "").replace(/,?\s+(LLC|Inc\.?)$/i, "").trim();
export const isArchived = c => !!(c && (c.archived === true || c.status === "archived"));
/* Current project rule: CRM job status is not Completed/Archived/Cancelled AND its client is not archived. */
export const isCurrentJob = (j, c) => !/^(completed|archived|cancelled|canceled|done)$/i.test(j.status || "") && !isArchived(c);

const ST_MAP = { done: "done", ready: "ready", todo: "todo" };
export function seedProjects(clients, jobs, stTable, stData) {
  const byId = Object.fromEntries(clients.map(c => [c.id, c]));
  const out = []; const gaps = { noAddress: [], archivedSkipped: 0, archivedCompleted: 0, completedSkipped: 0, stUnmatched: [], stNoCrmJob: [] };
  const now = new Date().toISOString();
  for (const j of jobs) {
    const c = byId[j.clientId];
    if (!isCurrentJob(j, c)) { if (!isArchived(c)) gaps.completedSkipped++; else if (/^completed$/i.test(j.status || "")) gaps.archivedCompleted++; else gaps.archivedSkipped++; continue; }
    const a = jobAddress(j, c);
    const trades = [j.trade === "HVAC" ? "HVAC" : "Electric"];
    const stages = {}; STAGES.forEach(s => { const cs = s.crm && j.stages && j.stages[s.crm]; stages[s.id] = { s: cs && cs.status === "done" ? "done" : "todo", d: (cs && cs.date) || "" }; });
    const p = { id: "pb-" + String(j.id).replace(/[^A-Za-z0-9-]/g, "-"), clientId: j.clientId, crmJobIds: [j.id], address: a.address, addressFrom: a.how,
      title: j.title || "", builder: builderName(c), trades, status: "Active", stages, insp: {}, linkTrack: false, trackDir: "",
      notes: "", source: "crm", createdAt: now, updatedAt: now };
    if (!a.address) gaps.noAddress.push(p.id);
    out.push(p);
  }
  const meta = Object.fromEntries(((stData && stData.houses) || []).map(h => [h.dir, h]));
  for (const h of (stTable && stTable.houses) || []) {
    const m = meta[h.dir] || {}; const addr = m.address || h.dir; const k = addrKey(addr);
    const stages = {}; STAGES.forEach(s => { const x = h.stages && h.stages[s.id]; stages[s.id] = x ? { s: ST_MAP[x.s] || "started", d: x.d || "", note: x.text || "" } : { s: "todo", d: "" }; });
    const insp = {}; Object.entries(h.insp || {}).forEach(([id, x]) => { insp[id] = { s: x.s === "passed" ? "passed" : x.s === "failed" ? "failed" : "scheduled", d: x.d || "", no: x.no || "", note: x.prior || "" }; });
    let p = out.find(q => q.address && addrKey(q.address) === k);
    if (p) {
      Object.assign(p, { trades: ["Electric", "HVAC"], builder: "EXJ Root", trackDir: h.dir, stages, insp, linkTrack: true, source: "crm+sharmatrack" });
      continue;
    }
    const g = String(m.group || "").toLowerCase();
    let c = clients.find(c => !isArchived(c) && g && (c.name + " " + (c.company || "")).toLowerCase().includes(g) && (c.properties || []).some(x => addrKey(x.address) === k))
      || clients.find(c => !isArchived(c) && g && (c.name + " " + (c.company || "")).toLowerCase().includes(g))
      || clients.find(c => !isArchived(c) && (c.properties || []).some(x => addrKey(x.address) === k));
    if (!c) { gaps.stUnmatched.push(h.dir); continue; }
    const prop = (c.properties || []).find(x => addrKey(x.address) === k);
    out.push({ id: "pb-st-" + h.dir, clientId: c.id, crmJobIds: [], address: prop ? prop.address : addr, addressFrom: "sharmatrack", title: "New build", builder: "EXJ Root",
      trades: ["Electric", "HVAC"], status: "Active", stages, insp, linkTrack: true, trackDir: h.dir, notes: m.status || "", source: "sharmatrack", createdAt: now, updatedAt: now });
    gaps.stNoCrmJob.push(h.dir);
  }
  return { projects: out, gaps };
}

/* The no-prices feed SharmaTrack would read: only projects switched on, only stage/inspection facts, same shape as projectboard/table.json houses. */
export function trackFeed(projects) {
  return projects.filter(p => p.linkTrack).map(p => {
    const stages = {}; STAGES.forEach(s => { if (applies(p, s) && p.stages[s.id]) stages[s.id] = { s: p.stages[s.id].s, d: p.stages[s.id].d || undefined }; });
    const insp = {}; INSP.forEach(i => { const x = p.insp[i.id]; if (x && x.s !== "none") insp[i.id] = { s: x.s, d: x.d || undefined, no: x.no || undefined }; });
    return { projectId: p.id, dir: p.trackDir || p.id, address: p.address, builder: p.builder, stages, insp, updated: (p.updatedAt || "").slice(0, 10) };
  });
}
