/**
 * Host-agnostic HTTP handlers of a person's messaging addresses, mail switch and working hours (`Request →
 * Response`, never `next`). The route files under `src/app/api/notifications/**` are
 * one-line adapters over these. Every one is a form post of Settings → Notifications; the
 * remove, the mail switch and the working hours answer 303 back to it, `?done=<act>` or `?problem=<code>`.
 * Adding answers JSON instead, because a generic address's signing secret is shown once,
 * in that answer and nowhere else (`AddAddressForm` posts it from the page):
 * `201 { address, signing_secret }` (`null` but for a generic address) or
 * `400 { problem, status? }` (`status`: the HTTP status of a test message the service refused).
 *
 *   POST /api/notifications/addresses               kind, label, url → the test message
 *                                                    leaves; stored only on a 2xx
 *   POST /api/notifications/addresses/:id/remove    asked first (`ConfirmSubmit`)
 *   POST /api/notifications/mail                    mail=on (anything else: off)
 *   POST /api/notifications/working-hours           day (repeated), start, end, time_zone
 *
 * The checks are the devices' (`handlers.ts`): a bearer is refused, then origin and a user
 * session. A form is read to `MAX_FORM_BYTES` at most.
 */
import { readBoundedText } from '../http/bounded-body';
import type { AddressProblem, AddressService } from './address-service';
import { backToPage, done, json, PROBLEM_PARAM, signedIn, type SignInDeps } from './handlers';
import type { MailChannel, MailProblem } from './mail-channel';
import type { WorkingHoursProblem, WorkingHoursService } from './working-hours';

export const ADDRESSES_API = '/api/notifications/addresses';
export const addressRemovePath = (addressId: string): string =>
  `${ADDRESSES_API}/${encodeURIComponent(addressId)}/remove`;
export const MAIL_API = '/api/notifications/mail';

/** The fields of the forms. */
export const ADDRESS_FIELDS = { kind: 'kind', label: 'label', url: 'url' } as const;
export const MAIL_FIELD = 'mail';
/** The HTTP status of a refused test message, beside `?problem=test-failed`. */
export const STATUS_PARAM = 'status';

const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;

/** A kind, a label and a URL of 2048 characters, form-encoded: well under this. */
export const MAX_FORM_BYTES = 8 * 1024;

export interface ChannelHandlerDeps extends SignInDeps {
  readonly addresses: AddressService;
  readonly mail: MailChannel;
  readonly workingHours: WorkingHoursService;
}

export interface ChannelHandlers {
  addAddress(request: Request): Promise<Response>;
  removeAddress(request: Request, addressId: string): Promise<Response>;
  setMail(request: Request): Promise<Response>;
  setWorkingHours(request: Request): Promise<Response>;
}

/** The form's fields, or `null` when the body is too large or not a form. */
async function boundedForm(request: Request): Promise<URLSearchParams | null> {
  const text = await readBoundedText(request, MAX_FORM_BYTES);
  return text === null ? null : new URLSearchParams(text);
}

const problem = (
  code: AddressProblem | MailProblem | WorkingHoursProblem,
  status?: number | null,
): Response =>
  backToPage(
    `${PROBLEM_PARAM}=${code}${status === undefined || status === null ? '' : `&${STATUS_PARAM}=${status}`}`,
  );

export function createChannelHandlers(deps: ChannelHandlerDeps): ChannelHandlers {
  return {
    async addAddress(request) {
      const session = await signedIn(request, deps);
      if (!session.ok) return session.response;
      const form = await boundedForm(request);
      if (form === null) return json(HTTP_BAD_REQUEST, { problem: 'invalid-address' });
      const result = await deps.addresses.add(session.user, {
        kind: form.get(ADDRESS_FIELDS.kind),
        label: form.get(ADDRESS_FIELDS.label),
        url: form.get(ADDRESS_FIELDS.url),
      });
      if (!result.ok) {
        return json(HTTP_BAD_REQUEST, {
          problem: result.problem,
          ...(result.status === undefined ? {} : { status: result.status }),
        });
      }
      // The one place the signing secret is ever shown.
      return json(HTTP_CREATED, { address: result.address, signing_secret: result.signingSecret });
    },

    async removeAddress(request, addressId) {
      const session = await signedIn(request, deps);
      if (!session.ok) return session.response;
      const result = await deps.addresses.remove(session.user, addressId);
      return result.ok ? done('address-removed') : problem(result.problem);
    },

    async setMail(request) {
      const session = await signedIn(request, deps);
      if (!session.ok) return session.response;
      const form = await boundedForm(request);
      // Anything but `on` switches off: off is always safe.
      const result = await deps.mail.set(session.user, form?.get(MAIL_FIELD) === 'on');
      if (!result.ok) return problem(result.problem);
      return done(result.on ? 'mail-on' : 'mail-off');
    },

    async setWorkingHours(request) {
      const session = await signedIn(request, deps);
      if (!session.ok) return session.response;
      const result = await deps.workingHours.save(session.user, await boundedForm(request));
      return result.ok ? done('working-hours-saved') : problem(result.problem);
    },
  };
}
