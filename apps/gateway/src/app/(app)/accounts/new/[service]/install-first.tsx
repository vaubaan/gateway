/**
 * The first connection of a service the instance has no plugin for (ADR
 * plugins-installed-when-first-needed): what installing it means, and the one button that
 * installs the catalog's version and goes on to the connection. A POST, never a page that
 * installs on its own. When the catalog has nothing this gateway may install (no listed
 * version runs here, or an advisory withdrew every one), the sentence that says why, and no
 * button.
 */
import { Button, Callout, Mono, PageHeader, Section } from '@/components/ui';
import { ACCOUNT_PAGES, INSTALL_WORDS, PAGES, ROUTES } from '@/lib/vocabulary';

export function InstallFirst({
  serviceId,
  name = serviceId,
  version,
  problem,
  detail,
  unavailable = null,
}: {
  serviceId: string;
  /** The service's name, when this release knows it. */
  name?: string;
  version: string;
  problem: string | null;
  detail: string | null;
  /** Why nothing can be installed: the gateway to update to, or the advisory that withdrew it. */
  unavailable?: string | null;
}) {
  const problems = INSTALL_WORDS.problems as Readonly<Record<string, string>>;
  return (
    <>
      <PageHeader
        crumbs={[
          { label: PAGES.accounts.title, href: ROUTES.accounts },
          { label: ACCOUNT_PAGES.connect.title, href: `${ROUTES.accounts}/new` },
        ]}
        title={INSTALL_WORDS.firstInstallTitle(name)}
        lede={INSTALL_WORDS.firstInstallLede}
      />
      {unavailable !== null && (
        <Callout tone="bad" title={INSTALL_WORDS.firstInstallFailed} testId="install-unavailable">
          {unavailable}
        </Callout>
      )}
      {unavailable === null && problem !== null && (
        <Callout tone="bad" title={INSTALL_WORDS.firstInstallFailed} testId="install-problem">
          {problems[problem] ?? problem}
          {detail ? `: ${detail}` : '.'}
        </Callout>
      )}
      {unavailable === null && (
        <Section first>
          <form
            method="post"
            action={`${ROUTES.accounts}/new/${encodeURIComponent(serviceId)}/install`}
            data-testid="install-first"
          >
            <p>
              <Mono>{serviceId}</Mono> <Mono>{version}</Mono>
            </p>
            <Button type="submit" variant="primary" data-testid="install-and-connect">
              {INSTALL_WORDS.firstInstall}
            </Button>
          </form>
        </Section>
      )}
    </>
  );
}
