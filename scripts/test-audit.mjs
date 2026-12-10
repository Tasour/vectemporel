#!/usr/bin/env node
/**
 * Cartographie des tests : où sont les trous, classés par risque.
 *
 * Pour chaque fichier source, le script regarde s'il est importé par un test,
 * combien de symboles il exporte et combien de lignes il pèse. Le risque est
 * déduit du chemin (données et contrats d'abord, cosmétique ensuite).
 *
 * Sortie : `docs/TEST-GAPS.md`. Aucun fichier de production n'est modifié.
 *
 * Usage : node scripts/test-audit.mjs [--json]
 */
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const SRC = 'src';
const EXCLUDE = [/\.test\./, /\.spec\./, /\.d\.ts$/, /vite-env\.d\.ts$/];

/** Un chemin, un risque : P0 ce qui casse les données, P3 ce qui ne casse rien. */
function riskOf(file) {
  if (/^src\/api\/|^src\/stores\/|^src\/features\/cache\/|^src\/features\/atlasPack\//u.test(file)) return 'P0';
  if (/^src\/features\/placeTimeline\/|^src\/features\/library\/|^src\/utils\/|^src\/hooks\/|^src\/routes\//u.test(file)) return 'P1';
  if (/^src\/components\//u.test(file)) return 'P2';
  if (/^src\/features\//u.test(file)) return 'P2';
  if (/^src\/(main|App)\.tsx$/u.test(file)) return 'P1';
  return 'P3';
}

async function walk(dir, { withTests = false } = {}) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await walk(full, { withTests }));
    } else if (/\.(ts|tsx)$/u.test(entry.name)) {
      const isTest = /\.(test|spec)\.tsx?$/u.test(full);
      if (withTests || (!isTest && !EXCLUDE.some((pattern) => pattern.test(full)))) out.push(full);
    }
  }
  return out;
}

const files = await walk(SRC);
const tests = await walk(SRC, { withTests: true });
const testFiles = tests.filter((file) => /\.(test|spec)\.tsx?$/u.test(file));
const sources = files.filter((file) => !/\.(test|spec)\.tsx?$/u.test(file));

/** Import d'un fichier source depuis un test, avec les symboles demandés. */
const importedBy = new Map();
for (const test of testFiles) {
  const content = await readFile(test, 'utf8');
  const base = path.dirname(test);
  for (const match of content.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+'(\.[^']+)'/gu)) {
    const [, names, specifier] = match;
    const resolved = path.normalize(path.join(base, specifier)).replace(/\\/gu, '/');
    for (const candidate of [`${resolved}.ts`, `${resolved}.tsx`, `${resolved}/index.ts`, `${resolved}/index.tsx`]) {
      if (!importedBy.has(candidate)) importedBy.set(candidate, new Set());
      for (const name of (names ?? '').split(',')) importedBy.get(candidate).add(name.trim().split(/\s+as\s+/u)[0]);
    }
  }
}

const rows = [];
for (const file of sources) {
  const content = await readFile(file, 'utf8');
  const stats = await stat(file);
  const exports = [...content.matchAll(/export\s+(?:async\s+)?(?:function|const|class|interface|type|enum)\s+([A-Za-z0-9_]+)/gu)].map((match) => match[1]);
  const sameName = testFiles.some((test) => test.replace(/\.(test|spec)\.tsx?$/u, '') === file.replace(/\.(ts|tsx)$/u, ''));
  const imported = importedBy.get(file.replace(/\\/gu, '/'));
  const covered = sameName || (imported ? imported.size : 0);
  const symbols = new Set(exports);
  const used = imported ? [...(imported ?? [])].filter((name) => symbols.has(name)).length : 0;
  rows.push({
    file,
    risk: riskOf(path.relative('.', file).replace(/\\/gu, '/')),
    lines: content.split('\n').length,
    bytes: stats.size,
    exports: symbols.size,
    covered: used > 0 || sameName,
    used,
  });
}

const byRisk = ['P0', 'P1', 'P2', 'P3'];
const order = (row) => [byRisk.indexOf(row.risk), row.covered ? 1 : 0, -row.lines];
rows.sort((a, b) => {
  const [ra, ca, la] = order(a);
  const [rb, cb, lb] = order(b);
  return ra - rb || ca - cb || la - lb;
});

const missing = rows.filter((row) => !row.covered);
const summary = byRisk.map((risk) => {
  const all = rows.filter((row) => row.risk === risk);
  const gap = all.filter((row) => !row.covered);
  return { risk, total: all.length, missing: gap.length, lines: gap.reduce((sum, row) => sum + row.lines, 0) };
});

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ summary, missing }, null, 1));
} else {
  const lines = [
    '# Cartographie des tests — application entière',
    '',
    `Généré par \`node scripts/test-audit.mjs\` le ${new Date().toISOString().slice(0, 10)}.`,
    `${String(sources.length)} fichiers source, ${String(tests.length)} fichiers de test.`,
    '',
    '| Risque | Fichiers | Sans test | Lignes non couvertes |',
    '|---|---|---|---|',
    ...summary.map((row) => `| ${row.risk} | ${String(row.total)} | ${String(row.missing)} | ${String(row.lines)} |`),
    '',
    `Total sans test : **${String(missing.length)}** fichiers, ${String(missing.reduce((sum, row) => sum + row.lines, 0))} lignes.`,
    '',
    '## Fichiers sans test, par risque',
    '',
    '| Risque | Fichier | Lignes | Exports |',
    '|---|---|---|---|',
    ...missing.map((row) => `| ${row.risk} | \`${row.file}\` | ${String(row.lines)} | ${String(row.exports)} |`),
    '',
  ];
  await writeFile(path.join('docs', 'TEST-GAPS.md'), `${lines.join('\n')}\n`);
  console.log(summary.map((row) => `${row.risk} : ${String(row.missing)}/${String(row.total)} sans test (${String(row.lines)} lignes)`).join('\n'));
  console.log(`\n${String(missing.length)} fichiers sans test → docs/TEST-GAPS.md`);
}
