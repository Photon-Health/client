import { customElement } from 'solid-element';
import { createEffect, createSignal, Show } from 'solid-js';
import { Env, PhotonClient } from '@photonhealth/sdk';
import {
  AnalyticsEventListener,
  GoogleServiceProvider,
  PhotonClientStore,
  PhotonContext,
  SDKProvider
} from '@photonhealth/components';
import { makeTimer } from '@solid-primitives/timer';
import queryString from 'query-string';
import { hasAuthParams } from '../utils';
import pkg from '../../package.json';
import { type User } from '@auth0/auth0-react';

export type PhotonClientProps = {
  domain?: string;
  audience?: string;
  connection?: string;
  uri?: string;
  id?: string;
  redirectUri?: string;
  redirectPath?: string;
  org?: string;
  developmentMode?: boolean;
  errorMessage?: string;
  autoLogin: boolean;
  toastBuffer?: number;
  env?: Env;
  externalUserId?: string;
  emitUserToken?: boolean;
  /* Pass extra properties when photon-client is rendered in our web app */
  appAnalyticsProperties?: Record<string, unknown>;
};

const version = pkg?.version ?? 'unknown';

export const PhotonClientComponent = (props: PhotonClientProps) => {
  let ref: any;

  const baseRedirectURI = props.redirectUri ? props.redirectUri : window.location.origin;
  // In order to distinguish our requests from a potential other Auth0 instance on the same domain
  // we add a query parameter to the redirect URI
  const redirectURI = queryString.stringifyUrl({
    url: baseRedirectURI,
    query: { photon: true }
  });

  const sdk = new PhotonClient(
    {
      silentAuthTimeoutMs: 15_000,
      env: props.env,
      domain: props.domain,
      audience: props.audience,
      connection: props.connection,
      uri: props.uri,
      clientId: props.id!,
      redirectURI,
      organization: props.org,
      developmentMode: props.developmentMode
    },
    version
  );
  const client = new PhotonClientStore(sdk, props.autoLogin);
  if (props.developmentMode) {
    console.info('[PhotonClient]: Development mode enabled');
  }
  const [store] = createSignal<PhotonClientStore>(client);

  const [retryFailed, setRetryFailed] = createSignal(false);
  const retryLogin = async () => {
    setRetryFailed(false);
    const { pathname, search, hash } = window.location;
    try {
      await client.authentication.login({
        appState: { returnTo: props.redirectPath || pathname + search + hash }
      });
    } catch {
      setRetryFailed(true);
    }
  };

  // The effect below can't await these: Solid stops tracking after an await.
  const [loginFailed, setLoginFailed] = createSignal(false);
  const startLogin = () => {
    const appState = props.redirectPath ? { returnTo: props.redirectPath } : {};
    client.authentication.login({ appState }).catch((error) => {
      console.error('[PhotonClient]: Failed to start sign-in.', error);
      setLoginFailed(true);
    });
  };
  const startLogout = () => {
    client.authentication.logout().catch((error) => {
      console.error('[PhotonClient]: Failed to sign out.', error);
    });
  };
  const needsManualLogin = () =>
    props.autoLogin &&
    (!!client.authentication.state.error ||
      (loginFailed() && !client.authentication.state.isAuthenticated));

  const handleRedirect = async () => {
    const successfulRedirect = await store()?.authentication.handleRedirect();
    // Only honor redirectPath when the exchange actually succeeds.
    if (successfulRedirect && props.redirectPath) window.location.replace(props.redirectPath);
  };

  const checkSession = () => {
    void client.authentication.checkSession();
    makeTimer(
      async () => {
        // A check can redirect, so don't run one behind the sign-in button.
        // Without autoLogin there is no button, and checks are the way back.
        if (client.authentication.state.isLoading || needsManualLogin()) return;
        await client.authentication.checkSession();
      },
      60000,
      setInterval
    );
  };

  // Sign-in can still finish after we stop waiting for it. Does nothing unless
  // the last check got no answer.
  makeTimer(() => void client.authentication.recoverSession(), 5000, setInterval);

  createEffect(() => {
    if (hasAuthParams() && store()) {
      handleRedirect();
    } else if (store()) {
      checkSession();
    }
  });

  createEffect(() => {
    // A failed login (e.g. the SDK broke a login loop) stays failed until the
    // user acts: both branches below would redirect again.
    if (!store()?.authentication.state.isLoading && !store()?.authentication.state.error) {
      const user = store().authentication.state.user as User | undefined;
      // If autoLogin, then automatically log in
      if (!store()?.authentication.state.isAuthenticated && props.autoLogin) {
        startLogin();
      } else if (
        // If `externalUserId` is set, then we check if it matches the logged in user
        // If it doesn't match then logout and then immediately log back in if possible
        props.externalUserId != null &&
        // No user is not a mismatch: a failed session check clears the user, and
        // logging out here would replace the login redirect already under way.
        user &&
        // Note that we check the last piece of the `sub` which is the id from the auth provider
        // We do an exact match on this last section because ids are not guaranteed to not be substrings of the other
        user.sub?.split('|').reverse()[0] !== props.externalUserId
      ) {
        startLogout();
        startLogin();
      }
    }
  });

  createEffect(() => {
    const isAuthenticated = store()?.authentication.state.isAuthenticated;
    const isLoading = store()?.authentication.state.isLoading;
    if (props.emitUserToken && isAuthenticated && !isLoading) {
      sdk.authentication.getAccessToken().then((token) => {
        ref?.dispatchEvent(
          new CustomEvent('photon-user-token', {
            composed: true,
            bubbles: true,
            detail: { token }
          })
        );
      });
    }
  });

  return (
    <div ref={ref}>
      <PhotonContext.Provider value={store()}>
        <GoogleServiceProvider>
          <SDKProvider client={sdk}>
            <AnalyticsEventListener
              clientRef={ref}
              appAnalyticsProperties={props.appAnalyticsProperties}
            >
              <Show when={needsManualLogin()}>
                <div role="alert">
                  <p>Photon couldn’t complete sign-in.</p>
                  <p>
                    {retryFailed()
                      ? 'Unable to start sign-in. Please try again.'
                      : client.authentication.state.error}
                  </p>
                  <button type="button" onClick={retryLogin}>
                    Sign in to Photon
                  </button>
                </div>
              </Show>
              {/* Always rendered: partners put their own page in here too. */}
              <slot />
            </AnalyticsEventListener>
          </SDKProvider>
        </GoogleServiceProvider>
      </PhotonContext.Provider>
    </div>
  );
};
customElement(
  'photon-client',
  {
    domain: {
      attribute: 'domain',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    id: {
      attribute: 'id',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    redirectUri: {
      attribute: 'redirect-uri',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    redirectPath: {
      attribute: 'redirect-path',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    org: {
      attribute: 'org',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    audience: {
      attribute: 'audience',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    connection: {
      attribute: 'connection',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    uri: {
      attribute: 'uri',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    developmentMode: {
      attribute: 'dev-mode',
      value: false,
      reflect: true,
      notify: false,
      parse: true
    },
    errorMessage: {
      attribute: 'error-message',
      value: "Oh snap! There was an error loading. Please contact your site's administrator",
      reflect: false,
      notify: false,
      parse: false
    },
    autoLogin: {
      attribute: 'auto-login',
      value: false,
      reflect: false,
      notify: false,
      parse: true
    },
    env: {
      attribute: 'env',
      value: undefined,
      reflect: false,
      notify: false,
      parse: false
    },
    externalUserId: {
      attribute: 'user-id',
      value: undefined,
      reflect: true,
      notify: true,
      parse: false
    },
    emitUserToken: {
      attribute: 'emit-user-token',
      value: false,
      reflect: false,
      notify: false,
      parse: true
    },
    appAnalyticsProperties: {
      attribute: 'app-analytics-properties',
      value: undefined,
      reflect: false,
      notify: false,
      parse: true
    }
  },
  PhotonClientComponent
);
