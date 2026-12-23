import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { assertRedacted } from '../redaction';
import { strFromU8, unzipSync } from 'fflate';
import {
  type ExpectedIndex,
  type Runtime,
  assertExactKeys,
  assertFileMatchesJson,
  assertRuntimeAndFailureAnnotations,
  assertSteps,
  fail,
  isRecord,
  labelKey,
  makeKey,
  normalizeSpecFile,
  parseAnnotationArray,
  parseStrictJson,
  readNonEmptyFile,
  readNonNegInt,
} from './schema';

const REPORT_TEMPLATE_RE =
  /<template\s+id=["']playwrightReportBase64["']>\s*data:application\/zip;base64,([^<]+)<\/template>/gi;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BUILTIN_HOOK_STEPS = new Set(['Before Hooks', 'After Hooks', 'Worker Cleanup']);
const MAX_ZIP_ENTRIES = 1024;
const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 256 * 1024 * 1024;

function extractReportZip(html: string, context: string): Record<string, Uint8Array> {
  const matches = [...html.matchAll(REPORT_TEMPLATE_RE)];
  if (matches.length !== 1) {
    fail(
      `${context}: expected exactly 1 embedded playwrightReportBase64 zip template (found ${matches.length})`,
    );
  }
  const b64 = matches[0]![1]!.replace(/\s+/g, '');
  if (b64.length === 0 || !BASE64_RE.test(b64)) {
    fail(`${context}: embedded report zip base64 payload is invalid`);
  }
  const zipBytes = Uint8Array.from(Buffer.from(b64, 'base64'));
  if (zipBytes.length === 0) {
    fail(`${context}: embedded report zip is empty`);
  }

  let entryCount = 0;
  let totalBytes = 0;
  try {
    return unzipSync(zipBytes, {
      filter(file) {
        entryCount++;
        if (entryCount > MAX_ZIP_ENTRIES) {
          fail(`${context}: embedded report zip exceeds entry limit`);
        }
        if (file.originalSize > MAX_ZIP_ENTRY_BYTES) {
          fail(`${context}: embedded report zip entry exceeds size limit`);
        }
        totalBytes += file.originalSize;
        if (totalBytes > MAX_ZIP_TOTAL_BYTES) {
          fail(`${context}: embedded report zip exceeds total uncompressed size limit`);
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith(`${context}:`)) {
      throw err;
    }
    fail(`${context}: embedded report zip is corrupted`);
  }
}

function verifyAttachments(htmlFile: string, raw: unknown) {
  if (!Array.isArray(raw)) fail('html: missing attachment list');
  for (const item of raw) {
    if (!isRecord(item)) fail('html: invalid attachment');
    if (item.path === undefined) {
      if (typeof item.body !== 'string') fail('html: missing inline attachment');
      continue;
    }
    // Playwright names exported attachments by the SHA-1 of their content.
    if (typeof item.path !== 'string' || !/^data\/[a-f0-9]{40}\.(png|md)$/.test(item.path))
      fail('html: invalid attachment path');
    const path = join(dirname(htmlFile), item.path);
    if (
      !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
      createHash('sha1').update(readFileSync(path)).digest('hex') !== item.path.slice(5, 45)
    )
      fail('html: missing or changed attachment');
  }
}

function assertStats(
  rawStats: unknown,
  expected: { total: number; expected: number; unexpected: number; ok: boolean },
  context: string,
  label: string,
): void {
  if (!isRecord(rawStats)) {
    fail(`${context}: missing stats object for ${label}`);
  }
  const total = readNonNegInt(rawStats.total, context, `${label}.stats.total`);
  const passed = readNonNegInt(rawStats.expected, context, `${label}.stats.expected`);
  const unexpected = readNonNegInt(rawStats.unexpected, context, `${label}.stats.unexpected`);
  const flaky = readNonNegInt(rawStats.flaky, context, `${label}.stats.flaky`);
  const skipped = readNonNegInt(rawStats.skipped, context, `${label}.stats.skipped`);

  if (flaky !== 0) {
    fail(`${context}: ${label} contains ${flaky} flaky test(s)`);
  }
  if (skipped !== 0) {
    fail(`${context}: ${label} contains ${skipped} skipped test(s)`);
  }
  if (
    total !== expected.total ||
    passed !== expected.expected ||
    unexpected !== expected.unexpected
  ) {
    fail(
      `${context}: ${label} stats mismatch (expected total=${expected.total} passed=${expected.expected} unexpected=${expected.unexpected})`,
    );
  }
  if (rawStats.ok !== expected.ok) {
    fail(`${context}: ${label} stats.ok mismatch`);
  }
}

function hasAnyError(step: Record<string, unknown>): boolean {
  if (step.error !== undefined && step.error !== null) {
    return true;
  }
  if (Array.isArray(step.steps)) {
    for (const child of step.steps) {
      if (isRecord(child) && hasAnyError(child)) {
        return true;
      }
    }
  }
  return false;
}

function extractCustomSteps(
  rawSteps: unknown,
  context: string,
  label: string,
): Record<string, unknown>[] {
  if (!Array.isArray(rawSteps)) {
    fail(`${context}: steps must be an array for ${label}`);
  }
  const custom: Record<string, unknown>[] = [];
  for (let i = 0; i < rawSteps.length; i++) {
    const step = rawSteps[i];
    if (!isRecord(step) || typeof step.title !== 'string' || step.title.length === 0) {
      fail(`${context}: invalid step entry at index ${i} for ${label}`);
    }
    if (BUILTIN_HOOK_STEPS.has(step.title)) {
      if (step.skipped === true) {
        fail(`${context}: hook step "${step.title}" was skipped in ${label}`);
      }
      if (hasAnyError(step)) {
        fail(`${context}: hook step "${step.title}" reported an error in ${label}`);
      }
      continue;
    }
    custom.push(step);
  }
  return custom;
}

export function verifyHtmlReport(
  htmlFile: string,
  expectedIndex: ExpectedIndex,
  runtime: Runtime,
  jsonFiles: Map<string, string>,
): void {
  const context = 'html';
  const html = readNonEmptyFile(htmlFile, context);
  const entries = extractReportZip(html, context);
  for (const bytes of Object.values(entries)) assertRedacted(bytes);

  if (!Object.hasOwn(entries, 'report.json')) {
    fail(`${context}: embedded zip is missing report.json`);
  }
  const reportBytes = entries['report.json']!;
  const report = parseStrictJson(strFromU8(reportBytes), `${context}: report.json`);

  if (!Array.isArray(report.errors) || report.errors.length > 0) {
    const count = Array.isArray(report.errors) ? report.errors.length : -1;
    fail(`${context}: report contains ${count < 0 ? 'invalid' : count} top-level error(s)`);
  }

  assertStats(
    report.stats,
    {
      total: expectedIndex.list.length,
      expected: expectedIndex.expectedPasses,
      unexpected: expectedIndex.expectedFailures,
      ok: expectedIndex.expectedFailures === 0,
    },
    context,
    'report',
  );

  if (!Array.isArray(report.files) || report.files.length === 0) {
    fail(`${context}: report.files must be a non-empty array`);
  }

  const expectedZipEntries = new Set<string>(['report.json']);
  const seenFileIds = new Set<string>();
  const seen = new Set<string>();
  let totalFilePassed = 0;
  let totalFileUnexpected = 0;

  for (const rawFileSummary of report.files) {
    if (!isRecord(rawFileSummary)) {
      fail(`${context}: invalid file summary in report.json`);
    }
    const fileId = rawFileSummary.fileId;
    if (typeof fileId !== 'string' || fileId.length === 0) {
      fail(`${context}: file summary is missing fileId`);
    }
    if (seenFileIds.has(fileId)) {
      fail(`${context}: duplicate fileId ${fileId}`);
    }
    seenFileIds.add(fileId);

    const file = normalizeSpecFile(rawFileSummary.fileName, context);
    const detailEntryName = `${fileId}.json`;
    expectedZipEntries.add(detailEntryName);
    if (!Object.hasOwn(entries, detailEntryName)) {
      fail(`${context}: embedded zip is missing detail entry ${detailEntryName}`);
    }
    const detailBytes = entries[detailEntryName]!;
    const detailFile = parseStrictJson(strFromU8(detailBytes), `${context}: ${detailEntryName}`);
    if (detailFile.fileId !== fileId) {
      fail(`${context}: detail fileId mismatch for ${detailEntryName}`);
    }
    if (detailFile.fileName !== rawFileSummary.fileName) {
      fail(`${context}: detail fileName mismatch for ${file}`);
    }

    if (!Array.isArray(rawFileSummary.tests) || rawFileSummary.tests.length === 0) {
      fail(`${context}: file summary ${file} has no tests`);
    }
    if (
      !Array.isArray(detailFile.tests) ||
      detailFile.tests.length !== rawFileSummary.tests.length
    ) {
      fail(`${context}: detail test count mismatch for ${file}`);
    }

    const detailByTestId = new Map<string, Record<string, unknown>>();
    for (const rawDetail of detailFile.tests) {
      if (
        !isRecord(rawDetail) ||
        typeof rawDetail.testId !== 'string' ||
        rawDetail.testId.length === 0
      ) {
        fail(`${context}: invalid detail test entry in ${file}`);
      }
      if (detailByTestId.has(rawDetail.testId)) {
        fail(`${context}: duplicate detail testId in ${file}`);
      }
      detailByTestId.set(rawDetail.testId, rawDetail);
    }

    let filePassed = 0;
    let fileUnexpected = 0;

    for (const rawSummaryTest of rawFileSummary.tests) {
      if (!isRecord(rawSummaryTest)) {
        fail(`${context}: invalid summary test entry in ${file}`);
      }
      const testId = rawSummaryTest.testId;
      if (typeof testId !== 'string' || testId.length === 0) {
        fail(`${context}: summary test missing testId in ${file}`);
      }
      const detailTest = detailByTestId.get(testId);
      if (!detailTest) {
        fail(`${context}: missing detail test entry in ${file}`);
      }

      if (typeof rawSummaryTest.title !== 'string' || rawSummaryTest.title.length === 0) {
        fail(`${context}: summary test missing title in ${file}`);
      }
      if (
        typeof rawSummaryTest.projectName !== 'string' ||
        rawSummaryTest.projectName.length === 0
      ) {
        fail(`${context}: summary test missing projectName in ${file}`);
      }
      const label = labelKey(rawSummaryTest.projectName, rawSummaryTest.title);
      const key = makeKey(rawSummaryTest.projectName, rawSummaryTest.title);

      if (detailTest.title !== rawSummaryTest.title) {
        fail(`${context}: detail title mismatch for ${label}`);
      }
      if (detailTest.projectName !== rawSummaryTest.projectName) {
        fail(`${context}: detail projectName mismatch for ${label}`);
      }
      if (detailTest.outcome !== rawSummaryTest.outcome) {
        fail(`${context}: detail outcome mismatch for ${label}`);
      }
      if (
        !Array.isArray(rawSummaryTest.path) ||
        rawSummaryTest.path.length > 0 ||
        !Array.isArray(detailTest.path) ||
        detailTest.path.length > 0
      ) {
        fail(`${context}: nested describe path is not allowed for ${label}`);
      }

      if (seen.has(key)) {
        fail(`${context}: duplicate test ${label}`);
      }
      const expected = expectedIndex.byKey.get(key);
      if (!expected) {
        fail(`${context}: unexpected test ${label}`);
      }
      assertFileMatchesJson(jsonFiles, key, file, context, label);

      if (!Array.isArray(rawSummaryTest.results) || rawSummaryTest.results.length !== 1) {
        fail(`${context}: expected exactly 1 summary result for ${label}`);
      }
      if (!Array.isArray(detailTest.results) || detailTest.results.length !== 1) {
        const found = Array.isArray(detailTest.results) ? detailTest.results.length : -1;
        fail(`${context}: expected exactly 1 detail result for ${label} (found ${found})`);
      }
      const detailResult = detailTest.results[0];
      if (!isRecord(detailResult)) {
        fail(`${context}: invalid detail result object for ${label}`);
      }
      if (detailResult.retry !== 0) {
        fail(`${context}: retry detected for ${label}`);
      }

      assertRuntimeAndFailureAnnotations(
        parseAnnotationArray(rawSummaryTest.annotations, context, label),
        expected,
        runtime,
        context,
        label,
      );
      assertRuntimeAndFailureAnnotations(
        parseAnnotationArray(detailTest.annotations, context, label),
        expected,
        runtime,
        context,
        label,
      );
      assertRuntimeAndFailureAnnotations(
        parseAnnotationArray(detailResult.annotations, context, label),
        expected,
        runtime,
        context,
        label,
      );

      if (expected.failure === undefined) {
        filePassed++;
        if (rawSummaryTest.outcome !== 'expected') {
          fail(`${context}: unexpected outcome for passing test ${label}`);
        }
        if (rawSummaryTest.ok !== true) {
          fail(`${context}: summary ok flag must be true for passing test ${label}`);
        }
        if (detailResult.status !== 'passed') {
          fail(`${context}: unexpected result status for passing test ${label}`);
        }
        if (!Array.isArray(detailResult.errors) || detailResult.errors.length !== 0) {
          fail(`${context}: unexpected errors on passing test ${label}`);
        }
      } else {
        fileUnexpected++;
        if (rawSummaryTest.outcome !== 'unexpected') {
          fail(`${context}: expected outcome "unexpected" for fault ${label}`);
        }
        if (rawSummaryTest.ok !== false) {
          fail(`${context}: summary ok flag must be false for fault ${label}`);
        }
        if (detailResult.status !== 'failed') {
          fail(`${context}: expected result status "failed" for fault ${label}`);
        }
        if (!Array.isArray(detailResult.errors) || detailResult.errors.length === 0) {
          fail(`${context}: missing failure error record for fault ${label}`);
        }
      }

      verifyAttachments(htmlFile, detailResult.attachments);
      const customSteps = extractCustomSteps(detailResult.steps, context, label);
      assertSteps(customSteps, expected, context, label);

      seen.add(key);
    }

    assertStats(
      rawFileSummary.stats,
      {
        total: rawFileSummary.tests.length,
        expected: filePassed,
        unexpected: fileUnexpected,
        ok: fileUnexpected === 0,
      },
      context,
      `file(${file})`,
    );

    totalFilePassed += filePassed;
    totalFileUnexpected += fileUnexpected;
  }

  for (const name of Object.keys(entries)) {
    if (!expectedZipEntries.has(name)) {
      fail(`${context}: unexpected extra entry in embedded report zip`);
    }
  }

  if (totalFilePassed !== expectedIndex.expectedPasses) {
    fail(
      `${context}: sum of file expected counts (${totalFilePassed}) does not match expected (${expectedIndex.expectedPasses})`,
    );
  }
  if (totalFileUnexpected !== expectedIndex.expectedFailures) {
    fail(
      `${context}: sum of file unexpected counts (${totalFileUnexpected}) does not match expected (${expectedIndex.expectedFailures})`,
    );
  }

  assertExactKeys(seen, expectedIndex, context);
}
