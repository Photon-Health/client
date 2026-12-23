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

  await page.clock.fastForward(15_000);
  await expect.poll(() => logins).toEqual(['silent', 'interactive', 'silent']);

  await page.clock.fastForward(15_000);
  const signIn = page.getByRole('button', { name: 'Sign in to Photon' });
  await expect(signIn).toBeVisible();
  await expect(page.getByText('Host page')).toBeVisible();
  expect(logins).toEqual(['silent', 'interactive', 'silent']);

  await signIn.click();
  await expect(page.getByText('Login page')).toBeVisible();
  expect(logins).toEqual(['silent', 'interactive', 'silent', 'interactive']);
});
