/**
 * What migration 0083 decides that no plugin file says (Refacto, 2026-12-22; docs/handbook/
 * plugin-sdk-6-porting.md, "Stored types", "The migration"): the plugins whose labels fold into
 * the root, the 5.x correspondent levels, the service labels that become rule fields, the
 * webmail domains. Frozen with the migration: changing one changes its text, which
 * `generated.test.ts` refuses once written.
 */

/**
 * The plugins whose 5.x grant level became their SDK 6 root type on a plugin of several types:
 * their user labels at that level fold into the root label (Refacto, 2026-12-22). Gmail alone:
 * 5.x granted the mailbox, SDK 6 makes it the root. `rootDecides5`: the 5.x ids the root label
 * decided there; none for Gmail, whose every 5.x macro-action sat at the mailbox (risk-catalog.yaml
 * of gmail 4.1.0, the last 5.x release).
 */
export const FOLDS: Readonly<Record<string, { level: string; rootDecides5: readonly string[] }>> = {
  gmail: { level: 'mailbox', rootDecides5: [] },
};

/** The 5.x levels whose user labels qualified risks (`gmail[partners].send-to`), and their type. */
export const CORRESPONDENTS_5X: Readonly<Record<string, { level: string; type: string }>> = {
  gmail: { level: 'correspondent', type: 'correspondent' },
};

/**
 * The 5.x service labels that become a rule field of the resources they held (`fields_json`):
 * the label's name gives the field's value; a resource of the level in no such label gets
 * `otherwise` (none when `null`).
 */
export const SERVICE_FIELDS: readonly {
  readonly service: string;
  readonly level: string;
  readonly field: string;
  readonly values: Readonly<Record<string, string>>;
  readonly otherwise: string | null;
}[] = [
  {
    service: 'stripe',
    level: 'mode',
    field: 'mode',
    values: { live: 'live', test: 'test' },
    otherwise: null,
  },
  {
    service: 'supabase',
    level: 'project',
    field: 'type',
    values: { preview: 'preview' },
    otherwise: 'main',
  },
];

/**
 * The 5.x ids that decided a write on a protected branch alone, by plugin, with what a protected
 * branch is for 0083 (P934, Renaud 2026-12-23). GitHub at 093ec8128 (`risk-catalog.yaml`):
 * `merge-protected` matched `branch[main,master,prod,production,release-*]`, by the branch name
 * alone (exact names, case kept; `release-` and one character more at least), and
 * `feature-branch-write` the working-branch names (`workingPrefixes`, read by the dry run alone, with the fallback id
 * `fallback5` that 5.x asked for on any other name).
 * Both merge into `branch-write`, which the labels' rules sort by branch. To the 5.x names the
 * supervisor's condition adds `release/` and one character more (the SDK 6 default rules' Protected)
 * and a branch GitHub protects (`protection`, the branch's rule field). A label holding `id` keeps
 * the action with the other ids; one lacking it keeps it only when no rule of it may take a
 * protected branch (`m83_bsafe`), else it would gain a write on a protected branch it did not have.
 */
export const PROTECTED_ONLY_5X: Readonly<
  Record<
    string,
    {
      readonly action: string;
      readonly id: string;
      readonly names: readonly string[];
      readonly prefixes: readonly string[];
      readonly protection: {
        readonly field: string;
        readonly protected: string;
        readonly unprotected: string;
      };
      readonly workingPrefixes: readonly string[];
      readonly fallback5: string;
    }
  >
> = {
  github: {
    action: 'github.branch-write',
    id: 'github.merge-protected',
    names: ['main', 'master', 'prod', 'production'],
    prefixes: ['release-', 'release/'],
    protection: { field: 'protection', protected: 'protected', unprotected: 'unprotected' },
    workingPrefixes: ['feature/', 'feat/', 'fix/', 'chore/', 'bug/', 'docs/', 'refactor/'],
    fallback5: 'github.uncategorized-write',
  },
};

/** Public webmail domains: never a whole-domain rule (migration 0051's list, P787). */
export const WEBMAIL_DOMAINS: readonly string[] = [
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'protonmail.ch',
  'pm.me',
  'ymail.com',
  'rocketmail.com',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'yandex.ru',
  'tutanota.com',
  'fastmail.com',
  'hey.com',
  'free.fr',
  'orange.fr',
  'wanadoo.fr',
  'laposte.net',
  'sfr.fr',
  'neuf.fr',
  'bbox.fr',
  'web.de',
  'qq.com',
  '163.com',
  'mail.ru',
];
/** Webmail families by prefix (0051): `yahoo.*` and the like. */
export const WEBMAIL_PREFIXES: readonly string[] = [
  'yahoo',
  'hotmail',
  'outlook',
  'live',
  'gmx',
  'yandex',
  'aol',
];
