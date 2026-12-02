/**
 * Assainisseur client : deuxième barrière avant d'injecter le HTML d'un
 * article. Le build assainit déjà, mais un corpus peut être remplacé ou
 * corrompu ; ici on ne laisse passer qu'une liste blanche stricte, sans
 * script, sans gestionnaire d'événement, sans style.
 */

const ALLOWED_TAGS = new Set([
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'small', 'big',
  'span', 'div', 'section', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'q', 'cite', 'code', 'pre',
  'figure', 'figcaption', 'img', 'a',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'hr', 'abbr', 'time', 'mark',
]);

const ALLOWED_ATTRS = new Set([
  'href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'scope', 'lang', 'dir',
  'width', 'height', 'id', 'datetime', 'data-kind',
]);

const UNSAFE_URL = /^\s*(javascript|data|vbscript):/i;

function cleanUrl(value: string): string | null {
  if (UNSAFE_URL.test(value)) return null;
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('/')) return null;
  return value;
}

export function sanitizeHtml(html: string): string {
  if (typeof DOMParser === 'undefined') return '';
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const root = parsed.body;

  const walk = (node: Element): void => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        const parent = child.parentNode;
        if (parent) {
          while (child.firstChild) parent.insertBefore(child.firstChild, child);
          child.remove();
          continue;
        }
      }
      walk(child);
    }

    for (const attr of Array.from(node.attributes)) {
      const name = attr.name.toLowerCase();
      if (!ALLOWED_ATTRS.has(name)) {
        node.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' || name === 'src') {
        const clean = cleanUrl(attr.value);
        if (clean === null) node.removeAttribute(attr.name);
        else node.setAttribute(name, clean);
      }
    }
  };

  walk(root);
  return root.innerHTML;
}

/** Liens externes : toujours dans un nouvel onglet, sans référenceur. */
export function hardenLinks(container: HTMLElement | null): void {
  if (!container) return;
  for (const link of Array.from(container.querySelectorAll('a[href]'))) {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
  }
  for (const image of Array.from(container.querySelectorAll('img'))) {
    image.setAttribute('loading', 'lazy');
    image.setAttribute('decoding', 'async');
    image.setAttribute('referrerpolicy', 'no-referrer');
  }
}
