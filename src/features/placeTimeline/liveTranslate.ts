/**
 * Traduction à l'écran, dans le navigateur de l'utilisateur.
 *
 * Endpoint public `translate_a/single` (client `gtx`), langue détectée
 * automatiquement, réponse structurée (`dj=1`). Les textes sont groupés en
 * lots pour limiter le nombre de requêtes ; si le découpage de la réponse ne
 * correspond pas, on retombe sur une traduction fragment par fragment.
 */

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

/** Longueur maximale d'un lot (le cyrillique triplant en URL, on reste bas). */
export const CHUNK_CHARS = 1_800;

/** Séparateur de segments : deux sauts de ligne, que le traducteur conserve. */
const SEP = '\n\n';

export interface TranslationProgress {
  done: number;
  total: number;
}

export type TranslateFn = (texts: string[], lang: string, signal?: AbortSignal) => Promise<string[]>;

export class TranslationBlocked extends Error {
  constructor(message = 'traduction indisponible') {
    super(message);
    this.name = 'TranslationBlocked';
  }
}

async function request(text: string, lang: string, signal?: AbortSignal): Promise<string> {
  const source = lang && lang !== 'auto' ? lang : 'auto';
  const url = `${ENDPOINT}?client=gtx&sl=${source}&tl=fr&dt=t&dj=1&q=${encodeURIComponent(text)}`;
  const init: RequestInit = { headers: { Accept: 'application/json' } };
  if (signal) init.signal = signal;
  const response = await fetch(url, init);
  if (response.status === 429) throw new TranslationBlocked('quota');
  const body = await response.text();
  if (!body.trimStart().startsWith('{')) throw new TranslationBlocked('réponse inattendue');
  if (!response.ok) throw new TranslationBlocked(`HTTP ${String(response.status)}`);
  const payload = JSON.parse(body) as { sentences?: { trans?: string }[] };
  return (payload.sentences ?? []).map((sentence) => sentence.trans ?? '').join('').trim();
}

/** Découpe une liste de textes en lots respectant CHUNK_CHARS. */
export function packChunks(texts: string[], max = CHUNK_CHARS): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const text of texts) {
    if (text.length > max) {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
        size = 0;
      }
      chunks.push([text]);
      continue;
    }
    if (size + text.length + SEP.length > max && current.length > 0) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(text);
    size += text.length + SEP.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Traduit une liste de fragments. Un lot = une requête (fragments joints par
 * une ligne vide) ; si la réponse ne se redécoupe pas exactement, on refait le
 * lot fragment par fragment.
 */
export const translateTexts: TranslateFn = async (texts, lang, signal) => {
  const out: string[] = [];
  for (const chunk of packChunks(texts)) {
    if (chunk.length === 1) {
      out.push(await request(chunk[0] ?? '', lang, signal));
      continue;
    }
    const joined = chunk.join(SEP);
    const translated = await request(joined, lang, signal);
    const parts = translated.split(/\n{2,}/).map((part) => part.trim()).filter((part) => part.length > 0);
    if (parts.length === chunk.length) {
      out.push(...parts);
      continue;
    }
    for (const text of chunk) {
      out.push(await request(text, lang, signal));
    }
  }
  return out;
};

export interface LiveTranslationState {
  /** Texte traduit par index de fragment, `null` si pas encore fait. */
  results: (string | null)[];
  complete: boolean;
  blocked: boolean;
  progress: TranslationProgress;
}

/**
 * Traduit progressivement : les fragments visibles d'abord, le reste ensuite.
 * `onUpdate` est appelé après chaque lot.
 */
export async function translateProgressively(
  texts: string[],
  lang: string,
  options: {
    signal?: AbortSignal;
    priority?: number[];
    onUpdate?: (state: LiveTranslationState) => void;
    translate?: TranslateFn;
    maxFailures?: number;
    /** Lots traduits en parallèle : la latence réseau domine. */
    concurrency?: number;
  } = {},
): Promise<LiveTranslationState> {
  const translate = options.translate ?? translateTexts;
  const results = texts.map<string | null>(() => null);
  const order = [
    ...(options.priority ?? []),
    ...texts.map((_, index) => index),
  ].filter((index, position, list) => list.indexOf(index) === position);

  // Les lots sont découpés une fois, dans l'ordre de priorité : plusieurs
  // requêtes peuvent ensuite partir ensemble sans changer l'ordre d'affichage.
  const batches: number[][] = [];
  let current: number[] = [];
  let size = 0;
  for (const index of order) {
    const text = texts[index] ?? '';
    if (current.length > 0 && size + text.length > CHUNK_CHARS) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(index);
    size += text.length + SEP.length;
  }
  if (current.length > 0) batches.push(current);

  const state = {
    blocked: false,
    progress: { done: 0, total: texts.length },
  };
  const maxFailures = options.maxFailures ?? 3;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, batches.length || 1));

  let cursor = 0;
  let failures = 0;

  const publish = (): void => {
    state.progress = { done: results.filter((value) => value !== null).length, total: texts.length };
    options.onUpdate?.({
      results: [...results],
      complete: false,
      blocked: state.blocked,
      progress: state.progress,
    });
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      if (options.signal?.aborted || state.blocked) return;
      const position = cursor;
      cursor += 1;
      const batch = batches[position];
      if (!batch) return;
      try {
        const translated = await translate(batch.map((index) => texts[index] ?? ''), lang, options.signal);
        batch.forEach((index, slot) => {
          results[index] = translated[slot] ?? null;
        });
        failures = 0;
        publish();
      } catch (error) {
        failures += 1;
        if (error instanceof TranslationBlocked || failures >= maxFailures) {
          state.blocked = true;
          publish();
          return;
        }
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, async () => worker()));

  const final: LiveTranslationState = {
    results: [...results],
    complete: results.every((value) => value !== null),
    blocked: state.blocked,
    progress: state.progress,
  };
  options.onUpdate?.({ ...final });
  return final;
}
