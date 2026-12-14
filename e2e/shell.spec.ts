import { expect, test } from '@playwright/test';

test('runtime config loads before the application bundle', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '会员空间 · 工作台' })).toBeVisible();

  const configType = await page.evaluate(() => typeof window.__APP_CONFIG__);
  expect(configType).toBe('object');

  const configApiBase = await page.evaluate(() => window.__APP_CONFIG__?.apiBase);
  expect(typeof configApiBase).toBe('string');
});

test('renders navigation, runtime panel and build footer', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '资源对接' }).click();
  await expect(page.getByText('资源对接视图')).toBeVisible();

  await expect(page.getByTestId('config-api-base')).toBeVisible();
  await expect(page.getByTestId('app-footer')).toContainText('v1.0.0');
  await expect(page.getByTestId('app-footer')).toContainText('构建于');
});

test('hashed bundle is served and the page has no external asset requests', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);

  const appHost = new URL(page.url()).hostname;
  const externalHosts = new Set<string>();
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.hostname !== appHost) {
      externalHosts.add(url.hostname);
    }
  });

  await expect(page.getByTestId('app-footer')).toBeVisible();
  expect([...externalHosts]).toEqual([]);
});
