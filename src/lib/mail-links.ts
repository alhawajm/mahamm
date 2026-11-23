const itemPath =
  /^\/(?:tasks\/[A-Za-z0-9_-]{1,128}|inbox\?tab=received&task=[A-Za-z0-9_-]{1,128})$/;

export function readMailReturnTo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value === "/" || itemPath.exec(value)?.[0] === value ? value : null;
}

function mailEntryPath(page: "/sign-in" | "/welcome", target: string | null) {
  const returnTo = readMailReturnTo(target);
  return returnTo ? `${page}?returnTo=${encodeURIComponent(returnTo)}` : page;
}

export function mailSignInPath(target: string | null): string {
  return mailEntryPath("/sign-in", target);
}

export function mailWelcomePath(target: string | null): string {
  return mailEntryPath("/welcome", target);
}
