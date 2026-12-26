/**
 * What an administrator, or an agent on a mission an administrator created, does to the
 * installed plugins (ADR plugins-activated-by-an-administrator-on-trial; spec
 * vaubaan-gateway §4.1 bis, §4.2 Administration › Plugins; intents
 * install-a-plugin-on-my-gateway). Every act is audited; nothing here runs the code of
 * an archive: the next start does, on trial (`installed.ts`).
 *
 * Trust: until signatures are verified (ADR plugin-signature-sets-the-trust-level, phase
 * 3), every archive is `unsigned`, and an unsigned archive is accepted only for an id
 * `plugins.allow_unsigned` names and that neither the image nor the catalog uses.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { STARTUP_ACTOR_ID, type AuditWriter } from '@vaubaan/gateway-core';
import type { CatalogMark } from '@vaubaan/shared';
import { actionIdsOfYaml } from '@vaubaan/plugin-sdk';

import { errorFields, type Logger } from '../logging';
import type { Clock } from '../store/clock.ts';
import { toIso } from '../store/clock.ts';
import type {
  PluginVersionRecord,
  PluginVersionsRepo,
} from '../store/repositories/plugin-versions.ts';
import { keyIdOf, type TrustedKey } from '@vaubaan/plugin-sdk/archive';

import type {
  PluginSignerRecord,
  PluginSignersRepo,
} from '../store/repositories/plugin-signers.ts';

import {
  examplesProblem,
  InstallRefusal,
  storeArchive,
  type InstallRefusalCode,
} from './installed';
import { admissionProblem, trustOf, type AdmissionCode } from './trust';
import type { CatalogFetch, CatalogFetchCode } from './catalog';
import { PINNED_ACTIONS_FILE, readPluginDirectory, sdkInRange, type PinnedPlugin } from './loader';
import { readFile } from 'node:fs/promises';
import { lte, valid } from 'semver';

/** Previous versions kept per plugin, besides the active one and the image's (D10). */
export const PREVIOUS_VERSIONS_KEPT = 2;

/** Who acts: a person, or the agent of a mission that person created. */
export interface PluginActor {
  readonly userId: string;
  readonly viaMissionId?: string;
}

export type UploadRefusalCode =
  | InstallRefusalCode
  | 'no-data-directory'
  | AdmissionCode
  | CatalogFetchCode
  | 'not-the-catalog-version'
  | CatalogUnavailableCode;

export type PluginActRefusalCode =
  | 'not-found'
  | 'wrong-state'
  | 'confirmation-mismatch'
  | 'accounts-depend'
  | 'sdk-out-of-range'
  | 'did-not-load';

export type UploadResult =
  | { readonly ok: true; readonly version: PluginVersionRecord }
  | { readonly ok: false; readonly code: UploadRefusalCode; readonly message: string };

/** Why the catalog has nothing this gateway may install of a plugin: no download follows. */
export type CatalogUnavailableCode = 'needs-newer-gateway' | 'withdrawn-by-advisory';

export type ConnectionInstallCode =
  UploadRefusalCode | CatalogUnavailableCode | 'not-in-catalog' | 'not-enabled' | 'did-not-load';

/** The version an install at a start replaced: the audit entry names it. */
export interface ReplacedVersion {
  readonly version: string;
  readonly digest: string;
}

export type ConnectionInstallResult =
  | { readonly ok: true; readonly installed: PluginVersionRecord | null }
  | { readonly ok: false; readonly code: ConnectionInstallCode; readonly message: string };

export type PluginActResult =
  /** `live`: the version serves now, activated in the running instance. */
  | { readonly ok: true; readonly live?: boolean }
  | { readonly ok: false; readonly code: PluginActRefusalCode; readonly message: string };

/** What the activation page shows before an administrator confirms. */
export interface ActivationView {
  readonly version: PluginVersionRecord;
  /** The version running now, `null` when the plugin is not registered. */
  readonly running: { readonly version: string; readonly origin: string } | null;
  /** Action ids of the version that the running one does not have. */
  readonly added: readonly string[];
  /** Action ids the version marks deprecated. */
  readonly deprecated: readonly string[];
  /** Action ids the running version has and this one does not know (going back). */
  readonly unknownToIt: readonly string[];
  /** Accounts connected to the service. */
  readonly accounts: number;
  /**
   * Why this gateway cannot run the version — built for another SDK range — or `null`.
   * Such a version is kept, shown, and never activated: its trial would fail.
   */
  readonly sdkProblem: string | null;
  /** The active missions on those accounts: what the version's permissions apply to. */
  readonly missions: readonly { readonly id: string; readonly name: string }[];
}

/** What an activation in the running instance gave. */
export type LiveActivation =
  | { readonly kind: 'next-start' }
  | { readonly kind: 'activated'; readonly replaced: string | null }
  | { readonly kind: 'failed'; readonly failure: string };

export interface PluginInstallDeps {
  readonly versions: PluginVersionsRepo;
  /** `<data dir>/plugins`; `null` for a store in memory. */
  readonly dir: string | null;
  readonly sdkVersion: string;
  /** `plugins.allow_unsigned`. */
  readonly allowUnsigned: ReadonlySet<string>;
  /** The signers the administrators named as trusted (`plugin_signers`). */
  readonly signers: PluginSignersRepo;
  /** Tells every administrator a signer was added. */
  readonly notifySignerAdded: (name: string) => void;
  /** Ids only a Vaubaan signature may carry: the image's plugins and the catalog's. */
  readonly reservedIds: () => ReadonlySet<string>;
  /** The plugin registered now, by id: its version, origin and action ids. */
  readonly running: (pluginId: string) => {
    readonly version: string;
    readonly origin: string;
    readonly riskIds: readonly string[];
  } | null;
  /** Whether the image or the operator's directory provides a version of the plugin. */
  readonly providedOtherwise: (pluginId: string) => boolean;
  readonly accountsOf: (pluginId: string) => Promise<number>;
  /** The active missions on an account of the service, by name. */
  readonly missionsOf: (pluginId: string) => Promise<readonly { id: string; name: string }[]>;
  /**
   * The catalog version a connection installs (`catalogVersionFor`): the newest the index
   * lists that this gateway runs and no advisory names, never below the one this release
   * knows unless an advisory names it; `unavailable`,
   * the sentence the person reads when the index lists none it runs (the gateway to update
   * to) or advisories withdraw every listed version; `null` when neither the index nor this
   * release names the plugin.
   */
  readonly catalogVersionOf: (
    pluginId: string,
  ) =>
    | { readonly version: string }
    | { readonly code: CatalogUnavailableCode; readonly unavailable: string }
    | null;
  /**
   * Why that catalog version is refused, read before any download: an advisory of the feed
   * names it (even the version this release knows), or the index lists it for an SDK range
   * this gateway does not run (the sentence names the gateway to update to); `null` otherwise.
   */
  readonly catalogRefusal: (
    pluginId: string,
    version: string,
  ) => { readonly code: CatalogUnavailableCode; readonly message: string } | null;
  /** The catalog's plugins this instance does not run, with the version a connection installs. */
  readonly catalogOffer: () => readonly CatalogOffer[];
  /** Why the instance may not run that plugin at all (`plugins.enabled`), or `null`. */
  readonly loadRefusal: (pluginId: string) => string | null;
  /**
   * Adds a loaded plugin to the running instance (ADR plugins-installed-when-first-needed):
   * the registry, the inventory and every list derived from them. `null` once added, or
   * why it was not.
   */
  readonly loadNow: (pin: PinnedPlugin) => string | null;
  /**
   * Runs a version's trial in the running instance and swaps it in (ADR
   * plugins-activated-by-an-administrator-on-trial, amendment 2026-11-19): `next-start`
   * when it cannot run there (the plugin is the image's or a pin's, `plugins.safe_mode`, no
   * data directory), else what the trial gave. Absent: every activation waits for a start.
   */
  readonly activateNow?: (version: PluginVersionRecord) => Promise<LiveActivation>;
  /** Downloads a version's archive from the catalog (`catalog.ts`); `null` when there is none. */
  readonly catalog: ((pluginId: string, version: string) => Promise<CatalogFetch>) | null;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly logger: Logger;
}

export type SignerRefusalCode =
  'not-a-key' | 'name-invalid' | 'confirmation-mismatch' | 'already-trusted' | 'not-found';

export type SignerResult =
  | { readonly ok: true; readonly keyId: string }
  | { readonly ok: false; readonly code: SignerRefusalCode; readonly message: string };

export interface PluginInstallService {
  /** The signers trusted for private plugins, with the installed versions each signed. */
  listSigners(): Promise<readonly (PluginSignerRecord & { readonly versions: number })[]>;
  /** Trusts a company key, named; `typedName` must be the name. Notifies every administrator. */
  addSigner(
    input: { readonly name: string; readonly publicKeyPem: string; readonly typedName: string },
    actor: PluginActor,
  ): Promise<SignerResult>;
  /**
   * No longer trusts a key; `typedName` must be its name. A version it signed is refused
   * from the next start, and the plugin falls back to the image's or the pin.
   */
  removeSigner(keyId: string, typedName: string, actor: PluginActor): Promise<SignerResult>;
  upload(bytes: Uint8Array, actor: PluginActor): Promise<UploadResult>;
  /**
   * Downloads a version from the catalog and keeps it pending, as an upload would — only if
   * its signature is the catalog's and it is that id at that version; else nothing is kept.
   */
  installFromCatalog(pluginId: string, version: string, actor: PluginActor): Promise<UploadResult>;
  /**
   * The first connection of a service the instance has no plugin for (ADR
   * plugins-installed-when-first-needed): downloads the newest catalog version it runs, keeps it
   * only signed by the catalog, records it active and loads it at once. Any signed-in
   * person may. A plugin already registered answers `ok` at once. `replacing`: the outgrown
   * version a start replaces this way, named in the audit entry.
   */
  installForConnection(
    pluginId: string,
    actor: PluginActor,
    replacing?: ReplacedVersion,
  ): Promise<ConnectionInstallResult>;
  activationView(digest: string): Promise<ActivationView | null>;
  /**
   * Starts a version on trial, now or at the next start. `typedId` must be the plugin's id
   * for a version not signed by Vaubaan that never ran here; a Vaubaan-signed one, or a
   * kept one (rolling back), is confirmed by a dialog.
   */
  activate(digest: string, typedId: string, actor: PluginActor): Promise<PluginActResult>;
  /**
   * Updates a plugin from the catalog in one act: downloads the version, keeps it only
   * signed by the catalog, and activates it on trial as `activate` would. A version of that
   * id and number already here, signed by Vaubaan, pending or kept, is activated as it is.
   */
  updateFromCatalog(
    pluginId: string,
    version: string,
    actor: PluginActor,
  ): Promise<UploadResult | PluginActResult>;
  refuse(digest: string, actor: PluginActor): Promise<PluginActResult>;
  /** The plugin goes back to the image's (or the operator's) version, or leaves. */
  followImage(pluginId: string, actor: PluginActor): Promise<PluginActResult>;
  /**
   * The versions no one can act on leave (intent "Keep no replaced plugin version"): a
   * `failed` version of a plugin that runs a newer or the same version is removed, and each
   * plugin keeps its two latest `previous` versions; their folders are deleted. The start
   * runs it, and every act that changes what runs. Returns how many versions it removed.
   */
  tidy(actor: PluginActor): Promise<number>;
  list(): Promise<readonly PluginVersionRecord[]>;
  /** The catalog's plugins this instance does not run yet: the connect picker offers them. */
  catalogOffer(): readonly CatalogOffer[];
}

/** A catalog plugin this instance does not run: what the connect picker and the catalog page show. */
export interface CatalogOffer {
  readonly id: string;
  /**
   * The version a connection or a click installs; with `unavailable`, the newest the index
   * lists (which this gateway does not run, or an advisory withdrew).
   */
  readonly released: string;
  /**
   * Why nothing can be installed here: the sentence naming the gateway to update to, or the
   * advisory that withdrew every published version.
   */
  readonly unavailable?: string;
  /** The service's name, from the catalog's index or this release's known versions. */
  readonly name?: string;
  /** The service's mark from the same source, `null` when it gives none (lettered fallback). */
  readonly icon: CatalogMark | null;
}

export function createPluginInstallService(deps: PluginInstallDeps): PluginInstallService {
  async function trustedKeys(): Promise<TrustedKey[]> {
    return (await deps.signers.list()).map((s) => ({ name: s.name, publicKeyPem: s.publicKeyPem }));
  }

  async function audit(
    actor: PluginActor,
    act:
      | 'plugin-uploaded'
      | 'plugin-activated'
      | 'plugin-trial-ended'
      | 'plugin-refused'
      | 'plugin-followed-image'
      | 'plugin-signer-added'
      | 'plugin-signer-removed',
    objectId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    try {
      await deps.audit.write({
        kind: 'admin',
        ts: toIso(deps.clock.now()),
        user_id: actor.userId,
        act,
        object: { type: 'plugin', id: objectId },
        before,
        after,
        ...(actor.viaMissionId !== undefined ? { via_mission_id: actor.viaMissionId } : {}),
      });
    } catch (err) {
      deps.logger.error('audit entry not written for a plugin act', { act, object: objectId, err });
    }
  }

  function summary(v: PluginVersionRecord): Record<string, unknown> {
    return {
      plugin: v.pluginId,
      version: v.version,
      digest: v.digest,
      state: v.state,
      trust: v.trust,
    };
  }

  function sdkProblemOf(version: PluginVersionRecord): string | null {
    return sdkInRange(deps.sdkVersion, version.sdkRange)
      ? null
      : `built for the SDK ${version.sdkRange}; this gateway runs ${deps.sdkVersion}: rebuild the plugin for this gateway`;
  }

  function noDataDirectory(): UploadResult {
    return {
      ok: false,
      code: 'no-data-directory',
      message: 'this instance keeps its store in memory: nothing can be installed',
    };
  }

  /**
   * Stores an archive, checks it, and keeps it pending. `expected`, for a catalog download:
   * the archive must carry the catalog's signature and be that id at that version, or it
   * is deleted and nothing is recorded.
   */
  async function admit(
    bytes: Uint8Array,
    actor: PluginActor,
    expected: {
      readonly pluginId: string;
      readonly version: string;
      readonly source: string;
    } | null,
  ): Promise<UploadResult> {
    if (deps.dir === null) return noDataDirectory();
    let stored;
    try {
      stored = await storeArchive(deps.dir, bytes, { sdkVersion: deps.sdkVersion });
    } catch (err) {
      if (err instanceof InstallRefusal) return { ok: false, code: err.code, message: err.message };
      throw err;
    }
    // Only a folder this upload wrote, and no recorded version uses: the same digest may be
    // a version already kept, whose folder a refusal of these bytes must never delete.
    const discard = async (): Promise<void> => {
      if (!stored.created || (await deps.versions.get(stored.digest)) !== null) return;
      await rm(stored.path, { recursive: true, force: true }).catch(() => undefined);
    };
    const verdict = trustOf(stored.files, { trustedKeys: await trustedKeys() });
    if (expected !== null) {
      if (verdict.level !== 'vaubaan') {
        await discard();
        return {
          ok: false,
          code: 'signature-invalid',
          message: `the archive downloaded from the catalog is not signed by the catalog (${verdict.level}); nothing was kept`,
        };
      }
      if (stored.pluginId !== expected.pluginId || stored.version !== expected.version) {
        await discard();
        return {
          ok: false,
          code: 'not-the-catalog-version',
          message: `the catalog served ${stored.pluginId} ${stored.version}, not ${expected.pluginId} ${expected.version}; nothing was kept`,
        };
      }
    }
    const problem = admissionProblem(stored.pluginId, verdict, {
      reservedIds: deps.reservedIds(),
      allowUnsigned: deps.allowUnsigned,
    });
    if (problem !== null) {
      await discard();
      return { ok: false, code: problem.code, message: problem.message };
    }
    const version = await deps.versions.addPending({
      digest: stored.digest,
      pluginId: stored.pluginId,
      version: stored.version,
      packageName: stored.packageName,
      sdkRange: stored.sdkRange,
      trust: verdict.level as 'vaubaan' | 'signer' | 'unsigned',
      signer: verdict.level === 'signer' ? verdict.signer : null,
      riskIds: stored.riskIds,
      uploadedBy: actor.userId,
      viaMissionId: actor.viaMissionId ?? null,
    });
    await audit(actor, 'plugin-uploaded', version.digest, null, {
      ...summary(version),
      ...(expected !== null ? { from: 'catalog', source: expected.source } : {}),
    });
    return { ok: true, version };
  }

  async function fromCatalog(
    pluginId: string,
    version: string,
    actor: PluginActor,
  ): Promise<UploadResult> {
    if (deps.dir === null) return noDataDirectory();
    if (deps.catalog === null) {
      return {
        ok: false,
        code: 'catalog-unreachable',
        message: 'this instance reads no catalog',
      };
    }
    // A version an advisory names, or one the index lists for an SDK this gateway does not
    // run, is never downloaded.
    const refused = deps.catalogRefusal(pluginId, version);
    if (refused !== null) return { ok: false, ...refused };
    const fetched = await deps.catalog(pluginId, version);
    if (!fetched.ok) return fetched;
    return admit(fetched.bytes, actor, { pluginId, version, source: fetched.url });
  }

  /** Deletes the folders of versions the store no longer keeps. */
  async function deleteFolders(digests: readonly string[]): Promise<void> {
    if (deps.dir === null) return;
    for (const digest of digests) {
      await rm(join(/* turbopackIgnore: true */ deps.dir, digest), {
        recursive: true,
        force: true,
      });
    }
  }

  /** A failed version superseded by the version its plugin runs: nothing left to decide. */
  function superseded(version: PluginVersionRecord): boolean {
    if (version.state !== 'failed') return false;
    const running = deps.running(version.pluginId);
    if (running === null) return false;
    return (
      valid(version.version) !== null &&
      valid(running.version) !== null &&
      lte(version.version, running.version)
    );
  }

  async function tidy(actor: PluginActor): Promise<number> {
    const stale = (await deps.versions.list()).filter(superseded).map((v) => v.digest);
    const forgotten = await deps.versions.forgetFailed(stale, actor.userId);
    const pruned = await deps.versions.prune(PREVIOUS_VERSIONS_KEPT, actor.userId);
    await deleteFolders([...forgotten, ...pruned]);
    const removed = forgotten.length + pruned.length;
    if (removed > 0) {
      deps.logger.info('plugin versions no longer kept were removed', {
        failed: forgotten.length,
        previous: pruned.length,
      });
    }
    return removed;
  }

  /** The trial of a version the caller already confirmed. */
  async function activateVersion(
    version: PluginVersionRecord,
    actor: PluginActor,
  ): Promise<PluginActResult> {
    const { digest } = version;
    const sdkProblem = sdkProblemOf(version);
    if (sdkProblem !== null) return { ok: false, code: 'sdk-out-of-range', message: sdkProblem };
    const marked = await deps.versions.markTrial(digest, actor.userId);
    if (!marked.ok) {
      return {
        ok: false,
        code: marked.state === null ? 'not-found' : 'wrong-state',
        message: `a version ${marked.state ?? 'unknown'} cannot be activated`,
      };
    }
    const live: LiveActivation = deps.activateNow
      ? await deps.activateNow(version)
      : { kind: 'next-start' };
    if (live.kind === 'failed') {
      await deps.versions.recordStart(
        [{ digest, outcome: 'failed', failure: live.failure }],
        actor.userId,
      );
      await audit(
        actor,
        'plugin-trial-ended',
        digest,
        { ...summary(version), state: 'trial' },
        {
          ...summary(version),
          state: 'failed',
          failure: live.failure,
        },
      );
      deps.logger.error(`plugin ${version.pluginId} ${version.version} failed its trial`, {
        digest,
        failure: live.failure,
      });
      return { ok: false, code: 'did-not-load', message: live.failure };
    }
    if (live.kind === 'activated') {
      await deps.versions.recordStart(
        [{ digest, outcome: 'activated', replaced: live.replaced }],
        actor.userId,
      );
      await tidy(actor);
      await audit(actor, 'plugin-activated', digest, summary(version), {
        ...summary(version),
        state: 'active',
        at: 'activation',
      });
      return { ok: true, live: true };
    }
    await audit(actor, 'plugin-activated', digest, summary(version), {
      ...summary(version),
      state: 'trial',
    });
    return { ok: true, live: false };
  }

  return {
    upload: (bytes, actor) => admit(bytes, actor, null),

    async installForConnection(pluginId, actor, replacing) {
      if (deps.running(pluginId) !== null) return { ok: true, installed: null };
      const refusal = deps.loadRefusal(pluginId);
      if (refusal !== null) return { ok: false, code: 'not-enabled', message: refusal };
      const choice = deps.catalogVersionOf(pluginId);
      if (choice === null) {
        return {
          ok: false,
          code: 'not-in-catalog',
          message: `${pluginId} is not a plugin of the catalog this instance read`,
        };
      }
      if ('unavailable' in choice)
        return { ok: false, code: choice.code, message: choice.unavailable };
      const { version } = choice;
      const installed = await fromCatalog(pluginId, version, actor);
      if (!installed.ok) return installed;
      const record = installed.version;
      const failed = async (failure: string): Promise<ConnectionInstallResult> => {
        await deps.versions.recordStart(
          [{ digest: record.digest, outcome: 'failed', failure }],
          actor.userId,
        );
        deps.logger.error('a catalog plugin installed at a first connection did not load', {
          plugin: pluginId,
          version,
          failure,
        });
        return { ok: false, code: 'did-not-load', message: failure };
      };
      let pin: PinnedPlugin;
      try {
        pin = await readPluginDirectory(
          join(/* turbopackIgnore: true */ deps.dir as string, record.digest),
          {
            sdkVersion: deps.sdkVersion,
          },
        );
      } catch (err) {
        return failed(err instanceof Error ? err.message : String(err));
      }
      const examples = examplesProblem(pin.plugin);
      if (examples !== null) return failed(examples);
      const notLoaded = deps.loadNow({ ...pin, trust: 'vaubaan' });
      if (notLoaded !== null) return failed(notLoaded);
      await deps.versions.recordStart(
        [{ digest: record.digest, outcome: 'activated', replaced: null }],
        actor.userId,
      );
      await audit(actor, 'plugin-activated', record.digest, summary(record), {
        ...summary(record),
        state: 'active',
        at: actor.userId === STARTUP_ACTOR_ID ? 'start' : 'first connection',
        ...(replacing !== undefined ? { replaced: replacing } : {}),
      });
      return { ok: true, installed: { ...record, state: 'active' } };
    },

    installFromCatalog: fromCatalog,

    async activationView(digest) {
      const version = await deps.versions.get(digest);
      if (version === null) return null;
      const running = deps.running(version.pluginId);
      const runningIds = new Set(running?.riskIds ?? []);
      const ids = new Set(version.riskIds);
      const sdkProblem = sdkProblemOf(version);
      let deprecated: string[] = [];
      // A build for another SDK (one kept from SDK 5 holds risk-catalog.yaml) has no
      // actions.yaml to read, and is never activated here: nothing it deprecates matters.
      if (deps.dir !== null && sdkProblem === null) {
        try {
          const text = await readFile(
            join(/* turbopackIgnore: true */ deps.dir, digest, PINNED_ACTIONS_FILE),
            'utf8',
          );
          deprecated = [...actionIdsOfYaml(text, PINNED_ACTIONS_FILE).deprecated];
        } catch (err) {
          deps.logger.warn('pinned actions unreadable', { digest, ...errorFields(err) });
          deprecated = [];
        }
      }
      return {
        version,
        running: running === null ? null : { version: running.version, origin: running.origin },
        added: version.riskIds.filter((id) => !runningIds.has(id)),
        deprecated,
        unknownToIt: [...runningIds].filter((id) => !ids.has(id)),
        accounts: await deps.accountsOf(version.pluginId),
        missions: await deps.missionsOf(version.pluginId),
        sdkProblem,
      };
    },

    async activate(digest, typedId, actor) {
      const version = await deps.versions.get(digest);
      if (version === null) return { ok: false, code: 'not-found', message: 'no such version' };
      // A kept version already ran here: an administrator typed its id when it first came.
      const confirmed =
        version.trust === 'vaubaan' ||
        version.state === 'previous' ||
        typedId.trim() === version.pluginId;
      if (!confirmed) {
        return {
          ok: false,
          code: 'confirmation-mismatch',
          message: `type '${version.pluginId}' to activate it`,
        };
      }
      return activateVersion(version, actor);
    },

    async updateFromCatalog(pluginId, version, actor) {
      // An advisory naming that version refuses it, even one already delivered here.
      const refused = deps.catalogRefusal(pluginId, version);
      if (refused?.code === 'withdrawn-by-advisory') return { ok: false, ...refused };
      // A version the catalog already delivered here (downloaded and left pending, or kept
      // to go back to) is activated as it is: its signature was checked when it came.
      const kept = (await deps.versions.list()).find(
        (v) =>
          v.pluginId === pluginId &&
          v.version === version &&
          v.trust === 'vaubaan' &&
          (v.state === 'pending' || v.state === 'previous'),
      );
      if (kept !== undefined) return activateVersion(kept, actor);
      const installed = await fromCatalog(pluginId, version, actor);
      if (!installed.ok) return installed;
      return activateVersion(installed.version, actor);
    },

    async refuse(digest, actor) {
      const version = await deps.versions.get(digest);
      if (version === null) return { ok: false, code: 'not-found', message: 'no such version' };
      const refused = await deps.versions.refuse(digest, actor.userId);
      if (!refused.ok) {
        return {
          ok: false,
          code: 'wrong-state',
          message: `a version ${version.state} cannot be refused`,
        };
      }
      if (deps.dir !== null)
        await rm(join(/* turbopackIgnore: true */ deps.dir, digest), {
          recursive: true,
          force: true,
        });
      await audit(actor, 'plugin-refused', digest, summary(version), {
        ...summary(version),
        state: 'refused',
      });
      return { ok: true };
    },

    async followImage(pluginId, actor) {
      if (!deps.providedOtherwise(pluginId) && (await deps.accountsOf(pluginId)) > 0) {
        return {
          ok: false,
          code: 'accounts-depend',
          message: `accounts use '${pluginId}' and neither the image nor the plugins directory provides it: disconnect them first`,
        };
      }
      const changed = await deps.versions.followImage(pluginId, actor.userId);
      if (!changed)
        return { ok: false, code: 'wrong-state', message: 'nothing is installed for it' };
      await tidy(actor);
      await audit(actor, 'plugin-followed-image', pluginId, null, { plugin: pluginId });
      return { ok: true };
    },

    tidy,

    catalogOffer: () => deps.catalogOffer(),

    async list() {
      return deps.versions.list();
    },

    async listSigners() {
      const versions = await deps.versions.list();
      return (await deps.signers.list()).map((signer) => ({
        ...signer,
        versions: versions.filter(
          (v) => v.trust === 'signer' && v.signer === signer.name && v.state !== 'removed',
        ).length,
      }));
    },

    async addSigner(input, actor) {
      const name = input.name.trim();
      if (name === '' || name.length > 80) {
        return { ok: false, code: 'name-invalid', message: 'a name of 1 to 80 characters' };
      }
      if (input.typedName.trim() !== name) {
        return { ok: false, code: 'confirmation-mismatch', message: `type '${name}' to trust it` };
      }
      let keyId: string;
      try {
        keyId = keyIdOf(input.publicKeyPem);
      } catch {
        // expected: the pasted key is not an ed25519 PEM: said to the person
        return {
          ok: false,
          code: 'not-a-key',
          message: 'not an ed25519 public key in PEM (the .pub.pem vaubaan-plugin keygen writes)',
        };
      }
      const added = await deps.signers.add({
        keyId,
        name,
        publicKeyPem: input.publicKeyPem.trim() + '\n',
        addedBy: actor.userId,
      });
      if (!added) {
        return {
          ok: false,
          code: 'already-trusted',
          message: 'this key or this name is already trusted',
        };
      }
      await audit(actor, 'plugin-signer-added', keyId, null, { name, key_id: keyId });
      deps.notifySignerAdded(name);
      return { ok: true, keyId };
    },

    async removeSigner(keyId, typedName, actor) {
      const signer = await deps.signers.get(keyId);
      if (signer === null) return { ok: false, code: 'not-found', message: 'no such signer' };
      if (typedName.trim() !== signer.name) {
        return {
          ok: false,
          code: 'confirmation-mismatch',
          message: `type '${signer.name}' to remove it`,
        };
      }
      await deps.signers.remove(keyId);
      await audit(
        actor,
        'plugin-signer-removed',
        keyId,
        { name: signer.name, key_id: keyId },
        null,
      );
      return { ok: true, keyId };
    },
  };
}
