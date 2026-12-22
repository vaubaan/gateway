/**
 * The correspondent labels of an account (spec §2.3, §4.4; intent "Sort my correspondents into
 * labels on an SDK 6 account"): the people a call names (mail, a send, an event's guests),
 * never listed, sorted by the user's rules into labels of the account's sorting at each
 * resource type the plugin marks `correspondent` (`correspondents-sorted.ts`), one part of the
 * section per type. A plugin that marks none has no correspondents: an SDK 5.x plugin's labels
 * at a level that qualified permissions (`account_labels`) are written and read by nothing here.
 */
import type { ResourceType, ServiceWord } from '@vaubaan/plugin-sdk';

import { LABEL_IDENTIFIERS_MAX } from '../../lib/labels/labels';
import type { AccountRecord } from '../store/types';
import type { AccountServiceDeps, Actor } from './account-views';
import {
  correspondentTypesOf,
  SortedCorrespondents,
  type CorrespondentSorting,
} from './correspondents-sorted';
import { ConnectError } from './errors';

/** What the correspondent labels read of the account service. */
export interface CorrespondentsHost {
  requireUser(actor: Actor, accountId: string): Promise<AccountRecord>;
  nowIso(): string;
}

/** A running mission that picks a label. */
export interface NamingMission {
  readonly id: string;
  readonly name: string;
}

export interface CorrespondentLabelView {
  readonly id: string;
  readonly name: string;
  /** Its patterns as written, comma-separated; `null`: none. */
  readonly pattern: string | null;
  /** The addresses given it by hand. */
  readonly identifiers: readonly string[];
  /** The running missions that pick it: it is not deleted while they do. */
  readonly named_by: readonly NamingMission[];
  /** `false`: its rule was written on the Labels page in a form this section cannot write. */
  readonly editable: boolean;
  /** A label carrying no right yet: its line on the Labels page; else `null`. */
  readonly rights_link: string | null;
}

/** One kind of correspondent of the account and its labels: a part of the section. */
export interface CorrespondentPart {
  /** The marked resource type: what a new label holds. */
  readonly type: string;
  /** Its word ("correspondent" / "correspondents", "attendee" / "attendees"). */
  readonly word: ServiceWord;
  /** An example of a pattern (`*@acme.com`); `null`: none (a resource type gives none). */
  readonly example: string | null;
  readonly labels: readonly CorrespondentLabelView[];
}

export interface CorrespondentsView {
  readonly account_id: string;
  /** The labels are the sorting's, at the plugin's correspondent types: always. */
  readonly sorted: true;
  /** One per correspondent type the plugin marks. */
  readonly parts: readonly CorrespondentPart[];
}

/** A label as a user writes it; an absent field stays on an update. */
export interface CorrespondentInput {
  /** The part a new label goes to (`CorrespondentPart.type`): required on a create, read on no update. */
  readonly type?: string;
  readonly name?: string;
  readonly pattern?: string | null;
  readonly identifiers?: readonly string[];
}

/** The longest identifier given a label by hand (an e-mail address is at most 254). */
const IDENTIFIER_MAX = 254;

const invalid = (problem: string) => new ConnectError('invalid-input', problem);
const hasControl = (value: string) => [...value].some((c) => c.charCodeAt(0) < 0x20);

export class AccountCorrespondents {
  readonly #sorted: SortedCorrespondents;

  constructor(
    private readonly deps: Pick<AccountServiceDeps, 'store' | 'registry' | 'audit'>,
    private readonly host: CorrespondentsHost,
    sorting: CorrespondentSorting,
  ) {
    this.#sorted = new SortedCorrespondents(sorting, (raw) => this.checkIdentifiers(raw));
  }

  /** The account's correspondent labels; `null` when its plugin declares no correspondents. */
  async view(actor: Actor, accountId: string): Promise<CorrespondentsView | null> {
    const account = await this.host.requireUser(actor, accountId);
    const types = this.typesOf(account);
    return types.length > 0 ? this.#sorted.view(actor, account, types) : null;
  }

  async create(actor: Actor, accountId: string, input: CorrespondentInput): Promise<void> {
    const { account, types } = await this.writable(actor, accountId);
    const type = types.find((t) => t.id === input.type);
    if (!type) throw invalid(`a new label goes to one of: ${types.map((t) => t.id).join(', ')}`);
    return this.#sorted.create(actor, account, type, input);
  }

  async update(
    actor: Actor,
    accountId: string,
    labelId: string,
    input: CorrespondentInput,
  ): Promise<void> {
    const { account, types } = await this.writable(actor, accountId);
    return this.#sorted.update(actor, account, types, labelId, input);
  }

  async remove(actor: Actor, accountId: string, labelId: string): Promise<void> {
    const { account, types } = await this.writable(actor, accountId);
    return this.#sorted.remove(actor, account, types, labelId);
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** The plugin's correspondent types, whose labels are the sorting's. */
  private typesOf(account: Pick<AccountRecord, 'service'>): readonly ResourceType[] {
    return correspondentTypesOf(this.deps.registry.get(account.service)?.plugin);
  }

  // ── Checks ─────────────────────────────────────────────────────────────────

  /** An account a user may write the correspondents of; not found when its plugin marks none. */
  private async writable(
    actor: Actor,
    accountId: string,
  ): Promise<{ account: AccountRecord; types: readonly ResourceType[] }> {
    const account = await this.host.requireUser(actor, accountId);
    const types = this.typesOf(account);
    if (types.length === 0) throw new ConnectError('not-found');
    if (account.status === 'revoked') throw new ConnectError('account-revoked');
    return { account, types };
  }

  /** The identifiers given by hand: lowercased, once each. */
  private checkIdentifiers(raw: readonly string[]): string[] {
    const identifiers = [...new Set(raw.map((value) => value.trim().toLowerCase()))].filter(
      (value) => value !== '',
    );
    if (identifiers.length === 0) return [];
    if (identifiers.length > LABEL_IDENTIFIERS_MAX) {
      throw invalid(`at most ${LABEL_IDENTIFIERS_MAX} given by hand to one label`);
    }
    for (const value of identifiers) {
      if (value.length > IDENTIFIER_MAX || /[\s,*]/.test(value) || hasControl(value)) {
        throw invalid(
          `"${value.slice(0, 60)}" is not one identifier: no space, comma or star, at most ${IDENTIFIER_MAX} characters`,
        );
      }
    }
    return identifiers;
  }
}
