import { dashboardPage, documentPage, documentsPage, loginPage, otherPage } from './pages';
import { parseVariant, type Variant } from './variants';

export { faults, variants, type Fault } from './variants';

export interface Portal {
  origin: string;
  /** Synthetic values keyed by fixture key. */
  values: Record<string, string>;
  /** Count server-side sign-in attempts independently of test actions. */
  readonly loginAttempts: number;
  /** Requests in which both fields were explicitly cleared. */
  readonly emptySubmissions: number;
  /** Throws unless the lease is open, unexpired and passed its reset preflight. */
  assertReady(): void;
  /** Releases the lease and stops the server. Safe to call again. */
  close(): void;
}

const defaultLeaseMs = 10 * 60 * 1000;

const html = (body: string) =>
  new Response(body, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });

/** Starts a synthetic portal on its own loopback port with its own account. No real authentication. */
export function startPortal(variant = 'good', options: { leaseMs?: number } = {}): Portal {
  const parsed: Variant = parseVariant(variant);
  const leaseMs = options.leaseMs ?? defaultLeaseMs;
  const expiresAt = Date.now() + leaseMs;
  const tenant = crypto.randomUUID();
  const account = { email: `member-${tenant}@example.test`, password: `synthetic-${tenant}` };
  const resetComplete = parsed.fault !== 'reset-failed';
  let loginAttempts = 0;
  let emptySubmissions = 0;
  let signedIn = false;
  let closed = false;

  async function login(request: Request): Promise<Response> {
    loginAttempts++;
    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== 'object' || body === null) return new Response(null, { status: 400 });
    const { email, password } = body as Record<string, unknown>;
    if (email === '' && password === '') emptySubmissions++;
    const swapped = parsed.fault === 'wrong-field-message';
    // Denials answer 200 so that the browser does not log its own console errors.
    if (!email) return Response.json({ message: `${swapped ? 'Password' : 'Email'} is required` });
    if (!password) {
      return Response.json({ message: `${swapped ? 'Email' : 'Password'} is required` });
    }
    if (email !== account.email || password !== account.password) {
      return Response.json({ message: 'Invalid email or password' });
    }
    signedIn = true;
    return Response.json({ redirect: '/dashboard' });
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      if (Date.now() >= expiresAt) return new Response('Fixture lease expired', { status: 410 });
      const { pathname } = new URL(request.url);
      if (request.method === 'POST' && pathname === '/api/login') return login(request);
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      switch (pathname) {
        case '/login':
          return html(loginPage(parsed));
        case '/dashboard':
          return html(dashboardPage(parsed, signedIn));
        case '/documents':
          return html(documentsPage(parsed));
        case '/documents/001':
          return html(documentPage(parsed, '001'));
        case '/documents/002':
          return html(documentPage(parsed, '002'));
        case '/other':
          return html(otherPage(parsed));
        default:
          return new Response('Not found', { status: 404 });
      }
    },
  });

  const release = () => {
    closed = true;
    clearTimeout(expiry);
    void server.stop(true);
  };
  const expiry = setTimeout(release, leaseMs);
  expiry.unref();

  return {
    get loginAttempts() {
      return loginAttempts;
    },
    get emptySubmissions() {
      return emptySubmissions;
    },
    origin: `http://127.0.0.1:${server.port}`,
    values: {
      'member.email': account.email,
      'member.password': account.password,
      'wrong.password': `wrong-${tenant}`,
      'absent.email': `absent-${tenant}@example.test`,
    },
    assertReady() {
      if (Date.now() >= expiresAt) throw new Error('Fixture lease expired');
      if (closed) throw new Error('Fixture lease released');
      if (!resetComplete) throw new Error('Fixture reset failed');
    },
    close() {
      if (closed) return;
      release();
      // The server is already stopped: this fault reports a failed cleanup without leaking one.
      if (parsed.fault === 'cleanup-failed') throw new Error('Fixture cleanup failed');
    },
  };
}
