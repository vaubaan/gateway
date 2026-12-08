/**
 * A secret's value sealed for GitHub : libsodium's sealed box
 * (`crypto_box_seal` : X25519, XSalsa20-Poly1305, a BLAKE2b nonce) under the
 * repository's public key, base64, as GitHub's REST API takes it
 * (`PUT /repos/{owner}/{repo}/actions/secrets/{name}`, `encrypted_value`).
 * Only the holder of the repository's secret key — GitHub — opens it.
 *
 * libsodium-wrappers-sumo is the library the gateway already uses
 * (ADR per-org-encryption-app-level), pinned exactly ; bundled into the
 * plugin's archive (pure JavaScript and WebAssembly, no native addon).
 *
 * Nothing here logs, throws or returns the clear value.
 */

import { UpstreamProtocolError } from '@vaubaan/plugin-sdk';
import sodium from 'libsodium-wrappers-sumo';

/** `value` sealed under `publicKeyBase64` (GitHub's `key`), base64 : what GitHub stores. */
export async function sealForGithub(value: string, publicKeyBase64: string): Promise<string> {
  await sodium.ready;
  let key: Uint8Array;
  try {
    key = sodium.from_base64(publicKeyBase64, sodium.base64_variants.ORIGINAL);
  } catch {
    throw new UpstreamProtocolError(
      "GitHub's public key for the repository's secrets is not base64; nothing sent.",
    );
  }
  if (key.length !== sodium.crypto_box_PUBLICKEYBYTES) {
    throw new UpstreamProtocolError(
      `GitHub's public key for the repository's secrets is ${key.length} bytes, not ${sodium.crypto_box_PUBLICKEYBYTES}; nothing sent.`,
    );
  }
  const sealed = sodium.crypto_box_seal(sodium.from_string(value), key);
  return sodium.to_base64(sealed, sodium.base64_variants.ORIGINAL);
}
