# Pokédex in Frame

Search 1,025 species by partial name or national number. Filter by generation or either type, then cycle the sort order through number, name and base stat total. **Show more** reveals another 36 entries. Open a card to see its abilities, stats and related species. Favorites remain available until the page reloads.

## Build and verify

Run these commands from the repository root with Node 20 or newer. The generated page opens directly from disk and works offline.

```sh
node frame/bin/frame.mjs check Pokedex/Pokedex.frame
node frame/bin/frame.mjs test Pokedex/tests/Pokedex.test.frame
node frame/bin/frame.mjs build Pokedex/Pokedex.frame --target html -o Pokedex.html --force
```

The optional browser suite uses the Playwright dependency from `benchmarks/react`. Use an installed Chromium by setting `CHROME` to its executable path.

```sh
node Pokedex/verify-navigation.mjs Pokedex.html
```

## Try the links

Append one of these fragments to the page address.

| Fragment | Result |
| --- | --- |
| `#/index?element=Water&page=2` | Water types with up to 72 cards shown |
| `#/pokemon/25?query=pika&generation=1` | Pikachu with its filtered index ready to return to |
| `#/pokemon/9999` | A missing species with a path back to the catalog |
| `#/pokemon/oops` | A malformed link with a recovery action |

[The app](Pokedex.frame) declares the [typed destination](../frame/docs/navigation.md), performs searches and validates filter ranges in Frame. The browser adapter handles history and restores the scroll position of the results grid. A shared link can select favorites-only mode, but favorite IDs stay private to the current session.

## Data and credits

[Catalog.frame](Catalog.frame) is generated data containing typed species records and embedded PNG sprites. It uses the default form of each species. Family links group related species by evolution chain without specifying evolution order or requirements.

Snapshot assembled from [PokéAPI CSV data](https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv) and [PokéAPI sprites](https://github.com/PokeAPI/sprites/tree/master/sprites/pokemon). Pokémon names and imagery belong to their respective owners. This is an unofficial reference project. Dependency notices are in [frame/vendor](../frame/vendor).
