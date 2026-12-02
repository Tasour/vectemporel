# Ergonomie de la timeline — modèle, calibrage et mesures

Ce document décrit la cinématique `geste → date + zoom`, les raisons du
calibrage et les tests qui la verrouillent.

## 0. Invariant : le trait est une règle fixe

Le trait rouge n'est pas un marqueur posé sur une année : c'est une **règle
graduée immobile**, en CSS à `left: 50 %`. L'année sous le trait est, par
construction, le centre de la fenêtre. Il en découle trois règles :

1. **Un seul écrivain.** Le module de cinématique est le seul à écrire
   `(centre, span)`. vis-timeline ne reçoit que `setWindow` et n'émet **jamais**
   de position : `rangechange` / `rangechanged` ne sont plus écoutés. Une frame
   vis en retard ne peut donc plus déplacer la frise, et le chargement des
   données ne peut plus l'influencer.
2. **Le contenu défile, le trait ne bouge pas.** Tout changement d'année
   externe (clic sur la frise, dialogue d'année, URL, épopée, flèches, clic sur
   une province) devient une **translation programmée** : la fenêtre anime vers
   l'année demandée, durée proportionnelle à la distance écran
   (`clamp(220 ms, 220 + 0,55·|Δpx|, 700 ms)`, sortie cubique). Un doigt qui
   interrompt l'animation repart de l'état animé courant, sans saut.
3. **Bornes statiques.** `min/max` couvrent `±(2000 + 2250 + 250)` ans, soit une
   demi-fenêtre maximale de marge : toute année sélectionnable reste centrable à
   n'importe quel zoom, et aucun `setOptions` n'est émis pendant l'usage.

Conséquences mesurées (Playwright, build de production, 02/12/2026) :

| Mesure | 1440×900 | 390×844 |
|---|---:|---:|
| Écart max du trait au centre pendant un geste | **0 px** | **0 px** |
| Frames échantillonnées | 157 | 110 |
| Année sous le trait = axe (après atterrissage) | **0,0 an** | **0,0 an** |
| Glisser 60 px, fenêtre 500 ans | +20 ans | +77 ans |
| 5 appuis rapides `→` | +5 ans | +5 ans |
| Changement de format (mobile ↔ desktop) | année conservée | année conservée |

Le badge d'année est écrit par `textContent` à la rAF : il n'est jamais
réécrit par React, qui le remettrait à une valeur vieille de 250 ms.

## 1. Théorie : un seul intégrateur

Le geste n'a pas deux étages (« déplacer, puis ajouter un zoom »). Il n'y a
qu'un état `(centre, span)` et une règle :

```
Δt = (dx / largeur) × S(t)
S_cible = S₀ × g(v)
g(v) = 1 + k · ln(1 + max(0, (|v| − v₀) / v₀))
```

- `S(t)` est le span **instantané**. Chaque pixel est converti à l'échelle
  courante, pas à celle du début du geste.
- `v` est la vitesse lissée du doigt. `S` suit `v` : plus le geste est rapide,
  plus la fenêtre s'élargit, donc plus **les pixels suivants couvrent
  d'années**. L'accélération est le zoom, pas un supplément appliqué après.
- Sous `v₀` (650 px/s), `g = 1` : un geste lent est strictement 1:1.
- Au relâchement, la cible de span est **gelée** : pas de retour de zoom.
  L'inertie décroît, puis l'échelle est réancrée à l'arrêt.
- Le centre interne fait foi. Il n'est **jamais** réinitialisé depuis une
  fenêtre vis-timeline en retard. Les actions externes (dialogue d'année,
  autoplay, restauration) passent par `programTo` : elles animent la fenêtre au
  lieu de déplacer le trait.

Cette séparation supprime le défaut mesuré auparavant : la trace faisait
`1128 → 1017 → 1128` après le relâchement, parce qu'une entrée tardive
réinitialisait le centre depuis une fenêtre en retard.

### Constantes

| Constante | Valeur | Rôle |
|---|---:|---|
| `WHEEL_REFERENCE_WIDTH` | 700 px | règle virtuelle de la molette |
| `MIN_WHEEL_DT_MS` / `MIN_DRAG_DT_MS` | 32 / 8 ms | planchers de dt |
| `VELOCITY_TAU_MS` | 65 ms | lissage de la vitesse |
| `MAX_VELOCITY` | 3 000 px/s | plafond |
| `ZOOM_MIN_SPEED` | 650 px/s | zone morte : pas de zoom sous ce seuil |
| `ZOOM_SPEED_REF` | 900 px/s | référence logarithmique |
| `ZOOM_GAIN` | 0,9 | pente de la courbe |
| `MAX_ZOOM_FACTOR` | 2,5 | plafond de dézoom |
| `ZOOM_TAU_MS` | 70 ms | interpolation du span |
| `INERTIA_TAU_MS` | 120 ms | décroissance de la vitesse |
| `COAST_BUDGET_RATIO` | 0,6 | glisse max = 60 % de la largeur |
| `WHEEL_GESTURE_GAP_MS` / `DRAG_GESTURE_GAP_MS` | 260 / 700 ms | fin logique du geste |
| watchdog | `DRAG_GESTURE_GAP_MS + 300` ms | fin garantie même si les frames rAF sont rares |

La fenêtre entière reste dans les bornes vis statiques `[-4500, 4500]` ; le
centre est borné à `[-2000, 2000]`, donc le trait reste centrable jusqu'aux
extrémités. En butée, l'inertie de translation est coupée mais la vitesse est
conservée si le geste visait aussi un élargissement : pousser au bord continue
de dézoomer.
`prefers-reduced-motion` supprime l'inertie et l'interpolation de zoom.

## 2. Tests

### Unitaires

`kinematics.test.ts` simule le chemin exact du composant (`applyGestureInput`
puis `advanceMotion`, frames de 16 ms). Il couvre : cran isolé, 3 crans, rafale,
glisser 1:1 mobile/desktop, flick, direction, bornes, stabilité et **fenêtre en
retard** (le centre rapporté est décalé de 120 ans, le geste ne recule pas).

### Démarrage allégé

Le pack marqueurs (2,33 Mo gzip après delta-encodage de l'index au lieu de
2,68 Mo) n'est plus chargé au démarrage : il est différé à `requestIdleCallback`.
La première année utilise la requête API légère, les suivantes viennent du pack.
Les imports turf sont ciblés et `union`/`unkinkPolygon` ne servent qu'au contour
d'entité.

### Fluidité pendant le geste

Pendant `isGestureActive`, la timeline garde la priorité :

- les graduations sont dessinées sur un **canvas** dans la rAF (plus de rendu
  React par frame) ;
- le badge d'année est mis à jour par `textContent` ;
- la carte est committée à **4 Hz**, avec une mise à jour finale au relâchement ;
- les **marqueurs et libellés ne sont pas rechargés pendant le geste** (2 000
  symboles MapLibre sont le poste le plus coûteux) ;
- `setWindow` de vis-timeline est plafonné à **30 Hz** et toujours appelé avec
  `{ animation: false }` : l'animation par défaut de vis-timeline dure 500 ms et
  faisait « revenir puis rattraper » la frise après chaque relâchement ;
- la carte elle-même est **gelée** : `MapGestureOverlay` neutralise
  `triggerRepaint` sans masquer de couche ni capturer le canvas WebGL. Les
  provinces visibles seules sont recolorées en canvas 2D à ~14 Hz sur un fond
  terre opaque, avec leurs noms ; au relâchement, un seul rendu MapLibre couvre
  la planète entière et un fondu de 120 ms rétablit la carte exacte ;
- le drapeau `isGestureActive` est piloté par pointeur/fin d'inertie, plus par
  un timer de 600 ms qui pouvait tomber entre deux frames et laisser une
  écriture d'année périmée (contrôle par convergence jusqu'à ±3 ans) ;
- le commit d'année dans le store est **inexistant pendant le geste** : la frise
  publie une intention sur un canal hors React, et `selectedYear` n'est écrit
  qu'une fois, à l'atterrissage ; l'URL suit le même rythme (plus de
  `replaceState` en rafale) ;
- la passe de mutation des 2 429 propriétés de provinces a été supprimée :
  les couleurs passent uniquement par `feature-state`.

### Couleurs par feature-state

La géométrie des provinces reste stable. `MapView` pose `feature-state.fill`,
`border` et `opacity` uniquement pour les provinces dont l'entité change
(~18/an). Plus de `setData` des 2 429 polygones à chaque année.

### Libellés incrémentaux

`calculateLabels` compare la signature des provinces de chaque entité avec
l'année précédente et ne recalcule que les entités modifiées. Les features des
entités inchangées sont réutilisées. Mesure après la première année : médiane
**1 ms**, p95 **8,8 ms** (contre 15–44 ms auparavant).

### E2E

`tests/e2e/timeline-ergonomics.spec.ts` : 17 tests en 390×844 et 1658×1150,
plus un glisser tactile. Le test `le geste ne revient jamais en arrière`
échantillonne l'année toutes les 60 ms pendant et après un glisser réel et
échoue si une baisse dépasse 3 ans.

```bash
VITE_API_BASE_URL=http://127.0.0.1:4189/api/v1 VITE_ENVIRONMENT=development \
  npx playwright test tests/e2e/timeline-ergonomics.spec.ts
```

Le rapport est écrit dans `test-results/ergonomie/ergonomie-timeline.json` avec
les captures `zones-*.png` et `burst-*.png`.

## 3. Zoom ancré et réversible

- **Sens molette** : glisser à droite fait passer les années antérieures sous
  le doigt (passé), glisser à gauche va vers le futur. La molette souris garde
  son sens (bas = futur).
- **Ancrage sur le trait** : pendant l'interpolation du span, le centre ne
  bouge pas — donc l'année choisie reste strictement fixe. Un seul geste change
  une seule variable : le zoom change l'échelle, le glissement change le temps.
  Même comportement à la souris, au pavé tactile, au pincement, au clavier et
  sur les boutons.
- **Ctrl/⌘ + molette** : zoom explicite et réversible, lui aussi ancré sur le
  trait. C'est le moyen de revenir en arrière après un dézoom par vitesse.
- **Boutons** : `−` (zoom arrière), `500 ans` (échelle par défaut), `+` (zoom
  avant), placés au-dessus de la timeline pour ne pas intercepter les gestes.
- **Annulation de l'inertie** : un nouveau pointerdown arrête la glisse net.
- **Touches `+`/`−`** : les boutons sont focusables, font 44×44 et ont des
  libellés explicites (`Zoom avant`, `Zoom arrière`, `Revenir à 500 ans`).
- **Défilement mobile préservé** : `touch-action: pan-y` sur la timeline ; un
  geste vertical fait défiler la page, un geste horizontal contrôle le temps.
- **Précision à l'année** : boutons `−1 an` / `+1 an`, clavier `←/→` (±1),
  `Shift` (±10). Chaque appui sélectionne exactement l'année demandée.
- **Mode précision** : `Shift`/`⌘` + glisser, ou appui long 300 ms sur mobile.
  Le déplacement est divisé par 5 et le span est plafonné à `largeur` années
  (≤ 1 an/pixel), sans inertie. Badge « Précision ×5 ».
- **Magnétisme** : au relâchement, l'année est arrondie à l'entier et le centre
  est calé sur le 1er janvier de cette année.

Le zoom par vitesse reste l'accélérateur ; ces contrôles rendent l'échelle
réversible et prévisible.

## 3 bis. Commandes externes et API de la frise

`VisTimelineWrapper` expose un contrat minimal :

| Membre | Rôle |
|---|---|
| `programTo(year, { spanYears?, animate? })` | anime la fenêtre pour amener `year` sous le trait ; `animate: false` applique immédiatement (autoplay) |
| `zoomBy(factor)` | zoome autour du trait, centre inchangé |
| `getCenterYear()` | année au centre, à la frame près |
| `getTargetYear()` | cible du programme en cours, sinon l'année au centre — permet d'empiler cinq appuis `→` en +5 ans |
| `onFrame({ year, spanYears, phase })` | publié à la rAF, sans passer par React |
| `onSettle(year)` | atterrissage : année exacte, une seule fois |

`onFrame` alimente le badge (`textContent`), la surcouche de graduations
(canvas) et le commit throttlé ; `onSettle` remet la surcouche en DOM, committe
l'année exacte, vide le chargement de marqueurs différé et réécrit l'URL.

`ProgramState` (dans `kinematics.ts`) est testé séparément : durée bornée et
croissante avec la distance, trajectoire monotone sans dépassement, cible
bornée aux extrémités, zoom à centre strictement fixe, annulation figée sur
l'état courant.

## 3 ter. Convergence : la carte suit la frise, sans la ralentir

La timeline est le **producteur** (la volonté), la carte le **consommateur**
(l'état affiché). Un seul module, `features/timeline/yearDriver.ts`, déclenche
les chargements ; il écoute les frames de la frise **et** le store (changements
hors geste : URL, autoplay, atterrissage, clic sur une province).

### Feed-forward de vitesse

```
H = clamp(moyenne + écart-type des coûts mesurés, 40, 300 ms)
u = c + v · H/1000            (année prédite quand le rendu atterrira)
```

`H` est mesuré, pas supposé : chaque `loadAreaData` est chronométré et intégré
par une EWMA (α = 0,2) qui suit aussi la variance — un commit irrégulier vise
plus loin qu'un commit régulier de même moyenne.

### Ratchet directionnel

```
d = sign(v)                   (direction du geste)
si d·(u − y_appliqué) < 0  →  u = y_appliqué     (jamais de retour en arrière)
appliquer si |u − y_appliqué| ≥ max(1, 1,5 px en années)
```

C'est ce qui interdit le rebond classique du prédicteur : une réponse en retard
ne peut pas ramener la carte derrière le doigt. Une inversion réelle du geste
change `d` et autorise immédiatement le retour.

### Cadence asservie au budget de frame

Un commit toutes les `n` frames. `n` double quand une frame dépasse 22 ms et
revient à 1 après huit frames sous 12 ms. La frise garde donc ses 60 fps même
quand la carte décroche. La visée est en outre bornée à ±35 % du span, et
ramenée dans `[-2000, 2000]`.

### Atterrissage

À `onSettle`, l'année **exacte** est appliquée, les marqueurs différés sont
rechargés et l'URL est réécrite. L'année du store ne change qu'à ce moment.

### Mesures (1440×900, build de production, 02/12/2026)

| Mesure | Glisser lent (10 px/frame) | Glisser rapide (60 px/frame) |
|---|---:|---:|
| Écritures du store pendant le geste | **0** | **0** |
| Commits de provinces | 14 | 8 |
| Premier commit (avance sur le trait) | 1003 à 8 ms | 1037 à 9 ms |
| Dernier commit | 1048, exact | 2000, exact |
| Frame p95 | 8,3 ms | 18,9 ms |
| Frame max | 16,2 ms | 43,2 ms |
| Frames > 50 ms | **0** | **0** |

Sur le glisser rapide, la cadence passe d'elle-même à un commit toutes les 2 à
4 frames : la frise reste fluide et la carte arrive malgré tout sur l'année
finale.

## 4. Résultats mesurés (26/11/2026)

| Geste | 390×844 | 1658×1150 |
|---|---:|---:|
| 1 cran | +71 ans, fenêtre 500 → 500 | +71 ans, 500 → 500 |
| glisser 100 px vers la droite | −128 ans (passé) | −30 ans (passé) |
| rafale de 10 crans | +711 ans, 500 → 1 078 | +711 ans, 500 → 1 025 |
| aller-retour 100 px | retour à 1000 | retour à 1000 |
| longue rafale | 1711 / -1089, span 2 323 | 1713 / -1090, span 2 323 |
| stabilité à +1,5 s | année et span identiques | année et span identiques |
| retour en arrière maximal | **0 an** | **0 an** |
| tactile 100 px | +128 ans, retour à 1000 | — |

## 5. Crans haptiques robustes

Le glisser tactile déclenche un cran à chaque graduation franchie. Le pas suit
l'échelle : 100 ans à 500 ans de fenêtre, 50, 20, 10 ans selon le zoom, **1 an
en mode précision**. Motifs : **35 ms** pour un cran, `[50, 30, 50]` pour un cran
majeur, throttle 45 ms.

Quatre modes dans Paramètres :

- **Auto** : vibration si `navigator.vibrate` est disponible et accepté, sinon
  repli visuel ;
- **Vibration** : force la vibration (repli visuel si refus) ;
- **Visuel** : jamais de vibration, pulse du badge d'année à chaque cran ;
- **Son + visuel** : clic Web Audio (oscillateur 190 Hz, 50 ms ; 280 Hz pour un
  cran majeur) en plus du pulse, pour les appareils qui suppriment la vibration.

Le panneau affiche l'état réel : API présente/absente, plateforme, Brave,
activation utilisateur et dernier retour. Un bouton **Tester la vibration**
envoie `[200, 100, 200]` et **Copier le diagnostic** copie l'UA et le statut.

`navigator.vibrate` n'existe pas sur iOS (Safari, Brave iOS, Chrome iOS) : le
mode visuel est alors la seule réponse web. Sur Android, un refus (DND, mode
silencieux, WebView) coupe l'API après deux essais et bascule sur le visuel.
Le W3C documente des appareils où `vibrate()` renvoie `true` sans vibration :
si le test 200 ms ne produit rien, vérifier la **sonnerie** (Vibreur, pas
Silencieux), Ne pas déranger et l'intensité système. En **PWA installée**
(`standalone=true`), tester dans un onglet Brave ou réinstaller via Chrome :
le conteneur Brave peut n'avoir pas déclaré `android.permission.VIBRATE`.
Passer ensuite en mode **Son + visuel** ou **Visuel**.

## 6. Frontières intérieures

La bordure est dérivée de la couleur de remplissage résolue, assombrie de
**18 %** (`darkenColor`, facteur 0,82), avec une opacité de 0,9 sur les
frontières internes et 0,35 sur le contour. Les anciennes propriétés
`rDark/cDark/eDark/gDark` ont été supprimées : elles dupliquaient la couleur et
ajoutaient un calcul par feature.

## 7. Libellés français

L'API ne fournit `*_fr` que pour une partie des entités. `src/data/frenchNames.ts`
complète les noms manquants les plus visibles (royaumes, empires, cultures et
religions) à partir de libellés français publiés (Wikidata / Wikipédia). Les
noms officiels de l'API restent prioritaires ; les entités sans équivalent
français établi conservent leur nom source. La couverture est mesurée dans
`docs/FR-LABELS-COVERAGE.md`.
