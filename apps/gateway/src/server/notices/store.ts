/**
 * The one-time notices the pages show after a redirect. They live in the
 * root's `SessionStore` port under their own key prefix (`notice:`), next to
 * the web sessions, so they survive a restart and expire on their own.
 *
 * A leaf module: the surfaces that redirect with a notice (accounts, auth,
 * shares, groups, users) all import it, it imports none of them.
 */
import { randomBytes } from 'node:crypto';

import type { SessionStore } from '../compose/ports';

const MINUTE_MS = 60_000;
/** How long a notice waits for the page that shows it. */
export const NOTICE_TTL_MS = 5 * MINUTE_MS;
const NOTICE_ID_BYTES = 16;

/** What is wrong with the value of one field. */
export type FieldProblem = 'required' | 'too-long' | 'format';

/**
 * What a form that was refused is drawn with again: the name and the
 * non-secret values the person typed, the alternative they chose, and which
 * field is wrong. **Never a secret**: a field declared `secret` is left out
 * whatever it held, so a key is typed again rather than kept anywhere between
 * two requests.
 */
export interface FormEcho {
  readonly name: string;
  readonly values: Readonly<Record<string, string>>;
  readonly invalid: Readonly<Record<string, FieldProblem>>;
  /** The alternative the form was read with; absent when the spec has none or none was made out. */
  readonly alternative?: string;
}

export type NoticeTone = 'success' | 'info' | 'warning' | 'danger';

export interface Notice {
  readonly tone: NoticeTone;
  readonly title: string;
  readonly lines: readonly string[];
  /**
   * A refused form, to draw it again as it was typed and mark the field in
   * error (`echoOfForm`): the name and the non-secret values only. Kept as
   * long as the notice — read once, by the session it was written for.
   */
  readonly form?: FormEcho;
  /** Codes to keep (the recovery codes shown once), drawn as one block with a copy button. */
  readonly codes?: readonly string[];
}

interface StoredNotice extends Notice {
  readonly owner: string;
}

/**
 * One-time notices shown after a redirect. The URL carries only an opaque id
 * (`?notice=<id>`), never the text, so a crafted link cannot make the
 * instance display a message of the attacker's choosing; the id is readable
 * once, by the web session it was written for.
 */
export class NoticeStore {
  constructor(private readonly store: SessionStore) {}

  async put(owner: string, notice: Notice): Promise<string> {
    const id = randomBytes(NOTICE_ID_BYTES).toString('base64url');
    const stored: StoredNotice = { ...notice, owner };
    await this.store.set(`notice:${id}`, stored, NOTICE_TTL_MS);
    return id;
  }

  async take(owner: string, id: string | null | undefined): Promise<Notice | null> {
    if (!id || !/^[A-Za-z0-9_-]{10,64}$/.test(id)) return null;
    const stored = (await this.store.get(`notice:${id}`)) as StoredNotice | null;
    if (!stored || stored.owner !== owner) return null;
    await this.store.delete(`notice:${id}`);
    return {
      tone: stored.tone,
      title: stored.title,
      lines: stored.lines,
      ...(stored.form ? { form: stored.form } : {}),
      ...(stored.codes ? { codes: stored.codes } : {}),
    };
  }
}
