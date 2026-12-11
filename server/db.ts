import crypto from 'crypto';
import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

// Parse PostgreSQL int8/numeric/float/timestamp types consistently with existing JSON shapes
types.setTypeParser(20, (val: string) => parseInt(val, 10));
types.setTypeParser(700, (val: string) => parseFloat(val));
types.setTypeParser(701, (val: string) => parseFloat(val));
types.setTypeParser(1700, (val: string) => parseFloat(val));
types.setTypeParser(1184, (val: string) => {
  if (!val) return val;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? val : d.toISOString();
});
types.setTypeParser(1114, (val: string) => {
  if (!val) return val;
  const iso = val.includes('T')
    ? val.endsWith('Z')
      ? val
      : `${val}Z`
    : `${val.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? val : d.toISOString();
});
types.setTypeParser(1082, (val: string) => val);

export class DatabaseNotConfiguredError extends Error {
  statusCode = 503;
  constructor(
    message = 'Database connection is not configured. Set the server-side DATABASE_URL environment variable.'
  ) {
    super(message);
    this.name = 'DatabaseNotConfiguredError';
  }
}

export function isDatabaseConfigured(): boolean {
  return Boolean((process.env.DATABASE_URL || '').trim());
}

export function assertDatabaseConfigured(): string {
  const url = (process.env.DATABASE_URL || '').trim();
  if (!url) {
    throw new DatabaseNotConfiguredError(
      'Missing server-side environment variable DATABASE_URL. Set DATABASE_URL to your Neon PostgreSQL connection string.'
    );
  }
  return url;
}

let poolInstance: Pool | null = null;

function isLocalDatabaseUrl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1'
    );
  } catch {
    return false;
  }
}

export function getPool(): Pool {
  if (poolInstance) return poolInstance;
  const connectionString = assertDatabaseConfigured();
  const isLocal = isLocalDatabaseUrl(connectionString);
  poolInstance = new Pool({
    connectionString,
    ssl: isLocal && !connectionString.includes('sslmode=require')
      ? false
      : { rejectUnauthorized: false },
    max: 12,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
  poolInstance.on('error', (err) => {
    console.error('[CampusPulse DB Pool Error]', err.message);
  });
  return poolInstance;
}

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
  client?: PoolClient
): Promise<T[]> {
  const runner = client ?? getPool();
  const res = await runner.query<T>(sql, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
  client?: PoolClient
): Promise<T | undefined> {
  const rows = await query<T>(sql, params, client);
  return rows[0];
}

export async function execute(
  sql: string,
  params: unknown[] = [],
  client?: PoolClient
): Promise<QueryResult> {
  const runner = client ?? getPool();
  return runner.query(sql, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure if connection already terminated
    }
    throw err;
  } finally {
    client.release();
  }
}

let databaseReady = false;
let initPromise: Promise<void> | null = null;
let lastInitError: string | null = null;

export function getDatabaseHealthState(): {
  configured: boolean;
  ready: boolean;
  initializing: boolean;
  error: string | null;
} {
  return {
    configured: isDatabaseConfigured(),
    ready: databaseReady,
    initializing: Boolean(initPromise) && !databaseReady,
    error: lastInitError,
  };
}

export async function ensureDatabaseInitialized(): Promise<void> {
  if (!isDatabaseConfigured()) {
    throw new DatabaseNotConfiguredError(
      'Missing server-side environment variable DATABASE_URL. Set DATABASE_URL to your Neon PostgreSQL connection string.'
    );
  }
  if (databaseReady) return;
  if (!initPromise) {
    initPromise = initDatabase()
      .then(() => {
        databaseReady = true;
        lastInitError = null;
      })
      .catch((err) => {
        lastInitError = err instanceof Error ? err.message : String(err);
        initPromise = null;
        throw err;
      });
  }
  return initPromise;
}

export async function initDatabase(): Promise<void> {
  if (!isDatabaseConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      console.error(
        '[CampusPulse] FATAL: DATABASE_URL environment variable is missing in production. Database-backed routes will return HTTP 503 until DATABASE_URL is configured.'
      );
    } else {
      console.warn(
        '[CampusPulse] DATABASE_URL is not set. PostgreSQL initialization skipped in development until DATABASE_URL is configured.'
      );
    }
    return;
  }

  // Verify live connection to Neon PostgreSQL
  await query('SELECT 1');

  await execute(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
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
      firebase_uid TEXT,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS oauth_tickets (
      ticket TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      icon_name TEXT NOT NULL DEFAULT 'Layers',
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      image_url TEXT,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      organizer_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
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
      registration_fee DOUBLE PRECISION NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Registration Open' CHECK (status IN ('Upcoming', 'Registration Open', 'Registration Closed', 'Ongoing', 'Completed', 'Cancelled')),
      approval_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (approval_status IN ('APPROVED', 'PENDING', 'REJECTED')),
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text),
      updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS event_payment_configs (
      event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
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
      updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS registrations (
      id SERIAL PRIMARY KEY,
      registration_code TEXT NOT NULL UNIQUE,
      qr_secret TEXT NOT NULL,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
      attendance_marked_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS seat_reservations (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      registration_id INTEGER REFERENCES registrations(id) ON DELETE CASCADE,
      seats_reserved INTEGER NOT NULL DEFAULT 1,
      expiration_time TEXT NOT NULL,
      reservation_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (reservation_status IN ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'RELEASED')),
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS payments (
      id SERIAL PRIMARY KEY,
      payment_submission_id TEXT UNIQUE,
      registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('UPI', 'BANK_TRANSFER')),
      payment_gateway TEXT NOT NULL DEFAULT 'MANUAL_PHONEPE_UPI',
      gateway_order_id INTEGER,
      amount DOUBLE PRECISION NOT NULL,
      transaction_reference TEXT NOT NULL,
      proof_filename TEXT,
      proof_mime TEXT,
      verification_status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (verification_status IN ('PENDING_PAYMENT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'REFUNDED')),
      verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      verified_at TEXT,
      rejection_reason TEXT,
      admin_notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS payment_orders (
      id SERIAL PRIMARY KEY,
      order_code TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL CHECK (provider IN ('RAZORPAY', 'CASHFREE')),
      provider_order_id TEXT NOT NULL UNIQUE,
      registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount DOUBLE PRECISION NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'PAID', 'FAILED', 'EXPIRED')),
      provider_payment_id TEXT,
      webhook_verified INTEGER NOT NULL DEFAULT 0,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS team_members (
      id SERIAL PRIMARY KEY,
      registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
      member_name TEXT NOT NULL,
      member_usn TEXT NOT NULL,
      member_email TEXT,
      member_department TEXT
    );

    CREATE TABLE IF NOT EXISTS results (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      registration_id INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      student_name TEXT NOT NULL,
      usn TEXT NOT NULL,
      department TEXT NOT NULL,
      team_name TEXT,
      score DOUBLE PRECISION NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      achievement TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'SUBMITTED', 'PUBLISHED')),
      rank_delta INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      submitted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      published_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      published_at TEXT,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS certificates (
      id SERIAL PRIMARY KEY,
      certificate_code TEXT NOT NULL UNIQUE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      registration_id INTEGER REFERENCES registrations(id) ON DELETE SET NULL,
      student_name TEXT NOT NULL,
      usn TEXT NOT NULL,
      department TEXT NOT NULL,
      event_title TEXT NOT NULL,
      event_date TEXT NOT NULL,
      certificate_type TEXT NOT NULL CHECK (certificate_type IN ('PARTICIPATION', 'FIRST_PLACE', 'SECOND_PLACE', 'THIRD_PLACE', 'WINNER')),
      achievement_text TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      issued_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      issued_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'EVENT_UPDATE',
      related_event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      registration_id INTEGER NOT NULL REFERENCES registrations(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      organization_rating INTEGER NOT NULL CHECK (organization_rating BETWEEN 1 AND 5),
      comments TEXT NOT NULL,
      suggestions TEXT,
      moderation_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (moderation_status IN ('APPROVED', 'HIDDEN')),
      moderated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      moderated_at TEXT,
      moderation_reason TEXT,
      updated_at TEXT DEFAULT (CURRENT_TIMESTAMP::text),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text),
      UNIQUE (event_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS website_reviews (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      google_sub TEXT,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      feedback_text TEXT NOT NULL,
      suggestions TEXT,
      moderation_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (moderation_status IN ('PENDING', 'APPROVED', 'REJECTED')),
      moderated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      moderated_at TEXT,
      moderation_reason TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text),
      updated_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'REVIEWED')),
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (CURRENT_TIMESTAMP::text)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Safe batched column ensures on existing Neon public schema tables
  await execute(`
    ALTER TABLE events ADD COLUMN IF NOT EXISTS unlimited_capacity INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'FREE';
    ALTER TABLE events ADD COLUMN IF NOT EXISTS reservation_minutes INTEGER NOT NULL DEFAULT 15;
    ALTER TABLE events ADD COLUMN IF NOT EXISTS waitlist_enabled INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE registrations ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED';
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_submission_id TEXT;
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_gateway TEXT NOT NULL DEFAULT 'MANUAL_PHONEPE_UPI';
    ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_order_id INTEGER;
    ALTER TABLE feedback ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'APPROVED';
    ALTER TABLE feedback ADD COLUMN IF NOT EXISTS moderated_by INTEGER;
    ALTER TABLE feedback ADD COLUMN IF NOT EXISTS moderated_at TEXT;
    ALTER TABLE feedback ADD COLUMN IF NOT EXISTS moderation_reason TEXT;
    ALTER TABLE feedback ADD COLUMN IF NOT EXISTS updated_at TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS firebase_uid TEXT;
  `);

  await execute(`
    CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date);
    CREATE INDEX IF NOT EXISTS idx_events_status ON events(status);
    CREATE INDEX IF NOT EXISTS idx_reg_event_user ON registrations(event_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_reg_event_email ON registrations(event_id, lower(email));
    CREATE INDEX IF NOT EXISTS idx_results_status ON results(status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_reservations_event_status ON seat_reservations(event_id, reservation_status);
    CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(verification_status);
    CREATE INDEX IF NOT EXISTS idx_payment_orders_reg ON payment_orders(registration_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_submission_id
      ON payments(payment_submission_id) WHERE payment_submission_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_active_utr
      ON payments(lower(transaction_reference)) WHERE verification_status IN ('SUBMITTED', 'VERIFIED');
    CREATE INDEX IF NOT EXISTS idx_feedback_event_status
      ON feedback(event_id, moderation_status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_website_reviews_google_sub
      ON website_reviews(google_sub) WHERE google_sub IS NOT NULL AND google_sub != '';
    CREATE INDEX IF NOT EXISTS idx_website_reviews_status
      ON website_reviews(moderation_status, created_at DESC);
  `);

  // Backfill payment_submission_id in a single SQL statement
  await execute(`
    UPDATE payments
    SET payment_submission_id = 'CP-PAY-2026-' || lpad(id::text, 5, '0')
    WHERE payment_submission_id IS NULL
  `);

  const settingRows = await query<{ key: string }>(
    `SELECT key FROM app_settings WHERE key = ANY($1::text[])`,
    [[
      'demo_seeded',
      'payment_demo_migrated',
      'phonepe_upi_migrated',
      'website_reviews_seeded',
      'catalog_expansion_v2_seeded',
    ]]
  );
  const completedFlags = new Set(settingRows.map((r) => r.key));

  if (!completedFlags.has('demo_seeded')) {
    await seedInitialData();
  }
  if (!completedFlags.has('payment_demo_migrated')) {
    await migrateDemoPaymentData();
  }
  if (!completedFlags.has('phonepe_upi_migrated')) {
    await migratePhonePeUpiDefaults();
  }
  if (!completedFlags.has('website_reviews_seeded')) {
    await seedWebsiteReviewsDefaults();
  }
  if (!completedFlags.has('catalog_expansion_v2_seeded')) {
    await seedRealisticCatalogExpansion();
  }

  databaseReady = true;
  lastInitError = null;
}

async function seedInitialData(): Promise<void> {
  const categoryCount = await queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM categories');
  if (!categoryCount || categoryCount.c === 0) {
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
      await execute(
        'INSERT INTO categories (name, slug, description, icon_name) VALUES ($1, $2, $3, $4) ON CONFLICT (slug) DO NOTHING',
        cat
      );
    }
  }

  const alreadySeeded = await queryOne<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'demo_seeded'"
  );
  if (alreadySeeded) {
    return;
  }

  await withTransaction(async (client) => {
    const ensureDemoUser = async (
      name: string,
      email: string,
      role: 'ORGANIZER' | 'STUDENT',
      usn: string,
      department: string,
      semester: string,
      phone: string
    ): Promise<number> => {
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM users WHERE lower(email) = lower($1)',
        [email],
        client
      );
      if (existing) return existing.id;
      const inserted = await queryOne<{ id: number }>(
        `
        INSERT INTO users (name, email, password_hash, role, organizer_approved, usn, department, semester, phone, auth_provider, is_active, is_demo)
        VALUES ($1, $2, NULL, $3, 1, $4, $5, $6, $7, 'demo', 1, 1)
        RETURNING id
      `,
        [name, email, role, usn, department, semester, phone],
        client
      );
      return inserted!.id;
    };

    const organizerId = await ensureDemoUser(
      'Prof. Kavitha R (Demo Organizer)',
      'organizer.ise@bietdvg.edu',
      'ORGANIZER',
      'FAC-ISE-04',
      'Information Science & Engineering',
      'Faculty',
      '+91 9845011223'
    );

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
      studentIds.push(await ensureDemoUser(st[0], st[1], 'STUDENT', st[2], st[3], st[4], st[5]));
    }

    const getCatId = async (slug: string): Promise<number> => {
      const row = await queryOne<{ id: number }>(
        'SELECT id FROM categories WHERE slug = $1',
        [slug],
        client
      );
      if (!row) throw new Error(`Missing category slug: ${slug}`);
      return row.id;
    };

    const eventSpecs = [
      {
        title: 'CodeSprint – Programming Competition',
        slug: 'codesprint-programming-competition',
        description:
          'Annual algorithmic programming sprint hosted by the Department of Information Science & Engineering. Participants solve five graded data-structures and optimization challenges within 150 minutes.',
        image_url: '/src/assets/images/event_codesprint_1796369339735.jpg',
        category_id: await getCatId('coding-competitions'),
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
        category_id: await getCatId('technical-events'),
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
        category_id: await getCatId('hackathons'),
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
        category_id: await getCatId('technical-events'),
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
        category_id: await getCatId('cultural-events'),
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
        category_id: await getCatId('sports'),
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
        category_id: await getCatId('cultural-events'),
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
        category_id: await getCatId('hackathons'),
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
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM events WHERE slug = $1',
        [ev.slug],
        client
      );
      if (existing) {
        eventIds.push(existing.id);
        continue;
      }
      const inserted = await queryOne<{ id: number }>(
        `
        INSERT INTO events (
          title, slug, description, image_url, category_id, organizer_id,
          event_date, start_time, end_time, venue,
          registration_open_date, registration_deadline, max_participants, unlimited_capacity, event_type,
          participation_type, min_team_size, max_team_size,
          eligibility, rules, contact_info, registration_fee,
          status, approval_status, is_featured, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, '+91 9036341673', $21, $22, 'APPROVED', $23, 1)
        RETURNING id
      `,
        [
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
          ev.fee,
          ev.status,
          ev.featured,
        ],
        client
      );
      eventIds.push(inserted!.id);
    }

    const ensureRegistration = async (params: {
      code: string;
      eventId: number;
      userId: number;
      studentName: string;
      usn: string;
      email: string;
      department: string;
      semester: string;
      phone: string;
      mode: string;
      teamName: string | null;
      teamLeader: string | null;
      teamSize: number;
      paymentStatus: string;
      attended: number;
      attendedAt: string | null;
    }): Promise<number> => {
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM registrations WHERE registration_code = $1 OR (event_id = $2 AND user_id = $3)',
        [params.code, params.eventId, params.userId],
        client
      );
      if (existing) return existing.id;

      const secret = crypto.randomBytes(12).toString('hex');
      const inserted = await queryOne<{ id: number }>(
        `
        INSERT INTO registrations (
          registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
          participation_mode, team_name, team_leader, team_size, status, payment_status, attendance_marked, attendance_marked_at, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'CONFIRMED', $15, $16, $17, 1)
        RETURNING id
      `,
        [
          params.code,
          secret,
          params.eventId,
          params.userId,
          params.studentName,
          params.usn,
          params.email,
          params.department,
          params.semester,
          params.phone,
          params.mode,
          params.teamName,
          params.teamLeader,
          params.teamSize,
          params.paymentStatus,
          params.attended,
          params.attendedAt,
        ],
        client
      );
      return inserted!.id;
    };

    const regIds: number[] = [];
    for (let idx = 0; idx < demoStudents.length; idx++) {
      const st = demoStudents[idx];
      regIds.push(
        await ensureRegistration({
          code: `CP-2026-CS${101 + idx}`,
          eventId: eventIds[0],
          userId: studentIds[idx],
          studentName: st[0],
          usn: st[2],
          email: st[1],
          department: st[3],
          semester: st[4],
          phone: st[5],
          mode: 'INDIVIDUAL',
          teamName: null,
          teamLeader: null,
          teamSize: 1,
          paymentStatus: 'NOT_REQUIRED',
          attended: 1,
          attendedAt: '2026-11-18T09:15:00Z',
        })
      );
    }

    const tnTeams = [
      { idx: 0, team: 'ByteForce' },
      { idx: 1, team: 'LogicWeavers' },
      { idx: 2, team: 'SiliconSparks' },
    ];
    const tnRegIds: number[] = [];
    for (let idx = 0; idx < tnTeams.length; idx++) {
      const t = tnTeams[idx];
      const st = demoStudents[t.idx];
      tnRegIds.push(
        await ensureRegistration({
          code: `CP-2026-TN${201 + idx}`,
          eventId: eventIds[1],
          userId: studentIds[t.idx],
          studentName: st[0],
          usn: st[2],
          email: st[1],
          department: st[3],
          semester: st[4],
          phone: st[5],
          mode: 'TEAM',
          teamName: t.team,
          teamLeader: st[0],
          teamSize: 2,
          paymentStatus: 'VERIFIED',
          attended: 1,
          attendedAt: '2026-11-25T13:45:00Z',
        })
      );
    }

    const upcomingSample = [
      { evIdx: 2, stIdx: 0, mode: 'TEAM', team: 'PulseBuilders', size: 3, pStatus: 'VERIFIED' },
      { evIdx: 2, stIdx: 1, mode: 'TEAM', team: 'GridOptima', size: 4, pStatus: 'VERIFIED' },
      { evIdx: 3, stIdx: 2, mode: 'TEAM', team: 'MechaTorque', size: 3, pStatus: 'VERIFIED' },
      { evIdx: 4, stIdx: 3, mode: 'INDIVIDUAL', team: null, size: 1, pStatus: 'NOT_REQUIRED' },
      { evIdx: 5, stIdx: 4, mode: 'TEAM', team: 'ISE Mavericks', size: 6, pStatus: 'VERIFIED' },
      { evIdx: 6, stIdx: 5, mode: 'INDIVIDUAL', team: null, size: 1, pStatus: 'VERIFIED' },
    ];
    for (let idx = 0; idx < upcomingSample.length; idx++) {
      const s = upcomingSample[idx];
      const st = demoStudents[s.stIdx];
      await ensureRegistration({
        code: `CP-2026-UP${301 + idx}`,
        eventId: eventIds[s.evIdx],
        userId: studentIds[s.stIdx],
        studentName: st[0],
        usn: st[2],
        email: st[1],
        department: st[3],
        semester: st[4],
        phone: st[5],
        mode: s.mode,
        teamName: s.team,
        teamLeader: s.team ? st[0] : null,
        teamSize: s.size,
        paymentStatus: s.pStatus,
        attended: 0,
        attendedAt: null,
      });
    }

    const codeSprintExisting = await queryOne<{ c: number }>(
      'SELECT COUNT(*)::int as c FROM results WHERE event_id = $1',
      [eventIds[0]],
      client
    );
    const codeSprintResults = [
      { idx: 0, score: 960, pos: 1, ach: '1st Place — Gold Medalist (Solved 5/5 Problems)', delta: 2 },
      { idx: 1, score: 890, pos: 2, ach: '2nd Place — Silver Medalist (Optimal Time Complexity)', delta: 1 },
      { idx: 3, score: 830, pos: 3, ach: '3rd Place — Bronze Medalist', delta: 3 },
      { idx: 4, score: 740, pos: 4, ach: 'Finalist — Top 5 Programmer', delta: 0 },
      { idx: 2, score: 690, pos: 5, ach: 'Merit Qualifier', delta: -1 },
    ];
    if (!codeSprintExisting || codeSprintExisting.c === 0) {
      for (const res of codeSprintResults) {
        const st = demoStudents[res.idx];
        await execute(
          `
          INSERT INTO results (
            event_id, registration_id, user_id, student_name, usn, department, team_name,
            score, position, achievement, status, rank_delta, is_demo, published_at
          ) VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9, 'PUBLISHED', $10, 1, $11)
        `,
          [
            eventIds[0],
            regIds[res.idx],
            studentIds[res.idx],
            st[0],
            st[2],
            st[3],
            res.score,
            res.pos,
            res.ach,
            res.delta,
            '2026-11-19T11:00:00Z',
          ],
          client
        );
      }
    }

    const techNovaExisting = await queryOne<{ c: number }>(
      'SELECT COUNT(*)::int as c FROM results WHERE event_id = $1',
      [eventIds[1]],
      client
    );
    const techNovaResults = [
      { tnIdx: 0, stIdx: 0, team: 'ByteForce', score: 420, pos: 1, ach: '1st Place — Quiz Champions', delta: 1 },
      { tnIdx: 2, stIdx: 2, team: 'SiliconSparks', score: 380, pos: 2, ach: '2nd Place — Hardware & Systems Finalist', delta: 2 },
      { tnIdx: 1, stIdx: 1, team: 'LogicWeavers', score: 340, pos: 3, ach: '3rd Place — Rapid-Fire Qualifier', delta: -1 },
    ];
    if (!techNovaExisting || techNovaExisting.c === 0) {
      for (const res of techNovaResults) {
        const st = demoStudents[res.stIdx];
        await execute(
          `
          INSERT INTO results (
            event_id, registration_id, user_id, student_name, usn, department, team_name,
            score, position, achievement, status, rank_delta, is_demo, published_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PUBLISHED', $11, 1, $12)
        `,
          [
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
            '2026-11-26T10:30:00Z',
          ],
          client
        );
      }
    }

    for (let idx = 0; idx < 3; idx++) {
      const res = codeSprintResults[idx];
      const st = demoStudents[res.idx];
      const certType = res.pos === 1 ? 'FIRST_PLACE' : res.pos === 2 ? 'SECOND_PLACE' : 'THIRD_PLACE';
      await execute(
        `
        INSERT INTO certificates (
          certificate_code, user_id, event_id, registration_id, student_name, usn, department,
          event_title, event_date, certificate_type, achievement_text, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1)
        ON CONFLICT (certificate_code) DO NOTHING
      `,
        [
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
          res.ach,
        ],
        client
      );
    }

    await execute(
      `
      INSERT INTO feedback (event_id, user_id, registration_id, rating, organization_rating, comments, suggestions, is_demo)
      VALUES ($1, $2, $3, 5, 5, $4, $5, 1)
      ON CONFLICT (event_id, user_id) DO NOTHING
    `,
      [
        eventIds[0],
        studentIds[0],
        regIds[0],
        'Well-balanced algorithmic problem set and smooth lab workstation setup.',
        'Consider adding an extra 15 minutes for the final graph optimization problem.',
      ],
      client
    );
    await execute(
      `
      INSERT INTO feedback (event_id, user_id, registration_id, rating, organization_rating, comments, suggestions, is_demo)
      VALUES ($1, $2, $3, 5, 4, $4, $5, 1)
      ON CONFLICT (event_id, user_id) DO NOTHING
    `,
      [
        eventIds[0],
        studentIds[1],
        regIds[1],
        'Instant leaderboard feedback during the sprint kept the competition exciting.',
        'Provide printed rough sheets at the start of the contest.',
      ],
      client
    );

    await execute(
      `
      INSERT INTO app_settings (key, value) VALUES ('demo_seeded', '1')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `,
      [],
      client
    );
  });
}

async function migrateDemoPaymentData(): Promise<void> {
  const alreadyMigrated = await queryOne<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'payment_demo_migrated'"
  );
  if (alreadyMigrated) {
    return;
  }

  await withTransaction(async (client) => {
    await execute("UPDATE events SET event_type = 'PAID' WHERE registration_fee > 0", [], client);
    await execute("UPDATE events SET event_type = 'FREE' WHERE registration_fee <= 0", [], client);
    await execute(
      "UPDATE events SET unlimited_capacity = 1 WHERE slug = 'pixelfest-photography-competition'",
      [],
      client
    );
    await execute(
      "UPDATE events SET registration_fee = 0, event_type = 'FREE', status = 'Registration Open' WHERE slug = 'ai-innovation-challenge'",
      [],
      client
    );

    const paidEvents = await query<{
      id: number;
      title: string;
      slug: string;
      registration_fee: number;
    }>("SELECT id, title, slug, registration_fee FROM events WHERE event_type = 'PAID'", [], client);

    for (let idx = 0; idx < paidEvents.length; idx++) {
      const ev = paidEvents[idx];
      await execute(
        `
        INSERT INTO event_payment_configs (
          event_id, upi_enabled, upi_id, upi_recipient_name, upi_qr_image, bank_enabled,
          account_holder_name, bank_name, account_number, ifsc_code, branch_name, payment_instructions
        ) VALUES ($1, 1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (event_id) DO NOTHING
      `,
        [
          ev.id,
          '9036341673@ybl',
          'PhonePe UPI · CampusPulse BIET',
          '/assets/phonepe-qr.png',
          'Bapuji Institute of Engineering & Technology (Events)',
          'Canara Bank',
          `054210100${2140 + idx}`,
          'CNRB0000542',
          'Shamanur Road, Davangere',
          `Scan PhonePe UPI QR or pay exact Rs. ${ev.registration_fee} to 9036341673@ybl, then enter your 12-digit UTR number for Admin verification.`,
        ],
        client
      );
    }

    const paidRegs = await query<{
      id: number;
      event_id: number;
      user_id: number;
      registration_code: string;
      created_at: string;
      registration_fee: number;
    }>(
      `
      SELECT r.id, r.event_id, r.user_id, r.registration_code, r.created_at, e.registration_fee
      FROM registrations r
      JOIN events e ON e.id = r.event_id
      WHERE e.event_type = 'PAID' AND r.status IN ('CONFIRMED', 'APPROVED')
    `,
      [],
      client
    );

    for (let idx = 0; idx < paidRegs.length; idx++) {
      const reg = paidRegs[idx];
      const exists = await queryOne<{ id: number }>(
        'SELECT id FROM payments WHERE registration_id = $1',
        [reg.id],
        client
      );
      if (!exists) {
        await execute(
          "UPDATE registrations SET payment_status = 'VERIFIED' WHERE id = $1",
          [reg.id],
          client
        );
        await execute(
          `
          INSERT INTO payments (
            registration_id, event_id, user_id, payment_method, amount, transaction_reference,
            verification_status, verified_at, admin_notes, is_demo, submitted_at
          ) VALUES ($1, $2, $3, $4, $5, $6, 'VERIFIED', $7, 'Seeded demo verified payment record', 1, $8)
          ON CONFLICT DO NOTHING
        `,
          [
            reg.id,
            reg.event_id,
            reg.user_id,
            idx % 2 === 0 ? 'UPI' : 'BANK_TRANSFER',
            reg.registration_fee,
            `DEMO-UTR-4BD26${1001 + idx}`,
            reg.created_at,
            reg.created_at,
          ],
          client
        );
      }
    }

    const innovatex = await queryOne<{ id: number; registration_fee: number }>(
      "SELECT id, registration_fee FROM events WHERE slug = 'innovatex-project-exhibition'",
      [],
      client
    );
    const sneha = await queryOne<{
      id: number;
      name: string;
      usn: string;
      email: string;
      department: string;
      semester: string;
      phone: string;
    }>(
      "SELECT id, name, usn, email, department, semester, phone FROM users WHERE usn = '4BD23IS034'",
      [],
      client
    );

    if (innovatex && sneha) {
      const alreadyReg = await queryOne<{ id: number }>(
        'SELECT id FROM registrations WHERE event_id = $1 AND user_id = $2',
        [innovatex.id, sneha.id],
        client
      );
      if (!alreadyReg) {
        const secret = crypto.randomBytes(12).toString('hex');
        const regIns = await queryOne<{ id: number }>(
          `
          INSERT INTO registrations (
            registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
            participation_mode, team_name, team_leader, team_size, status, payment_status, is_demo
          ) VALUES ('CP-2026-IN409', $1, $2, $3, $4, $5, $6, $7, $8, $9, 'TEAM', 'VisionGrid', $10, 3, 'PENDING', 'SUBMITTED', 1)
          ON CONFLICT (registration_code) DO NOTHING
          RETURNING id
        `,
          [
            secret,
            innovatex.id,
            sneha.id,
            sneha.name,
            sneha.usn,
            sneha.email,
            sneha.department,
            sneha.semester,
            sneha.phone,
            sneha.name,
          ],
          client
        );
        if (regIns) {
          const regId = regIns.id;
          const futureIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
          await execute(
            "INSERT INTO seat_reservations (event_id, user_id, registration_id, seats_reserved, expiration_time, reservation_status) VALUES ($1, $2, $3, 1, $4, 'ACTIVE')",
            [innovatex.id, sneha.id, regId, futureIso],
            client
          );
          await execute(
            `
            INSERT INTO payments (
              registration_id, event_id, user_id, payment_method, amount, transaction_reference,
              verification_status, verified_at, admin_notes, is_demo, submitted_at
            ) VALUES ($1, $2, $3, 'UPI', $4, 'DEMO-UTR-634991820411', 'SUBMITTED', NULL, 'Demo payment submitted for Admin verification', 1, $5)
            ON CONFLICT DO NOTHING
          `,
            [regId, innovatex.id, sneha.id, innovatex.registration_fee, new Date().toISOString()],
            client
          );
        }
      }
    }

    await execute(
      `
      INSERT INTO app_settings (key, value) VALUES ('payment_demo_migrated', '1')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `,
      [],
      client
    );
  });
}

async function migratePhonePeUpiDefaults(): Promise<void> {
  const phonePeMigrated = await queryOne<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'phonepe_upi_migrated'"
  );
  if (!phonePeMigrated) {
    await execute(
      `
      UPDATE event_payment_configs
      SET upi_id = '9036341673@ybl',
          upi_recipient_name = 'PhonePe UPI · CampusPulse BIET',
          upi_qr_image = COALESCE(upi_qr_image, '/assets/phonepe-qr.png')
      WHERE upi_id LIKE 'biet.%'
         OR upi_id IS NULL
         OR upi_id = ''
    `
    );
    await execute(
      `
      INSERT INTO app_settings (key, value) VALUES ('phonepe_upi_migrated', '1')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `
    );
  }
}

async function seedWebsiteReviewsDefaults(): Promise<void> {
  const alreadySeeded = await queryOne<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'website_reviews_seeded'"
  );
  if (alreadySeeded) return;

  const existingCount = await queryOne<{ c: number }>(
    'SELECT COUNT(*)::int as c FROM website_reviews'
  );

  if (!existingCount || existingCount.c === 0) {
    const demoStudents = await query<{ id: number }>(
      "SELECT id FROM users WHERE role = 'STUDENT' AND is_demo = 1 ORDER BY id ASC LIMIT 3"
    );
    const adminUser = await queryOne<{ id: number }>(
      "SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1"
    );

    const samples = [
      {
        rating: 5,
        feedback:
          'Google Sign-In and instant QR pass generation made registering for BIET ISE technical events effortless from mobile.',
        suggestions: 'Add calendar reminders 24 hours before event check-in.',
      },
      {
        rating: 5,
        feedback:
          'Clear separation between free and paid events along with PhonePe UPI QR checkout keeps registration transparent and fast.',
        suggestions: 'Allow exporting team tickets as a single PDF bundle.',
      },
      {
        rating: 4,
        feedback:
          'Clean dashboard for tracking event approvals, certificates, and live department leaderboard standings.',
        suggestions: 'Include dark mode preference persistence across devices.',
      },
    ];

    for (let idx = 0; idx < demoStudents.length; idx++) {
      const st = demoStudents[idx];
      const s = samples[idx];
      if (s) {
        await execute(
          `
          INSERT INTO website_reviews (
            user_id, google_sub, rating, feedback_text, suggestions, moderation_status, moderated_by, moderated_at, is_demo
          ) VALUES ($1, NULL, $2, $3, $4, 'APPROVED', $5, NOW()::text, 1)
          ON CONFLICT (user_id) DO NOTHING
        `,
          [st.id, s.rating, s.feedback, s.suggestions, adminUser?.id ?? null]
        );
      }
    }
  }

  await execute(
    `
    INSERT INTO app_settings (key, value) VALUES ('website_reviews_seeded', '1')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `
  );
}

async function seedRealisticCatalogExpansion(): Promise<void> {
  const alreadyExpanded = await queryOne<{ value: string }>(
    "SELECT value FROM app_settings WHERE key = 'catalog_expansion_v2_seeded'"
  );
  if (alreadyExpanded) return;

  await withTransaction(async (client) => {
    const ensureBotUser = async (
      name: string,
      email: string,
      role: 'ORGANIZER' | 'STUDENT',
      usn: string,
      department: string,
      semester: string,
      phone: string
    ): Promise<number> => {
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM users WHERE lower(email) = lower($1)',
        [email],
        client
      );
      if (existing) return existing.id;
      const ins = await queryOne<{ id: number }>(
        `
        INSERT INTO users (
          name, email, password_hash, role, organizer_approved, usn, department, semester, phone,
          auth_provider, is_active, is_demo
        ) VALUES ($1, $2, NULL, $3, 1, $4, $5, $6, $7, 'google', 1, 1)
        RETURNING id
      `,
        [name, email, role, usn, department, semester, phone],
        client
      );
      return ins!.id;
    };

    const orgVivekId = await ensureBotUser(
      'Dr. Vivek Kulkarni',
      'vivek.kulkarni@bietdvg.edu',
      'ORGANIZER',
      'FAC-CSE-08',
      'Computer Science & Engineering',
      'Faculty',
      '+91 9845231090'
    );
    const orgRajeshwariId = await ensureBotUser(
      'Prof. Rajeshwari M',
      'rajeshwari.m@bietdvg.edu',
      'ORGANIZER',
      'FAC-ECE-11',
      'Electronics & Communication',
      'Faculty',
      '+91 9845231094'
    );

    const realisticStudentSpecs = [
      {
        name: 'Nikhil Bharadwaj',
        email: 'nikhil.4bd23is045@bietdvg.edu',
        usn: '4BD23IS045',
        dept: 'Information Science & Engineering',
        sem: '5th Sem',
        phone: '+91 9741283901',
      },
      {
        name: 'Ananya Joshi',
        email: 'ananya.4bd23cs061@bietdvg.edu',
        usn: '4BD23CS061',
        dept: 'Computer Science & Engineering',
        sem: '5th Sem',
        phone: '+91 9741283902',
      },
      {
        name: 'Varun Hegde',
        email: 'varun.4bd22ec019@bietdvg.edu',
        usn: '4BD22EC019',
        dept: 'Electronics & Communication',
        sem: '7th Sem',
        phone: '+91 9741283903',
      },
      {
        name: 'Pooja Kulkarni',
        email: 'pooja.4bd24ai033@bietdvg.edu',
        usn: '4BD24AI033',
        dept: 'AI & Machine Learning',
        sem: '3rd Sem',
        phone: '+91 9741283904',
      },
      {
        name: 'Siddharth Gowda',
        email: 'siddharth.4bd23cv014@bietdvg.edu',
        usn: '4BD23CV014',
        dept: 'Civil Engineering',
        sem: '5th Sem',
        phone: '+91 9741283905',
      },
      {
        name: 'Rashmi Patil',
        email: 'rashmi.4bd22ee028@bietdvg.edu',
        usn: '4BD22EE028',
        dept: 'Electrical & Electronics',
        sem: '7th Sem',
        phone: '+91 9741283906',
      },
      {
        name: 'Harshavardhan S',
        email: 'harsha.4bd24cs052@bietdvg.edu',
        usn: '4BD24CS052',
        dept: 'Computer Science & Engineering',
        sem: '3rd Sem',
        phone: '+91 9741283907',
      },
      {
        name: 'Keerthana Rao',
        email: 'keerthana.4bd23is078@bietdvg.edu',
        usn: '4BD23IS078',
        dept: 'Information Science & Engineering',
        sem: '5th Sem',
        phone: '+91 9741283908',
      },
      {
        name: 'Pranav Shetty',
        email: 'pranav.4bd22me041@bietdvg.edu',
        usn: '4BD22ME041',
        dept: 'Mechanical Engineering',
        sem: '7th Sem',
        phone: '+91 9741283909',
      },
      {
        name: 'Spoorthi Naik',
        email: 'spoorthi.4bd23ai009@bietdvg.edu',
        usn: '4BD23AI009',
        dept: 'AI & Machine Learning',
        sem: '5th Sem',
        phone: '+91 9741283910',
      },
    ];

    const realisticStudents: Array<(typeof realisticStudentSpecs)[number] & { id: number }> = [];
    for (const s of realisticStudentSpecs) {
      realisticStudents.push({
        ...s,
        id: await ensureBotUser(s.name, s.email, 'STUDENT', s.usn, s.dept, s.sem, s.phone),
      });
    }

    const getCatId = async (slug: string): Promise<number | null> => {
      const row = await queryOne<{ id: number }>(
        'SELECT id FROM categories WHERE slug = $1',
        [slug],
        client
      );
      return row ? row.id : null;
    };

    const expansionEvents = [
      {
        title: 'Cloud & Kubernetes Hands-On Bootcamp',
        slug: 'cloud-kubernetes-hands-on-bootcamp',
        categorySlug: 'workshops',
        organizerId: orgVivekId,
        description:
          'Full-day practical workshop on containerizing Node.js microservices, Docker Compose, Kubernetes pods, and cloud CI/CD pipelines hosted by the ISE & CSE Cloud Cell.',
        eventDate: '2027-01-19',
        startTime: '09:30',
        endTime: '16:30',
        venue: 'ISE Cloud Computing Lab, BIET',
        regOpen: '2026-12-05',
        regDeadline: '2027-01-15',
        maxParticipants: 60,
        unlimited: 0,
        eventType: 'FREE' as const,
        ptype: 'INDIVIDUAL' as const,
        minTeam: 1,
        maxTeam: 1,
        eligibility: 'Open to 3rd, 5th, and 7th semester CSE, ISE, and AI&ML students',
        rules: 'Bring a laptop with Git and Docker Desktop installed. Participation certificates issued post-attendance.',
        fee: 0,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'Embedded IoT & Edge AI Workshop',
        slug: 'embedded-iot-edge-ai-workshop',
        categorySlug: 'workshops',
        organizerId: orgRajeshwariId,
        description:
          'Guided hardware lab building ESP32 sensor telemetry nodes and running lightweight TinyML anomaly detection models in real time.',
        eventDate: '2026-11-29',
        startTime: '09:30',
        endTime: '17:00',
        venue: 'ECE Embedded Systems Lab, BIET',
        regOpen: '2026-11-10',
        regDeadline: '2026-11-26',
        maxParticipants: 40,
        unlimited: 0,
        eventType: 'PAID' as const,
        ptype: 'TEAM' as const,
        minTeam: 2,
        maxTeam: 2,
        eligibility: 'Teams of 2 students across ECE, EEE, ISE, and CSE',
        rules: 'Hardware kits supplied at bench. Teams graded on sensor calibration and live MQTT dashboard demo.',
        fee: 150,
        status: 'Completed',
        featured: 0,
      },
      {
        title: 'GenAI in Enterprise Systems – Industry Colloquium',
        slug: 'genai-enterprise-systems-seminar',
        categorySlug: 'seminars',
        organizerId: orgVivekId,
        description:
          'Keynote seminar by BIET alumni architects from Bengaluru covering RAG pipelines, evaluation harnesses, and responsible AI deployment at scale.',
        eventDate: '2027-01-14',
        startTime: '10:30',
        endTime: '13:00',
        venue: 'Sir M. Visvesvaraya Seminar Hall, BIET',
        regOpen: '2026-12-05',
        regDeadline: '2027-01-11',
        maxParticipants: 0,
        unlimited: 1,
        eventType: 'FREE' as const,
        ptype: 'INDIVIDUAL' as const,
        minTeam: 1,
        maxTeam: 1,
        eligibility: 'Open to all BIET UG & PG students and faculty',
        rules: 'Seating opens 20 minutes before keynote. Scan QR ticket at seminar hall entrance for attendance.',
        fee: 0,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'Cybersecurity & Zero-Trust Architecture Seminar',
        slug: 'cybersecurity-zero-trust-seminar',
        categorySlug: 'seminars',
        organizerId: orgVivekId,
        description:
          'Technical briefing on identity-aware proxies, OWASP API Top 10 defenses, and live capture-the-flag incident response walkthroughs.',
        eventDate: '2026-11-21',
        startTime: '14:00',
        endTime: '16:30',
        venue: 'C.V. Raman Auditorium, BIET',
        regOpen: '2026-11-03',
        regDeadline: '2026-11-18',
        maxParticipants: 180,
        unlimited: 0,
        eventType: 'FREE' as const,
        ptype: 'INDIVIDUAL' as const,
        minTeam: 1,
        maxTeam: 1,
        eligibility: 'All BIET engineering students',
        rules: 'Interactive Q&A and live vulnerability triage demonstration.',
        fee: 0,
        status: 'Completed',
        featured: 0,
      },
      {
        title: 'ValoCampus 5v5 – Inter-Branch Esports Championship',
        slug: 'valocampus-5v5-esports-championship',
        categorySlug: 'gaming',
        organizerId: orgVivekId,
        description:
          'Official BIET inter-departmental 5v5 tactical shooter tournament featuring double-elimination brackets, live stage casting, and LAN finals.',
        eventDate: '2027-01-28',
        startTime: '10:00',
        endTime: '18:30',
        venue: 'BIET Esports & Student Activity Arena',
        regOpen: '2026-12-08',
        regDeadline: '2027-01-24',
        maxParticipants: 32,
        unlimited: 0,
        eventType: 'PAID' as const,
        ptype: 'TEAM' as const,
        minTeam: 5,
        maxTeam: 5,
        eligibility: '5-player squads from BIET with valid college ID cards',
        rules: 'Standard tournament patch, no third-party overlays, anti-cheat client mandatory.',
        fee: 250,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'BGMI Tactical Showdown – Campus Cup',
        slug: 'bgmi-tactical-showdown-campus-cup',
        categorySlug: 'gaming',
        organizerId: orgRajeshwariId,
        description:
          'Four-map mobile esports championship across Erangel, Miramar, and Sanhok with official placement and elimination point scoring.',
        eventDate: '2026-12-02',
        startTime: '11:00',
        endTime: '17:30',
        venue: 'BIET Student Centre Main Hall',
        regOpen: '2026-11-14',
        regDeadline: '2026-11-29',
        maxParticipants: 25,
        unlimited: 0,
        eventType: 'PAID' as const,
        ptype: 'TEAM' as const,
        minTeam: 4,
        maxTeam: 4,
        eligibility: 'Squads of 4 BIET students; emulators and triggers prohibited',
        rules: 'Handheld mobile devices only; room ID shared 15 minutes prior to match start.',
        fee: 200,
        status: 'Completed',
        featured: 0,
      },
      {
        title: 'IEEE Student Paper Presentation – Samshodhana 2027',
        slug: 'ieee-paper-presentation-samshodhana',
        categorySlug: 'academic-competitions',
        organizerId: orgRajeshwariId,
        description:
          'Annual peer-reviewed technical paper colloquium inviting original student research across VLSI, Sustainable Infrastructure, AI Systems, and Smart Grids.',
        eventDate: '2027-02-11',
        startTime: '09:30',
        endTime: '16:00',
        venue: 'BIET Academic Senate Hall',
        regOpen: '2026-12-08',
        regDeadline: '2027-02-07',
        maxParticipants: 50,
        unlimited: 0,
        eventType: 'PAID' as const,
        ptype: 'TEAM' as const,
        minTeam: 1,
        maxTeam: 3,
        eligibility: 'UG & PG engineering authors (1 to 3 authors per paper)',
        rules: 'IEEE two-column format PDF, 8 minutes presentation + 4 minutes faculty jury viva.',
        fee: 100,
        status: 'Registration Open',
        featured: 1,
      },
      {
        title: 'National Engineering Debate & Policy Forum',
        slug: 'national-engineering-debate-policy-forum',
        categorySlug: 'academic-competitions',
        organizerId: orgVivekId,
        description:
          'Structured parliamentary debate and technology policy adjudication examining AI regulation, open-source infrastructure, and green mobility.',
        eventDate: '2026-11-27',
        startTime: '10:00',
        endTime: '15:30',
        venue: 'BIET Central Library Colloquium Room',
        regOpen: '2026-11-08',
        regDeadline: '2026-11-24',
        maxParticipants: 64,
        unlimited: 0,
        eventType: 'FREE' as const,
        ptype: 'INDIVIDUAL' as const,
        minTeam: 1,
        maxTeam: 1,
        eligibility: 'Open to all BIET students across all semesters',
        rules: 'Preliminary impromptu speeches followed by 3-on-3 parliamentary finals.',
        fee: 0,
        status: 'Completed',
        featured: 0,
      },
      {
        title: 'AlgoArena – Winter Competitive Coding Sprint',
        slug: 'algoarena-winter-coding-sprint',
        categorySlug: 'coding-competitions',
        organizerId: orgVivekId,
        description:
          'Rated campus competitive programming round featuring dynamic programming, graph theory, and greedy optimization challenges.',
        eventDate: '2027-01-21',
        startTime: '14:00',
        endTime: '17:00',
        venue: 'CSE Programming Lab Complex, BIET',
        regOpen: '2026-12-06',
        regDeadline: '2027-01-18',
        maxParticipants: 120,
        unlimited: 0,
        eventType: 'FREE' as const,
        ptype: 'INDIVIDUAL' as const,
        minTeam: 1,
        maxTeam: 1,
        eligibility: 'All B.E., B.Tech, and MCA students at BIET',
        rules: '6 algorithmic problems in 180 minutes; ICPC-style time penalty tiebreaker.',
        fee: 0,
        status: 'Registration Open',
        featured: 0,
      },
      {
        title: 'BIET Checkmate – Inter-Department Chess Classic',
        slug: 'biet-checkmate-chess-classic',
        categorySlug: 'sports',
        organizerId: orgRajeshwariId,
        description:
          '7-round FIDE Swiss rapid chess tournament crowning BIET Davangere campus grandmaster and inter-departmental team champions.',
        eventDate: '2026-11-23',
        startTime: '09:00',
        endTime: '16:00',
        venue: 'BIET Indoor Sports Pavilion',
        regOpen: '2026-11-04',
        regDeadline: '2026-11-20',
        maxParticipants: 80,
        unlimited: 0,
        eventType: 'FREE' as const,
        ptype: 'INDIVIDUAL' as const,
        minTeam: 1,
        maxTeam: 1,
        eligibility: 'All registered BIET students',
        rules: '15+10 rapid time control under standard FIDE touch-move rules.',
        fee: 0,
        status: 'Completed',
        featured: 0,
      },
    ];

    const eventIdBySlug = new Map<string, number>();
    for (let idx = 0; idx < expansionEvents.length; idx++) {
      const ev = expansionEvents[idx];
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM events WHERE slug = $1',
        [ev.slug],
        client
      );
      if (existing) {
        eventIdBySlug.set(ev.slug, existing.id);
        continue;
      }
      const catId = await getCatId(ev.categorySlug);
      if (!catId) continue;

      const ins = await queryOne<{ id: number }>(
        `
        INSERT INTO events (
          title, slug, description, image_url, category_id, organizer_id,
          event_date, start_time, end_time, venue,
          registration_open_date, registration_deadline, max_participants, unlimited_capacity, event_type,
          participation_type, min_team_size, max_team_size,
          eligibility, rules, contact_info, registration_fee,
          status, approval_status, is_featured, is_demo
        ) VALUES ($1, $2, $3, '', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, '+91 9036341673', $20, $21, 'APPROVED', $22, 1)
        RETURNING id
      `,
        [
          ev.title,
          ev.slug,
          ev.description,
          catId,
          ev.organizerId,
          ev.eventDate,
          ev.startTime,
          ev.endTime,
          ev.venue,
          ev.regOpen,
          ev.regDeadline,
          ev.maxParticipants,
          ev.unlimited,
          ev.eventType,
          ev.ptype,
          ev.minTeam,
          ev.maxTeam,
          ev.eligibility,
          ev.rules,
          ev.fee,
          ev.status,
          ev.featured,
        ],
        client
      );
      const evId = ins!.id;
      eventIdBySlug.set(ev.slug, evId);

      if (ev.eventType === 'PAID') {
        await execute(
          `
          INSERT INTO event_payment_configs (
            event_id, upi_enabled, upi_id, upi_recipient_name, upi_qr_image, bank_enabled,
            account_holder_name, bank_name, account_number, ifsc_code, branch_name, payment_instructions
          ) VALUES ($1, 1, '9036341673@ybl', 'PhonePe UPI · CampusPulse BIET', '/assets/phonepe-qr.png', 1,
            'Bapuji Institute of Engineering & Technology (Events)', 'Canara Bank', $2, 'CNRB0000542',
            'Shamanur Road, Davangere', $3)
          ON CONFLICT (event_id) DO NOTHING
        `,
          [
            evId,
            `054210100${3200 + idx}`,
            `Scan PhonePe UPI QR or pay exact Rs. ${ev.fee} to 9036341673@ybl, then enter your 12-digit UTR number for Admin verification.`,
          ],
          client
        );
      }
    }

    let paySeq = 9001;
    const ensureReg = async (
      slug: string,
      st: (typeof realisticStudents)[number],
      code: string,
      opts: {
        mode?: 'INDIVIDUAL' | 'TEAM';
        teamName?: string | null;
        teamSize?: number;
        status?: 'CONFIRMED' | 'PENDING';
        paymentStatus?: 'NOT_REQUIRED' | 'VERIFIED' | 'SUBMITTED';
        attended?: boolean;
        attendedAt?: string | null;
        fee?: number;
        utr?: string;
      } = {}
    ): Promise<number | null> => {
      const eventId = eventIdBySlug.get(slug);
      if (!eventId) return null;
      const existing = await queryOne<{ id: number }>(
        'SELECT id FROM registrations WHERE registration_code = $1 OR (event_id = $2 AND user_id = $3)',
        [code, eventId, st.id],
        client
      );
      if (existing) return existing.id;

      const mode = opts.mode || 'INDIVIDUAL';
      const status = opts.status || 'CONFIRMED';
      const paymentStatus = opts.paymentStatus || 'NOT_REQUIRED';
      const attended = opts.attended ? 1 : 0;

      const r = await queryOne<{ id: number }>(
        `
        INSERT INTO registrations (
          registration_code, qr_secret, event_id, user_id, student_name, usn, email, department, semester, phone,
          participation_mode, team_name, team_leader, team_size, status, payment_status, attendance_marked, attendance_marked_at, is_demo
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, 1)
        RETURNING id
      `,
        [
          code,
          crypto.randomBytes(12).toString('hex'),
          eventId,
          st.id,
          st.name,
          st.usn,
          st.email,
          st.dept,
          st.sem,
          st.phone,
          mode,
          opts.teamName ?? null,
          opts.teamName ? st.name : null,
          opts.teamSize ?? 1,
          status,
          paymentStatus,
          attended,
          opts.attendedAt ?? null,
        ],
        client
      );
      const regId = r!.id;

      if ((paymentStatus === 'VERIFIED' || paymentStatus === 'SUBMITTED') && opts.fee && opts.fee > 0) {
        const subId = `CP-PAY-2026-${paySeq++}`;
        const ts = opts.attendedAt || new Date().toISOString();
        await execute(
          `
          INSERT INTO payments (
            payment_submission_id, registration_id, event_id, user_id, payment_method, payment_gateway,
            amount, transaction_reference, verification_status, verified_at, admin_notes, is_demo, submitted_at
          ) VALUES ($1, $2, $3, $4, $5, 'MANUAL_PHONEPE_UPI', $6, $7, $8, $9, $10, 1, $11)
          ON CONFLICT DO NOTHING
        `,
          [
            subId,
            regId,
            eventId,
            st.id,
            paySeq % 2 === 0 ? 'UPI' : 'BANK_TRANSFER',
            opts.fee,
            opts.utr || `6349880${paySeq}12`,
            paymentStatus,
            paymentStatus === 'VERIFIED' ? ts : null,
            paymentStatus === 'VERIFIED'
              ? 'Verified against PhonePe statement (9036341673@ybl)'
              : 'Awaiting PhonePe UTR verification',
            ts,
          ],
          client
        );
      }

      return regId;
    };

    const iotRegs = [
      await ensureReg('embedded-iot-edge-ai-workshop', realisticStudents[0], 'CP-2026-IOT501', {
        mode: 'TEAM',
        teamName: 'EdgeNodes',
        teamSize: 2,
        paymentStatus: 'VERIFIED',
        attended: true,
        attendedAt: '2026-11-29T09:15:00Z',
        fee: 150,
        utr: '633104829101',
      }),
      await ensureReg('embedded-iot-edge-ai-workshop', realisticStudents[2], 'CP-2026-IOT502', {
        mode: 'TEAM',
        teamName: 'VoltPulse',
        teamSize: 2,
        paymentStatus: 'VERIFIED',
        attended: true,
        attendedAt: '2026-11-29T09:18:00Z',
        fee: 150,
        utr: '633104829102',
      }),
      await ensureReg('embedded-iot-edge-ai-workshop', realisticStudents[5], 'CP-2026-IOT503', {
        mode: 'TEAM',
        teamName: 'SenseCraft',
        teamSize: 2,
        paymentStatus: 'VERIFIED',
        attended: true,
        attendedAt: '2026-11-29T09:22:00Z',
        fee: 150,
        utr: '633104829103',
      }),
    ];

    const secRegs = [
      await ensureReg('cybersecurity-zero-trust-seminar', realisticStudents[1], 'CP-2026-SEC601', {
        attended: true,
        attendedAt: '2026-11-21T13:50:00Z',
      }),
      await ensureReg('cybersecurity-zero-trust-seminar', realisticStudents[7], 'CP-2026-SEC602', {
        attended: true,
        attendedAt: '2026-11-21T13:54:00Z',
      }),
      await ensureReg('cybersecurity-zero-trust-seminar', realisticStudents[9], 'CP-2026-SEC603', {
        attended: true,
        attendedAt: '2026-11-21T13:57:00Z',
      }),
    ];

    const bgmiRegs = [
      await ensureReg('bgmi-tactical-showdown-campus-cup', realisticStudents[6], 'CP-2026-GAM701', {
        mode: 'TEAM',
        teamName: 'ApexDavangere',
        teamSize: 4,
        paymentStatus: 'VERIFIED',
        attended: true,
        attendedAt: '2026-12-02T10:40:00Z',
        fee: 200,
        utr: '633610294501',
      }),
      await ensureReg('bgmi-tactical-showdown-campus-cup', realisticStudents[8], 'CP-2026-GAM702', {
        mode: 'TEAM',
        teamName: 'MechStrikers',
        teamSize: 4,
        paymentStatus: 'VERIFIED',
        attended: true,
        attendedAt: '2026-12-02T10:44:00Z',
        fee: 200,
        utr: '633610294502',
      }),
      await ensureReg('bgmi-tactical-showdown-campus-cup', realisticStudents[4], 'CP-2026-GAM703', {
        mode: 'TEAM',
        teamName: 'CivicPhantom',
        teamSize: 4,
        paymentStatus: 'VERIFIED',
        attended: true,
        attendedAt: '2026-12-02T10:48:00Z',
        fee: 200,
        utr: '633610294503',
      }),
    ];

    const debateRegs = [
      await ensureReg('national-engineering-debate-policy-forum', realisticStudents[3], 'CP-2026-DEB801', {
        attended: true,
        attendedAt: '2026-11-27T09:45:00Z',
      }),
      await ensureReg('national-engineering-debate-policy-forum', realisticStudents[7], 'CP-2026-DEB802', {
        attended: true,
        attendedAt: '2026-11-27T09:47:00Z',
      }),
      await ensureReg('national-engineering-debate-policy-forum', realisticStudents[4], 'CP-2026-DEB803', {
        attended: true,
        attendedAt: '2026-11-27T09:51:00Z',
      }),
    ];

    const chessRegs = [
      await ensureReg('biet-checkmate-chess-classic', realisticStudents[0], 'CP-2026-CHS901', {
        attended: true,
        attendedAt: '2026-11-23T08:45:00Z',
      }),
      await ensureReg('biet-checkmate-chess-classic', realisticStudents[3], 'CP-2026-CHS902', {
        attended: true,
        attendedAt: '2026-11-23T08:48:00Z',
      }),
      await ensureReg('biet-checkmate-chess-classic', realisticStudents[6], 'CP-2026-CHS903', {
        attended: true,
        attendedAt: '2026-11-23T08:51:00Z',
      }),
    ];

    await ensureReg('cloud-kubernetes-hands-on-bootcamp', realisticStudents[0], 'CP-2027-CLD101');
    await ensureReg('cloud-kubernetes-hands-on-bootcamp', realisticStudents[1], 'CP-2027-CLD102');
    await ensureReg('cloud-kubernetes-hands-on-bootcamp', realisticStudents[9], 'CP-2027-CLD103');
    await ensureReg('genai-enterprise-systems-seminar', realisticStudents[2], 'CP-2027-GEN201');
    await ensureReg('genai-enterprise-systems-seminar', realisticStudents[3], 'CP-2027-GEN202');
    await ensureReg('algoarena-winter-coding-sprint', realisticStudents[1], 'CP-2027-ALG301');
    await ensureReg('algoarena-winter-coding-sprint', realisticStudents[6], 'CP-2027-ALG302');
    await ensureReg('valocampus-5v5-esports-championship', realisticStudents[6], 'CP-2027-VAL401', {
      mode: 'TEAM',
      teamName: 'CSE Valiant Five',
      teamSize: 5,
      paymentStatus: 'VERIFIED',
      fee: 250,
      utr: '634419283701',
    });
    await ensureReg('valocampus-5v5-esports-championship', realisticStudents[0], 'CP-2027-VAL402', {
      mode: 'TEAM',
      teamName: 'ISE Vanguard',
      teamSize: 5,
      status: 'PENDING',
      paymentStatus: 'SUBMITTED',
      fee: 250,
      utr: '634419283799',
    });
    await ensureReg('ieee-paper-presentation-samshodhana', realisticStudents[7], 'CP-2027-IEE501', {
      mode: 'TEAM',
      teamName: 'SmartGrid BIET',
      teamSize: 2,
      paymentStatus: 'VERIFIED',
      fee: 100,
      utr: '634419283801',
    });

    const publishPodium = async (
      slug: string,
      eventTitle: string,
      eventDate: string,
      publishedAt: string,
      prefix: string,
      entries: Array<{
        st: (typeof realisticStudents)[number];
        regId: number | null;
        team: string | null;
        score: number;
        pos: 1 | 2 | 3;
        ach: string;
        delta: number;
      }>
    ) => {
      const eventId = eventIdBySlug.get(slug);
      if (!eventId) return;
      const existingCount = await queryOne<{ c: number }>(
        'SELECT COUNT(*)::int as c FROM results WHERE event_id = $1',
        [eventId],
        client
      );
      if (existingCount && existingCount.c > 0) return;

      for (const entry of entries) {
        await execute(
          `
          INSERT INTO results (
            event_id, registration_id, user_id, student_name, usn, department, team_name,
            score, position, achievement, status, rank_delta, is_demo, published_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PUBLISHED', $11, 1, $12)
        `,
          [
            eventId,
            entry.regId,
            entry.st.id,
            entry.st.name,
            entry.st.usn,
            entry.st.dept,
            entry.team,
            entry.score,
            entry.pos,
            entry.ach,
            entry.delta,
            publishedAt,
          ],
          client
        );
        const certType =
          entry.pos === 1 ? 'FIRST_PLACE' : entry.pos === 2 ? 'SECOND_PLACE' : 'THIRD_PLACE';
        await execute(
          `
          INSERT INTO certificates (
            certificate_code, user_id, event_id, registration_id, student_name, usn, department,
            event_title, event_date, certificate_type, achievement_text, is_demo
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1)
          ON CONFLICT (certificate_code) DO NOTHING
        `,
          [
            `BIET-CP-2026-${prefix}-0${entry.pos}`,
            entry.st.id,
            eventId,
            entry.regId,
            entry.st.name,
            entry.st.usn,
            entry.st.dept,
            eventTitle,
            eventDate,
            certType,
            entry.ach,
          ],
          client
        );
      }
    };

    await publishPodium(
      'embedded-iot-edge-ai-workshop',
      'Embedded IoT & Edge AI Workshop',
      '2026-11-29',
      '2026-11-30T11:00:00Z',
      'IOT',
      [
        {
          st: realisticStudents[2],
          regId: iotRegs[1],
          team: 'VoltPulse',
          score: 940,
          pos: 1,
          ach: '1st Place — Best Edge AI Sensor Node',
          delta: 2,
        },
        {
          st: realisticStudents[0],
          regId: iotRegs[0],
          team: 'EdgeNodes',
          score: 880,
          pos: 2,
          ach: '2nd Place — Low-Power Telemetry Prototype',
          delta: 1,
        },
        {
          st: realisticStudents[5],
          regId: iotRegs[2],
          team: 'SenseCraft',
          score: 825,
          pos: 3,
          ach: '3rd Place — Real-Time Anomaly Alerting',
          delta: 2,
        },
      ]
    );

    await publishPodium(
      'bgmi-tactical-showdown-campus-cup',
      'BGMI Tactical Showdown – Campus Cup',
      '2026-12-02',
      '2026-12-03T12:00:00Z',
      'GAM',
      [
        {
          st: realisticStudents[6],
          regId: bgmiRegs[0],
          team: 'ApexDavangere',
          score: 910,
          pos: 1,
          ach: '1st Place — Campus Cup Esports Champions',
          delta: 3,
        },
        {
          st: realisticStudents[8],
          regId: bgmiRegs[1],
          team: 'MechStrikers',
          score: 845,
          pos: 2,
          ach: '2nd Place — Top Fragging Squad Runner-Up',
          delta: 1,
        },
        {
          st: realisticStudents[4],
          regId: bgmiRegs[2],
          team: 'CivicPhantom',
          score: 790,
          pos: 3,
          ach: '3rd Place — Bronze Finalists',
          delta: 0,
        },
      ]
    );

    await publishPodium(
      'national-engineering-debate-policy-forum',
      'National Engineering Debate & Policy Forum',
      '2026-11-27',
      '2026-11-28T10:30:00Z',
      'DEB',
      [
        {
          st: realisticStudents[3],
          regId: debateRegs[0],
          team: null,
          score: 920,
          pos: 1,
          ach: '1st Place — Best Parliamentary Speaker',
          delta: 2,
        },
        {
          st: realisticStudents[7],
          regId: debateRegs[1],
          team: null,
          score: 870,
          pos: 2,
          ach: '2nd Place — Policy Adjudication Silver',
          delta: 1,
        },
        {
          st: realisticStudents[4],
          regId: debateRegs[2],
          team: null,
          score: 810,
          pos: 3,
          ach: '3rd Place — Rebuttal Merit Award',
          delta: 1,
        },
      ]
    );

    await publishPodium(
      'biet-checkmate-chess-classic',
      'BIET Checkmate – Inter-Department Chess Classic',
      '2026-11-23',
      '2026-11-24T11:15:00Z',
      'CHS',
      [
        {
          st: realisticStudents[0],
          regId: chessRegs[0],
          team: null,
          score: 680,
          pos: 1,
          ach: '1st Place — Undefeated 6.5/7 Swiss Champion',
          delta: 2,
        },
        {
          st: realisticStudents[3],
          regId: chessRegs[1],
          team: null,
          score: 610,
          pos: 2,
          ach: '2nd Place — Rapid Chess Silver Medalist',
          delta: 1,
        },
        {
          st: realisticStudents[6],
          regId: chessRegs[2],
          team: null,
          score: 575,
          pos: 3,
          ach: '3rd Place — Tiebreak Bronze',
          delta: 0,
        },
      ]
    );

    const feedbackEntries = [
      {
        slug: 'embedded-iot-edge-ai-workshop',
        st: realisticStudents[0],
        regId: iotRegs[0],
        rating: 5,
        orgRating: 5,
        comments:
          'Hands-on ESP32 kits worked right out of the box and faculty mentors walked us through quantizing our TinyML model step by step.',
        suggestions: 'Share the GitHub firmware repository one day prior to the lab.',
      },
      {
        slug: 'embedded-iot-edge-ai-workshop',
        st: realisticStudents[2],
        regId: iotRegs[1],
        rating: 5,
        orgRating: 4,
        comments:
          'Loved testing live MQTT telemetry in the ECE lab. Great balance between hardware wiring and edge inference.',
        suggestions: 'Extend the afternoon debugging session by 30 minutes.',
      },
      {
        slug: 'cybersecurity-zero-trust-seminar',
        st: realisticStudents[1],
        regId: secRegs[0],
        rating: 5,
        orgRating: 5,
        comments:
          'The live API security walkthrough and zero-trust token validation demo were directly applicable to our mini-project.',
        suggestions: 'Host a follow-up hands-on CTF weekend next semester.',
      },
      {
        slug: 'cybersecurity-zero-trust-seminar',
        st: realisticStudents[7],
        regId: secRegs[1],
        rating: 4,
        orgRating: 5,
        comments:
          'Crisp presentation with real production examples rather than generic slides. QR check-in at the auditorium took under 10 seconds.',
        suggestions: 'Make the slide deck available on the event page after completion.',
      },
      {
        slug: 'bgmi-tactical-showdown-campus-cup',
        st: realisticStudents[6],
        regId: bgmiRegs[0],
        rating: 5,
        orgRating: 5,
        comments:
          'Custom rooms started right on schedule and the live points table kept every squad hyped between maps.',
        suggestions: 'Stream the final lobby on the central student center projector.',
      },
      {
        slug: 'national-engineering-debate-policy-forum',
        st: realisticStudents[3],
        regId: debateRegs[0],
        rating: 5,
        orgRating: 5,
        comments:
          'Thought-provoking motions on AI ethics and sustainable infrastructure with constructive feedback from the faculty adjudication panel.',
        suggestions: 'Conduct an inter-college round in the upcoming even semester.',
      },
      {
        slug: 'biet-checkmate-chess-classic',
        st: realisticStudents[0],
        regId: chessRegs[0],
        rating: 5,
        orgRating: 5,
        comments:
          'Swiss pairings were posted cleanly after every round and digital chess clocks kept matches fair and punctual.',
        suggestions: 'Add an optional blitz tiebreaker bracket after round 7.',
      },
    ];

    for (const fb of feedbackEntries) {
      const eventId = eventIdBySlug.get(fb.slug);
      if (eventId && fb.regId) {
        await execute(
          `
          INSERT INTO feedback (
            event_id, user_id, registration_id, rating, organization_rating, comments, suggestions, moderation_status, is_demo
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'APPROVED', 1)
          ON CONFLICT (event_id, user_id) DO NOTHING
        `,
          [eventId, fb.st.id, fb.regId, fb.rating, fb.orgRating, fb.comments, fb.suggestions],
          client
        );
      }
    }

    const adminUser = await queryOne<{ id: number }>(
      "SELECT id FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1",
      [],
      client
    );

    const webReviewSpecs = [
      {
        st: realisticStudents[0],
        rating: 5,
        text: 'Registering for both workshops and coding sprints takes seconds now. The QR attendance ticket loads cleanly even on low campus signal.',
        suggestions: 'Add branch-wise team invite links when registering squad events.',
        status: 'APPROVED' as const,
      },
      {
        st: realisticStudents[1],
        rating: 5,
        text: 'Love having separate tabs for Free Events and Paid Events with exact PhonePe UPI verification statuses and downloadable receipts.',
        suggestions: 'Include an iCal (.ics) export button on confirmed tickets.',
        status: 'APPROVED' as const,
      },
      {
        st: realisticStudents[2],
        rating: 4,
        text: 'Certificates and published winner standings appear right inside the student dashboard immediately after the event concludes.',
        suggestions: 'Allow filtering past events by semester.',
        status: 'APPROVED' as const,
      },
      {
        st: realisticStudents[3],
        rating: 5,
        text: 'Very clean academic UI built by our ISE seniors. Checking event rules, eligibility, and remaining seats is super straightforward.',
        suggestions: 'Add email notifications when waitlisted seats open up.',
        status: 'APPROVED' as const,
      },
      {
        st: realisticStudents[5],
        rating: 5,
        text: 'Submitting our PhonePe UTR reference took less than a minute and the admin verification update showed up right away.',
        suggestions: 'Add a quick FAQ tooltip on the 12-digit UTR format.',
        status: 'PENDING' as const,
      },
    ];

    for (const wr of webReviewSpecs) {
      await execute(
        `
        INSERT INTO website_reviews (
          user_id, google_sub, rating, feedback_text, suggestions, moderation_status, moderated_by, moderated_at, is_demo
        ) VALUES ($1, NULL, $2, $3, $4, $5, $6, CASE WHEN $7 = 'APPROVED' THEN NOW()::text ELSE NULL END, 1)
        ON CONFLICT (user_id) DO NOTHING
      `,
        [
          wr.st.id,
          wr.rating,
          wr.text,
          wr.suggestions,
          wr.status,
          wr.status === 'APPROVED' ? adminUser?.id ?? null : null,
          wr.status,
        ],
        client
      );
    }

    await execute(
      `
      INSERT INTO app_settings (key, value) VALUES ('catalog_expansion_v2_seeded', '1')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
    `,
      [],
      client
    );
  });
}

export async function releaseExpiredSeatReservations(client?: PoolClient): Promise<void> {
  const nowIso = new Date().toISOString();
  const expiredRows = await query<{ id: number; registration_id: number | null }>(
    `
    SELECT sr.id, sr.registration_id
    FROM seat_reservations sr
    LEFT JOIN registrations r ON r.id = sr.registration_id
    WHERE sr.reservation_status = 'ACTIVE'
      AND sr.expiration_time <= $1
      AND (r.payment_status IS NULL OR r.payment_status = 'PENDING_PAYMENT')
  `,
    [nowIso],
    client
  );

  if (expiredRows.length === 0) return;

  const reservationIds = expiredRows.map((r) => r.id);
  const registrationIds = expiredRows
    .map((r) => r.registration_id)
    .filter((id): id is number => id !== null);

  await execute(
    "UPDATE seat_reservations SET reservation_status = 'EXPIRED' WHERE id = ANY($1::int[])",
    [reservationIds],
    client
  );

  if (registrationIds.length > 0) {
    await execute(
      "UPDATE registrations SET status = 'CANCELLED' WHERE id = ANY($1::int[]) AND status = 'PENDING' AND payment_status = 'PENDING_PAYMENT'",
      [registrationIds],
      client
    );
  }
}

export async function getEventSeatStats(
  eventId: number,
  client?: PoolClient
): Promise<{
  total_capacity: number;
  unlimited_capacity: number;
  event_type: 'FREE' | 'PAID';
  confirmed_count: number;
  active_reservations_count: number;
  waitlist_count: number;
  available_seats: number | null;
} | null> {
  await releaseExpiredSeatReservations(client);

  const ev = await queryOne<{
    id: number;
    max_participants: number;
    unlimited_capacity: number;
    event_type: 'FREE' | 'PAID';
  }>(
    'SELECT id, max_participants, unlimited_capacity, event_type FROM events WHERE id = $1',
    [eventId],
    client
  );
  if (!ev) return null;

  const nowIso = new Date().toISOString();
  const confirmedRow = await queryOne<{ c: number }>(
    "SELECT COUNT(*)::int as c FROM registrations WHERE event_id = $1 AND status IN ('APPROVED', 'CONFIRMED')",
    [eventId],
    client
  );
  const activeResRow = await queryOne<{ c: number }>(
    "SELECT COUNT(*)::int as c FROM seat_reservations WHERE event_id = $1 AND reservation_status = 'ACTIVE' AND expiration_time > $2",
    [eventId, nowIso],
    client
  );
  const waitlistRow = await queryOne<{ c: number }>(
    "SELECT COUNT(*)::int as c FROM registrations WHERE event_id = $1 AND status = 'WAITLISTED'",
    [eventId],
    client
  );

  const confirmed = confirmedRow?.c ?? 0;
  const activeRes = activeResRow?.c ?? 0;
  const waitlist = waitlistRow?.c ?? 0;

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

export async function syncEventDeadlinesAndCapacities(client?: PoolClient): Promise<void> {
  await releaseExpiredSeatReservations(client);
  const today = new Date().toISOString().slice(0, 10);

  await execute(
    `
    UPDATE events
    SET status = 'Registration Closed', updated_at = NOW()::text
    WHERE status = 'Registration Open'
      AND registration_deadline < $1
  `,
    [today],
    client
  );

  await execute(
    `
    UPDATE events
    SET status = 'Registration Closed', updated_at = NOW()::text
    WHERE status = 'Registration Open'
      AND NOT (event_type = 'FREE' AND unlimited_capacity = 1)
      AND waitlist_enabled = 0
      AND (
        SELECT COUNT(*) FROM registrations r
        WHERE r.event_id = events.id AND r.status IN ('APPROVED', 'CONFIRMED')
      ) >= max_participants
  `,
    [],
    client
  );
}
