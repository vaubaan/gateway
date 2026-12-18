/**
 * The paths of an account's page and of the acts on its users, read by the handlers and the
 * pages (spec §4.2; handbook web-app).
 */
import { ACCOUNTS_PATH } from './service';

export function accountPath(accountId: string): string {
  return `${ACCOUNTS_PATH}/${encodeURIComponent(accountId)}`;
}

/**
 * Where the accounts no active user is left on are listed: the admin page (spec §4.2, see
 * docs/handbook/web-app.md).
 */
export const WITHOUT_USER_ACCOUNTS_PAGE = '/admin#without-user';
/** The HTTP action that gives a user to an account left without one (administrator). */
export function giveUserPath(accountId: string): string {
  return `/admin/accounts/${encodeURIComponent(accountId)}/give-user`;
}
/** The HTTP action that adds a person, by email, as a user of the account. */
export function addUserPath(accountId: string): string {
  return `${accountPath(accountId)}/users`;
}
/** The HTTP action that removes one user of the account. */
export function removeUserPath(accountId: string, userId: string): string {
  return `${accountPath(accountId)}/users/${encodeURIComponent(userId)}/remove`;
}
/** The HTTP action by which the actor leaves the account. */
export function leavePath(accountId: string): string {
  return `${accountPath(accountId)}/leave`;
}
