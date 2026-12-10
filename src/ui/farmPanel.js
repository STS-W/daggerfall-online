import { t } from '../systems/textManager.js';
// The planting container has one deposit slot. Taking an item back is never a container action.
import { holdCursor } from '../player/pointerLock.js';
import { plantingItems } from '../net/farmItems.js';
import { materialLabel } from '../systems/professions/profItems.js';
import { farmGrowDays } from '../net/farmLaw.js';
import { accountRefusalText } from '../net/accountClient.js';

export function plantingContainer(doc, { pack, current, place, onPlanted }) {
  if (!doc?.body || doc.querySelector('dialog[data-home-farm]')) return null;
  const releaseCursor = holdCursor();
  const make = (tag, text = '') => {
    const el = doc.createElement(tag);
    el.textContent = text;
    return el;
  };
  const dialog = make('dialog');
  dialog.dataset.homeFarm = '';
  dialog.setAttribute('aria-label', t('farm.soil', 'Planting soil'));
  dialog.style.cssText =
    'background:#282419;color:#f1e5c4;border:1px solid #ad986a;padding:1rem;width:min(32rem,88vw);font:inherit';
  const carried = make('section'),
    soil = make('section'),
    panes = make('div'),
    list = make('div');
  panes.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem';
  list.style.cssText = 'display:grid;gap:.3rem;max-height:45vh;overflow:auto';
  carried.append(make('h3', t('farm.carried', 'Carried items')), list);
  soil.append(
    make('h3', t('farm.spot', 'Planting spot')),
    make('p', current ? materialLabel(current) : t('farm.empty', 'Empty soil')),
  );
  panes.append(carried, soil);
  const status = make('p'),
    close = make('button', 'Close');
  status.setAttribute('role', 'status');
  dialog.append(
    make('h2', t('farm.soil', 'Planting soil')),
    make('p', t('farm.choose', 'Choose a carried item or drag it onto the planting spot.')),
    panes,
    status,
    close,
  );

  const confirmation = make('dialog'),
    message = make('p'),
    cancel = make('button', 'Cancel'),
    accept = make('button', t('farm.plantOne', 'Plant one'));
  confirmation.setAttribute('aria-label', t('farm.confirmTitle', 'Confirm planting'));
  confirmation.style.cssText = dialog.style.cssText;
  confirmation.append(make('h2', t('farm.confirmTitle', 'Confirm planting')), message, cancel, accept);
  let selected = null,
    dragged = null,
    saving = false,
    done = false;
  function dispose() {
    if (done) return;
    done = true;
    confirmation.remove();
    dialog.remove();
    releaseCursor();
  }
  function confirm(choice) {
    if (saving || confirmation.open || done) return;
    selected = choice;
    const item = materialLabel(choice.material);
    message.textContent = current
      ? t(
          'farm.confirmReplace',
          'Plant one {item} here? This replaces {old} permanently. The item is consumed. This spot will be ready in {days} real days.',
          { item, old: materialLabel(current), days: farmGrowDays(choice.material) },
        )
      : t('farm.confirm', 'Plant one {item} here? The item is consumed. This spot will be ready in {days} real days.', {
          item,
          days: farmGrowDays(choice.material),
        });
    confirmation.showModal();
    cancel.focus();
  }
  function fill() {
    list.replaceChildren();
    const choices = plantingItems(pack());
    for (const choice of choices) {
      const row = make(
        'button',
        materialLabel(choice.material) +
          ' × ' +
          choice.qty +
          ' · ' +
          (choice.source === 'bagItems' ? t('farm.bag', 'Materials Bag') : t('farm.backpack', 'Backpack')),
      );
      row.type = 'button';
      row.draggable = true;
      row.onclick = () => confirm(choice);
      row.ondragstart = (e) => {
        dragged = choice;
        e.dataTransfer.setData('text/plain', choice.material);
      };
      row.ondragend = () => {
        dragged = null;
      };
      list.append(row);
    }
    if (!choices.length) list.append(make('p', t('farm.none', 'You are carrying no plantable materials.')));
  }
  soil.ondragover = (e) => {
    if (dragged) e.preventDefault();
  };
  soil.ondrop = (e) => {
    e.preventDefault();
    if (dragged) confirm(dragged);
    dragged = null;
  };
  close.onclick = () => {
    if (!saving) dispose();
  };
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (!saving) dispose();
  };
  cancel.onclick = () => confirmation.close();
  confirmation.oncancel = (e) => {
    if (saving) e.preventDefault();
  };
  accept.onclick = async () => {
    if (saving || !selected) return;
    saving = true;
    accept.disabled = cancel.disabled = close.disabled = true;
    let result;
    try {
      result = await place(selected);
    } catch {
      result = { ok: false, error: 'offline' };
    }
    if (done) return;
    if (result?.ok) {
      dispose();
      onPlanted?.();
      return;
    }
    saving = false;
    accept.disabled = cancel.disabled = close.disabled = false;
    confirmation.close();
    if (['farm-changed', 'no-home', 'seq', 'lease', 'reload'].includes(result?.error) || result?.unknown) {
      list.replaceChildren();
    } else fill();
    status.textContent =
      accountRefusalText(result?.error) || t('farm.failed', 'Planting failed. Check this spot again.');
  };
  for (const modal of [dialog, confirmation]) modal.onkeydown = (e) => e.stopPropagation();
  doc.body.append(dialog, confirmation);
  fill();
  dialog.showModal();
  return {
    isChoiceWindow: true,
    get done() {
      return done;
    },
    dispose,
    input() {},
    tick() {},
    click() {},
    wheel() {},
    hover() {},
    draw() {},
  };
}
