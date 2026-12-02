import { describe, expect, it } from 'vitest';
import { sanitizeHtml } from './sanitizeHtml';

describe('sanitizeHtml', () => {
  it('garde le contenu de l’article', () => {
    const out = sanitizeHtml('<h2>Histoire</h2><p>Texte <b>gras</b>.</p><ul><li>Item</li></ul>');
    expect(out).toContain('<h2>Histoire</h2>');
    expect(out).toContain('<b>gras</b>');
    expect(out).toContain('<li>Item</li>');
  });

  it('supprime les scripts et les gestionnaires d’événement', () => {
    const out = sanitizeHtml('<p onclick="alert(1)">ok</p><script>alert(2)</script><img src="x" onerror="alert(3)">');
    expect(out).not.toContain('script');
    expect(out).not.toContain('onclick');
    expect(out).not.toContain('onerror');
    expect(out).toContain('ok');
  });

  it('refuse les URL dangereuses', () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">x</a><a href="data:text/html,<b>x</b>">y</a>');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('data:text/html');
  });

  it('conserve les images et les liens Wikimedia', () => {
    const out = sanitizeHtml(
      '<img src="//upload.wikimedia.org/a.png" alt="carte"><a href="https://fr.wikipedia.org/wiki/X">X</a>',
    );
    expect(out).toContain('https://upload.wikimedia.org/a.png');
    expect(out).toContain('https://fr.wikipedia.org/wiki/X');
  });

  it('jette les balises inconnues en gardant leur texte', () => {
    const out = sanitizeHtml('<marquee>contenu</marquee><p>suite</p>');
    expect(out).not.toContain('marquee');
    expect(out).toContain('contenu');
  });

  it('préserve les tableaux et data-kind', () => {
    const out = sanitizeHtml('<table data-kind="infobox"><tr><td>1</td></tr></table>');
    expect(out).toContain('data-kind="infobox"');
    expect(out).toContain('<td>1</td>');
  });
});
