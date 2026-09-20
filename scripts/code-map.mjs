#!/usr/bin/env node
// The repo's own graph, generated from the code — plans/code-map.html
//
// WHAT THIS IS FOR: the earlier attempts (plans/system-map.html, plans/agent-loop.html)
// were written BY HAND from an inventory, so they answered "what does this app do" but
// rotted the moment a file moved, and they could not show how the parts connect. What was
// wanted — the gitdiagram idea — is a map DERIVED from the source: nodes are real files,
// edges are real imports, real fetch() calls and real table reads. Regenerate it and it is
// current by construction.
//
// THREE KINDS OF EDGE, because they are three different questions:
//   import  (grey)  — what code depends on what code
//   fetch   (blue)  — which UI component calls which API route
//   table   (orange)— which module reads which database table
//
// WHAT IT DELIBERATELY DOES NOT SEE (a map that pretends to be complete is worse than an
// incomplete one that says so):
//   - dynamic imports and string-built module paths
//   - table names built at runtime (`from(TABLE)`) — only string literals are edges
//   - the SQL inside .sql migrations, and anything happening inside Postgres
//   - the LLM calls themselves: a model call is just an SDK call here, not an edge
//
// Run: npm run map:code        (writes plans/code-map.html and prints the counts)
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname, basename } from "node:path";

const ROOT = process.cwd();
const OUT = "plans/code-map.html";

const posix = (p) => p.split("\\").join("/");

function walk(dir, match) {
  const out = [];
  const visit = (current) => {
    let entries = [];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".next" || entry.name === ".git") continue;
        visit(full);
      } else if (match(posix(relative(ROOT, full)))) {
        out.push(posix(relative(ROOT, full)));
      }
    }
  };
  visit(join(ROOT, dir));
  return out.sort();
}

const read = (p) => readFileSync(join(ROOT, p), "utf8");
const lines = (p) => read(p).split("\n").length;

// --- what kind of thing is a file -------------------------------------------
function kindOf(path) {
  if (/^src\/app\/api\/.*\/route\.ts$/.test(path)) return "route";
  if (/^src\/app\/(page|layout)\.tsx$/.test(path)) return "page";
  if (/^src\/components\//.test(path)) return "component";
  if (/^src\/lib\//.test(path)) return "lib";
  if (/^scripts\//.test(path)) return "script";
  return "other";
}

/** The URL an API route answers on, which is what a component actually calls. */
function urlOf(path) {
  const rel = path.replace(/^src\/app/, "").replace(/\/route\.ts$/, "");
  return rel === "" ? "/" : rel;
}

function labelOf(path, kind) {
  if (kind === "route") return urlOf(path);
  if (kind === "page") return path.endsWith("layout.tsx") ? "layout" : "/ (page)";
  return basename(path).replace(/\.(ts|tsx|mjs)$/, "");
}

// --- exports and the leading comment: the "what is this" line ---------------
function summaryOf(source) {
  const doc = [];
  for (const line of source.split("\n").slice(0, 40)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("//")) {
      doc.push(trimmed.replace(/^\/\/\s?/, ""));
      if (doc.length >= 3) break;
      continue;
    }
    if (trimmed === "" && doc.length === 0) continue;
    if (doc.length > 0) break;
  }
  return doc.join(" ");
}

function exportsOf(source) {
  const names = new Set();
  const patterns = [
    /export\s+(?:async\s+)?function\s+(\w+)/g,
    /export\s+const\s+(\w+)/g,
    /export\s+interface\s+(\w+)/g,
    /export\s+type\s+(\w+)/g,
    /export\s+class\s+(\w+)/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(source)) !== null) names.add(m[1]);
  }
  return [...names].sort();
}

// --- imports ----------------------------------------------------------------
const RELATIVE_EXT = [".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];

function resolveImport(spec, fromPath, known) {
  let base = null;
  if (spec.startsWith("@/")) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) base = posix(join(dirname(fromPath), spec));
  if (!base) return null; // a package, not our code
  if (known.has(base)) return base;
  for (const ext of RELATIVE_EXT) {
    const candidate = base + ext;
    if (known.has(candidate)) return candidate;
  }
  // A directory import ("$lib/x") or a .json asset: not a node.
  return null;
}

function importsOf(source, fromPath, known) {
  const found = new Set();
  const re = /(?:^|\n)\s*import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    const target = resolveImport(m[1], fromPath, known);
    if (target && target !== fromPath) found.add(target);
  }
  return [...found];
}

// --- fetch("/api/...") — the UI → API edge ----------------------------------
function apiCallsOf(source) {
  const found = new Set();
  const re = /["'`](\/api\/[A-Za-z0-9\-_/[\]]*)/g;
  let m;
  while ((m = re.exec(source)) !== null) found.add(m[1]);
  return [...found];
}

/** /api/items/[id] matches a call to /api/items/<uuid>. */
function matchRoute(call, routeUrls) {
  if (routeUrls.has(call)) return call;
  for (const url of routeUrls) {
    if (!url.includes("[")) continue;
    const pattern = `^${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\[[^\]]*\\\]/g, "[^/]+")}$`;
    if (new RegExp(pattern).test(call)) return url;
  }
  return null;
}

// --- tables, from the migrations -------------------------------------------
const MIGRATION_DIR = "supabase/migrations";
const migrationFiles = walk(MIGRATION_DIR, (p) => p.endsWith(".sql"));

const tables = new Map(); // table -> { created_in, altered_in: [] }
for (const file of migrationFiles) {
  const sql = read(file);
  const create = /create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)/gi;
  let m;
  while ((m = create.exec(sql)) !== null) {
    if (!tables.has(m[1])) tables.set(m[1], { created_in: file, altered_in: [] });
  }
  const alter = /alter\s+table\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)/gi;
  while ((m = alter.exec(sql)) !== null) {
    const entry = tables.get(m[1]);
    if (entry) entry.altered_in.push(file);
    else tables.set(m[1], { created_in: `(pre-existing; altered in ${file})`, altered_in: [] });
  }
}
const tableNames = new Set(tables.keys());

function tablesTouched(source) {
  const found = new Set();
  const re = /\.from\(\s*["']([a-z_][a-z0-9_]*)["']/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    if (tableNames.has(m[1])) found.add(m[1]);
  }
  return [...found];
}

// --- build the graph --------------------------------------------------------
const sourceFiles = [
  ...walk("src", (p) => /\.(ts|tsx)$/.test(p) && !p.endsWith(".d.ts")),
  ...walk("scripts", (p) => /\.(ts|mjs)$/.test(p)),
];

const known = new Set(sourceFiles);
const nodes = [];
const edges = [];
const byId = new Map();

for (const path of sourceFiles) {
  const source = read(path);
  const kind = kindOf(path);
  const node = {
    id: path,
    kind,
    label: labelOf(path, kind),
    loc: lines(path),
    exports: exportsOf(source),
    summary: summaryOf(source),
    tables: tablesTouched(source),
    imports: importsOf(source, path, known),
    apiCalls: apiCallsOf(source),
  };
  nodes.push(node);
  byId.set(path, node);
}

const routeUrls = new Map();
for (const node of nodes) if (node.kind === "route") routeUrls.set(urlOf(node.id), node.id);

// import edges
for (const node of nodes) {
  for (const target of node.imports) edges.push({ from: node.id, to: target, type: "import" });
}
// fetch edges (component/script → route)
for (const node of nodes) {
  for (const call of node.apiCalls) {
    const routeUrl = matchRoute(call, new Set(routeUrls.keys()));
    if (!routeUrl) continue;
    const target = routeUrls.get(routeUrl);
    if (target && target !== node.id) edges.push({ from: node.id, to: target, type: "fetch" });
  }
}
// table edges (module → table node)
for (const node of nodes) {
  for (const table of node.tables) {
    edges.push({ from: node.id, to: `table:${table}`, type: "table" });
  }
}

for (const [name, info] of tables) {
  const usedBy = nodes.filter((n) => n.tables.includes(name)).length;
  nodes.push({
    id: `table:${name}`,
    kind: "table",
    label: name,
    loc: 0,
    exports: [],
    summary: info.created_in.startsWith("(")
      ? info.created_in
      : `created in ${basename(info.created_in)}`,
    tables: [],
    imports: [],
    apiCalls: [],
    usedBy,
  });
}

// dedupe (a repeated fetch to the same route is one edge) and drop self-loops
const seen = new Set();
const finalEdges = edges.filter((e) => {
  if (e.from === e.to) return false;
  const key = `${e.from}|${e.to}|${e.type}`;
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

const data = {
  generated_at: new Date().toISOString(),
  root: basename(ROOT),
  nodes,
  edges: finalEdges,
  migrations: migrationFiles.length,
};

// --- the page ---------------------------------------------------------------
// The renderer is written with single quotes and concatenation only: the whole thing is
// embedded in a JS template literal, and a nested backtick would end it. Keeping the rule
// simple is cheaper than escaping.
const renderer = `
(function () {
  var data = JSON.parse(document.getElementById('data').textContent);
  var nodes = data.nodes.map(function (n) { return Object.assign({}, n); });
  var edges = data.edges.map(function (e) { return Object.assign({}, e); });
  var byId = {};
  nodes.forEach(function (n) { byId[n.id] = n; });

  var W = 2200, H = 1300;
  var svg = document.getElementById('map');
  var root = document.getElementById('root');
  var panel = document.getElementById('panel');
  var view = { x: 0, y: 0, k: 1 };
  var selected = null;
  var hovered = null;
  var showKinds = { route: true, page: true, component: true, lib: true, script: false, table: true };
  var showEdges = { import: true, fetch: true, table: true };
  var COLORS = {
    route: '#7dd3fc', page: '#c4b5fd', component: '#86efac',
    lib: '#fcd34d', script: '#94a3b8', table: '#fb923c'
  };
  var EDGE_COLORS = { import: '#475569', fetch: '#38bdf8', table: '#f97316' };

  // ---- initial layout: one column per layer, then let the springs settle ----
  var LAYER_X = { page: 0, route: 1, component: 2, lib: 3, table: 4, script: 5 };
  var columns = {};
  nodes.forEach(function (n) {
    var col = LAYER_X[n.kind] === undefined ? 3 : LAYER_X[n.kind];
    columns[col] = (columns[col] || 0) + 1;
    n.col = col;
    n.x = 140 + col * 400;
    n.y = 90 + columns[col] * 42;
  });
  var VISIBLE_W = 2200, VISIBLE_H = 1300;
  nodes.forEach(function (n, i) {
    var count = 0;
    for (var key in columns) if (Number(key) === n.col) count = columns[key];
    n.y = 90 + ((n.y - 90) / Math.max(1, count)) * Math.max(1, Math.min(count, 26)) * 46;
    if (n.y > VISIBLE_H - 80) n.y = 80 + ((i * 37) % (VISIBLE_H - 160));
  });

  // ---- force simulation (small: ~200 nodes, O(n^2) is fine) -----------------
  var alpha = 1;
  function tick() {
    var i, j, a, b, dx, dy, d2, d, f;
    for (i = 0; i < nodes.length; i++) {
      a = nodes[i];
      for (j = i + 1; j < nodes.length; j++) {
        b = nodes[j];
        dx = b.x - a.x; dy = b.y - a.y;
        d2 = dx * dx + dy * dy;
        if (d2 < 1) { d2 = 1; dx = (Math.random() - 0.5) * 2; dy = (Math.random() - 0.5) * 2; }
        if (d2 > 160000) continue;
        f = (1600 * alpha) / d2;
        d = Math.sqrt(d2);
        var push = f * 12;
        a.x -= (dx / d) * push; a.y -= (dy / d) * push;
        b.x += (dx / d) * push; b.y += (dy / d) * push;
      }
    }
    for (i = 0; i < edges.length; i++) {
      a = byId[edges[i].from]; b = byId[edges[i].to];
      if (!a || !b) continue;
      dx = b.x - a.x; dy = b.y - a.y;
      d = Math.sqrt(dx * dx + dy * dy) || 1;
      var spring = (d - (edges[i].type === 'import' ? 190 : 320)) * 0.0016 * alpha;
      a.x += (dx / d) * spring * d; a.y += (dy / d) * spring * d;
      b.x -= (dx / d) * spring * d; b.y -= (dy / d) * spring * d;
    }
    for (i = 0; i < nodes.length; i++) {
      a = nodes[i];
      if (a.fixed) continue;
      a.x += (a.col * 400 + 150 - a.x) * 0.0025 * alpha;
      a.y += (VISIBLE_H / 2 - a.y) * 0.0004 * alpha;
    }
    alpha *= 0.995;
    if (alpha < 0.02) alpha = 0.02;
    return alpha;
  }

  // ---- rendering -----------------------------------------------------------
  var NS = 'http://www.w3.org/2000/svg';
  var edgeLayer = document.getElementById('edges');
  var nodeLayer = document.getElementById('nodes');
  var edgeEls = [], nodeEls = {};

  function buildEdges() {
    while (edgeLayer.firstChild) edgeLayer.removeChild(edgeLayer.firstChild);
    edgeEls = [];
    edges.forEach(function (e) {
      var line = document.createElementNS(NS, 'path');
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', EDGE_COLORS[e.type]);
      line.setAttribute('stroke-width', e.type === 'import' ? '1' : '1.6');
      if (e.type !== 'import') line.setAttribute('stroke-dasharray', '5 4');
      line.setAttribute('opacity', '0.55');
      line.setAttribute('data-type', e.type);
      edgeLayer.appendChild(line);
      edgeEls.push({ e: e, el: line });
    });
  }

  function buildNodes() {
    while (nodeLayer.firstChild) nodeLayer.removeChild(nodeLayer.firstChild);
    nodeEls = {};
    nodes.forEach(function (n) {
      var g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'node');
      g.setAttribute('data-kind', n.kind);
      var circle = document.createElementNS(NS, 'circle');
      var r = n.kind === 'table' ? 7 : (n.kind === 'lib' ? 5.5 : 4.5);
      circle.setAttribute('r', String(r));
      circle.setAttribute('fill', COLORS[n.kind] || '#cbd5e1');
      circle.setAttribute('stroke', '#020617');
      circle.setAttribute('stroke-width', '1');
      var text = document.createElementNS(NS, 'text');
      text.setAttribute('x', '8');
      text.setAttribute('y', '3');
      text.setAttribute('font-size', n.kind === 'table' ? '11' : '10');
      text.setAttribute('fill', n.kind === 'table' ? '#fdba74' : '#cbd5e1');
      text.textContent = n.label;
      g.appendChild(circle); g.appendChild(text);
      nodeLayer.appendChild(g);
      nodeEls[n.id] = { g: g, text: text, circle: circle };
      g.addEventListener('mouseenter', function () { hovered = n.id; updateEmphasis(); showPanel(n, true); });
      g.addEventListener('mouseleave', function () { hovered = null; updateEmphasis(); if (!selected) showPanel(null); });
      g.addEventListener('click', function (ev) { ev.stopPropagation(); selected = selected === n.id ? null : n.id; updateEmphasis(); showPanel(selected ? n : null); });
      circle.addEventListener('mousedown', function (ev) { startDragNode(ev, n); });
      text.addEventListener('mousedown', function (ev) { startDragNode(ev, n); });
    });
  }

  var dragging = null;
  function startDragNode(ev, n) {
    ev.stopPropagation();
    dragging = n;
    n.fixed = true;
    alpha = Math.max(alpha, 0.35);
  }

  function draw() {
    var i, n, pos, el;
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i];
      pos = nodeEls[n.id];
      if (!pos) continue;
      pos.g.setAttribute('transform', 'translate(' + n.x.toFixed(1) + ',' + n.y.toFixed(1) + ')');
      pos.g.style.display = (showKinds[n.kind] && visible(n)) ? '' : 'none';
    }
    for (i = 0; i < edgeEls.length; i++) {
      var e = edgeEls[i].e;
      var a = byId[e.from], b = byId[e.to];
      el = edgeEls[i].el;
      var on = showEdges[e.type] && showKinds[a.kind] && showKinds[b.kind] && visible(a) && visible(b);
      el.style.display = on ? '' : 'none';
      if (!on) continue;
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - Math.abs(b.x - a.x) * 0.08;
      el.setAttribute('d', 'M' + a.x.toFixed(1) + ',' + a.y.toFixed(1) + ' Q' + mx.toFixed(1) + ',' + my.toFixed(1) + ' ' + b.x.toFixed(1) + ',' + b.y.toFixed(1));
    }
    root.setAttribute('transform', 'translate(' + view.x.toFixed(1) + ',' + view.y.toFixed(1) + ') scale(' + view.k.toFixed(3) + ')');
  }

  // ---- visibility (search + layer toggles) ---------------------------------
  var query = '';
  function visible(n) {
    if (!query) return true;
    return (n.id + ' ' + n.label + ' ' + (n.summary || '') + ' ' + (n.exports || []).join(' ')).toLowerCase().indexOf(query) !== -1;
  }

  function neighborsOf(id) {
    var set = {};
    edges.forEach(function (e) {
      if (e.from === id) set[e.to] = e.type;
      if (e.to === id) set[e.from] = e.type;
    });
    return set;
  }

  function updateEmphasis() {
    var focus = selected || hovered;
    var near = focus ? neighborsOf(focus) : null;
    nodes.forEach(function (n) {
      var pos = nodeEls[n.id];
      if (!pos) return;
      var isFocus = focus === n.id;
      var isNear = near && near[n.id];
      var dim = focus && !isFocus && !isNear;
      pos.g.setAttribute('opacity', dim ? '0.15' : '1');
      pos.text.setAttribute('font-weight', isFocus ? '700' : '400');
      pos.circle.setAttribute('r', isFocus ? '8' : (n.kind === 'table' ? '7' : (n.kind === 'lib' ? '5.5' : '4.5')));
    });
    edgeEls.forEach(function (item) {
      var e = item.e;
      var lit = !focus || e.from === focus || e.to === focus;
      item.el.setAttribute('opacity', lit ? (focus ? '0.95' : '0.5') : '0.05');
      item.el.setAttribute('stroke-width', (focus && lit && e.type !== 'import') ? '2.4' : (e.type === 'import' ? '1' : '1.6'));
    });
  }

  // ---- the detail panel ----------------------------------------------------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>]/g, function (c) { return ({ '&': '&', '<': '<', '>': '>' })[c]; }); }

  function showPanel(n, preview) {
    if (!n) { panel.innerHTML = panel.innerHTML.length ? hint() : hint(); return; }
    var incoming = edges.filter(function (e) { return e.to === n.id; });
    var outgoing = edges.filter(function (e) { return e.from === n.id; });
    var group = function (title, list) {
      if (!list.length) return '';
      return '<div class="group">' + title + '</div>' + list.map(function (e) {
        var other = e.from === n.id ? e.to : e.from;
        var arrow = e.from === n.id ? '→' : '←';
        var otherNode = byId[other];
        return '<div class="edge" data-jump="' + esc(other) + '"><span class="t ' + e.type + '">' + e.type + '</span> ' + arrow + ' ' + esc(otherNode ? otherNode.label : other) + '</div>';
      }).join('');
    };
    var head = '<div class="kind ' + n.kind + '">' + n.kind + '</div><div class="path">' + esc(n.id) + '</div>';
    var meta = '<div class="meta">' + (n.loc ? n.loc + ' lines' : 'table') + (n.usedBy !== undefined ? ' · read by ' + n.usedBy + ' module(s)' : '') + '</div>';
    var summary = n.summary ? '<p class="summary">' + esc(n.summary) + '</p>' : '';
    var exp = n.exports && n.exports.length ? '<div class="group">exports</div><div class="exports">' + n.exports.map(esc).join(', ') + '</div>' : '';
    panel.innerHTML = head + meta + summary + exp
      + group('uses (out)', outgoing)
      + group('used by (in)', incoming)
      + '<div class="hint">click a row to jump · drag a node to pin it · scroll to zoom</div>';
    panel.querySelectorAll('[data-jump]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-jump');
        selected = id; updateEmphasis(); showPanel(byId[id]); center(id);
      });
    });
    if (preview) panel.classList.add('preview'); else panel.classList.remove('preview');
  }

  function hint() {
    return '<div class="hint-standalone"><h3>Code map</h3>'
      + '<p>Generated from the source on ' + esc(data.generated_at.slice(0, 16).replace('T', ' ')) + '.</p>'
      + '<p><b>' + nodes.filter(function (n) { return n.kind !== 'table'; }).length + '</b> files, <b>'
      + nodes.filter(function (n) { return n.kind === 'table'; }).length + '</b> tables, <b>' + edges.length + '</b> edges.</p>'
      + '<p class="legend"><span style="color:#7dd3fc">routes</span> · <span style="color:#c4b5fd">page</span> · <span style="color:#86efac">components</span> · <span style="color:#fcd34d">libs</span> · <span style="color:#fb923c">tables</span></p>'
      + '<p class="legend">edges: <span style="color:#94a3b8">import</span> · <span style="color:#38bdf8">fetch /api</span> · <span style="color:#f97316">table read</span></p>'
      + '<p>Hover a node to see its neighbours; click to pin the selection. Use the boxes above to isolate a layer or an edge type.</p>'
      + '<p class="caveat">Not shown: dynamic imports, table names built at runtime, and anything inside the SQL itself.</p></div>';
  }

  function center(id) {
    var n = byId[id];
    if (!n) return;
    var rect = svg.getBoundingClientRect();
    view.x = rect.width / 2 - n.x * view.k;
    view.y = rect.height / 2 - n.y * view.k;
  }

  // ---- controls ------------------------------------------------------------
  function buildControls() {
    var bar = document.getElementById('controls');
    var kinds = ['route', 'page', 'component', 'lib', 'script', 'table'];
    var html = '<span class="ctl-label">layers</span>';
    kinds.forEach(function (k) {
      html += '<label class="ctl"><input type="checkbox" data-kind="' + k + '"' + (showKinds[k] ? ' checked' : '') + '><span style="color:' + COLORS[k] + '">' + k + '</span></label>';
    });
    html += '<span class="ctl-label">edges</span>';
    Object.keys(showEdges).forEach(function (k) {
      html += '<label class="ctl"><input type="checkbox" data-edge="' + k + '"' + (showEdges[k] ? ' checked' : '') + '><span style="color:' + EDGE_COLORS[k] + '">' + k + '</span></label>';
    });
    html += '<input id="search" type="search" placeholder="filter by file, export, table…">';
    html += '<button id="reset">reset view</button>';
    bar.innerHTML = html;
    bar.querySelectorAll('input[data-kind]').forEach(function (el) {
      el.addEventListener('change', function () { showKinds[el.getAttribute('data-kind')] = el.checked; });
    });
    bar.querySelectorAll('input[data-edge]').forEach(function (el) {
      el.addEventListener('change', function () { showEdges[el.getAttribute('data-edge')] = el.checked; });
    });
    var search = document.getElementById('search');
    search.addEventListener('input', function () { query = search.value.trim().toLowerCase(); });
    document.getElementById('reset').addEventListener('click', function () {
      selected = null; hovered = null; query = ''; search.value = '';
      view = { x: 0, y: 0, k: 1 };
      nodes.forEach(function (n) { n.fixed = false; });
      updateEmphasis(); showPanel(null);
    });
  }

  // ---- pan / zoom ----------------------------------------------------------
  var panning = null;
  function toWorld(ev) {
    var rect = svg.getBoundingClientRect();
    return { x: (ev.clientX - rect.left - view.x) / view.k, y: (ev.clientY - rect.top - view.y) / view.k };
  }
  svg.addEventListener('mousedown', function (ev) {
    if (dragging) return;
    if (ev.target.closest && ev.target.closest('.node')) return;
    panning = { x: ev.clientX, y: ev.clientY, vx: view.x, vy: view.y };
  });
  window.addEventListener('mousemove', function (ev) {
    if (dragging) {
      var p = toWorld(ev);
      dragging.x = p.x; dragging.y = p.y;
      return;
    }
    if (panning) {
      view.x = panning.vx + (ev.clientX - panning.x);
      view.y = panning.vy + (ev.clientY - panning.y);
    }
  });
  window.addEventListener('mouseup', function () { panning = null; dragging = null; });
  svg.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var rect = svg.getBoundingClientRect();
    var mx = ev.clientX - rect.left, my = ev.clientY - rect.top;
    var scale = ev.deltaY < 0 ? 1.1 : 0.9;
    var k2 = Math.max(0.15, Math.min(4, view.k * scale));
    view.x = mx - (mx - view.x) * (k2 / view.k);
    view.y = my - (my - view.y) * (k2 / view.k);
    view.k = k2;
  }, { passive: false });

  buildEdges(); buildNodes(); buildControls(); showPanel(null);
  var frames = 0;
  function loop() {
    tick(); draw();
    frames++;
    if (frames < 900) requestAnimationFrame(loop);
    else setTimeout(loop, 60); // keep a slow settle running so dragging stays smooth
  }
  loop();
  window.__mapCounts = { nodes: nodes.length, edges: edges.length };
})();
`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${data.root} — code map</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #020617; color: #e2e8f0; font: 13px/1.5 ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; overflow: hidden; }
  #controls { position: fixed; top: 0; left: 0; right: 0; height: 46px; display: flex; align-items: center; gap: 14px; padding: 0 14px; background: #0b1220ee; border-bottom: 1px solid #1e293b; z-index: 5; backdrop-filter: blur(6px); }
  .ctl-label { color: #64748b; font-size: 11px; text-transform: uppercase; letter-spacing: .08em; }
  .ctl { display: flex; align-items: center; gap: 5px; font-size: 12px; }
  #search { margin-left: auto; width: 240px; background: #0f172a; border: 1px solid #1e293b; color: #e2e8f0; border-radius: 6px; padding: 5px 8px; }
  #reset { background: #1e293b; border: 1px solid #334155; color: #cbd5e1; border-radius: 6px; padding: 5px 10px; cursor: pointer; }
  #reset:hover { background: #334155; }
  svg { position: fixed; top: 46px; left: 0; width: 100vw; height: calc(100vh - 46px); cursor: grab; }
  svg:active { cursor: grabbing; }
  .node { cursor: pointer; }
  #panel { position: fixed; top: 60px; right: 12px; bottom: 12px; width: 340px; overflow-y: auto; background: #0b1220f2; border: 1px solid #1e293b; border-radius: 10px; padding: 14px; font-size: 12.5px; }
  #panel.preview { border-color: #334155; }
  .kind { display: inline-block; font-size: 10px; text-transform: uppercase; letter-spacing: .08em; padding: 2px 7px; border-radius: 999px; background: #1e293b; color: #94a3b8; margin-bottom: 8px; }
  .kind.route { color: #7dd3fc; } .kind.lib { color: #fcd34d; } .kind.component { color: #86efac; }
  .kind.table { color: #fb923c; } .kind.page { color: #c4b5fd; }
  .path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #e2e8f0; word-break: break-all; }
  .meta { color: #64748b; font-size: 11px; margin: 4px 0 10px; }
  .summary { color: #94a3b8; margin: 0 0 12px; }
  .group { color: #64748b; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; margin: 14px 0 6px; border-top: 1px solid #1e293b; padding-top: 10px; }
  .exports { color: #cbd5e1; font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; }
  .edge { cursor: pointer; padding: 2px 0; color: #cbd5e1; }
  .edge:hover { color: #fff; }
  .edge .t { font-size: 9px; text-transform: uppercase; color: #64748b; border: 1px solid #27364b; border-radius: 4px; padding: 0 4px; margin-right: 4px; }
  .edge .t.fetch { color: #38bdf8; border-color: #164e63; }
  .edge .t.table { color: #f97316; border-color: #7c2d12; }
  .hint, .hint-standalone p { color: #64748b; font-size: 11px; margin-top: 14px; }
  .hint-standalone h3 { margin: 0 0 8px; font-size: 15px; color: #e2e8f0; }
  .hint-standalone b { color: #e2e8f0; }
  .caveat { border-left: 2px solid #7c2d12; padding-left: 8px; margin-top: 12px; }
  .legend { font-size: 11px; }
</style>
</head>
<body>
<div id="controls"></div>
<svg id="map"><g id="root"><g id="edges"></g><g id="nodes"></g></g></svg>
<div id="panel"></div>
<script id="data" type="application/json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>
<script>${renderer}</script>
</body>
</html>`;

// A generated page with a syntax error in it is a blank screen with no explanation, so
// parse the embedded renderer before writing. new Function() only COMPILES the body, so
// this catches a broken quote or a stray backtick without running any browser code.
try {
  new Function(renderer);
} catch (err) {
  console.error(`The embedded renderer has a syntax error, refusing to write a blank page:\n  ${err.message}`);
  process.exit(1);
}
// Same logic for the data island: a broken JSON blob renders an empty map.
try {
  JSON.parse(JSON.stringify(data));
} catch (err) {
  console.error(`The data payload does not survive JSON round-tripping: ${err.message}`);
  process.exit(1);
}
if (Number.isNaN(Number(data.nodes.length))) {
  console.error("Node list is not a list — refusing to write.");
  process.exit(1);
}

writeFileSync(OUT, html);

const byKind = {};
for (const n of nodes) byKind[n.kind] = (byKind[n.kind] ?? 0) + 1;
const byEdge = {};
for (const e of finalEdges) byEdge[e.type] = (byEdge[e.type] ?? 0) + 1;

console.log(`Wrote ${OUT} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
console.log(`  nodes: ${nodes.length}  (${Object.entries(byKind).map(([k, v]) => `${k} ${v}`).join(", ")})`);
console.log(`  edges: ${finalEdges.length}  (${Object.entries(byEdge).map(([k, v]) => `${k} ${v}`).join(", ")})`);
console.log(`  ${migrationFiles.length} migrations scanned for tables`);
const orphans = nodes.filter(
  (n) => n.kind !== "table" && !finalEdges.some((e) => e.from === n.id || e.to === n.id)
);
if (orphans.length) {
  console.log(`  ${orphans.length} node(s) with no edges (leaves, or the parser missed something):`);
  for (const o of orphans.slice(0, 10)) console.log(`    ${o.id}`);
}
