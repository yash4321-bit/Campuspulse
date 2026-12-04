import Database from 'better-sqlite3';
import path from 'path';
import crypto from 'crypto';

const dbPath = path.resolve(process.cwd(), 'campuspulse.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('ADMIN', 'ORGANIZER', 'STUDENT')),
      organizer_approved INTEGER NOT NULL DEFAULT 1,
      google_sub TEXT UNIQUE,
      avatar_url TEXT,
      usn TEXT,
      department TEXT,
      semester TEXT,
      phone TEXT,
      auth_provider TEXT NOT NULL DEFAULT 'local' CHECK (auth_provider IN ('local', 'google', 'demo')),
      is_active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS oauth_tickets (
      ticket TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      icon_name TEXT NOT NULL DEFAULT 'Layers',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      image_url TEXT,
      category_id INTEGER NOT NULL,
      organizer_id INTEGER,
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      venue TEXT NOT NULL,
      registration_open_date TEXT NOT NULL,
      registration_deadline TEXT NOT NULL,
      max_participants INTEGER NOT NULL DEFAULT 100,
      unlimited_capacity INTEGER NOT NULL DEFAULT 0,
      event_type TEXT NOT NULL DEFAULT 'FREE' CHECK (event_type IN ('FREE', 'PAID')),
      reservation_minutes INTEGER NOT NULL DEFAULT 15,
      waitlist_enabled INTEGER NOT NULL DEFAULT 1,
      participation_type TEXT NOT NULL DEFAULT 'INDIVIDUAL' CHECK (participation_type IN ('INDIVIDUAL', 'TEAM', 'BOTH')),
      min_team_size INTEGER NOT NULL DEFAULT 1,
      max_team_size INTEGER NOT NULL DEFAULT 4,
      eligibility TEXT NOT NULL DEFAULT 'Open to all BIET UG & PG students',
      rules TEXT NOT NULL DEFAULT 'Valid college ID card mandatory. Decisions of judges are final.',
      contact_info TEXT NOT NULL DEFAULT '+91 9036341673',
      registration_fee REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Registration Open' CHECK (status IN ('Upcoming', 'Registration Open', 'Registration Closed', 'Ongoing', 'Completed', 'Cancelled')),
      approval_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (approval_status IN ('APPROVED', 'PENDING', 'REJECTED')),
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
      FOREIGN KEY (organizer_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS event_payment_configs (
      event_id INTEGER PRIMARY KEY,
      upi_enabled INTEGER NOT NULL DEFAULT 1,
      upi_id TEXT,
      upi_recipient_name TEXT,
      upi_qr_image TEXT,
      bank_enabled INTEGER NOT NULL DEFAULT 1,
      account_holder_name TEXT,
      bank_name TEXT,
      account_number TEXT,
      ifsc_code TEXT,
      branch_name TEXT,
      payment_instructions TEXT,
      verification_mode TEXT NOT NULL DEFAULT 'MANUAL_ADMIN',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_code TEXT NOT NULL UNIQUE,
      qr_secret TEXT NOT NULL,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      student_name TEXT NOT NULL,
      usn TEXT NOT NULL,
      email TEXT NOT NULL,
      department TEXT NOT NULL,
      semester TEXT NOT NULL,
      phone TEXT NOT NULL,
      participation_mode TEXT NOT NULL DEFAULT 'INDIVIDUAL' CHECK (participation_mode IN ('INDIVIDUAL', 'TEAM')),
      team_name TEXT,
      team_leader TEXT,
      team_size INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('PENDING', 'APPROVED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'WAITLISTED')),
      payment_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (payment_status IN ('NOT_REQUIRED', 'PENDING_PAYMENT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REFUNDED')),
      attendance_marked INTEGER NOT NULL DEFAULT 0,
      attendance_marked_at TEXT,
      attendance_marked_by INTEGER,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (attendance_marked_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS seat_reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      registration_id INTEGER,
      seats_reserved INTEGER NOT NULL DEFAULT 1,
      expiration_time TEXT NOT NULL,
      reservation_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (reservation_status IN ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'RELEASED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_id INTEGER NOT NULL,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('UPI', 'BANK_TRANSFER')),
      amount REAL NOT NULL,
      transaction_reference TEXT NOT NULL,
      proof_filename TEXT,
      proof_mime TEXT,
      verification_status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (verification_status IN ('PENDING_PAYMENT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REFUNDED')),
      verified_by INTEGER,
      verified_at TEXT,
      rejection_reason TEXT,
      admin_notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (verified_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_id INTEGER NOT NULL,
      member_name TEXT NOT NULL,
      member_usn TEXT NOT NULL,
      member_email TEXT,
      member_department TEXT,
      FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      registration_id INTEGER,
      user_id INTEGER,
      student_name TEXT NOT NULL,
      usn TEXT NOT NULL,
      department TEXT NOT NULL,
      team_name TEXT,
      score REAL NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      achievement TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'SUBMITTED', 'PUBLISHED')),
      rank_delta INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      submitted_by INTEGER,
      published_by INTEGER,
      published_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (published_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_code TEXT NOT NULL UNIQUE,
      user_id INTEGER,
      event_id INTEGER NOT NULL,
      registration_id INTEGER,
      student_name TEXT NOT NULL,
      usn TEXT NOT NULL,
      department TEXT NOT NULL,
      event_title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      certificate_type TEXT NOT NULL CHECK (certificate_type IN ('PARTICIPATION', 'FIRST_PLACE', 'SECOND_PLACE', 'THIRD_PLACE', 'WINNER')),
      achievement_text TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      issued_by INTEGER,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE SET NULL,
      FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'EVENT_UPDATE',
      related_event_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (related_event_id) REFERENCES events(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      registration_id INTEGER NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      organization_rating INTEGER NOT NULL CHECK (organization_rating BETWEEN 1 AND 5),
      comments TEXT NOT NULL,
      suggestions TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (event_id, user_id),
      FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (registration_id) REFERENCES registrations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'REVIEWED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date);
    CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);
    CREATE INDEX IF NOT EXISTS idx_reg_event_user ON registrations(event_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_results_status ON results(status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_reservations_event_status ON seat_reservations(event_id, reservation_status);
    CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(verification_status);
  `);

  // Safe migrations for pre-existing databases
  ensureColumn('events', 'unlimited_capacity', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('events', 'event_type', "TEXT NOT NULL DEFAULT 'FREE'");
  ensureColumn('events', 'reservation_minutes', 'INTEGER NOT NULL DEFAULT 15');
  ensureColumn('events', 'waitlist_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('registrations', 'payment_status', "TEXT NOT NULL DEFAULT 'NOT_REQUIRED'");

  // Rebuild registrations table if old CHECK constraint lacked WAITLISTED
  const regSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'registrations'")
    .get() as { sql: string } | undefined;
  if (regSqlRow && !regSqlRow.sql.includes('WAITLISTED')) {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      CREATE TABLE registrations_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        registration_code TEXT NOT NULL UNIQUE,
        qr_secret TEXT NOT NULL,
        event_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        student_name TEXT NOT NULL,
        usn TEXT NOT NULL,
        email TEXT NOT NULL,
        department TEXT NOT NULL,
        semester TEXT NOT NULL,
        phone TEXT NOT NULL,
        participation_mode TEXT NOT NULL DEFAULT 'INDIVIDUAL' CHECK (participation_mode IN ('INDIVIDUAL', 'TEAM')),
        team_name TEXT,
        team_leader TEXT,
        team_size INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('PENDING', 'APPROVED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'WAITLISTED')),
        payment_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (payment_status IN ('NOT_REQUIRED', 'PENDING_PAYMENT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REFUNDED')),
        attendance_marked INTEGER NOT NULL DEFAULT 0,
        attendance_marked_at TEXT,
        attendance_marked_by INTEGER,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (attendance_marked_by) REFERENCES users(id) ON DELETE SET NULL
      );
      INSERT INTO registrations_new (
        id, registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
        participation_mode, team_name, team_leader, team_size, status, payment_status, attendance_marked, attendance_marked_at, attendance_marked_by, is_demo, created_at
      )
      SELECT
        id, registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
        participation_mode, team_name, team_leader, team_size, status, COALESCE(payment_status, 'NOT_REQUIRED'), attendance_marked, attendance_marked_at, attendance_marked_by, is_demo, created_at
      FROM registrations;
      DROP TABLE registrations;
      ALTER TABLE registrations_new RENAME TO registrations;
      CREATE INDEX IF NOT EXISTS idx_reg_event_user ON registrations(event_id, user_id);
    `);
    db.pragma('foreign_keys = ON');
  }

  seedInitialData();
  migrateDemoPaymentData();
}

function seedInitialData(): void {
  const categoryCount = db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number };
  if (categoryCount.c === 0) {
    const insertCat = db.prepare(
      'INSERT INTO categories (name, slug, description, icon_name) VALUES (?, ?, ?, ?)'
    );
    const categories = [
      ['Technical Events', 'technical-events', 'Core engineering challenges, robotics, circuit design, and technical quizzes.', 'Cpu'],
      ['Coding Competitions', 'coding-competitions', 'Algorithmic programming contests, debugging sprints, and competitive coding.', 'Code2'],
      ['Hackathons', 'hackathons', 'Intensive innovation builds, project exhibitions, and AI/ML solution challenges.', 'Rocket'],
      ['Cultural Events', 'cultural-events', 'Music, dance, photography, fine arts, and campus stage showcases.', 'Music'],
      ['Sports', 'sports', 'Inter-departmental tournaments across basketball, cricket, chess, and athletics.', 'Trophy'],
      ['Workshops', 'workshops', 'Hands-on technical labs, cloud bootcamps, and industry skill sessions.', 'Wrench'],
      ['Seminars', 'seminars', 'Expert talks, research colloquiums, and career guidance sessions.', 'Mic'],
      ['Gaming', 'gaming', 'Campus esports tournaments and strategy gaming championships.', 'Gamepad2'],
      ['Academic Competitions', 'academic-competitions', 'Paper presentations, debate forums, and analytical case competitions.', 'BookOpen'],
    ];
    for (const cat of categories) {
      insertCat.run(...cat);
    }
  }

  const alreadySeeded = db
    .prepare("SELECT value FROM app_settings WHERE key = 'demo_seeded'")
    .get() as { value: string } | undefined;

  if (alreadySeeded) {
    return;
  }

  const tx = db.transaction(() => {
    const insertUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
    `);

    const orgRes = insertUser.run(
      'Prof. Kavitha R (Demo Organizer)',
      'organizer.ise@bietdvg.edu',
      null,
      'ORGANIZER',
      1,
      'FAC-ISE-04',
      'Information Science & Engineering',
      'Faculty',
      '+91 9845011223',
      'demo'
    );
    const organizerId = Number(orgRes.lastInsertRowid);

    const demoStudents = [
      ['Aarav Kulkarni', 'aarav.4bd23is001@bietdvg.edu', '4BD23IS001', 'Information Science & Engineering', '5th Sem', '+91 9845100001'],
      ['Meghana Patil', 'meghana.4bd23cs018@bietdvg.edu', '4BD23CS018', 'Computer Science & Engineering', '5th Sem', '+91 9845100002'],
      ['Rohan Deshmukh', 'rohan.4bd22ec042@bietdvg.edu', '4BD22EC042', 'Electronics & Communication', '7th Sem', '+91 9845100003'],
      ['Sneha Gowda', 'sneha.4bd23is034@bietdvg.edu', '4BD23IS034', 'Information Science & Engineering', '5th Sem', '+91 9845100004'],
      ['Karthik N', 'karthik.4bd24ai012@bietdvg.edu', '4BD24AI012', 'AI & Machine Learning', '3rd Sem', '+91 9845100005'],
      ['Divya Sharma', 'divya.4bd22me029@bietdvg.edu', '4BD22ME029', 'Mechanical Engineering', '7th Sem', '+91 9845100006'],
    ];
    const studentIds: number[] = [];
    for (const st of demoStudents) {
      const r = insertUser.run(st[0], st[1], null, 'STUDENT', 1, st[2], st[3], st[4], st[5], 'demo');
      studentIds.push(Number(r.lastInsertRowid));
    }

    const getCatId = (slug: string): number => {
      const row = db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug) as { id: number };
      return row.id;
    };

    const insertEvent = db.prepare(`
      INSERT INTO events (
        title, slug, description, image_url, category_id, organizer_id,
        event_date, start_time, end_time, venue,
        registration_open_date, registration_deadline, max_participants, unlimited_capacity, event_type,
        participation_type, min_team_size, max_team_size,
        eligibility, rules, contact_info, registration_fee,
        status, approval_status, is_featured, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, 1)
    `);

    const eventSpecs = [
      {
        title: 'CodeSprint – Programming Competition',
        slug: 'codesprint-programming-competition',
        description:
          'Annual algorithmic programming sprint hosted by the Department of Information Science & Engineering. Participants solve five graded data-structures and optimization challenges within 150 minutes.',
        image_url: '/src/assets/images/event_codesprint_1796369339735.jpg',
        category_id: getCatId('coding-competitions'),
        event_date: '2026-11-18',
        start_time: '09:30',
        end_time: '13:00',
        venue: 'ISE Programming Lab 1 & 2, BIET',
        reg_open: '2026-11-01',
        reg_deadline: '2026-11-15',
        max_participants: 120,
        unlimited: 0,
        event_type: 'FREE',
        ptype: 'INDIVIDUAL',
        min_team: 1,
        max_team: 1,
        eligibility: 'All B.E. and MCA students of BIET Davangere',
        rules: 'Languages allowed: C++, Java, Python 3. Internet access restricted to local judge portal.',
        fee: 0,
        status: 'Completed',
        featured: 1,
      },
      {
        title: 'TechNova – Technical Quiz',
        slug: 'technova-technical-quiz',
        description:
          'Fast-paced inter-departmental technical quiz spanning computer architecture, emerging software systems, cybersecurity, and foundational engineering sciences.',
        image_url: '',
        category_id: getCatId('technical-events'),
        event_date: '2026-11-25',
        start_time: '14:00',
        end_time: '17:00',
        venue: 'Sir M. Visvesvaraya Seminar Hall, BIET',
        reg_open: '2026-11-05',
        reg_deadline: '2026-11-22',
        max_participants: 80,
        unlimited: 0,
        event_type: 'PAID',
        ptype: 'TEAM',
        min_team: 2,
        max_team: 2,
        eligibility: 'Teams of 2 students across any engineering branch',
        rules: 'Preliminary written round followed by 4 buzzer and rapid-fire finals rounds.',
        fee: 50,
        status: 'Completed',
        featured: 0,
      },
      {
        title: 'InnovateX – Project Exhibition',
        slug: 'innovatex-project-exhibition',
        description:
          'Flagship campus engineering showcase where student teams demonstrate working hardware prototypes, embedded IoT deployments, and applied full-stack software systems to faculty and industry jurors.',
        image_url: '/src/assets/images/event_innovatex_1796369341402.jpg',
        category_id: getCatId('hackathons'),
        event_date: '2026-12-18',
        start_time: '10:00',
        end_time: '16:30',
        venue: 'BIET Central Auditorium Quadrangle',
        reg_open: '2026-11-25',
        reg_deadline: '2026-12-14',
        max_participants: 60,
        unlimited: 0,
        event_type: 'PAID',
        ptype: 'TEAM',
        min_team: 2,
        max_team: 4,
        eligibility: 'Open to 3rd, 5th, and 7th semester engineering teams',
        rules: 'Each team receives one exhibition bay, power strip, and 8-minute jury evaluation slot.',
        fee: 200,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'RoboRush – Robotics Competition',
        slug: 'roborush-robotics-competition',
        description:
          'Autonomous line-following and obstacle-navigation challenge testing embedded control systems, PID tuning, and mechanical chassis resilience on a multi-elevation arena.',
        image_url: '/src/assets/images/event_roborush_1796369340073.jpg',
        category_id: getCatId('technical-events'),
        event_date: '2026-12-22',
        start_time: '09:30',
        end_time: '16:00',
        venue: 'Robotics & Automation Arena, Mechanical Block',
        reg_open: '2026-11-28',
        reg_deadline: '2026-12-19',
        max_participants: 45,
        unlimited: 0,
        event_type: 'PAID',
        ptype: 'TEAM',
        min_team: 2,
        max_team: 4,
        eligibility: 'All undergraduate engineering students',
        rules: 'Maximum bot footprint 25cm x 25cm, onboard battery up to 12V DC. No wireless remote override.',
        fee: 150,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'PixelFest – Photography Competition',
        slug: 'pixelfest-photography-competition',
        description:
          'On-campus documentary and architectural photography contest capturing student life, light, and geometry across the BIET Davangere campus.',
        image_url: '',
        category_id: getCatId('cultural-events'),
        event_date: '2027-01-08',
        start_time: '08:30',
        end_time: '15:00',
        venue: 'BIET Campus Lawn & Media Gallery',
        reg_open: '2026-12-01',
        reg_deadline: '2027-01-05',
        max_participants: 0,
        unlimited: 1,
        event_type: 'FREE',
        ptype: 'INDIVIDUAL',
        min_team: 1,
        max_team: 1,
        eligibility: 'Open to all BIET students; DSLR, mirrorless, or smartphone permitted',
        rules: 'Original unmanipulated RAW/JPEG captured on event day within campus bounds.',
        fee: 0,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'Campus Cup – Sports Tournament',
        slug: 'campus-cup-sports-tournament',
        description:
          'Inter-departmental 5v5 basketball and track athletics championship fostering teamwork, discipline, and spirited departmental rivalry.',
        image_url: '/src/assets/images/event_sports_1796369341501.jpg',
        category_id: getCatId('sports'),
        event_date: '2027-01-16',
        start_time: '07:30',
        end_time: '17:30',
        venue: 'BIET Outdoor Sports Complex',
        reg_open: '2026-12-01',
        reg_deadline: '2027-01-12',
        max_participants: 32,
        unlimited: 0,
        event_type: 'PAID',
        ptype: 'TEAM',
        min_team: 5,
        max_team: 8,
        eligibility: 'Departmental squads with valid BIET student IDs',
        rules: 'Standard FIBA 5v5 knockout rules; sports shoes and uniform jerseys mandatory.',
        fee: 250,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'Cultural Fusion – Cultural Competition',
        slug: 'cultural-fusion-cultural-competition',
        description:
          'Evening performing arts showcase uniting classical fusion music, contemporary choreography, and acoustic ensembles in the main auditorium.',
        image_url: '/src/assets/images/event_cultural_1796369340521.jpg',
        category_id: getCatId('cultural-events'),
        event_date: '2027-01-24',
        start_time: '16:00',
        end_time: '20:30',
        venue: 'S.S. Mallikarjun Cultural Auditorium, BIET',
        reg_open: '2026-12-02',
        reg_deadline: '2027-01-20',
        max_participants: 50,
        unlimited: 0,
        event_type: 'PAID',
        ptype: 'BOTH',
        min_team: 1,
        max_team: 6,
        eligibility: 'Solo performers and ensembles from all departments',
        rules: 'Stage slot 6 minutes maximum. Backing tracks must be submitted 24 hours prior.',
        fee: 100,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'AI Innovation Challenge – AI/ML Competition',
        slug: 'ai-innovation-challenge',
        description:
          '24-hour applied machine learning and computer vision challenge focused on sustainable agriculture, campus automation, and healthcare diagnostics.',
        image_url: '',
        category_id: getCatId('hackathons'),
        event_date: '2027-02-06',
        start_time: '09:00',
        end_time: '18:00',
        venue: 'ISE Innovation & Research Centre, BIET',
        reg_open: '2026-12-15',
        reg_deadline: '2027-01-31',
        max_participants: 75,
        unlimited: 0,
        event_type: 'FREE',
        ptype: 'TEAM',
        min_team: 2,
        max_team: 4,
        eligibility: 'All engineering students interested in ML, NLP, and Data Science',
        rules: 'Open-source pretrained models allowed; live model inference demo required before jury.',
        fee: 0,
        status: 'Registration Open',
        featured: 1,
      },
    ];

    const eventIds: number[] = [];
    for (const ev of eventSpecs) {
      const r = insertEvent.run(
        ev.title,
        ev.slug,
        ev.description,
        ev.image_url,
        ev.category_id,
        organizerId,
        ev.event_date,
        ev.start_time,
        ev.end_time,
        ev.venue,
        ev.reg_open,
        ev.reg_deadline,
        ev.max_participants,
        ev.unlimited,
        ev.event_type,
        ev.ptype,
        ev.min_team,
        ev.max_team,
        ev.eligibility,
        ev.rules,
        '+91 9036341673',
        ev.fee,
        ev.status,
        ev.featured
      );
      eventIds.push(Number(r.lastInsertRowid));
    }

    const insertReg = db.prepare(`
      INSERT INTO registrations (
        registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
        participation_mode, team_name, team_leader, team_size, status, payment_status, attendance_marked, attendance_marked_at, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, 1)
    `);

    const regIds: number[] = [];
    demoStudents.forEach((st, idx) => {
      const code = `CP-2026-CS${101 + idx}`;
      const secret = crypto.randomBytes(12).toString('hex');
      const r = insertReg.run(
        code,
        secret,
        eventIds[0],
        studentIds[idx],
        st[0],
        st[2],
        st[1],
        st[3],
        st[4],
        st[5],
        'INDIVIDUAL',
        null,
        null,
        1,
        'NOT_REQUIRED',
        1,
        '2026-11-18T09:15:00Z'
      );
      regIds.push(Number(r.lastInsertRowid));
    });

    const tnTeams = [
      { idx: 0, team: 'ByteForce' },
      { idx: 1, team: 'LogicWeavers' },
      { idx: 2, team: 'SiliconSparks' },
    ];
    const tnRegIds: number[] = [];
    tnTeams.forEach((t, idx) => {
      const st = demoStudents[t.idx];
      const code = `CP-2026-TN${201 + idx}`;
      const secret = crypto.randomBytes(12).toString('hex');
      const r = insertReg.run(
        code,
        secret,
        eventIds[1],
        studentIds[t.idx],
        st[0],
        st[2],
        st[1],
        st[3],
        st[4],
        st[5],
        'TEAM',
        t.team,
        st[0],
        2,
        'VERIFIED',
        1,
        '2026-11-25T13:45:00Z'
      );
      tnRegIds.push(Number(r.lastInsertRowid));
    });

    const upcomingSample = [
      { evIdx: 2, stIdx: 0, mode: 'TEAM', team: 'PulseBuilders', size: 3, pStatus: 'VERIFIED' },
      { evIdx: 2, stIdx: 1, mode: 'TEAM', team: 'GridOptima', size: 4, pStatus: 'VERIFIED' },
      { evIdx: 3, stIdx: 2, mode: 'TEAM', team: 'MechaTorque', size: 3, pStatus: 'VERIFIED' },
      { evIdx: 4, stIdx: 3, mode: 'INDIVIDUAL', team: null, size: 1, pStatus: 'NOT_REQUIRED' },
      { evIdx: 5, stIdx: 4, mode: 'TEAM', team: 'ISE Mavericks', size: 6, pStatus: 'VERIFIED' },
      { evIdx: 6, stIdx: 5, mode: 'INDIVIDUAL', team: null, size: 1, pStatus: 'VERIFIED' },
    ];
    upcomingSample.forEach((s, idx) => {
      const st = demoStudents[s.stIdx];
      const code = `CP-2026-UP${301 + idx}`;
      const secret = crypto.randomBytes(12).toString('hex');
      insertReg.run(
        code,
        secret,
        eventIds[s.evIdx],
        studentIds[s.stIdx],
        st[0],
        st[2],
        st[1],
        st[3],
        st[4],
        st[5],
        s.mode,
        s.team,
        s.team ? st[0] : null,
        s.size,
        s.pStatus,
        0,
        null
      );
    });

    const insertResult = db.prepare(`
      INSERT INTO results (
        event_id, registration_id, user_id, student_name, usn, department, team_name,
        score, position, achievement, status, rank_delta, is_demo, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, 1, ?)
    `);

    const codeSprintResults = [
      { idx: 0, score: 960, pos: 1, ach: '1st Place — Gold Medalist (Solved 5/5 Problems)', delta: 2 },
      { idx: 1, score: 890, pos: 2, ach: '2nd Place — Silver Medalist (Optimal Time Complexity)', delta: 1 },
      { idx: 3, score: 830, pos: 3, ach: '3rd Place — Bronze Medalist', delta: 3 },
      { idx: 4, score: 740, pos: 4, ach: 'Finalist — Top 5 Programmer', delta: 0 },
      { idx: 2, score: 690, pos: 5, ach: 'Merit Qualifier', delta: -1 },
    ];
    codeSprintResults.forEach((res) => {
      const st = demoStudents[res.idx];
      insertResult.run(
        eventIds[0],
        regIds[res.idx],
        studentIds[res.idx],
        st[0],
        st[2],
        st[3],
        null,
        res.score,
        res.pos,
        res.ach,
        res.delta,
        '2026-11-19T11:00:00Z'
      );
    });

    const techNovaResults = [
      { tnIdx: 0, stIdx: 0, team: 'ByteForce', score: 420, pos: 1, ach: '1st Place — Quiz Champions', delta: 1 },
      { tnIdx: 2, stIdx: 2, team: 'SiliconSparks', score: 380, pos: 2, ach: '2nd Place — Hardware & Systems Finalist', delta: 2 },
      { tnIdx: 1, stIdx: 1, team: 'LogicWeavers', score: 340, pos: 3, ach: '3rd Place — Rapid-Fire Qualifier', delta: -1 },
    ];
    techNovaResults.forEach((res) => {
      const st = demoStudents[res.stIdx];
      insertResult.run(
        eventIds[1],
        tnRegIds[res.tnIdx],
        studentIds[res.stIdx],
        st[0],
        st[2],
        st[3],
        res.team,
        res.score,
        res.pos,
        res.ach,
        res.delta,
        '2026-11-26T10:30:00Z'
      );
    });

    const insertCert = db.prepare(`
      INSERT INTO certificates (
        certificate_code, user_id, event_id, registration_id, student_name, usn, department,
        event_title, event_date, certificate_type, achievement_text, is_demo
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    codeSprintResults.slice(0, 3).forEach((res, idx) => {
      const st = demoStudents[res.idx];
      const certType = res.pos === 1 ? 'FIRST_PLACE' : res.pos === 2 ? 'SECOND_PLACE' : 'THIRD_PLACE';
      insertCert.run(
        `BIET-CP-2026-DEMO-0${idx + 1}`,
        studentIds[res.idx],
        eventIds[0],
        regIds[res.idx],
        st[0],
        st[2],
        st[3],
        'CodeSprint – Programming Competition',
        '2026-11-18',
        certType,
        res.ach
      );
    });

    const insertFeedback = db.prepare(`
      INSERT INTO feedback (event_id, user_id, registration_id, rating, organization_rating, comments, suggestions, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertFeedback.run(
      eventIds[0],
      studentIds[0],
      regIds[0],
      5,
      5,
      'Well-balanced algorithmic problem set and smooth lab workstation setup.',
      'Consider adding an extra 15 minutes for the final graph optimization problem.'
    );
    insertFeedback.run(
      eventIds[0],
      studentIds[1],
      regIds[1],
      5,
      4,
      'Instant leaderboard feedback during the sprint kept the competition exciting.',
      'Provide printed rough sheets at the start of the contest.'
    );

    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('demo_seeded', '1')").run();
  });

  tx();
}

function migrateDemoPaymentData(): void {
  const alreadyMigrated = db
    .prepare("SELECT value FROM app_settings WHERE key = 'payment_demo_migrated'")
    .get() as { value: string } | undefined;

  if (alreadyMigrated) {
    return;
  }

  const tx = db.transaction(() => {
    // Sync event_type from registration_fee for any pre-existing events
    db.prepare("UPDATE events SET event_type = 'PAID' WHERE registration_fee > 0").run();
    db.prepare("UPDATE events SET event_type = 'FREE' WHERE registration_fee <= 0").run();
    // Make PixelFest unlimited demo Free event for showcase
    db.prepare(
      "UPDATE events SET unlimited_capacity = 1 WHERE slug = 'pixelfest-photography-competition'"
    ).run();
    // Make AI Innovation Challenge a Registration Open Free event
    db.prepare(
      "UPDATE events SET registration_fee = 0, event_type = 'FREE', status = 'Registration Open' WHERE slug = 'ai-innovation-challenge'"
    ).run();

    // Create event-specific payment configurations for all PAID events missing one
    const paidEvents = db
      .prepare("SELECT id, title, slug, registration_fee FROM events WHERE event_type = 'PAID'")
      .all() as Array<{ id: number; title: string; slug: string; registration_fee: number }>;

    const upsertCfg = db.prepare(`
      INSERT OR IGNORE INTO event_payment_configs (
        event_id, upi_enabled, upi_id, upi_recipient_name, bank_enabled,
        account_holder_name, bank_name, account_number, ifsc_code, branch_name, payment_instructions
      ) VALUES (?, 1, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);

    paidEvents.forEach((ev, idx) => {
      const slugTag = ev.slug.split('-')[0] || `event${ev.id}`;
      upsertCfg.run(
        ev.id,
        `biet.${slugTag}@okicici`,
        `BIET ${ev.title.split('–')[0].trim()} Cell`,
        'Bapuji Institute of Engineering & Technology (Events)',
        'Canara Bank',
        `054210100${2140 + idx}`,
        'CNRB0000542',
        'Shamanur Road, Davangere',
        `Pay exact Rs. ${ev.registration_fee} via UPI or NEFT/IMPS, then submit your 12-digit UTR number and payment screenshot for Admin verification.`
      );
    });

    // Ensure confirmed registrations on PAID events have VERIFIED payment records in payments table
    const paidRegs = db
      .prepare(
        `
      SELECT r.id, r.event_id, r.user_id, r.registration_code, r.created_at, e.registration_fee
      FROM registrations r
      JOIN events e ON e.id = r.event_id
      WHERE e.event_type = 'PAID' AND r.status IN ('CONFIRMED', 'APPROVED')
    `
      )
      .all() as Array<{
      id: number;
      event_id: number;
      user_id: number;
      registration_code: string;
      created_at: string;
      registration_fee: number;
    }>;

    const insertPayment = db.prepare(`
      INSERT INTO payments (
        registration_id, event_id, user_id, payment_method, amount, transaction_reference,
        verification_status, verified_at, admin_notes, is_demo, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);

    paidRegs.forEach((reg, idx) => {
      const exists = db
        .prepare('SELECT id FROM payments WHERE registration_id = ?')
        .get(reg.id);
      if (!exists) {
        db.prepare("UPDATE registrations SET payment_status = 'VERIFIED' WHERE id = ?").run(reg.id);
        insertPayment.run(
          reg.id,
          reg.event_id,
          reg.user_id,
          idx % 2 === 0 ? 'UPI' : 'BANK_TRANSFER',
          reg.registration_fee,
          `DEMO-UTR-4BD26${1001 + idx}`,
          'VERIFIED',
          reg.created_at,
          'Seeded demo verified payment record',
          reg.created_at
        );
      }
    });

    // Add one SUBMITTED demo payment awaiting admin verification on InnovateX (if student 3 isn't registered yet)
    const innovatex = db
      .prepare("SELECT id, registration_fee FROM events WHERE slug = 'innovatex-project-exhibition'")
      .get() as { id: number; registration_fee: number } | undefined;
    const sneha = db
      .prepare("SELECT id, name, usn, email, department, semester, phone FROM users WHERE usn = '4BD23IS034'")
      .get() as
      | {
          id: number;
          name: string;
          usn: string;
          email: string;
          department: string;
          semester: string;
          phone: string;
        }
      | undefined;

    if (innovatex && sneha) {
      const alreadyReg = db
        .prepare('SELECT id FROM registrations WHERE event_id = ? AND user_id = ?')
        .get(innovatex.id, sneha.id);
      if (!alreadyReg) {
        const secret = crypto.randomBytes(12).toString('hex');
        const regIns = db
          .prepare(
            `
          INSERT INTO registrations (
            registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
            participation_mode, team_name, team_leader, team_size, status, payment_status, is_demo
          ) VALUES ('CP-2026-IN409', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TEAM', 'VisionGrid', ?, 3, 'PENDING', 'SUBMITTED', 1)
        `
          )
          .run(
            secret,
            innovatex.id,
            sneha.id,
            sneha.name,
            sneha.usn,
            sneha.email,
            sneha.department,
            sneha.semester,
            sneha.phone,
            sneha.name
          );
        const regId = Number(regIns.lastInsertRowid);
        const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        db.prepare(
          "INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status) VALUES (?, ?, ?, 1, ?, 'ACTIVE')"
        ).run(innovatex.id, sneha.id, regId, futureIso);
        insertPayment.run(
          regId,
          innovatex.id,
          sneha.id,
          'UPI',
          innovatex.registration_fee,
          'DEMO-UTR-634991820411',
          'SUBMITTED',
          null,
          'Demo payment submitted for Admin verification',
          new Date().toISOString()
        );
      }
    }

    db.prepare(
      "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('payment_demo_migrated', '1')"
    ).run();
  });

  tx();
}

export function releaseExpiredSeatReservations(): void {
  const nowIso = new Date().toISOString();
  const expiredRows = db
    .prepare(
      `
    SELECT sr.id, sr.registration_id
    FROM seat_reservations sr
    LEFT JOIN registrations r ON r.id = sr.registration_id
    WHERE sr.reservation_status = 'ACTIVE'
      AND sr.expiration_time <= ?
      AND (r.payment_status IS NULL OR r.payment_status = 'PENDING_PAYMENT')
  `
    )
    .all(nowIso) as Array<{ id: number; registration_id: number | null }>;

  if (expiredRows.length === 0) return;

  const expireStmt = db.prepare("UPDATE seat_reservations SET reservation_status = 'EXPIRED' WHERE id = ?");
  const cancelRegStmt = db.prepare(
    "UPDATE registrations SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING' AND payment_status = 'PENDING_PAYMENT'"
  );

  for (const row of expiredRows) {
    expireStmt.run(row.id);
    if (row.registration_id) {
      cancelRegStmt.run(row.registration_id);
    }
  }
}

export function getEventSeatStats(eventId: number): {
  total_capacity: number;
  unlimited_capacity: number;
  event_type: 'FREE' | 'PAID';
  confirmed_count: number;
  active_reservations_count: number;
  waitlist_count: number;
  available_seats: number | null;
} | null {
  releaseExpiredSeatReservations();
  const ev = db
    .prepare('SELECT id, max_participants, unlimited_capacity, event_type FROM events WHERE id = ?')
    .get(eventId) as
    | {
        id: number;
        max_participants: number;
        unlimited_capacity: number;
        event_type: 'FREE' | 'PAID';
      }
    | undefined;
  if (!ev) return null;

  const nowIso = new Date().toISOString();
  const confirmed = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM registrations WHERE event_id = ? AND status IN ('APPROVED', 'CONFIRMED')"
      )
      .get(eventId) as { c: number }
  ).c;

  const activeRes = (
    db
      .prepare(
        "SELECT COUNT(*) as c FROM seat_reservations WHERE event_id = ? AND reservation_status = 'ACTIVE' AND expiration_time > ?"
      )
      .get(eventId, nowIso) as { c: number }
  ).c;

  const waitlist = (
    db
      .prepare("SELECT COUNT(*) as c FROM registrations WHERE event_id = ? AND status = 'WAITLISTED'")
      .get(eventId) as { c: number }
  ).c;

  const available =
    ev.event_type === 'FREE' && ev.unlimited_capacity === 1
      ? null
      : Math.max(0, ev.max_participants - confirmed - activeRes);

  return {
    total_capacity: ev.max_participants,
    unlimited_capacity: ev.unlimited_capacity,
    event_type: ev.event_type,
    confirmed_count: confirmed,
    active_reservations_count: activeRes,
    waitlist_count: waitlist,
    available_seats: available,
  };
}

export function syncEventDeadlinesAndCapacities(): void {
  releaseExpiredSeatReservations();
  const today = new Date().toISOString().slice(0, 10);
  db.prepare(`
    UPDATE events
    SET status = 'Registration Closed', updated_at = datetime('now')
    WHERE status = 'Registration Open'
      AND registration_deadline < ?
  `).run(today);

  // Only close events that have a finite cap and reached confirmed capacity
  db.prepare(`
    UPDATE events
    SET status = 'Registration Closed', updated_at = datetime('now')
    WHERE status = 'Registration Open'
      AND NOT (event_type = 'FREE' AND unlimited_capacity = 1)
      AND waitlist_enabled = 0
      AND (
        SELECT COUNT(*) FROM registrations r
        WHERE r.event_id = events.id AND r.status IN ('APPROVED', 'CONFIRMED')
      ) >= max_participants
  `).run();
}
