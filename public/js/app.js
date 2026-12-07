const state = {
  currentYear: new Date().getFullYear(),
  currentMonth: new Date().getMonth() + 1,
  selectedDate: '',
  availabilityDays: {},
  packages: [],
  menuItems: [],
  galleryItems: [],
  activeMenuCategory: 'All',
  vegOnly: false
};

function formatCurrency(amount) {
  return '₹' + Number(amount || 0).toLocaleString('en-IN');
}

function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatReadableDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

// Initialize Mobile Nav
function initNav() {
  const toggle = document.getElementById('mobileToggle');
  const nav = document.getElementById('mainNav');
  toggle.addEventListener('click', () => {
    nav.classList.toggle('open');
  });
  nav.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => nav.classList.remove('open'));
  });
}

// Booking Tab Switching
window.selectBookingTab = function (type) {
  const isBanquet = type !== 'restaurant';
  document.getElementById('bookingTypeInput').value = isBanquet ? 'banquet' : 'restaurant';
  document.getElementById('tabBanquet').classList.toggle('active', isBanquet);
  document.getElementById('tabRestaurant').classList.toggle('active', !isBanquet);
  document.getElementById('banquetFields').classList.toggle('hidden', !isBanquet);
  document.getElementById('restaurantFields').classList.toggle('hidden', isBanquet);
};

window.prefillBooking = function (type, spaceName) {
  selectBookingTab(type);
  if (type === 'banquet') {
    const hallSelect = document.getElementById('hallSpace');
    if (hallSelect) hallSelect.value = spaceName;
  } else {
    const zoneSelect = document.getElementById('diningZone');
    if (zoneSelect) zoneSelect.value = spaceName;
  }
};

window.choosePackageForBooking = function (pkgId) {
  selectBookingTab('banquet');
  const pkgSelect = document.getElementById('packageSelect');
  if (pkgSelect) {
    pkgSelect.value = String(pkgId);
    updateEstimate();
  }
  document.getElementById('booking').scrollIntoView({ behavior: 'smooth' });
};

window.openPackageModal = function (pkgId) {
  const pkg = state.packages.find((p) => p.id === pkgId);
  if (!pkg) return;

  document.getElementById('pkgModalTitle').textContent = `${pkg.name} (${formatCurrency(pkg.price_per_plate)} / Plate)`;
  document.getElementById('pkgModalSub').textContent = `${pkg.tagline} • Base Hall Fee: ${formatCurrency(pkg.base_hall_fee)}`;

  const breakdown = Array.isArray(pkg.menu_breakdown) && pkg.menu_breakdown.length
    ? pkg.menu_breakdown
    : [];

  const bodyEl = document.getElementById('pkgModalBody');
  if (!breakdown.length) {
    bodyEl.innerHTML = `
      <ul class="pkg-features">
        ${pkg.features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}
      </ul>
    `;
  } else {
    bodyEl.innerHTML = `
      <div class="pkg-breakdown-grid">
        ${breakdown
          .map(
            (cat) => `
          <div class="pkg-breakdown-card">
            <div class="pkg-breakdown-head">
              <strong>${escapeHtml(cat.section)}</strong>
              <span class="choose-badge">Choose ${cat.choose}</span>
            </div>
            <ul>
              ${cat.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
            </ul>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  const bookBtn = document.getElementById('pkgModalBookBtn');
  bookBtn.onclick = () => {
    document.getElementById('packageModal').classList.add('hidden');
    choosePackageForBooking(pkg.id);
  };
  document.getElementById('packageModal').classList.remove('hidden');
};

// Load Packages
async function loadPackages() {
  const { packages } = await fetchJson('/api/packages');
  state.packages = packages;

  const select = document.getElementById('packageSelect');
  select.innerHTML = packages
    .map(
      (p) =>
        `<option value="${p.id}">${escapeHtml(p.name)} (${formatCurrency(p.price_per_plate)}/plate + ${formatCurrency(p.base_hall_fee)} hall)</option>`
    )
    .join('');
  updateEstimate();

  const grid = document.getElementById('packagesGrid');
  grid.innerHTML = packages
    .map(
      (p) => `
      <article class="pkg-card ${p.is_popular ? 'popular' : ''}">
        ${p.is_popular ? '<div class="pkg-popular-tag">★ Most Popular in Patna</div>' : ''}
        <h3 class="pkg-name">${escapeHtml(p.name)}</h3>
        <p class="pkg-tagline">${escapeHtml(p.tagline)}</p>
        <div class="pkg-price-row">
          <div class="pkg-price">${formatCurrency(p.price_per_plate)} <span>/ plate</span></div>
          <div class="pkg-hall-fee">+ ${formatCurrency(p.base_hall_fee)} Base Hall &amp; Decor Fee (${p.min_guests}–${p.max_guests} guests)</div>
        </div>
        <ul class="pkg-features">
          ${p.features.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}
        </ul>
        <div class="pkg-card-actions">
          <button type="button" class="btn btn-glass" onclick="openPackageModal(${p.id})">
            📋 Full Menu Sheet
          </button>
          <button type="button" class="btn ${p.is_popular ? 'btn-saffron' : 'btn-emerald'}" onclick="choosePackageForBooking(${p.id})">
            Book ${escapeHtml(p.name)}
          </button>
        </div>
      </article>
    `
    )
    .join('');
}

function updateEstimate() {
  const pkgId = Number(document.getElementById('packageSelect').value);
  const guests = Math.max(1, Number(document.getElementById('banquetGuests').value) || 0);
  const pkg = state.packages.find((p) => p.id === pkgId);
  const display = document.getElementById('estimateDisplay');
  if (!pkg) {
    display.textContent = 'Custom Quote';
    return;
  }
  const total = Number(pkg.base_hall_fee) + Number(pkg.price_per_plate) * guests;
  display.textContent = formatCurrency(total);
}

// Load Restaurant Menu
async function loadMenu() {
  const { items } = await fetchJson('/api/menu');
  state.menuItems = items;

  const categories = ['All', ...new Set(items.map((i) => i.category))];
  const tabsEl = document.getElementById('menuCategoryTabs');
  tabsEl.innerHTML = categories
    .map(
      (cat) => `
      <button type="button" class="menu-tab-btn ${cat === state.activeMenuCategory ? 'active' : ''}" data-cat="${escapeHtml(cat)}">
        ${escapeHtml(cat)}
      </button>
    `
    )
    .join('');

  tabsEl.querySelectorAll('.menu-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeMenuCategory = btn.dataset.cat;
      tabsEl.querySelectorAll('.menu-tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      renderMenuItems();
    });
  });

  renderMenuItems();
}

function renderMenuItems() {
  const grid = document.getElementById('menuGrid');
  let filtered = state.menuItems;
  if (state.activeMenuCategory !== 'All') {
    filtered = filtered.filter((i) => i.category === state.activeMenuCategory);
  }
  if (state.vegOnly) {
    filtered = filtered.filter((i) => Number(i.is_veg) === 1);
  }

  if (filtered.length === 0) {
    grid.innerHTML = '<p style="grid-column:1/-1;text-align:center;color:#525866;">No dishes match the selected filter.</p>';
    return;
  }

  grid.innerHTML = filtered
    .map(
      (item) => `
      <article class="menu-item-card">
        <div>
          <div class="menu-item-top">
            <div class="menu-item-title-wrap">
              <span class="diet-mark ${item.is_veg ? 'diet-veg' : 'diet-nonveg'}" title="${item.is_veg ? 'Pure Veg' : 'Non-Veg'}"></span>
              <h4>${escapeHtml(item.name)}</h4>
            </div>
          </div>
          <p class="menu-item-desc">${escapeHtml(item.description)}</p>
        </div>
        <div class="menu-item-meta">
          <span class="menu-cat-pill">${escapeHtml(item.category)}</span>
          ${item.is_special ? '<span class="menu-special-pill">★ Chef Special</span>' : ''}
        </div>
      </article>
    `
    )
    .join('');
}

// Load Gallery
async function loadGallery() {
  const { items } = await fetchJson('/api/gallery');
  state.galleryItems = items;
  const grid = document.getElementById('galleryGrid');
  grid.innerHTML = items
    .map(
      (item, idx) => `
      <div class="gallery-card" onclick="openLightbox(${idx})">
        <img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.title)}" class="${item.image_url.includes('floral') ? 'crop-stage' : ''}" />
        <div class="gallery-overlay">
          <span class="gallery-cat">${escapeHtml(item.category)}</span>
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.caption)}</p>
        </div>
      </div>
    `
    )
    .join('');
}

window.openLightbox = function (idx) {
  const item = state.galleryItems[idx];
  if (!item) return;
  document.getElementById('lightboxImg').src = item.image_url;
  document.getElementById('lightboxImg').alt = item.title;
  document.getElementById('lightboxCat').textContent = item.category;
  document.getElementById('lightboxTitle').textContent = item.title;
  document.getElementById('lightboxDesc').textContent = item.caption;
  document.getElementById('lightboxModal').classList.remove('hidden');
};

// Calendar & Live Availability
async function loadAvailabilityMonth(year, month) {
  state.currentYear = year;
  state.currentMonth = month;
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;
  const data = await fetchJson(`/api/availability?month=${monthStr}`);
  state.availabilityDays = data.days || {};
  renderCalendar();
  if (state.selectedDate && state.availabilityDays[state.selectedDate]) {
    renderSelectedDateSummary(state.selectedDate);
  }
}

function renderCalendar() {
  const titleEl = document.getElementById('calendarMonthTitle');
  const gridEl = document.getElementById('calendarGrid');
  const firstDay = new Date(state.currentYear, state.currentMonth - 1, 1);
  titleEl.textContent = firstDay.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  const startWeekday = firstDay.getDay();
  const daysInMonth = new Date(state.currentYear, state.currentMonth, 0).getDate();
  const todayStr = getTodayStr();

  let html = '';
  for (let i = 0; i < startWeekday; i++) {
    html += '<div class="cal-day empty"></div>';
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateKey = `${state.currentYear}-${String(state.currentMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const info = state.availabilityDays[dateKey] || { banquetStatus: 'available' };
    const isPast = dateKey < todayStr;
    const isSelected = dateKey === state.selectedDate;
    const statusClass = `status-${info.banquetStatus}`;
    const dotColor =
      info.banquetStatus === 'available'
        ? '#059669'
        : info.banquetStatus === 'partial'
        ? '#f59e0b'
        : '#e11d48';

    html += `
      <button
        type="button"
        class="cal-day ${statusClass} ${isPast ? 'past' : ''} ${isSelected ? 'selected' : ''}"
        ${isPast ? 'disabled' : ''}
        data-date="${dateKey}"
        title="${dateKey} — ${info.banquetStatus}"
      >
        <span>${d}</span>
        <span class="cal-status-dot" style="background:${dotColor}"></span>
      </button>
    `;
  }

  gridEl.innerHTML = html;
  gridEl.querySelectorAll('.cal-day[data-date]').forEach((btn) => {
    btn.addEventListener('click', () => selectCalendarDate(btn.dataset.date));
  });
}

function selectCalendarDate(dateKey) {
  state.selectedDate = dateKey;
  document.getElementById('eventDate').value = dateKey;
  renderCalendar();
  renderSelectedDateSummary(dateKey);
}

function renderSelectedDateSummary(dateKey) {
  const info = state.availabilityDays[dateKey];
  const labelEl = document.getElementById('summaryDateLabel');
  const badgeEl = document.getElementById('summaryOverallBadge');
  const pillsEl = document.getElementById('slotPills');
  const diningEl = document.getElementById('diningSeatInfo');

  labelEl.textContent = formatReadableDate(dateKey);

  if (!info) {
    badgeEl.textContent = 'Checking...';
    pillsEl.innerHTML = '';
    diningEl.textContent = '';
    return;
  }

  if (info.banquetStatus === 'available') {
    badgeEl.textContent = 'All Slots Open';
    badgeEl.style.background = '#d1fae5';
    badgeEl.style.color = '#065f46';
  } else if (info.banquetStatus === 'partial') {
    badgeEl.textContent = '1 Slot Available';
    badgeEl.style.background = '#fef3c7';
    badgeEl.style.color = '#92400e';
  } else {
    badgeEl.textContent = 'Banquet Booked';
    badgeEl.style.background = '#ffe4e6';
    badgeEl.style.color = '#9f1239';
  }

  pillsEl.innerHTML = `
    <div class="slot-pill ${info.morningAvailable ? 'slot-open' : 'slot-taken'}">
      Morning: ${info.morningAvailable ? 'Open' : 'Booked'}
    </div>
    <div class="slot-pill ${info.eveningAvailable ? 'slot-open' : 'slot-taken'}">
      Evening: ${info.eveningAvailable ? 'Open' : 'Booked'}
    </div>
    <div class="slot-pill ${info.fullDayAvailable ? 'slot-open' : 'slot-taken'}">
      Full Day: ${info.fullDayAvailable ? 'Open' : 'Unavailable'}
    </div>
  `;

  const remainingSeats = Math.max(0, (info.diningCapacity || 80) - (info.diningSeatsReserved || 0));
  diningEl.textContent = `🍽️ Restaurant Dining: ${remainingSeats} of ${info.diningCapacity || 80} seats open for table reservations on this date.`;
}

// Quick Availability Checker
async function handleQuickCheck() {
  const date = document.getElementById('quickDateInput').value;
  const type = document.getElementById('quickTypeInput').value;
  const resultEl = document.getElementById('quickCheckResult');

  if (!date) {
    resultEl.innerHTML = '<div class="qc-pill qc-booked">Please choose a date first.</div>';
    return;
  }

  try {
    const data = await fetchJson(`/api/availability?date=${date}`);
    const day = data.selectedDay;
    if (!day) {
      resultEl.innerHTML = '<div class="qc-pill qc-partial">Date information unavailable.</div>';
      return;
    }

    if (type === 'banquet') {
      const cls =
        day.banquetStatus === 'available'
          ? 'qc-available'
          : day.banquetStatus === 'partial'
          ? 'qc-partial'
          : 'qc-booked';
      const msg =
        day.banquetStatus === 'available'
          ? `✅ Great news! Both Morning & Evening Banquet slots are AVAILABLE on ${formatReadableDate(date)}.`
          : day.banquetStatus === 'partial'
          ? `⚡ Partial Availability on ${formatReadableDate(date)}: ${day.morningAvailable ? 'Morning Slot Open' : 'Evening Slot Open'}.`
          : `❌ Banquet Hall is already reserved on ${formatReadableDate(date)}. Try another date or reserve Restaurant Dining.`;

      resultEl.innerHTML = `
        <div class="qc-pill ${cls}">
          <span>${msg}</span>
          ${
            day.banquetStatus !== 'booked'
              ? `<a href="#booking" class="btn btn-primary-sm" onclick="jumpToDate('${date}','banquet')">Book This Date</a>`
              : ''
          }
        </div>
      `;
    } else {
      const seatsLeft = Math.max(0, day.diningCapacity - day.diningSeatsReserved);
      resultEl.innerHTML = `
        <div class="qc-pill qc-available">
          <span>🍽️ Restaurant Dining on ${formatReadableDate(date)}: <strong>${seatsLeft} seats available</strong> across Lunch &amp; Dinner slots.</span>
          <a href="#booking" class="btn btn-primary-sm" onclick="jumpToDate('${date}','restaurant')">Reserve Table</a>
        </div>
      `;
    }
  } catch (err) {
    resultEl.innerHTML = `<div class="qc-pill qc-booked">${escapeHtml(err.message)}</div>`;
  }
}

window.jumpToDate = async function (dateStr, type) {
  selectBookingTab(type);
  const [y, m] = dateStr.split('-').map(Number);
  if (y !== state.currentYear || m !== state.currentMonth) {
    await loadAvailabilityMonth(y, m);
  }
  selectCalendarDate(dateStr);
};

// Booking Submission
async function handleBookingSubmit(e) {
  e.preventDefault();
  const alertEl = document.getElementById('bookingAlert');
  alertEl.classList.add('hidden');

  const bookingType = document.getElementById('bookingTypeInput').value;
  const eventDate = document.getElementById('eventDate').value;

  const payload = {
    booking_type: bookingType,
    customer_name: document.getElementById('customerName').value.trim(),
    customer_phone: document.getElementById('customerPhone').value.trim(),
    customer_email: document.getElementById('customerEmail').value.trim(),
    event_date: eventDate,
    special_requests: document.getElementById('specialRequests').value.trim()
  };

  if (bookingType === 'banquet') {
    payload.time_slot = document.getElementById('banquetSlot').value;
    payload.event_type = document.getElementById('banquetEventType').value;
    payload.hall_space = document.getElementById('hallSpace').value;
    payload.package_id = document.getElementById('packageSelect').value;
    payload.guest_count = document.getElementById('banquetGuests').value;
  } else {
    payload.time_slot = document.getElementById('diningSlot').value;
    payload.event_type = document.getElementById('diningOccasion').value;
    payload.hall_space = document.getElementById('diningZone').value;
    payload.guest_count = document.getElementById('diningGuests').value;
  }

  try {
    const btn = document.getElementById('submitBookingBtn');
    btn.disabled = true;
    btn.textContent = 'Submitting...';

    const res = await fetchJson('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const b = res.booking;
    document.getElementById('confirmRefCode').textContent = b.booking_ref;
    document.getElementById('confirmDetails').innerHTML = `
      <div><strong>Guest:</strong> ${escapeHtml(b.customer_name)} (${escapeHtml(b.customer_phone)})</div>
      <div><strong>Type:</strong> ${b.booking_type === 'banquet' ? 'Banquet Hall' : 'Restaurant Table'} — ${escapeHtml(b.event_type)}</div>
      <div><strong>Date &amp; Slot:</strong> ${formatReadableDate(b.event_date)} • ${escapeHtml(b.time_slot)}</div>
      <div><strong>Space:</strong> ${escapeHtml(b.hall_space)} (${b.guest_count} guests)</div>
      ${b.estimated_amount > 0 ? `<div><strong>Estimated Total:</strong> ${formatCurrency(b.estimated_amount)}</div>` : ''}
      <div><strong>Status:</strong> <span class="status-pill status-${b.status}">${b.status}</span></div>
    `;
    document.getElementById('confirmModal').classList.remove('hidden');
    e.target.reset();
    document.getElementById('eventDate').value = eventDate;
    updateEstimate();
    await loadAvailabilityMonth(state.currentYear, state.currentMonth);
  } catch (err) {
    alertEl.textContent = err.message;
    alertEl.className = 'form-alert error';
    alertEl.classList.remove('hidden');
  } finally {
    const btn = document.getElementById('submitBookingBtn');
    btn.disabled = false;
    btn.textContent = 'Confirm Booking Request';
  }
}

// Booking Lookup
async function handleLookup(e) {
  e.preventDefault();
  const q = document.getElementById('lookupQuery').value.trim();
  const container = document.getElementById('lookupResults');
  if (!q) return;

  const isRef = q.toUpperCase().startsWith('SG-');
  const url = isRef
    ? `/api/bookings/lookup?ref=${encodeURIComponent(q)}`
    : `/api/bookings/lookup?phone=${encodeURIComponent(q)}`;

  try {
    const { bookings } = await fetchJson(url);
    container.classList.remove('hidden');
    if (!bookings.length) {
      container.innerHTML = '<div class="lookup-item">No booking found matching your Reference ID or Phone Number.</div>';
      return;
    }
    container.innerHTML = bookings
      .map(
        (b) => `
        <div class="lookup-item">
          <div>
            <strong>${escapeHtml(b.booking_ref)}</strong> — ${escapeHtml(b.customer_name)}
            <div style="font-size:0.84rem;color:#525866;">
              ${escapeHtml(b.event_type)} • ${formatReadableDate(b.event_date)} • ${escapeHtml(b.time_slot)} • ${b.guest_count} guests
            </div>
          </div>
          <span class="status-pill status-${b.status}">${escapeHtml(b.status)}</span>
        </div>
      `
      )
      .join('');
  } catch (err) {
    container.classList.remove('hidden');
    container.innerHTML = `<div class="lookup-item">${escapeHtml(err.message)}</div>`;
  }
}

// Inquiry Submission
async function handleInquirySubmit(e) {
  e.preventDefault();
  const alertEl = document.getElementById('inquiryAlert');
  alertEl.classList.add('hidden');

  const payload = {
    name: document.getElementById('inqName').value.trim(),
    phone: document.getElementById('inqPhone').value.trim(),
    email: document.getElementById('inqEmail').value.trim(),
    subject: document.getElementById('inqSubject').value.trim() || 'General Inquiry',
    message: document.getElementById('inqMessage').value.trim()
  };

  try {
    const res = await fetchJson('/api/inquiries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    alertEl.textContent = res.message;
    alertEl.className = 'form-alert success';
    alertEl.classList.remove('hidden');
    e.target.reset();
  } catch (err) {
    alertEl.textContent = err.message;
    alertEl.className = 'form-alert error';
    alertEl.classList.remove('hidden');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  initNav();

  const today = getTodayStr();
  const quickDate = document.getElementById('quickDateInput');
  const eventDate = document.getElementById('eventDate');
  quickDate.min = today;
  quickDate.value = today;
  eventDate.min = today;
  eventDate.value = today;
  state.selectedDate = today;

  // Bind UI events
  document.getElementById('tabBanquet').addEventListener('click', () => selectBookingTab('banquet'));
  document.getElementById('tabRestaurant').addEventListener('click', () => selectBookingTab('restaurant'));
  document.getElementById('packageSelect').addEventListener('change', updateEstimate);
  document.getElementById('banquetGuests').addEventListener('input', updateEstimate);
  document.getElementById('vegOnlyToggle').addEventListener('change', (e) => {
    state.vegOnly = e.target.checked;
    renderMenuItems();
  });

  document.getElementById('quickCheckBtn').addEventListener('click', handleQuickCheck);
  document.getElementById('bookingForm').addEventListener('submit', handleBookingSubmit);
  document.getElementById('lookupForm').addEventListener('submit', handleLookup);
  document.getElementById('inquiryForm').addEventListener('submit', handleInquirySubmit);

  document.getElementById('eventDate').addEventListener('change', async (e) => {
    const val = e.target.value;
    if (!val) return;
    const [y, m] = val.split('-').map(Number);
    state.selectedDate = val;
    await loadAvailabilityMonth(y, m);
  });

  document.getElementById('prevMonthBtn').addEventListener('click', () => {
    let y = state.currentYear;
    let m = state.currentMonth - 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    loadAvailabilityMonth(y, m);
  });

  document.getElementById('nextMonthBtn').addEventListener('click', () => {
    let y = state.currentYear;
    let m = state.currentMonth + 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    loadAvailabilityMonth(y, m);
  });

  document.getElementById('closeLightboxBtn').addEventListener('click', () => {
    document.getElementById('lightboxModal').classList.add('hidden');
  });
  document.getElementById('lightboxModal').addEventListener('click', (e) => {
    if (e.target.id === 'lightboxModal') e.target.classList.add('hidden');
  });

  document.getElementById('closeConfirmBtn').addEventListener('click', () => {
    document.getElementById('confirmModal').classList.add('hidden');
  });

  document.getElementById('closePkgModalBtn').addEventListener('click', () => {
    document.getElementById('packageModal').classList.add('hidden');
  });
  document.getElementById('packageModal').addEventListener('click', (e) => {
    if (e.target.id === 'packageModal') e.target.classList.add('hidden');
  });

  await Promise.all([
    loadPackages(),
    loadMenu(),
    loadGallery(),
    loadAvailabilityMonth(state.currentYear, state.currentMonth)
  ]);
});
