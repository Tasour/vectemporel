# Parcours — cours d'histoire, adossés à Wikipédia

Cinq parcours sont publiés : France, Cambodge, Viêt Nam, Laos, Thaïlande.
`/parcours` liste les pays ; `/parcours/<slug>` ouvre l'un d'eux. La liste est
lue depuis `public/parcours/index.json`, produit par
`scripts/build-parcours-index.mjs` à partir des parcours assemblés : ajouter un
pays ne demande aucune modification du code de l'interface.

Un **parcours** est un cours linéaire construit sur des articles Wikipédia, avec
deux choses que Wikipédia ne donne pas : la **continuité** (on ne saute plus
d'article en article) et la **mesure de complétion** (on sait ce qui reste).

## Structure

```
Parcours          « Histoire de France »
└── Module        une période (ouverture gratuite, comme tout le reste)
    └── Chapitre  un thème large (« Les Valois »)
        └── Axe   une question historique (« La guerre de Cent Ans »)
            └── Bloc  1 article + 1 quizz de 10 questions
```

Le fichier source est `content/parcours/<slug>.json`. Il ne contient **pas** de
texte d'auteur : des titres d'articles, une durée, un objectif et un ancrage
temporel/géographique.

## Complétion

Un bloc est validé quand son quizz est réussi à **80 % de ses questions**
(8/10, ou 4/5 pour les articles trop courts pour fournir dix faits distincts).
Le score retenu est le meilleur ; les tentatives sont illimitées et gratuites.

Chaque niveau affiche son avancement : parcours, module, chapitre, axe. Les
blocs sans quizz ne sont **pas** jouables et ne comptent pas dans la
progression — ils sont listés dans le manifeste.

## Économie

**Aucun péage.** Modules et blocs s'ouvrent gratuitement, dans l'ordre que
l'on veut ; les tentatives sont illimitées et gratuites. Les écus sont un
**score de progression**, jamais une condition d'accès.

| Poste | Récompense |
|---|---:|
| Bloc validé | **5 É** |
| Axe complet | 6 É |
| Chapitre complet | 14 É |
| Module complet | 45 É |
| Sans-faute (10/10) | 2 É (une fois par bloc) |
| Série de 3 blocs validés | 5 É (une fois par série) |

Le score démarre à zéro. La boutique ne vend que du cosmétique (thème cuivre
150 É, sceau 300 É) : elle ne débloque aucun contenu. Les bonus de niveau ne
sont versés qu'une fois (`claimed`), et une tentative ratée ne coûte rien.
Ces règles sont testées (`economy.test.ts`) ; `worstCaseBalance` vérifie que le
score ne peut que croître.

## Figures emblématiques

Un cours rattache une période à des visages : chaque bloc porte **1 à 5
questions « figure »**, avec une cible de **3**. Le nom doit figurer
littéralement dans la phrase-preuve, les quatre options sont quatre personnes du
même rôle, et chaque option est expliquée.

```
node scripts/find-figures.mjs <slug> [--only id,id]   # candidats extraits de l'article
node scripts/attach-figures.mjs <slug> [--apply]      # annote les questions existantes
node scripts/figures-report.mjs [slug...]             # couverture : 3+, 2, 1, 0
```

Le validateur refuse un bloc sans figure et plus de cinq ; l'audit et le rapport
de couverture mesurent l'écart à la cible.

## Repères & œuvres (dans le module)

Chaque **fiche de module** porte ses figures et sa sélection d'œuvres : films,
séries et livres qui traitent réellement la période. La page du parcours ne
garde que la liste des modules.

Chaque élément mène à une page réelle :

- **une personne** → sa page Wikipédia **dans l'application** (`/wiki/:lang/:titre`),
  résolue par `scripts/enrich-figures.mjs` (contrôle : catégorie de naissance) ;
  sans résolution, la carte renvoie au bloc au lieu d'inventer un lien ;
- **un film** → sa page Wikipédia dans l'app, plus `AlloCiné — note (avis)` et
  Wikidata en liens externes ;
- **un livre** → sa fiche Open Library, et sa page Wikipédia si elle existe.

### Les œuvres

- **Sélection curée** : `content/parcours/<slug>/further/<moduleId>.json`
  (`{ "films": [{ "titre": … }], "livres": [{ "titre": …, "auteur": … }] }`).
- **Enrichissement** : `node scripts/further-build.mjs <slug> [--only <moduleId>]`
  résout chaque titre sur Wikipédia, récupère sur Wikidata la date, la
  réalisation, les pays et la période représentée (`P2408`), la note spectateurs
  sur AlloCiné et une citation de véracité historique extraite de l'article ;
  pour les livres, Open Library donne auteur, année, nombre d'éditions, note et
  présence d'une édition française.
- **Pertinence** : recouvrement entre la période représentée et celle du module,
  rapporté au plus étroit des deux intervalles. C'est un **filtre** : un film sur
  la Révolution russe ne sort pas dans un module sur la Révolution française.
- **Score** : moyenne des seules composantes mesurées (pertinence, notoriété,
  note du public, note Open Library). Une note absente n'est jamais remplacée
  par zéro : elle sort du calcul et s'affiche « non mesuré ».
- **Ce qui n'existe pas n'est pas inventé** : les périodes sans production
  (Fou-nan, Lan Xang, préhistoire) affichent zéro film et leurs livres.

```
node scripts/further-build.mjs france --only valois
```

## Curation des quizz

Les quizz ne sont plus générés à l'aveugle. Un curateur (agent) lit un extrait
compact de l'article — introduction, infobox, sections utiles — et choisit
**dix faits-clés alignés sur l'objectif du bloc**, en écartant strictement
bibliographie, références, « Voir aussi », années de publication et noms
d'auteurs. Chaque question porte quatre options **toutes significatives** et
une explication par option (`why`), pour que les mauvaises réponses servent
aussi à apprendre.

Chaîne de production :

1. `node scripts/fetch-quiz-sources.mjs content/parcours/france.json` met les
   articles en cache (`.cache/parcours/`, hors dépôt) et écrit un extrait
   lisible par bloc ;
2. la curation de chaque bloc est déposée dans
   `content/parcours/france/curation-src/<id>.json` (format compact : `q`,
   `o` les quatre options, `a` l'index de la bonne, `e` la preuve, `w` les
   explications dans l'ordre des options) ;
3. `node scripts/curate.mjs --pending` vérifie chaque preuve **avant** de
   publier et écrit `content/parcours/france/curation/<id>.json`, en refusant
   toute réponse non littérale, tout leurre présent dans la preuve, toute
   preuve absente de l'article ;
4. `node scripts/validate-curation.mjs` refuse toute question non prouvée :
   preuve littérale dans l'article, bonne réponse dans la preuve, aucun leurre
   dans la preuve, pas de résidu de wikitext, pas de preuve bibliographique,
   quatre options distinctes, explication pour chacune. Un bloc n'est publié
   que si ses dix questions passent (ou ses cinq, pour les articles trop
   courts) ; sinon il est signalé dans `docs/quiz-curation-report.md` et
   l'ancien quizz reste en place.

## Assemblage et publication

```
node scripts/scaffold-sea.mjs     # trame des quatre pays → content/parcours/*.json
npm run quiz:sources              # articles → .cache/parcours (réseau, une fois)
node scripts/curation-todo.mjs <slug>   # liste de travail docs/curation-<slug>.md
node scripts/curate.mjs --parcours <slug> <id>...  # curation-src → curation vérifiée
node scripts/validate-curation.mjs content/parcours/<slug>.json  # → quizz v3
node scripts/build-parcours.mjs content/parcours/<slug>.json     # manifeste du pays
npm run quiz:index                # public/parcours/index.json (liste des pays)
```

`build-parcours.mjs` refuse d'écrire un parcours incohérent (identifiants
dupliqués, quizz mal formé) et écrit `public/parcours/<slug>/index.json`.
`build-parcours-index.mjs` agrège ces manifestes : les compteurs affichés sur
`/parcours` ne peuvent donc pas diverger du contenu réel.

## Défenses

- **Aucun verrou financier** : `canUnlockBlock` ne consulte jamais le score ;
  `submitAttempt` ouvre gratuitement un bloc non ouvert au lieu de refuser ;
- **« Bloc suivant » ouvre directement** le bloc suivant, sans passage en
  caisse ;
- **les blocs sans quizz ne comptent pas** dans les dénominateurs : un module
  reste terminable, et sa récompense atteignable. Ils restent lisibles.

## Hors ligne

Le déploiement précache `parcours/<slug>/index.json` et tous les quizz : la
page de cours s'ouvre sans réseau, comme le reste de l'application.

## Ce qui n'est pas fait

- **Le globe embarqué à côté du lecteur** : le module affiche un lien « Voir sur
  la carte » qui ouvre l'atlas à l'année et au lieu du bloc. L'encart de carte
  synchrone en deux colonnes reste à construire.
- **Questions générées par un modèle** : la curation est assistée par agents,
  puis contrôlée par le validateur. Celui-ci garantit la véracité (preuve
  littérale), pas la pertinence absolue : une relecture humaine reste utile.
- **Classement et anti-triche serveur** : tout est local. Un utilisateur peut
  modifier son score ; les plafonds de récompense limitent l'intérêt de le faire.
