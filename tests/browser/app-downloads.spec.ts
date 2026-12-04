import { expect, test } from './fixtures';

test('the downloads page links to available channels and keeps unavailable channels inactive', async ({ page }) => {
  const apk = 'https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com/downloads/parrotbook-0.1.0.apk';
  const play = 'https://play.google.com/store/apps/details?id=com.parrotbook.app';
  await page.route('**/api/mobile-downloads', route => route.fulfill({ json: { apk, play, testflight: 'https://example.com/join/bogus' } }));
  await page.goto('/en/download');
  await expect(page.getByRole('heading', { name: 'Get Parrotbook' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download APK' })).toHaveAttribute('href', apk);
  await expect(page.getByRole('link', { name: 'Google Play' })).toHaveAttribute('href', play);
  await expect(page.getByRole('link', { name: 'TestFlight' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'iPhone and iPad' })).toContainText('Coming soon');
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: 'Use Parrotbook in your browser' }).click();
  await expect(page).toHaveURL(/\/en\/$/);
});
