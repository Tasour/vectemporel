# Parcours — cours d'histoire, adossés à Wikipédia

Un **parcours** est un cours linéaire construit sur des articles Wikipédia, avec
deux choses que Wikipédia ne donne pas : la **continuité** (on ne saute plus
d'article en article) et la **mesure de complétion** (on sait ce qui reste).

## Structure

```
Parcours          « Histoire de France »
└── Module        une période, achetée une fois (60 É)
    └── Chapitre  un thème large (« Les Valois »)
        └── Axe   une question historique (« La guerre de Cent Ans »)
            └── Bloc  1 article + 1 quizz de 10 questions
```

Le fichier source est `content/parcours/<slug>.json`. Il ne contient **pas** de
texte d'auteur : des titres d'articles, une durée, un objectif et un ancrage
temporel/géographique.

## Complétion

Un bloc est validé quand son quizz est réussi à **8/10 minimum**. Le score
retenu est le meilleur ; les tentatives sont illimitées et gratuites.

Chaque niveau affiche son avancement : parcours, module, chapitre, axe. Les
blocs sans quizz ne sont **pas** jouables et ne comptent pas dans la
progression — ils sont listés dans le manifeste.

## Économie

| Poste | Coût | Récompense |
|---|---:|---:|
| Dotation initiale | — | **250 É** |
| Module | 60 É | 45 É à la fin |
| Bloc | 4 É | **5 É** |
| Axe complet | — | 6 É |
| Chapitre complet | — | 14 É |
| Sans-faute (10/10) | — | 2 É (une fois) |
| Série de 3 blocs validés | — | 5 É (une fois par série) |

Règle d'or : **un bloc validé rapporte plus qu'il n'a coûté**, donc le solde
croît le long de la progression. Trois garde-fous empêchent le blocage :

1. un paiement par bloc, tentatives illimitées gratuites ;
2. au plus deux blocs ouverts non validés ;
3. séquence imposée : dans un axe, chaque bloc attend le précédent, et un axe
   attend 70 % de l'axe précédent du chapitre.

Ces règles sont testées (`economy.test.ts`) et la garantie de solde positif est
calculée par `worstCaseBalance`.

## Génération des quizz

`scripts/build-quiz.mjs` interroge l'API Wikipédia (français) et produit dix
questions par bloc. Aucune question n'est inventée :

- **date** : la phrase contient une année unique, l'énoncé la masque, les
  distracteurs sont d'autres années du même article ;
- **nom** : la phrase contient un lien wiki, l'énoncé masque ce nom, les
  distracteurs sont d'autres entités du même article ;
- **lieu** : tiré de l'infobox, distracteurs pris dans les autres blocs.

Filtre bloquant par question : la réponse est dans la phrase-preuve, aucun
distracteur n'y figure, quatre options distinctes, énoncé ≤ 150 caractères.
Un bloc qui ne produit pas dix questions n'a **pas** de quizz : il est signalé
dans le manifeste, jamais complété au hasard.

## Assemblage et publication

```
node scripts/build-quiz.mjs content/parcours/france.json      # quizz (réseau)
node scripts/build-parcours.mjs content/parcours/france.json  # manifeste publié
```

`build-parcours.mjs` refuse d'écrire un parcours incohérent (identifiants
dupliqués, quizz mal formé) et écrit `public/parcours/<slug>/index.json`.

## Défenses de l'économie

- **Un bloc non payé ne peut pas être joué** : `submitAttempt` refuse et
  n'écrit rien, même si l'écran du bloc est atteint autrement ;
- **« Bloc suivant » repasse par la confirmation d'achat** : il n'existe aucun
  chemin qui ouvre gratuitement le bloc d'après ;
- **les blocs sans quizz ne comptent pas** dans les dénominateurs : un module
  reste terminable, et sa récompense atteignable. Ils restent lisibles, sans
  achat ni progression.

## Hors ligne

Le déploiement précache `parcours/<slug>/index.json` et tous les quizz : la
page de cours s'ouvre sans réseau, comme le reste de l'application.

## Ce qui n'est pas fait

- **Le globe embarqué à côté du lecteur** : le module affiche un lien « Voir sur
  la carte » qui ouvre l'atlas à l'année et au lieu du bloc. L'encart de carte
  synchrone en deux colonnes reste à construire.
- **Questions générées par un modèle** : non utilisées. La qualité des énoncés
  est celle d'un générateur à règles ; une passe de reformulation améliorerait
  la formulation sans changer la véracité, déjà garantie par la phrase-preuve.
- **Classement et anti-triche serveur** : tout est local. Un utilisateur peut
  modifier son solde ; les plafonds de récompense limitent l'intérêt de le faire.
