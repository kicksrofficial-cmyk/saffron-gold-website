const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'saffron_gold.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, originalHash] = stored.split(':');
  if (!salt || !originalHash) return false;
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(originalHash, 'hex'));
}

function initDatabase() {
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      booking_ref TEXT UNIQUE NOT NULL,
      booking_type TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT DEFAULT '',
      event_date TEXT NOT NULL,
      time_slot TEXT NOT NULL,
      event_type TEXT NOT NULL,
      hall_space TEXT NOT NULL,
      package_id INTEGER,
      package_name TEXT DEFAULT '',
      guest_count INTEGER NOT NULL,
      estimated_amount INTEGER DEFAULT 0,
      special_requests TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocked_dates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_date TEXT NOT NULL,
      time_slot TEXT NOT NULL,
      reason TEXT DEFAULT 'Reserved / Maintenance',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      price INTEGER NOT NULL,
      is_veg INTEGER DEFAULT 1,
      is_special INTEGER DEFAULT 0,
      is_available INTEGER DEFAULT 1,
      description TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS packages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tagline TEXT DEFAULT '',
      price_per_plate INTEGER NOT NULL,
      base_hall_fee INTEGER NOT NULL,
      min_guests INTEGER DEFAULT 50,
      max_guests INTEGER DEFAULT 500,
      theme_color TEXT DEFAULT 'gold',
      features TEXT NOT NULL,
      menu_breakdown TEXT DEFAULT '[]',
      is_popular INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS gallery_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      image_url TEXT NOT NULL,
      caption TEXT DEFAULT '',
      is_featured INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      subject TEXT DEFAULT 'General Inquiry',
      message TEXT NOT NULL,
      status TEXT DEFAULT 'new',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);

  // Safely migrate existing databases to include menu_breakdown column
  const pkgColumns = db.prepare("PRAGMA table_info(packages)").all();
  if (!pkgColumns.some((c) => c.name === 'menu_breakdown')) {
    db.exec("ALTER TABLE packages ADD COLUMN menu_breakdown TEXT DEFAULT '[]'");
  }

  seedInitialData();
}

function formatDateOffset(daysOffset) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().split('T')[0];
}

const PDF_PACKAGES = [
  {
    name: 'Package - 499',
    tagline: 'Pure Veg Celebration Feast • Ideal for Birthdays, Engagements & Family Functions',
    price_per_plate: 499,
    base_hall_fee: 15000,
    min_guests: 50,
    max_guests: 300,
    theme_color: 'emerald',
    is_popular: 0,
    features: [
      'Welcome Drinks (Any 2): Coffee, Tea, Cold Drink, Soup',
      'Starter (Any 1) & Live Counter (Any 1): Chowmein, Manchurian, Golgappa, Tikki Chaat',
      'Main Course Veg (Any 2) + Dal (Any 1) + Rice (Any 1)',
      'Breads (Any 2) + Accompaniments (Any 3)',
      'Dessert (Any 1): Gulabjamun, Rasgulla, Ice-Cream'
    ],
    menu_breakdown: [
      { section: 'Welcome Drinks', choose: 2, items: ['Hot Coffee', 'Tea', 'Cold Drink', 'Soup'] },
      { section: 'Starter', choose: 1, items: ['Paneer Chilly', 'Honey Chilly Potato', 'Hara Bhara Kebab', 'Baby Corn Chilly'] },
      { section: 'Main Course (Veg)', choose: 2, items: ['Matar Paneer', 'Mix Veg.', 'Palak Paneer', 'Dum Aloo', 'Seasonal Veg. (Aloo Parwal / Aloo Gobi)'] },
      { section: 'Dal', choose: 1, items: ['Dal Tadka', 'Dal Fry', 'Dal Makhani'] },
      { section: 'Rice', choose: 1, items: ['Steam Rice', 'Jeera Rice', 'Pea Pulao', 'Veg. Pulao'] },
      { section: 'Breads', choose: 2, items: ['Tandoori Butter Naan', 'Tandoori Roti', 'Plain Puri', 'Palak Puri'] },
      { section: 'Accompaniments', choose: 3, items: ['Green Salad', 'Papad', 'Mix Pickles', 'Green Chutney', 'Tomato Chutney', 'Mix Raita'] },
      { section: 'Dessert', choose: 1, items: ['Gulabjamun', 'Rasgulla', 'Ice-Cream'] },
      { section: 'Live Counter', choose: 1, items: ['Veg. Chowmein', 'Veg. Manchurian', 'Golgappa / Panipuri', 'Tikki Chhat'] }
    ]
  },
  {
    name: 'Package - 699',
    tagline: 'Grand Veg Banquet Spread • Most Chosen for Weddings, Mehndi & Receptions',
    price_per_plate: 699,
    base_hall_fee: 20000,
    min_guests: 100,
    max_guests: 450,
    theme_color: 'saffron',
    is_popular: 1,
    features: [
      'Welcome Drinks (Any 2): Coffee, Tea, Jal Jeera, Cold Drink, Soup',
      'Starters (Any 2) & Live Counters (Any 2) incl. Pav Bhaji & Golgappa',
      'Main Course Veg (Any 2) incl. Kadhai Paneer, Paneer Do Pyaza & Matar Mushroom',
      'Dal (Any 1) + Rice (Any 2) + Breads (Any 2) incl. Garlic Naan',
      'Accompaniments (Any 4) incl. Dahi Bada + Desserts (Any 2) incl. Halwa'
    ],
    menu_breakdown: [
      { section: 'Welcome Drinks', choose: 2, items: ['Hot Coffee', 'Tea', 'Jal Jeera', 'Cold Drink', 'Soup'] },
      { section: 'Starter', choose: 2, items: ['Paneer Chilly', 'Honey Chilly Potato', 'Hara Bhara Kebab', 'Baby Corn Chilly'] },
      { section: 'Main Course (Veg)', choose: 2, items: ['Kadhai Paneer', 'Matar Paneer', 'Mix Veg.', 'Veg. Kofta', 'Palak Paneer', 'Dum Aloo', 'Paneer Do Pyaza', 'Matar Mushroom', 'Seasonal Veg. (Aloo Parwal / Aloo Gobi)'] },
      { section: 'Dal', choose: 1, items: ['Dal Tadka', 'Dal Fry', 'Dal Makhani'] },
      { section: 'Rice', choose: 2, items: ['Steam Rice', 'Jeera Rice', 'Pea Pulao', 'Veg. Pulao'] },
      { section: 'Breads', choose: 2, items: ['Tandoori Butter Naan', 'Tandoori Roti', 'Garlic Naan', 'Plain Puri', 'Palak Puri'] },
      { section: 'Accompaniments', choose: 4, items: ['Green Salad', 'Papad', 'Mix Pickles', 'Green Chutney', 'Tomato Chutney', 'Boondi Raita', 'Mix Raita', 'Dahi Bada'] },
      { section: 'Dessert', choose: 2, items: ['Gulabjamun', 'Rasgulla', 'Ice-Cream', 'Gajar Halwa', 'Moong Dal Halwa'] },
      { section: 'Live Counter', choose: 2, items: ['Veg. Chowmein', 'Veg. Manchurian', 'Golgappa / Panipuri', 'Tikki Chhat', 'Pav Bhaji'] }
    ]
  },
  {
    name: 'Package - 999',
    tagline: 'Royal Veg & Non-Veg Banquet Feast • Complete Wedding & VIP Reception Menu',
    price_per_plate: 999,
    base_hall_fee: 25000,
    min_guests: 100,
    max_guests: 600,
    theme_color: 'magenta',
    is_popular: 0,
    features: [
      'Welcome Drinks (Any 2) + Veg Starters (Any 2)',
      'Main Course Veg (Any 2) + Non-Veg (Any 2): Fish Fry, Fish Curry, Chicken Curry',
      'Dal (Any 1) + Rice (Any 2) + Breads (Any 2) incl. Garlic Naan',
      'Accompaniments (Any 4) incl. Boondi Raita, Mix Raita & Dahi Bada',
      'Desserts (Any 2) incl. Gajar/Moong Dal Halwa + Live Counters (Any 2)'
    ],
    menu_breakdown: [
      { section: 'Welcome Drinks', choose: 2, items: ['Hot Coffee', 'Tea', 'Jal Jeera', 'Cold Drink', 'Soup'] },
      { section: 'Starter', choose: 2, items: ['Paneer Chilly', 'Honey Chilly Potato', 'Hara Bhara Kebab', 'Baby Corn Chilly'] },
      { section: 'Main Course (Veg)', choose: 2, items: ['Kadhai Paneer', 'Matar Paneer', 'Mix Veg.', 'Veg. Kofta', 'Palak Paneer', 'Dum Aloo', 'Paneer Do Pyaza', 'Matar Mushroom', 'Seasonal Veg. (Aloo Parwal / Aloo Gobi)'] },
      { section: 'Main Course (Non-Veg)', choose: 2, items: ['Fish Fry', 'Fish Curry', 'Chicken Curry'] },
      { section: 'Dal', choose: 1, items: ['Dal Tadka', 'Dal Fry', 'Dal Makhani'] },
      { section: 'Rice', choose: 2, items: ['Steam Rice', 'Jeera Rice', 'Pea Pulao', 'Veg. Pulao'] },
      { section: 'Breads', choose: 2, items: ['Tandoori Butter Naan', 'Tandoori Roti', 'Garlic Naan', 'Plain Puri', 'Palak Puri'] },
      { section: 'Accompaniments', choose: 4, items: ['Green Salad', 'Papad', 'Mix Pickles', 'Green Chutney', 'Tomato Chutney', 'Boondi Raita', 'Mix Raita', 'Dahi Bada'] },
      { section: 'Dessert', choose: 2, items: ['Gulabjamun', 'Rasgulla', 'Ice-Cream', 'Gajar Halwa', 'Moong Dal Halwa'] },
      { section: 'Live Counter', choose: 2, items: ['Veg. Chowmein', 'Veg. Manchurian', 'Golgappa / Panipuri', 'Tikki Chhat', 'Pav Bhaji'] }
    ]
  }
];

function seedInitialData() {
  // 1. Admin user
  const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admin_users').get().count;
  if (adminCount === 0) {
    db.prepare('INSERT INTO admin_users (username, password_hash, full_name) VALUES (?, ?, ?)')
      .run('admin', hashPassword('saffron@2026'), 'Saffron Gold Manager');
  }

  // 2. Banquet Packages (sync PDF packages if empty or still on initial placeholder names)
  const existingPkgs = db.prepare('SELECT id, name, menu_breakdown FROM packages ORDER BY id ASC').all();
  const isLegacyPlaceholder =
    existingPkgs.length === 3 &&
    existingPkgs[0].name === 'Silver Celebration' &&
    existingPkgs[1].name === 'Saffron Gold Royal';

  if (existingPkgs.length === 0) {
    const insertPkg = db.prepare(`
      INSERT INTO packages (name, tagline, price_per_plate, base_hall_fee, min_guests, max_guests, theme_color, features, menu_breakdown, is_popular)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of PDF_PACKAGES) {
      insertPkg.run(
        p.name,
        p.tagline,
        p.price_per_plate,
        p.base_hall_fee,
        p.min_guests,
        p.max_guests,
        p.theme_color,
        JSON.stringify(p.features),
        JSON.stringify(p.menu_breakdown),
        p.is_popular
      );
    }
  } else if (isLegacyPlaceholder) {
    const updatePkg = db.prepare(`
      UPDATE packages
      SET name = ?, tagline = ?, price_per_plate = ?, base_hall_fee = ?, min_guests = ?, max_guests = ?, theme_color = ?, features = ?, menu_breakdown = ?, is_popular = ?
      WHERE id = ?
    `);
    PDF_PACKAGES.forEach((p, idx) => {
      updatePkg.run(
        p.name,
        p.tagline,
        p.price_per_plate,
        p.base_hall_fee,
        p.min_guests,
        p.max_guests,
        p.theme_color,
        JSON.stringify(p.features),
        JSON.stringify(p.menu_breakdown),
        p.is_popular,
        existingPkgs[idx].id
      );
    });
  }

  // 3. Restaurant Menu Items (strictly matching items from the uploaded menu lists, no prices)
  const menuCount = db.prepare('SELECT COUNT(*) AS count FROM menu_items').get().count;
  const hasLegacyMenu = db.prepare("SELECT COUNT(*) AS count FROM menu_items WHERE name = 'Saffron Paneer Tikka'").get().count > 0;
  if (menuCount === 0 || hasLegacyMenu) {
    if (hasLegacyMenu) {
      db.exec('DELETE FROM menu_items');
    }
    const insertMenu = db.prepare(`
      INSERT INTO menu_items (name, category, price, is_veg, is_special, is_available, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const items = [
      // Welcome Drinks
      ['Hot Coffee', 'Welcome Drinks', 0, 1, 0, 1, 'Freshly brewed hot coffee served to welcome your guests.'],
      ['Tea', 'Welcome Drinks', 0, 1, 0, 1, 'Classic Indian hot masala & milk tea.'],
      ['Jal Jeera', 'Welcome Drinks', 0, 1, 1, 1, 'Refreshing cumin & mint spiced cooler.'],
      ['Cold Drink', 'Welcome Drinks', 0, 1, 0, 1, 'Chilled soft drinks & aerated beverages.'],
      ['Soup', 'Welcome Drinks', 0, 1, 0, 1, 'Hot chef-special vegetarian soup.'],

      // Starter
      ['Paneer Chilly', 'Starter', 0, 1, 1, 1, 'Crispy cottage cheese tossed in spicy Indo-Chinese chilli sauce.'],
      ['Honey Chilly Potato', 'Starter', 0, 1, 1, 1, 'Crispy potato fingers glazed with honey, chilli, and sesame.'],
      ['Hara Bhara Kebab', 'Starter', 0, 1, 0, 1, 'Spinach, green pea, and potato patties pan-seared crisp.'],
      ['Baby Corn Chilly', 'Starter', 0, 1, 0, 1, 'Golden fried baby corn tossed with bell peppers and spices.'],

      // Main Course (Veg)
      ['Kadhai Paneer', 'Main Course (Veg)', 0, 1, 1, 1, 'Paneer cubes cooked with capsicum, tomatoes, and roasted kadhai spices.'],
      ['Matar Paneer', 'Main Course (Veg)', 0, 1, 0, 1, 'Cottage cheese and green peas simmered in spiced tomato-onion gravy.'],
      ['Mix Veg.', 'Main Course (Veg)', 0, 1, 0, 1, 'Assorted seasonal vegetables cooked in rich homestyle masala.'],
      ['Veg. Kofta', 'Main Course (Veg)', 0, 1, 0, 1, 'Soft vegetable dumplings served in creamy spiced curry.'],
      ['Palak Paneer', 'Main Course (Veg)', 0, 1, 0, 1, 'Cottage cheese cubes simmered in smooth tempered spinach gravy.'],
      ['Dum Aloo', 'Main Course (Veg)', 0, 1, 0, 1, 'Baby potatoes slow-cooked in aromatic Kashmiri-style gravy.'],
      ['Paneer Do Pyaza', 'Main Course (Veg)', 0, 1, 1, 1, 'Paneer cooked with double onions, tomatoes, and whole spices.'],
      ['Matar Mushroom', 'Main Course (Veg)', 0, 1, 0, 1, 'Tender mushrooms and green peas in rich masala gravy.'],
      ['Seasonal Veg. (Aloo Parwal / Aloo Gobi)', 'Main Course (Veg)', 0, 1, 0, 1, 'Traditional seasonal preparation of Aloo Parwal or Aloo Gobi.'],

      // Main Course (Non-Veg)
      ['Fish Fry', 'Main Course (Non-Veg)', 0, 0, 1, 1, 'Crispy golden spiced marinated fish fillets.'],
      ['Fish Curry', 'Main Course (Non-Veg)', 0, 0, 1, 1, 'Traditional homestyle fish simmered in mustard-tomato curry.'],
      ['Chicken Curry', 'Main Course (Non-Veg)', 0, 0, 1, 1, 'Tender chicken cooked in rich aromatic Indian spices.'],

      // Dal
      ['Dal Tadka', 'Dal', 0, 1, 0, 1, 'Yellow lentils tempered with desi ghee, cumin, and garlic.'],
      ['Dal Fry', 'Dal', 0, 1, 0, 1, 'Classic spiced yellow dal finished with onion-tomato tadka.'],
      ['Dal Makhani', 'Dal', 0, 1, 1, 1, 'Slow-simmered black lentils enriched with butter and cream.'],

      // Rice
      ['Steam Rice', 'Rice', 0, 1, 0, 1, 'Fluffy steamed long-grain basmati rice.'],
      ['Jeera Rice', 'Rice', 0, 1, 0, 1, 'Basmati rice tempered with roasted cumin seeds and ghee.'],
      ['Pea Pulao', 'Rice', 0, 1, 0, 1, 'Fragrant basmati pulao cooked with sweet green peas.'],
      ['Veg. Pulao', 'Rice', 0, 1, 1, 1, 'Aromatic basmati rice cooked with mixed vegetables and mild spices.'],

      // Breads
      ['Tandoori Butter Naan', 'Breads', 0, 1, 1, 1, 'Soft clay-oven naan brushed with melted butter.'],
      ['Tandoori Roti', 'Breads', 0, 1, 0, 1, 'Whole wheat roti baked crisp in the tandoor.'],
      ['Garlic Naan', 'Breads', 0, 1, 1, 1, 'Tandoori naan topped with roasted garlic and coriander.'],
      ['Plain Puri', 'Breads', 0, 1, 0, 1, 'Hot puffed golden whole-wheat puris.'],
      ['Palak Puri', 'Breads', 0, 1, 0, 1, 'Spinach-infused crispy puffed puris.'],

      // Accompaniments
      ['Green Salad', 'Accompaniments', 0, 1, 0, 1, 'Freshly sliced cucumber, tomato, onion, carrot, and lemon.'],
      ['Papad', 'Accompaniments', 0, 1, 0, 1, 'Crispy roasted & fried papad.'],
      ['Mix Pickles', 'Accompaniments', 0, 1, 0, 1, 'Traditional tangy Indian mixed pickle.'],
      ['Green Chutney', 'Accompaniments', 0, 1, 0, 1, 'Fresh coriander and mint chutney.'],
      ['Tomato Chutney', 'Accompaniments', 0, 1, 0, 1, 'Sweet & tangy spiced tomato chutney.'],
      ['Boondi Raita', 'Accompaniments', 0, 1, 0, 1, 'Chilled curd topped with crispy salted boondi and cumin.'],
      ['Mix Raita', 'Accompaniments', 0, 1, 0, 1, 'Refreshing yogurt blended with cucumber, onion, and spices.'],
      ['Dahi Bada', 'Accompaniments', 0, 1, 1, 1, 'Soft lentil dumplings soaked in creamy yogurt and chutneys.'],

      // Dessert
      ['Gulabjamun', 'Dessert', 0, 1, 1, 1, 'Warm khoya dumplings served in rose-flavored sugar syrup.'],
      ['Rasgulla', 'Dessert', 0, 1, 0, 1, 'Soft spongy cottage cheese balls in light sugar syrup.'],
      ['Ice-Cream', 'Dessert', 0, 1, 0, 1, 'Chilled creamy ice cream scoop.'],
      ['Gajar Halwa', 'Dessert', 0, 1, 1, 1, 'Slow-cooked carrot halwa garnished with khoya and dry fruits.'],
      ['Moong Dal Halwa', 'Dessert', 0, 1, 1, 1, 'Rich royal moong dal halwa cooked in pure desi ghee.'],

      // Live Counter
      ['Veg. Chowmein', 'Live Counter', 0, 1, 0, 1, 'Wok-tossed street-style vegetable noodles served hot.'],
      ['Veg. Manchurian', 'Live Counter', 0, 1, 0, 1, 'Crispy veg balls tossed in tangy Manchurian gravy.'],
      ['Golgappa / Panipuri', 'Live Counter', 0, 1, 1, 1, 'Crispy puris with spiced potato filling and tangy mint water.'],
      ['Tikki Chhat', 'Live Counter', 0, 1, 1, 1, 'Crispy aloo tikki topped with curd, chutneys, and sev.'],
      ['Pav Bhaji', 'Live Counter', 0, 1, 1, 1, 'Buttered pav served hot with spiced Mumbai-style bhaji.']
    ];
    for (const item of items) {
      insertMenu.run(...item);
    }
  }

  // 4. Gallery Items (using the exact uploaded venue photos)
  const galleryCount = db.prepare('SELECT COUNT(*) AS count FROM gallery_items').get().count;
  if (galleryCount === 0) {
    const insertGallery = db.prepare(`
      INSERT INTO gallery_items (title, category, image_url, caption, is_featured)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertGallery.run(
      'Grand Floral Wedding & Reception Stage',
      'Banquet Stage',
      '/images/banquet-floral-stage.jpg',
      'Ornate carved wooden royal sofa framed by pink & white rose arches, warm cove ceiling lighting, and Shubh Labh Ganesha jaali panels.',
      1
    );
    insertGallery.run(
      'Vibrant Mehndi & Haldi Celebration Stage',
      'Mehndi & Haldi',
      '/images/banquet-mehndi-stage.jpg',
      'Festive yellow & emerald drapes, marigold flower curtains, royal red velvet throne, and colorful Rajasthani umbrella decor.',
      1
    );
    insertGallery.run(
      'Black & Gold Marble Welcome Corridor',
      'Lobby & Reception',
      '/images/lobby-corridor.jpg',
      'High-gloss black gold-veined marble walkway with festive balloon arches and crimson false-ceiling LED accents.',
      1
    );
    insertGallery.run(
      'Illuminated Reception & Guest Concierge',
      'Lobby & Reception',
      '/images/reception-desk.jpg',
      'Dedicated guest welcome desk featuring stone-clad feature wall, glowing floral light panels, and round-the-clock hospitality.',
      1
    );
  }

  // 5. Sample Bookings (so live availability & admin panel immediately showcase rich functionality)
  const bookingCount = db.prepare('SELECT COUNT(*) AS count FROM bookings').get().count;
  if (bookingCount === 0) {
    const insertBooking = db.prepare(`
      INSERT INTO bookings (booking_ref, booking_type, customer_name, customer_phone, customer_email, event_date, time_slot, event_type, hall_space, package_id, package_name, guest_count, estimated_amount, special_requests, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    insertBooking.run(
      'SG-2026-1001',
      'banquet',
      'Rajeshwar Singh',
      '9835011223',
      'rajeshwar.singh@example.com',
      formatDateOffset(3),
      'Evening (6 PM - 11:30 PM)',
      'Wedding Reception',
      'Grand Floral Hall',
      2,
      'Saffron Gold Royal',
      250,
      237250,
      'Pink & white rose arch floral theme with live chaat counter.',
      'confirmed',
      now
    );
    insertBooking.run(
      'SG-2026-1002',
      'banquet',
      'Priya & Ankit Verma',
      '9431044556',
      'priya.verma@example.com',
      formatDateOffset(5),
      'Morning (10 AM - 4 PM)',
      'Mehndi & Haldi',
      'Mehndi & Haldi Courtyard',
      2,
      'Saffron Gold Royal',
      150,
      152350,
      'Yellow & green marigold drapes with Rajasthani umbrella props.',
      'confirmed',
      now
    );
    insertBooking.run(
      'SG-2026-1003',
      'banquet',
      'Dr. Alok Kumar',
      '9934077889',
      'alok.kumar@example.com',
      formatDateOffset(7),
      'Full Day (10 AM - 11:30 PM)',
      'Engagement Ceremony',
      'Full Banquet Venue',
      3,
      'Maharaja Imperial',
      320,
      418680,
      'Full venue booking for ring ceremony and dinner.',
      'pending',
      now
    );
    insertBooking.run(
      'SG-2026-1004',
      'restaurant',
      'Sneha Kumari',
      '9122033445',
      'sneha.k@example.com',
      formatDateOffset(1),
      'Dinner (8:30 PM)',
      'Family Dining',
      'Royal AC Dining Hall',
      null,
      'A La Carte Dining',
      6,
      0,
      'Corner family table, celebrating anniversary.',
      'confirmed',
      now
    );
    insertBooking.run(
      'SG-2026-1005',
      'restaurant',
      'Vikash Tiwari',
      '9801055667',
      '',
      formatDateOffset(2),
      'Dinner (7:00 PM)',
      'Birthday Dinner',
      'Family Lounge',
      null,
      'A La Carte Dining',
      8,
      0,
      'Need cake table setup.',
      'pending',
      now
    );
  }

  // 6. Sample Inquiry
  const inqCount = db.prepare('SELECT COUNT(*) AS count FROM inquiries').get().count;
  if (inqCount === 0) {
    db.prepare(`
      INSERT INTO inquiries (name, phone, email, subject, message, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Amitabh Sinha',
      '9334099881',
      'amitabh.sinha@example.com',
      'Corporate Annual Dinner',
      'Looking to host a team dinner for 80 colleagues next month near Anisabad Bypass. Please share custom veg buffet options.',
      'new',
      new Date().toISOString()
    );
  }
}

module.exports = {
  db,
  initDatabase,
  hashPassword,
  verifyPassword
};
