/**
 * The catalog version a gateway takes (intent "Install the newest catalog version my gateway
 * can run"): the newest the index lists for an SDK range this gateway runs, never below the
 * version this release knows unless an advisory names it; withdrawn when advisories name
 * every listed version and the known one.
 */
import { describe, expect, it } from 'vitest';

import { catalogVersionFor, listedRangeRefused } from './catalog-floor';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const K = 'c'.repeat(64);
const listed = (...versions: [version: string, sdk: string][]) => ({
  versions: versions.map(([version, sdk]) => ({
    version,
    sha256: version.endsWith('1') ? A : B,
    sdk,
  })),
});

describe('the catalog version a gateway takes', () => {
  const known = { version: '4.2.0', sha256: K };

  it('takes the newest listed version whose SDK range this gateway runs', () => {
    const index = listed(['4.6.0', '^3.4.0'], ['4.5.1', '^3.0.0'], ['4.4.0', '^1.1.0']);
    expect(catalogVersionFor(index, known, '3.3.0')).toEqual({ version: '4.5.1', sha256: A });
    // Not plain semver: the SDK contract since 5.0.0 lets a 5.2 host run a 5.0 build…
    expect(catalogVersionFor(listed(['4.6.0', '^5.0.0']), known, '5.2.0')).toMatchObject({
      version: '4.6.0',
    });
    // …and a 5.0 host no 4.x build: 5.0 starts the contract (the resource tree).
    expect(catalogVersionFor(listed(['4.6.0', '^4.0.0']), known, '5.0.0')).toEqual(known);
  });

  it('never goes below the version this release knows, and takes its pinned digest', () => {
    expect(catalogVersionFor(listed(['4.1.0', '^3.0.0']), known, '3.3.0')).toEqual({
      version: '4.2.0',
      sha256: K,
    });
    expect(catalogVersionFor(listed(['4.2.0', '^3.0.0']), known, '3.3.0')).toEqual({
      version: '4.2.0',
      sha256: K,
    });
    expect(catalogVersionFor(listed(['4.9.0', '^9.0.0']), known, '3.3.0')).toEqual({
      version: '4.2.0',
      sha256: K,
    });
  });

  const advisory = (id: string, affected: string) => ({ id, affected });

  it('when some listed versions are not advised, takes the newest of them this gateway runs', () => {
    const index = listed(['4.5.1', '^3.0.0'], ['4.4.1', '^3.0.0']);
    expect(
      catalogVersionFor(index, undefined, '3.3.0', [advisory('VBN-1', '>=4.5.0 <4.5.2')]),
    ).toEqual({ version: '4.4.1', sha256: A });
    expect(
      catalogVersionFor(index, undefined, '3.3.0', [advisory('VBN-1', 'not a range')]),
    ).toMatchObject({ version: '4.5.1' });
  });

  it('when an advisory names every listed version, the plugin is withdrawn by that advisory', () => {
    const index = listed(['4.5.1', '^3.0.0'], ['4.4.1', '^9.0.0']);
    expect(catalogVersionFor(index, undefined, '3.3.0', [advisory('VBN-7', '<5.0.0')])).toEqual({
      withdrawn: { newest: '4.5.1', advisories: ['VBN-7'] },
    });
    // Several advisories: each that names a listed version, once, in the feed's order.
    expect(
      catalogVersionFor(index, undefined, '3.3.0', [
        advisory('VBN-2', '4.5.1'),
        advisory('VBN-9', '>=9.0.0'),
        advisory('VBN-3', '<4.5.0'),
        advisory('VBN-2', '4.5.1'),
      ]),
    ).toEqual({ withdrawn: { newest: '4.5.1', advisories: ['VBN-2', 'VBN-3'] } });
  });

  it('when an advisory names the known version, takes the newest compatible version no advisory names, even below it', () => {
    const index = listed(['4.5.1', '^3.0.0'], ['4.1.1', '^3.0.0'], ['4.0.0', '^3.0.0']);
    expect(catalogVersionFor(index, known, '3.3.0', [advisory('VBN-7', '>=4.2.0 <5.0.0')])).toEqual(
      { version: '4.1.1', sha256: A },
    );
    // A version this gateway cannot run is passed over for an older one it runs.
    const newer = listed(['4.6.1', '^9.0.0'], ['4.0.0', '^3.0.0']);
    expect(catalogVersionFor(newer, known, '3.3.0', [advisory('VBN-7', '4.2.0')])).toEqual({
      version: '4.0.0',
      sha256: B,
    });
  });

  it('when an advisory names the known version and every listed one, the plugin is withdrawn', () => {
    const index = listed(['4.1.1', '^3.0.0']);
    expect(
      catalogVersionFor(index, known, '3.3.0', [
        advisory('VBN-4', '4.2.0'),
        advisory('VBN-5', '<4.2.0'),
      ]),
    ).toEqual({ withdrawn: { newest: '4.2.0', advisories: ['VBN-4', 'VBN-5'] } });
  });

  it('when the index lists no versions and an advisory names the known version, the plugin is withdrawn', () => {
    expect(catalogVersionFor({}, known, '3.3.0', [advisory('VBN-4', '4.2.0')])).toEqual({
      withdrawn: { newest: '4.2.0', advisories: ['VBN-4'] },
    });
    // An advisory about other versions leaves the known one.
    expect(catalogVersionFor({}, known, '3.3.0', [advisory('VBN-4', '<4.0.0')])).toEqual({
      version: '4.2.0',
      sha256: K,
    });
  });

  it('takes the known version alone when the index was not read or lists no versions', () => {
    expect(catalogVersionFor(undefined, known, '3.3.0')).toEqual({ version: '4.2.0', sha256: K });
    expect(catalogVersionFor({}, known, '3.3.0')).toEqual({ version: '4.2.0', sha256: K });
    expect(catalogVersionFor(undefined, undefined, '3.3.0')).toBeNull();
  });

  it('names the newest listed version and its range when none runs here', () => {
    const index = listed(['0.3.0', '^4.0.0'], ['0.2.0', '^0.9.4']);
    expect(catalogVersionFor(index, undefined, '3.3.0')).toEqual({
      none: { newest: '0.3.0', sdk: '^4.0.0' },
    });
  });
});

describe('the range of a version asked for by name', () => {
  it('is refused when the index lists that version for an SDK this gateway does not run', () => {
    const index = listed(['0.3.0', '^4.0.0'], ['0.2.1', '^3.0.0']);
    expect(listedRangeRefused(index, '0.3.0', '3.3.0')).toBe('^4.0.0');
    expect(listedRangeRefused(index, '0.2.1', '3.3.0')).toBeNull();
    expect(listedRangeRefused(index, '9.9.9', '3.3.0')).toBeNull();
    expect(listedRangeRefused(undefined, '0.3.0', '3.3.0')).toBeNull();
  });
});
