// ============================================================================
// Level 3 — tray map. Every tray on the two racks is a square you tap.
//   North rack and South rack, 6 tiers each, 13 trays per tier (positions 1-13).
//   Each tier grows ONE crop, so the tier tells you the crop; plants per tray are
//   120 (Ice Plant 80). All data lives in one Firestore doc, meta/level3Map:
//     { trays: { "N2-7": { date, ready, readyDate, type: "new"|"old" } },
//       history: [ { k, crop, plants, date, readyDate, type, exitType, exitDate, note } ] }
//   A key is rack + tier + "-" + position, e.g. "N2-7" = North rack, tier 2, tray 7.
// ============================================================================
import { getApps, getApp, initializeApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import { getFirestore, doc, onSnapshot, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

const app = getApps().length ? getApp() : initializeApp(window.FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app);
const REF = doc(db, "meta", "level3Map");
const root = document.getElementById("level3LogRoot");

const POSMAX = 13;
const posOf = (r) => (r === "N" ? 11 : 13);   // North rack 11 trays per tier, South rack 13
const TIERS = [6, 5, 4, 3, 2, 1];
const RACKS = [
  { id: "N", name: "North rack", tiers: { 1: "Ice Plant", 2: "Ice Plant", 3: "Garland Chrysanthemum", 4: "Red Coral Lettuce", 5: "Crystal Green Lettuce", 6: "Mini Red Romaine Lettuce" } },
  { id: "S", name: "South rack", tiers: { 1: "Perilla", 2: "Mustard", 3: "Sorrel", 4: "Mizuna", 5: "Swiss Chard", 6: "Kale" } }
];
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const CUT = "2026-10-01";
const TOTAL = TIERS.length * (11 + 13);

const cropAt = (r, t) => RACKS.find(x => x.id === r).tiers[t];
const ppt = (crop) => (crop === "Ice Plant" ? 80 : 120);
// Ice Plant tiers (North T1, T2): trays 1-3 and 9-11 are on the salted tank 3N1, the middle trays 4-8 on the normal nutrient tank 3N2.
const AGE_ALERT = 40;
const READY_DAYS = 45;
const MID_FROM = 25, MID_TO = 39;
const flt = { ready: false, notfull: false, empty: false, crops: new Set() };
const fltStatus = () => flt.ready || flt.notfull || flt.empty;
const fltOn = () => fltStatus() || flt.crops.size > 0;
const isBuffer = (r, t, p) => r === "S" && p <= 1;
const isSalted = (r, t, p) => r === "N" && (t === 1 || t === 2) && (p <= 3 || p >= 9);
const keyOf = (r, t, p) => r + t + "-" + p;
function parseKey(k){ const m = /^([NS])(\d)-(\d+)$/.exec(k); return m ? { r: m[1], t: +m[2], p: +m[3] } : null; }
const cropOfKey = (k, trays) => { const q = parseKey(k); if (!q) return ""; const tr = (trays || state.trays)[k]; return (tr && tr.crop) || cropAt(q.r, q.t); };
const tierCropOfKey = (k) => { const q = parseKey(k); return q ? cropAt(q.r, q.t) : ""; };

let state = { trays: {}, history: [], empties: {}, log: [], planner: {}, agv: null };
let placing = false;
let multi = false;
let logN = 20, logWho = "all";
const openSec = new Set();
const touched = new Map(); let touchTimer = null;
const noU = (t) => { if (!t) return t; const o = Object.assign({}, t); delete o.u; return o; };
let loaded = false, isAdmin = false, loadError = "", showHistory = false, showDates = true, last = null;
const sel = new Set();

function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function toDate(s){ const p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
function toKey(d){ return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0"); }
function today(){ const d = new Date(); if (d.getHours() < 7) d.setDate(d.getDate() - 1); return toKey(d); }
const empOf = (v) => { const p = String(v || "").split("|"); return p[0] === "dirty" || p[0] === "clean" ? { st: p[0], d: p[1] || "" } : null; };
function fmtShort(key){ if (!key) return ""; const d = toDate(key); return d.getDate() + " " + MONTHS[d.getMonth()]; }
function fmtFull(key){ if (!key) return "No date"; const d = toDate(key); return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear(); }
function daysBetween(a, b){ if (!a || !b) return null; return Math.round((toDate(b) - toDate(a)) / 86400000); }
function plural(n, w){ return n + " " + w + (n === 1 ? "" : "s"); }
const clone = (o) => JSON.parse(JSON.stringify(o));
const label = (r, t, p) => "T" + t + " " + r + p;

const STYLE = `
.l3m-rack{margin:6px 0 18px}
.l3m-rack h4{margin:0 0 6px;font-family:'Cormorant Garamond',serif;font-size:20px;font-weight:600}
.l3m-scroll{overflow-x:auto;padding:10px;margin:-10px}
.l3m-tier{min-width:560px;margin:0 0 10px}
.l3m-th{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 4px;font-size:13px}
.l3m-th .t{font-weight:700;cursor:pointer;padding:2px 8px;border-radius:999px;background:var(--card2,#f1ebe4);border:1px solid rgba(0,0,0,.12)}
.l3m-th .c{font-weight:600}
.l3m-th .n{opacity:.7}
.l3m-th .salt{font-size:11px;color:#3d6a94}
.l3m-th button{font-size:12px;padding:3px 9px}
.l3m-cells{display:grid;gap:4px}
.l3m-cell{border:1.5px solid rgba(0,0,0,.2);border-radius:8px;background:var(--card,#f7f3ee);padding:4px 0 3px;text-align:center;line-height:1.15;min-height:46px;font:inherit;color:inherit;cursor:default}
.l3m-cell b{display:block;font-size:13px}
.l3m-cell i{display:block;font-style:normal;font-size:9.5px;opacity:.75;white-space:nowrap}
.l3m-cell.salt{border-style:dashed;border-color:#5b8db8}
.l3m-cell.grow{background:var(--blush,#ecd6cb)}
.l3m-cell.ready{background:var(--sage,#d3dccf)}
.l3m-cell.sel{outline:3px solid var(--green,#35473a);outline-offset:1px}
.l3m-adm .l3m-cell{cursor:pointer}
.l3m-bar{position:sticky;bottom:64px;z-index:5;display:flex;gap:6px;flex-wrap:wrap;align-items:center;background:var(--card,#f7f3ee);border:1.5px solid var(--green,#35473a);border-radius:14px;padding:8px 10px;margin:8px 0;box-shadow:0 4px 14px rgba(0,0,0,.12)}
.l3m-bar .cnt{font-weight:600;margin-right:6px}
.l3m-leg{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;margin:4px 0 10px}
.l3r{position:fixed;inset:0;z-index:2000;background:var(--bg,#eee8e2);overflow:auto;display:none;-webkit-overflow-scrolling:touch;touch-action:manipulation}
.l3r.on{display:block}
.l3r-in{max-width:920px;margin:0 auto;padding:16px 18px 140px}
.l3r h2{font-family:'Cormorant Garamond',serif;font-size:38px;margin:14px 0 6px}
.l3r h3{font-size:22px;margin:22px 0 8px}
.l3r .sub{font-size:19px;opacity:.75;margin:0 0 10px}
.l3r button{font:inherit;font-size:22px;min-height:72px;padding:10px 18px;border-radius:18px;border:2.5px solid var(--green,#35473a);background:var(--card,#f7f3ee);color:var(--ink,#2c3a30);cursor:pointer}
.l3r button:active{transform:scale(.97)}
.l3r button[disabled]{opacity:.35}
.l3r button.on{background:var(--green,#35473a);color:#fff}
.l3r button.go{background:var(--green,#35473a);color:#fff;font-size:26px;font-weight:700;min-height:84px;width:100%}
.l3r-top{display:flex;justify-content:space-between;gap:10px}
.l3r-top button{min-width:140px}
.l3r-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}
.l3r-grid button{display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;min-height:96px}
.l3r-grid button b{font-size:24px}
.l3r-grid button span{font-size:17px;opacity:.8}
.l3r-nums{display:grid;gap:10px;grid-template-columns:repeat(5,1fr)}
.l3r-nums button{font-size:30px;font-weight:700;min-height:84px}
.l3r-two{display:grid;gap:12px;grid-template-columns:1fr 1fr}
.l3r-date{display:grid;grid-template-columns:84px 1fr 84px;gap:10px;align-items:center}
.l3r-date .d{font-size:26px;font-weight:700;text-align:center}
.l3r-quick{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:10px}
.l3r-quick input{font:inherit;font-size:20px;min-height:72px;border-radius:18px;border:2.5px solid var(--green,#35473a);padding:8px 12px;background:var(--card,#f7f3ee);width:100%}
.l3r-msg{background:var(--sage,#d3dccf);border-radius:16px;padding:14px 18px;font-size:22px;font-weight:700;margin:12px 0}
.l3r-save{position:fixed;left:0;right:0;bottom:0;padding:12px 18px 18px;background:linear-gradient(transparent,var(--bg,#eee8e2) 30%)}
.l3r-save .in{max-width:920px;margin:0 auto}
.l3m-cell.pre i{color:#b71c1c;font-weight:800;opacity:1}
.l3m-cell.dirty{background:#dcc7ab;border-color:#8a5a2b;border-width:2px}
.l3m-cell.dirty i{opacity:1;font-weight:800;color:#6b3f12;font-size:10px}
.l3m-cell.clean{background:#e1f0fa}
.l3m-cell.clean i{opacity:1;font-weight:700;color:#2a6a96;font-size:10px}
.l3m-cell.smp{background:#ddd5f3;border-color:#6b5bb0;border-width:2px}
.l3m-cell.smp s.cr{color:#4a3a94}
.l3m-cell.off{background:#f7d9a6;border-color:#d4871c;border-width:2px}
.l3m-cell{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;min-height:78px;padding:3px 2px 3px;overflow:hidden;box-sizing:border-box}
.l3m-cell .tp{display:flex;justify-content:space-between;align-items:center;min-height:13px;padding:0 1px}
.l3m-cell .tp strong.pp{font-size:12px;font-weight:900;color:#1f9d3a;line-height:1}
.l3m-cell .tp strong.cvm{font-size:11px;font-weight:900;color:#fff;background:#1e6fb8;border-radius:4px;padding:1px 4px;line-height:1.1;margin-left:2px}
.l3m-cell .tp .lft{display:flex;align-items:center;gap:2px}
.vt-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
.vt{border-collapse:collapse;width:100%;font-size:13px;white-space:nowrap}
.vt th{font-size:10.5px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:#7a7a6e;padding:6px 5px;text-align:center;line-height:1.25;border-bottom:1.5px solid rgba(0,0,0,.18)}
.vt td{padding:5px 5px;text-align:center;border-bottom:1px solid rgba(0,0,0,.08);line-height:1.2}
.vt .l{text-align:left}
.vt-s{opacity:.62;font-size:12px}.vt-day{display:flex;align-items:center;gap:10px;margin:0 0 8px;font-size:13px}.vt-day input{font:inherit;padding:3px 6px;border:1px solid #c9c9bd;border-radius:6px;background:#fff;margin-left:6px}.vt-day .btn{padding:3px 10px;font-size:12px}
.vt-o{color:#1e6fb8;cursor:help;text-decoration:underline dotted;text-underline-offset:3px}
.vt-tot td{background:#d3dccf;font-weight:800;border-bottom:0}
.l3m-cell.rec:not(.dirty){box-shadow:inset 0 0 0 3px #1e6fb8}
.l3m-cell.recp:not(.dirty){animation:l3rec 1.1s ease-in-out infinite}
@keyframes l3rec{0%,100%{box-shadow:inset 0 0 0 3px #1e6fb8,inset 0 0 0 0 rgba(30,111,184,0)}50%{box-shadow:inset 0 0 0 4px #1e6fb8,inset 0 0 16px 7px rgba(30,111,184,.5)}}
.agv-rail{border-top:2px dashed #b9b4a8;margin:14px 0 6px;padding-top:2px;font-size:11px;color:#8a8576}
.agv-box{display:flex;align-items:center;gap:14px;border:2.5px solid #35473a;border-radius:12px;background:#fff;padding:10px 14px;max-width:640px;margin:8px 0}
.agv-tt{flex:1;min-width:0}.agv-tt b{display:block;font-size:15px;letter-spacing:.04em}.agv-tt span{font-size:11px;font-weight:800;letter-spacing:.06em;color:#35473a}.agv-tt p{margin:4px 0 0;font-size:12px;opacity:.75}
.agv-slot{width:92px;flex:0 0 92px}.agv-slot .l3m-cell{width:92px}
.l3m-cell.agve{border-style:dashed;opacity:.8;cursor:default;background:#faf8f3}
.l3m-cell.agvc{border-color:#35473a;border-width:2.5px}
.agv-toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#35473a;color:#fff;padding:10px 14px;border-radius:12px;z-index:60;box-shadow:0 4px 18px rgba(0,0,0,.3);display:flex;gap:12px;align-items:center;font-size:14px}
.agv-toast .btn{padding:4px 10px}
.l3m-cell.placeable:not(.dim){cursor:copy}
.hp-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
.hp-t{border-collapse:collapse;font-size:12px;width:100%}
.hp-t th{background:#35473a;color:#fff;font-size:10px;font-weight:700;padding:4px 3px;text-align:center;border:1px solid rgba(255,255,255,.25);line-height:1.15}
.hp-t th.l{text-align:left;padding-left:6px}
.hp-t th.b{background:#4f6b57}
.hp-t td{border:1px solid rgba(0,0,0,.18);padding:3px 3px;text-align:center;vertical-align:middle;white-space:nowrap}
.hp-t td.cr{text-align:left;font-weight:800;position:sticky;left:0;background:#f7f3ee;padding-left:6px}
.hp-t td.tx{text-align:left;white-space:normal;min-width:120px}
.hp-t tr.tot td{background:#d3dccf;font-weight:800}
.hp-t td.rd{background:#c6efce;color:#1f5d2a;font-weight:700}
.hp-t td.ng{color:#c00000;font-weight:700}
.hp-n{opacity:.6;font-size:10.5px}
.hp-t tr.nt td{background:#fbf9f4;padding:2px 4px 4px;text-align:left;border-top:0}
.hp-t tr.m td{border-bottom:0}
.hp-nt{display:flex;align-items:center;gap:6px}.hp-nt span{font-size:10px;font-weight:700;text-transform:uppercase;color:#7a7a6e;letter-spacing:.03em}
.hp-nt .hp-in.t{flex:1;min-width:0;width:auto}
.hp-nt .hp-ro{min-width:0;flex:1}
.hp-in{font:inherit;font-size:12px;width:100%;box-sizing:border-box;border:1px solid rgba(0,0,0,.2);border-radius:5px;padding:3px 5px;background:#fff8dc;color:#1a3fb5}
.hp-in.n{width:42px;text-align:center;padding:3px 2px}
.hp-ro{display:block;min-width:120px;text-align:left;white-space:pre-wrap}
.l3m-cell .tp em{margin-left:auto;font-size:9.5px;font-style:normal;font-weight:800;color:#9a4a3a;line-height:1}
.l3m-cell .ft{display:flex;flex-wrap:wrap;justify-content:center;align-content:flex-start;gap:2px;margin-top:auto;padding-top:2px;min-height:15px}
.l3m-cell .ft>*{flex:0 0 auto}
.l3m-cell .ft>s.cr{flex:0 0 100%}
.l3m-cell s.cr{display:block;max-width:100%;text-decoration:none;font-size:8.5px;font-weight:800;line-height:1;color:#8a4b00;background:rgba(212,135,28,.22);border-radius:5px;padding:2px 3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box}
.l3m-cell.smp s.cr{color:#4a3a94;background:rgba(107,91,176,.2)}
.l3m-cell var.ag{display:block;font-style:normal;font-size:9px;font-weight:800;line-height:1;color:#fff;background:#1a237e;border-radius:5px;padding:2px 4px}
.l3m-cell var.nw{display:block;font-style:normal;font-size:8.5px;font-weight:900;letter-spacing:.03em;line-height:1;color:#fff;background:#2e7d32;border-radius:5px;padding:2px 4px}
.l3m-cell var.dn{display:block;font-style:normal;font-size:9.5px;font-weight:700;line-height:1;color:#4a5a4f;padding:2px 4px}
.l3m-cell var.md{display:block;font-style:normal;font-size:9px;font-weight:800;line-height:1;color:#5c4a00;background:#e6cf5c;border-radius:5px;padding:2px 4px}
.l3m-cell.pre{border-left:6px solid #c62828;border-left-style:solid}
.l3m-cell.pre i{color:#b71c1c;font-weight:800;opacity:1}
.l3m-cell.old40{border-top:6px solid #1a237e;border-top-style:solid}
.l3m-cell.buf{border-bottom:6px solid #2f7f86;border-bottom-style:solid}
.l3m-cell.dirty{animation:l3pulse 1.4s ease-in-out infinite,l3shake 3.2s ease-in-out infinite;border-color:#c62828;border-width:2px}
.l3m-cell.dirty i{color:#9a1c1c}
.l3m-cell.dirty::after{content:"CLEAN ME";display:block;margin:auto auto 0;font-size:7.5px;font-weight:900;letter-spacing:.04em;line-height:1;color:#fff;background:#c62828;border-radius:5px;padding:2px 4px;animation:l3blink 1.4s steps(2,jump-none) infinite}
.l3m-cell.dirty .ft{display:none}
.l3-dirtycard{animation:l3pulse 1.6s ease-in-out infinite}
@keyframes l3pulse{0%,100%{box-shadow:inset 0 0 0 0 rgba(198,40,40,0),inset 0 0 6px 0 rgba(198,40,40,.15)}50%{box-shadow:inset 0 0 0 4px rgba(198,40,40,.55),inset 0 0 12px 2px rgba(198,40,40,.35)}}
@keyframes l3shake{0%,70%,100%{transform:translateX(0) rotate(0)}74%{transform:translateX(-1.5px) rotate(-1.5deg)}78%{transform:translateX(1.5px) rotate(1.5deg)}82%{transform:translateX(-1.5px) rotate(-1.5deg)}86%{transform:translateX(1.5px) rotate(1.5deg)}90%{transform:translateX(0) rotate(0)}}
@keyframes l3blink{0%{opacity:1}50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.l3m-cell.dirty,.l3m-cell.dirty::after,.l3-dirtycard{animation:none}}
.l3m-cell{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.l3m-cell.lp{transform:scale(.94);opacity:.7}
.l3m-cell.drop{outline:3px solid #2e7d32;outline-offset:1px;background:#d9efd5}
.l3m-ghost{position:fixed;z-index:3000;pointer-events:none;background:#35473a;color:#fff;border-radius:12px;padding:8px 12px;font:700 14px Inter,system-ui,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35);transform:translate(-50%,-130%)}
.al-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:2px 0 12px}
.al-st{background:var(--card,#f7f3ee);border:1px solid rgba(0,0,0,.1);border-radius:12px;padding:10px 12px}
.al-st b{display:block;font-size:24px;line-height:1.1;color:#35473a}
.al-st span{display:block;font-size:11px;letter-spacing:.03em;text-transform:uppercase;opacity:.65;margin-top:3px}
.al-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.al-chip{display:inline-flex;align-items:center;gap:6px;font:600 13px Inter,system-ui,sans-serif;border:1.5px solid rgba(0,0,0,.18);background:#fff;color:#35473a;border-radius:999px;padding:5px 11px 5px 6px;cursor:pointer}
.al-chip:first-child{padding-left:11px}
.al-chip i{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;color:#fff;font-style:normal;font-size:11px;font-weight:800}
.al-chip small{opacity:.6;font-weight:700}
.al-chip.on{background:#35473a;color:#fff;border-color:#35473a}
.al-chip.on small{opacity:.8}
.al-list{border:1px solid rgba(0,0,0,.1);border-radius:14px;background:#fff;overflow:hidden}
.al-day{background:#f1ece5;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#6b665e;padding:6px 14px;border-top:1px solid rgba(0,0,0,.06)}
.al-day:first-child{border-top:0}
.al-row{display:flex;align-items:flex-start;gap:12px;padding:11px 14px;border-top:1px solid rgba(0,0,0,.06)}
.al-day + .al-row{border-top:0}
.al-av{flex:0 0 auto;width:34px;height:34px;border-radius:50%;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:15px}
.al-mid{flex:1 1 auto;min-width:0}
.al-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.al-by{font-weight:800;font-size:14px;color:#2c3a30}
.al-bd{font-size:10.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;border-radius:999px;padding:2px 8px}
.al-bd.un{background:#dfe3ea;color:#3a4558}
.al-row.undone .al-hd,.al-row.undone .al-sub{text-decoration:line-through;opacity:.55}
.al-und{margin-top:4px;font-size:11px;font-weight:700;color:#3a4558}
.al-undo{margin-top:6px;font:inherit;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;border:1.5px solid #35473a;background:transparent;color:#35473a;cursor:pointer}
.al-undo:hover{background:#35473a;color:#fff}
.al-bd.hv{background:#d3e6d0;color:#1f5d2a}.al-bd.dp{background:#f6d4d0;color:#9a2a22}.al-bd.tp{background:#d6e6f2;color:#1e5b86}
.al-bd.sh{background:#e3dcf4;color:#4a3a94}.al-bd.rd{background:#f7e6b8;color:#7a5600}.al-bd.ed{background:#e8e4de;color:#5b564e}.al-bd.rm{background:#ead9d9;color:#7a3a3a}
.al-hd{font-size:14px;margin-top:3px;color:#2c3a30;overflow-wrap:anywhere}
.al-sub{font-size:12.5px;opacity:.7;margin-top:2px;overflow-wrap:anywhere}
.al-tm{flex:0 0 auto;text-align:right;font-size:11.5px;line-height:1.3}
.al-tm b{display:block;font-size:13px}
.al-tm span{opacity:.6;white-space:nowrap}
.al-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:10px;font-size:12.5px;opacity:.9}
.flt-bar{display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 10px}
.flt-btn{display:inline-flex;align-items:center;gap:8px;font:600 14px Inter,system-ui,sans-serif;border:1.5px solid rgba(0,0,0,.22);background:#fff;color:#2c3a30;border-radius:999px;padding:8px 14px 8px 10px;cursor:pointer}
.flt-sw{width:18px;height:18px;border-radius:50%;border:2px solid #9aa59c;background:#fff;box-sizing:border-box;position:relative}
.flt-btn b{background:#efeae3;border-radius:999px;padding:2px 9px;font-size:13px;min-width:20px;text-align:center}
.flt-btn.on{background:#35473a;border-color:#35473a;color:#fff}
.flt-btn.on .flt-sw{background:#7ed08a;border-color:#fff}
.flt-btn.on .flt-sw::after{content:"";position:absolute;left:4px;top:1px;width:4px;height:8px;border:solid #1f3a26;border-width:0 2px 2px 0;transform:rotate(45deg)}
.flt-btn.on b{background:rgba(255,255,255,.2);color:#fff}
.flt-croprow{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 10px}
.flt-lbl{font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;opacity:.6;margin-right:2px}
.flt-chip{display:inline-flex;align-items:center;gap:6px;font:600 12.5px Inter,system-ui,sans-serif;border:1.5px solid rgba(0,0,0,.2);background:#fff;color:#2c3a30;border-radius:999px;padding:5px 8px 5px 11px;cursor:pointer}
.flt-chip b{background:#efeae3;border-radius:999px;padding:1px 7px;font-size:11.5px}
.flt-chip.on{background:#35473a;border-color:#35473a;color:#fff}
.flt-chip.on b{background:rgba(255,255,255,.22);color:#fff}
.flt-clear{font:600 12.5px Inter,system-ui,sans-serif;border:0;background:none;color:#9a4a3a;text-decoration:underline;cursor:pointer;padding:4px 6px}
.flt-total{display:flex;align-items:center;gap:16px;flex-wrap:wrap;background:#eef4ea;border:1.5px solid #6d8f6a;border-radius:14px;padding:10px 16px;margin:0 0 12px}
.flt-num{display:flex;align-items:baseline;gap:8px}
.flt-num b{font-size:34px;line-height:1;color:#35473a}
.flt-num span{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;opacity:.7}
.flt-det{font-size:13.5px;line-height:1.5}
.flt-note{font-size:12px;opacity:.65}
.l3m-rack.filtering .l3m-cell.dim{opacity:.22;filter:grayscale(.6);cursor:not-allowed !important}
.l3m-rack.filtering .l3m-cell.hl{outline:3px solid #35473a;outline-offset:-1px;box-shadow:0 0 0 2px #fff inset}
.l3-swipe{display:none}
@media (max-width:640px){
  .nl-table{display:block;overflow-x:auto;max-width:100%;-webkit-overflow-scrolling:touch}
  .nl-caps{grid-template-columns:1fr !important}
  .nl-cap-row{flex-wrap:wrap}
  .nl-bh{flex-wrap:wrap}
  .l3m-tier{min-width:0}
  .tab-btn{overflow:hidden}
  .tab-label{white-space:normal !important;text-align:center;line-height:1.15;overflow-wrap:anywhere;max-width:100%}
  .tabs{align-items:stretch}
  .l3m-cells{grid-template-columns:repeat(6,minmax(0,1fr)) !important;gap:5px}
  .l3m-cell{min-height:72px;padding:2px 1px 2px}
  .l3m-cell s.cr{white-space:normal;text-overflow:clip;overflow-wrap:anywhere;text-align:center;font-size:8px}
  .l3m-cell b{font-size:15px}
  .al-stats{grid-template-columns:repeat(2,1fr)}
  .al-row{padding:10px 10px;gap:9px}
  .al-av{width:30px;height:30px;font-size:13px}
  .l3m-th{gap:6px}
  .l3m-th button{font-size:13px;padding:6px 11px}
  .l3-swipe{display:block}
  .nl-root{overflow-x:hidden}
  .nl-modal{max-width:100% !important}
  .l3m-leg{display:flex;flex-wrap:wrap;gap:6px 12px;font-size:12px}
}
.l3m-leg span{display:inline-flex;align-items:center;gap:5px}
.tm-sub{font-size:13px;line-height:1.35;margin:0 0 8px}.tm-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}.tm-row .field,.tm-card{min-width:0}.tm-row input,.tm-row select,.tm-card>input,#l3mModal #l3mCrop,#l3mModal #l3mCvName{width:100%;box-sizing:border-box;min-width:0;max-width:100%}.tm-inl input{box-sizing:border-box}#l3mModal{overflow-x:hidden}#l3mModal input:not([type=checkbox]):not([type=radio]),#l3mModal select{max-width:100%;box-sizing:border-box}#l3mModal .row2,#l3mModal .field{min-width:0}.tm-checks{display:flex;gap:18px;flex-wrap:wrap;margin:2px 0 8px}.tm-checks label{display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600;text-transform:none;letter-spacing:0}.tm-checks input{width:20px;height:20px}.tm-card{background:#fff;border:1px solid #e1ded2;border-radius:12px;padding:9px 11px;margin:8px 0}.tm-t{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:#5d5d52;margin-bottom:6px}.tm-t small{text-transform:none;font-weight:500;letter-spacing:0;opacity:.8}.tm-card>input{width:100%;box-sizing:border-box;margin-bottom:8px}.tm-inl{display:flex;gap:8px}.tm-inl input{flex:1;min-width:0}.tm-inl .btn{flex:0 0 auto}.tm-2 .btn{flex:1}.tm-small{display:flex;gap:8px;margin:6px 0}.tm-small .btn{flex:1;font-size:13px;padding:8px 6px}.tm-foot{display:flex;gap:8px;margin-top:8px}.tm-foot .btn{flex:1}
.l3m-leg u{display:inline-block;width:14px;height:14px;border-radius:4px;border:1.5px solid rgba(0,0,0,.25);text-decoration:none}
`;

// ---------------------------------------------------------------- data
function init(){
  const st = document.createElement("style"); st.textContent = STYLE; document.head.appendChild(st);
  const ov = document.createElement("div");
  ov.className = "overlay"; ov.id = "l3mOverlay";
  ov.innerHTML = '<div class="modal nl-modal" id="l3mModal"></div>';
  document.body.appendChild(ov);
  root.addEventListener("click", onClick);
  root.addEventListener("change", (e) => { const t = e.target; if (t && t.id === "vtDay"){ vtDay = t.value || ""; render(); return; } if (t && t.dataset && t.dataset.pl){ const i = t.dataset.pl.lastIndexOf("|"); savePlanner(t.dataset.pl.slice(0, i), t.dataset.pl.slice(i + 1), t.value); } });
  ov.addEventListener("click", onClick);
  ov.addEventListener("change", (e) => { if (e.target && e.target.id === "l3mCv"){ const n = document.getElementById("l3mCvName"); if (n){ n.style.display = e.target.checked ? "" : "none"; if (e.target.checked) n.focus(); } } if (e.target && e.target.id === "l3mCrop"){ const n = document.getElementById("l3mCropNew"); if (n){ n.style.display = e.target.value === "__new__" ? "" : "none"; if (e.target.value === "__new__") n.focus(); } } });
  const ro = document.createElement("div"); ro.className = "l3r"; ro.id = "l3rOverlay"; document.body.appendChild(ro);
  ro.addEventListener("click", onRecClick); ro.addEventListener("change", onRecChange);
  onAuthStateChanged(auth, (user) => { isAdmin = !!user; if (!isAdmin) sel.clear(); render(); });
  onSnapshot(REF, (snap) => {
    if (snap.exists()){
      const d = snap.data();
      state = { trays: d.trays && typeof d.trays === "object" ? d.trays : {}, history: Array.isArray(d.history) ? d.history : [], empties: d.empties && typeof d.empties === "object" ? d.empties : {}, log: Array.isArray(d.log) ? d.log : [], planner: d.planner && typeof d.planner === "object" ? d.planner : {}, agv: d.agv && d.agv.tray ? d.agv : null };
    }
    loaded = true; loadError = "";
    render();
  }, (err) => { loadError = err.message; render(); });
  render();
}

let pendingTop = null;
function markEdited(prev, next){
  const me = whoName(auth.currentUser), nowIso = new Date().toISOString(), keys = new Set([...Object.keys(prev.trays || {}), ...Object.keys(next.trays || {}), ...Object.keys(prev.empties || {}), ...Object.keys(next.empties || {})]);
  keys.forEach(k => {
    const a = (prev.trays || {})[k], b = (next.trays || {})[k], ea = (prev.empties || {})[k], eb = (next.empties || {})[k];
    if (JSON.stringify(noU(a) || null) !== JSON.stringify(noU(b) || null) || (!b && ea !== eb)){
      if (b) b.u = { by: me, t: nowIso };
      touched.set(k, Date.now());
    }
  });
  if (JSON.stringify(noU(prev.agv && prev.agv.tray) || null) !== JSON.stringify(noU(next.agv && next.agv.tray) || null)) touched.set("AGV", Date.now());
  clearTimeout(touchTimer); touchTimer = setTimeout(() => { render(); }, 10200);
}
async function mutate(fn){
  if (!isAdmin){ alert("Log in as admin to make changes."); return false; }
  if (!loaded){ alert("Still loading — try again in a moment."); return false; }
  last = clone(state);
  const next = clone(state);
  fn(next);
  next.empties = next.empties || {};
  Object.keys(next.empties).forEach(k => { if (next.trays[k]) delete next.empties[k]; });
  markEdited(state, next);
  try { const ents = logDiff(state, next, whoName(auth.currentUser)); if (ents.length) next.log = ents.concat(Array.isArray(next.log) ? next.log : []).slice(0, 600); next.log.forEach((x, i) => { if (i >= 40){ delete x.ub; delete x.ua; delete x.eb; delete x.ea; delete x.hn; } }); } catch (err){ console.warn("log", err); }
  state = next; pendingTop = null;
  render();
  try { await setDoc(REF, next); return true; }
  catch (e){ alert("Couldn't save: " + e.message); return false; }
}

async function undo(){
  if (!last) return;
  if (!confirm("Undo the last change?")) return;
  const prev = last; last = null;
  state = prev; sel.clear(); render();
  try { await setDoc(REF, prev); } catch (e){ alert("Couldn't save: " + e.message); }
}

const occAll = () => { const l = occ(), a = state.agv && state.agv.tray; if (a){ const q = parseKey(state.agv.from) || { r: "N", t: 1 }; l.push(Object.assign({ k: "AGV", r: q.r, t: q.t, p: 0 }, a, { tierCrop: cropAt(q.r, q.t), crop: a.crop || cropAt(q.r, q.t) })); } return l; };
const occ = () => Object.keys(state.trays).map(k => Object.assign({ k }, parseKey(k), state.trays[k])).filter(x => x.r && x.p >= 1 && x.p <= posOf(x.r)).map(x => Object.assign(x, { tierCrop: cropAt(x.r, x.t), crop: x.crop || cropAt(x.r, x.t) }));
function fltOf(r, t, p){
  const k = keyOf(r, t, p), tr = state.trays[k], out = [];
  if (!tr){ out.push("empty"); return out; }
  const age = tr.date ? daysBetween(tr.date, today()) : null;
  if (age != null && age >= READY_DAYS) out.push("ready");
  if (plOf(tr, cropOfKey(k)) < ppt(cropOfKey(k))) out.push("notfull");
  return out;
}
const fltCropOK = (r, t, p) => !flt.crops.size || flt.crops.has(cropOfKey(keyOf(r, t, p)));
function fltMatch(r, t, p){
  if (!fltOn() || !fltCropOK(r, t, p)) return false;
  if (fltStatus()) return fltOf(r, t, p).some(x => flt[x]);
  return !!state.trays[keyOf(r, t, p)];
}
function fltPanel(){
  const c = { ready: 0, notfull: 0, empty: 0 }, hit = { N: 0, S: 0 }, cropN = {};
  let uniq = 0, plants = 0;
  RACKS.forEach(rk => TIERS.forEach(t => { for (let p = 1; p <= posOf(rk.id); p++){
    const k = keyOf(rk.id, t, p), tr = state.trays[k], cr = cropOfKey(k);
    if (tr) cropN[cr] = (cropN[cr] || 0) + 1;
    if (fltCropOK(rk.id, t, p)) fltOf(rk.id, t, p).forEach(x => { c[x]++; });
    if (fltMatch(rk.id, t, p)){ uniq++; hit[rk.id]++; if (tr) plants += plOf(tr, cr); }
  } }));
  const btn = (id, txt, n) => '<button class="flt-btn' + (flt[id] ? " on" : "") + '" data-action="flt" data-f="' + id + '" aria-pressed="' + (flt[id] ? "true" : "false") + '"><span class="flt-sw"></span><span class="flt-t">' + txt + '</span><b>' + n + '</b></button>';
  const names = [...CROP_ORDER, ...sampleNames()].filter((v, i, a) => a.indexOf(v) === i);
  const chip = (cr) => '<button class="flt-chip' + (flt.crops.has(cr) ? " on" : "") + '" data-action="fltCrop" data-c="' + esc(cr) + '" aria-pressed="' + (flt.crops.has(cr) ? "true" : "false") + '">' + esc(cr) + '<b>' + (cropN[cr] || 0) + '</b></button>';
  let h = '<div class="flt-bar">' + btn("ready", READY_DAYS + "+ days — ready to harvest", c.ready) + btn("notfull", "Not full trays", c.notfull) + btn("empty", "Empty trays", c.empty) + '</div>' +
    '<div class="flt-croprow"><span class="flt-lbl">Crop</span>' + names.map(chip).join("") + (flt.crops.size ? '<button class="flt-clear" data-action="fltCropClear">Clear crops</button>' : '') + '</div>';
  if (fltOn()){
    const parts = []; if (flt.crops.size) parts.push([...flt.crops].join(" + ")); if (flt.ready) parts.push(READY_DAYS + "+ days " + c.ready); if (flt.notfull) parts.push("not full " + c.notfull); if (flt.empty) parts.push("empty " + c.empty);
    const groups = (flt.ready ? 1 : 0) + (flt.notfull ? 1 : 0) + (flt.empty ? 1 : 0);
    h += '<div class="flt-total"><div class="flt-num"><b>' + uniq + '</b><span>' + (uniq === 1 ? "tray" : "trays") + ' highlighted</span></div><div class="flt-det"><div>' + parts.join(" · ") + '</div><div>North ' + hit.N + ' · South ' + hit.S + (plants ? ' · ' + plants + ' plants in these trays' : '') + '</div>' + (groups > 1 ? '<div class="flt-note">A tray in more than one group is counted once in the total.</div>' : '') + (flt.crops.size && groups ? '<div class="flt-note">Crop and the toggles above combine: only trays of the chosen crop(s) that also match a toggle are highlighted.</div>' : '') + '</div></div>';
  }
  return h;
}
const plOf = (tr, crop) => (tr && Number(tr.plants) > 0 ? Math.round(Number(tr.plants)) : ppt(crop));
const trayPlants = (x) => plOf(x, x.crop);
const parsePl = (v) => { const n = Math.round(Number(v)); return n >= 1 ? n : null; };
const setPl = (tr, n, crop) => { if (n && n !== ppt(crop)) tr.plants = n; else delete tr.plants; };
const plantsField = (crop, cur, blankNote) => '<div class="field"><label>Plants in the tray' + (crop ? ' (full tray = ' + ppt(crop) + ')' : '') + '</label><input type="number" inputmode="numeric" id="l3mPl" min="1" step="1" placeholder="' + (blankNote || "full tray") + '" value="' + (cur || "") + '"></div>';

// ---------------------------------------------------------------- render
// ---------------------------------------------------------------- action history
const PEOPLE = { "omegapeanut@gmail.com": "YS" };
function whoName(u){
  const e = String((u && u.email) || "").toLowerCase();
  if (PEOPLE[e]) return PEOPLE[e];
  if (e.includes("hasan")) return "Hasan";
  if (e.includes("meraj")) return "Meraj";
  const n = e.split("@")[0].replace(/[^a-z0-9]+/g, " ").trim();
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : "Unknown";
}
function logDiff(prevR, nextR, by){
  const stripU = (tr) => { const o = {}; Object.keys(tr || {}).forEach(k => { o[k] = noU(tr[k]); }); return o; };
  const prev = Object.assign({}, prevR, { trays: stripU(prevR.trays) }), next = Object.assign({}, nextR, { trays: stripU(nextR.trays) });
  const sigOf = (tr, k, trays) => tr.date + "|" + (tr.type === "old" ? "old" : "new") + "|" + cropOfKey(k, trays);
  const out = [], now = new Date().toISOString();
  const mk = (a, o) => Object.assign({ t: now, by, a }, o);
  const newHist = (next.history || []).slice((prev.history || []).length);
  const exited = new Set(newHist.map(x => x.k));
  // harvests and disposals (grouped by kind + crop)
  const hg = {};
  newHist.forEach(x => { const a = x.exitType === "harvested" ? "harvest" : "dispose"; const g = (hg[a + "|" + x.crop] = hg[a + "|" + x.crop] || { a, crop: x.crop, keys: [], plants: 0, partial: false }); if (!g.keys.includes(x.k)) g.keys.push(x.k); g.plants += x.plants || 0; if (/^partial/.test(x.note || "")) g.partial = true; });
  Object.values(hg).forEach(g => out.push(mk(g.a, { crop: g.crop, keys: g.keys, plants: g.plants, partial: g.partial })));
  const pk = Object.keys(prev.trays || {}), nk = Object.keys(next.trays || {});
  let added = nk.filter(k => !prev.trays[k]), removed = pk.filter(k => !next.trays[k] && !exited.has(k));
  const agvOut = !(prevR.agv && prevR.agv.tray) && !!(nextR.agv && nextR.agv.tray), agvIn = !!(prevR.agv && prevR.agv.tray) && !(nextR.agv && nextR.agv.tray);
  let agvOutKey = null, agvInKey = null;
  if (agvOut){ agvOutKey = nextR.agv.from; removed = removed.filter(k => k !== agvOutKey); }
  if (agvIn){ agvInKey = added.find(k => next.trays[k].date === prevR.agv.tray.date) || null; added = added.filter(k => k !== agvInKey); }
  const changed = pk.filter(k => next.trays[k] && prev.trays[k] && JSON.stringify(prev.trays[k]) !== JSON.stringify(next.trays[k]) && !exited.has(k));
  // shifts: tray removed from one slot and the same tray appearing in another, or two trays swapped
  const moves = [], usedA = new Set(), usedR = new Set(), usedC = new Set();
  removed.forEach(r => { const sg = sigOf(prev.trays[r], r, prev.trays); const a = added.find(x => !usedA.has(x) && sigOf(next.trays[x], x, next.trays) === sg); if (a){ usedA.add(a); usedR.add(r); moves.push({ from: r, to: a, crop: cropOfKey(r, prev.trays), plants: plOf(prev.trays[r], cropOfKey(r, prev.trays)) }); } });
  changed.forEach(x => { if (usedC.has(x)) return; const y = changed.find(z => z !== x && !usedC.has(z) && sigOf(next.trays[x], x, next.trays) === sigOf(prev.trays[z], z, prev.trays) && sigOf(next.trays[z], z, next.trays) === sigOf(prev.trays[x], x, prev.trays) && sigOf(prev.trays[x], x, prev.trays) !== sigOf(prev.trays[z], z, prev.trays) || (z !== x && !usedC.has(z) && JSON.stringify(prev.trays[x].date) === JSON.stringify(next.trays[z].date) && false)); if (y){ usedC.add(x); usedC.add(y); moves.push({ from: x, to: y, crop: cropOfKey(x, prev.trays), plants: plOf(prev.trays[x], cropOfKey(x, prev.trays)), swap: cropOfKey(y, prev.trays), swapPlants: plOf(prev.trays[y], cropOfKey(y, prev.trays)) }); } });
  if (moves.length) out.push(mk("shift", { mv: moves }));
  if (agvOut){ const c = cropOfKey(agvOutKey, prev.trays); out.push(mk("agv", { dir: "out", crop: c, plants: plOf(prev.trays[agvOutKey], c), keys: [agvOutKey] })); }
  if (agvIn && agvInKey){ const c = cropOfKey(agvInKey, next.trays); out.push(mk("agv", { dir: "in", crop: c, plants: plOf(next.trays[agvInKey], c), keys: [agvInKey], from: prevR.agv.from })); }
  // new transplants (grouped by crop + planting date)
  const tg = {};
  added.filter(k => !usedA.has(k)).forEach(k => { const c = cropOfKey(k, next.trays), tr = next.trays[k], id = c + "|" + tr.date; const g = (tg[id] = tg[id] || { crop: c, date: tr.date, keys: [], plants: 0 }); g.keys.push(k); g.plants += plOf(tr, c); });
  Object.values(tg).forEach(g => out.push(mk("transplant", { crop: g.crop, keys: g.keys, plants: g.plants, date: g.date })));
  // trays cleared without history (mistaken entries)
  const rm = removed.filter(k => !usedR.has(k));
  if (rm.length) out.push(mk("remove", { keys: rm, plants: rm.reduce((a, k) => a + plOf(prev.trays[k], cropOfKey(k, prev.trays)), 0) }));
  if (pendingTop && prev.trays[pendingTop.k] && next.trays[pendingTop.k]){ const tk = pendingTop.k, tc = cropOfKey(tk, next.trays); out.push(mk("topup", { crop: tc, keys: [tk], plants: pendingTop.n, from: plOf(prev.trays[tk], tc), to: plOf(next.trays[tk], tc) })); }
  // ready flag toggles vs other edits
  const rdy = [], nrd = [], ed = [];
  changed.filter(k => !usedC.has(k) && !(pendingTop && pendingTop.k === k)).forEach(k => { const a = prev.trays[k], b = next.trays[k]; const sa = Object.assign({}, a), sb = Object.assign({}, b); ["ready", "readyDate"].forEach(f => { delete sa[f]; delete sb[f]; }); if (JSON.stringify(sa) === JSON.stringify(sb)) (b.ready ? rdy : nrd).push(k); else ed.push(k); });
  if (rdy.length) out.push(mk("ready", { keys: rdy, ready: true }));
  if (nrd.length) out.push(mk("ready", { keys: nrd, ready: false }));
  if (ed.length){
    const chg = (k) => {
      const a = prev.trays[k], b = next.trays[k], ca = cropOfKey(k, prev.trays), cb = cropOfKey(k, next.trays), f = [];
      if (a.date !== b.date) f.push("Date planted " + fmtShort(a.date) + " → " + fmtShort(b.date));
      if (ca !== cb) f.push("Crop " + ca + " → " + cb);
      if (plOf(a, ca) !== plOf(b, cb)) f.push("Plants " + plOf(a, ca) + " → " + plOf(b, cb));
      if ((a.type === "old" ? "old" : "new") !== (b.type === "old" ? "old" : "new")) f.push("Type " + (a.type === "old" ? "old" : "new") + " → " + (b.type === "old" ? "old" : "new") + " crop");
      if (!!a.pest !== !!b.pest) f.push(b.pest ? "P mark added" : "P mark removed");
      if ((a.cv || "") !== (b.cv || "")) f.push(!a.cv ? "Different cultivar added: " + b.cv : !b.cv ? "Different cultivar removed (was " + a.cv + ")" : "Cultivar " + a.cv + " → " + b.cv);
      return { k, c: f };
    };
    out.push(mk("edit", { keys: ed, ch: ed.map(chg) }));
  }
  const pe = prev.empties || {}, ne = next.empties || {}, eg = { dirty: [], clean: [] };
  Object.keys(ne).forEach(k => { const n = empOf(ne[k]), p = empOf(pe[k]); if (n && !next.trays[k] && !exited.has(k) && (!p || p.st !== n.st)) eg[n.st].push(k); });
  if (eg.dirty.length) out.push(mk("dirty", { keys: eg.dirty }));
  if (eg.clean.length) out.push(mk("clean", { keys: eg.clean }));
  // undo data: the affected trays before and after, so the person who did it can reverse it later
  out.forEach((e, i) => {
    const s = new Set(e.keys || []); (e.mv || []).forEach(m => { s.add(m.from); s.add(m.to); });
    e.id = now + "-" + i + "-" + Math.random().toString(36).slice(2, 6);
    e.ub = {}; e.ua = {}; e.eb = {}; e.ea = {};
    s.forEach(k => { e.ub[k] = (prevR.trays || {})[k] || null; e.ua[k] = (nextR.trays || {})[k] || null; e.eb[k] = pe[k] || null; e.ea[k] = ne[k] || null; });
    if (e.a === "agv"){ e.agvB = prevR.agv || null; e.agvA = nextR.agv || null; }
    if (e.a === "harvest" || e.a === "dispose") e.hn = newHist.filter(x => s.has(x.k) && x.crop === e.crop && (x.exitType === "harvested") === (e.a === "harvest"));
  });
  return out;
}
const sameJ = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
// Entries logged before undo data was stored: rebuild what we can from the current state and the harvest history.
function legacyUndo(e){
  const T = state.trays, E = state.empties || {}, ub = {}, ua = {}, eb = {}, ea = {}, hn = [];
  const cur = (k) => (T[k] ? clone(T[k]) : null), used = new Set();
  const ks = e.keys || [];
  if (e.a === "harvest" || e.a === "dispose"){
    if (!ks.length) return null;
    const want = e.a === "harvest" ? "harvested" : "disposed";
    for (const k of ks){
      const hs = (state.history || []).map((x, i) => ({ x, i })).filter(o => o.x.k === k && o.x.crop === e.crop && (o.x.exitType === "harvested") === (want === "harvested") && !used.has(o.i));
      if (!hs.length) return null;
      const o = hs[hs.length - 1], x = o.x; used.add(o.i);
      const q = parseKey(k); if (!q) return null;
      const partial = /^partial/.test(x.note || "");
      if (partial){ if (!T[k]) return null; } else if (T[k]) return null;
      const tr = { date: x.date };
      if (x.type === "old") tr.type = "old";
      const tierCrop = cropAt(q.r, q.t); if (x.crop && x.crop !== tierCrop) tr.crop = x.crop;
      const have = (partial ? plOf(T[k], x.crop) : 0) + (x.plants || 0);
      setPl(tr, have, x.crop);
      if (x.cv) tr.cv = x.cv;
      if (partial && T[k]){ ["pest"].forEach(f => { if (T[k][f]) tr[f] = T[k][f]; }); }
      ub[k] = tr; ua[k] = cur(k); eb[k] = null; ea[k] = E[k] || null; hn.push(x);
    }
    return { ub, ua, eb, ea, hn };
  }
  if (e.a === "transplant"){
    if (!ks.length) return null;
    const d = String(e.t || "").slice(0, 10);
    for (const k of ks){ if (!T[k] || (e.date && T[k].date !== e.date)) return null; ub[k] = null; ua[k] = cur(k); eb[k] = "clean|" + d; ea[k] = E[k] || null; }
    return { ub, ua, eb, ea, hn };
  }
  if (e.a === "dirty" || e.a === "clean"){
    if (!ks.length) return null;
    for (const k of ks){ const em = empOf(E[k]); if (T[k] || !em || em.st !== e.a) return null; ub[k] = null; ua[k] = null; eb[k] = null; ea[k] = E[k]; }
    return { ub, ua, eb, ea, hn };
  }
  if (e.a === "shift"){
    const mv = e.mv || []; if (!mv.length) return null;
    for (const m of mv){
      if (!T[m.to]) return null;
      if (m.swap){ if (!T[m.from]) return null; ub[m.from] = cur(m.to); ub[m.to] = cur(m.from); }
      else { if (T[m.from]) return null; ub[m.from] = cur(m.to); ub[m.to] = null; }
      ua[m.from] = cur(m.from); ua[m.to] = cur(m.to);
      eb[m.from] = null; eb[m.to] = E[m.to] || null; ea[m.from] = E[m.from] || null; ea[m.to] = E[m.to] || null;
    }
    return { ub, ua, eb, ea, hn };
  }
  return null;
}
function undoData(e){
  if (!e || e.a === "undo" || e.undone) return null;
  if (e.ub) return { ub: e.ub, ua: e.ua, eb: e.eb || {}, ea: e.ea || {}, hn: e.hn || [], hasAgv: ("agvA" in e), agvA: e.agvA, agvB: e.agvB };
  try { return legacyUndo(e); } catch (err){ return null; }
}
function canUndo(e){
  return isAdmin && e && !e.undone && e.a !== "undo" && e.by === whoName(auth.currentUser) && !!undoData(e);
}
async function undoEntry(id){
  if (!isAdmin || !loaded) return;
  const e = (state.log || []).find(x => x.id === id);
  if (!e || e.undone || e.a === "undo" || e.by !== whoName(auth.currentUser)){ alert("Only the person who did this action can undo it, and only once."); return; }
  const d = undoData(e);
  if (!d){ alert("Can't undo this one: the trays have changed since, or there isn't enough saved to reverse it safely."); return; }
  const ks = Object.keys(d.ub);
  const bad = ks.filter(k => !sameJ(state.trays[k], d.ua[k]) || !sameJ((state.empties || {})[k], d.ea[k]));
  if (d.hasAgv && !sameJ(state.agv || null, d.agvA)) bad.push("AGV");
  if (bad.length){ alert("Can't undo this one: " + (bad.length === 1 ? "tray " + lblK(bad[0]) : bad.length + " of its trays") + " changed after this action. Undo the later change first, or correct it by hand."); return; }
  const L = logLine(e);
  if (!confirm("Undo this action?\n\n" + L.head.replace(/<[^>]+>/g, "") + "\n\nIt stays in the history, and the undo is recorded too.")) return;
  const next = clone(state); next.empties = next.empties || {}; next.history = next.history || [];
  ks.forEach(k => { if (d.ub[k]) next.trays[k] = clone(d.ub[k]); else delete next.trays[k]; if (d.eb[k]) next.empties[k] = d.eb[k]; else delete next.empties[k]; });
  if (d.hasAgv){ if (d.agvB) next.agv = clone(d.agvB); else delete next.agv; }
  (d.hn || []).forEach(h => { const sj = JSON.stringify(h); for (let i = next.history.length - 1; i >= 0; i--) if (JSON.stringify(next.history[i]) === sj){ next.history.splice(i, 1); break; } });
  const now = new Date().toISOString(), me = whoName(auth.currentUser);
  const ent = next.log.find(x => x.id === id); if (ent) ent.undone = { by: me, t: now };
  const src = { a: e.a, crop: e.crop, plants: e.plants, keys: e.keys, mv: e.mv, ch: e.ch, partial: e.partial, ready: e.ready, date: e.date, dir: e.dir, from: e.from };
  Object.keys(src).forEach(k => { if (src[k] === undefined) delete src[k]; });
  next.log.unshift({ t: now, by: me, a: "undo", of: id, src });
  next.log.forEach((x, i) => { if (i >= 40){ delete x.ub; delete x.ua; delete x.eb; delete x.ea; delete x.hn; } });
  ks.forEach(k => touched.set(k, Date.now())); clearTimeout(touchTimer); touchTimer = setTimeout(render, 10200);
  last = null; state = next; sel.clear(); render();
  try { await setDoc(REF, next); } catch (err){ alert("Couldn't save: " + err.message); }
}
const ACT = {
  harvest:   { word: "Harvested",   cls: "hv", icon: "✂" },
  dispose:   { word: "Disposed",    cls: "dp", icon: "✕" },
  transplant:{ word: "Transplanted",cls: "tp", icon: "＋" },
  topup:     { word: "Added",       cls: "tp", icon: "＋" },
  shift:     { word: "Shifted",     cls: "sh", icon: "⇄" },
  ready:     { word: "Marked",      cls: "rd", icon: "✓" },
  edit:      { word: "Edited",      cls: "ed", icon: "✎" },
  remove:    { word: "Cleared",     cls: "rm", icon: "−" },
  dirty:     { word: "Dirty",       cls: "dp", icon: "!" },
  clean:     { word: "Clean",       cls: "hv", icon: "✓" },
  agv:       { word: "AGV",         cls: "sh", icon: "⇄" },
  undo:      { word: "Undo",        cls: "un", icon: "↶" }
};
const AV = { YS: "#35473a", Hasan: "#2f7f86", Meraj: "#8a5a2b" };
const avCol = (n) => AV[n] || "#6b5bb0";
function lblK(k){ const q = parseKey(k); return q ? label(q.r, q.t, q.p) : k; }
function logLine(e){
  if (e.a === "undo" && e.src){ const L = logLine(e.src); return { head: "Undid: " + L.head, sub: L.sub }; }
  if (e.a === "agv"){ const c = e.crop ? '<b>' + esc(e.crop) + '</b>' : "tray"; return e.dir === "out" ? { head: "Moved " + c + " to the AGV trolley", sub: esc(keysSummary(e.keys)) + " · " + (e.plants || 0) + " plants" } : { head: "Placed the AGV tray (" + c + ") into the rack", sub: esc(keysSummary(e.keys)) + (e.from ? " · taken earlier from " + esc(lblK(e.from)) : "") + " · " + (e.plants || 0) + " plants" }; }
  const n = (e.keys || []).length, tr = n === 1 ? "1 tray" : n + " trays";
  const crop = e.crop ? '<b>' + esc(e.crop) + '</b>' : "";
  if (e.a === "topup") return { head: "Added <b>" + (e.plants || 0) + "</b> leftover plants to " + (crop ? crop + " " : "") + "tray (counted as transplant)", sub: esc(keysSummary(e.keys)) + " · " + e.from + " → " + e.to + " plants" };
  if (e.a === "harvest") return { head: "Harvested " + (e.plants != null ? '<b>' + e.plants + '</b> ' : "") + 'plants' + (e.crop ? " of " + crop : ""), sub: esc(keysSummary(e.keys)) + (e.partial ? " · partial, balance stays in tray" : " · " + tr) };
  if (e.a === "dispose") return { head: "Disposed " + (e.plants != null ? '<b>' + e.plants + '</b> ' : "") + 'plants' + (e.crop ? " of " + crop : ""), sub: esc(keysSummary(e.keys)) + (e.partial ? " · partial, balance stays in tray" : " · " + tr) };
  if (e.a === "transplant") return { head: "Transplanted " + tr + (e.crop ? " of " + crop : ""), sub: esc(keysSummary(e.keys)) + " · " + (e.plants || 0) + " plants" + (e.date ? " · planted " + esc(fmtFull(e.date)) : "") };
  if (e.a === "shift"){
    const mv = e.mv || [];
    const one = (m) => (m.swap ? "<b>" + esc(lblK(m.from)) + "</b> ⇄ <b>" + esc(lblK(m.to)) + "</b> (" + esc(m.crop) + " ⇄ " + esc(m.swap) + ")" : "<b>" + esc(lblK(m.from)) + "</b> → <b>" + esc(lblK(m.to)) + "</b> (" + esc(m.crop) + ")");
    return { head: mv.length === 1 ? (mv[0].swap ? "Swapped two trays" : "Shifted " + esc(mv[0].crop) + " to another tray") : "Shifted " + mv.length + " trays", sub: mv.slice(0, 6).map(one).join(" · ") + (mv.length > 6 ? " · +" + (mv.length - 6) + " more" : "") };
  }
  if (e.a === "ready") return { head: (e.ready ? "Marked " : "Marked not ready: ") + tr + (e.ready ? " ready to harvest" : ""), sub: esc(keysSummary(e.keys)) };
  if (e.a === "dirty") return { head: "Marked " + tr + " as <b>dirty</b> — needs cleaning", sub: esc(keysSummary(e.keys)) };
  if (e.a === "clean") return { head: "Marked " + tr + " as <b>clean</b>", sub: esc(keysSummary(e.keys)) };
  if (e.a === "edit"){
    const ch = (e.ch || []).filter(x => x.c && x.c.length);
    if (!ch.length) return { head: "Edited details of " + tr, sub: esc(keysSummary(e.keys)) };
    const one = (x) => "<b>" + esc(lblK(x.k)) + "</b> — " + x.c.map(esc).join(" · ");
    return { head: "Edited " + tr, sub: ch.slice(0, 6).map(one).join("<br>") + (ch.length > 6 ? "<br>+" + (ch.length - 6) + " more" : "") };
  }
  return { head: "Cleared " + tr + " without recording a harvest", sub: esc(keysSummary(e.keys)) + " · mistaken entry" };
}
function logTime(iso){
  const d = new Date(iso); if (isNaN(d)) return { day: "", clock: "", rel: "" };
  const t0 = new Date(); const sd = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((sd(t0) - sd(d)) / 86400000);
  const day = diff === 0 ? "Today" : diff === 1 ? "Yesterday" : d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  const clock = String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  const m = Math.floor((Date.now() - d.getTime()) / 60000);
  const rel = m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.floor(m / 60) + " h ago" : diff + " d ago";
  return { day, clock, rel };
}
function actionHistory(){
  const all = Array.isArray(state.log) ? state.log : [];
  if (!all.length) return '<p class="hint">No actions recorded yet. From now on, every harvest, disposal, transplant, shift and change is listed here with the name of the person who did it.</p>';
  const who = {}; all.forEach(e => { who[e.by] = (who[e.by] || 0) + 1; });
  const names = Object.keys(who).sort((a, b) => who[b] - who[a]);
  const list = logWho === "all" ? all : all.filter(e => e.by === logWho);
  const wk = Date.now() - 7 * 86400000;
  const stat = (lbl, v) => '<div class="al-st"><b>' + v + '</b><span>' + lbl + '</span></div>';
  const wkList = all.filter(e => new Date(e.t).getTime() >= wk);
  const sum = (a, f) => a.reduce((s, e) => s + (e.a === f ? (e.plants || 0) : 0), 0);
  let h = '<div class="al-stats">' + stat("Actions · last 7 days", wkList.length) + stat("Plants harvested · 7 days", sum(wkList, "harvest")) + stat("Plants disposed · 7 days", sum(wkList, "dispose")) + stat("Trays transplanted · 7 days", wkList.filter(e => e.a === "transplant").reduce((s, e) => s + (e.keys || []).length, 0)) + '</div>';
  h += '<div class="al-chips"><button class="al-chip' + (logWho === "all" ? " on" : "") + '" data-action="logWho" data-who="all">Everyone <small>' + all.length + '</small></button>' +
    names.map(n => '<button class="al-chip' + (logWho === n ? " on" : "") + '" data-action="logWho" data-who="' + esc(n) + '"><i style="background:' + avCol(n) + '">' + esc(n.charAt(0)) + '</i>' + esc(n) + ' <small>' + who[n] + '</small></button>').join("") + '</div>';
  const shown = list.slice(0, logN);
  let lastDay = "";
  h += '<div class="al-list">';
  shown.forEach(e => {
    const L = logLine(e), T = logTime(e.t), A = ACT[e.a] || ACT.edit;
    if (T.day !== lastDay){ h += '<div class="al-day">' + esc(T.day) + '</div>'; lastDay = T.day; }
    const ud = e.undone ? '<div class="al-und">Undone by ' + esc(e.undone.by) + ' · ' + esc(logTime(e.undone.t).day) + ' ' + logTime(e.undone.t).clock + '</div>' : "";
    const ub = canUndo(e) ? '<button class="al-undo" data-action="undoEntry" data-id="' + esc(e.id) + '">↶ Undo</button>' : "";
    h += '<div class="al-row' + (e.undone ? " undone" : "") + '"><span class="al-av" style="background:' + avCol(e.by) + '">' + esc(String(e.by || "?").charAt(0)) + '</span>' +
      '<div class="al-mid"><div class="al-top"><span class="al-by">' + esc(e.by || "Unknown") + '</span><span class="al-bd ' + A.cls + '">' + A.icon + ' ' + A.word + '</span></div>' +
      '<div class="al-hd">' + L.head + '</div><div class="al-sub">' + L.sub + '</div>' + ud + ub + '</div>' +
      '<div class="al-tm"><b>' + T.clock + '</b><span>' + T.rel + '</span></div></div>';
  });
  h += '</div>';
  h += '<div class="al-foot">Showing ' + shown.length + ' of ' + list.length + ' actions' + (list.length > shown.length ? '<button class="btn" data-action="logMore">Show more actions</button>' : '') + '</div>';
  return h;
}

function cblk(id, no, title, fn, count){ const o = openSec.has(id); return '<section class="nl-block"><div class="nl-bh nl-toggle" data-action="tg" data-id="' + id + '" style="cursor:pointer;"><span class="nl-no">' + no + '</span><span class="nl-bt">' + title + '</span><span class="nl-count">' + (count ? count + " · " : "") + (o ? "Hide ▴" : "Show ▾") + '</span></div>' + (o ? fn() : "") + '</section>'; }
function blk(no, title, inner, extra){ return '<section class="nl-block"><div class="nl-bh"><span class="nl-no">' + no + '</span><span class="nl-bt">' + title + '</span>' + (extra || "") + '</div>' + inner + '</section>'; }
function bar(used, max){
  const pct = max ? Math.min(100, Math.round(used / max * 100)) : 0;
  return '<div class="nl-bar"><div class="nl-bar-fill ' + (max && used >= max ? "full" : (pct >= 85 ? "high" : "")) + '" style="width:' + pct + '%"></div></div>';
}

function capCards(list){
  const filled = list.length, plants = list.reduce((s, x) => s + trayPlants(x), 0);
  const rp = list.filter(x => x.ready).reduce((s, x) => s + trayPlants(x), 0);
  const empty = TOTAL - filled;
  let h = '<div class="nl-caps" style="grid-template-columns:repeat(2,minmax(0,1fr));">';
  h += '<div class="nl-cap ' + (empty === 0 ? "ok" : "") + '"><div class="nl-cap-row"><span class="nl-cap-title">Trays with crops</span><span class="nl-cap-num"><b>' + filled + '</b>/' + TOTAL + '</span><span class="nl-cap-sub">' + empty + ' empty</span></div>' + bar(filled, TOTAL) + '</div>';
  h += '<div class="nl-cap"><div class="nl-cap-row"><span class="nl-cap-title">Plants</span><span class="nl-cap-num"><b>' + plants + '</b></span><span class="nl-cap-sub">full tray 120 · Ice Plant 80 · partial trays counted as recorded</span></div>' + bar(0, 0) + '</div>';
  h += '</div><!--MORE-->';
  const em = state.empties || {}, dirty = Object.keys(em).filter(k => (empOf(em[k]) || {}).st === "dirty" && !state.trays[k] && parseKey(k)), clean = Object.keys(em).filter(k => (empOf(em[k]) || {}).st === "clean" && !state.trays[k] && parseKey(k));
  const ord = (k) => { const q = parseKey(k); return (q.r === "N" ? 0 : 100) + q.t * 1000 + q.p; };
  dirty.sort((a, b) => ord(a) - ord(b));
  const pre = list.filter(x => x.date && x.date < CUT).sort((a, b) => ord(a.k) - ord(b.k));
  h += '<div class="nl-cap" style="margin-top:8px;border-color:#c62828;"><div class="nl-cap-row"><span class="nl-cap-title">To remove — planted before 1 Oct</span><span class="nl-cap-num"><b>' + pre.length + '</b></span><span class="nl-cap-sub">' + pre.reduce((s2, x) => s2 + trayPlants(x), 0) + ' plants</span></div>' +
    (pre.length ? '<div style="font-size:12.5px;line-height:1.5;margin-top:4px;">' + esc(keysSummary(pre.map(x => x.k))) + '</div>' : '<div style="font-size:12.5px;opacity:.7;">None. Every tray was planted from 1 Oct.</div>') + '</div>';
  const aged = list.map(x => ({ k: x.k, d: x.date ? daysBetween(x.date, today()) : null, rd: !!x.ready })).filter(x => x.d != null && x.d >= AGE_ALERT).sort((a, b) => b.d - a.d);
  h += '<div class="nl-cap" style="margin-top:8px;border-color:#1a237e;"><div class="nl-cap-row"><span class="nl-cap-title">Harvest first — ' + AGE_ALERT + '+ days since transplant</span><span class="nl-cap-num"><b>' + aged.length + '</b></span><span class="nl-cap-sub">oldest first</span></div>' +
    (aged.length ? '<div style="font-size:12.5px;line-height:1.6;margin-top:4px;">' + aged.slice(0, 40).map(x => { const q = parseKey(x.k); return esc(label(q.r, q.t, q.p)) + ' <b>' + x.d + 'd</b>' + ''; }).join(' · ') + (aged.length > 40 ? ' · +' + (aged.length - 40) + ' more' : '') + '</div>' : '<div style="font-size:12.5px;opacity:.7;">No tray is ' + AGE_ALERT + ' days or older yet.</div>') + '</div>';
  h += '<div class="nl-cap' + (dirty.length ? ' l3-dirtycard' : '') + '" style="margin-top:8px;border-color:#8a5a2b;"><div class="nl-cap-row"><span class="nl-cap-title">Trays to clean</span><span class="nl-cap-num"><b>' + dirty.length + '</b></span><span class="nl-cap-sub">' + clean.length + ' empty trays marked clean</span></div>' +
    (dirty.length ? '<div style="font-size:12.5px;line-height:1.5;margin-top:4px;">' + esc(keysSummary(dirty)) + '</div>' : '<div style="font-size:12.5px;opacity:.7;">No dirty trays marked. Harvested trays are marked dirty automatically.</div>') + '</div>';
  return h;
}

function cellHtml(r, t, p){
  const k = keyOf(r, t, p), tr = state.trays[k];
  const tierCrop = cropAt(r, t), cropHere = (tr && tr.crop) || tierCrop;
  const pre = !!(tr && tr.date && tr.date < CUT);
  const fresh = !!(tr && tr.date && daysBetween(tr.date, today()) != null && daysBetween(tr.date, today()) >= 0 && daysBetween(tr.date, today()) <= 2);
  const ageDays = tr && tr.date ? daysBetween(tr.date, today()) : null, aged = ageDays != null && ageDays >= AGE_ALERT, mid = ageDays != null && ageDays >= MID_FROM && ageDays <= MID_TO;
  const eo = !tr && state.empties ? empOf(state.empties[k]) : null, emp = eo ? eo.st : "";
  const smp = !!(tr && tr.crop && !CROP_ORDER.includes(tr.crop)), off = !!(tr && tr.crop && tr.crop !== tierCrop && !smp);
  let cls = "l3m-cell" + (isSalted(r, t, p) ? " salt" : "") + (isBuffer(r, t, p) ? " buf" : "") + (tr ? " ready" : "") + (off ? " off" : "") + (smp ? " smp" : "") + (emp ? " " + emp : "") + (pre ? " pre" : "") + (aged ? " old40" : "") + (mid ? " mid" : "") + (sel.has(k) ? " sel" : "") + (fltOn() ? (fltMatch(r, t, p) ? " hl" : " dim") : "") + (touched.has(k) ? (Date.now() - touched.get(k) < 10000 ? " rec recp" : " rec") : "");
  let title = label(r, t, p) + " · " + cropAt(r, t) + (r === "N" && t <= 2 ? (isSalted(r, t, p) ? " · salted tank 3N1" : " · normal tank 3N2") : "") + (isBuffer(r, t, p) ? " · BUFFER tank (no nutrients, for crops ready to harvest)" : "");
  if (tr){
    const age = daysBetween(tr.date, today());
    title += " · " + (smp ? "SAMPLE: " + cropHere : off ? "HOLDS " + cropHere + " (wrong tier)" : cropHere) + (pre ? " · BEFORE 1 OCT — to be removed" : "") + (aged ? " · " + ageDays + " DAYS since transplant — harvest first" : "") + (fresh ? " · NEW — planted within 2 days" : "") + " · planted " + fmtFull(tr.date) + (age != null ? " (day " + age + ")" : "") + " · " + plOf(tr, cropHere) + " plants · " + (tr.type === "old" ? "old crop" : "new crop") + (isAdmin && tr.pest ? " · pest (P)" : "") + (tr.cv ? " · DIFFERENT CULTIVAR: " + tr.cv : "") + (tr.u && tr.u.t ? " · last updated by " + (tr.u.by || "?") + " " + logTime(tr.u.t).day + " " + logTime(tr.u.t).clock : "");
  } else title += " · empty" + (emp ? " (" + emp + (eo.d ? " since " + fmtFull(eo.d) : "") + ")" : "");
  const pl = tr && plOf(tr, cropHere) !== ppt(cropHere) ? plOf(tr, cropHere) : "";
  const chips = ((off || smp) ? '<s class="cr">' + esc(SHORT[cropHere] || cropHere) + '</s>' : "") + (aged ? '<var class="ag">' + ageDays + 'd</var>' : "") + (mid ? '<var class="md">' + ageDays + 'd</var>' : "") + (ageDays != null && ageDays >= 0 && ageDays < MID_FROM ? '<var class="dn">' + ageDays + 'd</var>' : "") + (fresh ? '<var class="nw">NEW</var>' : "");
  return '<button type="button" class="' + cls + '" data-action="cell" data-k="' + k + '" title="' + esc(title) + '"><span class="tp"><span class="lft">' + (tr && tr.pest ? '<strong class="pp">P</strong>' : "") + (tr && tr.cv ? '<strong class="cvm">V</strong>' : "") + '</span>' + (pl !== "" ? '<em>' + pl + '</em>' : "") + '</span><b>' + p + '</b><i>' + (tr ? esc(fmtShort(tr.date)) : emp ? emp + (eo.d ? "<br>" + esc(fmtShort(eo.d)) : "") : "&nbsp;") + '</i><span class="ft">' + chips + '</span></button>';
}

function agvHtml(){
  const a = state.agv && state.agv.tray, fr = state.agv && state.agv.from, q = fr ? parseKey(fr) : null;
  let cell;
  if (a){
    const crop = a.crop || (q ? cropAt(q.r, q.t) : ""), age = a.date ? daysBetween(a.date, today()) : null;
    const chip = age == null ? "" : age >= AGE_ALERT ? '<var class="ag">' + age + 'd</var>' : age >= MID_FROM ? '<var class="md">' + age + 'd</var>' : '<var class="dn">' + age + 'd</var>';
    const tip = "On the AGV trolley · " + crop + " · planted " + fmtFull(a.date) + (age != null ? " (day " + age + ")" : "") + " · " + plOf(a, crop) + " plants" + (q ? " · taken from " + label(q.r, q.t, q.p) : "") + (a.cv ? " · cultivar: " + a.cv : "");
    cell = '<button type="button" class="l3m-cell ready agvc" data-action="agv" data-k="AGV" title="' + esc(tip) + '"><span class="tp"><span class="lft">' + (a.pest ? '<strong class="pp">P</strong>' : "") + (a.cv ? '<strong class="cvm">V</strong>' : "") + '</span><em>' + plOf(a, crop) + '</em></span><b>AGV</b><i>' + esc(fmtShort(a.date)) + '</i><span class="ft"><s class="cr">' + esc(SHORT[crop] || crop) + '</s>' + chip + '</span></button>';
  } else {
    cell = '<div class="l3m-cell agve" data-k="AGV"><span class="tp"></span><b>–</b><i>empty</i></div>';
  }
  const hint = a ? 'Holding <b>' + esc((a.crop || (q ? cropAt(q.r, q.t) : ""))) + '</b>' + (q ? ' from ' + esc(label(q.r, q.t, q.p)) : '') + '. Tap it to place it back, or press and hold and drag it to an empty slot.' : 'Empty. In a tray window press "Move to AGV trolley", or press and hold a tray and drag it here. The slot it leaves is free for shifting trays around.';
  return '<div class="agv-rail">Robot rail (north)</div><div class="agv-box"><div class="agv-tt"><b>AGV TROLLEY</b><span>MAIN ENTRANCE</span><p>' + hint + '</p></div><div class="agv-slot">' + cell + '</div></div><div class="agv-rail">Robot rail (south)</div>';
}
function moveToAgv(k){
  if (!isAdmin) return;
  if (state.agv && state.agv.tray){ alert("The AGV trolley already holds a tray. Place it back in the rack first."); return; }
  if (!state.trays[k]) return;
  mutate(s => { s.agv = { tray: s.trays[k], from: k, t: new Date().toISOString(), by: whoName(auth.currentUser) }; delete s.trays[k]; }).then(ok => { if (ok) closeModal(); });
}
function placeAgv(k){
  if (!isAdmin || !(state.agv && state.agv.tray)) return;
  if (state.trays[k]){ alert("Pick an empty slot."); return; }
  const toTier = tierCropOfKey(k);
  mutate(s => { const a = s.agv.tray, q = parseKey(s.agv.from), crop = a.crop || cropAt(q.r, q.t); if (crop !== toTier) a.crop = crop; else delete a.crop; s.trays[k] = a; delete s.agv; }).then(ok => { placing = false; render(); });
}
function openAgv(){
  const a = state.agv && state.agv.tray; if (!a) return;
  const q = parseKey(state.agv.from), crop = a.crop || cropAt(q.r, q.t), age = daysBetween(a.date, today());
  const tm = state.agv.t ? logTime(state.agv.t) : null;
  openModal('<h3>AGV trolley · ' + esc(crop) + '</h3><div class="sub">1 tray · ' + plOf(a, crop) + ' plants · planted ' + fmtFull(a.date) + (age != null ? " (day " + age + ")" : "") + (a.cv ? ' · <b style="color:#1e6fb8;">cultivar: ' + esc(a.cv) + '</b>' : '') + '<br>Taken from <b>' + esc(label(q.r, q.t, q.p)) + '</b>' + (tm ? ' by ' + esc(state.agv.by || "?") + ' · ' + esc(tm.day) + ' ' + tm.clock : '') + '. It still counts in your totals.</div>' +
    '<div class="sub" style="margin-top:8px;">Place it back: tap the button below, then tap an empty slot. You can also press and hold the tray on the trolley and drag it to an empty slot.</div>' +
    '<div class="modal-actions"><div></div><div style="display:flex;gap:6px;"><button class="btn" data-m="cancel">Close</button><button class="btn primary" data-m="agvPlace">Place back in rack</button></div></div>');
}

function rackHtml(rk){
  let h = '<div class="l3m-rack' + (fltOn() ? ' filtering' : '') + '"><h4>' + rk.name + '</h4><div class="l3m-scroll">';
  TIERS.forEach(t => {
    const used = [], ready = [];
    for (let p = 1; p <= posOf(rk.id); p++){ const tr = state.trays[keyOf(rk.id, t, p)]; if (tr){ used.push(p); if (tr.ready) ready.push(p); } }
    h += '<div class="l3m-tier"><div class="l3m-th"><span class="t" data-action="tier" data-r="' + rk.id + '" data-t="' + t + '">T' + t + '</span><span class="c">' + esc(rk.tiers[t]) + '</span>' +
      '<span class="n">' + used.length + '/' + posOf(rk.id) + '' + '</span>' +
      (rk.id === "S" ? '<span class="salt" style="color:#2f7f86;font-weight:700;">S1 = buffer tank (no nutrients · for crops ready to harvest)</span>' : '') + (rk.id === "N" && t <= 2 ? '<span class="salt">dashed = salted tank 3N1 (trays 1-3, 9-11) · plain = normal tank 3N2 (trays 4-8)</span>' : '') +
      (isAdmin ? '<button class="btn" data-action="fillTier" data-r="' + rk.id + '" data-t="' + t + '">+ Transplant</button>' : '') +
      '</div><div class="l3m-cells" style="grid-template-columns:repeat(' + posOf(rk.id) + ',minmax(40px,1fr));">';
    { const order = []; for (let p = 1; p <= posOf(rk.id); p++) order.push(p); if (rk.id === "S") order.reverse(); order.forEach(p => { h += cellHtml(rk.id, t, p); }); }
    h += '</div></div>';
  });
  return h + '</div></div>';
}

function selBar(){
  if (!isAdmin || !sel.size) return "";
  let e = 0, f = 0; sel.forEach(k => { if (state.trays[k]) f++; else e++; });
  return '<div class="l3m-bar"><span class="cnt">' + sel.size + ' selected</span><span class="n" style="opacity:.7;margin-right:6px;">' + e + ' empty · ' + f + ' with crops</span>' +
    (e ? '<button class="btn primary" data-action="act" data-a="transplant">Transplant ' + e + '</button><button class="btn" data-action="act" data-a="dirty">Mark dirty</button><button class="btn" data-action="act" data-a="clean">Mark clean</button>' : '') +
    (f ? '<button class="btn primary" data-action="act" data-a="harvest">Harvest ' + f + '</button><button class="btn danger" data-action="act" data-a="dispose">Dispose</button>' : '') +
    '<button class="btn" data-action="clearSel">Clear</button></div>';
}

function ranges(arr){
  const a = arr.slice().sort((x, y) => x - y), out = [];
  for (let i = 0; i < a.length;){ let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(i === j ? "" + a[i] : a[i] + "–" + a[j]); i = j + 1; }
  return out.join(", ");
}

function perTray(a){ const m = {}; a.forEach(n => { m[n] = (m[n] || 0) + 1; }); return Object.keys(m).map(Number).sort((x, y) => y - x).map(n => n + (m[n] > 1 ? " ×" + m[n] : "")).join(", "); }
const sumPl = (l) => l.reduce((a, x) => a + trayPlants(x), 0);

function datesTable(list){
  if (!list.length) return '<div class="empty-state">No trays recorded yet. Tap squares on the map, then Transplant.</div>';
  const g = new Map();
  list.forEach(x => {
    const k = [x.crop, x.r, x.t, x.date || "", x.type === "old" ? "old" : "new"].join("|");
    if (!g.has(k)) g.set(k, { crop: x.crop, off: x.tierCrop !== x.crop, r: x.r, t: x.t, date: x.date, ready: !!x.ready, type: x.type === "old" ? "old" : "new", ps: [], pls: [] });
    g.get(k).ps.push(x.p); g.get(k).pls.push(trayPlants(x));
  });
  const order = (r, t) => (r === "N" ? 0 : 100) + t;
  const rows = [...g.values()].sort((a, b) => cropRank(a.crop) - cropRank(b.crop) || a.crop.localeCompare(b.crop) || order(a.r, a.t) - order(b.r, b.t) || (a.date || "9999").localeCompare(b.date || "9999"));
  const totals = {}; rows.forEach(r => { totals[r.crop] = (totals[r.crop] || 0) + r.ps.length; });
  let h = '<div style="overflow-x:auto;"><table class="nl-table"><thead><tr><th>Crop</th><th>Date planted</th><th>Day</th><th>Tier &amp; trays</th><th>Trays</th><th>Plants</th><th>Per tray</th><th>Type</th></tr></thead><tbody>', prev = null;
  rows.forEach(r => {
    const first = r.crop !== prev; prev = r.crop;
    const age = r.date ? daysBetween(r.date, today()) : null;
    h += '<tr style="' + (first ? "border-top:2px solid rgba(0,0,0,.12);" : "") + '"><td>' + (first ? '<b>' + esc(r.crop) + '</b> <span class="nl-n">' + plural(totals[r.crop], "tray") + '</span>' : "") + '</td>' +
      '<td>' + fmtFull(r.date) + '</td><td>' + (age != null ? age : "–") + '</td><td>T' + r.t + (r.off ? ' <span style="color:#b3640a;font-weight:700;">(wrong tier)</span>' : '') + ' · ' + r.r + ranges(r.ps).replace(/(, )(\d)/g, "$1" + r.r + "$2").replace(/–(\d)/g, "–" + r.r + "$1") + '</td><td>' + r.ps.length + '</td><td>' + r.pls.reduce((a, b) => a + b, 0) + '</td><td>' + perTray(r.pls) + '</td>' +
      '<td>' + (r.type === "old" ? "Old crop" : "New crop") + '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

let vtDay = "";
function varietyTable(list){
  const crops = {};
  RACKS.forEach(rk => TIERS.forEach(t => { const c = rk.tiers[t]; crops[c] = (crops[c] || 0) + posOf(rk.id); }));
  list.forEach(x => { if (!(x.crop in crops)) crops[x.crop] = 0; });
  const names = Object.keys(crops).sort((a, b) => cropRank(a) - cropRank(b) || a.localeCompare(b));
  const td = today();
  // day window runs from 9pm to 9pm: "new" = logged since the last 9pm
  const nowD = new Date(), winStart = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), 21, 0, 0);
  if (winStart > nowD) winStart.setDate(winStart.getDate() - 1);
  let winEnd = new Date(8.64e15), hEnd = new Date(8.64e15), pk = null;
  if (vtDay){ pk = vtDay.split("-").map(Number); winStart.setTime(new Date(pk[0], pk[1] - 1, pk[2] - 1, 21, 0, 0).getTime()); winEnd = new Date(pk[0], pk[1] - 1, pk[2], 21, 0, 0); }
  const winLog = (state.log || []).filter(e => !e.undone && e.a !== "undo" && new Date(e.t) >= winStart && new Date(e.t) < winEnd);
  const hStart = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), 8, 0, 0); if (hStart > nowD) hStart.setDate(hStart.getDate() - 1);
  if (pk){ hStart.setTime(new Date(pk[0], pk[1] - 1, pk[2], 8, 0, 0).getTime()); hEnd = new Date(pk[0], pk[1] - 1, pk[2] + 1, 8, 0, 0); }
  const hLog = winLog;
  const dayNote = vtDay ? "Showing " + fmtFull(vtDay) + ". New transplant, Disposed and Daily harvest = from 9pm the evening before to 9pm that day. Tray, Approved and Total columns always show current stock." : "";
  const winLbl = (winStart.getDate() + " " + MONTHS[winStart.getMonth()] + " 9pm");
  const dash = (n) => n ? n : "-";
  const SHORTV = { "Mini Red Romaine Lettuce": "Mini Red Romaine", "Garland Chrysanthemum": "Garland Chrysanthemum" };
  const pair = (t, p) => t ? '<b>' + t + '</b><span class="vt-s"> · ' + p + '</span>' : "-";
  let h = '<div class="vt-day"><label>View day <input type="date" id="vtDay" value="' + esc(vtDay) + '"></label>' + '<button class="btn" data-action="vtYest">Yesterday</button>' + (vtDay ? '<button class="btn" data-action="vtToday">Back to live</button>' : '<span class="vt-s">Live: harvest since ' + esc(winLbl) + '</span>') + '</div><div class="vt-wrap"><table class="vt"><thead><tr><th class="l">Variety</th><th>Tray with<br>Crops</th><th>New<br>Transplant<br>(Trays)</th><th>New<br>Transplant<br>(PPs)</th><th>Disposed<br>(Wilted)</th><th>Approved<br>Plants<br>(Trays)</th><th>Daily<br>Harvest<br>(PPs)</th><th>Other Cultivar<br>Tray / Plants</th><th>Total plants<br>(Approved only)</th></tr></thead><tbody>';
  let tT = 0, tF = 0, tB = 0, tA = 0, tM = 0, tDp = 0, tHp = 0, tDt = 0, tNt = 0, tNp = 0, tAt = 0, tAp = 0, tOt = 0, tOp = 0;
  names.forEach(v => {
    const l = list.filter(x => x.crop === v), maxT = crops[v], mp = maxT * ppt(v);
    const fb = l.filter(x => x.date && x.date < CUT).length, fa = l.filter(x => x.date && x.date >= CUT).length;
    const nkeys = new Set(); winLog.filter(e => e.a === "transplant" && e.crop === v).forEach(e => (e.keys || []).forEach(k => { if (state.trays[k] && cropOfKey(k) === v) nkeys.add(k); }));
    const nw = l.filter(x => nkeys.has(x.k)), nwp = sumPl(nw) + winLog.filter(e => e.a === "topup" && e.crop === v && !(e.keys || []).some(k => nkeys.has(k))).reduce((a, e) => a + (e.plants || 0), 0);
    const dl = winLog.filter(e => e.a === "dispose" && e.crop === v), dsp = dl.reduce((a, e) => a + (e.plants || 0), 0), dst = new Set(dl.flatMap(e => e.keys || [])).size;
    const hl = hLog.filter(e => e.a === "harvest" && e.crop === v), hvp = hl.reduce((a, e) => a + (e.plants || 0), 0);
    const ot = l.filter(x => x.cv), ap = l.filter(x => !x.cv), otp = sumPl(ot), app = sumPl(ap);
    tT += maxT; tF += l.length; tB += fb; tA += fa; tM += mp; tDp += dsp; tHp += hvp; tDt += dst; tNt += nw.length; tNp += nwp; tAt += ap.length; tAp += app; tOt += ot.length; tOp += otp;
    const by = {}; ot.forEach(x => { const c = by[x.cv] = by[x.cv] || { t: 0, p: 0 }; c.t++; c.p += trayPlants(x); });
    const tip = Object.keys(by).map(n => n + ": " + plural(by[n].t, "tray") + ", " + by[n].p + " plants").join("\n");
    const dtip = dst ? plural(dst, "tray") + " disposed today" : "";
    h += '<tr><td class="l">' + esc(SHORTV[v] || v) + (maxT ? "" : ' <span class="vt-s">(sample)</span>') + '</td><td>' + l.length + (maxT ? '<span class="vt-s"> / ' + maxT + '</span>' : "") + '</td><td>' + dash(nw.length) + '</td><td>' + dash(nwp) + '</td><td title="' + esc(dtip) + '">' + dash(dsp) + '</td><td>' + pair(ap.length, app) + '</td><td>' + dash(hvp) + '</td><td' + (ot.length ? ' class="vt-o" title="' + esc(tip) + '"' : "") + '>' + pair(ot.length, otp) + '</td><td><b>' + app + '</b>' + (maxT ? '<span class="vt-s"> / ' + mp + '</span>' : "") + '</td></tr>';
  });
  h += '<tr class="vt-tot"><td class="l">Total</td><td>' + tF + '<span class="vt-s"> / ' + tT + '</span></td><td>' + dash(tNt) + '</td><td>' + dash(tNp) + '</td><td>' + dash(tDp) + '</td><td>' + pair(tAt, tAp) + '</td><td>' + dash(tHp) + '</td><td>' + pair(tOt, tOp) + '</td><td><b>' + tAp + '</b><span class="vt-s"> / ' + tM + '</span></td></tr></tbody></table></div>';
  return h + '<p class="hint" style="margin-top:6px;font-size:12px;">' + (vtDay ? esc(dayNote) : 'Since ' + esc(winLbl) + ' (resets every day at 9pm). New transplant = trays transplanted since then. Disposed = plants disposed since then. Daily harvest = plants harvested since then.') + ' Hover Other cultivar to see which cultivars. Total plants counts the approved cultivar only.</p>';
}

// South: trays 3-13 of T6-T4 on 3S2, T3-T1 on 3S1; trays 1-2 of all tiers on the Buffer tank.
// Floor plan: both racks with their water tanks, laid out like the plant's tank diagram.
// North: T6..T3 and the Ice Plant "middle slot" (trays 4-8 of T1 and T2) are on the normal tank 3N2;
// Ice Plant T2 and T1 (trays 1-3 and 9-11) are on the salted tank 3N1. South: 3S2 (T6-T4), 3S1 (T3-T1), Buffer for slot 1.
const SHORT = { "Mini Red Romaine Lettuce": "Red Romaine", "Crystal Green Lettuce": "Crystal Green", "Red Coral Lettuce": "Red Coral", "Garland Chrysanthemum": "Garland", "Ice Plant": "Ice Plant", "Perilla": "Perilla", "Mustard": "Mustard", "Sorrel": "Sorrel", "Mizuna": "Mizuna", "Swiss Chard": "Swiss Chard", "Kale": "Kale" };
function floorPlan(){
  const BW = 124, BH = 104, GAP = 12, X0 = 30, SQ = 7, SG = 1.6;
  const cx = (i) => X0 + i * (BW + GAP) + BW / 2;
  const range = (a, b) => { const o = []; for (let p = a; p <= b; p++) o.push(p); return o; };
  const N = RACKS[0], S = RACKS[1];
  const rowsOf = (rk, t) => [{ r: rk.id, t, ps: range(1, posOf(rk.id)), lab: "T" + t }];
  const count = (rows) => { let u = 0, rd = 0, n = 0; rows.forEach(rw => rw.ps.forEach(p => { n++; const tr = state.trays[keyOf(rw.r, rw.t, p)]; if (tr){ u++; if (tr.ready) rd++; } })); return { u, rd, n, free: n - u }; };
  const text = (x, y, str, size, weight, fill, anchor) => '<text x="' + x + '" y="' + y + '" font-size="' + size + '" font-weight="' + (weight || 400) + '" fill="' + (fill || "#2c3a30") + '" text-anchor="' + (anchor || "middle") + '">' + str + '</text>';
  const line = (x1, y1, x2, y2, dash, thin) => '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="#35473a" stroke-width="' + (thin ? 1.5 : 2.5) + '"' + (dash ? ' stroke-dasharray="7 5"' : "") + (thin ? ' opacity=".5"' : "") + '/>';
  const box = (def, i, y) => {
    const st = count(def.rows), x = X0 + i * (BW + GAP), bh = def.bh || BH, gap = def.rowGap || 12;
    const tip = def.title + " · " + st.u + " of " + st.n + " trays used, " + st.free + " free";
    let g = '<g data-action="jump" data-r="' + def.rows[0].r + '" data-t="' + def.rows[0].t + '" style="cursor:pointer"><title>' + esc(tip) + '</title>' +
      '<rect x="' + x + '" y="' + y + '" width="' + BW + '" height="' + bh + '" rx="10" fill="#f1ebe4" stroke="#35473a" stroke-width="2"' + (def.salted ? ' stroke-dasharray="6 4"' : "") + '/>' +
      text(x + BW / 2, y + (def.sub ? 15 : 17), esc(def.title), 11.5, 700) +
      (def.sub ? text(x + BW / 2, y + 27, esc(def.sub), 9.5, 600, "#35473a") : "") +
      text(x + BW / 2, y + (def.sub ? 43 : 36), "free " + st.free + " / " + st.n, 14, 700, st.free === 0 ? "#9a4a3a" : "#35473a") +
      text(x + BW / 2, y + (def.sub ? 55 : 50), st.u + " planted · " + st.free + " free", 9.5, 400, "#555");
    def.rows.forEach((rw, ri) => {
      const ry = y + (def.sub ? 62 : 58) + ri * gap, w0 = rw.ps.length * SQ + (rw.ps.length - 1) * SG, multi = def.rows.length > 1, sx = multi ? x + 40 : x + (BW - w0) / 2;
      if (multi) g += text(x + 10, ry + 7, rw.lab, 9, 600, "#555", "start");
      rw.ps.forEach((p, k) => {
        const tr = state.trays[keyOf(rw.r, rw.t, p)];
        g += '<rect x="' + (sx + k * (SQ + SG)).toFixed(1) + '" y="' + ry + '" width="' + SQ + '" height="' + SQ + '" rx="1.5" fill="' + (tr ? "#b9c9b3" : "#ffffff") + '" stroke="' + (tr ? "#6d8f6a" : "#9aa59c") + '" stroke-width="1"/>';
      });
    });
    g += text(x + BW / 2, y + bh - 7, def.note, 8.5, 400, "#555") + '</g>';
    return g;
  };
  const tank = (xc, y, w, name, sub, share, rows, dashed, blue) => {
    let free = 0, total = 0; rows.forEach(rw => rw.ps.forEach(p => { total++; if (!state.trays[keyOf(rw.r, rw.t, p)]) free++; }));
    const x = xc - w / 2;
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="66" rx="6" fill="' + (blue ? "#2f5fc4" : "#ffffff") + '" stroke="#35473a" stroke-width="2.5"' + (dashed ? ' stroke-dasharray="7 5"' : "") + '/>' +
      text(xc, y + 17, name, 15, 700, blue ? "#fff" : "#2c3a30") + text(xc, y + 30, sub, 9.5, 400, blue ? "#dbe6ff" : "#555") + text(xc, y + 42, share, 9.5, 400, blue ? "#dbe6ff" : "#555") +
      (rows.length ? text(xc, y + 58, "free " + free + " of " + total + " trays", 11, 700, "#35473a") : text(xc, y + 58, "backup for slot 1", 10, 600, "#fff"));
  };
  const NY = 30, NB = NY + BH, NBUS = 156, NTK = 176, RAILN = 268, STK = 376, SBUS = 460, SY = 484;
  let s = '<svg viewBox="0 0 1000 640" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;min-width:760px;font-family:Inter,system-ui,sans-serif;">';
  s += text(X0, 20, "NORTH RACK", 11, 600, "#777", "start");
  const nDefs = [6, 5, 4, 3].map(t => ({ title: "T" + t + " · " + SHORT[N.tiers[t]], rows: rowsOf(N, t), note: "N1–N" + posOf("N") })).concat([
    { title: "Ice Plant · T1 & T2", sub: "Tray 4, 5, 6, 7, 8", rows: [{ r: "N", t: 2, ps: range(4, 8), lab: "T2" }, { r: "N", t: 1, ps: range(4, 8), lab: "T1" }], note: "N4–N8 · both tiers · normal" },
    { title: "Ice Plant T2", sub: "Tray 1, 2, 3, 9, 10, 11", salted: true, rows: [{ r: "N", t: 2, ps: [1, 2, 3, 9, 10, 11], lab: "T2" }], note: "N1–N3 · N9–N11" },
    { title: "Ice Plant T1", sub: "Tray 1, 2, 3, 9, 10, 11", salted: true, rows: [{ r: "N", t: 1, ps: [1, 2, 3, 9, 10, 11], lab: "T1" }], note: "N1–N3 · N9–N11" }
  ]);
  nDefs.forEach((d, i) => { s += box(d, i, NY); });
  const pipeN = (from, to, tcx, dashed) => { let o = ""; for (let i = from; i <= to; i++) o += line(cx(i), NB, cx(i), NBUS, dashed); return o + line(cx(from), NBUS, cx(to), NBUS, dashed) + line(tcx, NBUS, tcx, NTK, dashed); };
  const n2c = (cx(0) + cx(4)) / 2, n1c = (cx(5) + cx(6)) / 2;
  s += pipeN(0, 4, n2c, false) + pipeN(5, 6, n1c, true);
  const n2rows = [6, 5, 4, 3].map(t => rowsOf(N, t)[0]).concat([{ r: "N", t: 2, ps: range(4, 8) }, { r: "N", t: 1, ps: range(4, 8) }]);
  s += tank(n2c, NTK, 150, "3N2", "L3 North side tank-2", "5 tanks sharing", n2rows, false, false);
  s += tank(n1c, NTK, 150, "3N1", "L3 North side tank-1", "2 tanks sharing · salted", [{ r: "N", t: 2, ps: [1, 2, 3, 9, 10, 11] }, { r: "N", t: 1, ps: [1, 2, 3, 9, 10, 11] }], true, false);
  s += line(X0, RAILN, 970, RAILN, true, true) + text(X0 + 5, RAILN - 7, "Robot rail (north)", 10, 400, "#777", "start") +
    '<rect x="' + X0 + '" y="' + (RAILN + 18) + '" width="200" height="50" rx="6" fill="#fff" stroke="#35473a" stroke-width="2.5"/>' + text(X0 + 100, RAILN + 39, "AGV TROLLEY", 13, 700) + text(X0 + 100, RAILN + 56, "MAIN ENTRANCE", 11, 600) +
    line(X0, RAILN + 84, 970, RAILN + 84, true, true) + text(X0 + 5, RAILN + 98, "Robot rail (south)", 10, 400, "#777", "start");
  const bfc = cx(0), s2c = (cx(1) + cx(3)) / 2, s1c = (cx(4) + cx(6)) / 2;
  const sRows = (t) => [{ r: "S", t, ps: range(2, posOf("S")).reverse() }];
  const bufRows = TIERS.map(t => ({ r: "S", t, ps: [1], lab: "T" + t }));
  s += tank(s2c, STK, 140, "3S2", "L3 South side tank-2", "3 tanks sharing", [6, 5, 4].map(sRows).flat(), false, false);
  s += tank(s1c, STK, 140, "3S1", "L3 South side tank-1", "3 tanks sharing", [3, 2, 1].map(sRows).flat(), false, false);
  s += tank(bfc, STK, 124, "Buffer", "Slot 1", "2 tanks sharing", bufRows, false, false);
  const pipeS = (from, to, tcx, dashed) => { let o = ""; for (let i = from; i <= to; i++) o += line(cx(i), SBUS, cx(i), SY, dashed); return o + line(cx(from), SBUS, cx(to), SBUS, dashed) + line(tcx, STK + 66, tcx, SBUS, dashed); };
  s += pipeS(0, 0, bfc, false) + pipeS(1, 3, s2c, false) + pipeS(4, 6, s1c, false);
  TIERS.forEach((t, i) => { s += box({ title: "T" + t + " · " + SHORT[S.tiers[t]], rows: [{ r: "S", t, ps: range(2, posOf("S")).reverse(), lab: "T" + t }], note: "S" + posOf("S") + "–S2" }, i + 1, SY); });
  s += box({ title: "Buffer · T1–T6", sub: "Tray 1 of every tier", bh: 132, rowGap: 9, rows: bufRows, note: "S1 · all tiers" }, 0, SY);
  s += text(X0, 636, "SOUTH RACK", 11, 600, "#777", "start");
  s += '</svg>';
  return '<p class="hint l3-swipe">Swipe sideways to see the whole plan →</p><div style="overflow-x:auto;-webkit-overflow-scrolling:touch;">' + s + '</div><p class="hint" style="margin-top:6px;">Laid out like the tank diagram. Each box is one crop on one tank. Small squares are its trays: white = free, green = planted. Dashed = salted tank 3N1 (Ice Plant trays 1-3 and 9-11 of T1 and T2). The Ice Plant middle trays (4-8 of both tiers) use the normal tank 3N2. South trays S2–S13 of each tier are on 3S2 (T6–T4) and 3S1 (T3–T1); tray S1 of every tier is on the Buffer tank. Tap a box to jump to it in the tray map.</p>';
}

// Crops consolidated by planting period: before 1 Oct vs from 1 Oct, with the dates and totals.
function consolidation(list){
  const names = [...new Set(list.map(x => x.crop))].sort((a, b) => cropRank(a) - cropRank(b) || a.localeCompare(b));
  if (!names.length) return '<div class="empty-state">No trays recorded yet.</div>';
  const dateLines = (l) => {
    const m = {}; l.forEach(x => { const d = x.date || ""; m[d] = (m[d] || 0) + 1; });
    return Object.keys(m).sort().map(d => (d ? fmtFull(d) : "No date") + " <b>×" + m[d] + "</b>").join("<br>") || "–";
  };
  let h = '<div style="overflow-x:auto;"><table class="nl-table"><thead><tr><th rowspan="2">Crop</th><th colspan="3" style="text-align:center;">Before 1 Oct</th><th colspan="3" style="text-align:center;">From 1 Oct</th><th colspan="2" style="text-align:center;">Total</th></tr>' +
    '<tr><th>Dates planted (×trays)</th><th>Trays</th><th>Plants</th><th>Dates planted (×trays)</th><th>Trays</th><th>Plants</th><th>Trays</th><th>Plants</th></tr></thead><tbody>';
  const T = { bt: 0, bp: 0, at: 0, ap: 0 };
  names.forEach(c => {
    const l = list.filter(x => x.crop === c);
    const b = l.filter(x => x.date && x.date < CUT), a = l.filter(x => !(x.date && x.date < CUT));
    const bp = sumPl(b), ap = sumPl(a);
    T.bt += b.length; T.bp += bp; T.at += a.length; T.ap += ap;
    h += '<tr style="vertical-align:top;"><td><b>' + esc(c) + '</b></td><td>' + dateLines(b) + '</td><td>' + b.length + '</td><td>' + bp + '</td><td>' + dateLines(a) + '</td><td>' + a.length + '</td><td>' + ap + '</td><td><b>' + l.length + '</b></td><td><b>' + (bp + ap) + '</b></td></tr>';
  });
  return h + '<tr class="nl-total"><td>Total</td><td></td><td>' + T.bt + '</td><td>' + T.bp + '</td><td></td><td>' + T.at + '</td><td>' + T.ap + '</td><td>' + (T.bt + T.at) + '</td><td>' + (T.bp + T.ap) + '</td></tr></tbody></table></div>';
}

function historySection(){
  const h0 = state.history.slice().sort((a, b) => (b.exitDate || "").localeCompare(a.exitDate || ""));
  let h = '<p class="hint nl-toggle" data-action="history">' + (showHistory ? "Hide" : "Show") + ' trays that have left (' + h0.length + ')</p>';
  if (!showHistory) return h;
  if (!h0.length) return h + '<div class="empty-state">Nothing harvested or removed yet.</div>';
  h += '<div style="overflow-x:auto;"><table class="nl-table"><thead><tr><th>Left</th><th>Crop</th><th>Tray</th><th>Planted</th><th>Plants</th><th>Type</th><th>Result</th></tr></thead><tbody>';
  h0.slice(0, 200).forEach(x => {
    const q = parseKey(x.k);
    h += '<tr><td>' + fmtFull(x.exitDate) + '</td><td>' + esc(x.crop) + (x.cv ? ' <small style="color:#1e6fb8;font-weight:700;">(' + esc(x.cv) + ')</small>' : '') + '</td><td>' + (q ? label(q.r, q.t, q.p) : esc(x.k)) + '</td><td>' + fmtFull(x.date) + '</td><td>' + (x.plants || "") + '</td><td>' + (x.type === "old" ? "Old crop" : "New crop") + '</td><td>' + (x.exitType === "harvested" ? "Harvested" : "Disposed") + (x.note && /^partial/.test(x.note) ? " · " + esc(x.note) : "") + '</td></tr>';
  });
  return h + '</tbody></table></div>';
}

function harvestStats(){
  const by = {};
  (state.history || []).forEach(x => {
    if (x.exitType !== "harvested") return;
    const d = daysBetween(x.date, x.exitDate); if (d == null || d < 0) return;
    (by[x.crop || "Unknown"] = by[x.crop || "Unknown"] || []).push({ d, out: x.exitDate, k: x.k, plants: x.plants });
  });
  return by;
}
function harvestDays(){
  const by = harvestStats();
  const names = [...CROP_ORDER, ...Object.keys(by)].filter((v, i, a) => a.indexOf(v) === i && by[v]);
  if (!names.length) return '<p class="hint">No harvests recorded yet. Each time you harvest a tray, the days from transplant to harvest are kept here, with the average per crop.</p>';
  const all = [].concat(...names.map(n => by[n]));
  const avg = (a) => a.reduce((s, x) => s + x.d, 0) / a.length;
  const f1 = (n) => (Math.round(n * 10) / 10).toString();
  let h = '<p class="hint">Days from transplant to harvest. Average = total days of all harvests ÷ number of harvests (e.g. day 20 and day 30 → 25 days). A partial harvest counts as one harvest.</p>';
  h += '<div style="overflow-x:auto;"><table class="nl-table"><thead><tr><th>Crop</th><th>Harvests</th><th>Average</th><th>Fastest – slowest</th><th>Last harvests (days · date)</th></tr></thead><tbody>';
  names.forEach(n => {
    const a = by[n], ds = a.map(x => x.d), last = a.slice().sort((p, q) => (q.out || "").localeCompare(p.out || "")).slice(0, 5);
    h += '<tr><td><b>' + esc(n) + '</b></td><td>' + a.length + '</td><td><b>' + f1(avg(a)) + ' days</b></td><td>' + Math.min(...ds) + ' – ' + Math.max(...ds) + ' days</td><td>' + last.map(x => '<span style="display:inline-block;margin:1px 6px 1px 0;white-space:nowrap;"><b>' + x.d + 'd</b> · ' + esc(fmtShort(x.out)) + '</span>').join("") + '</td></tr>';
  });
  h += '<tr><td><b>All crops</b></td><td>' + all.length + '</td><td><b>' + f1(avg(all)) + ' days</b></td><td>' + Math.min(...all.map(x => x.d)) + ' – ' + Math.max(...all.map(x => x.d)) + ' days</td><td></td></tr>';
  return h + '</tbody></table></div>';
}

const HP_CROPS = [["Mini Red Romaine Lettuce", "Mini Red Romaine Lettuce", 20], ["Crystal Green Lettuce", "Crystal Green Lettuce", 20], ["Red Coral Lettuce", "Red Coral", 20], ["Garland Chrysanthemum", "Chrysanthemum", 10], ["Ice Plant", "Ice Plant", 20], ["Kale", "Kale", 45], ["Swiss Chard", "Swiss Chard", 5], ["Mizuna", "Mizuna", 20], ["Sorrel", "Sorrel", 20], ["Mustard", "Mustard", 5], ["Perilla", "Perilla", 10]];
const HP_BANDS = [[0, 7, "Day 1 - 7"], [8, 14, "Day 8 - 14"], [15, 21, "Day 15 - 21"], [22, 28, "Day 22 - 28"], [29, 35, "Day 29 - 35"], [36, 42, "Day 36 - 42"], [43, 49, "Day 43 - 49"], [50, 99999, "50+"]];
const HP_MIN = 5, HP_FALLBACK = 45;
function addDaysKey(key, n){ const d = toDate(key); d.setDate(d.getDate() + n); return toKey(d); }
function plannerHtml(){
  const td = today(), pl = state.planner || {}, admin = isAdmin;
  const live = occAll().filter(x => !x.cv);
  const hv = {};
  (state.history || []).forEach(x => { if (x.exitType !== "harvested" || x.cv) return; const dd = daysBetween(x.date, x.exitDate); if (dd == null || dd < HP_MIN) return; (hv[x.crop] = hv[x.crop] || []).push(dd); });
  const num = (n) => n ? n.toLocaleString("en-US") : "-";
  let tOrd = 0, tQty = 0, tRdy = 0, tGrow = 0, tHv = 0; const tB = HP_BANDS.map(() => 0);
  const HPS = { "Mini Red Romaine Lettuce": "Mini Red Romaine", "Crystal Green Lettuce": "Crystal Green" };
  let body = "";
  HP_CROPS.forEach(([farm, label, defOrd]) => {
    const p = pl[farm] || {}, ord = p.order != null && p.order !== "" ? Number(p.order) : defOrd;
    const l = live.filter(x => x.crop === farm).map(x => ({ age: x.date ? daysBetween(x.date, td) : null, date: x.date, n: trayPlants(x) }));
    const qty = l.reduce((a, x) => a + x.n, 0);
    const h = hv[farm] || [], avg = h.length ? h.reduce((a, b) => a + b, 0) / h.length : null;
    const auto = avg == null ? HP_FALLBACK : Math.round(avg), ovr = Number(p.ready) > 0 ? Math.round(Number(p.ready)) : null, ready = ovr || auto;
    const bands = HP_BANDS.map(([lo, hi]) => l.filter(x => x.age != null && x.age >= lo && x.age <= hi).reduce((a, x) => a + x.n, 0));
    const rdy = l.filter(x => x.age != null && x.age >= ready).reduce((a, x) => a + x.n, 0);
    const dates = l.map(x => x.date).filter(Boolean).sort();
    const first = dates.length ? addDaysKey(dates[0], ready) : null, isReady = first && first <= td;
    tOrd += ord || 0; tQty += qty; tRdy += rdy; tGrow += qty - rdy; tHv += h.length; bands.forEach((b, i) => { tB[i] += b; });
    const gap = qty - (ord || 0);
    const inN = (f, v, ph) => admin ? '<input class="hp-in n" type="number" inputmode="numeric" min="0" data-pl="' + esc(farm) + '|' + f + '" value="' + (v == null ? "" : esc(v)) + '"' + (ph ? ' placeholder="' + ph + '"' : "") + '>' : '<span>' + (v == null || v === "" ? "-" : esc(v)) + '</span>';
    const inT = (f) => admin ? '<input class="hp-in t" type="text" maxlength="200" title="' + esc(p[f] || "") + '" data-pl="' + esc(farm) + '|' + f + '" value="' + esc(p[f] || "") + '">' : '<span class="hp-ro">' + esc(p[f] || "") + '</span>';
    body += '<tr class="m"><td class="cr">' + esc(HPS[farm] || label) + '</td><td>' + inN("order", ord, "") + '</td><td' + (isReady ? ' class="rd"' : "") + '>' + (first ? esc(fmtShort(first)) : (qty ? "-" : "No stock")) + '</td><td><b>' + num(qty) + '</b></td>' +
      bands.map(b => '<td>' + num(b) + '</td>').join("") +
      '<td' + (rdy ? ' class="rd"' : "") + '>' + num(rdy) + '</td><td>' + num(qty - rdy) + '</td><td' + (gap < 0 ? ' class="ng"' : "") + '>' + (gap ? gap.toLocaleString("en-US") : "-") + '</td><td>' + (avg == null ? "-" : (Math.round(avg * 10) / 10).toFixed(1) + ' <small class="hp-n">(' + h.length + ')</small>') + '</td><td>' + inN("ready", ovr, String(auto)) + '</td></tr>';
  });
  const head = '<tr><th class="l">Crop</th><th>Order<br>(PP)</th><th>1st<br>harvest</th><th>Qty<br>(PP)</th>' + HP_BANDS.map((b, i) => '<th class="b">WK' + (i + 1) + '<br>' + b[2] + '</th>').join("") + '<th>Ready<br>now</th><th>Still<br>growing</th><th>vs<br>order</th><th>Avg days<br>(harvests)</th><th>Ready<br>at (d)</th></tr>';
  const tot = '<tr class="tot"><td class="cr">Total</td><td>' + num(tOrd) + '</td><td></td><td>' + num(tQty) + '</td>' + tB.map(b => '<td>' + num(b) + '</td>').join("") + '<td>' + num(tRdy) + '</td><td>' + num(tGrow) + '</td><td>' + (tQty - tOrd).toLocaleString("en-US") + '</td><td><small class="hp-n">(' + tHv + ')</small></td><td></td></tr>';
  return '<p class="hint" style="font-size:12px;">As of ' + esc(fmtFull(td)) + '. Approved cultivar only. Age bands = days since transplant. Ready now = trays at or past Ready at. Ready at = average days to harvest' + (admin ? ' (type a number to override, blank = automatic, 45 if no history)' : '') + '. 1st harvest = oldest tray + Ready at (green = ready now). Harvests under ' + HP_MIN + ' days are ignored.' + (admin ? '' : ' Log in as admin to edit order and ready-at days.') + '</p>' +
    '<div class="hp-wrap"><table class="hp-t"><thead>' + head + '</thead><tbody>' + body + tot + '</tbody></table></div>';
}
async function savePlanner(crop, field, value){
  if (!isAdmin || !loaded) return;
  const next = clone(state); next.planner = next.planner || {};
  const p = (next.planner[crop] = next.planner[crop] || {});
  let v = String(value).trim();
  if (field === "order" || field === "ready"){ if (v === "") delete p[field]; else { const n = Math.round(Number(v)); if (!(n >= 0)) return; p[field] = n; } }
  else { if (v === "") delete p[field]; else p[field] = v.slice(0, 200); }
  if (!Object.keys(p).length) delete next.planner[crop];
  state = next; render();
  try { await setDoc(REF, next); } catch (err){ alert("Couldn't save: " + err.message); }
}

function render(){
  if (!root) return;
  const list = occ();
  let h = '<div class="section nl-root"><h2>Level 3 — Tray map</h2>';
  h += '<p class="hint">North rack 11 trays per tier, South rack 13, 6 tiers each. Tap a tray to see and change its details. Use Select many to update several at once. Each tier grows one crop.</p>';
  if (loadError) h += '<div class="kiosk-message err">Couldn\'t load: ' + esc(loadError) + '</div>';
  if (!loaded && !loadError) h += '<p class="hint">Loading…</p>';
  { const cc = capCards(list).split("<!--MORE-->"), o = openSec.has("cap");
    h += '<section class="nl-block"><div class="nl-bh nl-toggle" data-action="tg" data-id="cap" style="cursor:pointer;"><span class="nl-no">01</span><span class="nl-bt">Capacity</span><span class="nl-count">' + (o ? "Show less ▴" : "Show more ▾") + '</span></div>' + cc[0] + (o ? cc[1] : "") + '</section>'; }
  let actions = "";
  if (isAdmin){
    actions = '<div class="nl-actions"><button class="btn' + (multi ? " primary" : "") + '" data-action="multi">' + (multi ? "Selecting many: ON (tap trays, then choose an action)" : "Select many trays") + '</button>' + (last ? '<button class="btn" data-action="undo">Undo last change</button>' : '') + (touched.size ? '<button class="btn" data-action="clearRec">Clear update marks (' + touched.size + ')</button>' : '') +
      (!list.length ? '<button class="btn" data-action="import">Import from the old Level 3 tracker</button>' : '') + '</div>';
  }
  h += cblk("fp", "02", "Nutrient tank position", () => floorPlan());
  h += blk("03", "Tray map", actions + fltPanel() +
    '<div class="l3m-leg"><span><u></u>Empty</span><span><u style="background:var(--sage,#d3dccf)"></u>Planted</span><span><u style="border-style:dashed;border-color:#5b8db8"></u>Salted water</span><span><u style="background:#f7d9a6;border-color:#d4871c"></u>Wrong tier (shift back later)</span><span><u style="background:#ddd5f3;border-color:#6b5bb0"></u>Sample / test crop</span><span><u style="background:linear-gradient(#d3dccf 55%,#e6cf5c 55%)"></u>25–39 days since transplant (yellow day chip)</span><span><u style="background:#2e7d32"></u>NEW — planted in the last 2 days</span><span><u style="background:#fff;border-left:5px solid #c62828"></u>Planted before 1 Oct — to remove</span><span><u style="background:#fff;border-top:5px solid #1a237e"></u>40+ days since transplant — harvest first (days shown)</span><span><u style="background:#fff;border-bottom:5px solid #2f7f86"></u>Buffer tank (S1, no nutrients)</span><span><u style="background:#dcc7ab;border-color:#8a5a2b"></u>Empty · dirty</span><span><u style="background:#e1f0fa"></u>Empty · clean</span><span>Number = tray position · small text = date planted</span></div>' +
    '<div class="' + (isAdmin ? "l3m-adm" : "") + '">' + rackHtml(RACKS[0]) + agvHtml() + rackHtml(RACKS[1]) + '</div>' + selBar());
  h += cblk("alog", "04", "Action history", () => actionHistory(), plural((state.log || []).length, "action"));
  h += cblk("dates", "05", "Dates by crop", () => datesTable(list), plural(list.length, "tray"));
  h += cblk("cons", "06", "Consolidation — before 1 Oct vs from 1 Oct", () => consolidation(list));
  h += cblk("var", "07", "By variety", () => varietyTable(occAll()));
  { const hs = harvestStats(), n = Object.values(hs).reduce((s, a) => s + a.length, 0);
    h += cblk("hdays", "08", "Harvest days by crop", () => harvestDays(), n ? plural(n, "harvest") : ""); }
  h += cblk("hist", "09", "History", () => historySection());
  h += cblk("hplan", "10", "Harvest planner", () => plannerHtml());
  h += '</div>';
  if (placing) h += '<div class="agv-toast">Tap an empty slot to place the AGV tray there <button class="btn" data-action="agvCancel">Cancel</button></div>';
  root.innerHTML = h;
  if (rec) renderRec();
}

// ---------------------------------------------------------------- modals
const $m = () => document.getElementById("l3mModal");
function openModal(html){ $m().innerHTML = html; document.getElementById("l3mOverlay").classList.add("active"); }
function closeModal(){ const o = document.getElementById("l3mOverlay"); if (o) o.classList.remove("active"); }
const val = (id) => document.getElementById(id).value;
const typeSel = (v) => '<input type="hidden" id="l3mType" value="' + (v === "old" ? "old" : "new") + '">';

const sampleNames = () => [...new Set(Object.values(state.trays).map(t => t && t.crop).filter(c => c && !CROP_ORDER.includes(c)))].sort();
const cropSel = (tierCrop, cur, pest, cv) => {
  const samples = sampleNames(); if (cur && !CROP_ORDER.includes(cur) && !samples.includes(cur)) samples.push(cur);
  return '<div class="field"><label>Crop in this tray</label><select id="l3mCrop">' +
    CROP_ORDER.map(c => '<option value="' + esc(c) + '"' + (c === cur ? " selected" : "") + '>' + esc(c) + (c === tierCrop ? " (this tier)" : "") + '</option>').join("") +
    samples.map(c => '<option value="' + esc(c) + '"' + (c === cur ? " selected" : "") + '>' + esc(c) + ' (sample)</option>').join("") +
    '<option value="__new__">Other — type a new name…</option></select>' +
    '<input type="text" id="l3mCropNew" maxlength="40" placeholder="Name of the sample / test crop" style="display:none;margin-top:6px;">' +
    '<div class="hint" style="margin:4px 0 0;font-size:12px;">Wrong tier turns orange. A typed-in sample crop turns purple. Press and hold a tray to drag it to another slot.</div></div>' +
    '<div class="field"><label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-size:14px;"><input type="checkbox" id="l3mPest" style="width:20px;height:20px;"' + (pest ? " checked" : "") + '> Mark this tray with a green P</label></div>' +
    '<div class="field"><label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-size:14px;"><input type="checkbox" id="l3mCv" style="width:20px;height:20px;"' + (cv ? " checked" : "") + '> Different cultivar (not the usual variety)</label>' +
    '<input type="text" id="l3mCvName" maxlength="40" placeholder="Which crop / cultivar is it?" value="' + esc(cv && cv !== "?" ? cv : "") + '" style="margin-top:6px;' + (cv ? "" : "display:none;") + '"></div>';
};

function openTray(k){
  const q = parseKey(k); if (!q) return;
  const tr = state.trays[k], tierCrop = cropAt(q.r, q.t), crop = (tr && tr.crop) || tierCrop;
  const head = '<h3>' + label(q.r, q.t, q.p) + ' · ' + esc(crop) + '</h3>';
  const status = '';
  if (!tr){
    const curO = state.empties ? empOf(state.empties[k]) : null, cur = curO ? curO.st + (curO.d ? " since " + fmtFull(curO.d) : "") : "";
    openModal(head + '<div class="sub">Empty tray (' + (q.r === "N" ? "North" : "South") + ' rack, tier ' + q.t + ', position ' + q.p + ')' + (cur ? ' · currently marked <b>' + cur + '</b>' : '') + '.</div>' +
      '<div class="field"><label>Label this empty tray</label><div class="field" style="margin:0 0 8px;"><label style="font-size:11px;">Date</label><input type="date" id="l3mEmpDate" value="' + today() + '"></div><div class="nl-btnrow"><button class="btn" data-m="emptyMark" data-v="dirty" data-k="' + k + '" style="background:#dcc7ab;border-color:#8a5a2b;">Dirty — needs cleaning</button><button class="btn" data-m="emptyMark" data-v="clean" data-k="' + k + '" style="background:#e1f0fa;">Clean</button>' + (cur ? '<button class="btn" data-m="emptyMark" data-v="" data-k="' + k + '">Clear label</button>' : '') + '</div></div>' +
      '<div class="sub" style="margin-top:10px;"><b>Or transplant a crop into it:</b></div>' +
      '<div class="row2"><div class="field"><label>Date planted</label><input type="date" id="l3mDate" value="' + today() + '"></div>' + typeSel("new") + '</div></div>' + cropSel(tierCrop, tierCrop, false, "") + plantsField(crop, "") + status +
      '<div class="modal-actions"><button class="btn" data-m="cancel">Cancel</button><button class="btn primary" data-m="saveTray" data-k="' + k + '">Transplant</button></div>');
    return;
  }
  const age = daysBetween(tr.date, today());
  const smp = sampleNames(); if (crop && !CROP_ORDER.includes(crop) && !smp.includes(crop)) smp.push(crop);
  const pl0 = tr.plants && plOf(tr, crop) !== ppt(crop) ? plOf(tr, crop) : "";
  const cropOpts = CROP_ORDER.map(c => '<option value="' + esc(c) + '"' + (c === crop ? " selected" : "") + '>' + esc(c) + (c === tierCrop ? " (this tier)" : "") + '</option>').join("") + smp.map(c => '<option value="' + esc(c) + '"' + (c === crop ? " selected" : "") + '>' + esc(c) + ' (sample)</option>').join("") + '<option value="__new__">Other — type a new name…</option>';
  const cvv = tr.cv && tr.cv !== "?" ? tr.cv : "";
  openModal(head + '<div class="sub tm-sub">' + plOf(tr, crop) + ' plants · planted ' + fmtFull(tr.date) + (age != null ? ' (day ' + age + ')' : '') + (tr.cv ? ' · <b style="color:#1e6fb8;">' + esc(tr.cv) + '</b>' : '') + (tr.u && tr.u.t ? '<br><span style="font-size:12px;opacity:.75;">Last updated by <b>' + esc(tr.u.by || "?") + '</b> · ' + esc(logTime(tr.u.t).day) + ' ' + logTime(tr.u.t).clock + '</span>' : '') + '</div>' +
    typeSel(tr.type === "old" ? "old" : "new") +
    '<div class="tm-row"><div class="field"><label>Date planted</label><input type="date" id="l3mDate" value="' + esc(tr.date || "") + '"></div><div class="field"><label>Plants (full = ' + ppt(crop) + ')</label><input type="number" inputmode="numeric" id="l3mPl" min="1" step="1" placeholder="full tray" value="' + pl0 + '"></div></div>' +
    '<div class="field"><label>Crop</label><select id="l3mCrop">' + cropOpts + '</select><input type="text" id="l3mCropNew" maxlength="40" placeholder="Name of the sample / test crop" style="display:none;margin-top:6px;"></div>' +
    '<div class="tm-checks"><label><input type="checkbox" id="l3mPest"' + (tr.pest ? " checked" : "") + '> Green P</label><label><input type="checkbox" id="l3mCv"' + (tr.cv ? " checked" : "") + '> Different cultivar</label></div>' +
    '<input type="text" id="l3mCvName" maxlength="40" placeholder="Which crop / cultivar is it?" value="' + esc(cvv) + '" style="margin-bottom:8px;' + (tr.cv ? "" : "display:none;") + '">' +
    '<div class="tm-card"><div class="tm-t">Add leftover plants <small>(counted as transplant)</small></div><div class="tm-inl"><input type="number" inputmode="numeric" id="l3mAdd" min="1" step="1" placeholder="e.g. 10"><button class="btn" data-m="trayAdd" data-k="' + k + '">Add to tray</button></div></div>' +
    '<div class="tm-card"><div class="tm-t">Harvest or dispose <small>(blank = whole tray, ' + plOf(tr, crop) + ')</small></div><input type="number" inputmode="numeric" id="l3mOut" min="1" step="1" placeholder="whole tray"><div class="tm-inl tm-2"><button class="btn primary" data-m="trayExit" data-kind="harvested" data-k="' + k + '">Harvested</button><button class="btn danger" data-m="trayExit" data-kind="disposed" data-k="' + k + '">Dispose</button></div></div>' +
    '<div class="tm-small"><button class="btn" data-m="toAgv" data-k="' + k + '">Move to AGV trolley</button><button class="btn danger" data-m="trayRemove" data-k="' + k + '">Empty (entered by mistake)</button></div>' +
    '<div class="tm-foot"><button class="btn" data-m="cancel">Cancel</button><button class="btn primary" data-m="saveTray" data-k="' + k + '">Save</button></div>');
}

function saveTray(k){
  const date = val("l3mDate") || today(), type = val("l3mType") === "old" ? "old" : "new", ready = false, d = today(), pl = parsePl(val("l3mPl")), tierCrop = tierCropOfKey(k);
  let crop = val("l3mCrop") || tierCrop;
  if (crop === "__new__"){ crop = val("l3mCropNew").trim(); if (!crop) return alert("Type a name for the new crop."); }
  const pest = document.getElementById("l3mPest") && document.getElementById("l3mPest").checked;
  const cvOn = document.getElementById("l3mCv") && document.getElementById("l3mCv").checked, cv = cvOn ? val("l3mCvName").trim() : "";
  if (cvOn && !cv) return alert("Type which crop / cultivar this tray is.");
  mutate(s => {
    const tr = s.trays[k];
    if (tr){ if (crop !== tierCrop) tr.crop = crop; else delete tr.crop; if (pest) tr.pest = true; else delete tr.pest; if (cv) tr.cv = cv; else delete tr.cv; setPl(tr, pl, crop); tr.date = date; tr.type = type; }
    else { s.trays[k] = { date, ready, readyDate: ready ? d : null, type }; if (crop !== tierCrop) s.trays[k].crop = crop; if (pest) s.trays[k].pest = true; if (cv) s.trays[k].cv = cv; setPl(s.trays[k], pl, crop); }
  }).then(ok => { if (ok) closeModal(); });
}

function addToTray(k){
  const n = parsePl(val("l3mAdd")); if (!n) return alert("Type how many plants to add.");
  const tr = state.trays[k]; if (!tr) return;
  const crop = cropOfKey(k), have = plOf(tr, crop), full = ppt(crop), after = have + n;
  if (after > full && !confirm("That makes " + after + " plants, more than a full tray (" + full + "). Add anyway?")) return;
  pendingTop = { k, n };
  mutate(s => { setPl(s.trays[k], after, crop); }).then(ok => { pendingTop = null; if (ok) closeModal(); });
}

function setEmpty(keys, v, date){
  return mutate(s => { s.empties = s.empties || {}; keys.forEach(k => { if (s.trays[k]) return; if (v === "dirty" || v === "clean") s.empties[k] = v + "|" + (date || today()); else delete s.empties[k]; }); });
}

function emptyKeys(){ return [...sel].filter(k => !state.trays[k]); }
function fullKeys(){ return [...sel].filter(k => state.trays[k]); }

function summarize(keys){
  const by = {}; keys.forEach(k => { const c = cropOfKey(k); by[c] = (by[c] || 0) + 1; });
  return Object.keys(by).map(c => by[c] + " × " + c).join(", ");
}

function openTransplant(keys){
  openModal('<h3>Transplant ' + plural(keys.length, "tray") + '</h3><div class="sub">' + esc(summarize(keys)) + '</div>' +
    '<div class="row2"><div class="field"><label>Date planted</label><input type="date" id="l3mDate" value="' + today() + '"></div>' +
    '' + typeSel() + '</div></div>' + plantsField(null, "", "full tray (leave blank)") +
    '<div class="modal-actions"><button class="btn" data-m="cancel">Cancel</button><button class="btn primary" data-m="saveTransplant" data-keys="' + esc(keys.join(",")) + '">Transplant</button></div>');
}

function saveTransplant(keys){
  const date = val("l3mDate") || today(), type = val("l3mType") === "old" ? "old" : "new", pl = parsePl(val("l3mPl"));
  mutate(s => { keys.forEach(k => { if (!s.trays[k]){ s.trays[k] = { date, ready: false, readyDate: null, type }; setPl(s.trays[k], pl, cropOfKey(k)); } }); }).then(ok => { if (ok){ sel.clear(); closeModal(); render(); } });
}

function openFillTier(r, t){
  const free = []; for (let p = 1; p <= posOf(r); p++) if (!state.trays[keyOf(r, t, p)]) free.push(p);
  if (!free.length) return alert("This tier is full.");
  openModal('<h3>Transplant into T' + t + ' · ' + esc(cropAt(r, t)) + '</h3><div class="sub">' + (r === "N" ? "North" : "South") + ' rack. Trays fill the next empty positions, starting at ' + r + free[0] + '. ' + free.length + ' empty.</div>' +
    '<div class="row2"><div class="field"><label>Number of trays</label><input type="number" id="l3mN" min="1" max="' + free.length + '" step="1" value="1"></div>' +
    '<div class="field"><label>Date planted</label><input type="date" id="l3mDate" value="' + today() + '"></div></div>' +
    '<div class="row2">' + typeSel() + '</div>' + plantsField(cropAt(r, t), "", "full tray") + '</div>' +
    '<div class="modal-actions"><button class="btn" data-m="cancel">Cancel</button><button class="btn primary" data-m="saveFill" data-r="' + r + '" data-t="' + t + '">Transplant</button></div>');
}

function saveFill(r, t){
  const n = parseInt(val("l3mN"), 10), date = val("l3mDate") || today(), type = val("l3mType") === "old" ? "old" : "new", pl = parsePl(val("l3mPl"));
  const free = []; for (let p = 1; p <= posOf(r); p++) if (!state.trays[keyOf(r, t, p)]) free.push(p);
  if (!(n >= 1) || n > free.length) return alert("Enter 1 to " + free.length + " trays.");
  mutate(s => { free.slice(0, n).forEach(p => { const tr = { date, ready: false, readyDate: null, type }; setPl(tr, pl, cropAt(r, t)); s.trays[keyOf(r, t, p)] = tr; }); }).then(ok => { if (ok) closeModal(); });
}

function openExit(kind){
  const keys = fullKeys(); if (!keys.length) return;
  const harvest = kind === "harvested";
  openModal('<h3>' + (harvest ? "Harvest " : "Dispose ") + plural(keys.length, "tray") + '</h3><div class="sub">' + esc(summarize(keys)) + '. They become empty and move to the history.</div>' +
    '<div class="row2"><div class="field"><label>Date</label><input type="date" id="l3mDate" value="' + today() + '"></div>' +
    '<div class="field"><label>Note (optional)</label><input type="text" id="l3mNote" placeholder="e.g. reason"></div></div>' +
    '<div class="field"><label>Plants to take in total (blank = everything, ' + plantsIn(keys) + ' plants). Any balance stays in the tray.</label><input type="number" inputmode="numeric" id="l3mOut" min="1" step="1" placeholder="all ' + plantsIn(keys) + '"></div>' +
    '<div class="modal-actions"><button class="btn" data-m="cancel">Cancel</button><button class="btn ' + (harvest ? "primary" : "danger") + '" data-m="saveExit" data-kind="' + kind + '" data-keys="' + esc(keys.join(",")) + '">' + (harvest ? "Harvest" : "Dispose") + '</button></div>');
}

function saveExit(kind, keys){
  const date = val("l3mDate") || today(), note = val("l3mNote").trim(), amt = parsePl(val("l3mOut"));
  if (amt && amt > plantsIn(keys)) return alert("Only " + plantsIn(keys) + " plants are in the selected trays.");
  mutate(s => { takePlants(s, keys, amt, kind, date, note); }).then(ok => { if (ok){ sel.clear(); closeModal(); render(); } });
}

// Take `amt` plants (or everything when amt is empty) out of the given trays, in order.
// Trays emptied completely leave the map; a tray only partly used keeps the balance.
function takePlants(s, keys, amt, kind, date, note){
  let left = amt || Infinity, took = 0;
  for (const k of keys){
    if (left <= 0) break;
    const tr = s.trays[k]; if (!tr) continue;
    const crop = cropOfKey(k, s.trays), have = plOf(tr, crop), take = Math.min(have, left);
    const base = { k, crop, date: tr.date, readyDate: tr.readyDate || null, type: tr.type === "old" ? "old" : "new", exitType: kind, exitDate: date };
    if (tr.cv) base.cv = tr.cv;
    if (take >= have){ s.history.push(Object.assign(base, { plants: have, note: note || "" })); delete s.trays[k]; s.empties = s.empties || {}; s.empties[k] = "dirty|" + (date || today()); }
    else { s.history.push(Object.assign(base, { plants: take, note: "partial (" + take + " of " + have + ")" + (note ? " · " + note : "") })); tr.plants = have - take; }
    left -= take; took += take;
  }
  return took;
}
const plantsIn = (keys) => keys.reduce((a, k) => a + plOf(state.trays[k], cropOfKey(k)), 0);

function partialExit(k, kind, out){
  const crop = cropOfKey(k), date = today(), word = kind === "harvested" ? "Harvest" : "Dispose";
  const have = plOf(state.trays[k], crop);
  if (!confirm(word + " " + out + " of " + have + " plants from " + label(parseKey(k).r, parseKey(k).t, parseKey(k).p) + "? " + (have - out) + " stay in the tray.")) return;
  mutate(s => {
    const tr = s.trays[k]; if (!tr) return;
    s.history.push({ k, crop, plants: out, date: tr.date, readyDate: tr.readyDate || null, type: tr.type === "old" ? "old" : "new", exitType: kind, exitDate: date, note: "partial (" + out + " of " + have + ")" });
    if (tr.cv) s.history[s.history.length - 1].cv = tr.cv;
    tr.plants = have - out;
  }).then(ok => { if (ok) closeModal(); });
}

function setReady(flag){
  const keys = fullKeys(); if (!keys.length) return;
  const d = today();
  mutate(s => { keys.forEach(k => { const tr = s.trays[k]; if (tr){ tr.ready = flag; tr.readyDate = flag ? d : null; } }); }).then(ok => { if (ok){ sel.clear(); render(); } });
}

async function importOld(){
  if (!confirm("Import the trays from the old Level 3 tracker? They are placed automatically into the next empty positions of each crop's tier. Crops that overflow a tier are skipped.")) return;
  try {
    const snap = await getDoc(doc(db, "meta", "level3Log"));
    const batches = snap.exists() && Array.isArray(snap.data().batches) ? snap.data().batches.filter(b => !b.exitType) : [];
    if (!batches.length) return alert("The old tracker has no trays to import.");
    let placed = 0, skipped = 0;
    await mutate(s => {
      batches.forEach(b => {
        let n = Math.round(Number(b.trays) || 0);
        for (const rk of RACKS) for (const t of [1, 2, 3, 4, 5, 6]){
          if (rk.tiers[t] !== b.variety) continue;
          for (let p = 1; p <= posOf(rk.id) && n > 0; p++){
            const k = keyOf(rk.id, t, p);
            if (!s.trays[k]){ s.trays[k] = { date: b.plantedDate || today(), ready: !!b.ready, readyDate: b.ready ? (b.readyDate || today()) : null, type: b.crop === "old" ? "old" : "new" }; setPl(s.trays[k], parsePl((Number(b.plants) || 0) / (Number(b.trays) || 1)), b.variety); placed++; n--; }
          }
        }
        skipped += n;
      });
    });
    alert("Imported " + placed + " trays" + (skipped ? ". " + skipped + " didn't fit (their crop's tiers were full)." : "."));
  } catch (e){ alert("Couldn't import: " + e.message); }
}

// ---------------------------------------------------------------- big-button recording mode (iPad)
let rec = null;
const CROP_SEQ = ["Mini Red Romaine Lettuce", "Crystal Green Lettuce", "Red Coral Lettuce", "Garland Chrysanthemum", "Ice Plant", "Kale", "Swiss Chard", "Mizuna", "Sorrel", "Mustard", "Perilla"];
const CROP_ORDER = [...new Set([...CROP_SEQ, ...RACKS.flatMap(rk => [1, 2, 3, 4, 5, 6].map(t => rk.tiers[t]))])];
function cropRank(c){ const i = CROP_SEQ.indexOf(c); return i < 0 ? 99 : i; }
const addDays = (key, n) => { const d = toDate(key); d.setDate(d.getDate() + n); return toKey(d); };
const dateLong = (key) => toDate(key).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

function slotsFor(crop, trays){
  const out = [];
  RACKS.forEach(rk => [1, 2, 3, 4, 5, 6].forEach(t => { if (rk.tiers[t] !== crop) return; for (let p = 1; p <= posOf(rk.id); p++){ const k = keyOf(rk.id, t, p); if (!trays[k]) out.push(k); } }));
  return out;
}
function cropStats(crop){
  const list = occ().filter(x => x.crop === crop);
  let cap = 0; RACKS.forEach(rk => [1, 2, 3, 4, 5, 6].forEach(t => { if (rk.tiers[t] === crop) cap += posOf(rk.id); }));
  const ready = list.filter(x => x.ready).length, free = slotsFor(crop, state.trays).length;
  return { cap, used: cap - free, free, ready, growing: list.length - ready };
}
function groupsFor(crop){
  const m = new Map();
  occ().filter(x => x.crop === crop).sort((a, b) => (a.r === b.r ? 0 : a.r === "N" ? -1 : 1) || a.t - b.t || a.p - b.p).forEach(x => {
    const id = [x.date || "", x.ready ? "r" : "n", x.type === "old" ? "old" : "new", trayPlants(x)].join("|");
    if (!m.has(id)) m.set(id, { id, date: x.date, ready: !!x.ready, type: x.type === "old" ? "old" : "new", pl: trayPlants(x), keys: [] });
    m.get(id).keys.push(x.k);
  });
  return [...m.values()].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
}
function keysSummary(keys){
  const by = {}; keys.forEach(k => { const q = parseKey(k); const g = q.r + q.t; (by[g] = by[g] || { r: q.r, t: q.t, ps: [] }).ps.push(q.p); });
  return Object.values(by).map(g => "T" + g.t + " " + g.r + ranges(g.ps).replace(/(, )(\d)/g, "$1" + g.r + "$2").replace(/–(\d)/g, "–" + g.r + "$1")).join(" · ");
}

function dateCtl(){
  const t = today();
  return '<h3>Date</h3><div class="l3r-date"><button data-r="dd" data-d="-1">◀</button><div class="d">' + esc(dateLong(rec.date)) + '</div><button data-r="dd" data-d="1">▶</button></div>' +
    '<div class="l3r-quick"><button data-r="dset" data-v="' + t + '" class="' + (rec.date === t ? "on" : "") + '">Today</button><button data-r="dset" data-v="' + addDays(t, -1) + '" class="' + (rec.date === addDays(t, -1) ? "on" : "") + '">Yesterday</button><input type="date" id="l3rDate" value="' + esc(rec.date) + '"></div>';
}
function numGrid(max){
  let h = '<div class="l3r-nums">'; for (let i = 1; i <= max; i++) h += '<button data-r="n" data-v="' + i + '" class="' + (rec.n === i ? "on" : "") + '">' + i + '</button>'; return h + '</div>';
}

function plantsPick(){
  const full = ppt(rec.crop), opts = [[full, "Full"], [Math.round(full * 0.75), "¾"], [Math.round(full / 2), "½"], [Math.round(full / 4), "¼"]];
  const cur = rec.plants || full;
  let h = '<h3>Plants per tray</h3><div class="l3r-two">';
  opts.forEach(o => { h += '<button data-r="pl" data-v="' + o[0] + '" class="' + (cur === o[0] ? "on" : "") + '">' + o[1] + '<br><small>' + o[0] + ' plants</small></button>'; });
  return h + '</div><div class="l3r-quick" style="grid-template-columns:1fr;"><input type="number" inputmode="numeric" id="l3rPl" min="1" placeholder="Other number of plants per tray" value="' + (opts.some(o => o[0] === cur) ? "" : cur) + '"></div>';
}
function recHtml(){
  const r = rec;
  let h = '<div class="l3r-in"><div class="l3r-top"><button data-r="back">← Back</button><button data-r="close">✕ Done</button></div>';
  if (r.msg) h += '<div class="l3r-msg">✓ ' + esc(r.msg) + '</div>';
  if (!r.crop){
    h += '<h2>Which crop?</h2><p class="sub">Record one crop at a time. Tap a crop.</p><div class="l3r-grid">';
    CROP_ORDER.forEach(c => { const s = cropStats(c); h += '<button data-r="crop" data-c="' + esc(c) + '"><b>' + esc(c) + '</b><span>' + s.free + ' free · ' + s.growing + ' growing · ' + s.ready + ' ready</span></button>'; });
    return h + '</div></div>';
  }
  const st = cropStats(r.crop);
  h += '<h2>' + esc(r.crop) + '</h2><p class="sub">' + st.used + ' of ' + st.cap + ' trays used · ' + st.free + ' free · ' + st.growing + ' growing · ' + st.ready + ' ready</p>';
  if (!r.action){
    h += '<h3>What do you want to do?</h3><div class="l3r-two">' +
      '<button data-r="action" data-a="transplant"' + (st.free ? "" : " disabled") + '>＋ Transplant<br><small>add trays</small></button>' +
      '<button data-r="action" data-a="ready"' + (st.growing ? "" : " disabled") + '>Mark ready<br><small>' + st.growing + ' growing</small></button>' +
      '<button data-r="action" data-a="harvest"' + (st.used ? "" : " disabled") + '>Harvest<br><small>remove trays</small></button>' +
      '<button data-r="action" data-a="dispose"' + (st.used ? "" : " disabled") + '>Dispose<br><small>remove trays</small></button></div>';
    return h + '</div></div>';
  }
  if (r.action === "transplant"){
    const slots = slotsFor(r.crop, state.trays), max = Math.min(slots.length, 13);
    if (r.n > max) r.n = max;
    h += '<h3>How many trays?</h3>' + numGrid(max) + dateCtl() +
      '<h3>New or old crop?</h3><div class="l3r-two"><button data-r="type" data-v="new" class="' + (r.type === "new" ? "on" : "") + '">New crop</button><button data-r="type" data-v="old" class="' + (r.type === "old" ? "on" : "") + '">Old crop</button></div>' +
      plantsPick() +
      '<h3>Status</h3><div class="l3r-two"><button data-r="status" data-v="0" class="' + (!r.ready ? "on" : "") + '">Not ready</button><button data-r="status" data-v="1" class="' + (r.ready ? "on" : "") + '">Ready</button></div>' +
      '<p class="sub" style="margin-top:14px;">Goes into: ' + esc(keysSummary(slots.slice(0, r.n))) + '</p>' +
      '<div class="l3r-save"><div class="in"><button class="go" data-r="saveTransplant">Save ' + r.n + ' ' + (r.n === 1 ? "tray" : "trays") + '</button></div></div>';
    return h + '</div></div>';
  }
  // ready / harvest / dispose: choose a group of trays, then how many
  const verb = { ready: "Mark ready", harvest: "Harvest", dispose: "Dispose" }[r.action];
  let groups = groupsFor(r.crop); if (r.action === "ready") groups = groups.filter(g => !g.ready);
  h += '<h3>' + verb + ' — which trays?</h3><p class="sub">Tap the batch (grouped by date planted).</p><div class="l3r-grid">';
  groups.forEach(g => { h += '<button data-r="grp" data-g="' + esc(g.id) + '" class="' + (r.grp === g.id ? "on" : "") + '"><b>' + esc(fmtFull(g.date)) + '</b><span>' + g.keys.length + ' ' + (g.keys.length === 1 ? "tray" : "trays") + ' · ' + g.pl + ' plants each · ' + (g.ready ? "Ready" : "Not ready") + ' · ' + (g.type === "old" ? "Old crop" : "New crop") + '</span></button>'; });
  h += '</div>';
  const g = groups.find(x => x.id === r.grp);
  if (g){
    if (r.n > g.keys.length || r.n < 1) r.n = g.keys.length;
    h += '<h3>How many of these trays?</h3>' + numGrid(Math.min(g.keys.length, 13));
    if (g.keys.length > 13) h += '<div class="l3r-two" style="margin-top:10px;"><button data-r="n" data-v="' + g.keys.length + '" class="' + (r.n === g.keys.length ? "on" : "") + '">All ' + g.keys.length + '</button></div>';
    if (r.action !== "ready"){
      const tot = plantsIn(g.keys);
      h += '<h3>Or an exact number of plants</h3><p class="sub">Whole trays are taken first, the rest stays as balance. Group has ' + tot + ' plants.</p><div class="l3r-quick" style="grid-template-columns:1fr;"><input type="number" inputmode="numeric" id="l3rAmt" min="1" max="' + tot + '" placeholder="Number of plants (leave blank for whole trays)" value="' + (r.amt || "") + '"></div>';
      h += dateCtl();
    }
    const amtOn = r.action !== "ready" && r.amt > 0;
    h += '<p class="sub" style="margin-top:14px;">Trays: ' + esc(keysSummary(g.keys.slice(0, amtOn ? g.keys.length : r.n))) + '</p>' +
      '<div class="l3r-save"><div class="in"><button class="go" data-r="saveAct">' + verb + ' ' + (amtOn ? r.amt + ' plants' : r.n + ' ' + (r.n === 1 ? "tray" : "trays")) + '</button></div></div>';
  }
  return h + '</div></div>';
}

function renderRec(){
  const ov = document.getElementById("l3rOverlay"); if (!ov) return;
  if (!rec){ ov.classList.remove("on"); ov.innerHTML = ""; return; }
  ov.innerHTML = recHtml(); ov.classList.add("on");
}

function recDone(msg){ rec.msg = msg; rec.action = null; rec.grp = null; rec.n = 1; renderRec(); document.getElementById("l3rOverlay").scrollTop = 0; }

function onRecChange(e){
  if (e.target && e.target.id === "l3rDate" && rec && e.target.value){ rec.date = e.target.value; renderRec(); }
  else if (e.target && e.target.id === "l3rPl" && rec){ rec.plants = parsePl(e.target.value); renderRec(); }
  else if (e.target && e.target.id === "l3rAmt" && rec){ rec.amt = parsePl(e.target.value); renderRec(); }
}

function onRecClick(e){
  const b = e.target.closest("[data-r]"); if (!b || !rec) return;
  const a = b.dataset.r;
  if (a !== "back" && a !== "close") rec.msg = "";
  if (a === "close"){ rec = null; renderRec(); return; }
  if (a === "back"){
    rec.msg = "";
    if (rec.grp) rec.grp = null; else if (rec.action) rec.action = null; else if (rec.crop) rec.crop = null; else { rec = null; renderRec(); return; }
  }
  else if (a === "crop"){ rec.crop = b.dataset.c; rec.action = null; rec.grp = null; }
  else if (a === "action"){ rec.action = b.dataset.a; rec.grp = null; rec.n = 1; rec.date = today(); rec.type = "new"; rec.ready = false; rec.plants = null; rec.amt = null; }
  else if (a === "n"){ rec.n = +b.dataset.v; rec.amt = null; }
  else if (a === "dd") rec.date = addDays(rec.date, +b.dataset.d);
  else if (a === "dset") rec.date = b.dataset.v;
  else if (a === "type") rec.type = b.dataset.v === "old" ? "old" : "new";
  else if (a === "status") rec.ready = b.dataset.v === "1";
  else if (a === "pl") rec.plants = +b.dataset.v;
  else if (a === "grp"){ rec.amt = null; rec.grp = b.dataset.g; const g = groupsFor(rec.crop).find(x => x.id === rec.grp); rec.n = g ? g.keys.length : 1; rec.date = today(); }
  else if (a === "saveTransplant"){
    const n = rec.n, crop = rec.crop, date = rec.date, type = rec.type, ready = rec.ready, d0 = today(), pl = rec.plants;
    if (!(n >= 1)) return;
    mutate(s => { slotsFor(crop, s.trays).slice(0, n).forEach(k => { const tr = { date, ready, readyDate: ready ? d0 : null, type }; setPl(tr, pl, crop); s.trays[k] = tr; }); })
      .then(ok => { if (ok && rec) recDone("Saved " + n + " × " + crop + " (" + fmtFull(date) + ")"); });
    return;
  }
  else if (a === "saveAct"){
    const crop = rec.crop, act = rec.action, g = groupsFor(crop).find(x => x.id === rec.grp); if (!g) return;
    const amt = act !== "ready" && rec.amt > 0 ? rec.amt : null, keys = amt ? g.keys : g.keys.slice(0, rec.n), date = rec.date, d0 = today();
    if (amt && amt > plantsIn(g.keys)) return alert("This group only has " + plantsIn(g.keys) + " plants.");
    mutate(s => {
      if (act === "ready"){ keys.forEach(k => { const tr = s.trays[k]; if (tr){ tr.ready = true; tr.readyDate = d0; } }); return; }
      takePlants(s, keys, amt, act === "harvest" ? "harvested" : "disposed", date, "");
    }).then(ok => { if (ok && rec) recDone({ ready: "Marked ", harvest: "Harvested ", dispose: "Disposed " }[act] + (amt ? amt + " plants of " : keys.length + " × ") + crop); });
    return;
  }
  renderRec();
}

// ---------------------------------------------------------------- events
function onClick(e){
  const m = e.target.closest("[data-m]");
  if (m){
    const a = m.dataset.m;
    if (a === "cancel") return closeModal();
    if (a === "saveTray") return saveTray(m.dataset.k);
    if (a === "trayAdd") return addToTray(m.dataset.k);
    if (a === "toAgv") return moveToAgv(m.dataset.k);
    if (a === "agvPlace"){ closeModal(); placing = true; render(); return; }
    if (a === "trayExit"){
      const k = m.dataset.k, tr = state.trays[k], crop = cropOfKey(k), out = parsePl(val("l3mOut")), have = plOf(tr, crop);
      if (tr && out && out < have) return partialExit(k, m.dataset.kind, out);
      sel.clear(); sel.add(k); return openExit(m.dataset.kind);
    }
    if (a === "trayRemove"){
      if (!confirm("Empty this tray without recording it in the history? Use this for a mistaken entry.")) return;
      return mutate(s => { delete s.trays[m.dataset.k]; }).then(ok => { if (ok) closeModal(); });
    }
    if (a === "emptyMark") return setEmpty([m.dataset.k], m.dataset.v, (document.getElementById("l3mEmpDate") || {}).value).then(ok => { if (ok) closeModal(); });
    if (a === "saveTransplant") return saveTransplant(m.dataset.keys.split(","));
    if (a === "saveFill") return saveFill(m.dataset.r, +m.dataset.t);
    if (a === "saveExit") return saveExit(m.dataset.kind, m.dataset.keys.split(","));
    return;
  }
  if (e.target.id === "l3mOverlay") return closeModal();
  const t = e.target.closest("[data-action]");
  if (!t) return;
  const a = t.dataset.action;
  if (a === "agv"){ if (!isAdmin || Date.now() - suppressClick < 400) return; return openAgv(); }
  if (a === "agvCancel"){ placing = false; render(); return; }
  if (a === "cell"){ if (!isAdmin || Date.now() - suppressClick < 400) return; const k = t.dataset.k; if (placing){ if (state.trays[k]) alert("Pick an empty slot."); else placeAgv(k); return; } if (t.classList.contains("dim")) return; if (multi){ sel.has(k) ? sel.delete(k) : sel.add(k); render(); } else openTray(k); }
  else if (a === "multi"){ multi = !multi; if (!multi) sel.clear(); render(); }
  else if (a === "tier"){
    if (!isAdmin) return;
    const keys = []; for (let p = 1; p <= posOf(t.dataset.r); p++) keys.push(keyOf(t.dataset.r, +t.dataset.t, p));
    const all = keys.every(k => sel.has(k)); keys.forEach(k => all ? sel.delete(k) : sel.add(k)); render();
  }
  else if (a === "clearSel"){ sel.clear(); render(); }
  else if (a === "act"){
    const x = t.dataset.a;
    if (x === "transplant") openTransplant(emptyKeys());
    else if (x === "dirty" || x === "clean") setEmpty(emptyKeys(), x).then(ok => { if (ok){ sel.clear(); render(); } });
    else if (x === "ready") setReady(true);
    else if (x === "notready") setReady(false);
    else if (x === "harvest") openExit("harvested");
    else if (x === "dispose") openExit("disposed");
  }
  else if (a === "fillTier" && isAdmin) openFillTier(t.dataset.r, +t.dataset.t);
  else if (a === "flt"){ const f = t.dataset.f; if (f === "ready" || f === "notfull" || f === "empty"){ flt[f] = !flt[f]; render(); } }
  else if (a === "fltCrop"){ const c = t.dataset.c; if (flt.crops.has(c)) flt.crops.delete(c); else flt.crops.add(c); render(); }
  else if (a === "fltCropClear"){ flt.crops.clear(); render(); }
  else if (a === "vtToday"){ vtDay = ""; render(); }
  else if (a === "vtYest"){ const d = new Date(); d.setDate(d.getDate() - 1); vtDay = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); render(); }
  else if (a === "harvestTier" && isAdmin){
    sel.clear(); for (let p = 1; p <= posOf(t.dataset.r); p++){ const k = keyOf(t.dataset.r, +t.dataset.t, p); if (state.trays[k] && state.trays[k].ready) sel.add(k); }
    openExit("harvested");
  }
  else if (a === "jump"){
    const el = root.querySelector('.l3m-th .t[data-r="' + t.dataset.r + '"][data-t="' + t.dataset.t + '"]');
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  else if (a === "recOpen" && isAdmin){ rec = { crop: null, action: null, n: 1, date: today(), type: "new", ready: false, grp: null, msg: "" }; renderRec(); }
  else if (a === "undo") undo();
  else if (a === "import") importOld();
  else if (a === "tg"){ const id = t.dataset.id; if (openSec.has(id)) openSec.delete(id); else openSec.add(id); render(); }
  else if (a === "history"){ showHistory = !showHistory; render(); }
  else if (a === "logMore"){ logN += 20; render(); }
  else if (a === "undoEntry") undoEntry(t.dataset.id);
  else if (a === "clearRec"){ touched.clear(); render(); }
  else if (a === "logWho"){ logWho = t.dataset.who || "all"; logN = 20; render(); }
}

// ---------------------------------------------------------------- press-and-hold to drag a tray to another slot
const HOLD_MS = 450;
let dnd = null, suppressClick = 0;
function dndCellAt(x, y){ const el = document.elementFromPoint(x, y); return el ? el.closest('.l3m-cell[data-k]') : null; }
function dndClear(){
  if (!dnd) return;
  clearTimeout(dnd.timer);
  if (dnd.ghost) dnd.ghost.remove();
  if (dnd.src) dnd.src.classList.remove("lp");
  if (dnd.over) dnd.over.classList.remove("drop");
  dnd = null;
}
function dndStart(e){
  if (!isAdmin || multi || (e.pointerType === "mouse" && e.button !== 0)) return;
  const cell = e.target.closest('.l3m-cell[data-k]'); if (!cell || cell.classList.contains('dim')) return;
  const k = cell.dataset.k; if (k === "AGV" ? !(state.agv && state.agv.tray) : !state.trays[k]) return;
  dnd = { k, src: cell, x: e.clientX, y: e.clientY, active: false, over: null, ghost: null, timer: null };
  dnd.timer = setTimeout(() => {
    if (!dnd) return;
    dnd.active = true; cell.classList.add("lp");
    const g = document.createElement("div"); g.className = "l3m-ghost";
    const q = parseKey(k); g.textContent = k === "AGV" ? "Place AGV tray" : "Move " + label(q.r, q.t, q.p) + " · " + cropOfKey(k);
    g.style.left = dnd.x + "px"; g.style.top = dnd.y + "px"; document.body.appendChild(g); dnd.ghost = g;
    if (navigator.vibrate) navigator.vibrate(30);
  }, HOLD_MS);
}
function dndMove(e){
  if (!dnd) return;
  if (!dnd.active){ if (Math.abs(e.clientX - dnd.x) > 10 || Math.abs(e.clientY - dnd.y) > 10) dndClear(); return; }
  dnd.x = e.clientX; dnd.y = e.clientY;
  dnd.ghost.style.left = e.clientX + "px"; dnd.ghost.style.top = e.clientY + "px";
  const c = dndCellAt(e.clientX, e.clientY);
  if (dnd.over && dnd.over !== c) dnd.over.classList.remove("drop");
  dnd.over = c && c !== dnd.src ? c : null;
  if (dnd.over) dnd.over.classList.add("drop");
  if (e.clientY < 70) window.scrollBy(0, -14); else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
}
function moveTray(from, to){
  const toTier = tierCropOfKey(to);
  mutate(s => {
    const a = s.trays[from], b = s.trays[to]; if (!a) return;
    const ca = cropOfKey(from, s.trays), cb = b ? cropOfKey(to, s.trays) : null;
    delete s.trays[from];
    if (b){
      if (cb !== tierCropOfKey(from)) b.crop = cb; else delete b.crop;
      s.trays[from] = b;
    }
    if (ca !== toTier) a.crop = ca; else delete a.crop;
    s.trays[to] = a;
  });
}
function dndEnd(e){
  if (!dnd) return;
  const was = dnd.active, from = dnd.k, over = dnd.over;
  dndClear();
  if (!was) return;
  suppressClick = Date.now();
  if (!over) return;
  const to = over.dataset.k;
  if (from === "AGV"){ if (to === "AGV" || state.trays[to]){ alert("Drop the AGV tray on an empty slot."); return; } return placeAgv(to); }
  if (to === "AGV"){ return moveToAgv(from); }
  if (state.trays[to]){
    const q = parseKey(to), f = parseKey(from);
    if (!confirm("Swap " + label(f.r, f.t, f.p) + " with " + label(q.r, q.t, q.p) + "?")) return;
  }
  moveTray(from, to);
}
if (root){
  root.addEventListener("pointerdown", dndStart);
  document.addEventListener("pointermove", dndMove);
  document.addEventListener("pointerup", dndEnd);
  document.addEventListener("pointercancel", () => { if (dnd && dnd.active) suppressClick = Date.now(); dndClear(); });
  document.addEventListener("touchmove", (e) => { if (dnd && dnd.active) e.preventDefault(); }, { passive: false });
  root.addEventListener("contextmenu", (e) => { if (e.target.closest(".l3m-cell")) e.preventDefault(); });
}

if (root) init();
