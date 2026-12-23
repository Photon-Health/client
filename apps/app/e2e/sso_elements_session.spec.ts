import { expect, test } from '@playwright/test';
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

test('a slow token refresh recovers, and later slow or offline ones leave the workflow open', async ({
  page
}) => {
  const host = 'https://embed.example.test';
  const audience = 'https://api.example.test';
  let tokenRequests = 0;
  let hang = true;
  let offline = false;
  let authorizeRequests = 0;
  await page.clock.install();
  await page
    .context()
    .addCookies([{ name: 'auth0.example.is.authenticated', value: 'true', url: host }]);
  // An expired session with a refresh token, as a returning prescriber has.
  await page.addInitScript(
    ([key, entry]) => {
      if (window.top === window && !localStorage.getItem(key)) localStorage.setItem(key, entry);
    },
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
    ]
  );
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === host && url.pathname === '/rx') {
      return route.fulfill({
        contentType: 'text/html',
        body: `
        <script type="module" src="/elements.mjs"></script>
        <photon-client id="example" domain="auth.example.test" audience="${audience}" auto-login="true">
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
    if (url.hostname === 'auth.example.test' && url.pathname === '/oauth/token') {
      tokenRequests += 1;
      if (offline) return route.abort('internetdisconnected');
      if (hang) return; // Never answered; Auth0 aborts and retries.
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: 'https://auth.example.test/', aud: 'example', sub: 'auth0|usr_1' };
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
        headers: { 'access-control-allow-origin': '*' }
      });
    }
    if (url.pathname === '/authorize') authorizeRequests += 1;
    return route.abort();
  });

  await page.goto(host + '/rx');
  await expect.poll(() => tokenRequests).toBe(1);
  hang = false;
  await page.clock.fastForward(15_000);
  const content = page.getByText('Protected content');
  await expect.poll(() => tokenRequests).toBe(2);
  await page.clock.fastForward(5_000);
  await expect(content).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in to Photon' })).toHaveCount(0);

  hang = true;
  await page.clock.fastForward(60_000);
  await expect.poll(() => tokenRequests).toBeGreaterThan(2);
  await page.clock.fastForward(16_000);
  await expect(content).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in to Photon' })).toHaveCount(0);

  // The network drops: requests now fail outright. Two checks in a row have to
  // reach the token endpoint, which they can't if the first navigated away.
  offline = true;
  for (let check = 0; check < 2; check++) {
    const previous = tokenRequests;
    await page.clock.fastForward(60_000);
    await expect.poll(() => tokenRequests).toBeGreaterThan(previous);
  }
  await expect(content).toBeVisible();
  expect(authorizeRequests).toBe(0);
});
