import { describe, expect, it, vi } from 'vitest';
import {
  buildFragmentInviteUrl,
  consumeInviteFromLocation,
  parseFragmentInvite,
  validateInviteCode,
} from './invite-link';

describe('Fragment invitation security (TASK-106)', () => {
  it('places invite secret exclusively in the URL fragment and strips any query ?code=', () => {
    const link = buildFragmentInviteUrl(
      'https://crocmesh.example/?code=leaked&mode=recv',
      'abcd-1234-efgh-5678',
    );
    const parsed = new URL(link);

    expect(parsed.searchParams.get('code')).toBeNull();
    expect(parsed.searchParams.get('mode')).toBe('recv');
    expect(parsed.hash).toBe('#code=abcd-1234-efgh-5678');
  });

  it('rejects malformed, empty, or oversized invite codes', () => {
    expect(() => validateInviteCode('')).toThrow(/Invalid invite code/);
    expect(() => validateInviteCode('ab')).toThrow(/Invalid invite code/);
    expect(() => validateInviteCode('bad code with spaces')).toThrow(/Invalid invite code/);
    expect(() => validateInviteCode('../traversal')).toThrow(/Invalid invite code/);
    expect(() => validateInviteCode('a'.repeat(200))).toThrow(/Invalid invite code/);
  });

  it('consumes #code=... from window.location and immediately scrubs the URL fragment', () => {
    const replaceState = vi.fn();
    const fakeWindow = {
      location: {
        pathname: '/receive',
        search: '',
        hash: '#code=wxyz-5678-mnop-2345',
      } as Location,
      history: { replaceState } as unknown as History,
    };

    const result = consumeInviteFromLocation(fakeWindow);
    expect(result).toEqual({
      code: 'wxyz-5678-mnop-2345',
      source: 'fragment',
    });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/receive');
    expect(parseFragmentInvite('')).toBeNull();
  });
});
