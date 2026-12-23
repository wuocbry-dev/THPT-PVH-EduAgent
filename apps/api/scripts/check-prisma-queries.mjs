// Soát tham số truy vấn Prisma theo schema: báo trường không tồn tại (tsc bỏ sót). Chạy trong apps/api.
import { createRequire } from 'module'; import fs from 'fs';
const require = createRequire(process.cwd() + '/package.json'); const ts = require('typescript');
const models = {}; for (const m of fs.readFileSync('prisma/schema.prisma', 'utf8').matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
  const f = {}; const uniq = new Set();
  for (const l of m[2].split('\n')) { const x = l.match(/^\s+(\w+)\s+(\w+)/); if (x && !l.trim().startsWith('//')) f[x[1]] = x[2]; const u = l.match(/@@(?:unique|id)\(\[([^\]]+)\](?:.*name: "(\w+)")?/); if (u) uniq.add(u[2] ?? u[1].split(',').map((s) => s.trim()).join('_')); }
  models[m[1]] = { f, uniq };
}
const LOGIC = new Set(['AND', 'OR', 'NOT']), REL = new Set(['some', 'every', 'none', 'is', 'isNot']), AGG = new Set(['_count', '_sum', '_max', '_min', '_avg', '_all', '_relevance']);
const out = [];
const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = d + '/' + e.name; if (e.name === 'generated') continue; if (e.isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } }; ['src', 'test', 'prisma', 'scripts'].forEach(walk);
for (const file of files) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const lits = (n) => { if (!n) return []; if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) return lits(n.expression); if (ts.isObjectLiteralExpression(n)) return [n]; if (ts.isArrayLiteralExpression(n)) return n.elements.flatMap(lits); if (ts.isSpreadElement(n)) return lits(n.expression); if (ts.isConditionalExpression(n)) return [...lits(n.whenTrue), ...lits(n.whenFalse)]; if (ts.isBinaryExpression(n)) return [...lits(n.left), ...lits(n.right)];
    if (ts.isArrowFunction(n)) return ts.isBlock(n.body) ? n.body.statements.filter(ts.isReturnStatement).flatMap((r) => lits(r.expression)) : lits(n.body);
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ['map', 'flatMap'].includes(n.expression.name.text)) return lits(n.arguments[0]);
    if (ts.isCallExpression(n) && /Where$/.test(n.expression.getText())) return n.arguments.flatMap(lits); return []; };
  const props = (o, cb) => o.properties.forEach((p) => { if (ts.isSpreadAssignment(p)) lits(p.expression).forEach((x) => props(x, cb)); else if (p.name && !ts.isComputedPropertyName(p.name)) cb(p.name.text, p.initializer, p); });
  const bad = (p, m, k, w) => out.push(`${file}:${sf.getLineAndCharacterOfPosition(p.getStart()).line + 1}:${sf.getLineAndCharacterOfPosition(p.getStart()).character + 1} ${m}.${k} (${w})`);
  const where = (n, m) => lits(n).forEach((o) => props(o, (k, v, p) => { if (LOGIC.has(k)) return where(v, m); if (models[m].uniq.has(k)) return; const t = models[m].f[k]; if (!t) return bad(p, m, k, 'where'); if (models[t]) lits(v).forEach((x) => { let rel = false; props(x, (kk, vv) => { if (REL.has(kk)) { rel = true; where(vv, t); } }); if (!rel) where(x, t); }); }));
  const order = (n, m) => lits(n).forEach((o) => props(o, (k, v, p) => { if (AGG.has(k)) return; const t = models[m].f[k]; if (!t) return bad(p, m, k, 'orderBy'); if (models[t]) order(v, t); }));
  const data = (n, m) => lits(n).forEach((o) => props(o, (k, v, p) => { const t = models[m].f[k]; if (!t) return bad(p, m, k, 'data'); if (models[t]) lits(v).forEach((x) => props(x, (kk, vv) => { if (kk === 'create' ) data(vv, t); else if (kk === 'createMany') lits(vv).forEach((y) => props(y, (a, b) => a === 'data' && data(b, t))); else if (kk === 'update') lits(vv).forEach((y) => { let d = false; props(y, (a, b) => { if (a === 'data') { d = true; data(b, t); } if (a === 'where') where(b, t); }); if (!d) data(y, t); }); else if (['connect', 'deleteMany', 'delete'].includes(kk)) where(vv, t); else if (kk === 'upsert') lits(vv).forEach((y) => props(y, (a, b) => (a === 'where' ? where(b, t) : data(b, t)))); })); }));
  const sel = (n, m) => lits(n).forEach((o) => props(o, (k, v, p) => { if (k === '_count') return lits(v).forEach((x) => props(x, (a, b) => a === 'select' && sel(b, m))); const t = models[m].f[k]; if (!t) return bad(p, m, k, 'select/include'); if (models[t]) args(v, t); }));
  const args = (n, m) => lits(n).forEach((o) => props(o, (k, v) => { if (k === 'where') where(v, m); else if (k === 'data' || k === 'create' || k === 'update') data(v, m); else if (k === 'select' || k === 'include') sel(v, m); else if (k === 'orderBy') order(v, m); else if (k === 'by' || k === 'distinct') { const list = v && ts.isArrayLiteralExpression(v) ? v.elements : [v]; list.forEach((e) => e && ts.isStringLiteral(e) && !models[m].f[e.text] && bad(e, m, e.text, k)); } else if (AGG.has(k)) lits(v).forEach((x) => props(x, (a, b, p) => a !== '_all' && !models[m].f[a] && bad(p, m, a, k))); }));
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isPropertyAccessExpression(n.expression.expression)) {
      const d = n.expression.expression.name.text; const m = d[0].toUpperCase() + d.slice(1);
      if (models[m] && /^(find|create|update|upsert|delete|count|aggregate|groupBy)/.test(n.expression.name.text)) args(n.arguments[0], m);
    }
    if (ts.isTypeReferenceNode(n)) { const x = n.getText().match(/^Prisma\.(\w+?)(WhereInput|Include|Select|OrderByWithRelationInput)$/); const p = n.parent; const init = p && (p.initializer ?? (ts.isSatisfiesExpression(p) ? p.expression : null)); if (x && models[x[1]] && init) (x[2] === 'WhereInput' ? where : x[2][0] === 'O' ? order : sel)(init, x[1]); }
    ts.forEachChild(n, visit);
  }; visit(sf);
}
const u = [...new Set(out)]; console.log(u.join('\n')); console.log('tổng', u.length);
