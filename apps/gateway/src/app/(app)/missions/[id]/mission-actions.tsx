'use client';

/**
 * Everything a person does to a mission from its page (spec §7.8, §7.9 bis),
 * and the dialogs those acts open. One service around the page holds the
 * dialogs, so that the header, the "···" menu and the section "Keys" open
 * the same ones. Every act on a key lives in "Keys" (its "Add keys" and its
 * rows); the "···" menu keeps the acts on the mission itself.
 *
 *   setup kit            the three snippets and the check, with the masked key
 *   add a key            a key under a new name (a key is a name, not a person)
 *   replace a key        asks first and states the consequence — the old key
 *                        stops working at once — then shows the new one, of the
 *                        same name, once
 *   a key's own expiry   chosen when a key is created and when it is replaced
 *                        (`KeyExpiryField`); empty: the key never expires
 *   revoke a key, stop the mission
 *                        cannot be undone: the person types a phrase; stopping a
 *                        mission that prepared missions offers to stop them too
 *
 * Whoever reaches the mission may do every one of these acts. A page offers an act only
 * when the server would take it (the tokens view and the mission detail say so); the
 * server refuses the rest anyway.
 */
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';

import {
  Button,
  Checkbox,
  ConfirmDialog,
  DangerConfirm,
  Dialog,
  Field,
  Input,
  MenuItem,
  MoreMenu,
  useToast,
} from '@/components/ui';
import { ACTIONS, MISSION_ACTIONS, MISSION_WORDS, ROUTES, WAITING } from '@/lib/vocabulary';
import type { BootstrapKit } from '@/server/missions/bootstrap-kit';
import type { MissionTokens, TokenView } from '@/server/missions/token-service';
import { TOKEN_NAME_MAX_LENGTH, TOKEN_NAME_RULE } from '@/lib/missions/token-name';

import { KitSteps, RevealDialog, revealedOf, type RevealedKey } from '../bootstrap-kit-view';
import { useAction } from '@/lib/http/post-json';

type Act =
  | { readonly kind: 'kit' }
  | { readonly kind: 'add-keys' }
  | { readonly kind: 'replace-key'; readonly token: TokenView }
  | { readonly kind: 'revoke-key'; readonly token: TokenView }
  | { readonly kind: 'stop' };

interface MissionActs {
  readonly team: MissionTokens;
  readonly busy: boolean;
  open(act: Act): void;
}

const ActsContext = createContext<MissionActs | null>(null);

export function useMissionActs(): MissionActs {
  const acts = useContext(ActsContext);
  if (!acts) throw new Error('useMissionActs must be used inside MissionActsProvider');
  return acts;
}

export function MissionActsProvider({
  team,
  kit,
  addOnOpen = false,
  children,
}: {
  team: MissionTokens;
  /** The kit with the masked key; `null` when the mission has no working key. */
  kit: BootstrapKit | null;
  /** "Add a key" opened with the page (the links of the post-issuance page). */
  addOnOpen?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const toast = useToast();
  const [act, setAct] = useState<Act | null>(addOnOpen ? { kind: 'add-keys' } : null);
  const { busy, error, setError, run } = useAction();
  const [revealed, setRevealed] = useState<RevealedKey | null>(null);
  const [keyName, setKeyName] = useState('');
  /** The new key's own expiry, `datetime-local` in the reader's time; empty: never. */
  const [keyExpiry, setKeyExpiry] = useState('');
  /** "Stop this mission" stops the missions it prepared too. */
  const [stopPrepared, setStopPrepared] = useState(false);

  const { mission } = team;
  const base = `/api/missions/${encodeURIComponent(mission.id)}`;

  /** The answer of a mission act, `null` when it failed (its sentence is then `error`). */
  const post = useCallback(
    async (path: string, body?: unknown): Promise<unknown> => {
      const answer = await run(`${base}${path}`, body);
      return answer.ok ? (answer.body ?? {}) : null;
    },
    [base, run],
  );

  function close() {
    setAct(null);
    setError(null);
    setKeyExpiry('');
    setStopPrepared(false);
  }

  /** The body of a key generated or replaced: its expiry, when one was chosen. */
  function keyBody(): { expires_at: string } | undefined {
    if (keyExpiry === '') return undefined;
    const at = new Date(keyExpiry);
    // An unusable date is sent as such: the server answers "not a valid date".
    return { expires_at: Number.isNaN(at.getTime()) ? keyExpiry : at.toISOString() };
  }

  const open = useCallback(
    (next: Act) => {
      setError(null);
      setAct(next);
    },
    [setError],
  );

  /** The answer that carries a key: shown once, then the page reloads its data. */
  function reveal(answer: unknown, title: string, label?: string): boolean {
    const made = revealedOf(answer);
    if (!made) return false;
    setAct(null);
    setKeyExpiry('');
    setRevealed({ title, label, ...made });
    return true;
  }

  async function createKey(name: string): Promise<boolean> {
    const answer = await post('/tokens', { name, ...keyBody() });
    return reveal(answer, `Key “${name}” for “${mission.name}”`, `The key ${name}`);
  }

  async function replaceKey(token: TokenView) {
    // One act on the server: the old key is retired and the new one issued together.
    const answer = await post(`/tokens/${encodeURIComponent(token.id)}/replace`, keyBody());
    if (!reveal(answer, `Key “${token.name}” for “${mission.name}”`, `The key ${token.name}`)) {
      router.refresh();
    }
  }

  async function revokeKey(token: TokenView) {
    if ((await post(`/tokens/${encodeURIComponent(token.id)}/revoke`)) === null) return;
    close();
    toast({
      title: `The key ${token.name} was revoked`,
      description: 'Its next call is refused. The other keys keep working.',
    });
    router.refresh();
  }

  async function stop() {
    const withPrepared = stopPrepared && team.prepared_active > 0;
    if ((await post('/revoke', withPrepared ? { prepared: true } : undefined)) === null) return;
    close();
    toast({
      title: 'The mission was stopped',
      description: withPrepared
        ? `Every key of it, and of the ${missionsCount(team.prepared_active)} it prepared, is refused now.`
        : 'Every key of it is refused now.',
    });
    router.refresh();
  }

  const value = useMemo<MissionActs>(() => ({ team, busy, open }), [team, busy, open]);

  const machineName = keyName.trim();

  return (
    <ActsContext.Provider value={value}>
      {children}

      <Dialog
        open={act?.kind === 'kit'}
        onClose={close}
        width="lg"
        divided
        title={ACTIONS.setupKit}
        description={kit ? MISSION_WORDS.kitWithoutKey : undefined}
        testId="kit-dialog"
        footer={
          <Button type="button" onClick={close}>
            Close
          </Button>
        }
      >
        {kit ? (
          <KitSteps kit={kit} />
        ) : (
          <p>
            {team.issuable
              ? 'This mission has no working key. Add one: it comes with the kit.'
              : MISSION_WORDS.notServing}
          </p>
        )}
        {error && act?.kind === 'kit' && <p role="alert">{error}</p>}
      </Dialog>

      <Dialog
        open={act?.kind === 'add-keys'}
        onClose={close}
        title={ACTIONS.addKeys}
        description="Every key works on the mission as it is: same permissions, same limits. Its calls are recorded under its name. The key is shown once, to you."
        dismissible={!busy}
        hint={WAITING.recorded}
        testId="add-keys-dialog"
        footer={
          <>
            <Button
              type="button"
              variant="primary"
              loading={busy}
              disabled={busy || !team.issuable || machineName === ''}
              onClick={() => {
                void createKey(machineName).then((made) => {
                  if (made) setKeyName('');
                });
              }}
            >
              Create the key
            </Button>
            <Button type="button" variant="ghost" onClick={close} disabled={busy}>
              {ACTIONS.cancel}
            </Button>
          </>
        }
      >
        <Field
          label="Name"
          htmlFor="mission-machine-key"
          shape={`up to ${TOKEN_NAME_MAX_LENGTH} characters`}
          hint={team.issuable ? TOKEN_NAME_RULE : MISSION_WORDS.notServing}
          error={error}
        >
          <Input
            id="mission-machine-key"
            value={keyName}
            onChange={(event) => setKeyName(event.target.value)}
            placeholder="CI runner"
            maxLength={TOKEN_NAME_MAX_LENGTH}
            autoComplete="off"
            data-testid="named-token-name"
          />
        </Field>
        <KeyExpiryField value={keyExpiry} onChange={setKeyExpiry} disabled={busy} />
      </Dialog>

      <ConfirmDialog
        open={act?.kind === 'replace-key'}
        title={act?.kind === 'replace-key' ? `Replace the key ${act.token.name}?` : ''}
        consequence={
          <>
            You get a new key of the same name, shown once.{' '}
            <strong>The current key stops working at once</strong>: an agent that uses it is refused
            from its next call, until you give it the new one. The other keys keep working.
          </>
        }
        confirmLabel={ACTIONS.replaceKey}
        busy={busy}
        error={error}
        hint={WAITING.recorded}
        onConfirm={() => {
          if (act?.kind === 'replace-key') void replaceKey(act.token);
        }}
        onCancel={close}
        testId="replace-key-dialog"
      >
        <KeyExpiryField value={keyExpiry} onChange={setKeyExpiry} disabled={busy} />
      </ConfirmDialog>

      {act?.kind === 'revoke-key' && (
        <DangerConfirm
          title={`Revoke the key ${act.token.name}?`}
          body={
            <>
              The key stops working at once: every call made with it is refused. The mission and the
              other keys do not change. A revoked key cannot be brought back: add a new one.
            </>
          }
          phrase={act.token.name}
          confirmLabel="Revoke the key"
          busy={busy}
          error={error}
          onCancel={close}
          onConfirm={() => void revokeKey(act.token)}
        />
      )}

      {act?.kind === 'stop' && (
        <DangerConfirm
          title="Stop this mission?"
          body={
            <>
              Every key of the mission stops working at once
              {team.tokens.length > 1 ? ` — all ${team.tokens.length} of them` : ''}: each call is
              refused from now on. This cannot be undone. To continue the work, duplicate the
              mission: the copy gets its own key.
            </>
          }
          phrase={mission.name}
          confirmLabel={MISSION_ACTIONS.stop}
          busy={busy}
          error={error}
          onCancel={close}
          onConfirm={() => void stop()}
        >
          {team.prepared_active > 0 && (
            <Checkbox
              checked={stopPrepared}
              onChange={(event) => setStopPrepared(event.target.checked)}
              disabled={busy}
              data-testid="stop-prepared"
            >
              Also stop the {missionsCount(team.prepared_active)} this mission prepared that{' '}
              {team.prepared_active === 1 ? 'is' : 'are'} not stopped yet. Left unticked, they keep
              working.
            </Checkbox>
          )}
        </DangerConfirm>
      )}

      {revealed && (
        <RevealDialog
          revealed={revealed}
          onDone={() => {
            setRevealed(null);
            router.refresh();
          }}
        />
      )}
      {error && act === null && !revealed && (
        <p role="alert" data-testid="mission-error">
          {error}
        </p>
      )}
    </ActsContext.Provider>
  );
}

/** The new key's own expiry, optional: empty, it never expires. */
function KeyExpiryField({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <Field
      label="Key expires"
      htmlFor="mission-key-expiry"
      shape="optional, your local time"
      hint="Empty: the key never expires. Once past, the key is refused; replace it to get a new one."
    >
      <Input
        id="mission-key-expiry"
        type="datetime-local"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        data-testid="key-expiry"
      />
    </Field>
  );
}

/** "1 mission", "3 missions". */
function missionsCount(count: number): string {
  return count === 1 ? '1 mission' : `${count} missions`;
}

/** A button of the page header that opens one of the dialogs. */
export function ActButton({
  act,
  children,
  variant = 'secondary',
}: {
  act: 'kit' | 'add-keys';
  children: React.ReactNode;
  variant?: 'primary' | 'secondary';
}) {
  const acts = useMissionActs();
  return (
    <Button type="button" variant={variant} onClick={() => acts.open({ kind: act })}>
      {children}
    </Button>
  );
}

/**
 * The acts on the mission itself, behind "···": each item is there only when
 * the server would take the act. The acts on a key are in "Keys", not here.
 */
export function MissionMenu({ missionId, stoppable }: { missionId: string; stoppable: boolean }) {
  const acts = useMissionActs();
  return (
    <MoreMenu label="More actions" testId="mission-menu">
      <MenuItem href={`${ROUTES.missions}/${missionId}/activity`}>
        {MISSION_ACTIONS.activity}
      </MenuItem>
      <MenuItem href={`${ROUTES.newMission}?from=${encodeURIComponent(missionId)}`}>
        {MISSION_ACTIONS.duplicate}
      </MenuItem>
      {stoppable && (
        <MenuItem danger onSelect={() => acts.open({ kind: 'stop' })}>
          {MISSION_ACTIONS.stop}
        </MenuItem>
      )}
    </MoreMenu>
  );
}
