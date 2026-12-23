import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { PhotonClient } from '@photonhealth/sdk';
import { PhotonClientStore } from './store';

const { jwtDecodeMock } = vi.hoisted(() => ({ jwtDecodeMock: vi.fn() }));
vi.mock('jwt-decode', () => ({ default: jwtDecodeMock }));

/** A URL as left behind by a redirect whose code exchange failed. */
const STALE_URL = '/prescribe?patientId=pat_1&photon=true&code=spent_code&state=stale_state';

/** auth0-spa-js throws this when the state has no matching transaction. */
const invalidState = () => new Error('Invalid state');

type SdkOverrides = {
  handleRedirect?: ReturnType<typeof vi.fn>;
  isAuthenticated?: ReturnType<typeof vi.fn>;
  getUser?: ReturnType<typeof vi.fn>;
};

function makeSdk(overrides: SdkOverrides = {}) {
  const sdk = {
    organization: undefined as string | undefined,
    setOrganization: vi.fn((orgId: string) => {
      sdk.organization = orgId;
      return sdk;
    }),
    authentication: {
      handleRedirect: overrides.handleRedirect ?? vi.fn().mockResolvedValue({ appState: {} }),
      checkSession: vi.fn().mockResolvedValue(undefined),
      isAuthenticated: overrides.isAuthenticated ?? vi.fn().mockResolvedValue(true),
      getUser: overrides.getUser ?? vi.fn().mockResolvedValue({ sub: 'auth0|usr_1' }),
      getAccessToken: vi.fn().mockResolvedValue('a-token'),
      getCachedAccessToken: vi.fn().mockResolvedValue(undefined),
      renewAccessTokenSilently: vi.fn().mockResolvedValue('a-token'),
      login: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined)
    }
  };
  return sdk as unknown as PhotonClient & typeof sdk;
}

beforeEach(() => {
  window.history.replaceState(null, '', STALE_URL);
  jwtDecodeMock.mockReset();
  jwtDecodeMock.mockReturnValue({ permissions: [] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('handleRedirect — failed code exchange', () => {
  test('settles isLoading so consumers do not spin forever', async () => {
    const store = new PhotonClientStore(
      makeSdk({ handleRedirect: vi.fn().mockRejectedValue(invalidState()) }),
      true
    );

    await store.authentication.handleRedirect();

    expect(store.authentication.state.isLoading).toBe(false);
  });

  test('clears the redirect params so the failure cannot be replayed', async () => {
    // Left in place, hasAuthParams() stays true and every subsequent load
    // re-enters this same failing exchange instead of checking the session.
    const store = new PhotonClientStore(
      makeSdk({ handleRedirect: vi.fn().mockRejectedValue(invalidState()) }),
      true
    );

    await store.authentication.handleRedirect();

    expect(window.location.search).not.toMatch(/code=|state=|photon=/);
  });

  test('keeps the host app own query params', async () => {
    const store = new PhotonClientStore(
      makeSdk({ handleRedirect: vi.fn().mockRejectedValue(invalidState()) }),
      true
    );

    await store.authentication.handleRedirect();

    expect(window.location.search).toContain('patientId=pat_1');
  });

  test('recovers into the session that was there all along', async () => {
    // This is what deleting the params by hand achieved.
    const sdk = makeSdk({ handleRedirect: vi.fn().mockRejectedValue(invalidState()) });
    const store = new PhotonClientStore(sdk, true);

    await store.authentication.handleRedirect();

    expect(sdk.authentication.getUser).toHaveBeenCalled();
    expect(store.authentication.state.isAuthenticated).toBe(true);
  });

  test('does not surface an error when recovery succeeds', async () => {
    // Recovery must settle before any state is published: exposing
    // "not loading, not authenticated" mid-flight is a cue autoLogin consumers
    // act on, bouncing the user to Auth0 for no reason.
    const store = new PhotonClientStore(
      makeSdk({ handleRedirect: vi.fn().mockRejectedValue(invalidState()) }),
      true
    );

    await store.authentication.handleRedirect();

    expect(store.authentication.state.error).toBeUndefined();
  });

  test('surfaces the reason when recovery also fails', async () => {
    const store = new PhotonClientStore(
      makeSdk({
        handleRedirect: vi.fn().mockRejectedValue(invalidState()),
        isAuthenticated: vi.fn().mockResolvedValue(false),
        getUser: vi.fn().mockResolvedValue(undefined)
      }),
      true
    );

    await store.authentication.handleRedirect();

    expect(store.authentication.state.error).toMatch(/Invalid state/);
    expect(store.authentication.state.isLoading).toBe(false);
  });

  test('reports that the exchange did not succeed', async () => {
    const store = new PhotonClientStore(
      makeSdk({ handleRedirect: vi.fn().mockRejectedValue(invalidState()) }),
      true
    );

    await expect(store.authentication.handleRedirect()).resolves.toBe(false);
  });

  test('settles isLoading on an invalid organization id too', async () => {
    const store = new PhotonClientStore(
      makeSdk({
        handleRedirect: vi
          .fn()
          .mockRejectedValue(new Error('organization must be an organization id'))
      }),
      true
    );

    await store.authentication.handleRedirect();

    expect(store.authentication.state.isLoading).toBe(false);
    expect(store.authentication.state.error).toMatch(/organization id/);
  });

  test('keeps a genuine authorization failure terminal', async () => {
    // Not something a session re-check should paper over.
    window.history.replaceState(
      null,
      '',
      `${STALE_URL}&error_description=user+is+not+part+of+the+org`
    );
    const sdk = makeSdk({ handleRedirect: vi.fn().mockRejectedValue(new Error('Unauthorized')) });
    const store = new PhotonClientStore(sdk, true);

    await store.authentication.handleRedirect();

    expect(store.authentication.state.error).toBe('User is not authorized');
    expect(store.authentication.state.isLoading).toBe(false);
    expect(sdk.authentication.getAccessToken).not.toHaveBeenCalled();
  });
});

describe('handleRedirect — successful code exchange', () => {
  test('reports success', async () => {
    const store = new PhotonClientStore(makeSdk(), true);

    await expect(store.authentication.handleRedirect()).resolves.toBe(true);
  });

  test('clears the redirect params', async () => {
    const store = new PhotonClientStore(makeSdk(), true);

    await store.authentication.handleRedirect();

    expect(window.location.search).not.toMatch(/code=|state=|photon=/);
    expect(window.location.search).toContain('patientId=pat_1');
  });

  test('does not leave the spent URL reachable via Back', async () => {
    const historyLength = window.history.length;
    const store = new PhotonClientStore(makeSdk(), true);

    await store.authentication.handleRedirect();

    // replaceState, not pushState — otherwise Back returns to the spent code.
    expect(window.history.length).toBe(historyLength);
  });
});

describe('login', () => {
  test('does not check the session while the page is redirecting', async () => {
    // That check's silent-auth failure started a second redirect, overwriting
    // this one's transaction, so the callback failed "Invalid state".
    const sdk = makeSdk();
    const store = new PhotonClientStore(sdk, true);

    await store.authentication.login();

    expect(sdk.authentication.login).toHaveBeenCalledTimes(1);
    expect(sdk.authentication.checkSession).not.toHaveBeenCalled();
    expect(sdk.authentication.getAccessToken).not.toHaveBeenCalled();
  });
});

describe('checkSession — login loop', () => {
  const loginLoop = () =>
    Object.assign(new Error('Unable to complete sign in.'), { name: 'LoginLoopError' });

  test('surfaces the loop so autoLogin does not restart it', async () => {
    const sdk = makeSdk({ isAuthenticated: vi.fn().mockResolvedValue(false) });
    sdk.authentication.getAccessToken.mockRejectedValue(loginLoop());
    const store = new PhotonClientStore(sdk, true);

    await store.authentication.checkSession();

    expect(store.authentication.state.error).toBe('Unable to complete sign in.');
    expect(store.authentication.state.isLoading).toBe(false);
    expect(store.authentication.state.isAuthenticated).toBe(false);
  });

  test('ignores an ordinary token failure, as before', async () => {
    // e.g. the SDK has just started a redirect: the page is going away.
    const sdk = makeSdk({ isAuthenticated: vi.fn().mockResolvedValue(false) });
    sdk.authentication.getAccessToken.mockRejectedValue(
      new Error('Unable to retrieve access token')
    );
    const store = new PhotonClientStore(sdk, true);

    await store.authentication.checkSession();

    expect(store.authentication.state.error).toBeUndefined();
    expect(store.authentication.state.isLoading).toBe(false);
  });
});

describe('silent session restoration', () => {
  test('keeps the actionable error when a failed exchange also has no session', async () => {
    const sdk = makeSdk({ handleRedirect: vi.fn().mockRejectedValue(new Error('Invalid state')) });
    sdk.authentication.getAccessToken.mockRejectedValue(
      Object.assign(new Error('Allow cookies'), { name: 'LoginLoopError' })
    );
    const store = new PhotonClientStore(sdk, true);
    await store.authentication.handleRedirect();
    expect(store.authentication.state.error).toBe('Allow cookies');
  });

  test('renews once and reads identity and permissions after renewal', async () => {
    const sdk = makeSdk();
    sdk.organization = 'org_1';
    sdk.authentication.getUser.mockResolvedValue({ sub: 'user', org_id: 'org_1' });
    jwtDecodeMock.mockReturnValue({ permissions: ['read:patient'] });
    const store = new PhotonClientStore(sdk, true);

    await store.authentication.checkSession();

    expect(sdk.authentication.checkSession).not.toHaveBeenCalled();
    expect(sdk.authentication.isAuthenticated).not.toHaveBeenCalled();
    expect(sdk.authentication.getAccessToken).toHaveBeenCalledTimes(1);
    expect(sdk.authentication.getAccessToken).toHaveBeenCalledBefore(sdk.authentication.getUser);
    expect(store.authentication.state).toMatchObject({
      isLoading: false,
      isAuthenticated: true,
      isInOrg: true,
      permissions: ['read:patient']
    });
  });

  test('does not initiate login for a signed-out manual session', async () => {
    const sdk = makeSdk({ getUser: vi.fn().mockResolvedValue(undefined) });
    const store = new PhotonClientStore(sdk, false);
    await store.authentication.checkSession();
    expect(sdk.authentication.checkSession).toHaveBeenCalledTimes(1);
    expect(sdk.authentication.getAccessToken).not.toHaveBeenCalled();
    expect(store.authentication.state.isLoading).toBe(false);
    expect(store.authentication.state.isAuthenticated).toBe(false);
  });

  const timeout = () =>
    Object.assign(new Error('Sign-in timed out'), { name: 'SessionTimeoutError' });

  test('surfaces a timeout when nobody is signed in yet', async () => {
    const sdk = makeSdk();
    sdk.authentication.getAccessToken.mockRejectedValue(timeout());
    const store = new PhotonClientStore(sdk, true);
    await store.authentication.checkSession();
    expect(store.authentication.state).toMatchObject({
      error: 'Sign-in timed out',
      isLoading: false,
      isAuthenticated: false
    });
  });

  test.each(['SessionTimeoutError', 'SessionUnreachableError'])(
    'keeps a signed-in session through a background %s',
    async (name) => {
      const sdk = makeSdk();
      jwtDecodeMock.mockReturnValue({ permissions: ['read:patient'] });
      const store = new PhotonClientStore(sdk, true);
      await store.authentication.checkSession();
      sdk.authentication.getAccessToken.mockRejectedValue(
        Object.assign(new Error('No answer'), { name })
      );
      await store.authentication.checkSession();
      expect(store.authentication.state).toMatchObject({
        isAuthenticated: true,
        permissions: ['read:patient'],
        user: { sub: 'auth0|usr_1' }
      });
      expect(store.authentication.state.error).toBeUndefined();
    }
  );

  test('discards identity and permissions when renewal is refused', async () => {
    const sdk = makeSdk();
    jwtDecodeMock.mockReturnValue({ permissions: ['read:patient'] });
    const store = new PhotonClientStore(sdk, true);
    await store.authentication.checkSession();
    sdk.authentication.getAccessToken.mockRejectedValue(new Error('Login required'));
    await store.authentication.checkSession();
    expect(store.authentication.state).toMatchObject({ isAuthenticated: false, permissions: [] });
    expect(store.authentication.state.user).toBeUndefined();
  });

  test('recovers from a timeout only once a token is cached', async () => {
    const sdk = makeSdk();
    sdk.authentication.getAccessToken.mockRejectedValueOnce(timeout());
    const store = new PhotonClientStore(sdk, true);
    await store.authentication.checkSession();

    await store.authentication.recoverSession();
    expect(store.authentication.state.error).toBe('Sign-in timed out');
    expect(sdk.authentication.getAccessToken).toHaveBeenCalledTimes(1);

    sdk.authentication.getCachedAccessToken.mockResolvedValue('late-token');
    await store.authentication.recoverSession();
    expect(store.authentication.state.error).toBeUndefined();
    expect(store.authentication.state.isAuthenticated).toBe(true);
  });

  const unreachable = () =>
    Object.assign(new Error('Could not be reached'), { name: 'SessionUnreachableError' });

  test.each([true, false])('renews once Auth0 is reachable (autoLogin %s)', async (autoLogin) => {
    const sdk = makeSdk();
    sdk.authentication.getAccessToken.mockRejectedValueOnce(unreachable());
    const store = new PhotonClientStore(sdk, autoLogin);
    await store.authentication.checkSession();
    expect(store.authentication.state.isAuthenticated).toBe(false);

    await store.authentication.recoverSession();
    expect(store.authentication.state.isAuthenticated).toBe(true);
    expect(store.authentication.state.error).toBeUndefined();
  });

  test('waits longer between renewals while Auth0 stays unreachable', async () => {
    vi.useFakeTimers();
    try {
      const sdk = makeSdk();
      sdk.authentication.getAccessToken.mockRejectedValue(unreachable());
      sdk.authentication.renewAccessTokenSilently.mockRejectedValue(unreachable());
      const store = new PhotonClientStore(sdk, true);
      await store.authentication.checkSession();
      for (let second = 0; second < 60; second += 5) {
        await store.authentication.recoverSession();
        vi.advanceTimersByTime(5_000);
      }
      // At 0, 10 and 30 seconds; the next would be at 70.
      expect(sdk.authentication.renewAccessTokenSilently).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  test('stops renewing once Auth0 refuses, and leaves login to the user', async () => {
    const sdk = makeSdk();
    sdk.authentication.getAccessToken.mockRejectedValue(unreachable());
    sdk.authentication.renewAccessTokenSilently.mockRejectedValue(new Error('Login required'));
    const store = new PhotonClientStore(sdk, true);
    await store.authentication.checkSession();
    await store.authentication.recoverSession();
    await store.authentication.recoverSession();
    expect(store.authentication.state.error).toMatch(/sign in again/i);
    expect(sdk.authentication.renewAccessTokenSilently).toHaveBeenCalledTimes(1);
    expect(sdk.authentication.login).not.toHaveBeenCalled();
  });

  test('does not look for a late token unless sign-in timed out', async () => {
    const sdk = makeSdk();
    const store = new PhotonClientStore(sdk, true);
    await store.authentication.checkSession();
    await store.authentication.recoverSession();
    expect(sdk.authentication.getCachedAccessToken).not.toHaveBeenCalled();
  });
});
