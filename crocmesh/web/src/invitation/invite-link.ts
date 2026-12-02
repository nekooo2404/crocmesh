const MAX_CODE_LENGTH = 128;
const SAFE_CODE_PATTERN = /^[a-zA-Z0-9._-]{4,128}$/;

export interface ParsedInvite {
  readonly code: string;
  readonly source: 'fragment' | 'manual';
}

export function validateInviteCode(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CODE_LENGTH || !SAFE_CODE_PATTERN.test(trimmed)) {
    throw new Error('Invalid invite code format');
  }
  return trimmed;
}

/**
 * Builds a shareable invitation URL with the secret placed strictly in the URL fragment
 * (`#code=...`) so it is never sent to HTTP servers or recorded in server access logs.
 */
export function buildFragmentInviteUrl(baseUrl: string, rawCode: string): string {
  const code = validateInviteCode(rawCode);
  const url = new URL(baseUrl);
  url.searchParams.delete('code');
  url.hash = `code=${encodeURIComponent(code)}`;
  return url.toString();
}

/**
 * Parses an invitation code from a URL fragment (`#code=...`).
 * Intentionally ignores query string secrets (`?code=...`) for new CrocMesh links.
 */
export function parseFragmentInvite(hash: string): ParsedInvite | null {
  if (!hash || hash === '#') return null;
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(cleaned);
  const rawCode = params.get('code');
  if (!rawCode) return null;
  return {
    code: validateInviteCode(rawCode),
    source: 'fragment',
  };
}

/**
 * Reads an invite code from `window.location.hash` and immediately scrubs the fragment
 * from the browser URL via `history.replaceState` so the secret is not left in history.
 */
export function consumeInviteFromLocation(
  win: Pick<Window, 'location' | 'history'> = window,
): ParsedInvite | null {
  const parsed = parseFragmentInvite(win.location.hash);
  if (parsed && typeof win.history?.replaceState === 'function') {
    const cleanUrl = `${win.location.pathname}${win.location.search}`;
    win.history.replaceState(null, '', cleanUrl);
  }
  return parsed;
}
