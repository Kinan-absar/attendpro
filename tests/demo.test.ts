import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../demo/data.js';

test('the demo company makes sense in both languages, at any time of day', () => {
  for (const ar of [false, true]) {
    const d = makeDemo(ar);
    const ids = new Set(d.users.map((u) => u.id));
    for (const r of d.attendance) {
      assert.ok(ids.has(r.userId));
      assert.ok(!r.checkOut || r.checkOut > r.checkIn);
      assert.ok(r.checkIn <= new Date(Date.now() + 3600000), r.id);
    }
    assert.equal(d.attendance.filter((r) => !r.checkOut).length, 3);
    for (const p of d.projects) assert.ok(p.assignedUserIds.every((u) => ids.has(u)));
    assert.ok(d.users.every((u) => u.email.endsWith('.example') && u.companyId === 'DEMO'), 'nobody real');
    assert.equal(new Set(d.rota.map((s) => s.id)).size, d.rota.length);
  }
});
