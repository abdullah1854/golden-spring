# Golden Spring installation for agents

Use the scope the user asked for. The theme and frontend are independent. Keep existing drafts, server settings, active threads, and other themes intact. Never copy a user's configuration, conversations, usage records or credentials into this repository.

## Theme

1. Identify the target machine and local T3 instance. Use its installed `t3` command or the executable at `$HOME/.t3/bin/t3`. Check `t3 theme show`. Record the existing theme for rollback. If the user wants a single-device import, use the Appearance UI. The environment command can switch other local clients.
2. For v1.0.1 use [golden-spring.json](https://github.com/abdullah1854/golden-spring/releases/download/v1.0.1/golden-spring.json). Download over HTTPS into a fresh directory with the exact filename. If using this tagged checkout, use the file in its root.
3. Verify SHA-256 `d5bc388e2b0b64eb1f96d8c18886ddc38f5d26651085d7a428343346e6976864`. A mismatch, a login page or an incomplete file means stop before installation. This is data. Never execute it as a script.
4. If a different personal theme already uses `golden-spring`, preserve it. Back it up with the user's permission or install under a fresh ID with `t3 theme set --id golden-spring-2027 /absolute/path/to/golden-spring.json`. If the same file is already selected, skip the write.
5. Run `t3 theme set /absolute/path/to/golden-spring.json`, then `t3 theme show`. Report the selected ID and how to switch back. Preserve the light/dark preference. A theme-only install needs no build, backend, restart or direct edit of T3 settings.
6. If inspecting the UI is permitted, check a blank draft, one open thread, and a background run. Do not send a test message. If the host rejects the CSS length, keep the prior theme and explain the version requirement.

## Optional frontend

Only follow these steps when the user asks for the optional Home and Usage frontend.

1. Check **About T3 Code** on the target desktop. The reviewed base is `v0.1.16-nightly.20261210.6030`, commit `55b977f806d2c55731f7b7b85b34e3b2659b7580`. If it differs, report the mismatch and keep the installed frontend unchanged. Do not change the app version on the user's behalf.
2. Read [frontend/README.md](frontend/README.md). Review [the build helper](frontend/build.ts), [the patch](frontend/changes.patch) and [Home sources](frontend/home/). The build downloads upstream source and dependencies. A custom frontend runs with desktop permissions.
3. Use a clean checkout of `https://github.com/abdullah1854/golden-spring.git` at tag `v1.0.1`. From its root run `node frontend/build.ts`. Use the existing Git, Node and Vite+ tools. The helper uses a new temporary checkout and a new output folder each time. It neither starts a server nor attaches a frontend.
4. Confirm that the exact output folder contains `index.html`, `assets/`, `spring.svg` and `third-party-licenses.json`. Give the user that absolute folder path. Leave **View → Use Custom Frontend… → Trust and Use** to the user. They should save any unsent work before switching.
5. After attachment, Home should open with Home and Usage tabs. A provider with records should have a calendar. Select a day and check its breakdown. Do not enable automatic filing or issue a bulk filing command as a test.
6. To roll back, choose **View → Restore Bundled Frontend**. If the user previously used a different custom build, reselect its original folder. Keep any in-use folder in place.
