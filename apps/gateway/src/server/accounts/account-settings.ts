/**
 * The owner's edits of an account (ADR connect-driver-and-resource-curation): a
 * resource's name, label by hand, visibility and settings, the account's name, and the settings its plugin declares (ADR account-settings-live-outside-the-key). Each one audited when it changes something; an unchanged value writes
 * nothing. The account service delegates these edits here and lends ownership and the
 * label edits (`AccountSettingsHost`).
 */
import { toIso } from '../store/clock';
import type { AccountRecord, AccountResourceRecord } from '../store/types';
import type { AccountServiceDeps, Actor, ResourcePatch } from './account-views';
import { ConnectError } from './errors';
import { cleanName, editableMetadataKeys, parseListValue, readAccountSettings } from './input';

/** What the owner's edits read of the account service. */
export interface AccountSettingsHost {
  requireOwned(actor: Actor, accountId: string): Promise<AccountRecord>;
  /** Gives the item the user label named by hand (`AccountLabels.setItemLabel`). */
  setItemLabel(account: AccountRecord, resourceId: string, name: string): Promise<void>;
}

export class AccountSettings {
  constructor(
    private readonly deps: AccountServiceDeps,
    private readonly host: AccountSettingsHost,
  ) {}

  // ── Resources ─────────────────────────────────────────────────────────────

  async updateResource(
    actor: Actor,
    accountId: string,
    resourceId: string,
    patch: ResourcePatch,
  ): Promise<AccountResourceRecord> {
    const account = await this.host.requireOwned(actor, accountId);
    const { accounts } = this.deps.store;
    let resource = await accounts.getResource(resourceId);
    if (!resource || resource.accountId !== account.id) throw new ConnectError('not-found');
    const before = resourceAuditView(resource);

    // Validate everything before the first write.
    let ownerMetadata: Record<string, unknown> | undefined;
    if (patch.metadata) {
      const editable = new Set(editableMetadataKeys(resource.metadata));
      for (const [key, raw] of Object.entries(patch.metadata)) {
        if (!editable.has(key)) {
          throw new ConnectError('invalid-input', `'${key}' is not an editable setting`);
        }
        const parsed = parseListValue(raw);
        if (!parsed.ok) throw new ConnectError('invalid-input', `${key}: ${parsed.problem}`);
        if (sameList(parsed.list, resource.metadata?.[key])) continue;
        ownerMetadata = { ...(ownerMetadata ?? resource.ownerMetadata ?? {}), [key]: parsed.list };
      }
    }

    // The label first: the one edit whose refusal is only known as it is written.
    if (patch.label !== undefined) {
      await this.host.setItemLabel(account, resource.id, patch.label);
    }
    if (patch.displayName !== undefined) {
      const name = cleanName(patch.displayName);
      if (name === null) {
        if (resource.displayNameEdited) await accounts.setResourceDisplayName(resource.id, null);
      } else if (name !== resource.displayName) {
        await accounts.setResourceDisplayName(resource.id, name);
      }
    }
    if (patch.hidden !== undefined && patch.hidden !== resource.hidden) {
      await accounts.setResourceHidden(resource.id, patch.hidden);
    }
    if (ownerMetadata) await accounts.setResourceOwnerMetadata(resource.id, ownerMetadata);

    resource = (await accounts.getResource(resource.id)) ?? resource;
    await this.auditResourceEdit(actor, account, before, resourceAuditView(resource));
    this.deps.logger.info('resource edited by its owner', {
      account_id: account.id,
      resource_id: resource.id,
      user_id: actor.user.id,
    });
    return resource;
  }

  /**
   * The owner's settings of the account (ADR account-settings-live-outside-the-key): the
   * values of the settings its plugin declares, given whole (a setting left blank goes
   * back to the plugin's default). Reaches no service and asks for no key: the next call
   * reads them. Refused whole when one value is malformed, the former values kept.
   * Audited (`account-settings-changed`, before and after) when they change; unchanged
   * values write nothing.
   */
  async setSettings(
    actor: Actor,
    accountId: string,
    input: Readonly<Record<string, string>>,
  ): Promise<AccountRecord> {
    const account = await this.host.requireOwned(actor, accountId);
    if (account.status === 'revoked') throw new ConnectError('account-revoked');
    const declared = this.deps.registry.get(account.service)?.plugin.accountSettings ?? [];
    if (declared.length === 0) {
      throw new ConnectError('invalid-input', 'this account has no setting to change');
    }
    const read = readAccountSettings(declared, input);
    if (read.problems.length > 0) {
      throw new ConnectError('invalid-input', read.problems.join('; '));
    }
    if (sameSettings(read.values, account.settings)) return account;
    const updated = await this.deps.store.accounts.setSettings(account.id, read.values);
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.nowIso(),
      user_id: actor.user.id,
      act: 'account-settings-changed',
      object: { type: 'account', id: account.id },
      before: { settings: account.settings },
      after: { settings: updated.settings },
    });
    this.deps.logger.info('account settings changed by its owner', {
      account_id: account.id,
      user_id: actor.user.id,
      settings: Object.keys(updated.settings),
    });
    return updated;
  }

  /**
   * The owner's name for the account: how it reads in the lists, the missions and the
   * Record. Any owner, a personal (`host`) account included; never a disconnected one.
   * Blank is refused; an unchanged name writes nothing. Audited (`account-renamed`).
   */
  async rename(actor: Actor, accountId: string, raw: string): Promise<AccountRecord> {
    const account = await this.host.requireOwned(actor, accountId);
    if (account.status === 'revoked') throw new ConnectError('account-revoked');
    const name = cleanName(raw);
    if (name === null) throw new ConnectError('invalid-input', 'the name cannot be empty');
    if (name === account.displayName) return account;
    const updated = await this.deps.store.accounts.setDisplayName(account.id, name);
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.nowIso(),
      user_id: actor.user.id,
      act: 'account-renamed',
      object: { type: 'account', id: account.id },
      before: { display_name: account.displayName },
      after: { display_name: updated.displayName },
    });
    this.deps.logger.info('account renamed by its owner', {
      account_id: account.id,
      user_id: actor.user.id,
    });
    return updated;
  }

  /** One entry per save that changed something; a save that changed nothing writes none. */
  private async auditResourceEdit(
    actor: Actor,
    account: AccountRecord,
    before: ResourceAuditView,
    after: ResourceAuditView,
  ): Promise<void> {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    await this.deps.audit.write({
      kind: 'admin',
      ts: this.nowIso(),
      user_id: actor.user.id,
      act: 'resource-edited',
      object: { type: 'account', id: account.id },
      before,
      after,
    });
  }

  private nowIso(): string {
    return toIso(this.deps.clock.now());
  }
}

/** What a `resource-edited` audit entry says of a resource: the fields its owner can edit. */
interface ResourceAuditView {
  readonly resource_id: string;
  readonly ref: string;
  readonly display_name: string;
  readonly labels: readonly string[];
  readonly hidden: boolean;
  readonly owner_metadata: Record<string, unknown> | null;
}

function resourceAuditView(resource: AccountResourceRecord): ResourceAuditView {
  return {
    resource_id: resource.id,
    ref: resource.ref,
    display_name: resource.displayName,
    labels: resource.labels,
    hidden: resource.hidden,
    owner_metadata: resource.ownerMetadata,
  };
}

function sameList(list: readonly string[], current: unknown): boolean {
  return (
    Array.isArray(current) &&
    current.length === list.length &&
    current.every((value, index) => value === list[index])
  );
}

function sameSettings(
  next: Readonly<Record<string, string>>,
  current: Readonly<Record<string, string>>,
): boolean {
  const names = new Set([...Object.keys(next), ...Object.keys(current)]);
  return [...names].every((name) => next[name] === current[name]);
}
