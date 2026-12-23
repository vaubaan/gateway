/**
 * The items a migration cleared, read again at the start (handbook services/github,
 * "After the update to github 6.0.0"). A plugin whose items are named under their parent
 * (`refUnderParent`: GitHub's branches, `acme/app:main`) needs them listed to check a call
 * that defaults to one (a read with no `ref`, a merge with no `base`); migration 0050
 * deleted the repository rows and left the branches to the next discovery.
 *
 * So, at every start, after the migrations, each serving account of such a plugin that
 * lists no item is discovered once, in the background: the start never waits for it and
 * never stops on it. Each discovery is given `ITEMS_AT_START_TIMEOUT_MS`; past it the
 * account is said timed out (the discovery itself goes on, under its own deadline, and
 * lists the items if they come). Cheap: an account that lists items is never read here,
 * so after the first start of an update this reads nothing, but a repository with no
 * branch at all.
 *
 * While an account's discovery runs, and after it failed until a refresh lists its items,
 * a call through it that the missing items make the gateway refuse says why, in one
 * sentence (`itemsPendingSentence`), at once: the call never waits for the discovery.
 */
import type { PluginRegistry, ResourceType } from '@vaubaan/plugin-sdk';

import type { Logger } from '../logging';
import type { AccountsRepo } from '../store';
import type { AccountRecord } from '../store/types';
import type { AccountService, AutomaticRefresh } from './service';
import { CREDENTIAL_REJECTED, SERVICE_TIMED_OUT, SERVICE_UNREACHABLE } from './failure-reason';
import { isHostAccount } from './host-account';
import { accountPublicFields } from './mapping';

/**
 * How long a start waits for one account's discovery before it says the network did not
 * answer in time. Under `DISCOVERY_TIMEOUT_MS` (30 s), the deadline of the discovery itself.
 */
export const ITEMS_AT_START_TIMEOUT_MS = 20_000;

/** Why the items of an account are not listed yet. */
export type ItemsAtStartCause = 'timeout' | 'network' | 'key-refused' | 'other';

/** Where an account's start-time discovery stands, while its items are not listed. */
export type ItemsAtStartState =
  | { readonly kind: 'reading' }
  | { readonly kind: 'failed'; readonly cause: ItemsAtStartCause; readonly reason: string };

/** What the sentence names: the items' word and what they are of. */
interface Named {
  /** The plural word of the items (`branches`). */
  readonly items: string;
  /** What they are of (`acme/app`). */
  readonly of: string;
  /** The service (`GitHub`). */
  readonly service: string;
}

/**
 * The type whose items this start reads again: the first listed type a plugin names under
 * its parent (`refUnderParent`: GitHub's branches, Railway's and Vercel's environments); a
 * correspondent type is never listed, the calls name its people (Brevo's recipients).
 * `undefined` when it has none. Pure.
 */
export function itemsUnderParentOf(plugin: {
  readonly resourceTypes?: readonly ResourceType[];
}): ResourceType | undefined {
  return (plugin.resourceTypes ?? []).find(
    (type) => type.refUnderParent === true && type.correspondent !== true,
  );
}

/** The sentence of a call refused while an account's items are not listed. Pure. */
export function itemsPendingSentence(state: ItemsAtStartState, named: Named): string {
  const subject = `The ${named.items} of ${named.of}`;
  if (state.kind === 'reading') {
    return `${subject} are still being read after the gateway's update, and this call needs them: call again in a moment, or refresh from the account page.`;
  }
  const lead = `${subject} could not be read after the gateway's update`;
  switch (state.cause) {
    case 'timeout':
      return `${lead}: the network did not answer in time. Refresh from the account page, then call again.`;
    case 'network':
      return `${lead}: the network could not reach ${named.service}. Refresh from the account page, then call again.`;
    case 'key-refused':
      return `${lead}: ${named.service} refused the account's key. A user reconnects the account from Accounts, then refreshes from the account page.`;
    default:
      return `${lead}: ${state.reason}. Refresh from the account page, then call again.`;
  }
}

/** The cause of a discovery that did not list the items, from its outcome. Pure. */
export function causeOf(outcome: AutomaticRefresh | null): ItemsAtStartState | null {
  if (outcome === null) {
    return { kind: 'failed', cause: 'other', reason: 'the discovery did not run' };
  }
  const error = outcome.record.error;
  if (outcome.record.ok) return null;
  if (outcome.expired || error?.startsWith(CREDENTIAL_REJECTED) === true) {
    return { kind: 'failed', cause: 'key-refused', reason: error ?? CREDENTIAL_REJECTED };
  }
  if (error === SERVICE_TIMED_OUT) return { kind: 'failed', cause: 'timeout', reason: error };
  if (error === SERVICE_UNREACHABLE) return { kind: 'failed', cause: 'network', reason: error };
  return { kind: 'failed', cause: 'other', reason: error ?? 'the discovery failed' };
}

export interface ItemsAtStartDeps {
  readonly accounts: Pick<AccountsRepo, 'list' | 'listResources' | 'getById'>;
  readonly registry: Pick<PluginRegistry, 'get'>;
  readonly service: Pick<AccountService, 'refreshOnItsOwn'>;
  readonly logger: Logger;
  /** Tests: another deadline. */
  readonly timeoutMs?: number;
}

const TIMED_OUT = Symbol('timed-out');

export class ItemsAtStart {
  private readonly states = new Map<string, ItemsAtStartState>();
  private readonly names = new Map<string, Named>();
  private readonly inFlight = new Set<Promise<unknown>>();
  private run: Promise<void> | null = null;
  private stopped = false;

  constructor(private readonly deps: ItemsAtStartDeps) {}

  /** Starts the discoveries in the background. Never throws, never waited for by the start. */
  start(): void {
    this.run ??= this.readAll().catch((error: unknown) => {
      this.deps.logger.warn('items at start: the accounts could not be listed', {
        error_class: error instanceof Error ? error.name : typeof error,
      });
    });
  }

  /** Tests: every discovery started has settled, or timed out. */
  async idle(): Promise<void> {
    await this.run;
  }

  /** Waits for the discoveries still under way (each under its own deadline). */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.run;
    await Promise.allSettled([...this.inFlight]);
  }

  /** Where the account's discovery stands, or `null`: not one this start reads. */
  stateOf(accountId: string): ItemsAtStartState | null {
    return this.states.get(accountId) ?? null;
  }

  /**
   * The sentence of a call refused on the account while its items are not listed, or
   * `null`: no discovery of this start pending or failed on it, or its items are listed
   * now (a refresh by hand, a discovery that came late).
   */
  async pendingSentence(accountId: string): Promise<string | null> {
    const state = this.states.get(accountId);
    const named = this.names.get(accountId);
    if (state === undefined || named === undefined) return null;
    if (await this.listsItems(accountId)) {
      this.states.delete(accountId);
      return null;
    }
    return itemsPendingSentence(state, named);
  }

  private async readAll(): Promise<void> {
    const accounts = await this.deps.accounts.list();
    const due: AccountRecord[] = [];
    for (const account of accounts) {
      const named = this.namedOf(account);
      if (named === null || (await this.listsItems(account.id))) continue;
      this.names.set(account.id, named);
      this.states.set(account.id, { kind: 'reading' });
      due.push(account);
    }
    if (due.length === 0) return;
    this.deps.logger.info('items at start: reading the items of accounts that list none', {
      accounts: due.length,
    });
    // One after the other: a handful of accounts, and the service is not hit at once.
    for (const account of due) {
      if (this.stopped) break;
      await this.readOne(account);
    }
  }

  private async readOne(account: AccountRecord): Promise<void> {
    const discovery = this.deps.service
      .refreshOnItsOwn(account.id, 'at-start')
      .then(causeOf, (error: unknown) => {
        this.deps.logger.warn('items at start: the discovery failed', {
          account_id: account.id,
          error_class: error instanceof Error ? error.name : typeof error,
        });
        return causeOf(null);
      })
      .then((state) => {
        // A discovery that comes after the deadline still lists what it found.
        if (state === null) this.states.delete(account.id);
        else if (this.states.get(account.id)?.kind === 'reading') {
          this.states.set(account.id, state);
        }
        return state;
      });
    this.inFlight.add(discovery);
    void discovery.finally(() => this.inFlight.delete(discovery));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(
        () => resolve(TIMED_OUT),
        this.deps.timeoutMs ?? ITEMS_AT_START_TIMEOUT_MS,
      );
      timer.unref();
    });
    const outcome = await Promise.race([discovery, deadline]);
    clearTimeout(timer);
    if (outcome === TIMED_OUT) {
      this.states.set(account.id, { kind: 'failed', cause: 'timeout', reason: SERVICE_TIMED_OUT });
      this.deps.logger.warn('items at start: the discovery did not answer in time', {
        account_id: account.id,
      });
    } else if (outcome !== null) {
      this.deps.logger.warn('items at start: the items could not be read', {
        account_id: account.id,
        cause: outcome.kind === 'failed' ? outcome.cause : outcome.kind,
      });
    }
  }

  /** What the sentence names, when the account is one this start reads; else `null`. */
  private namedOf(account: AccountRecord): Named | null {
    if (account.status !== 'active') return null;
    if (isHostAccount(account)) return null;
    const plugin = this.deps.registry.get(account.service)?.plugin;
    const type = plugin === undefined ? undefined : itemsUnderParentOf(plugin);
    if (plugin === undefined || type === undefined) return null;
    // What the items are of: the account's one public form field (GitHub's repository),
    // else the account itself.
    const fields = Object.values(accountPublicFields(account)).filter((v) => v.trim() !== '');
    const [only] = fields;
    return {
      items: type.word.other,
      of: only !== undefined && fields.length === 1 ? only : `the account '${account.displayName}'`,
      service: plugin.displayName,
    };
  }

  private async listsItems(accountId: string): Promise<boolean> {
    const items = await this.deps.accounts.listResources(accountId);
    return items.some((item) => item.staleSince === null);
  }
}
