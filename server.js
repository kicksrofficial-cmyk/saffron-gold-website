const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { db, initDatabase, hashPassword, verifyPassword } = require('./db');

initDatabase();

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function getAuthSession(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const session = db.prepare('SELECT token, username, expires_at FROM sessions WHERE token = ?').get(token);
  if (!session) return null;
  if (Date.now() > session.expires_at) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return session;
}

function requireAdmin(req, res) {
  const session = getAuthSession(req);
  if (!session) {
    sendJson(res, 401, { error: 'Admin authentication required.' });
    return null;
  }
  return session;
}

function slotCategory(timeSlot) {
  const lower = String(timeSlot || '').toLowerCase();
  if (lower.includes('full')) return 'full';
  if (lower.includes('morning')) return 'morning';
  if (lower.includes('evening')) return 'evening';
  return 'other';
}

function checkBanquetConflict(eventDate, timeSlot, excludeBookingId = null) {
  const requested = slotCategory(timeSlot);

  const activeBookings = db.prepare(`
    SELECT id, booking_ref, time_slot, hall_space, status
    FROM bookings
    WHERE booking_type = 'banquet'
      AND event_date = ?
      AND status IN ('pending', 'confirmed')
  `).all(eventDate).filter((b) => (excludeBookingId ? b.id !== excludeBookingId : true));

  const blocks = db.prepare(`
    SELECT id, time_slot, reason
    FROM blocked_dates
    WHERE block_date = ?
  `).all(eventDate);

  for (const b of activeBookings) {
    const existing = slotCategory(b.time_slot);
    if (
      requested === 'full' ||
      existing === 'full' ||
      requested === existing
    ) {
      return `The ${b.time_slot} slot on ${eventDate} is already reserved (${b.status}).`;
    }
  }

  for (const blk of blocks) {
    const existing = slotCategory(blk.time_slot);
    if (
      requested === 'full' ||
      existing === 'full' ||
      requested === existing
    ) {
      return `The ${blk.time_slot} slot on ${eventDate} is blocked by management (${blk.reason}).`;
    }
  }

  return null;
}

function buildAvailabilityForMonth(monthStr) {
  // monthStr: YYYY-MM
  const match = /^(\d{4})-(\d{2})$/.exec(monthStr || '');
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const month = match ? Number(match[2]) : now.getMonth() + 1;
  const paddedMonth = String(month).padStart(2, '0');
  const prefix = `${year}-${paddedMonth}-%`;

  const banquetBookings = db.prepare(`
    SELECT event_date, time_slot, event_type, status
    FROM bookings
    WHERE booking_type = 'banquet'
      AND event_date LIKE ?
      AND status IN ('pending', 'confirmed')
  `).all(prefix);

  const restaurantBookings = db.prepare(`
    SELECT event_date, time_slot, guest_count
    FROM bookings
    WHERE booking_type = 'restaurant'
      AND event_date LIKE ?
      AND status IN ('pending', 'confirmed')
  `).all(prefix);

  const blocks = db.prepare(`
    SELECT block_date, time_slot, reason
    FROM blocked_dates
    WHERE block_date LIKE ?
  `).all(prefix);

  const daysInMonth = new Date(year, month, 0).getDate();
  const days = {};

  for (let day = 1; day <= daysInMonth; day++) {
    const dateKey = `${year}-${paddedMonth}-${String(day).padStart(2, '0')}`;
    let morningBooked = false;
    let eveningBooked = false;
    let blockReason = '';

    for (const b of banquetBookings) {
      if (b.event_date !== dateKey) continue;
      const cat = slotCategory(b.time_slot);
      if (cat === 'full') {
        morningBooked = true;
        eveningBooked = true;
      } else if (cat === 'morning') {
        morningBooked = true;
      } else if (cat === 'evening') {
        eveningBooked = true;
      }
    }

    for (const blk of blocks) {
      if (blk.block_date !== dateKey) continue;
      const cat = slotCategory(blk.time_slot);
      blockReason = blk.reason;
      if (cat === 'full') {
        morningBooked = true;
        eveningBooked = true;
      } else if (cat === 'morning') {
        morningBooked = true;
      } else if (cat === 'evening') {
        eveningBooked = true;
      }
    }

    const diningReservations = restaurantBookings.filter((r) => r.event_date === dateKey);
    const totalDiningGuests = diningReservations.reduce((sum, r) => sum + Number(r.guest_count || 0), 0);

    let banquetStatus = 'available';
    if (morningBooked && eveningBooked) banquetStatus = 'booked';
    else if (morningBooked || eveningBooked) banquetStatus = 'partial';

    days[dateKey] = {
      date: dateKey,
      banquetStatus,
      morningAvailable: !morningBooked,
      eveningAvailable: !eveningBooked,
      fullDayAvailable: !morningBooked && !eveningBooked,
      blockReason,
      diningBookingsCount: diningReservations.length,
      diningSeatsReserved: totalDiningGuests,
      diningCapacity: 80
    };
  }

  return { year, month, days };
}

function generateBookingRef() {
  const num = crypto.randomInt(1000, 9999);
  const year = new Date().getFullYear();
  return `SG-${year}-${num}`;
}

function serveStaticFile(reqPath, res) {
  let cleanPath = reqPath.split('?')[0];
  if (cleanPath === '/') cleanPath = '/index.html';
  if (cleanPath === '/admin') cleanPath = '/admin.html';

  const resolvedPath = path.normalize(path.join(PUBLIC_DIR, cleanPath));
  if (!resolvedPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolvedPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream'
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;
  const method = req.method;

  try {
    // Public API Routes
    if (pathname === '/api/venue-info' && method === 'GET') {
      return sendJson(res, 200, {
        name: 'Saffron Gold Banquet And Restaurant',
        address: 'Nirmala Complex, Vishnupuri, New By Pass Road, Anisabad, Patna - 800002',
        city: 'Patna',
        state: 'Bihar',
        pincode: '800002',
        phone: '+91 74630 28028',
        altPhone: '+91 74630 49049',
        email: 'bookings@saffrongoldpatna.com',
        restaurantHours: '11:30 AM – 11:00 PM (Daily)',
        banquetHours: '10:00 AM – 11:30 PM (Morning / Evening / Full Day)'
      });
    }

    if (pathname === '/api/packages' && method === 'GET') {
      const rows = db.prepare('SELECT * FROM packages ORDER BY price_per_plate ASC').all();
      const packages = rows.map((p) => ({
        ...p,
        features: JSON.parse(p.features || '[]'),
        menu_breakdown: JSON.parse(p.menu_breakdown || '[]')
      }));
      return sendJson(res, 200, { packages });
    }

    if (pathname === '/api/menu' && method === 'GET') {
      const includeUnavailable = reqUrl.searchParams.get('all') === '1';
      const rows = includeUnavailable
        ? db.prepare('SELECT * FROM menu_items ORDER BY category, is_special DESC, name ASC').all()
        : db.prepare('SELECT * FROM menu_items WHERE is_available = 1 ORDER BY category, is_special DESC, name ASC').all();
      return sendJson(res, 200, { items: rows });
    }

    if (pathname === '/api/gallery' && method === 'GET') {
      const items = db.prepare('SELECT * FROM gallery_items ORDER BY is_featured DESC, id ASC').all();
      return sendJson(res, 200, { items });
    }

    if (pathname === '/api/availability' && method === 'GET') {
      const dateParam = reqUrl.searchParams.get('date');
      const monthParam = reqUrl.searchParams.get('month') || (dateParam ? dateParam.slice(0, 7) : '');
      const result = buildAvailabilityForMonth(monthParam);
      if (dateParam && result.days[dateParam]) {
        return sendJson(res, 200, { ...result, selectedDay: result.days[dateParam] });
      }
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/bookings/lookup' && method === 'GET') {
      const ref = (reqUrl.searchParams.get('ref') || '').trim().toUpperCase();
      const phone = (reqUrl.searchParams.get('phone') || '').trim();
      if (!ref && !phone) {
        return sendJson(res, 400, { error: 'Please provide a Booking Reference ID or Phone Number.' });
      }
      let bookings = [];
      if (ref) {
        bookings = db.prepare(`
          SELECT booking_ref, booking_type, customer_name, event_date, time_slot, event_type, hall_space, package_name, guest_count, estimated_amount, status, created_at
          FROM bookings
          WHERE UPPER(booking_ref) = ?
        `).all(ref);
      } else if (phone) {
        const digits = phone.replace(/\D/g, '').slice(-10);
        bookings = db.prepare(`
          SELECT booking_ref, booking_type, customer_name, event_date, time_slot, event_type, hall_space, package_name, guest_count, estimated_amount, status, created_at
          FROM bookings
          WHERE REPLACE(REPLACE(customer_phone, ' ', ''), '+91', '') LIKE ?
          ORDER BY id DESC LIMIT 10
        `).all(`%${digits}`);
      }
      return sendJson(res, 200, { bookings });
    }

    if (pathname === '/api/bookings' && method === 'POST') {
      const body = await readJsonBody(req);
      const bookingType = body.booking_type === 'restaurant' ? 'restaurant' : 'banquet';
      const customerName = String(body.customer_name || '').trim();
      const customerPhone = String(body.customer_phone || '').trim();
      const customerEmail = String(body.customer_email || '').trim();
      const eventDate = String(body.event_date || '').trim();
      const timeSlot = String(body.time_slot || '').trim();
      const eventType = String(body.event_type || (bookingType === 'restaurant' ? 'Family Dining' : 'Wedding Reception')).trim();
      const hallSpace = String(body.hall_space || (bookingType === 'restaurant' ? 'Royal AC Dining Hall' : 'Grand Floral Hall')).trim();
      const guestCount = Math.max(1, parseInt(body.guest_count, 10) || 1);
      const specialRequests = String(body.special_requests || '').trim();

      if (!customerName || !customerPhone || !eventDate || !timeSlot) {
        return sendJson(res, 400, { error: 'Name, phone number, date, and time slot are required.' });
      }

      if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        return sendJson(res, 400, { error: 'Invalid date format. Expected YYYY-MM-DD.' });
      }

      if (bookingType === 'banquet') {
        const conflict = checkBanquetConflict(eventDate, timeSlot);
        if (conflict) {
          return sendJson(res, 409, { error: conflict });
        }
      }

      let packageId = body.package_id ? Number(body.package_id) : null;
      let packageName = bookingType === 'restaurant' ? 'A La Carte Dining' : 'Custom Hall Booking';
      let estimatedAmount = 0;

      if (bookingType === 'banquet' && packageId) {
        const pkg = db.prepare('SELECT * FROM packages WHERE id = ?').get(packageId);
        if (pkg) {
          packageName = pkg.name;
          estimatedAmount = Number(pkg.base_hall_fee) + Number(pkg.price_per_plate) * guestCount;
        }
      }

      let bookingRef = generateBookingRef();
      while (db.prepare('SELECT id FROM bookings WHERE booking_ref = ?').get(bookingRef)) {
        bookingRef = generateBookingRef();
      }

      const createdAt = new Date().toISOString();
      const initialStatus = body.status && getAuthSession(req) ? body.status : 'pending';

      const info = db.prepare(`
        INSERT INTO bookings (
          booking_ref, booking_type, customer_name, customer_phone, customer_email,
          event_date, time_slot, event_type, hall_space, package_id, package_name,
          guest_count, estimated_amount, special_requests, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        bookingRef, bookingType, customerName, customerPhone, customerEmail,
        eventDate, timeSlot, eventType, hallSpace, packageId, packageName,
        guestCount, estimatedAmount, specialRequests, initialStatus, createdAt
      );

      const created = db.prepare('SELECT * FROM bookings WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, {
        message: 'Booking request submitted successfully!',
        booking: created
      });
    }

    if (pathname === '/api/inquiries' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      const email = String(body.email || '').trim();
      const subject = String(body.subject || 'General Inquiry').trim();
      const message = String(body.message || '').trim();

      if (!name || !phone || !message) {
        return sendJson(res, 400, { error: 'Name, phone number, and message are required.' });
      }

      const info = db.prepare(`
        INSERT INTO inquiries (name, phone, email, subject, message, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'new', ?)
      `).run(name, phone, email, subject, message, new Date().toISOString());

      return sendJson(res, 201, {
        message: 'Thank you! Our Anisabad team will contact you shortly.',
        id: info.lastInsertRowid
      });
    }

    // Admin Auth Routes
    if (pathname === '/api/admin/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');

      const user = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return sendJson(res, 401, { error: 'Invalid username or password.' });
      }

      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
      db.prepare('INSERT INTO sessions (token, username, expires_at) VALUES (?, ?, ?)').run(token, user.username, expiresAt);

      return sendJson(res, 200, {
        token,
        user: { username: user.username, full_name: user.full_name }
      });
    }

    if (pathname === '/api/admin/logout' && method === 'POST') {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (token) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      }
      return sendJson(res, 200, { message: 'Logged out.' });
    }

    if (pathname === '/api/admin/me' && method === 'GET') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const user = db.prepare('SELECT username, full_name FROM admin_users WHERE username = ?').get(session.username);
      return sendJson(res, 200, { user });
    }

    if (pathname === '/api/admin/change-password' && method === 'POST') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const newPassword = String(body.new_password || '');
      if (newPassword.length < 6) {
        return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
      }
      db.prepare('UPDATE admin_users SET password_hash = ? WHERE username = ?')
        .run(hashPassword(newPassword), session.username);
      return sendJson(res, 200, { message: 'Admin password updated successfully.' });
    }

    // Admin Dashboard & CRUD Routes
    if (pathname === '/api/admin/dashboard' && method === 'GET') {
      const session = requireAdmin(req, res);
      if (!session) return;

      const totalBookings = db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
      const pendingBookings = db.prepare("SELECT COUNT(*) AS count FROM bookings WHERE status = 'pending'").get().count;
      const confirmedBanquets = db.prepare("SELECT COUNT(*) AS count FROM bookings WHERE booking_type = 'banquet' AND status = 'confirmed'").get().count;
      const tableReservations = db.prepare("SELECT COUNT(*) AS count FROM bookings WHERE booking_type = 'restaurant' AND status IN ('pending', 'confirmed')").get().count;
      const menuCount = db.prepare('SELECT COUNT(*) AS count FROM menu_items').get().count;
      const blockedCount = db.prepare('SELECT COUNT(*) AS count FROM blocked_dates').get().count;
      const newInquiries = db.prepare("SELECT COUNT(*) AS count FROM inquiries WHERE status = 'new'").get().count;
      const revenueRow = db.prepare("SELECT COALESCE(SUM(estimated_amount), 0) AS total FROM bookings WHERE status IN ('confirmed', 'completed')").get();
      const recentBookings = db.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 6').all();

      return sendJson(res, 200, {
        stats: {
          totalBookings,
          pendingBookings,
          confirmedBanquets,
          tableReservations,
          menuCount,
          blockedCount,
          newInquiries,
          estimatedRevenue: revenueRow.total
        },
        recentBookings
      });
    }

    if (pathname === '/api/admin/bookings' && method === 'GET') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const status = reqUrl.searchParams.get('status') || '';
      const type = reqUrl.searchParams.get('type') || '';
      const q = (reqUrl.searchParams.get('q') || '').trim().toLowerCase();

      let rows = db.prepare('SELECT * FROM bookings ORDER BY event_date ASC, id DESC').all();
      if (status) rows = rows.filter((r) => r.status === status);
      if (type) rows = rows.filter((r) => r.booking_type === type);
      if (q) {
        rows = rows.filter((r) =>
          r.customer_name.toLowerCase().includes(q) ||
          r.customer_phone.toLowerCase().includes(q) ||
          r.booking_ref.toLowerCase().includes(q) ||
          r.event_type.toLowerCase().includes(q)
        );
      }
      return sendJson(res, 200, { bookings: rows });
    }

    const bookingMatch = /^\/api\/admin\/bookings\/(\d+)$/.exec(pathname);
    if (bookingMatch) {
      const session = requireAdmin(req, res);
      if (!session) return;
      const id = Number(bookingMatch[1]);
      const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Booking not found.' });

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const nextStatus = body.status || existing.status;
        if (
          existing.booking_type === 'banquet' &&
          (nextStatus === 'confirmed' || nextStatus === 'pending') &&
          existing.status === 'cancelled'
        ) {
          const conflict = checkBanquetConflict(existing.event_date, existing.time_slot, id);
          if (conflict) return sendJson(res, 409, { error: conflict });
        }
        db.prepare(`
          UPDATE bookings
          SET status = ?, special_requests = ?, guest_count = ?, estimated_amount = ?
          WHERE id = ?
        `).run(
          nextStatus,
          body.special_requests !== undefined ? String(body.special_requests) : existing.special_requests,
          body.guest_count !== undefined ? Number(body.guest_count) : existing.guest_count,
          body.estimated_amount !== undefined ? Number(body.estimated_amount) : existing.estimated_amount,
          id
        );
        return sendJson(res, 200, { booking: db.prepare('SELECT * FROM bookings WHERE id = ?').get(id) });
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
        return sendJson(res, 200, { message: 'Booking deleted.' });
      }
    }

    if (pathname === '/api/admin/blocked-dates' && method === 'GET') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const rows = db.prepare('SELECT * FROM blocked_dates ORDER BY block_date ASC').all();
      return sendJson(res, 200, { blockedDates: rows });
    }

    if (pathname === '/api/admin/blocked-dates' && method === 'POST') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const blockDate = String(body.block_date || '').trim();
      const timeSlot = String(body.time_slot || 'Full Day (10 AM - 11:30 PM)').trim();
      const reason = String(body.reason || 'Offline VIP / Maintenance').trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(blockDate)) {
        return sendJson(res, 400, { error: 'Valid block_date (YYYY-MM-DD) is required.' });
      }

      const info = db.prepare(`
        INSERT INTO blocked_dates (block_date, time_slot, reason, created_at)
        VALUES (?, ?, ?, ?)
      `).run(blockDate, timeSlot, reason, new Date().toISOString());

      return sendJson(res, 201, {
        blockedDate: db.prepare('SELECT * FROM blocked_dates WHERE id = ?').get(info.lastInsertRowid)
      });
    }

    const blockMatch = /^\/api\/admin\/blocked-dates\/(\d+)$/.exec(pathname);
    if (blockMatch && method === 'DELETE') {
      const session = requireAdmin(req, res);
      if (!session) return;
      db.prepare('DELETE FROM blocked_dates WHERE id = ?').run(Number(blockMatch[1]));
      return sendJson(res, 200, { message: 'Date unblocked.' });
    }

    if (pathname === '/api/admin/menu' && method === 'POST') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const category = String(body.category || 'Royal Main Course').trim();
      const price = Number(body.price) || 0;
      const isVeg = body.is_veg ? 1 : 0;
      const isSpecial = body.is_special ? 1 : 0;
      const isAvailable = body.is_available !== false && body.is_available !== 0 ? 1 : 0;
      const description = String(body.description || '').trim();

      if (!name) {
        return sendJson(res, 400, { error: 'Dish name is required.' });
      }

      const info = db.prepare(`
        INSERT INTO menu_items (name, category, price, is_veg, is_special, is_available, description)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(name, category, price, isVeg, isSpecial, isAvailable, description);

      return sendJson(res, 201, {
        item: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(info.lastInsertRowid)
      });
    }

    const menuMatch = /^\/api\/admin\/menu\/(\d+)$/.exec(pathname);
    if (menuMatch) {
      const session = requireAdmin(req, res);
      if (!session) return;
      const id = Number(menuMatch[1]);
      const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Menu item not found.' });

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        db.prepare(`
          UPDATE menu_items
          SET name = ?, category = ?, price = ?, is_veg = ?, is_special = ?, is_available = ?, description = ?
          WHERE id = ?
        `).run(
          body.name !== undefined ? String(body.name).trim() : existing.name,
          body.category !== undefined ? String(body.category).trim() : existing.category,
          body.price !== undefined ? Number(body.price) : existing.price,
          body.is_veg !== undefined ? (body.is_veg ? 1 : 0) : existing.is_veg,
          body.is_special !== undefined ? (body.is_special ? 1 : 0) : existing.is_special,
          body.is_available !== undefined ? (body.is_available ? 1 : 0) : existing.is_available,
          body.description !== undefined ? String(body.description).trim() : existing.description,
          id
        );
        return sendJson(res, 200, { item: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id) });
      }

      if (method === 'DELETE') {
        db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
        return sendJson(res, 200, { message: 'Menu item removed.' });
      }
    }

    const pkgMatch = /^\/api\/admin\/packages\/(\d+)$/.exec(pathname);
    if (pkgMatch && method === 'PATCH') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const id = Number(pkgMatch[1]);
      const existing = db.prepare('SELECT * FROM packages WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Package not found.' });

      const body = await readJsonBody(req);
      const featuresStr = Array.isArray(body.features)
        ? JSON.stringify(body.features)
        : existing.features;

      db.prepare(`
        UPDATE packages
        SET name = ?, tagline = ?, price_per_plate = ?, base_hall_fee = ?, min_guests = ?, max_guests = ?, features = ?, is_popular = ?
        WHERE id = ?
      `).run(
        body.name !== undefined ? String(body.name).trim() : existing.name,
        body.tagline !== undefined ? String(body.tagline).trim() : existing.tagline,
        body.price_per_plate !== undefined ? Number(body.price_per_plate) : existing.price_per_plate,
        body.base_hall_fee !== undefined ? Number(body.base_hall_fee) : existing.base_hall_fee,
        body.min_guests !== undefined ? Number(body.min_guests) : existing.min_guests,
        body.max_guests !== undefined ? Number(body.max_guests) : existing.max_guests,
        featuresStr,
        body.is_popular !== undefined ? (body.is_popular ? 1 : 0) : existing.is_popular,
        id
      );
      const updated = db.prepare('SELECT * FROM packages WHERE id = ?').get(id);
      return sendJson(res, 200, {
        package: {
          ...updated,
          features: JSON.parse(updated.features || '[]'),
          menu_breakdown: JSON.parse(updated.menu_breakdown || '[]')
        }
      });
    }

    if (pathname === '/api/admin/gallery' && method === 'POST') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim();
      const category = String(body.category || 'Decor').trim();
      const imageUrl = String(body.image_url || '').trim();
      const caption = String(body.caption || '').trim();

      if (!title || !imageUrl) {
        return sendJson(res, 400, { error: 'Title and image URL are required.' });
      }
      const info = db.prepare(`
        INSERT INTO gallery_items (title, category, image_url, caption, is_featured)
        VALUES (?, ?, ?, ?, 1)
      `).run(title, category, imageUrl, caption);
      return sendJson(res, 201, { item: db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(info.lastInsertRowid) });
    }

    const galleryMatch = /^\/api\/admin\/gallery\/(\d+)$/.exec(pathname);
    if (galleryMatch && method === 'DELETE') {
      const session = requireAdmin(req, res);
      if (!session) return;
      db.prepare('DELETE FROM gallery_items WHERE id = ?').run(Number(galleryMatch[1]));
      return sendJson(res, 200, { message: 'Gallery item deleted.' });
    }

    if (pathname === '/api/admin/inquiries' && method === 'GET') {
      const session = requireAdmin(req, res);
      if (!session) return;
      const inquiries = db.prepare('SELECT * FROM inquiries ORDER BY id DESC').all();
      return sendJson(res, 200, { inquiries });
    }

    const inquiryMatch = /^\/api\/admin\/inquiries\/(\d+)$/.exec(pathname);
    if (inquiryMatch) {
      const session = requireAdmin(req, res);
      if (!session) return;
      const id = Number(inquiryMatch[1]);
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        db.prepare('UPDATE inquiries SET status = ? WHERE id = ?').run(String(body.status || 'resolved'), id);
        return sendJson(res, 200, { inquiry: db.prepare('SELECT * FROM inquiries WHERE id = ?').get(id) });
      }
      if (method === 'DELETE') {
        db.prepare('DELETE FROM inquiries WHERE id = ?').run(id);
        return sendJson(res, 200, { message: 'Inquiry deleted.' });
      }
    }

    // Serve static files
    if (method === 'GET') {
      return serveStaticFile(pathname, res);
    }

    sendJson(res, 404, { error: 'Route not found.' });
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, () => {
  console.log(`Saffron Gold Banquet & Restaurant server running at http://localhost:${PORT}`);
  console.log(`Admin Panel available at http://localhost:${PORT}/admin`);
});
