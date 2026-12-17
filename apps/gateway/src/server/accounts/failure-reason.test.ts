import {
  CredentialRefusal,
  ServiceConnectionError,
  UpstreamAuthError,
  UpstreamHttpError,
} from '@vaubaan/shared';
import { describe, expect, it } from 'vitest';

import { ConnectError, ServiceUnreachableError } from './errors';
import {
  serviceFailureFields,
  namedByService,
  serviceFailureReason,
  SERVICE_TIMED_OUT,
  SERVICE_UNREACHABLE,
} from './failure-reason';
import { OAuth2TokenError } from './oauth2';

const ECHOED = 'sk_live_echoed_credential_value';

describe('serviceFailureReason: the status and our own words, never the service text', () => {
  it.each([
    [
      new UpstreamAuthError(`401: {"key":"${ECHOED}"}`, 401),
      'the service rejected the credential (HTTP 401)',
    ],
    [new UpstreamHttpError(`500: ${ECHOED}`, 500), 'the service answered HTTP 500'],
    [
      new OAuth2TokenError(
        `token endpoint answered 400 (invalid_grant: ${ECHOED})`,
        400,
        'invalid_grant',
        true,
      ),
      'the token endpoint answered HTTP 400 (invalid_grant)',
    ],
    [new OAuth2TokenError('x', 400, `bad ${ECHOED}`, true), 'the token endpoint answered HTTP 400'],
    [
      new OAuth2TokenError(`unreachable ${ECHOED}`, 0, null, false),
      'the token endpoint could not be reached',
    ],
    [new ServiceUnreachableError(ECHOED), 'the service could not be reached'],
    [new TypeError(`fetch failed ${ECHOED}`), 'the service could not be reached'],
    [
      Object.assign(new Error(ECHOED), { name: 'TimeoutError' }),
      'the service did not answer in time',
    ],
    [new ConnectError('credential-rejected', ECHOED), 'credential-rejected'],
    [new Error(`GitHub said ${ECHOED}`), 'the service call failed (Error)'],
    [Object.assign(new Error('x'), { name: ECHOED + ' !' }), 'the service call failed'],
    [ECHOED, 'the service call failed'],
  ])('%s', (err, expected) => {
    const reason = serviceFailureReason(err);
    expect(reason).toBe(expected);
    expect(reason).not.toContain(ECHOED);
  });
});

describe('serviceFailureReason: a refusal the plugin wrote itself is kept', () => {
  it('shows the sentence of a CredentialRefusal, on one bounded line', () => {
    const sentence = 'the token lacks the scope boards:write; give the app boards:write';
    expect(serviceFailureReason(new CredentialRefusal(sentence, 403))).toBe(sentence);
    expect(serviceFailureReason(new CredentialRefusal(`a\n  b ${'x'.repeat(400)}`))).toMatch(
      /^a b x+…$/,
    );
  });

  it('is still a rejected credential for everything that reads UpstreamAuthError', () => {
    const refusal = new CredentialRefusal('not the kind of token this needs', 401);
    expect(refusal).toBeInstanceOf(UpstreamAuthError);
    expect(refusal.upstreamStatus).toBe(401);
  });
});

describe('serviceFailureReason: at connect time, the sentence of a rejection is kept, masked', () => {
  const credential = {
    kind: 'api-key' as const,
    fields: { user: 'bot@example.com', token: ECHOED },
    metadata: {},
  };

  it('keeps the plugin sentence, masks every value of the credential, adds the status', () => {
    const reason = serviceFailureReason(
      new UpstreamAuthError(
        `refused ${ECHOED} for bot@example.com (${encodeURIComponent(ECHOED)})`,
        401,
      ),
      credential,
    );
    expect(reason).toBe('refused [credential] for [credential] ([credential]) (HTTP 401)');
    expect(reason).not.toContain(ECHOED);
  });

  it('says the status once when the sentence already does, on one bounded line', () => {
    expect(
      serviceFailureReason(
        new UpstreamAuthError('Fly refused the token (HTTP 401)', 401),
        credential,
      ),
    ).toBe('Fly refused the token (HTTP 401)');
    const long = serviceFailureReason(
      new UpstreamAuthError(`a\n${'b'.repeat(900)}`, 403),
      credential,
    );
    expect(long.length).toBeLessThanOrEqual(320);
    expect(long).not.toContain('\n');
  });

  it('keeps the status alone without the credential being connected (refresh, logs)', () => {
    expect(serviceFailureReason(new UpstreamAuthError('Bad credentials', 401))).toBe(
      'the service rejected the credential (HTTP 401)',
    );
  });
});

describe('a connection failure the plugin typed: its stage and code, its sentence in the log only', () => {
  it('reads unreachable and timed out as the gateway own reasons, any other stage by name', () => {
    expect(
      serviceFailureReason(new ServiceConnectionError('refused', 'unreachable', 'ECONNREFUSED')),
    ).toBe(SERVICE_UNREACHABLE);
    expect(serviceFailureReason(new ServiceConnectionError('slow', 'timeout'))).toBe(
      SERVICE_TIMED_OUT,
    );
    expect(
      serviceFailureReason(
        new ServiceConnectionError(`handshake ${ECHOED}`, 'handshake', 'ECONNRESET'),
      ),
    ).toBe('the connection to the service failed (handshake, ECONNRESET)');
    expect(serviceFailureReason(new ServiceConnectionError('x', 'socket', 'not a code'))).toBe(
      'the connection to the service failed (socket)',
    );
  });

  it('logs the stage, the network code and the sentence on one line, a key or a long base64 run cut out', () => {
    const pem =
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----';
    const fingerprint = 'SHA256:' + 'A'.repeat(43);
    const err = new ServiceConnectionError(
      `ssh connection to vps:22 failed at the handshake: bad key\n${pem} received ${fingerprint}`,
      'handshake',
      'ECONNRESET',
    );
    expect(serviceFailureFields(err)).toEqual({
      stage: 'handshake',
      code: 'ECONNRESET',
      detail:
        'ssh connection to vps:22 failed at the handshake: bad key [key] received SHA256:[cut]',
    });
    expect(
      serviceFailureFields(new ServiceConnectionError('word '.repeat(100), 'socket')).detail,
    ).toHaveLength(200);
    expect(serviceFailureFields(new Error('plain'))).toEqual({});
  });
});

describe('namedByService: the service named once in front of a failure', () => {
  it('writes the name in front of a sentence that does not start with it', () => {
    expect(namedByService('Vercel', 'no team with the ID team_abc.')).toBe(
      'Vercel: no team with the ID team_abc.',
    );
  });

  it('keeps a plugin sentence that already names its service, without "Vercel: Vercel:"', () => {
    expect(namedByService('Vercel', 'Vercel: this token opens no project.')).toBe(
      'Vercel: this token opens no project.',
    );
  });

  it('names the service in front of a sentence that names it elsewhere', () => {
    expect(namedByService('Resend', 'a Resend key with Sending access')).toBe(
      'Resend: a Resend key with Sending access',
    );
  });
});
