/**
 * Host-agnostic HTTP handlers of the share acts (`Request → Response`, never
 * `next`). The Next route handlers under `src/app/(app)/accounts/[id]/shares/**`
 * are one-line adapters over these.
 *
 *   POST /accounts/<id>/shares                    share the whole account with a person or a team
 *   POST /accounts/<id>/shares/<shareId>/revoke   revoke (terminal)
 *
 * Every one requires a user session and passes the origin check (spec §6), and
 * answers to whoever holds the account, its owner or a holder through a share:
 * there is one level of rights. A holder has no account page, so each answer
 * sends them back to their row under "Shared with you" (`heldPath`).
 * The form names the target and nothing else: a share gives the whole account.
 *
 * A share that would bring orphaned missions back is not made on the first
 * post (spec §2.3): the dialog comes back with their names, and the share is
 * made by the post that carries one `restore` value per mission it listed. A
 * mission that became restorable in between was not read: the dialog comes
 * back once more, with the list of that instant.
 */
import { guardMutation, refusalResponse, type Authenticator, type RefusalWording } from '../auth';
import { notAFormResponse, readForm } from '../http/form';
import { actorOf, accountPath, ACCOUNTS_PATH } from '../accounts';
import type { Logger } from '../logging';
import { createNoticeRedirect, type Notice, type NoticeStore } from '../notices';
import { SHARE_ERROR_MESSAGES, ShareError } from './errors';
import { SHARE_CONFIRM_PARAM, type PendingShareStore } from './pending';
import type { HoldBasis, ShareInput, ShareService, ShareTargetInput } from './service';

/** Form field names of the Share dialog. */
export const SHARE_FIELDS = {
  targetKind: 'target_kind',
  email: 'target_email',
  group: 'target_group',
  /** One value per orphaned mission the owner was shown and agrees to bring back. */
  restore: 'restore',
} as const;

const SEE_OTHER = 303;

const USER_REFUSALS: RefusalWording = {
  field: 'reason',
  noSession: 'no session',
  forbidden: 'accounts are shared by users; sign in through the IdP',
};

export interface ShareHandlerDeps {
  readonly publicUrl: URL;
  readonly authenticator: Authenticator;
  readonly shares: ShareService;
  readonly notices: NoticeStore;
  readonly pending: PendingShareStore;
  readonly logger: Logger;
}

export interface ShareHandlers {
  share(request: Request, accountId: string): Promise<Response>;
  revoke(request: Request, accountId: string, shareId: string): Promise<Response>;
}

/** The Share dialog of an account. */
export function sharePath(accountId: string): string {
  return `${accountPath(accountId)}/share`;
}

/** The anchor of the accounts a person holds through a share, on the accounts page. */
export const SHARED_WITH_YOU = 'shared-with-you';

/** Where the account is read by whoever holds it: the owner's page, or the "Shared with you" row. */
export function heldPath(accountId: string, basis: HoldBasis): string {
  return basis === 'owner' ? accountPath(accountId) : `${ACCOUNTS_PATH}#${SHARED_WITH_YOU}`;
}

export function createShareHandlers(deps: ShareHandlerDeps): ShareHandlers {
  const redirectWithNotice = createNoticeRedirect(deps, ACCOUNTS_PATH);

  function failure(err: unknown, title: string): Notice {
    if (err instanceof ShareError) {
      return { tone: 'danger', title, lines: [SHARE_ERROR_MESSAGES[err.code]] };
    }
    deps.logger.error('shares: unexpected failure', {
      detail: err instanceof Error ? err.message : String(err),
    });
    return {
      tone: 'danger',
      title,
      lines: ['An unexpected error occurred. The log of the gateway has the detail.'],
    };
  }

  return {
    async share(request, accountId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, USER_REFUSALS);
      const { principal } = guard;
      const form = await readForm(request);
      if (!form) return notAFormResponse();
      const input: ShareInput = { target: targetOf(form) };
      try {
        const actor = actorOf(principal);
        // The same refusals as the share itself, then what it would bring back.
        const forecast = await deps.shares.forecast(actor, accountId, input);
        const read = new Set(values(form, SHARE_FIELDS.restore));
        if (forecast.restores.some((mission) => !read.has(mission.id))) {
          const id = await deps.pending.put(principal.sessionId, { accountId, input });
          return confirmationRedirect(accountId, id);
        }
        const outcome = await deps.shares.share(actor, accountId, input);
        const holder = holderOf(outcome.targetLabel);
        if (!outcome.created) {
          return await redirectWithNotice(principal.sessionId, heldPath(accountId, outcome.basis), {
            tone: 'info',
            title: 'Already shared',
            lines: [`${holder} already holds this account. Nothing changed.`],
          });
        }
        const lines = [
          `${holder} may now use this account in their missions, and share it on, as you do.`,
        ];
        if (outcome.restored > 0) lines.push(restoredLine(outcome.restored));
        return await redirectWithNotice(principal.sessionId, heldPath(accountId, outcome.basis), {
          tone: 'success',
          title: 'Account shared',
          lines,
        });
      } catch (err) {
        const missing = err instanceof ShareError && err.code === 'not-found';
        return redirectWithNotice(
          principal.sessionId,
          missing ? ACCOUNTS_PATH : sharePath(accountId),
          failure(err, 'Not shared'),
        );
      }
    },

    async revoke(request, accountId, shareId) {
      const guard = await guardMutation(request, deps, 'user');
      if (!guard.ok) return refusalResponse(guard, USER_REFUSALS);
      const { principal } = guard;
      try {
        const outcome = await deps.shares.revoke(actorOf(principal), shareId, accountId);
        const lines = [
          `${holderOf(outcome.targetLabel)} can no longer use this account in their missions.`,
        ];
        if (outcome.partsLost > 0) lines.push(partsLostLine(outcome.partsLost));
        if (outcome.orphaned > 0) lines.push(orphanedLine(outcome.orphaned));
        if (outcome.orphaned === 0 && outcome.partsLost === 0) {
          lines.push('No running mission depended on it.');
        }
        const back = heldPath(outcome.share.accountId, outcome.basis);
        return await redirectWithNotice(principal.sessionId, back, {
          tone: 'success',
          title: 'Share removed',
          lines,
        });
      } catch (err) {
        const missing = err instanceof ShareError && err.code === 'not-found';
        return redirectWithNotice(
          principal.sessionId,
          missing ? ACCOUNTS_PATH : sharePath(accountId),
          failure(err, 'Share not removed'),
        );
      }
    },
  };
}

/** Back to the dialog, which lists what the share would bring back. Nothing was stored. */
function confirmationRedirect(accountId: string, pendingId: string): Response {
  const query = new URLSearchParams({ [SHARE_CONFIRM_PARAM]: pendingId });
  return new Response(null, {
    status: SEE_OTHER,
    headers: {
      Location: `${sharePath(accountId)}?${query.toString()}`,
      'Cache-Control': 'no-store',
    },
  });
}

function values(form: FormData, name: string): string[] {
  return form.getAll(name).filter((value): value is string => typeof value === 'string');
}

function orphanedLine(count: number): string {
  return `${count} ${count === 1 ? 'mission that depended on it is' : 'missions that depended on it are'} stopped and ${count === 1 ? 'refuses' : 'refuse'} every call, until the account is shared again.`;
}

function partsLostLine(count: number): string {
  return `${count} ${count === 1 ? 'mission' : 'missions'} no longer ${count === 1 ? 'uses' : 'use'} this account and ${count === 1 ? 'keeps' : 'keep'} running on ${count === 1 ? 'its' : 'their'} other accounts, until the account is shared again.`;
}

function restoredLine(count: number): string {
  return `${count} ${count === 1 ? 'mission is' : 'missions are'} covered again on this account and ${count === 1 ? 'serves' : 'serve'} calls through it from now on, with ${count === 1 ? 'its' : 'their'} limits as they were.`;
}

/** "the Platform team": the service labels a group `group <name>`; a person keeps their email. */
function holderOf(targetLabel: string): string {
  return targetLabel.startsWith('group ')
    ? `The ${targetLabel.slice('group '.length)} team`
    : targetLabel;
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

function targetOf(form: FormData): ShareTargetInput {
  return field(form, SHARE_FIELDS.targetKind) === 'group'
    ? { kind: 'group', groupId: field(form, SHARE_FIELDS.group) }
    : { kind: 'user', email: field(form, SHARE_FIELDS.email) };
}
