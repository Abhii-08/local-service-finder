import {CATEGORIES, LOCALITIES} from './data.js?v=2';
import {inSlot, validateEnquiry} from './validate.js?v=2';
import {mountBookingSlots, bookingPicker, bookingDetails, contactActions} from './booking.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = '') => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const fmt = value => new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',maximumFractionDigits:0}).format(value);
const brandMarkup = '<img src="/assets/mark.svg" alt="" width="39" height="39"><span>Local Service <span>Finder</span></span>';
let customer;
let testPhone = '';
let authMode = 'login';

function visitProviderId() {
  const id = new URLSearchParams(location.search).get('visit');
  return /^p(?:\d+|-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id ?? '') ? id : '';
}

function visitPath(path, id) {
  return id ? path + '?visit=' + encodeURIComponent(id) : path;
}

async function loadCustomer() {
  try {
    customer = (await api('/auth/customer/session')).account;
  } catch (error) {
    // The separate owner-hosted app uses its platform sign-in gate.
    if (error.status !== 404) throw error;
    customer = undefined;
  }
  const link = $('#customer-link');
  if (link) {
    link.hidden = customer === undefined;
    if (customer) {
      const name = customer.name.trim();
      const letter = Array.from(name)[0]?.toLocaleUpperCase() ?? '';
      link.innerHTML = `<span class="account-avatar" aria-hidden="true">${esc(letter)}</span><span class="account-name">${esc(name)}</span>`;
      link.title = name;
    } else {
      link.textContent = 'Customer login';
      link.removeAttribute('title');
    }
  }
  return customer;
}

async function beginVisit(provider) {
  const account = await loadCustomer();
  if (account === null) {
    location.assign(visitPath('/login',provider.id));
    return;
  }
  requestForm(provider);
}

async function resumeVisit() {
  const id = visitProviderId();
  if (!id) return;
  const provider = allProviders.find(item => item.id === id);
  if (!provider) {
    history.replaceState(null,'','/#directory');
    browse();
    toast('That provider is no longer available. Choose another provider.');
    return;
  }
  setFilters(provider.category,provider.locality);
  await beginVisit(provider);
  if (dialog.open) {
    history.replaceState(null,'','/#directory');
    activeTrigger = $(`[data-action="profile"][data-id="${id}"]`);
  }
}

function renderAuth(role, message = '') {
  const admin = role === 'admin';
  const registration = !admin && authMode === 'register';
  const account = !admin && customer;
  const booking = !admin && visitProviderId();
  const customerIntro = booking
    ? 'Sign in or create an account to return to your selected provider’s booking form.'
    : 'Sign in to reuse your name and mobile number when requesting a visit.';
  const title = admin ? 'Admin sign in' : account ? 'My account' : registration ? 'Create an account' : 'Customer sign in';
  const app = $('#app');
  document.title = title + ' | Local Service Finder';
  app.innerHTML = `<main class="auth-page" id="main"><a class="brand" href="/" aria-label="Local Service Finder home">${brandMarkup}</a>
    <section class="auth-panel" aria-labelledby="auth-title"><p class="eyebrow">${admin ? 'ADMIN PANEL' : 'CUSTOMER ACCOUNT'}</p><h1 id="auth-title">${title}</h1>
    ${account ? `<p class="subtle">Signed in as <strong>${esc(account.name)}</strong>.</p><div class="auth-footer"><a class="button primary" href="/">Browse services</a><button class="button outline" id="auth-signout" type="button">Sign out</button></div>`
      : `<p class="subtle">${admin ? 'Use the admin password from your local server terminal or the first-run password file.' : registration && !booking ? 'Use test details for your local account.' : customerIntro}</p>
      <form class="stack" id="auth-form">
      ${registration ? '<label>Full name<input name="name" autocomplete="name" required minlength="2" maxlength="60"></label>' : ''}
      ${admin ? '' : '<label>Mobile number<input name="phone" type="tel" autocomplete="username" required maxlength="17"></label>'}
      <label>Password<input name="password" type="password" autocomplete="${registration ? 'new-password' : 'current-password'}" required maxlength="128"${registration ? ' minlength="8"' : ''}></label>
      <div><button class="button primary" type="submit">${registration ? 'Create account' : 'Sign in'}</button></div>
      </form>`}
    <p id="auth-error" class="inline-error" role="alert">${esc(message)}</p>
    <div class="auth-footer"><a href="/">Back to website</a>${admin || account ? '' : `<button class="text-button" id="auth-switch" type="button">${registration ? 'Already registered? Sign in' : 'New here? Create an account'}</button>`}</div></section></main>`;
  const error = $('#auth-error');
  $('#auth-switch')?.addEventListener('click', () => {
    authMode = registration ? 'login' : 'register';
    renderAuth('customer');
  });
  $('#auth-signout')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api('/auth/customer/logout','POST',{});
      customer = null;
      authMode = 'login';
      renderAuth('customer');
    } catch (failure) { error.textContent = failure.message; }
    finally { button.disabled = false; }
  });
  $('#auth-form')?.addEventListener('submit',async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type=submit]',form);
    const values = Object.fromEntries(new FormData(form));
    button.disabled = true;
    error.textContent = '';
    try {
      const action = registration ? 'register' : 'login';
      await api('/auth/' + role + '/' + action,'POST',values);
      location.replace(admin ? '/admin' : visitPath('/',booking));
    } catch (failure) { error.textContent = failure.message; }
    finally { button.disabled = false; }
  });
}

const dateFmt = new Intl.DateTimeFormat('en-IN', {dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
const initials = name => name.split(' ').map(word => word[0]).slice(0,2).join('');
const icons = {
  pin:'<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  search:'<circle cx="10.7" cy="10.7" r="6.2"/><path d="m15.1 15.1 4.8 4.8"/>',
  tool:'<path d="M14.7 6.3a4.7 4.7 0 0 0-6.2 5.4l-5 5a2.1 2.1 0 0 0 3 3l5-5a4.7 4.7 0 0 0 5.8-6l-2.7 2.7-2.1-.5-.5-2.1z"/>',
  wrench:'<path d="M14.7 6.3a4.7 4.7 0 0 0-6.2 5.4l-5 5a2.1 2.1 0 0 0 3 3l5-5a4.7 4.7 0 0 0 5.8-6l-2.7 2.7-2.1-.5-.5-2.1z"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',
  zap:'<path d="m13 2-9 12h7l-1 8 10-12h-7z"/>',
  droplets:'<path d="M12 3c-4 5-7 8-7 12a7 7 0 0 0 14 0c0-4-3-7-7-12Z"/><path d="M8 15a4 4 0 0 0 4 4"/>',
  'graduation-cap':'<path d="m2 9 10-5 10 5-10 5zm4 2v5c3 3 9 3 12 0v-5m4-2v6"/>',
  bookmark:'<path d="M6 4h12v16l-6-4-6 4z"/>',
  star:'<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  sliders:'<path d="M4 7h6m4 0h6M4 17h10m4 0h2"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  layout:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18m-11 0v10"/>',
  clipboard:'<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 3h6v4H9zM9 12h6m-6 4h6"/>',
  users:'<circle cx="9" cy="8" r="3"/><path d="M3 19v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m2-14a3 3 0 0 1 0 6m4 8v-2a4 4 0 0 0-3-3.9"/>',
  home:'<path d="m3 10 9-7 9 7m-16-2v12h14V8m-9 12v-6h4v6"/>',
  refresh:'<path d="M20 11a8 8 0 1 0-2 6m2-11v5h-5"/>',
  plus:'<path d="M5 12h14m-7-7v14"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
};
const icon = name => `<span data-icon="${name}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg></span>`;
function setupIcons(root) {
  $$('[data-icon]', root).forEach(el => {
    const template = document.createElement('template');
    template.innerHTML = icon(el.dataset.icon);
    el.replaceChildren(...template.content.firstElementChild.childNodes);
  });
}

const categories = Object.fromEntries(CATEGORIES.map(category => [category.id,category]));
const categoryPhotos = {electrician:'electrical',plumber:'plumbing',repair:'repair',tutor:'tutor'};
const categoryNames = {electrician:'Electrical',plumber:'Plumbing',repair:'Appliance repair',tutor:'Home tutoring'};
const categoryNotes = {
  electrician:'Wiring, switches and fittings',
  plumber:'Leaks, drains and fixtures',
  repair:'AC, fridge and washer repairs',
  tutor:'School and exam support',
};
const order = ['electrician','plumber','repair','tutor'];
const statusNames = {pending:'Pending',contacted:'Contacted',confirmed:'Confirmed',completed:'Completed',cancelled:'Cancelled'};
const options = (items, first = '') => [
  ...(first ? [`<option value="">${first}</option>`] : []),
  ...items.map(([value,label]) => `<option value="${esc(value)}">${esc(label)}</option>`),
].join('');
const categoryOptions = options(order.map(id => [id,categoryNames[id]]),'All services');
const localityOptions = options(LOCALITIES.map(name => [name,name]),'All localities');
const statusBadge = status => `<span class="status ${esc(status)}">${statusNames[status] || 'Unknown'}</span>`;
const dialog = $('#dialog');
let toastTimeout;
let activeTrigger;
let allProviders = [];
let directoryFailed = false;
let directoryLoading = true;
let savedOnly = false;
const savedPreference = loadPreference('lsf-saved', []);
const saved = new Set(Array.isArray(savedPreference) ? savedPreference : []);
let locality = loadPreference('lsf-locality', '');
if (!LOCALITIES.includes(locality)) locality = '';

function loadPreference(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function savePreference(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Preferences remain available for this visit. */ }
}

async function api(path, method = 'GET', body = undefined) {
  let response;
  try {
    response = await fetch('/api' + path, {method, headers:body ? {'Content-Type':'application/json'} : {}, body:body ? JSON.stringify(body) : undefined});
  } catch {
    throw new Error('The connection was interrupted. Try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.error || 'The site could not complete that action. Try again.');
    error.fields = data?.fields || {};
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message) {
  const element = $('#toast');
  clearTimeout(toastTimeout);
  element.textContent = message;
  toastTimeout = setTimeout(() => { element.textContent = ''; }, 3800);
}

function showDialog(title, content) {
  const alreadyOpen = dialog.open;
  if (!alreadyOpen) activeTrigger = document.activeElement;
  $('#dialog-content').innerHTML = `<div class="dialog-top"><h2 id="dialog-title" tabindex="-1">${esc(title)}</h2><button class="icon-button" type="button" data-action="close" aria-label="Close dialog">${icon('close')}</button></div>${content}`;
  if (!alreadyOpen) dialog.showModal();
  $('#dialog-title').focus({preventScroll:true});
  dialog.scrollTop = 0;
}

dialog.addEventListener('close', () => {
  if (activeTrigger?.isConnected) activeTrigger.focus({preventScroll:true});
});
let backdropDown = false;
dialog.addEventListener('pointerdown', event => { backdropDown = event.target === dialog; });
dialog.addEventListener('click', event => { if (event.target === dialog && backdropDown) dialog.close(); backdropDown = false; });

function setNav(open, admin = false) {
  const button = $(admin ? '.admin-menu' : '.menu-button');
  const target = $(admin ? '#admin-nav' : '#site-nav');
  if (!button || !target) return;
  target.classList.toggle('nav-open',open);
  button.setAttribute('aria-expanded',String(open));
  button.setAttribute('aria-label',`${open ? 'Close' : 'Open'} ${admin ? 'admin ' : ''}menu`);
}

function writeLocation() {
  const current = locality || 'Greater Noida, UP';
  $('#header-location').textContent = current;
  $('.location-button').setAttribute('aria-label', 'Change locality (' + current + ')');
  $('#hero-locality').value = locality;
}

function browse() {
  $('#directory').scrollIntoView({block:'start'});
  $('#directory h2').setAttribute('tabindex','-1');
  $('#directory h2').focus({preventScroll:true});
}

function setFilters(category, area) {
  const elements = $('#filters').elements;
  elements.category.value = category;
  elements.locality.value = area;
  elements.query.value = '';
  elements.open.checked = false;
  savedOnly = false;
  renderProviders();
  browse();
}

function empty(title, information, action = '') {
  return `<div class="empty"><h3>${title}</h3><p>${information}</p>${action}</div>`;
}

function providerCard(provider, now) {
  const open = inSlot(provider.slot, now);
  const pressed = saved.has(provider.id);
  return `<article class="provider-card">
    <div class="provider-top"><span class="avatar ${provider.category}" aria-hidden="true">${esc(initials(provider.name))}</span><div class="name-block"><h3>${esc(provider.name)}</h3><small>${categoryNames[provider.category]}</small></div>
    <button type="button" class="icon-button" data-action="save" data-id="${provider.id}" aria-pressed="${pressed}" aria-label="Save ${esc(provider.name)}">${icon('bookmark')}</button></div>
    <p class="provider-specialty">${esc(provider.title)}</p>
    <div class="provider-meta"><span>${icon('star')} ${provider.reviews ? provider.rating.toFixed(1) + ' (' + provider.reviews + ')' : 'No reviews yet'}</span><span>${icon('pin')} ${esc(provider.locality)}</span><span class="${open ? 'open' : ''}">${icon('clock')} ${open ? 'Open now' : 'Closed now'}</span></div>
    <div class="provider-bottom"><span class="price">${fmt(provider.price)} <small>/ ${esc(provider.unit)}</small></span><button class="button outline" data-action="profile" data-id="${provider.id}">View profile</button></div>
  </article>`;
}

function renderProviders() {
  const form = $('#filters');
  const {query,category,locality:area,sort,open} = form.elements;
  const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const now = new Date();
  const providers = allProviders.filter(provider => {
    const text = [provider.name,provider.title,provider.description,provider.locality,categoryNames[provider.category],categories[provider.category].label,...provider.services.map(service => service.name)].join(' ').toLowerCase();
    return (!category.value || category.value === provider.category) &&
      (!area.value || area.value === provider.locality) &&
      (!open.checked || inSlot(provider.slot, now)) &&
      (!savedOnly || saved.has(provider.id)) &&
      terms.every(term => text.includes(term));
  });
  const rank = (a,b) => b.rating - a.rating || b.reviews - a.reviews || a.name.localeCompare(b.name);
  providers.sort((a,b) => sort.value === 'price' ? a.price - b.price || rank(a,b) : sort.value === 'experience' ? b.experience - a.experience || rank(a,b) : rank(a,b));
  $('#saved-count').textContent = saved.size;
  $('#saved-filter').setAttribute('aria-pressed',String(savedOnly));
  $('#result-count').textContent = directoryLoading ? 'Loading providers…' : directoryFailed ? 'Directory unavailable' : `${providers.length} ${providers.length === 1 ? 'provider' : 'providers'} found`;
  $('#providers').innerHTML = directoryLoading ? '' : directoryFailed
    ? empty('The directory could not load','Check your connection and try again.','<button class="button outline" data-action="retry">Try again</button>')
    : providers.length ? providers.map(provider => providerCard(provider,now)).join('')
    : empty(savedOnly ? 'No saved providers match' : 'No matching providers','Try another locality, service or search term.','<button class="button outline" data-action="reset">Clear filters</button>');
}

async function loadDirectory() {
  directoryLoading = true;
  directoryFailed = false;
  renderProviders();
  try { allProviders = (await api('/providers')).providers; }
  catch { directoryFailed = true; }
  finally { directoryLoading = false; renderProviders(); }
  if (!directoryFailed) {
    try { await resumeVisit(); }
    catch (error) { toast(error.message); }
  }
}

function startHome() {
  $('#hero-category').innerHTML = categoryOptions;
  $('#hero-locality').innerHTML = localityOptions;
  $('#filters').elements.category.innerHTML = categoryOptions;
  $('#filters').elements.locality.innerHTML = localityOptions;
  writeLocation();
  $('#filters').elements.locality.value = locality;
  $('#categories').innerHTML = order.map(id => `<button type="button" class="category" data-category="${id}">
    <img src="/assets/${categoryPhotos[id]}.webp" alt="" loading="lazy" width="420" height="210">
    <span class="category-info"><span class="tile-icon">${icon(categories[id].icon)}</span><span><strong>${categoryNames[id]}</strong><small>${categoryNotes[id]}</small></span></span></button>`).join('');
  $('#hero-search').addEventListener('submit', event => {
    event.preventDefault();
    setFilters($('#hero-category').value,$('#hero-locality').value);
  });
  $('#filters').addEventListener('input',renderProviders);
  $('#filters').addEventListener('submit',event => {event.preventDefault(); renderProviders();});
  $('#saved-filter').addEventListener('click',() => {savedOnly = !savedOnly; renderProviders();});
  $('#site-nav').addEventListener('click', event => { if (event.target.closest('a')) setNav(false); });
  loadDirectory();
}

function openLocation() {
  showDialog('Choose your locality',`<p class="dialog-lead">Search across Greater Noida or narrow the directory to your neighbourhood.</p>
    <form class="stack" id="location-form"><label>Neighbourhood<select name="locality">${localityOptions}</select></label><div><button class="button primary" type="submit">Apply locality</button></div></form>`);
  const form = $('#location-form');
  form.elements.locality.value = locality;
  form.addEventListener('submit',event => {
    event.preventDefault();
    locality = form.elements.locality.value;
    savePreference('lsf-locality',locality);
    writeLocation();
    $('#filters').elements.locality.value = locality;
    renderProviders();
    dialog.close();
  });
}

function providerProfile(provider) {
  showDialog(provider.name,`<p class="dialog-lead">${categoryNames[provider.category]} · ${esc(provider.title)}</p>
    <div class="detail-row"><span class="rating">${icon('star')} ${provider.reviews ? provider.rating.toFixed(1) + ' (' + provider.reviews + ' sample reviews)' : 'No reviews yet'}</span><span>${icon('pin')} ${esc(provider.locality)}</span><span>${icon('clock')} ${provider.experience} years’ experience</span></div>
    <p>${esc(provider.description)}</p><p class="subtle"><strong>Hours (IST)</strong> · ${esc(provider.availability)}${provider.languages.length ? `<br><strong>Languages</strong> · ${esc(provider.languages.join(', '))}` : ''}</p>
    <h3 class="detail-heading">Indicative starting prices</h3><ul class="detail-list">${provider.services.map(service => `<li>${esc(service.name)} <strong>${fmt(service.price)}</strong></li>`).join('')}</ul>
    <div class="dialog-actions"><button class="button primary" data-action="request" data-id="${provider.id}">${icon('calendar')} Request a visit</button></div>
    ${contactActions(provider,testPhone,esc)}`);
}

function requestForm(provider) {
  showDialog('Request a visit',`<p class="dialog-lead">Choose a preferred time with ${esc(provider.name)}. Use test details. Saving puts the request in your local admin queue.</p>
    <form id="request-form" class="stack" novalidate>
      ${bookingPicker}
      ${bookingDetails({...customer,locality:locality || provider.locality},esc)}
      <p class="inline-error" id="request-error" role="alert"></p>
      <div><button class="button primary" type="submit">Submit request</button></div>
    </form>`);
  const form = $('#request-form');
  const mainError = $('#request-error');
  const slotError = $('#error-when',form);
  let selected = '';
  mountBookingSlots(form,provider.slot,time => { selected = time; slotError.textContent = ''; });
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    values.consent = form.elements.consent.checked;
    values.providerId = provider.id;
    values.when = selected;
    slotError.textContent = '';
    for (const node of $$('[data-error-for]',form)) {
      node.textContent = '';
      form.elements[node.dataset.errorFor].removeAttribute('aria-invalid');
    }
    mainError.textContent = '';
    const showFields = fields => {
      if (fields.when) slotError.textContent = fields.when;
      if (fields.providerId) mainError.textContent = fields.providerId;
      for (const [key,message] of Object.entries(fields)) {
        const target = $('[data-error-for="'+key+'"]',form);
        if (!target) continue;
        target.textContent = message;
        form.elements[key].setAttribute('aria-invalid','true');
      }
      const invalid = $('[aria-invalid=true]',form) || (fields.when && $('[data-booking-times] button',form));
      invalid?.focus();
    };
    const issues = validateEnquiry(values,allProviders);
    if (Object.keys(issues).length) { showFields(issues); return; }
    const submit = $('button[type=submit]',form);
    submit.disabled = true;
    submit.textContent = 'Saving…';
    try {
      const {ref} = await api('/requests','POST',values);
      if (!dialog.open || !form.isConnected) {
        toast('Request saved. Reference ' + ref);
        return;
      }
      showDialog('Request saved',`<div class="confirmation"><strong id="new-ref">${esc(ref)}</strong><p>Keep this reference number to check the status of your request.</p></div>
        <div class="dialog-actions"><button class="button primary" data-action="track" data-ref="${esc(ref)}">Track this request</button><button class="button outline" data-action="copy" data-ref="${esc(ref)}">${icon('copy')} Copy reference</button></div><p class="local-toast" role="status"></p>
        ${contactActions(provider,testPhone,esc,{ref,time:dateFmt.format(new Date(selected)) + ' IST'})}`);
    } catch (error) {
      if (error.status === 401) {
        location.assign(visitPath('/login',provider.id));
        return;
      }
      mainError.textContent = error.message;
      showFields(error.fields || {});
    } finally {
      submit.disabled = false;
      submit.textContent = 'Submit request';
    }
  });
}

function trackRequest(ref = '') {
  showDialog('Track a request',`<p class="dialog-lead">Enter the reference number you received after submitting your request.</p>
    <form id="track-form" class="stack"><label>Request reference<input name="reference" value="${esc(ref)}" placeholder="LSF-…" maxlength="24" required autocapitalize="characters"></label>
    <div><button class="button primary" type="submit">Check status</button></div><p class="inline-error" role="alert"></p><div id="track-result" aria-live="polite"></div></form>`);
  const form = $('#track-form');
  const lookup = async event => {
    event?.preventDefault();
    const reference = form.elements.reference.value.trim().toUpperCase();
    const message = $('.inline-error',form);
    const result = $('#track-result',form);
    result.replaceChildren();
    message.textContent = '';
    if (!/^LSF-[A-F0-9]{20}$/.test(reference)) {
      message.textContent = 'Enter a complete reference number beginning with LSF-.';
      form.elements.reference.focus();
      return;
    }
    const submit = $('button[type=submit]',form);
    submit.disabled = true;
    submit.textContent = 'Checking…';
    try {
      const {request} = await api('/requests/' + reference);
      const provider = allProviders.find(item => item.id === request.provider_id);
      result.innerHTML = `<div class="status-result">${statusBadge(request.status)}${provider ? `<p><strong>${esc(provider.name)}</strong></p>` : ''}
        <p>Preferred time · ${dateFmt.format(new Date(request.preferred_at))} IST</p></div>`;
    } catch (error) { message.textContent = error.message; }
    finally { submit.disabled = false; submit.textContent = 'Check status'; }
  };
  form.addEventListener('submit',lookup);
  if (ref) lookup();
}

let section = 'overview';
let adminData;
let adminCustomers;
let adminLoadVersion = 0;
let adminFailure = false;
let adminFilter = {query:'',status:''};
let applicationsOpen = false;
const adminLabels = {overview:'Overview',requests:'Service requests',providers:'Providers',customers:'Customers & sign-ins'};
const adminProvider = id => adminData.providers.find(provider => provider.id === id);
const dateCell = date => dateFmt.format(new Date(date)) + ' IST';

function adminTable(requests) {
  if (!requests.length) return empty('No requests here','New service requests appear here after someone submits the form.');
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Service requests"><table role="table" class="data-table">
    <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Customer</th><th role="columnheader" scope="col">Provider</th><th role="columnheader" scope="col">Preferred time</th><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col">Actions</th></tr></thead>
    <tbody role="rowgroup">${requests.map(request => `<tr role="row"><td role="cell"><strong>${esc(request.name)}</strong><small>${esc(request.locality)}</small></td><td role="cell" data-label="Provider">${esc(adminProvider(request.provider_id)?.name || 'Former provider')}</td>
      <td role="cell" data-label="Preferred time">${dateCell(request.preferred_at)}</td><td role="cell" data-label="Status">${statusBadge(request.status)}</td><td role="cell" class="table-actions"><button class="text-button" type="button" data-action="manage" data-ref="${esc(request.ref)}" aria-label="View request for ${esc(request.name)}">View request</button><button class="text-button danger-text" type="button" data-action="delete-request" data-ref="${esc(request.ref)}" aria-label="Delete request for ${esc(request.name)}">Delete</button></td></tr>`).join('')}</tbody></table></div>`;
}

function filterAdminRequests() {
  const needle = adminFilter.query.trim().toLowerCase();
  const subset = adminData.requests.filter(request => (!adminFilter.status || request.status === adminFilter.status)
    && [request.name,request.ref,request.locality,adminProvider(request.provider_id)?.name].some(value => value?.toLowerCase().includes(needle)));
  $('#request-results').innerHTML = subset.length ? adminTable(subset) : empty('No matching requests', 'New requests appear here. Clear the filters to see every request.');
}

const chartDay = new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});

function barChart(title, rows, detail = '') {
  const max = Math.max(1,...rows.map(row => row.count));
  return `<section class="panel dashboard-chart"><h2>${esc(title)}</h2>${detail ? `<p class="subtle">${esc(detail)}</p>` : ''}
    <ul>${rows.map(({label,count}) => `<li><span>${esc(label)}</span><meter min="0" max="${max}" value="${count}" aria-hidden="true"></meter><strong>${count}</strong></li>`).join('')}</ul>
  </section>`;
}

function customerSection() {
  if (!adminCustomers) return `<div class="admin-title"><h1>Customers & sign-ins</h1></div>
    ${empty('Customer activity unavailable','Open the full-stack local version and use Refresh to load customer activity.')}`;
  const {users,feed,days,signedIn,today} = adminCustomers;
  return `<div class="admin-title"><h1>Customers & sign-ins</h1><p class="subtle">${users.length} customer accounts · ${signedIn} currently signed in · ${today} signed in today (IST)</p></div>
    <div class="dashboard-panels">
      ${barChart('Sign-ins over 7 days',days.map(({day,events})=>({label:chartDay.format(new Date(day)),count:events})),'Successful logins and account creations (IST).')}
      <section class="panel activity-panel"><h2>Latest sign-in activity</h2>
        ${feed.length ? `<ul class="login-feed">${feed.map(item=>`<li><span><strong>${esc(item.name)}</strong><small>${item.kind === 'register' ? 'Created an account' : 'Signed in'}</small></span><time datetime="${esc(item.at)}">${dateCell(item.at)}</time></li>`).join('')}</ul>` : '<p class="subtle">Customer sign-ins will appear here.</p>'}
      </section>
    </div>
    <section class="panel"><div class="panel-top"><h2 class="table-heading">Customer accounts</h2></div>
    ${users.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Customer accounts"><table role="table" class="data-table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Customer</th><th role="columnheader" scope="col">Mobile number</th><th role="columnheader" scope="col">Last sign-in</th><th role="columnheader" scope="col">Session</th><th role="columnheader" scope="col">Action</th></tr></thead>
      <tbody role="rowgroup">${users.map(user => `<tr role="row"><td role="cell"><strong>${esc(user.name)}</strong></td><td role="cell" data-label="Mobile number">${esc(user.phone)}</td><td role="cell" data-label="Last sign-in">${user.lastSignIn ? dateCell(user.lastSignIn) : '—'}</td>
        <td role="cell" data-label="Session"><span class="status ${user.signedIn ? 'visible' : ''}">${user.signedIn ? 'Signed in' : 'Signed out'}</span></td>
        <td role="cell" class="table-actions"><button type="button" class="text-button danger-text" data-action="delete-customer" data-id="${esc(user.phone)}" aria-label="Delete account for ${esc(user.name)}">Delete</button></td></tr>`).join('')}</tbody>
    </table></div>` : '<p class="subtle">Customer accounts will appear after signup.</p>'}</section>`;
}

const hourOptions = (start,end) => Array.from({length:end-start+1},(_,index) => {
  const hour = index + start;
  return [hour,`${hour % 12 || 12}:00 ${hour === 24 || hour < 12 ? 'AM' : 'PM'}`];
});

function openProviderForm(application = false) {
  const title = application ? 'Become a provider' : 'Add a provider';
  const intro = application
    ? 'Tell us about the services you offer. Your listing will be added after an admin accepts it.'
    : 'New listings are visible in the directory immediately.';
  showDialog(title,`<p class="dialog-lead">${intro}</p>
    <form class="stack" id="provider-form">
      <label>Provider name<input name="name" minlength="2" maxlength="60" required></label>
      ${application ? `<label>Contact mobile number<input name="contact" type="tel" autocomplete="tel" maxlength="17" required><small>For admin review only.</small></label>` : ''}
      <label>Service title<input name="title" minlength="2" maxlength="95" placeholder="For example, Home wiring and repairs" required></label>
      <div class="field-pair">
        <label>Service category<select name="category" required>${categoryOptions}</select></label>
        <label>Locality<select name="locality" required>${localityOptions}</select></label>
      </div>
      <div class="provider-pricing">
        <label>Starting price (₹)<input name="price" type="number" min="0" max="100000" step="1" required></label>
        <label>Price per<select name="unit">${options([['visit','Visit'],['hour','Hour']])}</select></label>
        <label>Years of experience<input name="experience" type="number" min="0" max="70" step="1" value="0" required></label>
      </div>
      <label>Working days<select name="days">${options([['monsat','Monday to Saturday'],['daily','Daily'],['weekdays','Monday to Friday'],['weekend','Saturday and Sunday']])}</select></label>
      <div class="field-pair">
        <label>Opens (IST)<select name="from">${options(hourOptions(0,23))}</select></label>
        <label>Closes (IST)<select name="to">${options(hourOptions(1,24))}</select></label>
      </div>
      <label>About the provider (optional)<textarea name="description" rows="2" maxlength="500"></textarea></label>
      <p class="inline-error" role="alert"></p>
      <div><button class="button primary" type="submit">${application ? 'Submit application' : 'Add provider'}</button></div>
    </form>`);
  const form = $('#provider-form');
  form.elements.from.value = '9';
  form.elements.to.value = '18';
  form.elements.category.options[0].textContent = 'Choose a category';
  form.elements.locality.options[0].textContent = 'Choose a locality';
  if (application) {
    form.elements.name.value = customer?.name ?? '';
    form.elements.contact.value = customer?.phone ?? '';
    form.elements.locality.value = locality;
  }
  const error = $('.inline-error',form);
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const button = $('button[type=submit]',form);
    button.disabled = true;
    error.textContent = '';
    try {
      const path = application ? '/provider-applications' : '/admin/providers';
      await api(path,'POST',values);
      if (application) {
        if (form.isConnected && dialog.open) {
          showDialog('Application submitted',`<p class="dialog-lead">Your application is pending admin review. Once accepted, your services will appear in the directory.</p>
            <div class="dialog-actions"><button class="button primary" type="button" data-action="close">Done</button></div>`);
        } else toast('Provider application submitted.');
      } else {
        if (form.isConnected && dialog.open) dialog.close();
        await loadAdmin();
        toast('Provider added to the directory.');
      }
    } catch (failure) {
      const [field,message] = Object.entries(failure.fields ?? {})[0] ?? [];
      error.textContent = message ?? failure.message;
      if (field) form.elements[field]?.focus();
    } finally { button.disabled = false; }
  });
}

function confirmDeletion(resource, id, {title,detail,label,success}) {
  showDialog(title,`<p class="dialog-lead">${detail}</p><form class="stack" id="delete-form">
    <p class="inline-error" role="alert"></p>
    <div class="dialog-actions"><button type="button" class="button outline" data-action="close">Cancel</button>
    <button type="submit" class="button danger">${label}</button></div></form>`);
  const form = $('#delete-form');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const button = $('button[type=submit]',form);
    button.disabled = true;
    try {
      await api(`/admin/${resource}/${encodeURIComponent(id)}`,'DELETE');
      if (form.isConnected && dialog.open) dialog.close();
      await loadAdmin();
      if (resource === 'providers' && section === 'providers' && !dialog.open) {
        $('#admin-view [data-action="add-provider"]')?.focus({preventScroll:true});
      }
      toast(success);
    } catch (error) { $('.inline-error',form).textContent = error.message; }
    finally { button.disabled = false; }
  });
}

function providerApplicationsSection() {
  const {applications} = adminData;
  return `<section class="panel provider-applications-panel" id="provider-applications-panel" aria-labelledby="provider-applications-heading"${applicationsOpen ? '' : ' hidden'}>
    <div class="panel-top"><h2 class="table-heading" id="provider-applications-heading">Provider applications</h2><span class="status pending">${applications.length} pending</span></div>
    ${applications.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Provider applications"><table role="table" class="data-table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Provider</th><th role="columnheader" scope="col">Locality</th><th role="columnheader" scope="col">Submitted</th><th role="columnheader" scope="col">Actions</th></tr></thead>
      <tbody role="rowgroup">${applications.map(({id,provider,submittedAt}) => `<tr role="row">
        <td role="cell"><strong>${esc(provider.name)}</strong><small>${categoryNames[provider.category]} · ${esc(provider.title)}</small></td>
        <td role="cell" data-label="Locality">${esc(provider.locality)}</td><td role="cell" data-label="Submitted">${dateCell(submittedAt)}</td>
        <td role="cell" class="table-actions"><button type="button" class="text-button" data-action="review-application" data-id="${esc(id)}" aria-label="Review application for ${esc(provider.name)}">Review</button>
        <button type="button" class="text-button danger-text" data-action="delete-application" data-id="${esc(id)}" aria-label="Delete application for ${esc(provider.name)}">Delete</button></td>
      </tr>`).join('')}</tbody></table></div>` : '<p class="subtle">New applications appear here after providers submit the form.</p>'}</section>`;
}

function reviewProviderApplication(id, deleting = false) {
  const application = adminData.applications.find(item => item.id === id);
  if (!application) return;
  const {provider,contact,submittedAt} = application;
  const entries = [
    ['Category',categoryNames[provider.category]], ['Locality',provider.locality],
    ['Starting price',fmt(provider.price) + ' / ' + provider.unit],
    ['Experience',provider.experience + ' years'], ['Working hours (IST)',provider.availability],
    ['Private contact',contact], ['Submitted',dateCell(submittedAt)],
  ];
  const title = deleting ? 'Delete provider application?' : 'Review ' + provider.name;
  const content = deleting
    ? `<p class="dialog-lead">This permanently deletes the pending application from ${esc(provider.name)}.</p>`
    : `<p class="dialog-lead">${esc(provider.title)}</p><ul class="admin-details">${entries.map(([label,value]) => `<li><strong>${label}</strong>${esc(value)}</li>`).join('')}</ul>
       <p class="dialog-lead">${esc(provider.description || 'No description provided.')}</p>`;
  showDialog(title,`${content}<form id="application-decision" class="stack">
    <p class="inline-error" role="alert"></p>
    <div class="dialog-actions"><button class="button outline" type="button" data-action="close">Cancel</button>
    <button class="button ${deleting ? 'danger' : 'primary'}" type="submit">${deleting ? 'Delete application' : 'Accept and publish'}</button></div></form>`);
  const form = $('#application-decision');
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const submit = $('button[type=submit]',form);
    submit.disabled = true;
    try {
      const url = '/admin/provider-applications/' + encodeURIComponent(id);
      if (deleting) await api(url,'DELETE');
      else await api(url,'PATCH',{status:'accepted'});
      if (form.isConnected && dialog.open) dialog.close();
      await loadAdmin();
      toast(deleting ? 'Provider application deleted.' : 'Provider accepted and added to the directory.');
    } catch (error) {
      if (error.status === 404 && form.isConnected && dialog.open) {
        dialog.close();
        await loadAdmin();
        toast(error.message);
      } else {
        $('.inline-error',form).textContent = error.message;
      }
    } finally { submit.disabled = false; }
  });
}

function renderAdmin() {
  const view = $('#admin-view');
  $('#admin-crumb').textContent = adminLabels[section];
  for (const node of $$('[data-section]', $('#admin-nav'))) {
    if (node.dataset.section === section) node.setAttribute('aria-current','page');
    else node.removeAttribute('aria-current');
  }
  if (!adminData) {
    view.innerHTML = adminFailure ? empty('The admin panel could not load','Check your connection and try again.','<button class="button outline" data-action="retry-admin">Try again</button>') : '<p>Loading admin panel…</p>';
    return;
  }
  if (section === 'requests') {
    view.innerHTML = `<div class="admin-title"><h1>Service requests</h1><p class="subtle">Review enquiries, preferred times and request status.</p></div>
      <section class="panel"><form id="request-filters" class="table-filter" role="search" aria-label="Filter requests">
      <input aria-label="Search requests" name="query" type="search" placeholder="Search by customer, provider or reference" value="${esc(adminFilter.query)}">
      <select aria-label="Request status" name="status">${options(Object.entries(statusNames),'All statuses')}</select>
      </form><div id="request-results" aria-live="polite"></div></section>`;
    const form = $('#request-filters');
    form.elements.status.value = adminFilter.status;
    form.addEventListener('submit',event => event.preventDefault());
    form.addEventListener('input',() => {
      adminFilter = {query:form.elements.query.value,status:form.elements.status.value};
      filterAdminRequests();
    });
    filterAdminRequests();
    return;
  }
  if (section === 'customers') {
    view.innerHTML = customerSection();
    return;
  }
  if (section === 'providers') {
    const pending = adminData.applications.length;
    view.innerHTML = `<div class="admin-title admin-title-actions"><div><h1>Providers</h1><p class="subtle">Add providers, review applications and manage directory visibility.</p></div>
      <div class="provider-admin-actions">
        <button type="button" class="button primary" data-action="add-provider">${icon('plus')} Add provider</button>
        <button type="button" class="button outline" data-action="toggle-applications" aria-controls="provider-applications-panel" aria-expanded="${applicationsOpen}">${icon('clipboard')} Provider applications${pending ? ` <span class="count-pill">${pending}</span>` : ''}</button>
      </div></div>
      ${providerApplicationsSection()}
      <section class="panel"><div class="panel-top"><h3>Directory listings</h3><span class="status visible">${adminData.providers.length - adminData.hidden.length} visible</span></div>
      ${adminData.providers.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Provider listings"><table role="table" class="data-table"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Provider</th><th role="columnheader" scope="col">Locality</th><th role="columnheader" scope="col">Starting at</th><th role="columnheader" scope="col">Status</th><th role="columnheader" scope="col">Actions</th></tr></thead>
      <tbody role="rowgroup">${adminData.providers.map(provider => {
        const hidden = adminData.hidden.includes(provider.id);
        return `<tr role="row"><td role="cell"><strong>${esc(provider.name)}</strong><small>${categoryNames[provider.category]}</small></td><td role="cell" data-label="Locality">${esc(provider.locality)}</td><td role="cell" data-label="Starting at">${fmt(provider.price)}</td>
          <td role="cell" data-label="Status"><span class="status ${hidden ? '' : 'visible'}">${hidden ? 'Hidden' : 'Visible'}</span></td>
          <td role="cell" class="table-actions"><button type="button" class="button outline" data-action="visibility" data-id="${esc(provider.id)}" aria-label="${hidden ? 'Show' : 'Hide'} ${esc(provider.name)}">${hidden ? 'Show' : 'Hide'}</button>
          <button type="button" class="text-button danger-text" data-action="delete-provider" data-id="${esc(provider.id)}" aria-label="Delete provider ${esc(provider.name)}">Delete</button></td></tr>`;
      }).join('')}</tbody></table></div>` : empty('No providers listed','Use Add provider or approve an application to add a listing.')}</section>`;
    return;
  }
  const {requests,providers,hidden} = adminData;
  const metrics = [
    ['users',providers.length-hidden.length,'Visible providers'],
    ['clipboard',requests.length,'Total requests'],
    ['clock',requests.filter(item => item.status === 'pending').length,'Pending requests'],
    ['check',requests.filter(item => item.status === 'completed').length,'Completed requests'],
    ['tool',adminData.applications.length,'Pending provider applications'],
  ];
  if (adminCustomers) metrics.push(
    ['users',adminCustomers.users.length,'Customer accounts'],
    ['users',adminCustomers.signedIn,'Currently signed in'],
    ['clock',adminCustomers.today,'Signed in today (IST)'],
  );
  const statusCounts = Object.entries(statusNames).map(([status,label]) => ({label,count:requests.filter(item => item.status === status).length}));
  const loginCounts = adminCustomers?.days.map(({day,events})=>({label:chartDay.format(new Date(day)),count:events}));
  view.innerHTML = `<section class="admin-banner"><div><p class="eyebrow">ADMIN OVERVIEW</p><h1>Manage local services</h1><p>Review service requests and keep directory listings up to date.</p>
    <div class="admin-banner-actions"><button class="button mint" data-section="requests">${icon('clipboard')} View service requests</button><button class="button outline" data-action="add-provider">${icon('plus')} Add provider</button></div></div></section>
    <div class="metric-grid">${metrics.map(([symbol,total,label])=>`<article class="metric"><span class="tile-icon">${icon(symbol)}</span><strong>${total}</strong><small>${label}</small></article>`).join('')}</div>
    <div class="dashboard-panels">${barChart('Requests by status',statusCounts)}${loginCounts ? barChart('Sign-ins over 7 days',loginCounts,'Successful logins and account creations (IST).') : ''}</div>
    <section class="panel"><div class="panel-top"><h3>Recent requests</h3><button type="button" class="text-button" data-section="requests">View all</button></div>${adminTable(requests.slice(0,5))}</section>`;
}

async function loadAdmin(reportRefresh = false) {
  const version = ++adminLoadVersion;
  const refresh = $('[data-action=refresh-admin]');
  refresh.disabled = true;
  refresh.setAttribute('aria-busy','true');
  adminFailure = false;
  if (!adminData) renderAdmin();
  try {
    const [dashboard,activity] = await Promise.all([
      api('/admin'),
      api('/admin/customers').catch(error => {
        if (error.status === 401) throw error;
        return null;
      }),
    ]);
    if (version !== adminLoadVersion) return;
    adminData = dashboard;
    adminCustomers = activity;
    renderAdmin();
    if (reportRefresh) toast(activity ? 'Dashboard refreshed.' : 'Dashboard refreshed. Customer activity is unavailable.');
  } catch (error) {
    if (version !== adminLoadVersion) return;
    if (error.status === 401) {
      if (dialog.open) dialog.close();
      adminData = adminCustomers = null;
      renderAuth('admin');
      return;
    }
    adminFailure = true;
    if (!adminData) renderAdmin();
    else toast(error.message);
  } finally {
    if (version === adminLoadVersion && refresh.isConnected) {
      refresh.disabled = false;
      refresh.removeAttribute('aria-busy');
    }
  }
}

function manageRequest(ref) {
  const request = adminData.requests.find(item => item.ref === ref);
  if (!request) return;
  const details = [
    ['Reference',request.ref],
    ['Provider',adminProvider(request.provider_id)?.name || 'Former provider'],
    ['Mobile',request.phone],
    ['Locality',request.locality],
    ['Preferred time',dateCell(request.preferred_at)],
    ['Received',dateCell(request.created_at)],
  ];
  showDialog('Request for ' + request.name,`<ul class="admin-details">${details.map(([label,value])=>`<li><strong>${label}</strong>${esc(value)}</li>`).join('')}</ul>
    <p class="dialog-lead">${esc(request.description || "No work details provided.")}</p><form class="stack" id="status-form">
    <label>Request status<select name="status">${options(Object.entries(statusNames))}</select></label><div><button class="button primary" type="submit">Save status</button><button class="button outline danger-text" type="button" data-action="delete-request" data-ref="${esc(ref)}">Delete request</button></div>
    <p class="inline-error" role="alert"></p></form>`);
  const form = $('#status-form');
  form.elements.status.value = request.status;
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const button = $('button[type=submit]',form);
    button.disabled = true;
    try {
      const response = await api('/admin/requests/' + ref,'PATCH',{status:form.elements.status.value});
      request.status = response.status;
      if (dialog.open && form.isConnected) dialog.close();
      renderAdmin();
      if (!dialog.open) ($(`[data-action="manage"][data-ref="${ref}"]`) || $('#admin-nav button[aria-current=page]'))?.focus({preventScroll:true});
      toast('Request status updated.');
    } catch (error) { $('.inline-error',form).textContent = error.message; }
    finally { button.disabled = false; }
  });
}

async function toggleVisibility(button,id) {
  const visible = adminData.hidden.includes(id);
  button.disabled = true;
  try {
    await api('/admin/providers/' + id,'PATCH',{visible});
    adminData.hidden = visible ? adminData.hidden.filter(value => value !== id) : [...adminData.hidden,id];
    renderAdmin();
    $(`[data-action="visibility"][data-id="${id}"]`)?.focus({preventScroll:true});
    toast(visible ? 'Provider is visible in the directory.' : 'Provider is hidden from the directory.');
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
}

const adminPage = /^\/admin(?:\/|\.html)?$/.test(location.pathname);
const loginPage = /^\/login(?:\/|\.html)?$/.test(location.pathname);
const app = $('#app');

if (loginPage) {
  try {
    const account = await loadCustomer();
    if (account && visitProviderId()) location.replace(visitPath('/',visitProviderId()));
    else renderAuth('customer',account === undefined ? 'Customer accounts are available on the local server.' : '');
  } catch (error) {
    renderAuth('customer',error.message);
  }
} else {
  app.append($(adminPage ? '#admin' : '#home').content.cloneNode(true));
  $$('.brand',app).forEach(link => { link.innerHTML = brandMarkup; });
  setupIcons(app);
  if (adminPage) {
    document.title = 'Admin Panel | Local Service Finder';
    api('/auth/admin/session').then(({account}) => {
      const signOut = $('[data-action=admin-signout]');
      if (signOut && account) signOut.hidden = false;
    }).catch(() => {});
    loadAdmin();
  } else {
    startHome();
    loadCustomer().catch(() => {});
    api('/config').then(config => { testPhone = config.testPhone || ''; }).catch(() => {});
  }
}

document.addEventListener('keydown',event => {
  if (event.key !== 'Escape' || dialog.open) return;
  const toggle = $(adminPage ? '.admin-menu' : '.menu-button');
  if (toggle?.getAttribute('aria-expanded') === 'true') {
    setNav(false,adminPage);
    toggle.focus();
  }
});
document.addEventListener('click',async event => {
  const menu = adminPage ? '#admin-nav, .admin-menu' : '#site-nav, .menu-button';
  const openMenu = $(adminPage ? '#admin-nav.nav-open' : '#site-nav.nav-open');
  if (openMenu && !event.target.closest(menu)) setNav(false,adminPage);
  const button = event.target.closest('button');
  if (!button) return;
  const {category,action,id,ref,section:next} = button.dataset;
  if (category) {
    $('#hero-category').value = category;
    setFilters(category,locality);
    return;
  }
  if (next && adminPage) {
    section = next;
    setNav(false,true);
    renderAdmin();
    const heading = $('#admin-view h1');
    heading?.setAttribute('tabindex','-1');
    heading?.focus({preventScroll:true});
    return;
  }
  switch (action) {
    case 'menu': setNav(button.getAttribute('aria-expanded') !== 'true'); break;
    case 'admin-signout':
      try {
        await api('/auth/admin/logout','POST',{});
        location.replace('/admin');
      } catch (error) { toast(error.message); }
      break;
    case 'admin-menu': setNav(button.getAttribute('aria-expanded') !== 'true',true); break;
    case 'location': openLocation(); break;
    case 'browse': browse(); break;
    case 'track': setNav(false); trackRequest(ref); break;
    case 'close': dialog.close(); break;
    case 'reset':
      $('#filters').reset();
      savedOnly = false;
      renderProviders();
      break;
    case 'retry': loadDirectory(); break;
    case 'retry-admin': loadAdmin(); break;
    case 'profile': {
      const provider = allProviders.find(item => item.id === id);
      if (provider) providerProfile(provider);
      break;
    }
    case 'request': {
      const provider = allProviders.find(item => item.id === id);
      if (!provider) break;
      button.disabled = true;
      try { await beginVisit(provider); }
      catch (error) { toast(error.message); }
      finally { button.disabled = false; }
      break;
    }
    case 'save': {
      if (saved.has(id)) saved.delete(id);
      else saved.add(id);
      savePreference('lsf-saved',[...saved]);
      renderProviders();
      ($(`[data-action="save"][data-id="${id}"]`) || $('#saved-filter')).focus({preventScroll:true});
      toast(saved.has(id) ? 'Provider saved.' : 'Provider removed from saved providers.');
      break;
    }
    case 'copy': {
      const feedback = $('.local-toast',dialog);
      try { await navigator.clipboard.writeText(ref); feedback.textContent = 'Reference copied.'; }
      catch { feedback.textContent = 'Select the reference number to copy it.'; }
      break;
    }
    case 'refresh-admin': loadAdmin(true); break;
    case 'become-provider': setNav(false); openProviderForm(true); break;
    case 'add-provider': openProviderForm(); break;
    case 'toggle-applications':
      applicationsOpen = !applicationsOpen;
      button.setAttribute('aria-expanded',String(applicationsOpen));
      $('#provider-applications-panel').hidden = !applicationsOpen;
      break;
    case 'review-application': reviewProviderApplication(id); break;
    case 'delete-application': reviewProviderApplication(id,true); break;
    case 'delete-request': {
      const request = adminData.requests.find(item => item.ref === ref);
      if (request) confirmDeletion('requests',ref,{
        title:'Delete service request?', label:'Delete request', success:'Service request deleted.',
        detail:`This permanently deletes request ${esc(ref)} for ${esc(request.name)}. Its tracking reference will stop working.`,
      });
      break;
    }
    case 'delete-customer': {
      const user = adminCustomers?.users.find(item => item.phone === id);
      if (user) confirmDeletion('customers',id,{
        title:'Delete customer account?', label:'Delete account', success:'Customer account deleted.',
        detail:`This permanently deletes ${esc(user.name)}’s customer account and sign-in history and signs them out. Their service requests stay in the request list.`,
      });
      break;
    }
    case 'delete-provider': {
      const provider = adminProvider(id);
      if (provider) confirmDeletion('providers',id,{
        title:'Delete provider?', label:'Delete provider', success:'Provider deleted from the directory.',
        detail:`This permanently removes ${esc(provider.name)} from the directory. Existing service requests stay in the request list.`,
      });
      break;
    }
    case 'manage': manageRequest(ref); break;
    case 'visibility': toggleVisibility(button,id); break;
  }
});
