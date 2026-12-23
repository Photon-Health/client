import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';

// Exercise the built package as a partner would, with no real Auth0 or patient data.
test('a silent iframe that never answers redirects to login, and a failed login offers a button', async ({
  page
}) => {
  const host = 'https://embed.example.test';
  const logins: string[] = [];
  await page.clock.install();
  // A returning user: Auth0 only checks for a session when this cookie is set.
  await page
    .context()
    .addCookies([{ name: 'auth0.example.is.authenticated', value: 'true', url: host }]);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === host && url.pathname === '/elements.mjs') {
      return route.fulfill({
        contentType: 'text/javascript',
        path: resolve(__dirname, '../../../packages/elements/dist/index.mjs')
      });
    }
    if (url.origin === host) {
      return route.fulfill({
        contentType: 'text/html',
        body: `
        <script type="module" src="/elements.mjs"></script>
        <photon-client id="example" domain="auth.example.test" auto-login="true">
          <p>Host page</p>
        </photon-client>`
      });
    }
    if (url.hostname === 'auth.example.test' && url.pathname === '/authorize') {
      const silent = url.searchParams.get('prompt') === 'none';
      logins.push(silent ? 'silent' : 'interactive');
      // The iframe never answers. The first login comes back, but the code it brings
      // can't be exchanged (every other request is aborted), so there is no session.
      const returns = !silent && logins.filter((login) => login === 'interactive').length === 1;
      const callback = `${host}/?photon=true&code=code&state=${encodeURIComponent(
        url.searchParams.get('state') ?? ''
      )}`;
      return route.fulfill({
        contentType: 'text/html',
        body: returns
          ? `<script>location.replace(${JSON.stringify(callback)})</script>`
          : '<p>Login page</p>'
      });
    }
    return route.abort();
  });

  await page.goto(`${host}/rx`);
  await expect.poll(() => logins).toEqual(['silent']);
  await expect(page.getByText('Host page')).toBeVisible();

  await page.clock.fastForward(10_000);
  await expect.poll(() => logins).toEqual(['silent', 'interactive', 'silent']);

  await page.clock.fastForward(10_000);
  const signIn = page.getByRole('button', { name: 'Sign in to Photon' });
  await expect(signIn).toBeVisible();
  await expect(page.getByText('Host page')).toBeVisible();
  expect(logins).toEqual(['silent', 'interactive', 'silent']);

  await signIn.click();
  await expect(page.getByText('Login page')).toBeVisible();
  expect(logins).toEqual(['silent', 'interactive', 'silent', 'interactive']);
});

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

test('losing the network keeps a signed-in user on the page until Auth0 refuses', async ({
  page
}) => {
  const host = 'https://embed.example.test';
  const audience = 'https://api.example.test';
  const scope = 'openid profile email offline_access';
  const cors = { 'access-control-allow-origin': '*' };
  let reply: 'ok' | 'offline' | 'stall' | 'refuse' = 'ok';
  let tokenRequests = 0;
  let logins = 0;
  await page.clock.install();
  // A returning user: an expired access token with a refresh token.
  await page.addInitScript(
    ([key, entry]) => {
      if (window.top === window && !localStorage.getItem(key)) localStorage.setItem(key, entry);
    },
    [
      `@@auth0spajs@@::example::${audience}::${scope}`,
      JSON.stringify({
        body: {
          client_id: 'example',
          audience,
          scope,
          access_token: 'expired',
          refresh_token: 'refresh',
          expires_in: 1
        },
        expiresAt: 1
      })
    ]
  );
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === host && url.pathname === '/elements.mjs') {
      return route.fulfill({
        contentType: 'text/javascript',
        path: resolve(__dirname, '../../../packages/elements/dist/index.mjs')
      });
    }
    if (url.origin === host) {
      return route.fulfill({
        contentType: 'text/html',
        body: `
        <script type="module" src="/elements.mjs"></script>
        <photon-client id="example" domain="auth.example.test" audience="${audience}" auto-login="true">
          <photon-auth-wrapper><textarea aria-label="Draft"></textarea></photon-auth-wrapper>
        </photon-client>`
      });
    }
    if (url.hostname === 'auth.example.test' && url.pathname === '/oauth/token') {
      tokenRequests += 1;
      if (reply === 'offline') return route.abort('internetdisconnected');
      if (reply === 'stall') return; // Never answered; Auth0 gives up after three tries.
      if (reply === 'refuse') {
        return route.fulfill({
          status: 403,
          json: { error: 'access_denied', error_description: 'Session revoked' },
          headers: cors
        });
      }
      const now = Math.floor(Date.now() / 1000);
      const idToken = {
        iss: 'https://auth.example.test/',
        aud: 'example',
        sub: 'auth0|usr_1',
        iat: now,
        exp: now + 36_000
      };
      return route.fulfill({
        json: {
          access_token: `${encode({ alg: 'none' })}.${encode({ permissions: [] })}.signature`,
          id_token: `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(idToken)}.signature`,
          refresh_token: 'refresh',
          scope,
          token_type: 'Bearer',
          expires_in: 90 // Short, so every background check has to renew it.
        },
        headers: cors
      });
    }
    if (url.hostname === 'auth.example.test' && url.pathname === '/authorize') {
      logins += 1;
      return route.fulfill({ contentType: 'text/html', body: '<p>Login page</p>' });
    }
    return route.abort();
  });
  const nextCheck = async () => {
    const before = tokenRequests;
    await page.clock.fastForward(60_000);
    await expect.poll(() => tokenRequests).toBeGreaterThan(before);
  };

  await page.goto(`${host}/rx`);
  const draft = page.getByLabel('Draft');
  await draft.fill('Unsaved work');

  // A second check can only reach the token endpoint if the first stayed on the page.
  reply = 'offline';
  await nextCheck();
  await nextCheck();
  reply = 'stall';
  await nextCheck();
  await page.clock.runFor(31_000);
  await expect(draft).toHaveValue('Unsaved work');

  reply = 'ok';
  await nextCheck();
  await expect(draft).toHaveValue('Unsaved work');
  expect(logins).toBe(0);

  reply = 'refuse';
  await page.clock.fastForward(60_000);
  await expect(page.getByText('Login page')).toBeVisible();
  expect(logins).toBe(1);
});
