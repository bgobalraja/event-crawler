# Événements à Nîmes

Moteur de recherche des événements dans un rayon de 30 km autour de Nîmes : musées, concerts, fêtes, jeux, ateliers, marchés, vie associative.

## Démarrer

Il faut Node 22.18 ou plus récent. Aucune dépendance à installer.

```sh
npm run collect   # lit les sources ; une dizaine de minutes la première fois
npm start         # http://localhost:3030
```

Relance `npm run collect` pour mettre à jour, ou utilise le bouton « Actualiser les sources ». Seules les fiches modifiées sont relues. Si une source est en panne, ses événements déjà connus restent en base.

Pour une mise à jour chaque matin à 7 h, avec `crontab -e` :

```
0 7 * * * cd /chemin/vers/event-crawler && /chemin/vers/npm run collect
```

## Sources

| Source | Lecture |
| --- | --- |
| Musée de la Romanité | pages de l'agenda |
| Théâtre Le Périscope (résidences comprises) | fiches citées dans le plan du site |
| La Maison danse, Uzès | pages de la saison |
| Office de tourisme de Nîmes | fiches citées dans le plan du site |
| Gard Tourisme | fiches citées dans le plan du site |
| OpenAgenda | jeu de données public d'Opendatasoft, sans clé |

Un même événement vu par plusieurs sources n'apparaît qu'une fois ; la première source du tableau l'emporte.

Les filtres « associatif » et « résidence » retrouvent aussi les événements dont le texte cite une association ou une résidence, quelle que soit leur catégorie : un loto du comité des fêtes sort dans « jeux » et dans « associatif ».

Les textes et images restent la propriété des sites d'origine. L'usage prévu est personnel : avant d'ouvrir l'application au public, vérifie les conditions de réutilisation de chaque source.

## API

| Route | Rôle |
| --- | --- |
| `GET /api/search` | `q`, `from`, `to`, `category` (répétable), `free=1`, `city`, `maxKm`, `sort=relevance`, `limit`, `offset` |
| `GET /api/days?month=2027-01` | nombre d'événements par jour, mêmes filtres |
| `GET /api/facets` | catégories, communes, dernier passage de chaque source |
| `GET /calendar.ics` | la même recherche au format iCalendar |
| `POST /api/events` | ajoute un événement : `title`, `start`, puis `end`, `venue`, `city`, `url`, `description`, `free` |
| `POST /api/collect` | relit les sources |

Le serveur n'écoute que sur cette machine et n'a pas de comptes utilisateurs.

## Code

- `src/sources/` : une source par fichier. Pour en ajouter une, écris un module qui renvoie des `EventInput` et ajoute-le à `index.ts`.
- `src/dates.ts` : lecture des dates écrites en français.
- `src/tidy.ts` : noms de communes et doublons.
- `src/db.ts`, `src/search.ts` : SQLite et recherche plein texte.
- `public/` : l'interface, qui ne passe que par l'API.

Réglages par variables d'environnement : `PORT`, `DB_PATH`, `RADIUS_KM`.

Tests : `npm test`.
