import { GARDEN_SLOTS, gardenRoom, FARM_GROW_S, FARM_YIELD } from '../net/farmLaw.js';
import { materialLabel } from '../systems/professions/profItems.js';

const errors = {
  'bad-garden-site': 'Stand on clear ground away from other beds to start a garden.',
  'farm-changed': 'This bed has changed. Check its current crop.',
  'farm-growing': 'This crop is still growing.',
  'stores-full': 'Make room for the harvest in your Stores.',
  'stores-short': 'Deposit a plantable material in your Stores first.',
  'no-home': 'Stand inside your own yard to tend the garden.',
};
const nameOf = (key) =>
  materialLabel(key) + (key.startsWith('p1:') ? ' (northern)' : key.startsWith('p2:') ? ' (southern)' : '');
function bedName(id) {
  if (GARDEN_SLOTS.includes(id)) return `Garden ${GARDEN_SLOTS.indexOf(id) + 1}`;
  if (id.startsWith('field')) {
    const cell = Number(id.slice(5));
    return `Field (${(cell >> 3) + 1}, ${(cell % 8) + 1})`;
  }
  return `Crop bed ${Number(id.slice(4)) + 1}`;
}

export function openFarmPanel(doc, request, offset) {
  if (!doc?.body || doc.querySelector('dialog[data-home-farm]')) return;
  const dialog = doc.createElement('dialog');
  dialog.dataset.homeFarm = '';
  dialog.setAttribute('aria-label', 'Tend your garden');
  dialog.style.cssText =
    'background:#262219;color:#f1e5c4;border:1px solid #ae9867;padding:1.25rem;max-width:min(26rem,90vw);font:inherit';
  const make = (tag, text = '') => {
    const e = doc.createElement(tag);
    e.textContent = text;
    return e;
  };
  const label = (text, control) => {
    const e = make('label', text + ' ');
    e.style.display = 'block';
    e.append(control);
    return e;
  };
  const option = (name, value) => {
    const o = make('option', name);
    o.value = value;
    return o;
  };
  const beds = make('select'),
    seeds = make('select'),
    line = make('p'),
    status = make('p', 'Reading your garden…');
  status.setAttribute('role', 'status');
  const plant = make('button', 'Plant'),
    harvest = make('button', 'Harvest'),
    close = make('button', 'Close');
  dialog.append(
    make('h2', 'Garden'),
    label('Bed', beds),
    line,
    label('Material from Stores', seeds),
    make('p', `Plant one unit. Harvest ${FARM_YIELD} every ${FARM_GROW_S / 86400} real days.`),
    plant,
    harvest,
    close,
    status,
  );
  for (const e of [plant, harvest, close]) e.style.marginRight = '0.5em';
  doc.body.append(dialog);
  let state = null,
    busy = true,
    serverTime = 0;
  const refresh = () => {
    const b = state?.beds.find((b) => b.id === beds.value);
    const room = !!b?.material || gardenRoom(offset, state?.beds ?? []);
    const seconds = b ? b.ready - state.now - (Date.now() - serverTime) / 1000 : 0;
    line.textContent = b?.material
      ? `${nameOf(b.material)} · ${seconds <= 0 ? 'Ready to harvest' : `Ready in ${Math.ceil(seconds / 3600)} h`}`
      : b
        ? room
          ? 'Plant here to start a small bed.'
          : 'Stand on clear ground away from other beds to plant here.'
        : '';
    plant.disabled = busy || !b || !seeds.value || !room;
    plant.textContent = b?.material ? 'Replant' : 'Plant';
    harvest.disabled = busy || !b?.material || seconds > 0;
  };
  async function read(message = '') {
    const result = await request({ action: 'read' });
    if (!dialog.isConnected) return;
    if (!result?.ok) throw new Error(errors[result?.error] ?? 'Could not read the garden. Close it and try again.');
    state = result.data;
    serverTime = Date.now();
    const before = beds.value,
      beforeSeed = seeds.value;
    beds.replaceChildren(...state.beds.map((b) => option(bedName(b.id), b.id)));
    if ([...beds.options].some((o) => o.value === before)) beds.value = before;
    seeds.replaceChildren(...Object.entries(state.materials).map(([key, n]) => option(`${nameOf(key)} × ${n}`, key)));
    if (Object.hasOwn(state.materials, beforeSeed)) seeds.value = beforeSeed;
    busy = false;
    status.textContent =
      message ||
      (!beds.value
        ? 'There is no clear ground for a bed here.'
        : !seeds.value
          ? 'Deposit a plantable herb, fruit, or mushroom in your Stores to plant.'
          : '');
    refresh();
  }
  function failed(e) {
    busy = true;
    status.textContent = e.message;
    refresh();
  }
  async function act(action) {
    if (busy) return;
    const bed = state.beds.find((b) => b.id === beds.value);
    busy = true;
    refresh();
    const r = await request({
      action,
      slot: bed.id,
      revision: bed.revision,
      ...(action === 'plant' ? { material: seeds.value } : {}),
      ...(action === 'plant' && !bed.material ? { offset } : {}),
    });
    await read(
      r?.ok
        ? action === 'plant'
          ? 'Planted.'
          : `Harvested ${FARM_YIELD} into your Stores.`
        : (errors[r?.error] ?? 'The garden could not be updated.'),
    );
  }
  plant.onclick = () => act('plant').catch(failed);
  harvest.onclick = () => act('harvest').catch(failed);
  beds.onchange = refresh;
  seeds.onchange = refresh;
  close.onclick = () => dialog.close();
  dialog.onkeydown = (e) => e.stopPropagation();
  const timer = setInterval(refresh, 1000);
  dialog.onclose = () => {
    clearInterval(timer);
    dialog.remove();
  };
  refresh();
  dialog.showModal();
  read().catch(failed);
}
