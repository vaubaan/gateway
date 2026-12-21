'use client';

/**
 * "Correspondents" on the account page (spec §2.3, §4.4): a user's labels of the people a
 * call names (mail, a send, an event's guests), each a name, comma-separated patterns and
 * addresses written by hand, one part per kind (Outlook: the people of the mailbox, the
 * attendees of the calendars). SDK 5.x (`view.sorted` false): one part, never granted, never a
 * rule, a mission's permission lines name them. SDK 6: labels of the account's sorting at each
 * correspondent type, picked by missions; their rights are set on the Labels page, linked from
 * each label that carries none, and one whose rule only the Labels page can write is read-only
 * here. Written over `/api/accounts/<id>/correspondents`, which checks everything again
 * (`correspondents.ts`).
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button, Field, Input, LabelTag, Section, Textarea } from '@/components/ui';
import { deleteJson, patchJson, postJson } from '@/lib/http/post-json';
import { ACTIONS, CORRESPONDENT_WORDS } from '@/lib/vocabulary';
import type {
  CorrespondentLabelView,
  CorrespondentPart,
  CorrespondentsView,
} from '@/server/accounts/correspondents';

import styles from './labels/labels.styles';

interface Draft {
  readonly name: string;
  readonly pattern: string;
  /** The addresses by hand, one per line. */
  readonly written: string;
}

const EMPTY: Draft = { name: '', pattern: '', written: '' };

function draftOf(label: CorrespondentLabelView): Draft {
  return { name: label.name, pattern: label.pattern ?? '', written: label.identifiers.join('\n') };
}

/** "matching *@vendor.com · by hand ceo@partner.com". */
function givenTo(label: CorrespondentLabelView): string {
  return [
    ...(label.pattern ? [`${CORRESPONDENT_WORDS.matching} ${label.pattern}`] : []),
    ...(label.identifiers.length > 0
      ? [`${CORRESPONDENT_WORDS.byHand} ${label.identifiers.join(', ')}`]
      : []),
  ].join(' · ');
}

export function CorrespondentsSection({
  url,
  service,
  view,
}: {
  /** `/api/accounts/<id>/correspondents`. */
  url: string;
  service: string;
  view: CorrespondentsView;
}) {
  return (
    <div id={CORRESPONDENT_WORDS.anchor} data-testid="account-correspondents">
      {view.parts.map((part) => (
        <CorrespondentPartSection
          key={part.type}
          url={url}
          service={service}
          sorted={view.sorted}
          part={part}
        />
      ))}
    </div>
  );
}

/** One kind of correspondent: its labels, a form to write one. */
function CorrespondentPartSection({
  url,
  service,
  sorted,
  part,
}: {
  url: string;
  service: string;
  sorted: boolean;
  part: CorrespondentPart;
}) {
  const router = useRouter();
  // `null`: closed; `'new'` or a label id: the form open on it.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  function open(id: string, from: Draft) {
    setError(null);
    setEditing(id);
    setDraft(from);
  }

  async function send(act: () => ReturnType<typeof postJson>) {
    setBusy(true);
    setError(null);
    const answer = await act();
    setBusy(false);
    if (!answer.ok) {
      setError(answer.message);
      return;
    }
    setEditing(null);
    router.refresh();
  }

  function save() {
    const body = {
      ...(editing === 'new' ? { type: part.type } : {}),
      name: draft.name.trim(),
      pattern: draft.pattern.trim() === '' ? null : draft.pattern.trim(),
      identifiers: draft.written.split(/[\n,]/).filter((value) => value.trim() !== ''),
    };
    const target = editing === 'new' || editing === null ? null : editing;
    return send(() =>
      target === null
        ? postJson(url, body)
        : patchJson(`${url}/${encodeURIComponent(target)}`, body),
    );
  }

  const form = (
    <div className={styles.editor} data-testid="correspondent-form">
      <Field
        label={CORRESPONDENT_WORDS.name}
        htmlFor={`correspondent-name-${part.type}`}
        shape="a-z, 0-9, -"
      >
        <Input
          id={`correspondent-name-${part.type}`}
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
          mono
          autoFocus
        />
      </Field>
      <Field
        label={CORRESPONDENT_WORDS.patterns}
        htmlFor={`correspondent-pattern-${part.type}`}
        shape={CORRESPONDENT_WORDS.patternsShape}
      >
        <Input
          id={`correspondent-pattern-${part.type}`}
          value={draft.pattern}
          placeholder={part.example ?? undefined}
          onChange={(e) => set({ pattern: e.target.value })}
          mono
        />
      </Field>
      <Field
        label={CORRESPONDENT_WORDS.written(part.word.other)}
        htmlFor={`correspondent-written-${part.type}`}
      >
        <Textarea
          id={`correspondent-written-${part.type}`}
          value={draft.written}
          rows={3}
          onChange={(e) => set({ written: e.target.value })}
          mono
        />
      </Field>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={busy || draft.name.trim() === ''}
          onClick={() => void save()}
        >
          {CORRESPONDENT_WORDS.save}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
          {ACTIONS.cancel}
        </Button>
      </div>
    </div>
  );

  return (
    <Section
      title={CORRESPONDENT_WORDS.title(part.word.other)}
      note={(sorted ? CORRESPONDENT_WORDS.ledeSorted : CORRESPONDENT_WORDS.lede)(
        part.word.other,
        service,
      )}
      testId={`correspondents-${part.type}`}
      id={CORRESPONDENT_WORDS.partAnchor(part.type)}
    >
      <div className={styles.panel}>
        {part.labels.length === 0 ? (
          <p className={styles.quiet}>{CORRESPONDENT_WORDS.none}</p>
        ) : (
          <ul className={styles.list}>
            {part.labels.map((label) => (
              <li
                key={label.id}
                className={styles.line}
                data-testid={`correspondent-${label.name}`}
              >
                <LabelTag name={label.name} />
                <span className={styles.lineText}>
                  {givenTo(label)}
                  {label.named_by.length > 0 &&
                    ` · ${(sorted ? CORRESPONDENT_WORDS.pickedBy : CORRESPONDENT_WORDS.namedBy)(label.named_by.map((m) => m.name))}`}
                  {label.rights_link !== null && (
                    <span data-testid="correspondent-no-rights">
                      {' · '}
                      {CORRESPONDENT_WORDS.noRights}{' '}
                      <a href={label.rights_link}>{CORRESPONDENT_WORDS.giveRights}</a>
                    </span>
                  )}
                  {!label.editable && (
                    <span data-testid="correspondent-read-only">
                      {' · '}
                      {CORRESPONDENT_WORDS.readOnly}{' '}
                      <a href={`#label-${encodeURIComponent(label.id)}`}>
                        {CORRESPONDENT_WORDS.editThere}
                      </a>
                    </span>
                  )}
                </span>
                {label.editable && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`${CORRESPONDENT_WORDS.edit} ${label.name}`}
                    onClick={() => open(label.id, draftOf(label))}
                  >
                    {CORRESPONDENT_WORDS.edit}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`${CORRESPONDENT_WORDS.remove} ${label.name}`}
                  disabled={busy}
                  onClick={() =>
                    void send(() => deleteJson(`${url}/${encodeURIComponent(label.id)}`))
                  }
                >
                  {CORRESPONDENT_WORDS.remove}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {editing !== null ? (
          form
        ) : (
          <div>
            <Button type="button" size="sm" onClick={() => open('new', EMPTY)}>
              {CORRESPONDENT_WORDS.newLabel}
            </Button>
          </div>
        )}
      </div>
    </Section>
  );
}
