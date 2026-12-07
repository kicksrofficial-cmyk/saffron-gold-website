const adminState = {
  token: localStorage.getItem('sg_admin_token') || '',
  user: null,
  packages: [],
  activeView: 'overview'
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatCurrency(val) {
  return '₹' + Number(val || 0).toLocaleString('en-IN');
}

async function adminFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (adminState.token) {
    headers.Authorization = `Bearer ${adminState.token}`;
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json();
  if (res.status === 401) {
    logoutLocal();
    throw new Error(data.error || 'Session expired. Please sign in again.');
  }
  if (!res.ok) {
    throw new Error(data.error || 'Action failed');
  }
  return data;
}

function logoutLocal() {
  adminState.token = '';
  adminState.user = null;
  localStorage.removeItem('sg_admin_token');
  document.getElementById('adminApp').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
}

function showDashboard(user) {
  adminState.user = user;
  document.getElementById('adminUserLabel').textContent = user.full_name || user.username;
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('adminApp').classList.remove('hidden');
  switchView('overview');
}

const VIEW_TITLES = {
  overview: 'Dashboard Overview',
  bookings: 'Manage Bookings & Reservations',
  availability: 'Date Availability & Slot Blocks',
  menu: 'Restaurant Menu Manager',
  packages: 'Banquet Packages & Pricing',
  gallery: 'Photo Gallery Manager',
  inquiries: 'Customer Inquiries',
  settings: 'Admin Account & Security'
};

window.switchView = async function (viewName) {
  adminState.activeView = viewName;
  document.getElementById('viewTitle').textContent = VIEW_TITLES[viewName] || 'Admin Panel';

  document.querySelectorAll('.side-link').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.admin-view').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
  });

  if (viewName === 'overview') await loadOverview();
  if (viewName === 'bookings') await loadBookings();
  if (viewName === 'availability') await loadBlockedDates();
  if (viewName === 'menu') await loadAdminMenu();
  if (viewName === 'packages') await loadAdminPackages();
  if (viewName === 'gallery') await loadAdminGallery();
  if (viewName === 'inquiries') await loadInquiries();
};

async function loadOverview() {
  const { stats, recentBookings } = await adminFetch('/api/admin/dashboard');
  document.getElementById('kpiGrid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Total Bookings</div>
      <div class="kpi-val">${stats.totalBookings}</div>
    </div>
    <div class="kpi-card kpi-rose">
      <div class="kpi-label">Pending Approval</div>
      <div class="kpi-val">${stats.pendingBookings}</div>
    </div>
    <div class="kpi-card kpi-green">
      <div class="kpi-label">Confirmed Banquets</div>
      <div class="kpi-val">${stats.confirmedBanquets}</div>
    </div>
    <div class="kpi-card kpi-indigo">
      <div class="kpi-label">Estimated Revenue</div>
      <div class="kpi-val">${formatCurrency(stats.estimatedRevenue)}</div>
    </div>
    <div class="kpi-card kpi-green">
      <div class="kpi-label">Active Table Bookings</div>
      <div class="kpi-val">${stats.tableReservations}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Menu Dishes</div>
      <div class="kpi-val">${stats.menuCount}</div>
    </div>
    <div class="kpi-card kpi-rose">
      <div class="kpi-label">Blocked Dates</div>
      <div class="kpi-val">${stats.blockedCount}</div>
    </div>
    <div class="kpi-card kpi-indigo">
      <div class="kpi-label">New Inquiries</div>
      <div class="kpi-val">${stats.newInquiries}</div>
    </div>
  `;

  document.getElementById('recentBookingsWrap').innerHTML = renderBookingsTable(recentBookings, false);
}

function renderBookingsTable(bookings, showControls = true) {
  if (!bookings.length) {
    return '<p class="muted">No bookings found.</p>';
  }
  return `
    <table>
      <thead>
        <tr>
          <th>Ref ID</th>
          <th>Guest</th>
          <th>Type &amp; Space</th>
          <th>Date &amp; Slot</th>
          <th>Guests</th>
          <th>Estimate</th>
          <th>Status</th>
          ${showControls ? '<th>Actions</th>' : ''}
        </tr>
      </thead>
      <tbody>
        ${bookings
          .map(
            (b) => `
          <tr>
            <td><strong>${escapeHtml(b.booking_ref)}</strong></td>
            <td>
              <strong>${escapeHtml(b.customer_name)}</strong><br />
              <small>${escapeHtml(b.customer_phone)}</small>
            </td>
            <td>
              <span class="badge">${escapeHtml(b.booking_type)}</span>
              <div>${escapeHtml(b.event_type)}</div>
              <small>${escapeHtml(b.hall_space)}</small>
            </td>
            <td>
              <strong>${escapeHtml(b.event_date)}</strong><br />
              <small>${escapeHtml(b.time_slot)}</small>
            </td>
            <td>${b.guest_count}</td>
            <td>${b.estimated_amount > 0 ? formatCurrency(b.estimated_amount) : 'À la carte'}</td>
            <td><span class="badge badge-${b.status}">${escapeHtml(b.status)}</span></td>
            ${
              showControls
                ? `
              <td>
                <div class="action-group">
                  ${
                    b.status !== 'confirmed'
                      ? `<button type="button" class="btn btn-sm btn-emerald" onclick="updateBookingStatus(${b.id}, 'confirmed')">Confirm</button>`
                      : ''
                  }
                  ${
                    b.status === 'confirmed'
                      ? `<button type="button" class="btn btn-sm" onclick="updateBookingStatus(${b.id}, 'completed')">Complete</button>`
                      : ''
                  }
                  ${
                    b.status !== 'cancelled'
                      ? `<button type="button" class="btn btn-sm btn-rose" onclick="updateBookingStatus(${b.id}, 'cancelled')">Cancel</button>`
                      : ''
                  }
                  <button type="button" class="btn btn-sm" onclick="deleteBooking(${b.id})">Delete</button>
                </div>
              </td>
            `
                : ''
            }
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

async function loadBookings() {
  const q = document.getElementById('bookingSearch').value.trim();
  const type = document.getElementById('bookingTypeFilter').value;
  const status = document.getElementById('bookingStatusFilter').value;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (type) params.set('type', type);
  if (status) params.set('status', status);

  const { bookings } = await adminFetch(`/api/admin/bookings?${params.toString()}`);
  document.getElementById('bookingsTableWrap').innerHTML = renderBookingsTable(bookings, true);
}

window.updateBookingStatus = async function (id, status) {
  try {
    await adminFetch(`/api/admin/bookings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
    await loadBookings();
  } catch (err) {
    alert(err.message);
  }
};

window.deleteBooking = async function (id) {
  if (!confirm('Permanently delete this booking record?')) return;
  await adminFetch(`/api/admin/bookings/${id}`, { method: 'DELETE' });
  await loadBookings();
};

// Blocked Dates
async function loadBlockedDates() {
  const { blockedDates } = await adminFetch('/api/admin/blocked-dates');
  const wrap = document.getElementById('blockedDatesWrap');
  if (!blockedDates.length) {
    wrap.innerHTML = '<p class="muted">No manually blocked dates. All open dates follow active bookings.</p>';
    return;
  }
  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Slot</th>
          <th>Reason</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${blockedDates
          .map(
            (b) => `
          <tr>
            <td><strong>${escapeHtml(b.block_date)}</strong></td>
            <td>${escapeHtml(b.time_slot)}</td>
            <td>${escapeHtml(b.reason)}</td>
            <td>
              <button type="button" class="btn btn-sm btn-rose" onclick="unblockDate(${b.id})">Unblock</button>
            </td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

window.unblockDate = async function (id) {
  await adminFetch(`/api/admin/blocked-dates/${id}`, { method: 'DELETE' });
  await loadBlockedDates();
};

// Menu Manager
async function loadAdminMenu() {
  const res = await fetch('/api/menu?all=1');
  const { items } = await res.json();
  const wrap = document.getElementById('adminMenuWrap');

  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Dish</th>
          <th>Category</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${items
          .map(
            (item) => `
          <tr>
            <td>
              <strong>${escapeHtml(item.name)}</strong>
              <small style="display:block;color:#5f6675;">${item.is_veg ? '🟢 Veg' : '🔴 Non-Veg'} ${item.is_special ? '• ★ Special' : ''}</small>
            </td>
            <td>${escapeHtml(item.category)}</td>
            <td>
              <span class="badge ${item.is_available ? 'badge-confirmed' : 'badge-cancelled'}">
                ${item.is_available ? 'Available' : 'Hidden'}
              </span>
            </td>
            <td>
              <div class="action-group">
                <button type="button" class="btn btn-sm" onclick="toggleDishAvailability(${item.id}, ${item.is_available ? 0 : 1})">
                  ${item.is_available ? 'Mark Out' : 'Enable'}
                </button>
                <button type="button" class="btn btn-sm btn-rose" onclick="deleteDish(${item.id})">Delete</button>
              </div>
            </td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

window.toggleDishAvailability = async function (id, nextVal) {
  await adminFetch(`/api/admin/menu/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ is_available: nextVal })
  });
  await loadAdminMenu();
};

window.deleteDish = async function (id) {
  if (!confirm('Remove this dish from the restaurant menu?')) return;
  await adminFetch(`/api/admin/menu/${id}`, { method: 'DELETE' });
  await loadAdminMenu();
};

// Packages Manager
async function loadAdminPackages() {
  const res = await fetch('/api/packages');
  const { packages } = await res.json();
  adminState.packages = packages;

  document.getElementById('wiPackage').innerHTML = packages
    .map((p) => `<option value="${p.id}">${escapeHtml(p.name)} (${formatCurrency(p.price_per_plate)}/plate)</option>`)
    .join('');

  const grid = document.getElementById('adminPackagesGrid');
  grid.innerHTML = packages
    .map(
      (p) => `
    <div class="panel-card">
      <h3>${escapeHtml(p.name)}</h3>
      <form onsubmit="savePackage(event, ${p.id})" class="stack-form">
        <div class="form-group">
          <label>Tagline</label>
          <input type="text" id="pkg-tag-${p.id}" value="${escapeHtml(p.tagline)}" />
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>Per Plate (₹)</label>
            <input type="number" id="pkg-plate-${p.id}" value="${p.price_per_plate}" required />
          </div>
          <div class="form-group">
            <label>Base Hall Fee (₹)</label>
            <input type="number" id="pkg-hall-${p.id}" value="${p.base_hall_fee}" required />
          </div>
        </div>
        <div class="form-row-2">
          <div class="form-group">
            <label>Min Guests</label>
            <input type="number" id="pkg-min-${p.id}" value="${p.min_guests}" required />
          </div>
          <div class="form-group">
            <label>Max Guests</label>
            <input type="number" id="pkg-max-${p.id}" value="${p.max_guests}" required />
          </div>
        </div>
        <div class="form-group">
          <label>Features (one per line)</label>
          <textarea id="pkg-feat-${p.id}" rows="4">${escapeHtml(p.features.join('\n'))}</textarea>
        </div>
        <button type="submit" class="btn btn-saffron btn-full">Save Package Changes</button>
      </form>
    </div>
  `
    )
    .join('');
}

window.savePackage = async function (e, id) {
  e.preventDefault();
  const payload = {
    tagline: document.getElementById(`pkg-tag-${id}`).value.trim(),
    price_per_plate: Number(document.getElementById(`pkg-plate-${id}`).value),
    base_hall_fee: Number(document.getElementById(`pkg-hall-${id}`).value),
    min_guests: Number(document.getElementById(`pkg-min-${id}`).value),
    max_guests: Number(document.getElementById(`pkg-max-${id}`).value),
    features: document
      .getElementById(`pkg-feat-${id}`)
      .value.split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  };
  await adminFetch(`/api/admin/packages/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });
  alert('Package updated on live website!');
  await loadAdminPackages();
};

// Gallery Manager
async function loadAdminGallery() {
  const res = await fetch('/api/gallery');
  const { items } = await res.json();
  document.getElementById('adminGalleryList').innerHTML = items
    .map(
      (item) => `
    <div class="gal-admin-card">
      <img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.title)}" />
      <div class="gal-admin-body">
        <div>
          <strong style="font-size:0.86rem;">${escapeHtml(item.title)}</strong>
          <small style="display:block;color:#5f6675;">${escapeHtml(item.category)}</small>
        </div>
        <button type="button" class="btn btn-sm btn-rose" onclick="deleteGalleryItem(${item.id})">Delete</button>
      </div>
    </div>
  `
    )
    .join('');
}

window.deleteGalleryItem = async function (id) {
  if (!confirm('Remove this photo from gallery?')) return;
  await adminFetch(`/api/admin/gallery/${id}`, { method: 'DELETE' });
  await loadAdminGallery();
};

// Inquiries
async function loadInquiries() {
  const { inquiries } = await adminFetch('/api/admin/inquiries');
  const wrap = document.getElementById('adminInquiriesWrap');
  if (!inquiries.length) {
    wrap.innerHTML = '<p class="muted">No customer inquiries yet.</p>';
    return;
  }
  wrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Customer</th>
          <th>Subject &amp; Message</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${inquiries
          .map(
            (inq) => `
          <tr>
            <td>
              <strong>${escapeHtml(inq.name)}</strong><br />
              <small>${escapeHtml(inq.phone)} ${inq.email ? '• ' + escapeHtml(inq.email) : ''}</small>
            </td>
            <td>
              <strong>${escapeHtml(inq.subject)}</strong>
              <div style="color:#5f6675;margin-top:3px;">${escapeHtml(inq.message)}</div>
            </td>
            <td><span class="badge badge-${inq.status}">${escapeHtml(inq.status)}</span></td>
            <td>
              <div class="action-group">
                ${
                  inq.status !== 'resolved'
                    ? `<button type="button" class="btn btn-sm btn-emerald" onclick="resolveInquiry(${inq.id})">Mark Resolved</button>`
                    : ''
                }
                <button type="button" class="btn btn-sm btn-rose" onclick="deleteInquiry(${inq.id})">Delete</button>
              </div>
            </td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

window.resolveInquiry = async function (id) {
  await adminFetch(`/api/admin/inquiries/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'resolved' })
  });
  await loadInquiries();
};

window.deleteInquiry = async function (id) {
  await adminFetch(`/api/admin/inquiries/${id}`, { method: 'DELETE' });
  await loadInquiries();
};

document.addEventListener('DOMContentLoaded', async () => {
  // Login Submit
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('loginError');
    errEl.classList.add('hidden');
    try {
      const data = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: document.getElementById('loginUsername').value.trim(),
          password: document.getElementById('loginPassword').value
        })
      }).then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Login failed');
        return j;
      });
      adminState.token = data.token;
      localStorage.setItem('sg_admin_token', data.token);
      await loadAdminPackages();
      showDashboard(data.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  // Sidebar navigation
  document.getElementById('sidebarNav').addEventListener('click', (e) => {
    const btn = e.target.closest('.side-link');
    if (btn) switchView(btn.dataset.view);
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    try {
      await adminFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    logoutLocal();
  });

  document.getElementById('refreshBookingsBtn').addEventListener('click', loadBookings);
  document.getElementById('bookingSearch').addEventListener('input', loadBookings);
  document.getElementById('bookingTypeFilter').addEventListener('change', loadBookings);
  document.getElementById('bookingStatusFilter').addEventListener('change', loadBookings);

  // Block Date Form
  document.getElementById('blockDateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await adminFetch('/api/admin/blocked-dates', {
      method: 'POST',
      body: JSON.stringify({
        block_date: document.getElementById('blockDateInput').value,
        time_slot: document.getElementById('blockSlotInput').value,
        reason: document.getElementById('blockReasonInput').value.trim() || 'Reserved / Maintenance'
      })
    });
    e.target.reset();
    await loadBlockedDates();
  });

  // Add Menu Dish Form
  document.getElementById('addMenuForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await adminFetch('/api/admin/menu', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('dishName').value.trim(),
        category: document.getElementById('dishCategory').value,
        price: Number(document.getElementById('dishPrice').value),
        is_veg: document.getElementById('dishVeg').checked,
        is_special: document.getElementById('dishSpecial').checked,
        description: document.getElementById('dishDesc').value.trim()
      })
    });
    e.target.reset();
    document.getElementById('dishVeg').checked = true;
    await loadAdminMenu();
  });

  // Add Gallery Photo Form
  document.getElementById('addGalleryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await adminFetch('/api/admin/gallery', {
      method: 'POST',
      body: JSON.stringify({
        title: document.getElementById('galTitle').value.trim(),
        category: document.getElementById('galCategory').value,
        image_url: document.getElementById('galUrl').value.trim(),
        caption: document.getElementById('galCaption').value.trim()
      })
    });
    e.target.reset();
    await loadAdminGallery();
  });

  // Change Password Form
  document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById('passwordAlert');
    try {
      const res = await adminFetch('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({
          new_password: document.getElementById('newAdminPassword').value
        })
      });
      alertEl.textContent = res.message;
      alertEl.className = 'alert success';
      alertEl.classList.remove('hidden');
      e.target.reset();
    } catch (err) {
      alertEl.textContent = err.message;
      alertEl.className = 'alert error';
      alertEl.classList.remove('hidden');
    }
  });

  // Walk-in Modal
  const today = new Date().toISOString().split('T')[0];
  document.getElementById('wiDate').value = today;
  document.getElementById('openWalkinBtn').addEventListener('click', () => {
    document.getElementById('walkinModal').classList.remove('hidden');
  });
  document.getElementById('closeWalkinBtn').addEventListener('click', () => {
    document.getElementById('walkinModal').classList.add('hidden');
  });

  document.getElementById('walkinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('walkinError');
    errEl.classList.add('hidden');
    const type = document.getElementById('wiType').value;
    try {
      await adminFetch('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          booking_type: type,
          status: document.getElementById('wiStatus').value,
          customer_name: document.getElementById('wiName').value.trim(),
          customer_phone: document.getElementById('wiPhone').value.trim(),
          event_date: document.getElementById('wiDate').value,
          time_slot: document.getElementById('wiSlot').value,
          event_type: document.getElementById('wiEvent').value.trim(),
          hall_space: type === 'banquet' ? 'Grand Floral Hall' : 'Royal AC Dining Hall',
          package_id: type === 'banquet' ? document.getElementById('wiPackage').value : null,
          guest_count: Number(document.getElementById('wiGuests').value)
        })
      });
      document.getElementById('walkinModal').classList.add('hidden');
      e.target.reset();
      await switchView('bookings');
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  // Check existing session
  if (adminState.token) {
    try {
      const { user } = await adminFetch('/api/admin/me');
      await loadAdminPackages();
      showDashboard(user);
    } catch {
      logoutLocal();
    }
  }
});
