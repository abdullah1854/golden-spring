# Home and Usage for Golden Spring

This is an **unofficial, optional desktop frontend** based on [T3 Code](https://github.com/pingdotgg/t3code/tree/39f58555b65ffd01b9ab11624d13bf430a8c7887). It is independent of T3 Tools, Inc. For colors, the paper-cut goat and the current-thread lantern alone, [install the theme](../README.md#install-the-theme).

![Home with a project picker, activity feed and sidebar calendar. All data is synthetic and provider details are blurred.](../docs/screenshots/home-light.png)

## Before you build

- Check **About T3 Code**. This release targets **v0.1.17-nightly.20261213.6171** at [`39f58555b65f`](https://github.com/pingdotgg/t3code/commit/39f58555b65ffd01b9ab11624d13bf430a8c7887). A different build may use incompatible server methods. Use the theme alone until you have a matching frontend.
- A trusted frontend can read your conversations and exercise the desktop app's permissions. Review [the helper](build.ts), [patch](changes.patch), [Home source](home/) and [upstream guidance](https://github.com/pingdotgg/t3code/blob/39f58555b65ffd01b9ab11624d13bf430a8c7887/docs/user/custom-frontends.md). Build from source on a computer you control.
- The tested setup is macOS on Apple silicon, Git, Node 26 and [Vite+](https://viteplus.dev/guide/). The helper needs Node 24.12 or newer to run TypeScript directly. Upstream pins Node 26.14.0 and pnpm 12.26.0. Vite+ handles the pinned tools. Allow several GB of temporary disk space and network access to GitHub and the package registry. Windows and Linux have not been tested for this release.

## Build

```sh
git clone --depth 1 --branch v1.1.0 https://github.com/abdullah1854/golden-spring.git
cd golden-spring
node frontend/build.ts
```

The helper clones the exact upstream tag into a fresh temporary directory, checks its commit, applies the patch, adds the Home components and replaces the frontend branding. It installs dependencies with the frozen lockfile, builds the web app and checks the result. It removes the temporary checkout at the end. Installation can run upstream dependency scripts.

The final line with a folder path points to **a new directory under `builds/` containing `index.html`**. Keep that folder while using it. Rebuilding creates a sibling folder, leaving any active build alone. The helper never starts the T3 backend or changes your desktop selection.

## Optional thread summaries on macOS

The standard build skips summaries. Choose this version only if you want a separate helper on this computer and are allowed to share the selected thread’s text with Google. You need the official Antigravity CLI at `~/.local/bin/agy`, signed in with an account that offers `gemini-4-neon` over ACP. There is no automatic model fallback. Review [the helper source](summary/) before running it.

1. Clone the tagged repository as shown above. From the checkout, run `node frontend/build.ts --summaries` instead of the standard build command. It prints the full path of a fresh private build under `~/Library/Application Support/Golden Spring Public/`.
2. Run `node frontend/summary/start.ts` in a separate terminal from the same checkout. Wait for the ready message. Leave it open while generating summaries. Stop it with **Ctrl+C**.
3. Attach the printed folder as described below. In an existing thread, open **Thread details** and scroll down to **Thread summary**. Test **Generate summary** on a short, non-sensitive conversation. **Refresh** sends an updated request. **Cancel** stops the remaining work. **Clear** removes the locally saved result.

![Thread summary showing the next step, key points and an open question about a fictional gallery calendar. Provider details are obscured.](../docs/screenshots/summary-dark.png)

**What leaves your computer.** The helper listens on `127.0.0.1:48391`. Opening the card can check the local pairing. Only **Generate summary**, **Refresh** or an explicit retry sends conversation text through the CLI to Google. A remote thread’s text first passes through your desktop. Long conversations may take several model calls and use your quota. Attachment contents, hidden reasoning and raw tool output are excluded. Detection of pasted secrets is best effort. Avoid sensitive threads. Verify suggested next steps against the original conversation.

**What stays on this computer.** The opt-in build creates a random local key and a private copy inside its output folder. After an authenticated check, the desktop profile stores a non-exportable Web Crypto key for future builds. Up to 60 encrypted results are saved locally with thread identifiers. The helper uses a temporary workspace and denies tool requests. It installs no background service. The provider’s own retention policy still applies.

**Keep the entire private build private.** Never publish it, put it in source control, serve it through a web server, or share the key. Build independently on each machine. Keep `summary.key` for upgrades. If the desktop profile is cleared, use an opt-in build from the original installation to pair again. For a missing helper, start the terminal command above. For a rejected pairing, check your system clock and rebuild on this computer. Use the standard build or the bundled frontend to remove the card.

## Attach and verify

1. Save your drafts. Note any custom frontend folder you already use.
2. Open **View → Use Custom Frontend…** and select the printed folder. Choose **Trust and Use** only after reviewing the source. The window reloads.
3. Choose **Golden Spring** under **Settings → Appearance** if you also want the theme.
4. Click the house icon. Try **Home → Usage**, switch between tokens and estimated cost, then select a day. A day with no records is valid. The sidebar calendar appears only when the sidebar has room and usage exists.

## What changes

- The landing page opens **Home** instead of starting a draft automatically. The new-thread command remains available. Home shows active work, recent activity, provider status, project shortcuts and quick prompts.
- The thread menu includes **Mark as ongoing** and **Show on Home as brief** when available. Choose a brief thread to surface its latest response. Marking a thread ongoing can opt it out of automatic settling. These actions persist through T3.
- With the Working shelf on, groups with current work or unread completions move up. Pure manual reordering in the auto-sorted section is limited. Pinned groups keep their order. A lantern and gold outline identify the open row with the theme active.
- **Automatic filing is off by default.** With thread groups available, the command palette offers **File new threads into groups automatically**. On a new device, filing starts with new threads. Existing filing history can include eligible threads from the past 48 hours, including unattended runs. The filing toast offers Undo. It writes group membership to the server. **Stop filing new threads into groups** stops future filing. The separate **File ungrouped threads into project groups** action can include older and settled threads and has no batch undo. Use it only if you intend to regroup those threads.
- The Usage view reads the host's existing usage summaries. It shows only sources for which the host has accessible records. Choose a single date, the past 7 or 30 days, or a 13, 26 or 52 week calendar. Provider totals come from usage buckets. The thread list is a separate view of available activity timestamps, which may omit older activity.

- **Now** shows running and waiting times. **Needs you** filters for approvals and questions. Hover a row for activity and click its project or group label to focus. **Esc** clears that focus without changing the saved project selection.
- **New drafts** show recent threads for the project and the current checkout when available. Quota projections use recent provider observations. Treat them as estimates.

## Recovery

- **Blank window or crash** — use **View → Restore Bundled Frontend**, which belongs to the desktop app and remains available if the page fails.
- **Different desktop version** — restore the bundled frontend and check for a newer compatible release. Never patch over an active build directory.
- **No usage figures** — check T3's own Usage page and the connected environment's diagnostic permissions. The frontend cannot create missing history.
- **Build failed** — check `node --version`, `git --version`, `vp --version`, disk space and network access. An upstream hash mismatch is a reason to stop. A new run uses a fresh temporary checkout.
- **Theme only** — change it independently in Settings. Changing the frontend leaves installed theme choices and previously saved thread metadata intact.

## Ask an agent

```text
I want the optional Golden Spring Home and Usage frontend.
Check https://github.com/abdullah1854/golden-spring at tag v1.1.0.
Follow AGENTS.md and frontend/README.md. Verify that my desktop version
matches the pinned tag. Build locally in a new folder. Report the output
path and rollback steps. Leave the desktop trust decision to me.
Keep optional summaries off. Do not edit my existing frontend, credentials, settings or thread groups.
```

Upstream source is distributed under the [MIT license](LICENSE.upstream). Generated builds retain the third-party notices. Project and product names belong to their respective owners.
