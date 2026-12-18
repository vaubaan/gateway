/**
 * Shape check of a mission draft arriving as JSON (the creation form, an agent's proposal
 * through its `vaubaan` account). It only answers "is this a draft?"; whether the draft may
 * be issued is `previewDraft`'s question. Unknown keys are refused so a typo never silently
 * drops a restriction.
 *
 * `missionDraftSchema` is also the input schema of the `vaubaan` plugin's mission tools: the
 * descriptions below are what an agent reads when it composes a draft, so they state the
 * rules of issuance, not only the types. A mission picks accounts and labels; the rights,
 * gates and quotas are the labels', set by the account's users.
 */
import { z } from 'zod';

import type { MissionDraft } from '../../lib/missions/model';

const MAX_ACCOUNTS = 32;
const MAX_LABELS = 64;

const text = z.string().min(1).max(300);

const accountSchema = z
  .object({
    account_id: text.optional().describe('Id of one of the user’s accounts (`list_my_accounts`).'),
    service: text
      .optional()
      .describe(
        'Instead of `account_id`, when the user holds exactly one usable account of that service.',
      ),
    labels: z
      .array(z.string().min(1).max(64))
      .max(MAX_LABELS)
      .optional()
      .describe(
        'The labels of the account the mission picks, by name (`list_my_accounts`): it reaches the resources the account’s rules put in them, with the rights the account’s users gave each. `*root` is the built-in label for the tools of the account as a whole (creations, lists across resources, repository-wide tools). Absent: every label of the account; pick fewer when the task needs less.',
      ),
  })
  .strict();

/** A mission draft: name, accounts with the labels picked, expiry. */
export const missionDraftSchema = z
  .object({
    name: z.string().max(1000).describe('What the mission is for, as the user will read it.'),
    accounts: z
      .array(accountSchema)
      .max(MAX_ACCOUNTS)
      .describe(
        'At least one account; several accounts of one service are allowed, a call runs with the one holding the resource it names.',
      ),
    expires_at: z
      .string()
      .max(64)
      .nullable()
      .describe('ISO-8601 instant in the future, or null for a mission that does not expire.'),
  })
  .strict();

export type ParsedDraft =
  | { readonly ok: true; readonly draft: MissionDraft }
  | { readonly ok: false; readonly problems: readonly string[] };

export function parseMissionDraft(raw: unknown): ParsedDraft {
  const result = missionDraftSchema.safeParse(raw);
  if (result.success) return { ok: true, draft: result.data };
  return {
    ok: false,
    problems: result.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    }),
  };
}
