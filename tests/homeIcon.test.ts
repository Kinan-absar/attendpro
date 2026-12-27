import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconAddress, iconStart, readIconAddress } from '../utils/homeIcon.ts';

const site = 'https://teamflow-absar.vercel.app';
const pass = 'a1'.repeat(32);

test('the icon carries company, email, language and pass there and back', () => {
  for (const s of [{ company: 'TFCO-DH06UW', email: 'sara+work@test.example', lang: 'ar', pass }, { company: 'DEMO', email: 'a@test.example', lang: 'en', pass: '' }]) {
    assert.deepEqual(readIconAddress(iconAddress(site, s)), s);
  }
  assert.ok(!iconAddress(site, { company: 'DEMO', email: 'a@test.example', lang: 'en', pass }).split('#')[0].includes('test.example'), 'the email is never sent to the server');
});

test('ordinary and odd addresses carry nothing', () => {
  assert.deepEqual(readIconAddress(`${site}/`), { company: '', email: '', lang: '', pass: '' });
  assert.deepEqual(readIconAddress(`${site}/?company=%3Cb%3E&lang=xx&pass=123#/login`), { company: 'B', email: '', lang: '', pass: '' });
  assert.equal(iconStart.pass, '');
});

test('the app file is found in a built page, whatever its name', async () => {
  const { appFile } = await import('../utils/appUpdate.ts');
  assert.equal(appFile('<script type="module" crossorigin src="/assets/index-Dg4oj_8V.js"></script>'), 'index-Dg4oj_8V.js');
  assert.equal(appFile('<script src="https://cdn.tailwindcss.com"></script>'), '');
});
