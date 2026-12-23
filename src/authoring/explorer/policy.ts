/**
 * Pure validation, scoping, redaction, snapshot correlation, and semantic locator helpers.
 * Contains no I/O, no shell invocation, and no string code generation.
 */

import {
  DEFAULT_ALLOWED_PATHS,
  DEFAULT_ALLOWED_TEXTS,
  ExplorerError,
  REDACTED_MARKER,
  type ControlIdentity,
  type ExploreOperationSummary,
  type FormIdentity,
  type InternalRefBinding,
  type Observation,
  type ObservedAlert,
  type ObservedCandidate,
  type RawSnapshotNode,
  type SemanticLocator,
  type TrustedPageControl,
  type TrustedPageMetadata,
} from './types';

const SAFE_IDENTIFIER_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const REF_RE = /^(?:f[0-9]+)?e[0-9]+$/;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function sanitizeIdentifier(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return SAFE_IDENTIFIER_RE.test(trimmed) ? trimmed : null;
}

export function isValidSnapshotRef(value: unknown): value is string {
  return typeof value === 'string' && REF_RE.test(value);
}

/**
 * Validates and canonicalizes an approved origin (http/https only, no path/query/hash/creds).
 */
export function validateOrigin(origin: string): string {
  if (typeof origin !== 'string' || origin.trim() === '') {
    throw new ExplorerError('INVALID_OPTIONS', 'Origin must be a non-empty URL string');
  }
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw new ExplorerError('INVALID_OPTIONS', `Invalid origin URL: ${origin}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ExplorerError('INVALID_OPTIONS', `Unsupported origin protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new ExplorerError('INVALID_OPTIONS', 'Origin must not contain credentials');
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    throw new ExplorerError('INVALID_OPTIONS', 'Origin must not include a path');
  }
  if (parsed.search || parsed.hash) {
    throw new ExplorerError('INVALID_OPTIONS', 'Origin must not include query or fragment');
  }
  return parsed.origin;
}

/**
 * Validates allowed relative paths (leading single slash, no traversal or control chars).
 */
export function validateAllowedPaths(paths?: readonly string[]): readonly string[] {
  const list = paths ?? DEFAULT_ALLOWED_PATHS;
  if (!Array.isArray(list) || list.length === 0) {
    throw new ExplorerError('INVALID_OPTIONS', 'allowedPaths must contain at least one path');
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    if (
      typeof raw !== 'string' ||
      !raw.startsWith('/') ||
      raw.startsWith('//') ||
      raw.includes('..') ||
      raw.includes('\\') ||
      raw.includes('?') ||
      raw.includes('#') ||
      /\s/.test(raw) ||
      hasControlChar(raw)
    ) {
      throw new ExplorerError('INVALID_OPTIONS', `Invalid allowed path: ${String(raw)}`);
    }
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push(raw);
    }
  }
  return out;
}

/**
 * Builds normalized allowlist of text strings permitted verbatim in observations.
 */
export function buildAllowedTextSet(texts?: readonly string[]): ReadonlySet<string> {
  const source = texts ?? DEFAULT_ALLOWED_TEXTS;
  const set = new Set<string>();
  for (const entry of source) {
    if (typeof entry === 'string') {
      const normalized = normalizeText(entry);
      if (normalized.length > 0) set.add(normalized);
    }
  }
  return set;
}

/**
 * Resolves a registered relative path against the approved origin.
 * Rejects absolute URLs, protocol-relative URLs, off-origin targets, and unregistered paths.
 */
export function resolveScopedUrl(
  origin: string,
  targetPath: string,
  allowedPaths: readonly string[],
): string {
  if (typeof targetPath !== 'string' || targetPath.length === 0) {
    throw new ExplorerError('OUT_OF_SCOPE_URL', 'Destination path must be a non-empty string');
  }
  if (
    SCHEME_PREFIX_RE.test(targetPath) ||
    targetPath.startsWith('//') ||
    !targetPath.startsWith('/') ||
    targetPath.includes('..') ||
    targetPath.includes('\\') ||
    hasControlChar(targetPath)
  ) {
    throw new ExplorerError(
      'OUT_OF_SCOPE_URL',
      'Destination must be an approved relative path under the configured origin',
    );
  }
  const resolved = new URL(targetPath, origin);
  if (resolved.origin !== origin) {
    throw new ExplorerError(
      'OUT_OF_SCOPE_URL',
      `Destination origin ${resolved.origin} does not match approved origin ${origin}`,
    );
  }
  if (resolved.search || resolved.hash) {
    throw new ExplorerError(
      'OUT_OF_SCOPE_URL',
      'Destination path must not include query parameters or fragments',
    );
  }
  if (!allowedPaths.includes(resolved.pathname)) {
    throw new ExplorerError(
      'OUT_OF_SCOPE_URL',
      `Destination path ${resolved.pathname} is not in allowedPaths`,
    );
  }
  return `${origin}${resolved.pathname}`;
}

/**
 * Verifies the actual page URL reported by the browser stayed inside approved origin & paths.
 * Never includes query parameters or fragments in error messages.
 */
export function assertPageInScope(
  pageUrl: string,
  origin: string,
  allowedPaths: readonly string[],
): { canonicalUrl: string; pathname: string } {
  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    throw new ExplorerError('REDIRECT_BLOCKED', 'Browser reported an invalid page URL');
  }
  if (parsed.origin !== origin) {
    throw new ExplorerError(
      'REDIRECT_BLOCKED',
      `Page navigated to unexpected origin ${parsed.origin}; expected ${origin}`,
      { observedOrigin: parsed.origin, expectedOrigin: origin },
    );
  }
  if (!allowedPaths.includes(parsed.pathname)) {
    throw new ExplorerError(
      'REDIRECT_BLOCKED',
      `Page navigated to unapproved path ${parsed.pathname}`,
      { observedPath: parsed.pathname },
    );
  }
  return {
    canonicalUrl: `${origin}${parsed.pathname}`,
    pathname: parsed.pathname,
  };
}

/**
 * Redacts any non-approved visible text. Empty strings stay empty.
 */
export function redactText(
  raw: string | null | undefined,
  allowedTexts: ReadonlySet<string>,
): { text: string; approved: boolean; redacted: boolean } {
  if (typeof raw !== 'string') {
    return { text: '', approved: false, redacted: false };
  }
  const normalized = normalizeText(raw);
  if (normalized.length === 0) {
    return { text: '', approved: false, redacted: false };
  }
  if (allowedTexts.has(normalized)) {
    return { text: normalized, approved: true, redacted: false };
  }
  return { text: REDACTED_MARKER, approved: false, redacted: true };
}

/**
 * Redacts page title while preserving approved substrings cleanly without leaking unknown text.
 * Exact approved title stays verbatim; otherwise checks pipe/dash-delimited segments.
 */
export function redactTitle(
  rawTitle: string,
  allowedTexts: ReadonlySet<string>,
): { title: string; approved: boolean; redacted: boolean } {
  const normalized = normalizeText(rawTitle);
  if (normalized.length === 0) {
    return { title: '', approved: false, redacted: false };
  }
  if (allowedTexts.has(normalized)) {
    return { title: normalized, approved: true, redacted: false };
  }
  const segments = normalized
    .split(/\s*[|\u2013\u2014-]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const approvedSegments = segments.filter((s) => allowedTexts.has(s));
  if (approvedSegments.length > 0 && approvedSegments.length < segments.length) {
    return {
      title: `${approvedSegments[0]} | ${REDACTED_MARKER}`,
      approved: true,
      redacted: true,
    };
  }
  if (approvedSegments.length === segments.length && approvedSegments.length > 0) {
    return { title: normalized, approved: true, redacted: false };
  }
  return { title: REDACTED_MARKER, approved: false, redacted: true };
}

interface FlatSnapshotNode {
  role: string;
  name: string;
  text: string;
  ref: string | null;
  disabled: boolean;
}

/**
 * Flattens an inline Playwright CLI snapshot tree into a flat list of element nodes.
 */
export function flattenSnapshotTree(tree: unknown): FlatSnapshotNode[] {
  if (!Array.isArray(tree)) {
    throw new ExplorerError('CLI_FAILED', 'Snapshot response did not contain a snapshot array');
  }
  const out: FlatSnapshotNode[] = [];
  const visit = (nodes: unknown[]): void => {
    for (const item of nodes) {
      if (!item || typeof item !== 'object') continue;
      const node = item as RawSnapshotNode;
      const role = typeof node.role === 'string' ? node.role : '';
      const name = typeof node.name === 'string' ? normalizeText(node.name) : '';
      const text = typeof node.text === 'string' ? normalizeText(node.text) : '';
      const ref = isValidSnapshotRef(node.ref) ? node.ref : null;
      const disabled = node.disabled === true;
      if (role) {
        out.push({ role, name, text, ref, disabled });
      }
      if (Array.isArray(node.children)) {
        visit(node.children);
      }
    }
  };
  visit(tree);
  return out;
}

function isSensitiveControl(
  meta: TrustedPageControl | undefined,
  role: 'textbox' | 'button',
  name: string,
): boolean {
  if (role !== 'textbox') return false;
  if (meta?.inputType === 'password') return true;
  if (meta?.name && /pass(word)?/i.test(meta.name)) return true;
  if (meta?.id && /pass(word)?/i.test(meta.id)) return true;
  return /password/i.test(name);
}

function computeFormIdentities(
  metadata: TrustedPageMetadata,
  allowedTexts: ReadonlySet<string>,
): { forms: FormIdentity[]; byId: Map<string, FormIdentity>; redactedCount: number } {
  const idCounts = new Map<string, number>();
  for (const f of metadata.forms) {
    const safeId = sanitizeIdentifier(f.id);
    if (safeId) idCounts.set(safeId, (idCounts.get(safeId) ?? 0) + 1);
  }
  let redactedCount = 0;
  const forms: FormIdentity[] = [];
  const byId = new Map<string, FormIdentity>();
  for (const f of metadata.forms) {
    const safeId = sanitizeIdentifier(f.id);
    const aria = redactText(f.ariaLabel, allowedTexts);
    if (aria.redacted) redactedCount += 1;
    const isUnique = safeId ? (idCounts.get(safeId) ?? 0) === 1 : metadata.forms.length === 1;
    const identity: FormIdentity = {
      id: safeId,
      ariaLabel: aria.text || null,
      ariaLabelApproved: aria.approved,
      isUnique,
    };
    forms.push(identity);
    if (safeId && !byId.has(safeId)) byId.set(safeId, identity);
  }
  return { forms, byId, redactedCount };
}

function buildSemanticLocator(
  role: 'textbox' | 'button',
  approvedName: string | null,
  form: FormIdentity | null,
): SemanticLocator {
  const within = form?.isUnique && form.id ? `form#${form.id}` : undefined;
  if (role === 'textbox' && approvedName) {
    return within
      ? { by: 'label', text: approvedName, within }
      : { by: 'label', text: approvedName };
  }
  if (approvedName) {
    return within
      ? { by: 'role', role, name: approvedName, within }
      : { by: 'role', role, name: approvedName };
  }
  return within ? { by: 'role', role, within } : { by: 'role', role };
}

function computeStateFingerprint(input: {
  pathname: string;
  title: string;
  candidates: readonly ObservedCandidate[];
  alerts: readonly ObservedAlert[];
}): string {
  const candidateSig = input.candidates
    .map(
      (c) =>
        `${c.role}:${c.name}:${c.identity.form?.id ?? ''}:${c.hasValue === null ? '?' : c.hasValue ? '1' : '0'}:${c.enabled ? 'e' : 'd'}:${c.identity.uniqueInScope ? 'u' : 'a'}`,
    )
    .join('|');
  const alertSig = input.alerts.map((a) => a.text).join('|');
  const raw = `${input.pathname}#${input.title}#${candidateSig}#${alertSig}`;
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(raw);
  return hasher.digest('hex').slice(0, 16);
}

export interface SanitizedObservationBundle {
  observation: Observation;
  bindings: Map<string, InternalRefBinding>;
}

/**
 * Builds a redacted, scoped Observation and a separate private map from opaque candidateId
 * to Playwright snapshot ref. Raw refs and input/password values never enter the Observation.
 */
export function buildObservation(params: {
  observationId: string;
  sequence: number;
  sessionId: string;
  origin: string;
  allowedPaths: readonly string[];
  allowedTexts: ReadonlySet<string>;
  snapshotTree: unknown;
  metadata: TrustedPageMetadata;
  capturedAt?: string;
}): SanitizedObservationBundle {
  const { canonicalUrl, pathname } = assertPageInScope(
    params.metadata.url,
    params.origin,
    params.allowedPaths,
  );
  const titleInfo = redactTitle(params.metadata.title, params.allowedTexts);
  const formInfo = computeFormIdentities(params.metadata, params.allowedTexts);
  let redactedCount = (titleInfo.redacted ? 1 : 0) + formInfo.redactedCount;

  const flatNodes = flattenSnapshotTree(params.snapshotTree);
  const internalRefCount = flatNodes.filter((n) => n.ref !== null).length;

  // Filter trusted controls to strictly visible entries.
  const visibleMetaControls = params.metadata.controls.filter((c) => c.visible);
  const metaTextboxes = visibleMetaControls.filter((c) => c.role === 'textbox');
  const metaButtons = visibleMetaControls.filter((c) => c.role === 'button');
  const metaAlerts = visibleMetaControls.filter((c) => c.role === 'alert');

  // Track used metadata entries to correlate duplicates safely without guessing first match.
  const usedMetaIndices = new Map<string, Set<number>>();
  const takeMatchingMeta = (
    pool: readonly TrustedPageControl[],
    poolKey: string,
    nodeName: string,
  ): { meta: TrustedPageControl | undefined; ambiguousMeta: boolean } => {
    const normalizedName = normalizeText(nodeName);
    const matches: number[] = [];
    for (let i = 0; i < pool.length; i += 1) {
      const label = normalizeText(pool[i]?.label ?? '');
      if (normalizedName && label === normalizedName) {
        matches.push(i);
      }
    }
    if (matches.length === 0) return { meta: undefined, ambiguousMeta: false };
    let used = usedMetaIndices.get(poolKey);
    if (!used) {
      used = new Set<number>();
      usedMetaIndices.set(poolKey, used);
    }
    const nextIdx = matches.find((idx) => !used.has(idx));
    if (nextIdx !== undefined) used.add(nextIdx);
    return {
      meta: nextIdx !== undefined ? pool[nextIdx] : pool[matches[0]],
      ambiguousMeta: matches.length > 1,
    };
  };

  // Count visible snapshot controls by (role, name) to enforce strict uniqueness.
  const snapshotRoleNameCounts = new Map<string, number>();
  for (const node of flatNodes) {
    if (node.role === 'textbox' || node.role === 'button') {
      const key = `${node.role}::${node.name}`;
      snapshotRoleNameCounts.set(key, (snapshotRoleNameCounts.get(key) ?? 0) + 1);
    }
  }

  const candidates: ObservedCandidate[] = [];
  const bindings = new Map<string, InternalRefBinding>();
  let candidateCounter = 0;

  for (const node of flatNodes) {
    if (node.role !== 'textbox' && node.role !== 'button') continue;
    if (!node.ref) continue;

    // Never expose textbox.text (Playwright 1.66.1 emits password & email values in node.text!).
    if (node.role === 'textbox' && node.text.length > 0) {
      redactedCount += 1;
    }

    const pool = node.role === 'textbox' ? metaTextboxes : metaButtons;
    const match = takeMatchingMeta(pool, node.role, node.name);
    const meta = match.meta;

    // Skip controls explicitly reported as hidden by trusted DOM metadata.
    if (meta && !meta.visible) continue;

    const nameInfo = redactText(node.name, params.allowedTexts);
    if (nameInfo.redacted) redactedCount += 1;

    const formId = sanitizeIdentifier(meta?.formId);
    const form = formId ? (formInfo.byId.get(formId) ?? null) : null;
    const roleNameKey = `${node.role}::${node.name}`;
    const uniqueInScope =
      (snapshotRoleNameCounts.get(roleNameKey) ?? 0) === 1 && !match.ambiguousMeta;
    const enabled = !(node.disabled || meta?.disabled === true);
    const sensitive = isSensitiveControl(meta, node.role, node.name);
    const allowedOps: readonly ('fill' | 'click')[] =
      node.role === 'textbox' ? ['fill'] : ['click'];

    candidateCounter += 1;
    const candidateId = `c-${candidateCounter}`;
    const locator = buildSemanticLocator(node.role, nameInfo.approved ? nameInfo.text : null, form);

    const identity: ControlIdentity = {
      id: sanitizeIdentifier(meta?.id),
      name: sanitizeIdentifier(meta?.name),
      testId: sanitizeIdentifier(meta?.testId),
      inputType: meta?.inputType ? meta.inputType.toLowerCase() : null,
      form,
      role: node.role,
      uniqueInScope,
      locator,
    };

    candidates.push({
      candidateId,
      role: node.role,
      name: nameInfo.text,
      nameApproved: nameInfo.approved,
      sensitive,
      // Report presence of value only — never the value itself or its length.
      hasValue: node.role === 'textbox' ? (meta?.hasValue ?? node.text.length > 0) : null,
      enabled,
      visible: true,
      allowedOps,
      identity,
    });

    bindings.set(candidateId, {
      observationId: params.observationId,
      candidateId,
      ref: node.ref,
      role: node.role,
      sensitive,
      enabled,
      visible: true,
      uniqueInScope,
      allowedOps,
    });
  }

  // Collect visible role="alert" messages (preferring trusted visible alerts, falling back to snapshot).
  const alertTexts: string[] = [];
  if (metaAlerts.length > 0) {
    for (const alert of metaAlerts) {
      const text = normalizeText(alert.text ?? alert.label ?? '');
      if (text) alertTexts.push(text);
    }
  } else {
    for (const node of flatNodes) {
      if (node.role === 'alert') {
        const text = normalizeText(node.text || node.name);
        if (text) alertTexts.push(text);
      }
    }
  }

  const alerts: ObservedAlert[] = alertTexts.map((rawAlert) => {
    const info = redactText(rawAlert, params.allowedTexts);
    if (info.redacted) redactedCount += 1;
    return {
      text: info.text,
      approved: info.approved,
      role: 'alert',
      locator: { by: 'role', role: 'alert' },
    };
  });

  const allowedActions: ExploreOperationSummary[] = [
    { op: 'observe', observationId: params.observationId },
    ...params.allowedPaths
      .filter((p) => p !== pathname)
      .map((path) => ({ op: 'goto' as const, observationId: params.observationId, path })),
    ...candidates
      .filter((c) => c.enabled && c.visible && c.identity.uniqueInScope)
      .map((c) =>
        c.role === 'textbox'
          ? {
              op: 'fill' as const,
              observationId: params.observationId,
              candidateId: c.candidateId,
              allowsFixtureKey: !c.sensitive,
              clearOnly: c.sensitive,
            }
          : {
              op: 'click' as const,
              observationId: params.observationId,
              candidateId: c.candidateId,
            },
      ),
  ];

  const stateFingerprint = computeStateFingerprint({
    pathname,
    title: titleInfo.title,
    candidates,
    alerts,
  });

  return {
    observation: {
      observationId: params.observationId,
      sequence: params.sequence,
      sessionId: params.sessionId,
      url: canonicalUrl,
      pathname,
      title: titleInfo.title,
      titleApproved: titleInfo.approved,
      forms: formInfo.forms,
      candidates,
      alerts,
      stateFingerprint,
      allowedActions,
      capturedAt: params.capturedAt ?? new Date().toISOString(),
      redactedCount,
      internalRefCount,
    },
    bindings,
  };
}
