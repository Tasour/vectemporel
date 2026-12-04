#!/usr/bin/env node
/**
 * Déploiement GitHub Pages, avec contrôles bloquants.
 *
 *   node scripts/deploy-pages.mjs "message de commit"
 *   node scripts/deploy-pages.mjs --skip-build --dry-run
 *
 * Pourquoi ce script existe : un déploiement manuel a déjà publié un site sans
 * le miroir `api/`, la carte n'avait plus aucune donnée. Les compteurs de
 * fichiers ci-dessous sont la garde : si un dossier attendu est absent ou
 * vide, rien n'est commité.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist-pages');
const API = path.join(ROOT, 'api');
const WORKTREE = process.env['PAGES_WORKTREE'] ?? '/tmp/opencode/pages-deploy';

const argv = process.argv.slice(2);
const skipBuild = argv.includes('--skip-build');
const dryRun = argv.includes('--dry-run');
const message = argv.find((arg) => !arg.startsWith('--')) ?? 'deploy: mise à jour';

/** Nombre minimal d'entrées attendues par dossier critique. */
const MINIMUMS = {
  'api/v1/raw': 4000,
  'api/v1/entity-areas': 1,
  'api/v1/areas': 100,
  assets: 5,
  'research/provinces': 2000,
};

function sh(command, args, options = {}) {
  return execFileSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
}

function countFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) total += countFiles(path.join(dir, entry.name));
    else total += 1;
  }
  return total;
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** Copie un arbre puis supprime ce qui n'existe plus à la source. */
function syncTree(source, target, keepTopLevel = []) {
  for (const file of walk(source)) {
    const destination = path.join(target, path.relative(source, file));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file, destination);
  }
  const expected = new Set(walk(source).map((file) => path.relative(source, file)));
  let removed = 0;
  for (const file of walk(target)) {
    const relative = path.relative(target, file);
    if (relative.split(path.sep)[0] === '.git') continue;
    if (keepTopLevel.some((prefix) => relative === prefix || relative.startsWith(`${prefix}${path.sep}`))) continue;
    if (expected.has(relative)) continue;
    fs.unlinkSync(file);
    removed += 1;
  }
  return removed;
}

/**
 * Compresse les réponses JSON du miroir : le service worker essaie les `.gz`
 * en premier et les décompresse. Un seul exemplaire est publié (le `.gz`),
 * ce qui allège le site et le transfert.
 */
function compressMirror(dir) {
  const files = walk(dir).filter((file) => file.endsWith('.json') && !file.endsWith('MANIFEST.json'));
  let saved = 0;
  for (const file of files) {
    const raw = fs.readFileSync(file);
    const gzPath = `${file}.gz`;
    if (!fs.existsSync(gzPath) || fs.statSync(gzPath).mtimeMs < fs.statSync(file).mtimeMs) {
      const packed = zlib.gzipSync(raw, { level: 9 });
      fs.writeFileSync(gzPath, packed);
      saved += raw.length - packed.length;
    }
    fs.unlinkSync(file);
  }
  process.stdout.write(`  ${String(files.length)} fichiers compressés, ${(saved / 1048576).toFixed(1)} Mo économisés\n`);
}

function check(label, condition, detail) {
  if (condition) {
    process.stdout.write(`  ✓ ${label}${detail ? ` — ${detail}` : ''}\n`);
    return true;
  }
  process.stdout.write(`  ✗ ${label}${detail ? ` — ${detail}` : ''}\n`);
  return false;
}

function main() {
  if (!skipBuild) {
    process.stdout.write('— build\n');
    sh('npm', ['run', 'build']);
    sh('node', ['scripts/patch-pages.mjs']);
  }
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    process.stderr.write('dist-pages absent : lance le build.\n');
    process.exit(1);
  }

  process.stdout.write('— worktree\n');
  if (!fs.existsSync(WORKTREE)) {
    sh('git', ['worktree', 'add', WORKTREE, 'gh-pages']);
  }
  if (!fs.existsSync(path.join(WORKTREE, '.git'))) {
    process.stderr.write(`worktree cassé (${WORKTREE}) : supprime-le et relance.\n`);
    process.exit(1);
  }

  process.stdout.write('— copie\n');
  const removed = syncTree(DIST, WORKTREE, ['api']);
  process.stdout.write(`  build copié, ${String(removed)} fichiers obsolètes retirés\n`);
  if (fs.existsSync(API)) {
    syncTree(API, path.join(WORKTREE, 'api'));
    // Les aires d'entités sont un fichier unique déjà compressé : sans lui, le
  // profil de territoire de la frise est vide.
  const entityAreas = path.join(WORKTREE, 'api/v1/entity-areas.json.gz');
  if (!fs.existsSync(entityAreas) || fs.statSync(entityAreas).size < 50_000) {
    throw new Error(`api/v1/entity-areas.json.gz manquant ou suspect (${fs.existsSync(entityAreas) ? fs.statSync(entityAreas).size : 0} octets)`);
  }

  process.stdout.write('— compression du miroir\n');
    compressMirror(path.join(WORKTREE, 'api/v1/raw'));
  }

  process.stdout.write('— contrôles\n');
  const indexPath = path.join(WORKTREE, 'index.html');
  const html = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
  const bundle = /assets\/index-[\w-]+\.js/.exec(html)?.[0] ?? '';
  const results = [
    check('index.html', html.includes('<div id="root"'), `${String(html.length)} octets`),
    check('bundle annoncé', Boolean(bundle) && fs.existsSync(path.join(WORKTREE, bundle)), bundle),
    check('precache.json', fs.existsSync(path.join(WORKTREE, 'precache.json'))),
    check('service worker', fs.existsSync(path.join(WORKTREE, 'mirror-sw.js'))),
  ];

  const manifestPath = path.join(WORKTREE, 'research/manifest.json');
  let provinces = 0;
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    provinces = manifest?.counts?.provinces ?? 0;
    results.push(check('manifeste du corpus', provinces > 0, `${String(provinces)} provinces, v${String(manifest?.version ?? '?')}`));
  } catch {
    results.push(check('manifeste du corpus', false, 'illisible'));
  }

  for (const [relative, minimum] of Object.entries(MINIMUMS)) {
    const count = countFiles(path.join(WORKTREE, relative));
    results.push(check(relative, count >= minimum, `${String(count)} fichiers (min ${String(minimum)})`));
  }

  if (results.some((ok) => !ok)) {
    process.stderr.write('\nContrôles en échec : rien n’a été commité.\n');
    process.exit(1);
  }

  if (dryRun) {
    process.stdout.write('\n--dry-run : contrôles OK, rien n’a été poussé.\n');
    return;
  }

  process.stdout.write('— commit et poussée\n');
  execFileSync('git', ['add', '-A'], { cwd: WORKTREE, stdio: 'inherit' });
  const staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: WORKTREE, encoding: 'utf8' });
  if (staged.trim() === '') {
    process.stdout.write('  rien à publier\n');
    return;
  }
  execFileSync('git', ['commit', '-q', '-m', message], { cwd: WORKTREE, stdio: 'inherit' });
  execFileSync('git', ['push', 'origin', 'gh-pages'], { cwd: WORKTREE, stdio: 'inherit' });
  process.stdout.write('  poussé\n');
}

main();
