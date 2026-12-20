/**
 * The gateway admits the scopes of `packages/oauth-providers`; an enrolled
 * broker refuses with `invalid_scope` every scope its released image does not
 * list. A table that changes on main without a broker release leaves every
 * gateway asking for scopes no broker serves: `Files.ReadWrite` and `drive`
 * waited from 2.0.0-alpha.33 to broker 0.6.0 (2026-12-03).
 *
 * `provider-table-releases.json` records, per broker version, the SHA-256 of
 * the table its image runs. Changing the table means a new entry: the bumped
 * `package.json` version and the new digest, then the `oauth-broker-v<version>`
 * tag and its deployment (docs/handbook/oauth-broker.md, "Releasing"). A
 * release that keeps the table (a new base image) is recorded too, same digest.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

interface Release {
  readonly version: string;
  readonly providers_sha256: string;
}

const releases = JSON.parse(
  readFileSync(resolve(APP, 'provider-table-releases.json'), 'utf8'),
) as readonly Release[];
const packageVersion = (
  JSON.parse(readFileSync(resolve(APP, 'package.json'), 'utf8')) as { version: string }
).version;
const tableDigest = createHash('sha256')
  .update(readFileSync(resolve(APP, 'src/providers.ts')))
  .digest('hex');

function parts(version: string): readonly number[] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (match === null) throw new Error(`not a release version: ${version}`);
  return match.slice(1).map(Number);
}

function isAfter(later: string, earlier: string): boolean {
  const [a, b] = [parts(later), parts(earlier)];
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

describe('the provider table the broker releases', () => {
  const latest = releases.at(-1)!;

  it('is the table of the latest recorded release', () => {
    expect(
      tableDigest,
      `src/providers.ts changed since broker ${latest.version}: bump apps/oauth-broker/package.json ` +
        `and add {"version": <it>, "providers_sha256": "${tableDigest}"} to provider-table-releases.json`,
    ).toBe(latest.providers_sha256);
  });

  it('is recorded under the version package.json names', () => {
    expect(latest.version).toBe(packageVersion);
  });

  // A release that leaves the table as it was (a new base image) records the same digest.
  it('gets a higher version at each release', () => {
    for (const [i, release] of releases.entries()) {
      expect(release.providers_sha256).toMatch(/^[0-9a-f]{64}$/);
      if (i === 0) continue;
      const previous = releases[i - 1]!;
      expect(
        isAfter(release.version, previous.version),
        `${release.version} after ${previous.version}`,
      ).toBe(true);
    }
  });
});
