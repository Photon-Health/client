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
  await page.clock.fastForward(8_000);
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
