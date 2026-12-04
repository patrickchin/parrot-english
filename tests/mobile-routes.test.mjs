import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileDestination } from '../src/mobile/routes.ts';

const share = '/es/s/shr_AAAAAAAAAAAAAAAAAAAAAAAA';

test('app links keep the requested language and route without trusting arbitrary destinations', () => {
  assert.equal(mobileDestination(`https://parrotbook.com${share}`), share);
  assert.equal(mobileDestination('https://www.parrotbook.com/ja/packs'), '/ja/packs');
  assert.equal(mobileDestination('parrotbook://open/en/scenes/onions?pack=pack_meme'), '/en/scenes/onions?pack=pack_meme');
  assert.equal(mobileDestination('parrotbook://open/ko/owner/packs'), '/ko/owner/packs');
  for (const url of [
    `https://parrotbook.com.example${share}`, `https://parrotbook.com@example.org${share}`,
    `http://parrotbook.com${share}`, `parrotbook://elsewhere${share}`, `parrotbook://open:32${share}`,
    'https://parrotbook.com/en/owner/packs', 'parrotbook://open//outside.example',
    'parrotbook://open/en/scenes/onions/dubs/dub_private', 'parrotbook://open/en/s/shr_short',
  ]) assert.equal(mobileDestination(url), undefined, url);
});
