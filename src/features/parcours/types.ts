/**
 * Modèle d'un parcours pédagogique.
 *
 * Un parcours n'invente pas de contenu : il **ordonne** des pages Wikipédia et
 * les rattache au temps et à l'espace. Chaque bloc de lecture porte donc
 * - une page (`page`), résolue au build dans la langue la plus riche ;
 * - un ancrage (`focus`) : année, lieu, entité — c'est lui qui pilote le globe ;
 * - un quizz (`quiz`) : dix questions à quatre choix, avec leur phrase-preuve.
 */

/** Dimension de couleur de la carte à laquelle se rattache un ancrage. */
export type FocusDimension = 'ruler' | 'culture' | 'religion' | 'religionGeneral';

/** Point du globe et entité à cadrer quand on ouvre le bloc. */
export interface ParcoursFocus {
  /** Année historique du bloc (négative avant notre ère). */
  year?: number;
  /** Coordonnées [longitude, latitude]. */
  place?: [number, number];
  /** Entité à mettre en évidence sur la carte. */
  entity?: { dimension: FocusDimension; id: string };
}

/** Une question à quatre choix, toujours adossée à une phrase de l'article. */
export interface QuizQuestion {
  /** Énoncé, terminé par un point d'interrogation. */
  question: string;
  /** Les quatre options, dans leur ordre d'origine (mélangées à l'affichage). */
  options: [string, string, string, string];
  /** Index (0–3) de la bonne réponse dans `options`. */
  answer: 0 | 1 | 2 | 3;
  /** Phrase de l'article qui prouve la réponse. */
  evidence: string;
  /** Nature du fait interrogé : sert à l'audit, pas à l'affichage. */
  kind: 'date' | 'person' | 'place' | 'concept' | 'process' | 'number' | 'event';
  /**
   * Explication de chaque option, indexée par le texte exact de l'option.
   * La clé est le texte (et non l'index) pour survivre au mélange aléatoire.
   * Les mauvaises réponses deviennent ainsi du savoir, pas des pièges.
   */
  why?: Record<string, string>;
  /**
   * Figure emblématique du bloc : au moins une question en porte une. C'est
   * elle qu'on retient pour rattacher la période à un visage.
   */
  figure?: { name: string; role: string };
}

/** Quizz d'un bloc : dix questions validées, ou rien du tout. */
export interface Quiz {
  questions: QuizQuestion[];
  /** Empreinte de la version du générateur, pour invalider proprement. */
  version: number;
}

/** Un bloc = une page Wikipédia à lire + son quizz. */
export interface ParcoursBlock {
  /** Identifiant stable, unique dans le parcours. */
  id: string;
  /** Titre de la page, dans la langue de la source. */
  title: string;
  /** Langue de la page retenue. */
  lang: string;
  /** Durée de lecture estimée, en minutes. */
  minutes: number;
  /** Ce que l'apprenant doit savoir après lecture. */
  objective: string;
  focus?: ParcoursFocus;
  /** Quizz embarqué (rare : les quizz sont servis à part). */
  quiz?: Quiz;
  /** Un quizz existe-t-il pour ce bloc ? */
  hasQuiz?: boolean;
  /** Nom du fichier de quizz, chargé seulement à l'ouverture du bloc. */
  quizFile?: string;
  /** Nombre de questions du quizz (5 ou 10), pour le seuil de validation. */
  quizLength?: number;
}

/** Un axe regroupe les blocs d'une même question historique. */
export interface ParcoursAxis {
  id: string;
  title: string;
  blocks: ParcoursBlock[];
}

/** Un chapitre regroupe plusieurs axes. */
export interface ParcoursChapter {
  id: string;
  title: string;
  axes: ParcoursAxis[];
}

/** Un module (une période) est l'unité de progression. */
export interface ParcoursModule {
  id: string;
  title: string;
  /** Bornes indicatives de la période, pour la frise. */
  from: number;
  to: number;
  chapters: ParcoursChapter[];
}

export interface Parcours {
  /** Identifiant d'URL (`/parcours/france`). */
  slug: string;
  title: string;
  subtitle: string;
  /** Version de contenu : invalide les caches et la progression incompatible. */
  version: number;
  modules: ParcoursModule[];
}

/** Parcours aplati : les blocs avec leur chemin, pour les compteurs et les verrous. */
export interface BlockRef {
  moduleId: string;
  chapterId: string;
  axisId: string;
  block: ParcoursBlock;
  /** Position du bloc dans son axe (0-based). */
  index: number;
}

export interface ParcoursStats {
  modules: number;
  chapters: number;
  axes: number;
  blocks: number;
  /** Blocs réellement jouables (avec un quizz complet). */
  playable: number;
  /** Somme des durées de lecture, en minutes. */
  minutes: number;
  /** Blocs sans quizz : ils ne sont pas débloquables, et c'est dit. */
  withoutQuiz: string[];
}

/** Parcourt l'arbre et rend tous les blocs avec leur chemin. */
export function flattenBlocks(parcours: Parcours): BlockRef[] {
  const out: BlockRef[] = [];
  for (const module of parcours.modules) {
    for (const chapter of module.chapters) {
      for (const axis of chapter.axes) {
        axis.blocks.forEach((block, index) => {
          out.push({
            moduleId: module.id,
            chapterId: chapter.id,
            axisId: axis.id,
            block,
            index,
          });
        });
      }
    }
  }
  return out;
}

/** Compteurs du parcours, calculés — jamais saisis à la main. */
export function parcoursStats(parcours: Parcours): ParcoursStats {
  const refs = flattenBlocks(parcours);
  const withoutQuiz = refs.filter((ref) => !isPlayable(ref.block)).map((ref) => ref.block.id);
  return {
    modules: parcours.modules.length,
    chapters: parcours.modules.reduce((sum, m) => sum + m.chapters.length, 0),
    axes: parcours.modules.reduce(
      (sum, m) => sum + m.chapters.reduce((s, c) => s + c.axes.length, 0),
      0,
    ),
    blocks: refs.length,
    playable: refs.length - withoutQuiz.length,
    minutes: refs.reduce((sum, ref) => sum + ref.block.minutes, 0),
    withoutQuiz,
  };
}

/** Un quizz est complet quand il porte exactement dix questions valides. */
/** Le bloc est-il jouable (quizz embarqué ou disponible à la demande) ? */
export function isPlayable(block: ParcoursBlock): boolean {
  return block.hasQuiz === true || isQuizComplete(block.quiz);
}

/**
 * Seuil de validation : 80 % des questions, arrondi au-dessus.
 * Un quizz de 10 questions demande 8/10, un quizz court de 5 en demande 4/5.
 */
export function passScoreFor(questions: number): number {
  return Math.max(1, Math.ceil(questions * 0.8));
}

/** Seuil d'un bloc, d'après son manifeste. */
export function blockPassScore(block: ParcoursBlock): number {
  return passScoreFor(block.quizLength ?? 10);
}

export function isQuizComplete(quiz: Quiz | undefined): quiz is Quiz {
  if (quiz?.questions.length !== 10) return false;
  return quiz.questions.every((q) => (
    typeof q.question === 'string'
    && q.question.trim().length > 8
    && new Set(q.options.map((o) => o.trim().toLowerCase())).size === 4
    && q.answer >= 0
    && q.answer <= 3
    && typeof q.evidence === 'string'
    && q.evidence.trim().length > 0
  ));
}

/** Erreurs bloquantes d'un parcours : identifiants dupliqués, quizz incohérents. */
export function validateParcours(parcours: Parcours): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const ids = new Set<string>();

  const checkId = (id: string, where: string): void => {
    if (!id || !/^[a-z0-9-]+$/.test(id)) problems.push(`${where} : identifiant invalide « ${id} »`);
    if (ids.has(id)) problems.push(`${where} : identifiant dupliqué « ${id} »`);
    ids.add(id);
  };

  if (!parcours.slug || !/^[a-z0-9-]+$/.test(parcours.slug)) {
    problems.push(`slug invalide « ${parcours.slug} »`);
  }
  if (!Number.isInteger(parcours.version) || parcours.version < 1) {
    problems.push('version absente ou invalide');
  }

  for (const module of parcours.modules) {
    checkId(module.id, 'module');
    if (module.chapters.length === 0) problems.push(`module ${module.id} : aucun chapitre`);
    if (module.from > module.to) problems.push(`module ${module.id} : bornes inversées`);

    for (const chapter of module.chapters) {
      checkId(chapter.id, 'chapitre');
      if (chapter.axes.length === 0) problems.push(`chapitre ${chapter.id} : aucun axe`);

      for (const axis of chapter.axes) {
        checkId(axis.id, 'axe');
        if (axis.blocks.length === 0) problems.push(`axe ${axis.id} : aucun bloc`);

        for (const block of axis.blocks) {
          if (seen.has(block.id)) problems.push(`bloc dupliqué « ${block.id} »`);
          seen.add(block.id);
          if (!block.title.trim()) problems.push(`bloc ${block.id} : page sans titre`);
          if (!block.lang.trim()) problems.push(`bloc ${block.id} : langue absente`);
          if (!(block.minutes > 0)) problems.push(`bloc ${block.id} : durée invalide`);
          if (block.quiz && !isQuizComplete(block.quiz)) {
            problems.push(`bloc ${block.id} : quizz incomplet`);
          }
        }
      }
    }
  }

  return problems;
}

/** Figure emblématique, telle qu'affichée au niveau du parcours. */
export interface ParcoursFigure {
  name: string;
  role: string;
  /** Page Wikipédia de la personne, résolue au build. */
  wiki?: { lang: string; title: string } | null;
  blockId: string;
  blockTitle: string;
  moduleId: string;
  moduleTitle: string;
}

/** Une œuvre recommandée (film, série ou livre) pour une période. */
export interface FurtherWork {
  titre: string;
  annee: number | null;
  realisateur?: string | null;
  auteur?: string | null;
  pays?: string | null;
  type?: string;
  score: number | null;
  scores?: Record<string, number | null>;
  publicDetail?: { note: number; votes: number | null; url: string; source: string } | null;
  exactitude?: { citation: string; url: string } | null;
  traductionFr?: string | null;
  editions?: number | null;
  /** Page Wikipédia de l'œuvre, si elle existe. */
  wiki?: { lang: string; title: string } | null;
  /** Fiche Open Library (livres). */
  url?: string | null;
  /** Entité Wikidata (films). */
  wikidata?: string | null;
  sources?: { champ: string; url: string }[];
}

export interface FurtherModule {
  moduleId: string;
  module: string;
  periode: [number, number];
  releve: string;
  films: FurtherWork[];
  livres: FurtherWork[];
  methode: string;
}
