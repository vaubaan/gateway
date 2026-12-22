/**
 * Representative calls of the `ssh` service's tool
 * (`ServicePlugin.examples`) : the samples the plugin's tests run through the
 * kit and the site classifies when it builds (ADR
 * plugin-contract-and-credential-spec, amendment 2026-11-05).
 *
 * One command line per command class (read, secret read, write, destructive,
 * package install, service control, sudo), on one staging host ; a host the
 * mission does not hold is refused.
 */
import { samplesOn, type Resource, type ToolSamples } from '@vaubaan/plugin-sdk';

import { SERVICE_ID, TOOL } from './identity.ts';
import { HOST_TYPE } from './resource-types.ts';

export const EXAMPLE_HOST = 'vps-1.example.com';
const OTHER_HOST = '10.0.0.7';

/** The one host the samples run on. */
export const EXAMPLE_STAGING_HOST: Resource = {
  service: SERVICE_ID,
  ref: EXAMPLE_HOST,
  type: HOST_TYPE,
  env: 'staging',
  displayName: `deploy@${EXAMPLE_HOST}:22`,
  // What discovery writes: a refusal must tell none of it.
  metadata: {
    user: 'deploy',
    port: 22,
    host_key_fingerprint: 'SHA256:nThbg6kXUpJWGl7E1IGOCspRomTxdCARLviKw6E5SY8',
    hostname: 'vps-1',
    kernel: 'Linux 6.8.0-45-generic',
  },
};

export const sshExamples: ToolSamples = samplesOn([EXAMPLE_STAGING_HOST], {
  [TOOL.exec]: [
    { args: { host: EXAMPLE_HOST, cmd: 'uptime' } },
    { args: { host: EXAMPLE_HOST, cmd: 'cat /etc/shadow' } },
    { args: { host: EXAMPLE_HOST, cmd: 'touch /tmp/x' } },
    { args: { host: EXAMPLE_HOST, cmd: 'rm -rf /srv/app/releases/old' } },
    { args: { host: EXAMPLE_HOST, cmd: 'sudo apt-get install -y nginx' } },
    { args: { host: EXAMPLE_HOST, cmd: 'systemctl restart nginx' } },
    { args: { host: OTHER_HOST, cmd: 'ls' }, expectDenied: true },
    // A call that names no host is declined, even when the account holds only one.
    { args: { cmd: 'uptime' }, expectDenied: true },
  ],
});
