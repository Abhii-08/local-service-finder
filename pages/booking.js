const hour = 3600000;
const day = 24 * hour;
const indiaOffset = 5.5 * hour;
const dateLabel = new Intl.DateTimeFormat('en-IN', {weekday:'short', day:'numeric', month:'short', timeZone:'UTC'});
const timeLabel = new Intl.DateTimeFormat('en-IN', {hour:'numeric', minute:'2-digit', hour12:true, timeZone:'Asia/Kolkata'});

function bookingDays(schedule, now) {
  const today = Math.floor((now + indiaOffset) / day) * day;
  const dates = [];
  for (let offset = 0; offset < 14; offset++) {
    const date = today + offset * day;
    if (!schedule.days.includes(new Date(date).getUTCDay())) continue;
    const slots = [];
    for (let h = schedule.from; h < schedule.to; h++) {
      const time = date + h * hour - indiaOffset;
      if (time > now + 30 * 60000) slots.push(time);
    }
    if (slots.length) dates.push({date, slots});
  }
  return dates;
}

export function mountBookingSlots(root, schedule, onChange) {
  const days = bookingDays(schedule, Date.now());
  const dates = root.querySelector('[data-booking-days]');
  const slots = root.querySelector('[data-booking-times]');
  if (!days.length) {
    dates.textContent = 'No available times in the next 14 days.';
    slots.textContent = '';
    return;
  }
  const mark = (group, button) => {
    group.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
    button.setAttribute('aria-pressed','true');
  };
  const makeButton = (label, activate) => {
    const button = document.createElement('button');
    button.className = 'slot-option';
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed','false');
    button.addEventListener('click', () => activate(button));
    return button;
  };
  const chooseDay = ({slots: times}, button) => {
    mark(dates, button);
    onChange('');
    slots.replaceChildren(...times.map(time => makeButton(timeLabel.format(time), selected => {
      mark(slots, selected);
      onChange(new Date(time).toISOString());
    })));
  };
  for (const date of days) dates.append(makeButton(dateLabel.format(date.date), button => chooseDay(date, button)));
  chooseDay(days[0], dates.firstElementChild);
}

export const bookingPicker = `<fieldset class="booking-picker" aria-describedby="error-when">
  <legend>Preferred date and time (IST)</legend>
  <div class="booking-choices" data-booking-days role="group" aria-label="Available dates"></div>
  <div class="booking-choices" data-booking-times role="group" aria-label="Available start times" aria-live="polite"></div>
  <p class="field-error" id="error-when" role="alert"></p>
</fieldset>`;

export const inputError = name => `<small class="field-error" id="error-${name}" data-error-for="${name}"></small>`;

export function bookingDetails({name = '', phone = '', locality}, escape) {
  return `<div class="field-pair">
    <label>Full name<input name="name" value="${escape(name)}" autocomplete="name" maxlength="60" required aria-describedby="error-name">${inputError('name')}</label>
    <label>Mobile number<input name="phone" value="${escape(phone)}" type="tel" autocomplete="tel" maxlength="17" required aria-describedby="error-phone">${inputError('phone')}</label>
  </div>
  <label>Location or address<input name="locality" value="${escape(locality)}" maxlength="120" required aria-describedby="error-locality">${inputError('locality')}</label>
  <label>What work needs to be done? (optional)<textarea name="description" rows="3" maxlength="500" placeholder="For example, repair a leaking kitchen tap" aria-describedby="error-description"></textarea>${inputError('description')}</label>
  <div><label class="check"><input name="consent" type="checkbox" required aria-describedby="error-consent"> I agree to save these details for this request.</label>${inputError('consent')}</div>`;
}

export function contactActions(provider, phone, escape, request) {
  const contact = /^91[6-9]\d{9}$/.test(phone || '') ? phone : '';
  const text = request
    ? `Hello, I'd like to ask about a visit with ${provider.name}. Preferred time: ${request.time}. Reference: ${request.ref}.`
    : `Hello, I'd like to ask about ${provider.title.toLowerCase()} and availability.`;
  const whatsapp = 'https://wa.me/' + contact + '?text=' + encodeURIComponent(text);
  return `<div class="dialog-actions contact-actions">
    ${contact ? `<a class="button outline" href="tel:+${contact}">Call</a>` : '<button class="button outline" type="button" disabled>Call</button>'}
    <a class="button outline" href="${escape(whatsapp)}" target="_blank" rel="noopener noreferrer">WhatsApp message</a>
  </div><p class="contact-note">${contact ? 'Contact goes to your configured test number.' : 'Sample listing. WhatsApp opens with a draft so you can choose the recipient. Calling requires a configured test number.'}</p>`;
}
