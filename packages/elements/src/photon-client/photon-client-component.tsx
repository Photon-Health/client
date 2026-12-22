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
      silentAuthTimeoutMs: 8_000,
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

  const handleRedirect = async () => {
    const successfulRedirect = await store()?.authentication.handleRedirect();
    // Only honor redirectPath when the exchange actually succeeds.
    if (successfulRedirect && props.redirectPath) window.location.replace(props.redirectPath);
  };

  const checkSession = () => {
    void client.authentication.checkSession();
    makeTimer(
      async () => {
        if (!client.authentication.state.error && !client.authentication.state.isLoading) {
          await client.authentication.checkSession();
        }
      },
      60000,
      setInterval
    );
  };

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
      // If autoLogin, then automatically log in
      if (!store()?.authentication.state.isAuthenticated && props.autoLogin) {
        const args: any = { appState: {} };
        if (props.redirectPath) {
          args.appState.returnTo = props.redirectPath;
        }
        store()?.authentication.login(args);
      } else if (
        // If `externalUserId` is set, then we check if it matches the logged in user
        // If it doesn't match then logout and then immediately log back in if possible
        props.externalUserId != null &&
        // Note that we check the last piece of the `sub` which is the id from the auth provider
        // We do an exact match on this last section because ids are not guaranteed to not be substrings of the other
        (store().authentication.state.user as User | undefined)?.sub?.split('|').reverse()[0] !==
          props.externalUserId
      ) {
        store()?.authentication.logout();
        const args: any = { appState: {} };
        if (props.redirectPath) {
          args.appState.returnTo = props.redirectPath;
        }
        store()?.authentication.login(args);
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
              <Show
                when={!props.autoLogin || !client.authentication.state.error}
                fallback={
                  <div role="alert">
                    <p>
                      {retryFailed()
                        ? 'Unable to start sign-in. Please try again.'
                        : 'Photon couldn’t complete sign-in.'}
                    </p>
                    <button type="button" onClick={retryLogin}>
                      Sign in to Photon
                    </button>
                  </div>
                }
              >
                <slot />
              </Show>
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
