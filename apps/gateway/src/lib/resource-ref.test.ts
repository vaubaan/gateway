import { describe, expect, it } from 'vitest';

import { shortRef } from './resource-ref';

describe('shortRef — a ref shown with no name known', () => {
  it("cuts each opaque identifier of Railway's project:environment ref", () => {
    expect(
      shortRef('9d6150be-44bd-4da4-bfe8-72522840f9d3:1dc0622b-59c7-4ece-b3cd-877d6412f23f'),
    ).toBe('9d6150be…:1dc0622b…');
  });

  it('cuts a long id with letters and digits, a Vercel project and a Cloudflare zone', () => {
    expect(shortRef('prj_Bkj3ov2C1NfakdYWSVzOxPqorQY2:production')).toBe('prj_Bkj3…:production');
    expect(shortRef('759fd15e185ab07099d10a923ed0d3fb')).toBe('759fd15e…');
  });

  it('keeps whole what a person reads: a repository, a branch, a short id, a name', () => {
    for (const ref of [
      'acme/app',
      'acme/app:feature/very-long-branch-name-2026',
      'prj_web',
      'sescafzdvfsayujcsnnn',
      'vaubaan-oauth-broker',
    ]) {
      expect(shortRef(ref)).toBe(ref);
    }
  });
});
