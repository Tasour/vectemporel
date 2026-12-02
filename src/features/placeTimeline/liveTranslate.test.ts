/* eslint-disable @typescript-eslint/require-await -- les faux traducteurs
   renvoient volontairement des promesses immédiates. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHUNK_CHARS,
  TranslationBlocked,
  packChunks,
  translateProgressively,
  translateTexts,
} from './liveTranslate';

function jsonResponse(sentences: string[]): Response {
  return new Response(JSON.stringify({ sentences: sentences.map((trans) => ({ trans })) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('packChunks', () => {
  it('respecte la limite de caractères', () => {
    const texts = Array.from({ length: 20 }, (_, index) => `fragment ${String(index)} `.repeat(6));
    for (const chunk of packChunks(texts)) {
      const size = chunk.join('\n\n').length;
      expect(size).toBeLessThanOrEqual(CHUNK_CHARS);
    }
    expect(packChunks(texts).flat()).toHaveLength(texts.length);
  });

  it('garde un fragment trop long seul dans son lot', () => {
    const huge = 'x'.repeat(CHUNK_CHARS + 500);
    const chunks = packChunks(['a', huge, 'b']);
    expect(chunks.some((chunk) => chunk.length === 1 && chunk[0] === huge)).toBe(true);
  });
});

describe('translateTexts', () => {
  it('redécoupe la réponse quand le nombre de segments correspond', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(['un\n\ndeux\n\ntrois'])));
    const out = await translateTexts(['one', 'two', 'three'], 'en');
    expect(out).toEqual(['un', 'deux', 'trois']);
  });

  it('retombe fragment par fragment si le découpage échoue', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const query = decodeURIComponent(url.split('&q=')[1] ?? '');
      if (query.includes('\n\n')) return jsonResponse(['texte fusionné sans séparateur']);
      return jsonResponse([`[${query}]`]);
    });
    vi.stubGlobal('fetch', fetchMock);
    const out = await translateTexts(['alpha', 'beta'], 'en');
    expect(out).toEqual(['[alpha]', '[beta]']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('signale un blocage quand la réponse n’est pas du JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>captcha</html>', { status: 200 })));
    await expect(translateTexts(['alpha'], 'en')).rejects.toBeInstanceOf(TranslationBlocked);
  });
});

describe('translateProgressively', () => {
  it('traduit dans l’ordre de priorité et signale la progression', async () => {
    const order: string[] = [];
    const state = await translateProgressively(['a', 'b', 'c'], 'en', {
      priority: [2],
      translate: async (texts) => {
        order.push(...texts);
        return texts.map((text) => text.toUpperCase());
      },
    });
    expect(order).toEqual(['c', 'a', 'b']);
    expect(state.complete).toBe(true);
    expect(state.progress).toEqual({ done: 3, total: 3 });
    expect(state.results).toEqual(['A', 'B', 'C']);
  });

  it('s’arrête après le nombre d’échecs autorisé', async () => {
    let calls = 0;
    const texts = Array.from({ length: 8 }, () => 'x'.repeat(600));
    const state = await translateProgressively(texts, 'en', {
      maxFailures: 3,
      concurrency: 1,
      translate: async () => {
        calls += 1;
        throw new Error('réseau');
      },
    });
    expect(state.blocked).toBe(true);
    expect(state.complete).toBe(false);
    expect(calls).toBe(3);
  });

  it('s’arrête net sur un blocage explicite', async () => {
    const state = await translateProgressively(['a', 'b'], 'en', {
      translate: async () => { throw new TranslationBlocked(); },
    });
    expect(state.blocked).toBe(true);
  });

  it('traduit plusieurs lots en parallèle sans changer l’ordre', async () => {
    const texts = Array.from({ length: 9 }, (_, index) => `texte ${String(index)} `.repeat(30));
    let active = 0;
    let peak = 0;
    const state = await translateProgressively(texts, 'en', {
      concurrency: 3,
      translate: async (batch) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        active -= 1;
        return batch.map((text) => text.toUpperCase());
      },
    });
    expect(peak).toBeGreaterThan(1);
    expect(state.complete).toBe(true);
    expect(state.results[0]).toBe((texts[0] ?? '').toUpperCase());
    expect(state.results[8]).toBe((texts[8] ?? '').toUpperCase());
  });

  it('n’appelle rien quand la liste est vide', async () => {
    const translate = vi.fn(async (texts: string[]) => texts);
    const state = await translateProgressively([], 'en', { translate });
    expect(translate).not.toHaveBeenCalled();
    expect(state.complete).toBe(true);
  });
});
