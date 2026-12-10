/**
 * Garde-fou anti-oubli.
 *
 * `docs/TEST-COVERAGE.md` liste chaque livraison et le test qui la prouve. Ce
 * test vérifie les deux sens : aucun test orphelin, aucune ligne fantôme.
 * C'est ce qui empêche d'oublier un livrable dans six semaines.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const LEDGER = path.join(ROOT, 'docs', 'TEST-COVERAGE.md');

function testFiles(dir: string): string[] {
  const full = path.join(ROOT, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full)
    .filter((file) => /\.test\.tsx?$/u.test(file))
    .map((file) => path.posix.join(dir, file));
}

const ledger = readFileSync(LEDGER, 'utf8');
const declared = [...ledger.matchAll(/`(src\/[^`]+\.test\.tsx?)`/gu)].map((match) => match[1] ?? '');
const uniques = [...new Set(declared)];

const found = [...testFiles('src/features/parcours'), ...testFiles('src/features/wiki')];

describe('traçabilité des tests', () => {
  it('ne cite que des fichiers de test qui existent', () => {
    for (const file of uniques) {
      expect(existsSync(path.join(ROOT, file)), `cité mais absent : ${file}`).toBe(true);
    }
  });

  it("n'oublie aucun fichier de test dans le registre", () => {
    for (const file of found) {
      expect(uniques, `test non déclaré : ${file}`).toContain(file);
    }
  });

  it('couvre chaque livraison annoncée', () => {
    const rows = ledger.split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('| Livrable') && !line.startsWith('|---'));
    expect(rows.length, 'aucune livraison listée').toBeGreaterThanOrEqual(15);
    for (const row of rows) {
      const hasTest = /`src\/[^`]+\.test\.tsx?`/u.test(row);
      expect(hasTest, `ligne sans test : ${row.slice(0, 80)}`).toBe(true);
    }
  });
});
