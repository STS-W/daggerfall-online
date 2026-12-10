import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeDocument } from '../fakeDocument.mjs';
import { plantingContainer } from '../../src/ui/farmPanel.js';

test('the soil container confirms one carried item, preserves it on cancel or refusal, and closes on success', async () => {
  const doc = fakeDocument();
  const make = doc.createElement;
  doc.querySelector = () => null;
  doc.createElement = (tag) => {
    const el = make();
    return Object.assign(el, {
      tag,
      focus() {},
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
    });
  };
  const choice = { group: 'PlantIngredients1', templateIndex: 19, stackCount: 2 };
  const pack = { items: [choice, { ...choice, locked: true }] };
  const calls = [];
  let answer;
  const overlay = plantingContainer(doc, {
    pack: () => pack,
    current: 'food:apple',
    place: (selected) => {
      calls.push(selected);
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
  });
  const [box, confirm] = doc.body.children;
  const get = (el, tag) => (el.tag === tag ? el : el.children.map((child) => get(child, tag)).find(Boolean));
  const list = get(box, 'section').children[1];
  assert.equal(list.children.length, 1);
  const [, message, cancel, put] = confirm.children;
  list.children[0].onclick();
  assert.equal(confirm.open, true);
  assert.match(message.textContent, /replaces .* permanently/i);
  assert.match(message.textContent, /ready in 4 real days/);
  cancel.onclick();
  assert.equal(confirm.open, false);
  assert.equal(calls.length, 0);
  list.children[0].onclick();
  const refused = put.onclick();
  answer({ ok: false, error: 'farm-item-gone' });
  await refused;
  assert.equal(overlay.done, false);
  list.children[0].onclick();
  const first = put.onclick();
  await put.onclick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].item, choice);
  assert.equal(put.disabled, true);
  answer({ ok: true });
  await first;
  assert.equal(overlay.done, true);
  assert.ok(box.removed && confirm.removed);
});
