# Brief de curation des quizz — parcours d'Asie du Sud-Est

Ce document est la consigne unique pour rédiger les quizz des parcours
`cambodge`, `vietnam`, `laos` et `thailande`. Il ne remplace pas le validateur :
c'est `scripts/curate.mjs` puis `scripts/validate-curation.mjs` qui décident.

## Matière première

Pour chaque bloc, deux fichiers existent déjà dans `.cache/parcours/` :

- `<id>.txt` — le texte de l'article, sections bibliographie et références déjà
  retirées. **C'est la seule source autorisée.**
- `<id>-source.md` — un extrait compact (intro, infobox, sections principales)
  suffisant pour choisir les faits.

Le champ `objective` du bloc (dans `content/parcours/<pays>.json`) dit ce que le
lecteur doit retenir. Les questions doivent servir cet objectif.

## Ce qu'est une bonne question

Une question apprend un fait **que le lecteur aurait tort d'ignorer** : un
événement et sa date, un acteur et son rôle, un lieu et sa fonction, un chiffre
significatif, une rupture (avant/après), une différence entre deux choses.

Interdit :

- bibliographie, références, « Voir aussi », titres d'ouvrages, éditeurs,
  collections, ISBN, années d'édition, noms d'auteurs modernes ;
- phrases méta (« cet article traite de… », « selon certains historiens… ») ;
- dates de naissance ou de mort sans intérêt pour l'objectif du bloc ;
- questions dont la réponse est dans l'énoncé ;
- leurres absurdes (une date au hasard, un nom qui n'existe pas, « aucune de ces
  réponses ») : les quatre options doivent être de la même nature et avoir
  existé.

Le format impose **quatre options de même type** : quatre dates pour un fait
daté, quatre personnes pour un rôle, quatre lieux pour une localisation. Un
leurre peut être faux pour ce bloc mais doit être un fait réel et vérifiable
dans le même article — c'est ce qui rend l'explication utile.

## Format à écrire

Un fichier par bloc : `content/parcours/<pays>/curation-src/<id>.json`

```json
{
  "questions": [
    {
      "q": "Quel roi fait construire Angkor Vat ?",
      "o": ["Suryavarman II", "Jayavarman VII", "Yasovarman Ier", "Indravarman Ier"],
      "a": 0,
      "e": "Angkor Vat est édifié sous le règne de Suryavarman II, au XIIe siècle.",
      "kind": "person",
      "w": [
        "Suryavarman II règne de 1113 à 1150 et commande le temple.",
        "Jayavarman VII construit le Bayon, après la reconquête de 1181.",
        "Yasovarman Ier fonde Yasodharapura vers 889.",
        "Indravarman Ier creuse le baray oriental en 877."
      ]
    }
  ]
}
```

- `e` est une **phrase exacte de l'article**, recopiée sans la modifier ni la
  reformuler. Le validateur compare caractère à caractère (après normalisation
  des apostrophes et des espaces).
- La bonne réponse (`o[a]`) doit apparaître littéralement dans `e`.
- Aucun leurre ne doit apparaître dans `e`.
- `w` donne une explication par option, **dans l'ordre de `o`** : 120 caractères
  maximum, factuelle, tirée de l'article.

## Boucle de travail

```
node scripts/curate.mjs --parcours <pays> <id>          # vérifie et écrit
node scripts/curate.mjs --parcours <pays> --fix <id>     # tente de rendre la réponse littérale
node scripts/validate-curation.mjs content/parcours/<pays>.json --only <id>
```

Répéter jusqu'à ce que le bloc passe. `--fix` ne change que la formulation de la
réponse (retire l'article, la guillemet) : si la réponse reste introuvable dans
la preuve, c'est la preuve ou la question qu'il faut changer.

## Rythme imposé

Travailler par lots de 5 blocs, valider le lot, puis continuer. Ne jamais
inventer un fait : si l'article ne contient pas de quoi faire 10 questions
utiles, en écrire 5 et le signaler dans le rapport de fin.

## Figures emblématiques (règle produit)

Chaque bloc incarne sa période par des visages.

- **Objectif : 3 figures** par bloc de 10 questions. **Maximum 5.** Une seule
  seulement si l'article ne contient réellement aucun individu nommé central.
- Une question « figure » porte `f` (nom exact tel qu'écrit dans l'article) et
  `frole` (rôle en quelques mots). Le nom doit apparaître **littéralement** dans
  la phrase-preuve.
- Les quatre options sont **quatre personnes du même rôle** (quatre rois, quatre
  généraux, quatre ministres), toutes réelles et citées dans l'article.
- Chaque option reçoit une explication qui dit ce que la personne a fait.
- `node scripts/find-figures.mjs <pays> --only <id>` propose des candidats ;
  `node scripts/attach-figures.mjs <pays>` annote les questions déjà écrites.
- Le plafond de 3 questions temporelles reste : une figure remplace une question
  faible, elle ne s'ajoute pas en onzième.
