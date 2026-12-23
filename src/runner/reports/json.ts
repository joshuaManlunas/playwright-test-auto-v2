import {
  type ExpectedIndex,
  type Runtime,
  assertExactKeys,
  assertNoForbiddenAnnotations,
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

function assertNoGlobalErrors(doc: Record<string, unknown>, context: string): void {
  if (!Array.isArray(doc.errors)) {
    fail(`${context}: errors field must be an array`);
  }
  if (doc.errors.length > 0) {
    fail(`${context}: report contains ${doc.errors.length} top-level error(s)`);
  }
}

function assertConfig(
  doc: Record<string, unknown>,
  expectedIndex: ExpectedIndex,
  context: string,
  requireZeroRetries: boolean,
): void {
  if (!isRecord(doc.config)) {
    fail(`${context}: config field must be an object`);
  }
  if (doc.config.shard !== undefined && doc.config.shard !== null) {
    fail(`${context}: sharded runs are not allowed`);
  }
  if (!requireZeroRetries) {
    return;
  }
  const projectList =
    Array.isArray(doc.config.filteredProjects) && doc.config.filteredProjects.length > 0
      ? doc.config.filteredProjects
      : doc.config.projects;
  if (!Array.isArray(projectList) || projectList.length === 0) {
    fail(`${context}: config.projects must be a non-empty array`);
  }
  for (const project of projectList) {
    if (!isRecord(project) || typeof project.name !== 'string') {
      fail(`${context}: invalid project entry in config`);
    }
    if (expectedIndex.projects.has(project.name) && project.retries !== 0) {
      fail(`${context}: project ${project.name} must configure retries: 0`);
    }
  }
}

function parseRootSuites(doc: Record<string, unknown>, context: string): Record<string, unknown>[] {
  if (!Array.isArray(doc.suites) || doc.suites.length === 0) {
    fail(`${context}: suites must be a non-empty array`);
  }
  const out: Record<string, unknown>[] = [];
  for (const suite of doc.suites) {
    if (!isRecord(suite)) {
      fail(`${context}: invalid suite entry`);
    }
    if (Array.isArray(suite.suites) && suite.suites.length > 0) {
      fail(`${context}: nested describe suites are not allowed`);
    }
    const file = normalizeSpecFile(suite.file, context);
    if (suite.title !== suite.file) {
      fail(`${context}: top-level suite title must match spec file ${file}`);
    }
    if (!Array.isArray(suite.specs) || suite.specs.length === 0) {
      fail(`${context}: suite ${file} must contain at least one spec`);
    }
    out.push(suite);
  }
  return out;
}

function readStats(
  doc: Record<string, unknown>,
  context: string,
): { expected: number; skipped: number; unexpected: number; flaky: number } {
  if (!isRecord(doc.stats)) {
    fail(`${context}: stats field must be an object`);
  }
  return {
    expected: readNonNegInt(doc.stats.expected, context, 'stats.expected'),
    skipped: readNonNegInt(doc.stats.skipped, context, 'stats.skipped'),
    unexpected: readNonNegInt(doc.stats.unexpected, context, 'stats.unexpected'),
    flaky: readNonNegInt(doc.stats.flaky, context, 'stats.flaky'),
  };
}

export function verifyDiscoveryJson(jsonFile: string, expectedIndex: ExpectedIndex): void {
  const context = 'discovery';
  const doc = parseStrictJson(readNonEmptyFile(jsonFile, context), context);
  assertNoGlobalErrors(doc, context);
  assertConfig(doc, expectedIndex, context, false);

  const suites = parseRootSuites(doc, context);
  const seen = new Set<string>();

  for (const suite of suites) {
    const file = normalizeSpecFile(suite.file, context);
    for (const rawSpec of suite.specs as unknown[]) {
      if (!isRecord(rawSpec)) {
        fail(`${context}: invalid spec entry in ${file}`);
      }
      if (typeof rawSpec.title !== 'string' || rawSpec.title.length === 0) {
        fail(`${context}: spec in ${file} is missing a title`);
      }
      if (!Array.isArray(rawSpec.tests) || rawSpec.tests.length === 0) {
        fail(`${context}: spec ${rawSpec.title} has no project test entries`);
      }
      for (const rawTest of rawSpec.tests) {
        if (!isRecord(rawTest)) {
          fail(`${context}: invalid test entry under ${rawSpec.title}`);
        }
        if (typeof rawTest.projectName !== 'string' || rawTest.projectName.length === 0) {
          fail(`${context}: missing projectName under ${rawSpec.title}`);
        }
        const label = labelKey(rawTest.projectName, rawSpec.title);
        const key = makeKey(rawTest.projectName, rawSpec.title);
        if (seen.has(key)) {
          fail(`${context}: duplicate test ${label}`);
        }
        if (!expectedIndex.byKey.has(key)) {
          fail(`${context}: unexpected test ${label}`);
        }
        if (rawTest.expectedStatus !== 'passed') {
          fail(`${context}: test ${label} must have expectedStatus "passed"`);
        }
        if (!Array.isArray(rawTest.results) || rawTest.results.length !== 0) {
          fail(`${context}: test ${label} must not contain execution results during discovery`);
        }
        const annotations = parseAnnotationArray(rawTest.annotations, context, label);
        assertNoForbiddenAnnotations(annotations, context, label);
        seen.add(key);
      }
    }
  }

  assertExactKeys(seen, expectedIndex, context);

  const stats = readStats(doc, context);
  if (stats.expected !== 0 || stats.unexpected !== 0 || stats.flaky !== 0) {
    fail(`${context}: discovery stats must have zero expected, unexpected and flaky counts`);
  }
  if (stats.skipped !== expectedIndex.list.length) {
    fail(
      `${context}: discovery stats.skipped mismatch (expected ${expectedIndex.list.length}, found ${stats.skipped})`,
    );
  }
}

export function verifyResultsJson(
  jsonFile: string,
  expectedIndex: ExpectedIndex,
  runtime: Runtime,
): Map<string, string> {
  const context = 'json';
  const doc = parseStrictJson(readNonEmptyFile(jsonFile, context), context);
  assertNoGlobalErrors(doc, context);
  assertConfig(doc, expectedIndex, context, true);

  const suites = parseRootSuites(doc, context);
  const seen = new Set<string>();
  const fileByKey = new Map<string, string>();

  for (const suite of suites) {
    const file = normalizeSpecFile(suite.file, context);
    for (const rawSpec of suite.specs as unknown[]) {
      if (!isRecord(rawSpec)) {
        fail(`${context}: invalid spec entry in ${file}`);
      }
      if (typeof rawSpec.title !== 'string' || rawSpec.title.length === 0) {
        fail(`${context}: spec in ${file} is missing a title`);
      }
      if (typeof rawSpec.ok !== 'boolean') {
        fail(`${context}: spec ${rawSpec.title} is missing boolean ok flag`);
      }
      if (!Array.isArray(rawSpec.tests) || rawSpec.tests.length === 0) {
        fail(`${context}: spec ${rawSpec.title} has no project test entries`);
      }

      let allTestsExpected = true;
      for (const rawTest of rawSpec.tests) {
        if (!isRecord(rawTest)) {
          fail(`${context}: invalid test entry under ${rawSpec.title}`);
        }
        if (typeof rawTest.projectName !== 'string' || rawTest.projectName.length === 0) {
          fail(`${context}: missing projectName under ${rawSpec.title}`);
        }
        const label = labelKey(rawTest.projectName, rawSpec.title);
        const key = makeKey(rawTest.projectName, rawSpec.title);
        if (seen.has(key)) {
          fail(`${context}: duplicate test ${label}`);
        }
        const expected = expectedIndex.byKey.get(key);
        if (!expected) {
          fail(`${context}: unexpected test ${label}`);
        }
        if (rawTest.expectedStatus !== 'passed') {
          fail(`${context}: test ${label} must have expectedStatus "passed"`);
        }

        if (!Array.isArray(rawTest.results) || rawTest.results.length !== 1) {
          const count = Array.isArray(rawTest.results) ? rawTest.results.length : -1;
          fail(`${context}: expected exactly 1 result for ${label} (found ${count})`);
        }
        const result = rawTest.results[0];
        if (!isRecord(result)) {
          fail(`${context}: invalid result object for ${label}`);
        }
        if (result.retry !== 0) {
          fail(`${context}: retry detected for ${label}`);
        }

        const testAnnotations = parseAnnotationArray(rawTest.annotations, context, label);
        assertRuntimeAndFailureAnnotations(testAnnotations, expected, runtime, context, label);
        const resultAnnotations = parseAnnotationArray(result.annotations, context, label);
        assertRuntimeAndFailureAnnotations(resultAnnotations, expected, runtime, context, label);

        if (expected.failure === undefined) {
          if (rawTest.status !== 'expected') {
            fail(`${context}: unexpected test status for passing ${label}`);
          }
          if (result.status !== 'passed') {
            fail(`${context}: unexpected result status for passing ${label}`);
          }
          if (result.error !== undefined && result.error !== null) {
            fail(`${context}: unexpected result.error on passing ${label}`);
          }
          if (!Array.isArray(result.errors) || result.errors.length !== 0) {
            fail(`${context}: unexpected result.errors on passing ${label}`);
          }
        } else {
          allTestsExpected = false;
          if (rawTest.status !== 'unexpected') {
            fail(`${context}: expected status "unexpected" for fault ${label}`);
          }
          if (result.status !== 'failed') {
            fail(`${context}: expected result status "failed" for fault ${label}`);
          }
          const hasErrors =
            (Array.isArray(result.errors) && result.errors.length > 0) ||
            (result.error !== undefined && result.error !== null);
          if (!hasErrors) {
            fail(`${context}: missing failure error record for fault ${label}`);
          }
        }

        assertSteps(result.steps, expected, context, label);
        seen.add(key);
        fileByKey.set(key, file);
      }

      if (rawSpec.ok !== allTestsExpected) {
        fail(`${context}: spec.ok mismatch for ${rawSpec.title}`);
      }
    }
  }

  assertExactKeys(seen, expectedIndex, context);

  const stats = readStats(doc, context);
  if (stats.skipped !== 0) {
    fail(`${context}: report contains ${stats.skipped} skipped test(s)`);
  }
  if (stats.flaky !== 0) {
    fail(`${context}: report contains ${stats.flaky} flaky test(s)`);
  }
  if (stats.expected !== expectedIndex.expectedPasses) {
    fail(
      `${context}: stats.expected mismatch (expected ${expectedIndex.expectedPasses}, found ${stats.expected})`,
    );
  }
  if (stats.unexpected !== expectedIndex.expectedFailures) {
    fail(
      `${context}: stats.unexpected mismatch (expected ${expectedIndex.expectedFailures}, found ${stats.unexpected})`,
    );
  }

  return fileByKey;
}
