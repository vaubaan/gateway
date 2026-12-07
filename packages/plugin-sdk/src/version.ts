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
export const SDK_VERSION = '2.0.0';

/**
 * The first SDK whose run-time contract this one keeps (ADR
 * plugin-sdk-1-0-keeps-the-0-9-4-contract): a host of this SDK also loads a build whose
 * range lies between this version and its own. 2.0 refuses more at `definePlugin` and
 * adds optional fields the host reads when present (a guide's `noPermissionChoice`, an
 * `oauth2` way's `scopeUses`): what a host reads of a build is unchanged (amendment
 * 2026-12-07).
 */
export const SDK_CONTRACT_SINCE = '0.9.4';

/**
 * The range a plugin built with the SDK `sdkVersion` declares
 * (`peerDependencies["@vaubaan/plugin-sdk"]`): from 1.0 a build also names the 0.9.4
 * contract and every earlier major that keeps it, so a gateway still on one of them loads
 * it. Pure.
 */
export function sdkBuildRange(sdkVersion: string): string {
  const major = Number.parseInt(sdkVersion, 10);
  if (!(major >= 1)) return `^${sdkVersion}`;
  const earlier = Array.from({ length: major - 1 }, (_, i) => `^${i + 1}.0.0`);
  return [`^${SDK_CONTRACT_SINCE}`, ...earlier, `^${sdkVersion}`].join(' || ');
}
