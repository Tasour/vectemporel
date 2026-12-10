/**
 * Favoris locaux : validation, dédoublonnage, plafond, persistance.
 *
 * Ces données vivent dans localStorage : tout ce qui y entre peut être corrompu
 * (ancienne version, édition manuelle). Le store doit rester debout.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { collectionKey, sanitizeEntries, useCollectionsStore } from './collectionsStore';
import type { CollectionEntry } from '@/features/library/types';

function entry(overrides: Partial<CollectionEntry> = {}): CollectionEntry {
  const key = overrides.key ?? 'article:a';
  return {
    key,
    id: 'a',
    kind: 'article',
    title: 'Titre',
    subtitle: 'Sous-titre',
    continent: 'Europe',
    epoch: 'Moyen Âge',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('collectionKey', () => {
  it('préfixe par le type', () => {
    expect(collectionKey('article', 'x')).toBe('article:x');
    expect(collectionKey('province', 'y')).toBe('province:y');
  });
});

describe('sanitizeEntries', () => {
  it('ignore ce qui n’est pas un tableau', () => {
    expect(sanitizeEntries(null)).toEqual([]);
    expect(sanitizeEntries('nope')).toEqual([]);
  });

  it('écarte les entrées incomplètes', () => {
    expect(sanitizeEntries([{ key: 'a' }, entry()])).toHaveLength(1);
    expect(sanitizeEntries([entry({ kind: 'inconnu' as CollectionEntry['kind'] })])).toEqual([]);
  });

  it('dédoublonne par clé en gardant la première', () => {
    const result = sanitizeEntries([entry({ title: 'premier' }), entry({ title: 'second' })]);
    expect(result).toHaveLength(1);
    expect(result[0]?.title).toBe('premier');
  });

  it('plafonne à 500 entrées', () => {
    const many = Array.from({ length: 600 }, (_, index) => entry({ key: `article:${String(index)}`, id: String(index) }));
    expect(sanitizeEntries(many)).toHaveLength(500);
  });
});

describe('useCollectionsStore', () => {
  beforeEach(() => {
    useCollectionsStore.setState({ entries: [] });
  });

  it('ajoute en tête et remplace la même clé', () => {
    useCollectionsStore.getState().add(entry({ title: 'ancien' }));
    useCollectionsStore.getState().add(entry({ title: 'nouveau' }));
    const { entries } = useCollectionsStore.getState();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.title).toBe('nouveau');
  });

  it('refuse une entrée invalide', () => {
    useCollectionsStore.getState().add({ key: 'x' } as CollectionEntry);
    expect(useCollectionsStore.getState().entries).toEqual([]);
  });

  it('supprime par clé et vide tout', () => {
    useCollectionsStore.getState().add(entry());
    useCollectionsStore.getState().add(entry({ key: 'article:b', id: 'b' }));
    useCollectionsStore.getState().remove('article:a');
    expect(useCollectionsStore.getState().entries).toHaveLength(1);
    useCollectionsStore.getState().clear();
    expect(useCollectionsStore.getState().entries).toEqual([]);
  });
});
