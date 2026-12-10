# Traçabilité des tests — parcours

Chaque livraison de la journée a **un test qui la prouve**. Une ligne sans test
fait échouer `parcoursCoverage.test.ts` ; un fichier de test absent du tableau
aussi. C'est le garde-fou contre l'oubli.

Commande : `npm run test:parcours`.

| Livrable | Preuve | Fichier |
|---|---|---|
| Cinq parcours publiés (France 112, Cambodge 30, Laos 19, Viêt Nam 25, Thaïlande 18 blocs) | catalogue et volumes exacts | `src/features/parcours/parcoursContent.test.ts` |
| Quizz v3 : 10 questions (5 si article court), 4 options distinctes | contrat de chaque question | `src/features/parcours/parcoursContent.test.ts` |
| Preuve littérale et explication des 4 options | contrat de chaque question | `src/features/parcours/parcoursContent.test.ts` |
| Ni wikitexte ni bibliographie dans les quizz | résidus et marqueurs biblio | `src/features/parcours/parcoursContent.test.ts` |
| Plafond de 3 questions temporelles par bloc | comptage par bloc | `src/features/parcours/parcoursContent.test.ts` |
| 1 à 5 figures emblématiques par bloc, sans exception | figures par bloc | `src/features/parcours/parcoursContent.test.ts` |
| Chaque figure appuyée sur la preuve | nom littéral | `src/features/parcours/parcoursContent.test.ts` |
| Index de figures unique et relié à Wikipédia | `figures.json` | `src/features/parcours/parcoursContent.test.ts` |
| Repères et œuvres pour les 41 modules | un fichier par module | `src/features/parcours/parcoursContent.test.ts` |
| Notes réelles (AlloCiné), aucun indice inventé pour les livres | scores et liens | `src/features/parcours/parcoursContent.test.ts` |
| Validateurs de curation au vert sur les 5 parcours | exécution réelle | `src/features/parcours/parcoursValidators.test.ts` |
| Porte `check-parcours` au vert | exécution réelle | `src/features/parcours/parcoursValidators.test.ts` |
| Repères dans le module, plus sur la page du parcours | rendu des deux écrans | `src/features/parcours/parcoursUi.test.tsx` |
| Liens utiles : AlloCiné cliquable, figure vers Wikipédia ou repli bloc | liens et libellés | `src/features/parcours/parcoursUi.test.tsx` |
| Aucun péage à l'ouverture d'un bloc | ouverture à 0 écu | `src/features/parcours/parcoursUi.test.tsx` |
| Fil d'Ariane, sommaire mémorisé, barre mobile | rendu et `localStorage` | `src/features/parcours/parcoursUi.test.tsx` |
| Navigation par URL, adresse courte, correction de module | URL réelle | `src/features/parcours/parcoursRouting.test.tsx` |
| Page wiki dans l'application | rendu de l'article | `src/features/parcours/parcoursRouting.test.tsx` |
| Économie : écus = score, boutique cosmétique seule | règles unitaires | `src/features/parcours/economy.test.ts` |
| Mélange et notation des quizz | unités du moteur | `src/features/parcours/quiz.test.ts` |
| Contrats de types du parcours | unités de types | `src/features/parcours/types.test.ts` |
| Registre complet, sans test orphelin | ce fichier lui-même | `src/features/parcours/parcoursCoverage.test.ts` |
| 100 % des pages Wikipédia ouvertes existent, sans homonymie ni page vide | index vérifié des 725 cibles | `src/features/wiki/wikiTargets.test.ts` |
| Fond du lecteur Wikipédia (canevas sombre, page qui grandit) | rendu + règles CSS | `src/features/wiki/WikiPage.test.tsx` |

## Preuves visuelles

Les captures ne sont pas versionnées ; elles sont refaites à chaque livraison
avec `scripts/smoke-parcours.mjs` (Playwright) en 390 × 844 et 1658 × 1150.
