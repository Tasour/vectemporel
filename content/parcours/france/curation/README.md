# Curation des quizz du parcours France

Ce dossier contient la curation de chaque bloc : **dix questions** qui doivent
aider à retenir ce que l'article enseigne vraiment. Le validateur
(`scripts/validate-curation.mjs`) refuse tout ce qui n'est pas prouvé par le
texte ; un bloc n'est publié que si ses dix questions passent.

## Entrées et sortie

- Source : `.cache/parcours/<bloc>.source.md` — extrait compact de l'article
  (introduction, infobox, sections utiles). Lire ce fichier, pas le wikitext.
- Sortie : `content/parcours/france/curation/<bloc>.json`.
- Ne jamais écrire directement dans `public/parcours/france/quiz/` : c'est le
  validateur qui publie.

## Format

```json
{
  "questions": [
    {
      "question": "Quel est le premier homme fossile connu en France ?",
      "options": [
        "L'Homme de Tautavel",
        "L'Homme de Néandertal",
        "Homo sapiens",
        "Homo heidelbergensis"
      ],
      "answer": 0,
      "evidence": "Le premier homme fossile connu est l'Homme de Tautavel, à partir de 570000 ans.",
      "kind": "person",
      "why": {
        "L'Homme de Tautavel": "C'est le plus ancien fossile humain connu sur le territoire français.",
        "L'Homme de Néandertal": "Il apparaît plus tard, vers 430 000 ans avant le présent.",
        "Homo sapiens": "Il arrive au Paléolithique supérieur, bien après Tautavel.",
        "Homo heidelbergensis": "C'est l'espèce à l'origine des Néandertaliens, pas le premier fossile français."
      }
    }
  ]
}
```

## Règles de fond

1. **Dix questions par bloc**, toutes différentes, alignées sur l'`objectif`
   affiché en tête du fichier source.
2. **Une question = un fait mémorable.** Si la réponse est une date de
   découverte, un nom d'auteur, une référence bibliographique, une édition, un
   titre d'ouvrage ou un détail administratif, la question est mauvaise :
   remplacez-la.
3. **La question porte sur le fait, pas sur la phrase.** Interdits :
   « Que dit l'article… », « Dans quel paragraphe… », « Combien de fois… ».
4. **Les quatre options sont de même nature** (quatre dates, quatre personnes,
   quatre lieux, quatre concepts) et **plausibles** pour quelqu'un qui n'a pas
   lu l'article. Pas de leurre absurde, pas de « toutes les réponses ».
5. **Chaque option est expliquée** dans `why`. Pour la bonne réponse, dites
   pourquoi elle est juste. Pour les autres, dites à quoi elles correspondent
   réellement (une autre période, un autre peuple, un autre lieu). Si vous ne
   pouvez pas expliquer un leurre avec un fait de l'article, choisissez-en un
   autre.
6. **`evidence` est une phrase complète copiée du fichier `.source.md`**, sans
   ellipse ni reformulation. La bonne réponse doit y figurer littéralement ;
   aucun leurre ne doit y figurer. Si la phrase est coupée ou contient un
   résidu (`]]`, `{{`, `|`), ne l'utilisez pas.
7. **Pas de question dont la réponse est dans l'énoncé.**
8. **Varier les angles** : dates clés, acteurs, lieux, causes, conséquences,
   concepts, chiffres. Au moins quatre sections différentes si l'article le
   permet.
9. **`kind`** :
   - `date` : la réponse est une année seule (`1515`, `-52`, `496`) et au moins
     trois options sont des années ;
   - `number` : une quantité ou une durée (`570000 ans`, `1,1 million d'années`) ;
   - `person`, `place`, `concept`, `process`, `event` : les autres cas.
10. **Bornes** : énoncé ≤ 150 caractères, option ≤ 80 caractères, preuve
    20–420 caractères, explication 3–180 caractères.

## Vérification

```bash
node scripts/validate-curation.mjs --only bloc1,bloc2,bloc3
```

Le script publie les blocs valides et écrit les échecs dans
`docs/quiz-curation-report.md`. Corriger puis relancer jusqu'à ce que chaque
bloc assigné soit publié. Ne pas modifier les autres fichiers du dépôt.
