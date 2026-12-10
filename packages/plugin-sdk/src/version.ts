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
export const SDK_VERSION = '3.5.0';

/**
 * The first SDK whose run-time contract this one keeps (ADR
 * plugin-sdk-1-0-keeps-the-0-9-4-contract): a host of this SDK also loads a build whose
 * range lies between this version and its own. 3.0 breaks the contract: a host reads a
 * build's `paths` declaration (its levels, its service labels) where 2.x read
 * `resourceNoun` and `envOf`, so a 3.x host loads 3.x builds only (ADR
 * a-plugin-declares-levels-labels-and-rule-names-on-its-paths).
 */
export const SDK_CONTRACT_SINCE = '3.0.0';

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
