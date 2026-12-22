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
