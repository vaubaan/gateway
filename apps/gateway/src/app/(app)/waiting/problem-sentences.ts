/** The sentences of the request page (`request-view.tsx`) for an answer not taken. */

/** What the page says after an answer the server did not take, by its code. */
export const PROBLEM_SENTENCES: Readonly<Record<string, string>> = {
  'invalid-decision': 'That is not an answer this request takes.',
  'invalid-amount':
    'The number of calls to give back is a whole number, at least 1 and at most what was used since the last reset.',
  'invalid-expiry': 'The new end must be later than the current one.',
  'mission-closed':
    'The mission cannot run any more: only a refusal can be recorded on it. If the access behind it comes back, the request can be answered then, until it expires.',
  'mission-expired': 'The mission has ended: extend it first.',
  'risk-not-in-policy': 'The mission no longer includes this permission.',
  'label-gone': 'The label was deleted since: there is nothing to add.',
  'edit-refused':
    'The mission cannot take this label now: its creator could not add it either (the account may need reconnecting, or the mission changed meanwhile). Nothing was changed.',
  'nothing-consumed': 'Nothing was used on this permission since the last reset.',
  'no-expiry': 'The mission has no end date; there is nothing to extend.',
  'limit-reached':
    'This gateway already holds as many active missions as its ceiling allows: a new end would add one. End another mission first, or ask an administrator to raise the ceiling.',
  'request-not-open': 'The request was already answered, or it expired.',
  'unsupported-kind': 'That answer does not apply to this kind of request.',
};
