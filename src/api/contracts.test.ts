/**
 * Contrats de l'API : les formes que le front attend et les messages d'erreur.
 *
 * Une réponse serveur qui dérive ou un message d'erreur brut améliorent
 * rarement l'expérience : ces tests figent ce que l'utilisateur voit.
 */
import { describe, expect, it } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import type { Marker } from './types';
import { getApiErrorMessage } from './errors';
import { ENDPOINTS, MARKERS } from './endpoints';

function marker(overrides: Partial<Marker> = {}): Marker {
  return { _id: 'a', name: 'Alpha', coo: [2.35, 48.85], year: 1000, type: 'p', ...overrides };
}

function axiosErrorWith(status: number, data: unknown): AxiosError {
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    statusText: String(status),
    data,
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

describe('forme d’un marqueur', () => {
  it('porte un identifiant non vide et une année numérique', () => {
    const value = marker();
    expect(value._id.length).toBeGreaterThan(0);
    expect(Number.isFinite(value.year)).toBe(true);
  });

  it('accepte une année négative (Antiquité)', () => {
    expect(marker({ year: -52 }).year).toBe(-52);
  });

  it('accepte une fin de vie et une seconde position', () => {
    const value = marker({ end: 1100, coo2: [3, 45] });
    expect(value.end).toBe(1100);
    expect(value.coo2).toEqual([3, 45]);
  });

  it('tolère une position absente quand la fiche n’est pas localisée', () => {
    expect(Number.isNaN(marker({ coo: [Number.NaN, Number.NaN] }).coo[0])).toBe(true);
  });
});

describe('endpoints', () => {
  it('compose l’URL des marqueurs par année', () => {
    const byYear = MARKERS.GET_BY_YEAR;
    expect(typeof byYear).toBe('function');
    expect(byYear(1200)).toContain('1200');
  });

  it('compose l’URL d’un marqueur par identifiant', () => {
    expect(MARKERS.GET('abc')).toBe('/markers/abc');
  });

  it('expose un endpoint de santé et de version', () => {
    expect(JSON.stringify(ENDPOINTS)).toMatch(/health/iu);
    expect(JSON.stringify(ENDPOINTS)).toMatch(/version/iu);
  });
});

describe('getApiErrorMessage', () => {
  it('préfère le message du serveur', () => {
    expect(getApiErrorMessage(axiosErrorWith(400, { message: 'Champ invalide' }), 'Erreur')).toBe('Champ invalide');
  });

  it('accepte le champ error du serveur', () => {
    expect(getApiErrorMessage(axiosErrorWith(409, { error: 'Conflit' }), 'Erreur')).toBe('Conflit');
  });

  it('accepte une chaîne courte', () => {
    expect(getApiErrorMessage(axiosErrorWith(500, 'Serveur indisponible'), 'Erreur')).toBe('Serveur indisponible');
  });

  it('ignore une chaîne trop longue pour être un message', () => {
    const long = 'x'.repeat(400);
    expect(getApiErrorMessage(axiosErrorWith(500, long), 'Erreur')).toBe('Request failed');
  });

  it('signale une coupure réseau', () => {
    const error = new AxiosError('Network Error', 'ERR_NETWORK');
    expect(getApiErrorMessage(error, 'Erreur')).toMatch(/network/iu);
  });

  it('retombe sur le message de l’erreur puis sur le défaut', () => {
    expect(getApiErrorMessage(new Error('Boom'), 'Erreur')).toBe('Boom');
    expect(getApiErrorMessage({}, 'Erreur')).toBe('Erreur');
    expect(getApiErrorMessage(null, 'Erreur')).toBe('Erreur');
  });
});
