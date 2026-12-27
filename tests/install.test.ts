import test from 'node:test';
import assert from 'node:assert/strict';
import { installWayFor } from '../utils/installApp.ts';

const way = (ua: string, o: Partial<{ touchPoints: number; standalone: boolean; added: boolean }> = {}) => installWayFor({ ua, touchPoints: 0, standalone: false, added: false, ...o });
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';

test('each device gets its own steps', () => {
  assert.equal(way(IPHONE, { touchPoints: 5 }), 'iphone');
  assert.equal(way(ANDROID, { touchPoints: 5 }), 'android');
  assert.equal(way(MAC), 'computer');
  assert.equal(way(MAC, { touchPoints: 5 }), 'iphone', 'an iPad calls itself a Mac');
});
test('nobody is asked again once the icon is there', () => {
  assert.equal(way(IPHONE, { standalone: true }), 'done');
  assert.equal(way(ANDROID, { added: true }), 'done');
  assert.equal(way(MAC, { added: true }), 'computer', 'adding it to a computer does not put it on the phone');
});
test('a browser inside another app is told to open a real one', () => {
  assert.equal(way(IPHONE + ' Instagram 350.0.0'), 'inApp');
  assert.equal(way(ANDROID.replace('; K)', '; K; wv)')), 'inApp');
});
