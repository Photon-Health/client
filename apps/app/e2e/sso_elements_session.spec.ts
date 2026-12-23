import { expect, type Page, test } from '@playwright/test';
import { resolve } from 'node:path';

// Exercise the built package as a partner would, with no real Auth0 or patient data.
test('a silent iframe that never answers offers one interactive Photon login', async ({ page }) => {
  const host = 'https://embed.example.test';
  const logins: string[] = [];
  await page.clock.install();
  await page
    .context()
    .addCookies([{ name: 'auth0.example.is.authenticated', value: 'true', url: host }]);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === host && url.pathname === '/rx') {
      return route.fulfill({
        contentType: 'text/html',
        body: `
        <script type="module" src="/elements.mjs"></script>
        <photon-client id="example" domain="auth.example.test" auto-login="true">
          <p>Host page</p>
          <photon-auth-wrapper><p>Protected content</p></photon-auth-wrapper>
        </photon-client>`
      });
    }
    if (url.origin === host && url.pathname === '/elements.mjs') {
      return route.fulfill({
        contentType: 'text/javascript',
        path: resolve(__dirname, '../../../packages/elements/dist/index.mjs')
      });
    }
    if (url.hostname === 'auth.example.test' && url.pathname === '/authorize') {
      logins.push(url.searchParams.get('prompt') ?? 'interactive');
      return route.fulfill({ contentType: 'text/html', body: '<p>Test authorization page</p>' });
    }
    return route.abort();
  });
  await page.goto(host + '/rx');
  await expect.poll(() => logins).toEqual(['none']);
  await page.clock.fastForward(15_000);
  const retry = page.getByRole('button', { name: 'Sign in to Photon' });
  await expect(retry).toBeVisible();
  // The partner's own page stays, and there is only one way to sign in.
  await expect(page.getByText('Host page')).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(1);
  await expect(page.locator('iframe[src*="auth.example.test"]')).toHaveCount(0);
  await expect(page.getByText('Protected content')).not.toBeVisible();
  // The iframe timeout and the next background check must not restart auth.
  await page.clock.fastForward(65000);
  await expect(retry).toBeVisible();
  expect(logins).toEqual(['none']);
  await retry.click();
  await expect(page).toHaveURL(/^https:\/\/auth\.example\.test\/authorize/);
  expect(logins).toEqual(['none', 'interactive']);
});

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

type TokenAnswer = 'ok' | 'hang' | 'offline';

/**
 * Loads a partner page as a returning prescriber: an expired access token with a
 * refresh token. `answer` decides what each request to Auth0's token endpoint gets.
 */
async function openAsReturningPrescriber(
  page: Page,
  {
    attributes,
    content,
    answer
  }: { attributes: string; content: string; answer: () => TokenAnswer }
) {
  const host = 'https://embed.example.test';
  const audience = 'https://api.example.test';
  const seen = { tokenRequests: 0, authorizeRequests: 0, apiRequests: [] as string[] };
  const claims = {
    iss: 'https://auth.example.test/',
    aud: 'example',
    sub: 'auth0|usr_1',
    org_id: 'org_1'
  };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

  await page.clock.install();
  await page
    .context()
    .addCookies([{ name: 'auth0.example.is.authenticated', value: 'true', url: host }]);
  await page.addInitScript(
    (entries) => {
      if (window.top !== window || localStorage.length) return;
      entries.forEach(([key, entry]) => localStorage.setItem(key, entry));
    },
    [
      [
        `@@auth0spajs@@::example::${audience}::openid profile email offline_access`,
        JSON.stringify({
          body: {
            client_id: 'example',
            audience,
            scope: 'openid profile email offline_access',
            access_token: 'expired',
            refresh_token: 'refresh',
            expires_in: 1
          },
          expiresAt: 1
        })
      ],
      [
        '@@auth0spajs@@::example::@@user@@',
        JSON.stringify({ id_token: 'old', decodedToken: { claims, user: claims } })
      ]
    ]
  );
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === host && url.pathname === '/rx') {
      return route.fulfill({
        contentType: 'text/html',
        body: `
        <script type="module" src="/elements.mjs"></script>
        <photon-client id="example" org="org_1" domain="auth.example.test" audience="${audience}" ${attributes}>
          ${content}
        </photon-client>`
      });
    }
    if (url.origin === host && url.pathname === '/elements.mjs') {
      return route.fulfill({
        contentType: 'text/javascript',
        path: resolve(__dirname, '../../../packages/elements/dist/index.mjs')
      });
    }
    if (url.hostname === 'auth.example.test' && url.pathname === '/oauth/token') {
      seen.tokenRequests += 1;
      const reply = answer();
      if (reply === 'offline') return route.abort('internetdisconnected');
      if (reply === 'hang') return; // Never answered; Auth0 aborts and retries.
      const now = Math.floor(Date.now() / 1000);
      const idToken = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
        ...claims,
        iat: now,
        exp: now + 36_000
      })}.signature`;
      return route.fulfill({
        json: {
          access_token: `${encode({ alg: 'none' })}.${encode({ permissions: [] })}.signature`,
          id_token: idToken,
          refresh_token: 'refresh-2',
          scope: 'openid profile email offline_access',
          token_type: 'Bearer',
          // Expires soon, so a later background check has to renew it.
          expires_in: 90
        },
        headers: cors
      });
    }
    if (url.pathname.endsWith('/graphql')) {
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const headers = request.headers();
      const signedIn = !!(headers['x-photon-auth-token'] || headers['authorization']);
      const { operationName } = request.postDataJSON();
      seen.apiRequests.push(`${operationName} ${signedIn ? 'with' : 'without'} token`);
      return route.fulfill({ status: signedIn ? 200 : 401, json: { data: null }, headers: cors });
    }
    if (url.pathname === '/authorize') seen.authorizeRequests += 1;
    return route.abort();
  });
  await page.goto(host + '/rx');
  return seen;
}

const protectedContent = '<photon-auth-wrapper><p>Protected content</p></photon-auth-wrapper>';

test('a slow token refresh recovers, and later slow or offline ones leave the workflow open', async ({
  page
}) => {
  let reply: TokenAnswer = 'hang';
  const seen = await openAsReturningPrescriber(page, {
    attributes: 'auto-login="true"',
    content: protectedContent,
    answer: () => reply
  });
  await expect.poll(() => seen.tokenRequests).toBe(1);
  reply = 'ok';
  await page.clock.fastForward(15_000);
  const content = page.getByText('Protected content');
  await expect.poll(() => seen.tokenRequests).toBe(2);
  await page.clock.fastForward(5_000);
  await expect(content).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in to Photon' })).toHaveCount(0);

  reply = 'hang';
  await page.clock.fastForward(60_000);
  await expect.poll(() => seen.tokenRequests).toBeGreaterThan(2);
  await page.clock.fastForward(16_000);
  await expect(content).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in to Photon' })).toHaveCount(0);

  // The network drops: requests now fail outright. Two checks in a row have to
  // reach the token endpoint, which they can't if the first navigated away.
  reply = 'offline';
  for (let check = 0; check < 2; check++) {
    const previous = seen.tokenRequests;
    await page.clock.fastForward(60_000);
    await expect.poll(() => seen.tokenRequests).toBeGreaterThan(previous);
  }
  await expect(content).toBeVisible();
  expect(seen.authorizeRequests).toBe(0);
});

for (const autoLogin of [true, false]) {
  test(`a network blip on load recovers without a click (auto-login ${autoLogin})`, async ({
    page
  }) => {
    let reply: TokenAnswer = 'offline';
    const seen = await openAsReturningPrescriber(page, {
      attributes: `auto-login="${autoLogin}"`,
      content: protectedContent,
      answer: () => reply
    });
    const signIn = page.getByRole('button', { name: autoLogin ? 'Sign in to Photon' : 'Log in' });
    await expect(signIn).toBeVisible();

    reply = 'ok';
    await page.clock.fastForward(5_000);
    await expect(page.getByText('Protected content')).toBeVisible();
    await expect(signIn).toHaveCount(0);
    expect(seen.authorizeRequests).toBe(0);
  });
}

test('API requests made during a stalled token refresh wait for the token', async ({ page }) => {
  let reply: TokenAnswer = 'hang';
  const seen = await openAsReturningPrescriber(page, {
    attributes: 'auto-login="true"',
    content: '<photon-prescribe-workflow></photon-prescribe-workflow>',
    answer: () => reply
  });
  await expect.poll(() => seen.tokenRequests).toBe(1);
  reply = 'ok';
  // Auth0 gives up on the first request after 10 seconds, in time for a retry.
  await page.clock.runFor(11_000);
  await expect.poll(() => seen.apiRequests).toContain('MeUserQuery with token');
  await expect(page.getByRole('button', { name: 'Sign in to Photon' })).toHaveCount(0);
  await page.clock.runFor(10_000);
  expect(seen.apiRequests.filter((request) => request.endsWith('without token'))).toEqual([]);
});
