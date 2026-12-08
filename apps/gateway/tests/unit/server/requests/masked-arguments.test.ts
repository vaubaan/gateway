/**
 * Arguments in the approval view. Secret arguments (`maskSecretArguments`): the
 * values a plugin declares secret are shown as a fingerprint, the keys stay.
 * Long values (`cutLongValues`, `shownArguments`): a string over 4096
 * characters, at any depth, is shown as its size, fingerprint and first 200
 * characters; a secret is masked before, never cut.
 */
import { createHash } from 'node:crypto';

import type { PluginRegistry } from '@vaubaan/plugin-sdk';
import { describe, expect, it } from 'vitest';

import {
  LONG_VALUE_CHARACTERS,
  LONG_VALUE_PREFIX,
  cutLongValues,
  cutValue,
  maskSecretArguments,
  maskedValue,
  shownArguments,
} from '../../../../src/server/requests/masked-arguments';

const registry = {
  get: (id: string) =>
    id === 'fly'
      ? { plugin: { secretArguments: { fly__set_secrets: ['values'] } } }
      : id === 'acme'
        ? { plugin: {} }
        : undefined,
} as unknown as Pick<PluginRegistry, 'get'>;

describe('maskSecretArguments', () => {
  it('masks every value of a secret object argument and keeps the names', () => {
    const shown = maskSecretArguments(registry, 'fly__set_secrets', {
      app: 'acme-gw',
      values: { VAUBAAN_MASTER_KEY: 's3cret', OTHER: '' },
    });
    expect(shown).toEqual({
      app: 'acme-gw',
      values: { VAUBAAN_MASTER_KEY: maskedValue('s3cret'), OTHER: maskedValue('') },
    });
    expect(JSON.stringify(shown)).not.toContain('s3cret');
  });

  it('the fingerprint is the start of the value SHA-256, enough to compare, not to read', () => {
    const digest = createHash('sha256').update('s3cret').digest('hex');
    expect(maskedValue('s3cret')).toBe(`[secret · sha256:${digest.slice(0, 12)}]`);
    expect(maskedValue('a')).not.toBe(maskedValue('b'));
  });

  it('masks strings nested in lists and objects, keeps other scalars', () => {
    expect(
      maskSecretArguments(registry, 'fly__set_secrets', {
        values: { list: ['x', 1, true, null], nested: { deep: 'y' } },
      }),
    ).toEqual({
      values: {
        list: [maskedValue('x'), 1, true, null],
        nested: { deep: maskedValue('y') },
      },
    });
  });

  it('leaves the arguments of other tools, plugins without masks and unknown tools as they are', () => {
    const args = { app: 'acme-gw', name: 'X' };
    expect(maskSecretArguments(registry, 'fly__unset_secret', args)).toBe(args);
    expect(maskSecretArguments(registry, 'acme__do', args)).toBe(args);
    expect(maskSecretArguments(registry, 'nope__do', args)).toBe(args);
    expect(maskSecretArguments(registry, 'malformed', args)).toBe(args);
    expect(maskSecretArguments(registry, 'fly__set_secrets', null)).toBeNull();
  });
});

describe('cutLongValues', () => {
  const sha12 = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);

  it('a value over 4096 characters shows its size, the start of its SHA-256 and its first 200 characters', () => {
    const long = 'A'.repeat(LONG_VALUE_CHARACTERS + 1);
    expect(LONG_VALUE_CHARACTERS).toBe(4096);
    expect(cutValue(long)).toBe(`[4.1 KB, sha256:${sha12(long)}] ${'A'.repeat(200)}…`);
    const file = 'aGk='.repeat(350_000);
    const shown = String(cutLongValues(file));
    expect(shown).toBe(`[1.4 MB, sha256:${sha12(file)}] ${file.slice(0, LONG_VALUE_PREFIX)}…`);
    expect(shown).not.toContain('secret');
  });

  it('a value of 4096 characters or fewer is shown in full, other scalars as they are', () => {
    const edge = 'b'.repeat(LONG_VALUE_CHARACTERS);
    const args = { edge, short: 'x', n: 1, ok: true, none: null };
    expect(cutLongValues(args)).toEqual(args);
  });

  it('cuts long strings at any depth and keeps the keys', () => {
    const long = 'c'.repeat(5000);
    expect(
      cutLongValues({ files: [{ name: 'app.zip', content: long }], [long.slice(0, 10)]: 1 }),
    ).toEqual({
      files: [{ name: 'app.zip', content: cutValue(long) }],
      cccccccccc: 1,
    });
  });

  it('the size counts UTF-8 bytes, the prefix never ends on half a character', () => {
    const long = `${'d'.repeat(199)}${'😀'.repeat(3000)}`;
    const shown = cutValue(long);
    expect(shown).toContain(`[12 KB, sha256:${sha12(long)}] `);
    expect(shown.endsWith(`${'d'.repeat(199)}…`)).toBe(true);
  });

  it('a secret argument stays masked, never cut: secret masking comes first', () => {
    const secret = 's'.repeat(10_000);
    const big = 'e'.repeat(10_000);
    const shown = shownArguments(registry, 'fly__set_secrets', {
      app: big,
      values: { KEY: secret },
    }) as { app: string; values: { KEY: string } };
    expect(shown.values.KEY).toBe(maskedValue(secret));
    expect(shown.app).toBe(cutValue(big));
    expect(JSON.stringify(shown)).not.toContain('s'.repeat(LONG_VALUE_PREFIX));
  });
});
