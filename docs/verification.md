# Golden Spring verification

## v1.1.0

Tested on macOS with Apple silicon and the [pinned upstream source](https://github.com/pingdotgg/t3code/tree/39f58555b65ffd01b9ab11624d13bf430a8c7887). The theme and frontend are independent.

| Check | Result |
| --- | --- |
| Theme | 61 color roles in two appearances, seven motifs and 63,652 CSS characters. A fresh CLI profile imported the exact file. |
| Frontend | Both builds fetched the pinned tag, applied the patch and compiled from source. The web and helper typechecks passed. The standard JavaScript bundle contained no summary endpoint. |
| Unit tests | 1,993 passed across 26 files, including all eight usage source kinds with fictional buckets. |
| Browser suite | 115 passed across 33 files. Separate scenarios covered running timers, pending input, project focus, drafts, usage ranges, quota projections, summary generation and paged history. |
| Local helper | Tests covered authenticated requests, replay rejection, incorrect pairing, invalid responses, cancellation and long-thread synthesis. Two opt-in builds in a fresh user directory reused one owner-only key. |
| Public images | Ten PNGs use sample data. The release checks include OCR, PNG metadata and source review. |

The browser summary scenarios use a simulated model. A separate check exercised the encrypted client and foreground helper with a simulated ACP process. They verify the interface and request handling without sending a real conversation. Availability of the external model depends on the user's own CLI and account. Native mobile, Windows, Linux and unpinned desktop versions are outside this release's test coverage.

Run `node --test frontend/summary/security.test.ts` to check the helper with an ephemeral key. No T3 settings, accounts or personal threads are needed.

## v1.0.1 · Ongoing threads

Tested the public theme on the pinned frontend with grouped rows and ungrouped cards in light and dark mode. The idle Ongoing fill changed from 6% green to transparent, matching an ordinary row. The green edge and bookmark remain visible. Hover, selection, the red open-thread highlight and the blue working sweep kept their separate styling.

All 12 existing browser tests passed, plus the two focused checks in each layout. An isolated T3 CLI import matched the generated JSON. The palettes, artwork, font and optional frontend source are unchanged from v1.0.0.

## v1.0.0 · Original release

Tested on macOS with Apple silicon, Node 26, Vite+ 1.10.0 and Chromium. Stock and customized interface checks used [the same upstream commit](https://github.com/pingdotgg/t3code/tree/55b977f806d2c55731f7b7b85b34e3b2659b7580) tagged `v0.1.16-nightly.20261210.6030`. The custom frontend is an optional, version-specific source overlay.

| Check | Result |
| --- | --- |
| Theme generation | 61 named color roles in each appearance, seven inline vector motifs and one font subset |
| T3 CLI installation | Passed in a new, isolated data directory. The installed JSON matched the published payload |
| Browser import | Both appearances passed the application's import, serialization, CSS filter, font and image decoding checks |
| Frontend installation | Fresh upstream clone, commit verification, patch check and frozen dependency installation succeeded. Vite+ produced the build folder with its licenses |
| Type checks | Both build scripts passed strict TypeScript. The web workspace type check completed successfully |
| Unit and compiler tests | 1,952 passed in 28 files, including upstream React Compiler coverage |
| Browser tests | 12 passed in 6 files, including the theme importer, CSS handling and Home tests |
| Visual checks | 50 captures at four viewport sizes across both palettes. No page-wide horizontal overflow in the sampled views |
| Reduced motion | The current-thread lantern stayed still and the background working sweep was disabled |
| Theme switching | An unsent draft retained its text, focus and cursor offset while switching themes |

## What the checks cover

The app rendered sample projects, conversations and usage summaries. The browser scenarios covered new threads, the current row inside a group, collapsed groups, an ungrouped card, the Now shelf, Home, the command palette, Settings, the Usage calendar, keyboard navigation and provider filtering. The stock checks covered a conversation and a new draft in both appearances. The screens in this repository are from the optional frontend.

The [provider aggregation test](../frontend/home/homeUsage.logic.test.ts) checks all eight usage kinds in the pinned contract. It verifies combined totals, individual day and range filters, and the presence of display labels. No personal provider account or live billing information was used. Prices and availability depend on the host.

The final browser pass sampled 2,484 enabled text runs. The lowest computed foreground-to-background ratio was 5.15:1. The measurement combines ancestor background colors and element opacity, excluding hidden and disabled elements. It does not measure individual pixels, gradients, every syntax color or every screen. This is a targeted readability check, not an accessibility certification.

## Verify a checkout

From the repository root, run the following with Node 24.12 or newer.

```sh
node build.ts
shasum -a 256 -c SHA256SUMS
```

On Linux, use `sha256sum -c SHA256SUMS`. The checksum covers the release JSON. The optional [build helper](../frontend/build.ts) uses the exact upstream tag and commit before applying the patch. The resulting build is for local use. Windows, Linux, native mobile and arbitrary newer desktop versions are outside the tested scope.
