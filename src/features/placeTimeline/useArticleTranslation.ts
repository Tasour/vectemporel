/**
 * Traduction d'un article à l'écran, avec cache hors ligne.
 *
 * Le HTML est déjà rendu ; on parcourt ses nœuds de texte, on sert ce que le
 * cache connaît, puis on traduit le reste progressivement (visible d'abord).
 * Un article entièrement traduit est enregistré : la prochaine ouverture est
 * instantanée et fonctionne sans réseau.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { translateProgressively, type LiveTranslationState } from './liveTranslate';
import {
  hashText,
  readArticle,
  readDict,
  writeArticle,
  writeDict,
} from './translationCache';
import { getCorpusVersion, loadResearchManifest } from './researchPack';

export type TranslationStatus = 'off' | 'idle' | 'working' | 'done' | 'blocked' | 'unavailable';

export interface ArticleTranslation {
  status: TranslationStatus;
  progress: { done: number; total: number };
  /** Affiche l'original plutôt que la traduction. */
  showSource: boolean;
  toggleSource: () => void;
  retry: () => void;
}

interface Segment {
  node: Text;
  original: string;
  index: number;
}

const SKIP_PARENTS = new Set(['CODE', 'PRE', 'SCRIPT', 'STYLE', 'SUP']);

/** Vrai si chaque fragment a reçu une traduction non vide. */
function allTranslated(values: (string | null)[]): boolean {
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) return false;
  }
  return true;
}

function collectSegments(root: HTMLElement): Segment[] {
  const segments: Segment[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node.nodeValue ?? '';
    const trimmed = text.trim();
    const parent = node.parentElement;
    if (trimmed.length >= 3 && parent && !SKIP_PARENTS.has(parent.tagName)) {
      segments.push({ node: node as Text, original: text, index: segments.length });
    }
    node = walker.nextNode();
  }
  return segments;
}

/** Indices des fragments visibles à l'écran : traduits en premier. */
function visibleIndices(segments: Segment[]): number[] {
  const viewport = window.innerHeight;
  const visible: number[] = [];
  for (const segment of segments) {
    const rect = segment.node.parentElement?.getBoundingClientRect();
    if (rect && rect.bottom > 0 && rect.top < viewport * 1.2) visible.push(segment.index);
  }
  return visible;
}

export interface UseArticleTranslationOptions {
  container: HTMLElement | null;
  html: string;
  lang: string;
  slug: string;
  version: number;
  /** Traduit seulement si l'article n'est pas déjà en français. */
  enabled: boolean;
}

export function useArticleTranslation({
  container,
  html,
  lang,
  slug,
  version,
  enabled,
}: UseArticleTranslationOptions): ArticleTranslation {
  const [status, setStatus] = useState<TranslationStatus>(enabled ? 'idle' : 'off');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [showSource, setShowSource] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const segmentsRef = useRef<Segment[]>([]);
  const translationsRef = useRef<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const applyAll = useCallback((showOriginal: boolean) => {
    for (const segment of segmentsRef.current) {
      const translated = translationsRef.current[segment.index];
      if (showOriginal || translated === undefined) {
        if (segment.node.nodeValue !== segment.original) segment.node.nodeValue = segment.original;
        continue;
      }
      // Le traducteur renvoie un texte sans espaces de bord : on restitue
      // ceux du fragment d'origine, sinon les mots des liens se collent.
      const leading = /^\s*/.exec(segment.original)?.[0] ?? '';
      const trailing = /\s*$/.exec(segment.original)?.[0] ?? '';
      const value = `${leading}${translated.trim()}${trailing}`;
      if (segment.node.nodeValue !== value) segment.node.nodeValue = value;
    }
  }, []);

  useEffect(() => {
    if (!container || !enabled) {
      abortRef.current?.abort();
      abortRef.current = null;
      return undefined;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    // Passe par une fonction : sinon l'analyse de flux considère `aborted`
    // comme définitivement faux (il ne voit pas l'abandon dans le nettoyage).
    const wasAborted = (): boolean => controller.signal.aborted;
    const segments = collectSegments(container);
    segmentsRef.current = segments;
    translationsRef.current = [];

    if (segments.length === 0) return () => { controller.abort(); };

    const sourceHash = hashText(html);

    const run = async (): Promise<void> => {
      setStatus('working');
      setProgress({ done: 0, total: segments.length });

      // La version du corpus vient du manifeste : sans elle, le cache serait
      // écrit puis relu sous deux clés différentes.
      const fromCacheVersion = getCorpusVersion();
      const manifestVersion = fromCacheVersion > 0 ? fromCacheVersion : ((await loadResearchManifest())?.version ?? 0);
      const loaded = manifestVersion;
      const corpusVersion = loaded > 0 ? loaded : version;

      // 1. Mémoire longue : article complet déjà traduit.
      const cached = await readArticle(slug, corpusVersion, sourceHash);
      if (wasAborted()) return;
      if (cached) {
        cached.texts.forEach((text, index) => {
          if (segments[index]) translationsRef.current[index] = text;
        });
        applyAll(false);
        setProgress({ done: segments.length, total: segments.length });
        setStatus('done');
        return;
      }

      // 2. Dictionnaire partagé pour les chaînes courtes déjà vues.
      const dict = await readDict(
        segments.map((segment) => `${String(segment.original.length)}:${hashText(segment.original)}`),
      );
      for (const segment of segments) {
        const hit = dict.get(`${String(segment.original.length)}:${hashText(segment.original)}`);
        if (hit !== undefined) translationsRef.current[segment.index] = hit;
      }
      if (translationsRef.current.length > 0) applyAll(false);

      // 3. Le reste, par ordre de visibilité.
      const missing = segments.filter((segment) => translationsRef.current[segment.index] === undefined);
      const visible = visibleIndices(missing);
      const priority = visible.map((position) => missing[position]?.index).filter((index): index is number => index !== undefined);

      const onUpdate = (state: LiveTranslationState): void => {
        if (wasAborted()) return;
        for (const segment of missing) {
          const value = state.results[segment.index];
          if (value !== null && value !== undefined) translationsRef.current[segment.index] = value;
        }
        applyAll(false);
        setProgress({ done: state.progress.done, total: state.progress.total });
        if (state.blocked) setStatus('blocked');
      };

      const final = await translateProgressively(
        missing.map((segment) => segment.original),
        lang,
        {
          signal: controller.signal,
          priority,
          onUpdate,
        },
      );
      if (wasAborted()) return;

      if (allTranslated(final.results)) {
        const texts: string[] = segments.map((segment) => translationsRef.current[segment.index] ?? segment.original);
        await writeArticle({ slug, version: corpusVersion, lang, sourceHash, texts, complete: true });
        await writeDict(segments.map((segment, position) => ({
          source: segment.original,
          translated: texts[position] ?? segment.original,
        })));
        setStatus('done');
        setProgress({ done: segments.length, total: segments.length });
      } else if (final.blocked) {
        setStatus('blocked');
      } else {
        setStatus('unavailable');
      }
    };

    void run();
    return () => {
      controller.abort();
      abortRef.current = null;
    };
  }, [container, html, lang, slug, version, enabled, attempt, applyAll]);

  // Bascule original / traduit.
  useEffect(() => {
    applyAll(showSource);
  }, [showSource, applyAll, status]);

  const toggleSource = useCallback(() => { setShowSource((value) => !value); }, []);
  const retry = useCallback(() => { setAttempt((value) => value + 1); }, []);

  return { status, progress, showSource, toggleSource, retry };
}
