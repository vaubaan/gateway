'use client';

/**
 * The mission screen (spec §4.2, §7.4, §7.4 bis): creating and editing are one screen. A
 * mission is a long-lived role written as accounts and the labels picked on each (ADR
 * each-label-carries-its-rights-a-mission-picks-labels).
 *
 *   - Above the accounts: the name (or a copy of a mission, or a pasted agent's proposal), and
 *     when the mission ends (never, by default).
 *   - "+ Add an account" adds an account with every label that grants something ticked (`AccountPicker`); its card
 *     (`AccountCard`) reads each label's resources today and its rights, read-only, and the
 *     creator unticks what the role leaves out. Nothing about risks, gates or quotas is set
 *     here: an owner sets them on the account's labels.
 *   - A sticky bar says what changed (or what the mission holds) and saves.
 *
 * "Create mission" creates at once, with no confirmation (spec §4.2): the draft is the accounts
 * and labels, checked again by the server on arrival; a 422 shows its issues beside the
 * accounts. Once created, the screen becomes the key, shown once, with the kit (`KeyReveal`).
 *
 * With `edit`, the same screen edits a mission after issuance (ADR
 * mission-editable-after-issuance): prefilled, its end date "as it is", judged by `judgeEdit`
 * (again by the server), and "Save changes" saves at once and lands on the mission page with
 * its "Saved" callout.
 */
import Link from 'next/link';
import { useMemo, useState } from 'react';

import {
  Button,
  ButtonLink,
  Callout,
  Field,
  Input,
  PageHeader,
  Row,
  Rows,
  Section,
  Select,
  ServiceMark,
  Textarea,
  type ServiceMarkIcon,
} from '@/components/ui';
import {
  DOC_PAGES,
  ACTIONS,
  CARD_WORDS,
  count,
  expiresOn,
  listed,
  MISSION_ACTIONS,
  MISSION_WORDS,
  PAGES,
  ROUTES,
  shortDate,
  TERMS,
  LOST_ACCOUNT_WORDS,
} from '@/lib/vocabulary';
import type { BootstrapKit } from '@/server/missions/bootstrap-kit';
import type {
  IssuanceAccount,
  MissionPreview,
  PreviewIssue,
  ResolvedDraftAccount,
} from '@/lib/missions/model';
import { hasChanges, judgeEdit } from '@/lib/missions/mission-edit';
import { previewDraft } from '@/lib/missions/preview';
import { MS_PER_DAY } from '@vaubaan/shared/time';

import { KeyReveal, revealedOf } from '../bootstrap-kit-view';
import { FirstCallWait } from '../first-call-wait';
import { messageOf } from '@/lib/http/message-of';
import { useAction, type PostAnswer } from '@/lib/http/post-json';
import styles from '../missions.styles';
import cardStyles from '../cards/cards.styles';
import { AccountCard } from '../cards/account-card';
import { AccountPicker } from '../cards/account-picker';
import { changeSummary } from '../cards/card-model';
import { LostAccountCard } from '../cards/lost-account-card';
import {
  accountsOf,
  addAccount,
  draftOf,
  EXPIRY_CHOICES,
  expiryOf,
  initialFormState,
  issueSentence,
  issuesOfAccount,
  loadResolved,
  removeAccount,
  tickLabel,
  type ExpiryChoice,
  type FormState,
} from './form-state';
import { editDraftOf, initialEditState, type EditSource } from './edit-state';
import { OpenAccountLabel } from './open-account-label';
import { isRecord } from '@vaubaan/shared/guards';

export interface InitialDraft {
  readonly name: string;
  readonly resolved: readonly ResolvedDraftAccount[];
  /** What could not be carried over from the source (an account no longer usable, a label gone). */
  readonly issues: readonly PreviewIssue[];
  readonly sourceName: string;
  /** A copy of a mission, or the platform management mission on a Vaubaan account. */
  readonly origin: 'copy' | 'platform';
  /** The platform account's id when its root label allows nothing yet: offered at Careful. */
  readonly closedAccount?: string;
  /** How the closed root label reads on that account (its plugin's root word). */
  readonly closedWord?: string;
}

interface Created {
  readonly missionId: string;
  readonly name: string;
  readonly secret: string;
  readonly kit: BootstrapKit;
  readonly labels: number;
  readonly services: readonly string[];
}

function isChoice<T extends string>(choices: readonly { id: T }[], raw: string): raw is T {
  return choices.some((c) => c.id === raw);
}

function startState(
  context: readonly IssuanceAccount[],
  initial: InitialDraft | null,
  adding: string | null,
): FormState {
  const blank = initialFormState();
  if (initial) return { ...loadResolved(context, blank, initial.resolved), name: initial.name };
  const account = adding ? context.find((c) => c.id === adding) : undefined;
  return account ? addAccount(blank, account) : blank;
}

export function MissionForm({
  context,
  missions,
  initial,
  adding = null,
  icons,
  edit = null,
}: {
  context: readonly IssuanceAccount[];
  /** Per service id: its mark (`serviceIconOf`), `null` for a plugin that declares none. */
  icons: Readonly<Record<string, ServiceMarkIcon | null>>;
  missions: readonly { id: string; name: string }[];
  initial: InitialDraft | null;
  /** The account the creation starts with (`?account=`), every label that grants something ticked. */
  adding?: string | null;
  /** The mission this screen edits; `null` for a creation. */
  edit?: EditSource | null;
}) {
  const [opening] = useState(() =>
    edit ? initialEditState(context, edit.snapshot) : startState(context, initial, adding),
  );
  const [state, setState] = useState<FormState>(opening);
  const [picking, setPicking] = useState(false);
  const [now] = useState(() => new Date());
  const { busy, error, setError, run } = useAction();
  const [serverIssues, setServerIssues] = useState<readonly PreviewIssue[]>([]);
  const [created, setCreated] = useState<Created | null>(null);
  const [proposalOpen, setProposalOpen] = useState(false);
  const [proposalText, setProposalText] = useState('');
  const [proposalReport, setProposalReport] = useState<MissionPreview | null>(null);
  // "Remove from mission" on a lost account's card: left out of the draft when saved.
  const [removedLost, setRemovedLost] = useState<ReadonlySet<string>>(() => new Set());
  const lostCards = (edit?.lost ?? []).filter(
    (lost) => !context.some((c) => c.id === lost.account_id),
  );

  const preview = useMemo(
    () => previewDraft({ accounts: context, now }, draftOf(state, now)),
    [context, state, now],
  );
  // An edit is judged on what it moves, against the mission as it stands.
  const judgement = useMemo(
    () =>
      edit
        ? judgeEdit(
            { accounts: context, now },
            edit.snapshot,
            editDraftOf(context, state, edit.snapshot, now, removedLost),
          )
        : null,
    [context, state, now, edit, removedLost],
  );
  const changed = judgement ? hasChanges(judgement.changes) : false;
  const issues = serverIssues.length > 0 ? serverIssues : (judgement?.issues ?? preview.issues);
  const ready = judgement ? judgement.ok && changed : preview.ok;
  const expiresAt = expiryOf(state, now);
  const shown = accountsOf(context, state);

  function patch(next: Partial<FormState>) {
    setServerIssues([]);
    setState((s) => ({ ...s, ...next }));
  }
  function update(change: (s: FormState) => FormState) {
    setServerIssues([]);
    setState(change);
  }

  async function create() {
    const answer = await run('/api/missions', draftOf(state, new Date()), {
      errorOf: refusalOf,
    });
    const { body } = answer;
    const made = revealedOf(body);
    if (answer.status === 201 && isCreatedBody(body) && made) {
      setCreated({
        missionId: body.mission.id,
        name: body.mission.name,
        ...made,
        labels: shown.reduce((sum, { pick }) => sum + pick.labels.length, 0),
        services: [...new Set(shown.map(({ account }) => account.service_label))],
      });
    } else if (answer.status === 422 && isRefusedBody(body)) {
      setServerIssues(body.preview.issues);
    }
  }

  /** "Save changes": the edit, judged again by the server, applied at once. */
  async function save() {
    if (!edit) return;
    const answer = await run(
      `/api/missions/${encodeURIComponent(edit.missionId)}/edit`,
      {
        draft: editDraftOf(context, state, edit.snapshot, new Date(), removedLost),
        revision: edit.revision,
      },
      { errorOf: refusalOf },
    );
    if (answer.ok) {
      window.location.assign(`${ROUTES.missions}/${edit.missionId}?edited=1`);
      return;
    }
    if (answer.status === 422 && isIssuesBody(answer.body)) {
      setServerIssues(answer.body.issues);
    }
  }

  async function checkProposal() {
    setError(null);
    setProposalReport(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(proposalText);
    } catch {
      // expected: the pasted proposal is the person's text; not JSON is said to them
      setError('The proposal is not valid JSON.');
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      setError('The proposal must be a JSON object with a "accounts" list.');
      return;
    }
    const proposal = parsed as Record<string, unknown>;
    // A proposal may be a whole draft or only its accounts: the rest comes from the form.
    const draft = {
      name: typeof proposal.name === 'string' ? proposal.name : state.name,
      accounts: proposal.accounts ?? [],
      expires_at: proposal.expires_at ?? null,
    };
    const answer = await run('/api/missions/preview', draft, {
      errorOf: (refused) => problemsOf(refused.body) ?? refused.message,
    });
    const { body } = answer;
    if (!answer.ok) return;
    if (!isPreviewBody(body)) {
      setError(problemsOf(body) ?? messageOf(body, answer.status));
      return;
    }
    const loaded = loadResolved(context, initialFormState(), body.preview.resolved);
    setState({
      ...loaded,
      name: body.preview.name || state.name,
      expiry: body.preview.expires_at ? 'custom' : 'never',
      expiryCustom: body.preview.expires_at ? toLocalInput(body.preview.expires_at) : '',
    });
    setServerIssues([]);
    setProposalReport(body.preview);
  }

  if (created) return <CreatedView created={created} expiresAt={expiresAt} now={now} />;

  const crumbs = edit
    ? [
        { label: 'Missions', href: ROUTES.missions },
        { label: edit.snapshot.name, href: `${ROUTES.missions}/${edit.missionId}` },
        { label: MISSION_ACTIONS.editMission },
      ]
    : [{ label: 'Missions', href: ROUTES.missions }, { label: PAGES.newMission.title }];
  const title = edit
    ? `${MISSION_ACTIONS.editMission} “${edit.snapshot.name}”`
    : PAGES.newMission.title;
  const lede = edit ? MISSION_WORDS.editLede : PAGES.newMission.lede;
  const doc = edit ? DOC_PAGES.editMission : DOC_PAGES.newMission;

  if (context.length === 0) {
    return (
      <>
        <PageHeader crumbs={crumbs} title={title} lede={lede} doc={doc} />
        <Callout
          tone="info"
          title="Connect an account first"
          action={<ButtonLink href={ROUTES.accounts}>{ACTIONS.connectAccount}</ButtonLink>}
          testId="no-account"
        >
          A mission is created on accounts you own or were given access to. You have none yet.
        </Callout>
      </>
    );
  }

  const phrases = edit
    ? [
        ...lostCards
          .filter((lost) => removedLost.has(lost.account_id))
          .map((lost) =>
            LOST_ACCOUNT_WORDS.removed(
              lost.display_name === null
                ? lost.service_label
                : `${lost.service_label} · ${lost.display_name}`,
            ),
          ),
        ...changeSummary(context, opening, state, {
          before: edit.snapshot.expires_at,
          after: expiresAt,
        }),
      ]
    : [];
  function toggleRemoved(accountId: string) {
    setServerIssues([]);
    setRemovedLost((was) => {
      const next = new Set(was);
      if (!next.delete(accountId)) next.add(accountId);
      return next;
    });
  }
  const tickedLabels = shown.reduce((sum, { pick }) => sum + pick.labels.length, 0);
  const shownIds = new Set(shown.map(({ account }) => account.id));
  const loose = issues.filter((i) => i.account_id === undefined || !shownIds.has(i.account_id));

  return (
    <>
      <PageHeader crumbs={crumbs} title={title} lede={lede} doc={doc} />

      {initial && !edit && initial.origin === 'platform' && (
        <div className={styles.block}>
          <Callout tone="info" title="The platform management mission" testId="platform-mission">
            Your {initial.sourceName} account with its labels: what the agent may do there, and what
            it asks you first, is what you set on the account&apos;s labels. Change anything before
            you create it. A mission it prepares never holds a Vaubaan account.
            {initial.closedAccount !== undefined && (
              <OpenAccountLabel
                accountId={initial.closedAccount}
                word={initial.closedWord ?? 'account'}
              />
            )}
          </Callout>
        </div>
      )}

      {initial && !edit && initial.origin === 'copy' && (
        <div className={styles.block}>
          <Callout
            tone={initial.issues.length > 0 ? 'warn' : 'info'}
            title={`Duplicating “${initial.sourceName}”`}
            testId="duplicating"
          >
            Same accounts and labels; the copy gets its own key and counts on its own.
            {initial.issues.length > 0 && (
              <ul className={styles.issueList}>
                {initial.issues.map((i) => (
                  <li key={i.message}>{issueSentence(i, context)}</li>
                ))}
              </ul>
            )}
          </Callout>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy) return;
          void (edit ? save() : create());
        }}
      >
        <div className={cardStyles.fields}>
          <Field label="Name" htmlFor="mission-name">
            <Input
              id="mission-name"
              value={state.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="What role is it? Maintain production"
              aria-label="Mission name"
              maxLength={120}
              autoFocus
            />
          </Field>
          <Field label="Ends" htmlFor="mission-expiry">
            <Select
              id="mission-expiry"
              value={state.expiry}
              onChange={(e) => {
                if (isChoice<ExpiryChoice>(EXPIRY_CHOICES, e.target.value)) {
                  patch({ expiry: e.target.value });
                }
              }}
            >
              {EXPIRY_CHOICES.filter((x) => edit !== null || x.id !== 'keep').map((x) => (
                <option key={x.id} value={x.id}>
                  {x.id === 'keep'
                    ? `${x.label} · ${expiresOn(state.keptExpiry ?? null, now)}`
                    : x.days === null
                      ? x.label
                      : `${x.label} · ${shortDate(new Date(now.getTime() + x.days * MS_PER_DAY), now)}`}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {state.expiry === 'custom' && (
          <div className={styles.expiryDate}>
            <Field label="Ends on" htmlFor="mission-expiry-date" shape="your local time">
              <Input
                id="mission-expiry-date"
                type="datetime-local"
                value={state.expiryCustom}
                onChange={(e) => patch({ expiryCustom: e.target.value })}
              />
            </Field>
          </div>
        )}

        {!edit && (
          <div className={cardStyles.startRow}>
            {missions.length > 0 && (
              <Select
                value=""
                className={styles.startFrom}
                aria-label="Start from one of your missions"
                onChange={(e) => {
                  // A full navigation: the screen starts again from the copy, not from this state.
                  if (e.target.value) {
                    window.location.assign(
                      `${ROUTES.newMission}?from=${encodeURIComponent(e.target.value)}`,
                    );
                  }
                }}
              >
                <option value="">{MISSION_ACTIONS.startFrom}</option>
                {missions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            )}
            <Button
              type="button"
              aria-expanded={proposalOpen}
              onClick={() => setProposalOpen((o) => !o)}
            >
              {MISSION_ACTIONS.pasteProposal}
            </Button>
          </div>
        )}
        {proposalOpen && !edit && (
          <div className={styles.proposal}>
            <Field
              label="What the agent proposed"
              htmlFor="mission-proposal"
              shape="JSON, as its management tools print it"
              hint="Nothing is created: the accounts and labels you may use fill the screen, the rest is listed."
            >
              <Textarea
                id="mission-proposal"
                mono
                value={proposalText}
                onChange={(e) => setProposalText(e.target.value)}
                aria-label="Agent proposal (JSON)"
                placeholder='{"accounts":[{"service":"github","labels":["dev"]}]}'
                spellCheck={false}
              />
            </Field>
            <div>
              <Button
                type="button"
                size="sm"
                onClick={() => void checkProposal()}
                disabled={busy || proposalText.trim() === ''}
              >
                Check and load
              </Button>
            </div>
            {proposalReport && (
              <Callout
                tone={proposalReport.ok ? 'ok' : 'warn'}
                title={`Loaded ${count(proposalReport.accounts.length, TERMS.account)}`}
                testId="proposal-report"
              >
                {proposalReport.issues.length === 0 ? (
                  'Every account and label the proposal names is one you may use.'
                ) : (
                  <ul className={styles.issueList}>
                    {proposalReport.issues.map((i) => (
                      <li key={i.message}>{issueSentence(i, context)}</li>
                    ))}
                  </ul>
                )}
              </Callout>
            )}
          </div>
        )}

        <div className={cardStyles.cards} data-testid="cards">
          {lostCards.map((lost) => {
            const removing = removedLost.has(lost.account_id);
            return (
              <LostAccountCard
                key={`lost:${lost.account_id}`}
                lost={lost}
                icon={lost.icon}
                removing={removing}
                action={
                  <Button
                    type="button"
                    size="sm"
                    variant={removing ? 'secondary' : 'danger'}
                    onClick={() => toggleRemoved(lost.account_id)}
                    data-testid="remove-lost-account"
                  >
                    {removing ? LOST_ACCOUNT_WORDS.keep : LOST_ACCOUNT_WORDS.remove}
                  </Button>
                }
              />
            );
          })}
          {shown.length === 0 && <p className={styles.quiet}>{CARD_WORDS.nothingYet}</p>}
          {shown.map(({ account, pick }) => (
            <AccountCard
              key={account.id}
              account={account}
              labels={account.labels}
              icon={icons[account.service] ?? null}
              ticked={pick.labels}
              issues={issuesOfAccount(issues, account.id).map((i) => issueSentence(i, context))}
              onTick={(name, on) => update((s) => tickLabel(s, account, name, on))}
              onRemove={() => update((s) => removeAccount(s, account.id))}
            />
          ))}
          <div className={cardStyles.addRow}>
            <Button type="button" onClick={() => setPicking(true)} data-testid="add-account">
              {CARD_WORDS.addAccount}
            </Button>
            <span className={cardStyles.marks} aria-hidden="true">
              {[...new Map(context.map((c) => [c.service, c])).values()].map((c) => (
                <ServiceMark
                  key={c.service}
                  name={c.service_label}
                  icon={icons[c.service] ?? null}
                />
              ))}
            </span>
          </div>
        </div>

        <div className={cardStyles.bar} data-testid="summary-bar">
          <div className={cardStyles.barText}>
            <span data-testid="summary">
              {edit
                ? phrases.length === 0
                  ? MISSION_WORDS.nothingChangedYet
                  : `${CARD_WORDS.changes(phrases.length)}: ${listed(phrases, 4)}`
                : CARD_WORDS.creationSummary(shown.length, tickedLabels)}
            </span>
            {loose.length > 0 && (
              <ul className={cardStyles.barIssues} data-testid="issues">
                {loose.map((i) => (
                  <li key={`${i.code}:${i.message}`}>{issueSentence(i, context)}</li>
                ))}
              </ul>
            )}
            {issues.length > loose.length && (
              <span className={styles.quietText} data-testid="card-issue-count">
                {' '}
                · {count(issues.length - loose.length, { one: 'issue', many: 'issues' })} on the
                accounts
              </span>
            )}
            {error && (
              <p className={styles.railRefused} role="alert" data-testid="create-error">
                {edit ? 'Not saved' : 'Not created'}: {error}
              </p>
            )}
          </div>
          <div className={cardStyles.barActions}>
            <ButtonLink
              href={edit ? `${ROUTES.missions}/${edit.missionId}` : ROUTES.missions}
              variant="ghost"
            >
              {ACTIONS.cancel}
            </ButtonLink>
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabled={busy || !ready}
              data-testid="mission-submit"
            >
              {busy
                ? edit
                  ? 'Saving…'
                  : 'Creating…'
                : edit
                  ? MISSION_ACTIONS.saveChanges
                  : ACTIONS.createMission}
            </Button>
          </div>
        </div>
      </form>

      {picking && (
        <AccountPicker
          context={context}
          taken={new Set(state.accounts.map((a) => a.accountId))}
          icons={icons}
          onCancel={() => setPicking(false)}
          onPick={(account) => {
            setPicking(false);
            update((s) => addAccount(s, account));
          }}
        />
      )}
    </>
  );
}

/** Right after "Create mission": the key, once, and what the agent needs to start. */
function CreatedView({
  created,
  expiresAt,
  now,
}: {
  created: Created;
  expiresAt: string | null;
  now: Date;
}) {
  const missionPath = `${ROUTES.missions}/${created.missionId}`;
  return (
    <div data-testid="created">
      <PageHeader
        width="narrow"
        doc={DOC_PAGES.mission}
        crumbs={[{ label: 'Missions', href: ROUTES.missions }, { label: created.name }]}
        title={created.name}
        lede={`Created just now · ${count(created.labels, TERMS.label)} on ${listed([...created.services], 3)} · ${expiresOn(expiresAt, now)}`}
        secondary={[
          <ButtonLink key="open" href={missionPath}>
            {MISSION_ACTIONS.openMission}
          </ButtonLink>,
        ]}
      />
      <Section first title="Your key" note={MISSION_WORDS.keyShownOnce}>
        <KeyReveal secret={created.secret} kit={created.kit} />
        <div className="mt-4">
          <FirstCallWait missionId={created.missionId} />
        </div>
      </Section>
      <Section title="Working with others?">
        <Rows>
          <Row
            title="Add a teammate"
            description="They sign in and generate their own key; every call they make is in their name. Same accounts, same labels."
            end={
              <ButtonLink href={`${missionPath}?add=teammate#keys`} size="sm">
                {ACTIONS.addTeammate}
              </ButtonLink>
            }
          />
          <Row
            title="Add a machine key"
            description="For CI or a shared machine that has no account. Named by you, revoked on its own."
            end={
              <ButtonLink href={`${missionPath}?add=machine#keys`} size="sm">
                {ACTIONS.newMachineKey}
              </ButtonLink>
            }
          />
        </Rows>
      </Section>
      <p className={styles.quiet}>
        Leaving this page hides the key for good. <Link href={missionPath}>The mission page</Link>{' '}
        keeps the kit, without the key.
      </p>
    </div>
  );
}

/** An ISO instant as the value of a `datetime-local` input (the viewer's time zone). */
function toLocalInput(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function isCreatedBody(body: unknown): body is { mission: { id: string; name: string } } {
  return isRecord(body) && isRecord(body.mission) && typeof body.mission.id === 'string';
}

function isRefusedBody(body: unknown): body is { preview: MissionPreview } {
  return isRecord(body) && isRecord(body.preview) && Array.isArray(body.preview.issues);
}

function isPreviewBody(body: unknown): body is { preview: MissionPreview } {
  return isRefusedBody(body) && Array.isArray(body.preview.resolved);
}

/** A refused draft lists its problems; any other refusal states one message. */
function problemsOf(body: unknown): string | null {
  if (isRecord(body) && Array.isArray(body.problems)) return body.problems.map(String).join('; ');
  return null;
}

/** An edit refused for its draft (422) lists the issues the screen shows beside its cards. */
function isIssuesBody(body: unknown): body is { issues: readonly PreviewIssue[] } {
  return (
    isRecord(body) &&
    Array.isArray(body.issues) &&
    body.issues.every((issue) => isRecord(issue) && typeof issue.message === 'string')
  );
}

/**
 * The error a refusal of the mission API shows: none for the 422 the screen shows as
 * issues beside its cards, the problems of a refused draft, or the gateway's sentence.
 */
function refusalOf(answer: Extract<PostAnswer, { ok: false }>): string | null {
  if (answer.status === 422 && (isRefusedBody(answer.body) || isIssuesBody(answer.body))) {
    return null;
  }
  return problemsOf(answer.body) ?? answer.message;
}
