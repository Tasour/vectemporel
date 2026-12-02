# Frise du lieu — `git log` des civilisations pour un point cliqué

Ouvre une page autonome (`public/lieu/index.html`) qui raconte l'histoire d'un
point de la carte comme un graphe de branches : une branche par couche
(Souverain, Langue, Culture, Religion, Foi), un commit par changement, des
versions `vMAJOR.MINOR.PATCH`.

## Déclenchement

**Premier clic** sur la carte : un sélecteur nomme les deux cibles —
la **province** et la **zone colorée** (entité de la dimension active :
Souverain, Culture, Religion ou Foi), avec sa pastille de couleur.

**Second clic** (ou clic direct sur une des deux lignes) : la cible s'ouvre
dans une **fenêtre de l'onglet** (motif Noeta), jamais dans un nouvel onglet.

- Province → la frise, dans une iframe sandboxée alimentée par `postMessage`.
- Entité → sa page Wikipédia, dans la même fenêtre.
- Dans la frise, chaque item (nœud de segment, cartouche de couche) ouvre
  l'entité correspondante dans la même fenêtre.
- « Fiche détaillée » ouvre le tiroir d'entité existant.

Le point exact du clic est mémorisé (`rememberPlaceClick`). Sans clic (lien
profond), le centre de la boîte englobante de la province est lu depuis la
géométrie du miroir — jamais le centre du viewport.

**Lien profond** : `?reader=province&readerValue=<nom>` ou
`?reader=entity&readerValue=<nom>&readerDim=<dimension>` rouvre la cible ;
`Échap` la ferme et nettoie l'URL.

Le payload est construit dans le navigateur — **aucun appel réseau** — puis
déposé dans `localStorage` (`vectemporel.place.<id>`, 3 derniers conservés) et
la page est ouverte avec `#p=<id>`.

## Ce qui alimente chaque couche

| Couche | Source | Niveau |
|---|---|---|
| Souverain | `areas[0]` (entité politique) | donnée source |
| Culture | `areas[1]` | donnée source |
| Religion | `areas[2]` → parent `religionGeneral` | donnée source |
| Foi | `areas[2]` (confession) | donnée source |
| Langue | `areas[1]` lu comme groupe ethno-linguistique (table de 35 entrées) | **heuristique** |

La couche Langue n'existe pas dans Chronas : elle n'est remplie que pour les
cultures dont le libellé désigne une langue (`Arpitan` → francoprovençal,
`Gallian` → gaulois…). Hors table, la couche reste vide plutôt que devinée, et
la page l'annonce (« non documenté »).

## Génération (`src/features/placeTimeline/placeModel.ts`)

1. `seriesForProvince(name)` lit **4 001 années** en un seul parcours du pack
   binaire (`atlas-v1.bin.gz`) — mesuré à **9 ms**, zéro écart avec `getYear`
   sur les années de contrôle.
2. Découpage en segments de valeur constante ; une année absente **ferme** le
   segment (trou = bande vide, pas de branche inventée).
3. Filiation `p` seulement si deux segments se touchent.
4. Niveau : `major` pour un changement d'entité, `minor` quand seul le libellé
   change (`France` ↔ `Kingdom of France`).
5. Jalons : marqueurs du pack à ≤ 25 km, rattachés au segment actif de leur
   couche ; ignorés s'ils tombent dans un trou.
6. Chemin critique : corrélations temporelles entre changements majeurs de
   couches différentes (≤ 60 ans), plafonnées à 15, **étiquetées
   « heuristique »** dans le panneau.
7. Garde-fous : une couche de plus de **120 segments** est écartée et annoncée
   « instable » (certaines provinces Chronas changent de « culture » chaque
   année) ; les jalons sont plafonnés à **40** (marqueurs sans coordonnées
   écartés, tri par distance) ; si les métadonnées ne sont pas encore
   chargées, elles sont attendues avant de construire le payload.

## Mesures (Dauphiné, point 45,1885 N / 5,7245 E)

| Indicateur | Valeur |
|---|---:|
| Segments générés | **39** (sov 21, foi 7, cul 5, lng 4, rel 2) |
| Dépendances heuristiques | 4 |
| Jalons locaux (< 25 km) | variable, souvent 0–3 |
| Lecture du pack | 9 ms pour 4 001 ans |
| Écart avec `getYear` | **0** sur 8 années de contrôle |

## Limites connues

1. **Résolution province, pas lieu** : le point tombe dans « Dauphiné »
   (~15 000 km²). Aucune entité « Grenoble ».
2. **Une valeur par province et par an** : pas de co-suzeraineté, donc pas de
   branches parallèles (la page de référence en a 19).
3. **Langue absente** des données : couche heuristique uniquement.
4. **« Foi » et « Religion »** sont deux granularités d'une même dimension, pas
   deux axes indépendants.
5. **Qualité de la source** : `Octavian`, `Roman`, `Caesar` comptés comme
   souverains distincts ; `CHRISTIANITY (980)` intercalé entre deux
   `Catholicism` ; `Calvinism` en 1561 au niveau provincial.
6. **Couverture** : 26 % des provinces ont un souverain en −2000, 61 % en 1000.
   Les trous sont visibles et assumés.
7. **Datation à l'année**, sans incertitude : pas d'équivalent du « ≈ » de la
   page de référence.
8. **Aucune prose locale** : les 78 articles embarqués portent sur des entités,
   pas sur un lieu ; les 38 descriptions de la référence sont éditoriales.
9. **Événements locaux rares** : peu de marqueurs près d'un point donné, et
   presque uniquement des personnes.
10. **Chemin critique non documenté** : corrélations temporelles, jamais des
    causalités.
11. **Libellés non traduits** : les noms viennent de Chronas en anglais.
12. **Mobile** : le graphe fait ~830 px minimum et défile horizontalement ;
    l'en-tête et la barre se réorganisent, la mini-carte est masquée.
13. **Pas de cache de page** : chaque clic régénère le payload (instantané,
    mais pas partagé entre appareils).

## Corpus de recherche (`scripts/build-research.ts`)

Le contenu vient d'un corpus pré-calculé, publié en gzip sur `gh-pages` :

```
research/
  manifest.json                 ← index nom → fichier, couverture, tailles
  provinces/<slug>.json.gz      ← intro + sections + repères datés
  entities/<kind>-<slug>.json.gz ← prose partagée entre provinces
```

- Résolution : `wikiUrl` du miroir → sitelink Wikidata fr → titre exact →
  recherche stricte → recherche d'entité Wikidata (marquée « rapprochement »).
  Rien n'est retenu sans correspondance vérifiable.
- Débit : 1 à 3,5 requêtes/s, backoff 30/60/120/240 s sur 429, checkpoint tous
  les 25 items, reprise depuis les fichiers déjà écrits.
- Écriture : gzip niveau 9, atomique, uniquement si le contenu change.
- Mesures sur 60+60 : 82 % de provinces, 75 % d'entités résolues, ~6,3 Ko gz
  par fichier.
- Publication : `public/research/` est ignoré côté source (artefact
  reproductible) et poussé sur `gh-pages` au déploiement.

## Tests

- `placeModel.test.ts` : segmentation, trous, filiation, mapping
  religion → religionGeneral, heuristique de langue, jalons, dépendances,
  déterminisme.
- `ProvinceDrawerContent.place.test.tsx` : le bouton transmet la province et
  signale un échec sans casser le tiroir.
