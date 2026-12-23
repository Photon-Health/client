import { beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, waitFor } from '@solidjs/testing-library';
import { setupServer } from 'msw/node';
import { defaultHandlers } from '@photonhealth/sdk/test-utils';
import { stubGoogleMaps } from '../test-utils/stub-google-maps';
import { renderPhotonClient } from './test-utils/test-element-setup';

const STALE_SEARCH = '?patientId=pat_1&photon=true&code=spent&state=stale';

vi.mock('solid-element', () => ({ customElement: vi.fn() }));

const { auth0 } = vi.hoisted(() => ({
  auth0: {
    checkSession: vi.fn(),
    isAuthenticated: vi.fn(),
    getUser: vi.fn(),
    getTokenSilently: vi.fn(),
    getTokenWithPopup: vi.fn(),
    loginWithRedirect: vi.fn(),
    handleRedirectCallback: vi.fn(),
    logout: vi.fn()
  }
}));

vi.mock('@auth0/auth0-spa-js', () => ({
  Auth0Client: class {
    checkSession = auth0.checkSession;
    isAuthenticated = auth0.isAuthenticated;
    getUser = auth0.getUser;
    getTokenSilently = auth0.getTokenSilently;
    getTokenWithPopup = auth0.getTokenWithPopup;
    loginWithRedirect = auth0.loginWithRedirect;
    handleRedirectCallback = auth0.handleRedirectCallback;
    logout = auth0.logout;
  }
}));

const server = setupServer(...defaultHandlers);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'bypass' });
  stubGoogleMaps();
});

beforeEach(() => {
  window.history.replaceState(null, '', `/prescribe${STALE_SEARCH}`);
  auth0.checkSession.mockResolvedValue(undefined);
  auth0.isAuthenticated.mockResolvedValue(true);
  auth0.getUser.mockResolvedValue({ sub: 'auth0|usr_testId1111' });
  auth0.getTokenSilently.mockResolvedValue('test-access-token');
  auth0.getTokenWithPopup.mockResolvedValue('test-access-token');
  auth0.loginWithRedirect.mockResolvedValue(undefined);
  auth0.logout.mockResolvedValue(undefined);
  // The stale code cannot be considered valid.
  auth0.handleRedirectCallback.mockRejectedValue(new Error('Invalid state'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

afterAll(() => server.close());

describe('a stale URL from a failed code exchange', () => {
  test('strips the spent params so the next load can check the session', async () => {
    renderPhotonClient({ id: 'test-client', autoLogin: true });

    await waitFor(() => {
      expect(window.location.search).not.toContain('code=');
    });

    expect(window.location.search).not.toMatch(/state=|photon=/);
  });

  test('does not take the host app own params with it', async () => {
    renderPhotonClient({ id: 'test-client', autoLogin: true });

    await waitFor(() => {
      expect(window.location.search).not.toContain('code=');
    });

    expect(window.location.search).toContain('patientId=pat_1');
  });

  test('recovers into the session instead of hanging on loading', async () => {
    renderPhotonClient({ id: 'test-client', autoLogin: true });

    await waitFor(() => {
      expect(auth0.getTokenSilently).toHaveBeenCalled();
    });

    // Picked the session up rather than bouncing to Auth0 again.
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();
  });

  test('attempts the exchange only once', async () => {
    renderPhotonClient({ id: 'test-client', autoLogin: true });

    await waitFor(() => {
      expect(auth0.handleRedirectCallback).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(auth0.handleRedirectCallback).toHaveBeenCalledTimes(1);
  });
});

test('a blocked login loop offers an explicit retry and preserves the return path', async () => {
  window.history.replaceState(null, '', '/prescribe?view=active#orders');
  window.sessionStorage.setItem('photon:login-redirect-at', String(Date.now()));
  auth0.getTokenSilently.mockRejectedValue(new Error('Login required'));
  try {
    const view = renderPhotonClient({ id: 'test-client', autoLogin: true });
    const retry = await view.findByRole('button', { name: 'Sign in to Photon' });
    expect(view.getByRole('alert')).toHaveTextContent(/allow cookies/i);
    // The host page's own content lives in the slot and must stay visible.
    expect(view.container.querySelector('slot')).toBeInTheDocument();
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();
    auth0.loginWithRedirect.mockRejectedValueOnce(new Error('Offline'));
    await view.user.click(retry);
    await view.findByText('Unable to start sign-in. Please try again.');
    await view.user.click(retry);
    expect(auth0.loginWithRedirect).toHaveBeenCalledTimes(2);
    expect(auth0.loginWithRedirect).toHaveBeenLastCalledWith(
      expect.objectContaining({
        appState: { returnTo: '/prescribe?view=active#orders' }
      })
    );
    expect(auth0.logout).not.toHaveBeenCalled();
  } finally {
    window.sessionStorage.clear();
  }
});

test('an organization error tells the user why sign-in failed', async () => {
  window.history.replaceState(
    null,
    '',
    '/prescribe?photon=true&error=access_denied&state=x&error_description=user%20is%20not%20part%20of%20the%20org_1'
  );
  const view = renderPhotonClient({ id: 'test-client', autoLogin: true });
  expect(await view.findByRole('alert')).toHaveTextContent('User is not authorized');
});

describe('externalUserId', () => {
  const props = { id: 'test-client', autoLogin: false, externalUserId: 'usr_testId1111' };

  beforeEach(() => {
    window.history.replaceState(null, '', '/prescribe');
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.sessionStorage.clear();
  });

  test('a failed renewal redirects to login without logging out', async () => {
    vi.useFakeTimers();
    renderPhotonClient(props);
    await vi.advanceTimersByTimeAsync(0);
    expect(auth0.getTokenSilently).toHaveBeenCalled();
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();

    auth0.getTokenSilently.mockRejectedValue(new Error('Login required'));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(auth0.loginWithRedirect).toHaveBeenCalledTimes(1);
    expect(auth0.logout).not.toHaveBeenCalled();
  });

  test('a different signed-in user is logged out and sent to login', async () => {
    renderPhotonClient({ ...props, externalUserId: 'usr_other' });

    await waitFor(() => expect(auth0.logout).toHaveBeenCalled());
    expect(auth0.loginWithRedirect).toHaveBeenCalled();
  });

  test('a signed-out user is left alone when autoLogin is off', async () => {
    auth0.getUser.mockResolvedValue(undefined);
    renderPhotonClient(props);

    await waitFor(() => expect(auth0.getUser).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(auth0.logout).not.toHaveBeenCalled();
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();
  });

  test('a failed logout is reported and still attempts login', async () => {
    const error = new Error('Logout failed');
    auth0.logout.mockRejectedValue(error);
    renderPhotonClient({ ...props, externalUserId: 'usr_other' });

    await waitFor(() =>
      expect(console.error).toHaveBeenCalledWith('[PhotonClient]: Failed to sign out.', error)
    );
    expect(auth0.loginWithRedirect).toHaveBeenCalled();
  });
});

test('an automatic login that fails to start offers a manual sign-in', async () => {
  window.history.replaceState(null, '', '/prescribe');
  window.sessionStorage.clear();
  auth0.getTokenSilently.mockRejectedValue(new Error('Login required'));
  auth0.loginWithRedirect.mockRejectedValue(new Error('Offline'));
  try {
    const view = renderPhotonClient({ id: 'test-client', autoLogin: true });

    await view.findByRole('button', { name: 'Sign in to Photon' });
    expect(console.error).toHaveBeenCalledWith(
      '[PhotonClient]: Failed to start sign-in.',
      expect.objectContaining({ message: 'Offline' })
    );
  } finally {
    window.sessionStorage.clear();
  }
});

test('background checks do not redirect while the manual sign-in is showing', async () => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/prescribe');
  window.sessionStorage.clear();
  auth0.getTokenSilently.mockRejectedValue(new Error('Login required'));
  auth0.loginWithRedirect.mockRejectedValue(new Error('Offline'));
  try {
    const view = renderPhotonClient({ id: 'test-client', autoLogin: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(view.getByRole('button', { name: 'Sign in to Photon' })).toBeInTheDocument();
    auth0.loginWithRedirect.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    window.sessionStorage.clear();
  }
});

describe('a silent sign-in that outlasts the deadline', () => {
  // Like Auth0: a cache-only read finds nothing until a token request succeeds.
  let cached: string | undefined;
  let requestToken: () => Promise<string>;

  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/prescribe');
    window.sessionStorage.clear();
    cached = undefined;
    requestToken = () => new Promise(() => {});
    auth0.getTokenSilently.mockImplementation((opts: { cacheMode?: string }) =>
      opts.cacheMode === 'cache-only' ? Promise.resolve(cached) : requestToken()
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    auth0.getTokenSilently.mockReset();
    window.sessionStorage.clear();
  });

  const signInButton = (view: ReturnType<typeof renderPhotonClient>) =>
    view.queryByRole('button', { name: 'Sign in to Photon' });

  test('recovers without a click once the token arrives', async () => {
    const view = renderPhotonClient({ id: 'test-client', autoLogin: true });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(signInButton(view)).not.toBeInTheDocument();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(signInButton(view)).toBeInTheDocument();

    cached = 'late-token';
    requestToken = () => Promise.resolve('late-token');
    await vi.advanceTimersByTimeAsync(5_000);

    expect(signInButton(view)).not.toBeInTheDocument();
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();
  });

  test('keeps the workflow on screen and retries when already signed in', async () => {
    requestToken = () => Promise.resolve('test-access-token');
    const view = renderPhotonClient({ id: 'test-client', autoLogin: true });
    await vi.advanceTimersByTimeAsync(0);

    const hung = vi.fn(() => new Promise<string>(() => {}));
    requestToken = hung;
    await vi.advanceTimersByTimeAsync(80_000);
    expect(hung).toHaveBeenCalledTimes(1);
    expect(signInButton(view)).not.toBeInTheDocument();
    expect(view.container.querySelector('slot')).toBeInTheDocument();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(hung).toHaveBeenCalledTimes(2);
    expect(auth0.loginWithRedirect).not.toHaveBeenCalled();
  });
});
