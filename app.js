'use strict';
const REPO = 'meshalyafei/Electrical-Engineering-projects';
const FILE = 'data/projects.json';
const API = `https://api.github.com/repos/${REPO}/contents/${FILE}`;
const DRAFT = 'ee-projects-draft';
const TOKEN = 'ee-projects-token';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const lines = s => s.split('\n').map(x => x.trim()).filter(Boolean);

// saved: the projects as last read from the repository.
// draft: project id -> edited project, or null when deleted. Only these are written on save.
let saved = [];
let draft = {};
let editing = null;
let saving = false;

// Password lock. With a password set, the data file holds only encrypted text (AES-GCM, with a
// key made from the password). The key stays in memory, so each visit asks for the password.
const ROUNDS = 600000;
let lock = null; // { key, salt } while unlocked
let locked = null; // the encrypted file, while waiting for the password

const toB64 = bytes => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = b64 => Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0));

async function makeLock(password, salt = toB64(crypto.getRandomValues(new Uint8Array(16))), iterations = ROUNDS) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(salt), iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { key, salt, iterations };
}
async function seal(data, { key, salt, iterations }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data)));
  return { locked: true, salt, iterations, iv: toB64(iv), data: toB64(new Uint8Array(out)) };
}
async function unseal(box, { key }) {
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.data))));
}
// Reads the projects out of a data file, locked or not.
async function openFile(file) {
  if (!file.locked) return file.projects;
  if (!lock || lock.salt !== file.salt) throw new Error('The password was set or changed on another device. Reload the page and enter it.');
  return (await unseal(file, lock)).projects;
}

const token = () => sessionStorage.getItem(TOKEN) || localStorage.getItem(TOKEN) || '';
const overlay = (base, changes) => [
  ...base.filter(p => changes[p.id] !== null).map(p => changes[p.id] || p),
  ...Object.values(changes).filter(p => p && !base.some(b => b.id === p.id)),
];
const projects = () => overlay(saved, draft);
const find = id => projects().find(p => p.id === id);
const doneCount = p => p.steps.filter(s => s.done).length;
const status = p => !doneCount(p) ? 'Not started' : doneCount(p) === p.steps.length ? 'Done' : 'In progress';
const current = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } };

let writing = Promise.resolve();
function keepDraft() {
  // One write at a time, so that an older draft never lands on top of a newer one.
  writing = writing.then(async () => {
    localStorage.setItem(DRAFT, JSON.stringify(lock && Object.keys(draft).length ? await seal(draft, lock) : draft));
  }).catch(() => { /* storage is off: the draft lasts until the page closes */ });
  drawSavebar();
}
// Returns false when a draft exists but the password does not open it.
async function readDraft() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(DRAFT)) || {}; } catch { /* no usable draft */ }
  if (!stored.locked) { draft = stored; if (lock) keepDraft(); return true; }
  draft = {};
  if (!lock) return false;
  try { draft = await unseal(stored, lock); return true; } catch { return false; }
}
function change(id, fn) {
  const copy = structuredClone(find(id));
  fn(copy);
  draft[id] = copy;
  keepDraft();
  drawOverview();
}

async function github(method, body) {
  const res = await fetch(method === 'GET' ? `${API}?ref=main` : API, {
    method, cache: 'no-store', body: body && JSON.stringify(body),
    headers: { Authorization: `Bearer ${token()}`, Accept: 'application/vnd.github+json' },
  });
  if (res.ok) return res.json();
  const why = { 401: 'GitHub did not accept the token. It may be wrong or expired.', 403: 'The token cannot do this. Set Contents to Read and write.', 404: 'The token cannot see this repository. Select it under repository access.' };
  throw Object.assign(new Error(why[res.status] || `GitHub answered with error ${res.status}.`), { status: res.status });
}
const decode = b64 => JSON.parse(new TextDecoder().decode(fromB64(b64)));
const encode = data => toB64(new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n'));

async function show(file, problem = '') {
  if (file.locked && lock?.salt !== file.salt) {
    locked = file;
    lock = null;
    document.body.classList.add('locked');
    $('summary').textContent = 'This page is locked.';
    $('password').focus();
    return;
  }
  saved = await openFile(file);
  const draftOk = await readDraft();
  drawAll();
  if (problem) $('summary').textContent = `${problem} Showing the published copy.`;
  else if (!draftOk) $('summary').textContent = 'Some unsaved changes in this browser were locked with an older password and cannot be opened.';
}

async function load() {
  let problem = '';
  if (token()) {
    try { return await show(decode((await github('GET')).content)); }
    catch (e) { problem = e.message; }
  }
  try {
    const res = await fetch(FILE, { cache: 'no-store' });
    if (!res.ok) throw 0;
    await show(await res.json(), problem);
  } catch {
    $('summary').textContent = problem || 'The projects could not be loaded. Check your connection and reload the page.';
  }
}

$('unlock').addEventListener('submit', async e => {
  e.preventDefault();
  $('unlockbtn').disabled = true;
  $('unlockmsg').textContent = '';
  try {
    const attempt = await makeLock($('password').value, locked.salt, locked.iterations);
    await unseal(locked, attempt);
    lock = attempt;
    $('password').value = '';
    document.body.classList.remove('locked');
    await show(locked);
    locked = null;
  } catch {
    $('unlockmsg').textContent = 'That password is not right. Try again.';
    $('password').select();
  }
  $('unlockbtn').disabled = false;
});

async function save() {
  if (!token()) return openGithub();
  if (saving) return;
  saving = true;
  drawSavebar('Saving…');
  const sent = structuredClone(draft);
  let message = '';
  try {
    for (let attempt = 1; ; attempt++) {
      const file = await github('GET');
      const stored = decode(file.content);
      const next = overlay(await openFile(stored), sent);
      const names = Object.entries(sent).map(([id, p]) => p ? p.title : id);
      // Commit messages are public, so a locked file never names a project in one.
      const message = stored.locked ? 'Update projects' : `Update ${names.length === 1 ? names[0] : `${names.length} projects`}`;
      const content = stored.locked ? await seal({ projects: next }, lock) : { projects: next };
      try {
        await github('PUT', { message, content: encode(content), sha: file.sha, branch: 'main' });
        saved = next;
        break;
      } catch (e) { if (e.status !== 409 || attempt === 3) throw e; }
    }
    // Keep anything the person changed while the save was running.
    for (const id of Object.keys(sent)) if (JSON.stringify(draft[id]) === JSON.stringify(sent[id])) delete draft[id];
  } catch (e) {
    message = `Not saved. ${e instanceof TypeError ? 'GitHub could not be reached.' : e.message} Your changes are still here.`;
  }
  saving = false;
  keepDraft();
  if (message) drawSavebar(message);
  drawOverview();
}

function drawSavebar(message) {
  const n = Object.keys(draft).length;
  $('savebar').hidden = !n;
  $('savemsg').textContent = message || `${n} project${n === 1 ? ' has' : 's have'} changes kept only in this browser.`;
  $('save').disabled = $('discard').disabled = saving;
  $('setpass').textContent = lock ? 'Change password' : 'Set password';
  $('lock').hidden = !lock;
  $('connect').textContent = token() ? 'GitHub connected' : 'Connect GitHub';
}

const trace = p => `<span class="trace" role="img" aria-label="${doneCount(p)} of ${p.steps.length} steps done">${p.steps.map((s, i) => `${i ? `<s class="${s.done && p.steps[i - 1].done ? 'on' : ''}"></s>` : ''}<i class="${s.done ? 'on' : ''}"></i>`).join('')}</span>`;

function drawOverview() {
  const all = projects();
  const count = s => all.filter(p => status(p) === s).length;
  $('summary').textContent = `${all.length} projects: ${count('Done')} done, ${count('In progress')} in progress, ${count('Not started')} to start.`;
  drawBoard(all);

  const areas = [...new Set(all.map(p => p.area))].sort();
  const chosen = $('farea').value;
  $('farea').innerHTML = `<option value="">Any area</option>${areas.map(a => `<option>${esc(a)}</option>`).join('')}`;
  $('farea').value = areas.includes(chosen) ? chosen : '';
  $('areas').innerHTML = areas.map(a => `<option value="${esc(a)}">`).join('');

  const q = $('q').value.trim().toLowerCase();
  const shown = all.filter(p =>
    (!$('fstatus').value || status(p) === $('fstatus').value) &&
    (!$('farea').value || p.area === $('farea').value) &&
    (!$('flevel').value || p.level === $('flevel').value) &&
    [p.title, p.area, p.why, ...p.parts].join(' ').toLowerCase().includes(q));
  $('rows').innerHTML = shown.map(p => {
    const next = p.steps.find(s => !s.done);
    const measured = p.results.filter(r => r.value).length;
    return `<li><a href="#${encodeURIComponent(p.id)}" ${p.id === current() ? 'aria-current="true"' : ''}><b>${esc(p.title)}</b><span class="meta">${esc(p.area)}, ${esc(p.level.toLowerCase())}${measured ? `, ${measured} of ${p.results.length} results in` : ''}</span>${trace(p)}<span class="meta">${next ? `Next: ${esc(next.text)}` : 'All steps done'}</span></a></li>`;
  }).join('') || '<li class="empty">No project matches. Clear the search or filters.</li>';
}

// One copper trace per project, from the left edge to a pad. Its length is the project's progress.
function drawBoard(all) {
  const w = $('board').clientWidth, h = $('board').clientHeight;
  if (!w || !all.length) { $('board').innerHTML = ''; return; }
  const gap = (h - 20) / Math.max(1, all.length - 1);
  $('board').innerHTML = `<svg viewBox="0 0 ${w} ${h}">${all.map((p, i) => {
    const y = 10 + i * gap, end = w - 14 - (i % 3) * 26;
    const x = end * (p.steps.length ? doneCount(p) / p.steps.length : 0);
    const path = to => `M0 ${y}H${to}`;
    return `<path d="${path(end)}" stroke="#fff" stroke-opacity=".22" stroke-width="2"/><circle cx="${end}" cy="${y}" r="4" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="2"/>${doneCount(p) ? `<path d="${path(x)}" stroke="#f0a35e" stroke-width="3"/><circle cx="${x}" cy="${y}" r="4.5" fill="#f0a35e"/>` : ''}`;
  }).join('')}</svg>`;
}

function drawDetail() {
  const p = find(current());
  document.body.classList.toggle('open', !!p);
  if (!p) {
    $('detail').innerHTML = '<p class="empty">Choose a project to see its steps, parts and results.</p>';
    return;
  }
  $('detail').innerHTML = `
    <button id="back" class="plain">Back to projects</button>
    <h2>${esc(p.title)}</h2>
    <p class="facts">${[p.area, p.level, p.hours, p.cost && `about ${p.cost}`].filter(Boolean).map(esc).join(' · ').replace('about Free', 'Free')}</p>
    <p>${esc(p.why)}</p>
    ${p.safety ? `<p class="safety"><b>Safety.</b> ${esc(p.safety)}</p>` : ''}
    <h3>Progress</h3>
    ${p.steps.map((s, i) => `<label class="step"><input type="checkbox" id="step-${i}" data-step="${i}" ${s.done ? 'checked' : ''}><span>${esc(s.text)}</span></label>`).join('')}
    <h3>Results</h3>
    ${p.results.map((r, i) => `<div class="result"><label for="res-${i}" style="margin:0">${esc(r.name)}<small>Target: ${esc(r.target || 'none set')}</small></label><input id="res-${i}" data-res="${i}" value="${esc(r.value)}" placeholder="Measured"></div>`).join('') || '<p class="meta">Edit the project to add results to measure.</p>'}
    <h3><label for="notes" style="all:unset">Notes</label></h3>
    <textarea id="notes" rows="5" placeholder="What worked, what failed, what you would change">${esc(p.notes)}</textarea>
    <h3>Links</h3>
    <ul class="links">${p.links.map((l, i) => `<li><a href="${esc(/^https:\/\//i.test(l) ? l : '#')}" target="_blank" rel="noopener">${esc(l)}</a> <button class="plain" data-unlink="${i}">Remove</button></li>`).join('')}</ul>
    <form class="addlink"><input id="newlink" type="url" pattern="https://.*" title="A link that starts with https://" required placeholder="https:// photo, code or report" aria-label="New link"><button>Add link</button></form>
    <h3>Parts</h3>
    <ul>${p.parts.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    <div class="actions end"><button id="edit">Edit project</button><button id="remove" class="plain danger">Delete project</button></div>`;
}
function drawAll() { drawOverview(); drawDetail(); drawSavebar(); }

$('detail').addEventListener('input', e => {
  const id = current(), { step, res } = e.target.dataset;
  if (step !== undefined) change(id, p => { p.steps[step].done = e.target.checked; });
  else if (res !== undefined) change(id, p => { p.results[res].value = e.target.value; });
  else if (e.target.id === 'notes') change(id, p => { p.notes = e.target.value; });
});
$('detail').addEventListener('submit', e => {
  e.preventDefault();
  change(current(), p => p.links.push($('newlink').value.trim()));
  drawDetail();
});
$('detail').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.unlink !== undefined) { change(current(), p => p.links.splice(b.dataset.unlink, 1)); drawDetail(); }
  if (b.id === 'back') location.hash = '';
  if (b.id === 'edit') openEditor(find(current()));
  if (b.id === 'remove') {
    // First press arms the button, second press deletes.
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Press again to delete'; return; }
    const id = current();
    if (saved.some(p => p.id === id)) draft[id] = null; else delete draft[id];
    keepDraft();
    location.hash = '';
    drawAll();
  }
});

function openEditor(p) {
  editing = p ? p.id : null;
  $('etitle').textContent = p ? 'Edit project' : 'Add project';
  for (const k of ['title', 'area', 'hours', 'cost', 'why', 'safety']) $(`e-${k}`).value = p ? p[k] || '' : '';
  $('e-level').value = p ? p.level : 'Starter';
  $('e-steps').value = p ? p.steps.map(s => s.text).join('\n') : '';
  $('e-parts').value = p ? p.parts.join('\n') : '';
  $('e-results').value = p ? p.results.map(r => `${r.name} | ${r.target}`).join('\n') : '';
  $('editor').showModal();
}
$('eform').addEventListener('submit', e => {
  e.preventDefault();
  const old = editing ? find(editing) : { steps: [], results: [], notes: '', links: [] };
  const p = { ...structuredClone(old) };
  for (const k of ['title', 'area', 'level', 'hours', 'cost', 'why', 'safety']) p[k] = $(`e-${k}`).value.trim();
  p.steps = lines($('e-steps').value).map(text => ({ text, done: !!old.steps.find(s => s.text === text)?.done }));
  p.parts = lines($('e-parts').value);
  p.results = lines($('e-results').value).map(l => {
    const [name, ...target] = l.split('|').map(x => x.trim());
    return { name, target: target.join(' | '), value: old.results.find(r => r.name === name)?.value || '' };
  });
  if (!p.title || !p.area || !p.steps.length) return;
  if (!editing) p.id = `${p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'}-${Date.now().toString(36)}`;
  draft[p.id] = p;
  keepDraft();
  $('editor').close();
  location.hash = encodeURIComponent(p.id);
  drawAll();
});

let thenPassword = false;
function openGithub(forPassword = false) {
  thenPassword = forPassword;
  $('passfirst').hidden = !forPassword;
  $('reponame').textContent = REPO;
  $('gerror').textContent = '';
  $('token').value = '';
  $('gforget').hidden = !token();
  $('github').showModal();
}
function forget() { sessionStorage.removeItem(TOKEN); localStorage.removeItem(TOKEN); }
$('gform').addEventListener('submit', async e => {
  e.preventDefault();
  const before = [sessionStorage.getItem(TOKEN), localStorage.getItem(TOKEN)];
  forget();
  ($('remember').checked ? localStorage : sessionStorage).setItem(TOKEN, $('token').value.trim());
  try {
    const file = decode((await github('GET')).content);
    $('github').close();
    await show(file);
    if (thenPassword && !document.body.classList.contains('locked')) openPassword();
  } catch (err) {
    forget();
    if (before[0]) sessionStorage.setItem(TOKEN, before[0]);
    if (before[1]) localStorage.setItem(TOKEN, before[1]);
    $('gerror').textContent = err instanceof TypeError ? 'GitHub could not be reached.' : err.message;
  }
});

function openPassword() {
  $('ptitle').textContent = lock ? 'Change password' : 'Set password';
  $('pass1').value = $('pass2').value = $('perror').textContent = '';
  $('premove').hidden = !lock;
  $('passdialog').showModal();
}
// Rewrites the data file with a new password, or as plain text when password is null.
async function setPassword(password) {
  const buttons = $('pform').querySelectorAll('button');
  buttons.forEach(b => { b.disabled = true; });
  $('perror').textContent = '';
  try {
    const next = password === null ? null : await makeLock(password);
    const file = await github('GET');
    const list = await openFile(decode(file.content));
    const content = next ? await seal({ projects: list }, next) : { projects: list };
    await github('PUT', { message: next ? 'Lock the project data' : 'Unlock the project data', content: encode(content), sha: file.sha, branch: 'main' });
    lock = next;
    saved = list;
    keepDraft();
    $('passdialog').close();
    drawAll();
  } catch (err) {
    $('perror').textContent = `Nothing was changed. ${err instanceof TypeError ? 'GitHub could not be reached.' : err.message}`;
  }
  buttons.forEach(b => { b.disabled = false; });
}

$('add').addEventListener('click', () => openEditor(null));
$('connect').addEventListener('click', () => openGithub());
$('setpass').addEventListener('click', () => token() ? openPassword() : openGithub(true));
$('lock').addEventListener('click', async () => { await writing; location.reload(); });
$('pcancel').addEventListener('click', () => $('passdialog').close());
$('premove').addEventListener('click', () => setPassword(null));
$('pform').addEventListener('submit', e => {
  e.preventDefault();
  if ($('pass1').value !== $('pass2').value) { $('perror').textContent = 'The two passwords are different.'; return; }
  setPassword($('pass1').value);
});
$('save').addEventListener('click', save);
$('discard').addEventListener('click', e => {
  if (!e.target.dataset.sure) {
    e.target.dataset.sure = 1; e.target.textContent = 'Press again to discard';
    setTimeout(() => { delete e.target.dataset.sure; e.target.textContent = 'Discard changes'; }, 4000);
    return;
  }
  draft = {}; keepDraft(); drawAll();
});
$('ecancel').addEventListener('click', () => $('editor').close());
$('gcancel').addEventListener('click', () => $('github').close());
$('gforget').addEventListener('click', () => { forget(); $('github').close(); drawSavebar(); });
for (const id of ['q', 'fstatus', 'farea', 'flevel']) $(id).addEventListener('input', drawOverview);
addEventListener('hashchange', () => { drawOverview(); drawDetail(); scrollTo(0, 0); });
new ResizeObserver(() => drawBoard(projects())).observe($('board'));
load();
