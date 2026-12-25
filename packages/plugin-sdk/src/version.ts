/**
 * The version of this copy of the SDK.
 *
 * ADR plugins-bundled-or-pinned-by-the-operator : a pinned plugin declares the
 * SDK range it was built against (`peerDependencies["@vaubaan/plugin-sdk"]`
 * of its `package.json`) and the host refuses to start when its own SDK is
 * outside that range. This is the host's side of the check, and what
 * `scripts/build-plugin-bundle.mjs` writes as the range of a bundle (`^`).
 *
 * Always equal to `version` in `packages/plugin-sdk/package.json` (a test
 * checks it) : bump both together (docs/handbook/plugin-sdk.md "Versions of
 * the SDK").
 */
export const SDK_VERSION = '6.1.0';

/**
 * The first SDK whose run-time contract this one keeps (ADR
 * plugin-sdk-1-0-keeps-the-0-9-4-contract): a host of this SDK also loads a build whose
 * range lies between this version and its own. 3.0 breaks the contract: a host reads a
 * build's `paths` declaration (its levels, its service labels) where 2.x read
 * `resourceNoun` and `envOf`, so a 3.x host loads 3.x builds only (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths). 4.0 breaks it again (labels
 * Lot 7): a 4.0 build declares what only a 4.0 host reads (`open` tools, rule fields,
 * presets, single resources, Railway's environments) and no longer `suggest`, so a 3.x host
 * refuses 4.x builds and a 4.x host 3.x builds, which it replaces from the catalog at start.
 * 5.0 breaks it again (ADR a-plugin-declares-its-resource-tree-from-root): a 5.0 build declares
 * its tree (`paths.root`, a level on every macro-action) and no `open` tools, so a 4.x host
 * refuses 5.x builds and a 5.x host 4.x builds. 6.0 breaks it again (ADR
 * plugin-sdk-6-declares-resource-types-actions-and-parts): a 6.0 build declares resource types
 * and actions and splits a call into parts, which only a 6.x host reads, so a 5.x host refuses
 * 6.x builds and a 6.x host 5.x builds, which it replaces from the catalog at start.
 */
export const SDK_CONTRACT_SINCE = '6.0.0';

/**
 * The range a plugin built with the SDK `sdkVersion` declares
 * (`peerDependencies["@vaubaan/plugin-sdk"]`): from `SDK_CONTRACT_SINCE` on, the majors of
 * the contract up to its own, so a host of an earlier major of the same contract loads
 * it; `^<sdkVersion>` alone before 1.0 or when its major starts the contract. Pure.
 */
export function sdkBuildRange(sdkVersion: string): string {
  const major = Number.parseInt(sdkVersion, 10);
  const since = Number.parseInt(SDK_CONTRACT_SINCE, 10);
  if (!(major >= 1) || major <= since) return `^${sdkVersion}`;
  const earlier = Array.from({ length: major - since }, (_, i) =>
    i === 0 ? `^${SDK_CONTRACT_SINCE}` : `^${since + i}.0.0`,
  );
  return [...earlier, `^${sdkVersion}`].join(' || ');
}
