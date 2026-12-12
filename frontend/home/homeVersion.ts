export function homeVersionMismatch(frontend: string | undefined, desktop: string | undefined) {
  if (!frontend || !desktop || frontend === "0.0.0" || desktop === "0.0.0" || frontend === desktop)
    return null;
  return { frontend, desktop };
}

export function frontendRecoverySteps(version: string) {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Fixed English text for a portable recovery note.
  return `T3 Code version ${version} differs from the Golden Spring build. Save any drafts and choose View → Restore Bundled Frontend. Check https://github.com/abdullah1854/golden-spring/releases for a compatible release before attaching a new build.`;
}
