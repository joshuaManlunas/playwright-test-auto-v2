import type {
  BrowserContext,
  ConsoleMessage,
  Page,
  Route,
  TestInfo,
  WebError,
  WebSocketRoute,
} from '@playwright/test';
import type { Policy } from '../../../contracts/v2';
import { fail, type FailureCode } from './failure';

type Kind = 'console-error' | 'page-error';

/**
 * Everything watched for the life of a case: network allowlist, diagnostics and extra pages.
 * Listeners sit on the context so that child pages are covered from their first request.
 */
export class Session {
  /** The popup opened by `openPopup`. */
  child: Page | undefined;
  /** The unrelated tab opened by `openPopup`. */
  other: Page | undefined;
  /** Name of the running step, for attributing diagnostics. */
  step = 'case:setup';

  private readonly context: BrowserContext;
  private readonly events: { kind: Kind; page: Page | null; step: string }[] = [];
  private readonly pages: Page[] = [];
  private blocked = false;
  private openingOwnPage = false;

  constructor(
    private readonly page: Page,
    private readonly policy: Policy,
    private readonly origin: string,
  ) {
    this.context = page.context();
  }

  private readonly onConsole = (message: ConsoleMessage) => {
    if (message.type() === 'error') this.record('console-error', message.page());
  };
  private readonly onWebError = (error: WebError) => this.record('page-error', error.page());
  private readonly onPage = (page: Page) => {
    if (!this.openingOwnPage) this.pages.push(page);
  };
  private readonly allowlist = (route: Route) => {
    const url = new URL(route.request().url());
    const paths = [...this.policy.routes, ...Object.values(this.policy.requests)];
    if (url.origin === this.origin && paths.includes(url.pathname)) return route.fallback();
    this.blocked = true;
    return route.abort('blockedbyclient');
  };
  private readonly blockSocket = (socket: WebSocketRoute) => {
    this.blocked = true;
    void socket.close();
  };

  private record(kind: Kind, page: Page | null) {
    this.events.push({ kind, page, step: this.step });
  }

  async start(): Promise<void> {
    this.context.on('console', this.onConsole);
    this.context.on('weberror', this.onWebError);
    this.context.on('page', this.onPage);
    await this.context.route('**/*', this.allowlist);
    await this.context.routeWebSocket(/.*/, this.blockSocket);
  }

  async openOtherTab(path: string): Promise<void> {
    this.openingOwnPage = true;
    try {
      this.other = await this.context.newPage();
    } finally {
      this.openingOwnPage = false;
    }
    await this.other.goto(`${this.origin}${path}`, { timeout: 5000 });
    await this.page.bringToFront();
  }

  /** The first policy violation seen so far, if any. */
  violation(): FailureCode | undefined {
    if (this.blocked) return 'network-blocked';
    if (this.pages.some((page) => page !== this.child)) return 'unexpected-popup';
    if (!this.policy.consoleErrors) return undefined;
    const today = new Date().toISOString().slice(0, 10);
    const excluded = new Set(
      this.policy.exclusions.filter(({ expires }) => expires >= today).map(({ code }) => code),
    );
    return this.events.find(({ kind }) => !excluded.has(kind))?.kind;
  }

  assertClean(): void {
    const code = this.violation();
    if (code) fail(code);
  }

  /** Publishes diagnostics without any message, stack or URL. */
  async report(info: TestInfo): Promise<void> {
    if (!this.events.length) return;
    const label = (page: Page | null) =>
      page === this.page ? 'page' : page && page === this.child ? 'child' : 'other';
    const diagnostics = this.events.map(({ kind, page, step }) => ({
      kind,
      page: label(page),
      step,
    }));
    for (const { kind, page, step } of diagnostics) {
      info.annotations.push({ type: 'diagnostic', description: `${step}:${kind}:${page}` });
    }
    await info.attach('diagnostics', {
      body: JSON.stringify(diagnostics),
      contentType: 'application/json',
    });
  }

  /** Closes the pages this case opened and detaches. The context stays with its owner. */
  async close(): Promise<void> {
    this.context.off('console', this.onConsole);
    this.context.off('weberror', this.onWebError);
    this.context.off('page', this.onPage);
    const extra = new Set([...this.pages, this.child, this.other]);
    const results = await Promise.allSettled([...extra].map((page) => page?.close()));
    await this.context.unroute('**/*', this.allowlist);
    if (results.some(({ status }) => status === 'rejected')) fail('cleanup-failed');
  }
}
