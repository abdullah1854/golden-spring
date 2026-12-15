# Golden Spring

**A Chinese New Year theme for T3 Code, with an optional Home and Usage frontend.**

A little lantern marks the thread you're reading. The sidebar is deep red lacquer. Choose warm paper or dark ink for the writing surface. A Year of the Goat paper cut appears above an empty composer. Start typing and your work comes first.

[**Download the theme**](https://github.com/abdullah1854/golden-spring/releases/download/v1.1.0/golden-spring.json) · [Install with an agent](#install-with-an-agent) · [Optional frontend](#add-the-home-and-usage-frontend) · [More screenshots](#gallery)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/new-thread-dark.png">
  <img alt="Golden Spring on a new thread. A gold paper-cut goat stands inside a red medallion among plum blossoms above the composer." src="docs/screenshots/new-thread-light.png">
</picture>

*Independent, unofficial project. No affiliation with or endorsement by T3 Tools, Inc. These screenshots show the optional frontend with fictional projects, sample usage and blurred provider details.*

## What's new in v1.1.0

The **Now** list shows how long a thread has run or waited for you. Select **Needs you** to find pending approvals and questions. Hover a row to see recent activity, or choose its group or project label to focus the sidebar. Press **Esc** to return to your previous view.

**Usage** adds one day, seven days and 30 days alongside the existing calendar ranges. A new draft shows recent threads from the same project. When providers report usable quota data, the interface estimates whether the current pace will exhaust a limit before it resets.

**Thread summary** is an optional macOS feature. It puts a recommended next step, key points and open questions below the thread details. The [separate setup](frontend/README.md#optional-thread-summaries-on-macos) requires a local helper and an Antigravity sign-in. Generating a summary sends filtered conversation text to Google’s Gemini 4 Neon. The theme and standard frontend leave this feature off.

## Choose what to install

| What you want | What you need |
| --- | --- |
| Light and dark themes, a lantern on the current thread, the goat, editor and terminal colors | [One JSON file](golden-spring.json) on a compatible T3 Code web or desktop client |
| Home, a clickable usage calendar, the Now list and blue sweeps on other running threads | The [optional desktop frontend](frontend/README.md) as well |
| A next-step summary on macOS | The [summaries build](frontend/README.md#optional-thread-summaries-on-macos), your own Antigravity CLI and the local helper |
| A different look with the same Home and Usage features | The optional frontend also works with other themes |

## Install the theme

1. Save [golden-spring.json](https://github.com/abdullah1854/golden-spring/releases/download/v1.1.0/golden-spring.json). If you opened the [file in GitHub](golden-spring.json), use **Download raw file**.
2. In T3 Code open **Settings → Appearance → Add a theme**. Choose **Theme file** and drop in the JSON, or paste it under **Theme JSON**. On versions that group imports under **Create theme**, open the importer there.
3. Choose **Add theme** and select **Golden Spring**. Pick its light and dark previews if you want it to follow your system.

Open the theme picker with **⌘⌥A** on macOS or **Ctrl+Alt+A** on Windows and Linux. Try a new thread to see the medallion. The art shrinks or disappears in short windows so the composer stays clear.

### From a terminal

Use this on the machine running T3 Code. It verifies the versioned download and applies it as an **environment theme**. Local desktop and web clients of that server can switch too. Use the Appearance importer instead for a single browser or device.

```sh
(
  set -eu
  dir=$(mktemp -d)
  cd "$dir"
  curl -fL --proto '=https' --proto-redir '=https' -o golden-spring.json \
    https://github.com/abdullah1854/golden-spring/releases/download/v1.1.0/golden-spring.json
  expected=08b5ff658cc52ef6f694b26e55d9344dcb0961761f9df4526ff44ad8736721f8
  if command -v sha256sum >/dev/null; then
    printf '%s  %s\n' "$expected" golden-spring.json | sha256sum -c -
  else
    printf '%s  %s\n' "$expected" golden-spring.json | shasum -a 256 -c -
  fi
  if command -v t3 >/dev/null; then cli=t3; else cli="$HOME/.t3/bin/t3"; fi
  "$cli" theme set "$PWD/golden-spring.json"
  "$cli" theme show
)
```

A successful install reports `golden-spring`. The CLI can update an existing copy with the same ID. Back up any personal edits before reinstalling. [T3 appearance documentation](https://github.com/pingdotgg/t3code/blob/39f58555b65ffd01b9ab11624d13bf430a8c7887/docs/user/appearance.md)

## Install with an agent

Paste this into an agent on the computer running T3 Code.

```text
Install only Golden Spring v1.1.0 from https://github.com/abdullah1854/golden-spring.
Read AGENTS.md at that tag. Download the release asset golden-spring.json.
Verify SHA-256 08b5ff658cc52ef6f694b26e55d9344dcb0961761f9df4526ff44ad8736721f8.
Remember my current theme. Keep my own edits and appearance preference.
Use the local T3 theme command, verify the selected ID, and tell me how to switch back.
Leave the frontend and my threads alone.
```

## Add the Home and Usage frontend

This optional source package targets T3 Code **`v0.1.17-nightly.20261213.6171`**. Check **About T3 Code** before building. A custom frontend runs with the desktop app's permissions. Review the [source changes](frontend/changes.patch) and [build script](frontend/build.ts) first. Use the theme alone if the desktop version differs.

- **Home** brings together questions, approvals, active threads, project filters, quick prompts and the day's activity. Use **Show on Home as brief** on a thread to give its latest brief a place at the top.
- **Now** keeps threads needing attention and running work within reach. With Golden Spring active, Ongoing threads keep their green left line and bookmark without a background tint. A thin outline marks a collapsed group containing the open thread. With the Working shelf enabled, live groups rise above quiet ones.
- **Usage** offers 1D, 1W, 1M, 3M, 6M and 1Y. Click a day or move with the arrow keys to see its token mix, estimated API value, cache use and model breakdown. Click a square in the sidebar to open that day directly.
- **Grouping** is optional. Automatic filing starts **off**. Enabling it can move threads on the server. See [behavior and recovery](frontend/README.md#what-changes).

[**Build and install the frontend →**](frontend/README.md) · [Agent instructions](AGENTS.md#optional-frontend)

![A day selected in the jade activity heatmap, with four summary cards and a breakdown beneath the calendar. Figures are synthetic.](docs/screenshots/usage-dark.png)

### Provider coverage

Usage works with **all eight usage sources reported by the pinned T3 Code version**. That includes Claude Code, Codex, Grok Build, Grok Build (legacy ACP), OpenCode, Antigravity, Pi and Muse Code. The dashboard uses [T3's usage contract](https://github.com/pingdotgg/t3code/blob/39f58555b65ffd01b9ab11624d13bf430a8c7887/packages/contracts/src/usage.ts) and its [provider labels](https://github.com/pingdotgg/t3code/blob/39f58555b65ffd01b9ab11624d13bf430a8c7887/packages/contracts/src/model.ts).

The list depends on available records and diagnostic access. Installing a provider alone does not create usage history. Providers without a usage source may still appear in the status list. Limits depend on what the connected server reports. Estimated API value and cache savings depend on pricing coverage. Use your provider’s billing records for actual charges. The day’s thread list uses available activity timestamps and does not attribute token totals to individual threads.

## Gallery

The summary examples use a fictional gallery schedule. All messages and usage figures shown here are sample data.

| Light · rice paper | Dark · ink |
| --- | --- |
| [![Light conversation with a lantern on the selected thread and blue working rows](docs/screenshots/chat-light.png)](docs/screenshots/chat-light.png) | [![Dark conversation with a code example and gold focus ring](docs/screenshots/chat-dark.png)](docs/screenshots/chat-dark.png) |
| [![Light thread summary with a next step and open question](docs/screenshots/summary-light.png)](docs/screenshots/summary-light.png) | [![Dark thread summary with a next step and open question](docs/screenshots/summary-dark.png)](docs/screenshots/summary-dark.png) |
| [![Light Home dashboard with sample projects and quick prompts](docs/screenshots/home-light.png)](docs/screenshots/home-light.png) | [![Dark Home dashboard with the Now list and recent threads](docs/screenshots/home-dark.png)](docs/screenshots/home-dark.png) |
| [![Light Usage calendar with the selected day outlined](docs/screenshots/usage-light.png)](docs/screenshots/usage-light.png) | [![Dark new thread with the goat medallion](docs/screenshots/new-thread-dark.png)](docs/screenshots/new-thread-dark.png) |

## Compatibility and recovery

- **Tested** in Chromium on the pinned custom frontend in both palettes. The theme needs a build that accepts at least 63,652 CSS characters. Older versions with a smaller CSS limit may reject it. The native mobile app has a separate theme system.
- The **theme** contains colors, CSS, inline SVG and a small font subset. It makes no external resource requests. Body copy and code keep their app fonts. Reduced motion leaves the lantern still.
- To **switch back**, choose your previous theme in Appearance. For CLI recovery, run `t3 theme set t3-chat`. To **remove the custom interface**, choose **View → Restore Bundled Frontend**. Switching themes and restoring the frontend are independent.
- If the app cannot load a download, confirm you saved a JSON file rather than the GitHub page. Run `shasum -a 256 -c SHA256SUMS` or `sha256sum -c SHA256SUMS` from a checkout of this release.

## Source and credits

Edit [the palette and generator](build.ts), [theme CSS](theme.css) or [artwork](art/), then run `node build.ts` with Node 24.12 or later. No package install is required to rebuild the theme. [Verification notes](docs/verification.md) describe what the tests cover.

The theme, original illustrations and frontend additions are [MIT licensed](LICENSE). The custom frontend derives from [T3 Code](https://github.com/pingdotgg/t3code) under its [MIT license](frontend/LICENSE.upstream). Cormorant Garamond is distributed under the [SIL Open Font License](art/OFL-Cormorant.txt), also included in the JSON. Third-party names and trademarks belong to their owners.
