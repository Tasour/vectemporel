/**
 * Route constants for the application.
 * These mirror the existing frontend routes for migration compatibility.
 */
export const ROUTES = {
  HOME: '/',
  CONFIGURATION: '/configuration',
  DISCOVER: '/discover',
  LOGIN: '/login',
  ARTICLE: '/article',
  PARCOURS_INDEX: '/parcours',
  PARCOURS: '/parcours/:slug',
  PARCOURS_MODULE: '/parcours/:slug/:moduleId',
  PARCOURS_BLOCK: '/parcours/:slug/:moduleId/:blockId',
  WIKI: '/wiki/:lang/:title',
} as const;

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES];
