/**
 * Token guides in tests : the words of a guide, for a plugin test that checks
 * what its guide says, and a complete `api-key` way for a test plugin whose
 * guide is not under test.
 */
import type {
  ApiKeyCredentialSpec,
  CredentialAlternative,
  CredentialField,
  TokenGuide,
} from '../credential.ts';

/**
 * Every step (its menu path, sentence, page, command) — the steps of each alternative first
 * when `alternatives` are given —, then how wide to grant and why, as one string.
 */
export function guideText(
  guide: TokenGuide,
  alternatives: readonly CredentialAlternative[] = [],
): string {
  const steps = [...alternatives.flatMap((alt) => alt.steps), ...guide.steps].flatMap((step) => [
    ...(step.path ?? []),
    step.do,
    step.url ?? '',
    step.code ?? '',
  ]);
  return [...steps, guide.reach.what, guide.reach.grant, guide.reach.why]
    .filter((part) => part !== '')
    .join(' ');
}

/**
 * A complete `api-key` way over `fields` : a guide whose service offers no
 * permission choice (so it covers any tool list) and a check at paste that names no account
 * and reads no expiry. For fixtures only; a shipped plugin writes its own.
 */
export function apiKeyCredentialFixture(
  fields: readonly CredentialField[],
  overrides: Partial<Omit<ApiKeyCredentialSpec, 'kind' | 'fields'>> = {},
): ApiKeyCredentialSpec {
  return {
    kind: 'api-key',
    label: 'API key',
    createUrl: 'https://service.example.com/keys',
    fields,
    guide: {
      steps: [{ do: 'Create a key and paste it here.' }],
      reach: {
        what: 'Key',
        grant: 'The whole account',
        why: 'Each mission narrows what an agent may do.',
      },
      permissions: [],
      noPermissionChoice: 'The key opens the whole account: the service offers no narrower one.',
      expiry: { kind: 'none', reason: 'Delete the key at the service to end the account.' },
      docsUrl: 'https://service.example.com/docs/keys',
    },
    verify: () => Promise.resolve({ account: null, expiresAt: null }),
    ...overrides,
  };
}
