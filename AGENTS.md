# vectemporel-atlas — règles locales

> Ces règles complètent `~/.config/opencode/AGENTS.md` et le `CLAUDE.md` du dépôt.
> En cas de conflit avec la règle globale, ce fichier gagne pour ce projet.

## Cycle de vie des workspaces de test (obligatoire)

Règle non négociable dès qu'un test ouvre une fenêtre (navigateur, Playwright/MCP, Blender, serveur avec interface).

1. **Un workspace dédié par projet.** Avant le premier test, exécuter `~/.config/opencode/scripts/agent-workspace.sh enter "Vectemporel"`. Toutes les fenêtres et tous les process de test du prompt vont exclusivement dans le workspace nommé `Vectemporel` (`name:Vectemporel` sous Hyprland) : aucune fenêtre de test dans le workspace de l'utilisateur ni dans `special:opencode`.
2. **Une session, un workspace.** Une session concurrente sur un autre projet crée son propre workspace nommé et n'utilise jamais celui-ci. Deux projets = deux workspaces distincts.
3. **Clôture à 100 % d'un prompt.** Exécuter `~/.config/opencode/scripts/agent-workspace.sh leave "Vectemporel"`, puis `~/.config/opencode/scripts/agent-workspace.sh status "Vectemporel"`. Résultat attendu : zéro fenêtre tracée, zéro process suivi, zéro port de test ouvert, workspace vide. Le helper ne ferme que ce que la session a ouvert ; toute fenêtre ou tout PID présent avant `enter` reste intouchable. Tout process ou MCP sans fenêtre lancé par la session est déclaré par `agent-workspace.sh track <pid>` (ou `track-tree <pid>` pour un arbre) dès son démarrage. Toute fenêtre ouverte par un MCP (Blender, navigateur, simulateur Garmin) est déplacée immédiatement dans le workspace du projet. Avant `leave`, exécuter `~/.config/opencode/scripts/agent-workspace.sh mcp list` puis `mcp close <famille>` pour chaque famille MCP utilisée (`blender`, `playwright`, `connectiq`, `threejs`). Si une famille contient des PID créés sans `track`, les déclarer d'abord avec `mcp adopt <famille> <pid...>` (ou `mcp adopt-orphans <famille>` seulement s'ils viennent bien de la session). Un port ouvert par une autre session se déclare avec `foreign-port <port>` avant `leave` : il est alors exclu des résidus. `mcp close` ne ferme que les fenêtres dont le PID est suivi.
4. **Preuve ou échec.** Si `status` signale un résidu, créer une ligne `FIX-nn` avec l'adresse de fenêtre, le PID ou le port, et ne pas déclarer le prompt terminé. Le helper découvre automatiquement la signature Hyprland ; `notMeasured` uniquement si aucun socket valide n'est trouvé. Hyprland ne supprimant pas un workspace nommé sur commande, on vérifie qu'il est vide ; un workspace nommé encore listé est signalé, sans modifier la configuration.
5. **Dernière ligne du todo.** Ajouter `Clôture workspace Vectemporel — zéro résidu vérifié` et ne la passer `completed` qu'après un `status` vide.
6. **En début de session**, exécuter `~/.config/opencode/scripts/agent-workspace.sh status` : il signale les fenêtres orphelines sur les workspaces projet (`orphan_total`) ; les fermer avec `sweep <nom> <adresse...>` avant toute autre action (`--all --force` uniquement si nécessaire).

Texte identique dans tous les projets ; toute modification se fait d'abord dans la référence canonique `~/.config/opencode/AGENTS.md`, puis est répercutée dans les 17 fichiers.

Référence helper : v3 — 2026-11-26 (`foreign-port`, `mcp adopt`, `mcp adopt-orphans` ; ports des workspaces fermés et orphelins globaux informatifs, hors `ok` ; `sweep` ciblé ; champs `truncated`).
