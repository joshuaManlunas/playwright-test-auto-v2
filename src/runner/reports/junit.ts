import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  type AnnotationEntry,
  type ExpectedIndex,
  type Runtime,
  assertExactKeys,
  assertFileMatchesJson,
  assertRuntimeAndFailureAnnotations,
  fail,
  isRecord,
  labelKey,
  makeKey,
  normalizeSpecFile,
  parseAttrNonNegInt,
  readNonEmptyFile,
} from './schema';

const ARRAY_TAGS = new Set(['testsuite', 'testcase', 'property', 'failure', 'error', 'skipped']);
const DTD_RE = /<!(?:DOCTYPE|ENTITY)\b/i;

function parseProperties(raw: unknown, context: string, label: string): AnnotationEntry[] {
  if (raw === undefined || raw === null || raw === '') {
    return [];
  }
  if (!isRecord(raw)) {
    fail(`${context}: invalid properties element for ${label}`);
  }
  const items = raw.property;
  if (items === undefined) {
    return [];
  }
  if (!Array.isArray(items)) {
    fail(`${context}: invalid property list for ${label}`);
  }
  const out: AnnotationEntry[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item['@_name'] !== 'string' || item['@_name'].length === 0) {
      fail(`${context}: invalid property entry for ${label}`);
    }
    const val = item['@_value'];
    if (val !== undefined && typeof val !== 'string') {
      fail(`${context}: invalid property value type for ${label}`);
    }
    out.push({ type: item['@_name'], description: val });
  }
  return out;
}

export function verifyJunitXml(
  junitFile: string,
  expectedIndex: ExpectedIndex,
  runtime: Runtime,
  jsonFiles: Map<string, string>,
): void {
  const context = 'junit';
  const xml = readNonEmptyFile(junitFile, context);
  if (DTD_RE.test(xml)) {
    fail(`${context}: DOCTYPE and ENTITY declarations are not allowed`);
  }
  const valid = XMLValidator.validate(xml, { allowBooleanAttributes: false });
  if (valid !== true) {
    fail(`${context}: malformed XML`);
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: false,
    processEntities: true,
    isArray: (tagName, _jPath, _isLeafNode, isAttribute) => !isAttribute && ARRAY_TAGS.has(tagName),
  });

  const parsed: unknown = parser.parse(xml);
  if (!isRecord(parsed)) {
    fail(`${context}: parsed XML root must be an object`);
  }
  const rootKeys = Object.keys(parsed).filter((k) => k !== '?xml');
  if (rootKeys.length !== 1 || rootKeys[0] !== 'testsuites') {
    fail(`${context}: root element must be testsuites`);
  }
  const root = parsed.testsuites;
  if (!isRecord(root)) {
    fail(`${context}: testsuites element must be an object`);
  }

  const rootTests = parseAttrNonNegInt(root['@_tests'], context, 'testsuites.tests');
  const rootFailures = parseAttrNonNegInt(root['@_failures'], context, 'testsuites.failures');
  const rootErrors = parseAttrNonNegInt(root['@_errors'], context, 'testsuites.errors');
  const rootSkipped = parseAttrNonNegInt(root['@_skipped'], context, 'testsuites.skipped');

  if (rootErrors + rootFailures > expectedIndex.expectedFailures && rootErrors > 0) {
    fail(`${context}: report contains ${rootErrors} error(s)`);
  }
  if (rootSkipped !== 0) {
    fail(`${context}: report contains ${rootSkipped} skipped test(s)`);
  }
  if (rootTests !== expectedIndex.list.length) {
    fail(
      `${context}: testsuites.tests mismatch (expected ${expectedIndex.list.length}, found ${rootTests})`,
    );
  }
  if (rootFailures + rootErrors !== expectedIndex.expectedFailures) {
    fail(
      `${context}: testsuites.failures mismatch (expected ${expectedIndex.expectedFailures}, found ${rootFailures + rootErrors})`,
    );
  }

  const suites = root.testsuite;
  if (!Array.isArray(suites) || suites.length === 0) {
    fail(`${context}: testsuites must contain at least one testsuite`);
  }

  const seen = new Set<string>();
  let totalSuiteTests = 0;
  let totalSuiteFailures = 0;
  let totalSuiteErrors = 0;

  for (const suite of suites) {
    if (!isRecord(suite)) {
      fail(`${context}: invalid testsuite entry`);
    }
    if (suite.testsuite !== undefined) {
      fail(`${context}: nested testsuite elements are not allowed`);
    }
    const rawName = suite['@_name'];
    const file = normalizeSpecFile(rawName, context);
    const project = suite['@_hostname'];
    if (typeof project !== 'string' || project.length === 0) {
      fail(`${context}: testsuite ${file} is missing hostname (project) attribute`);
    }

    const sTests = parseAttrNonNegInt(suite['@_tests'], context, 'testsuite.tests');
    const sFailures = parseAttrNonNegInt(suite['@_failures'], context, 'testsuite.failures');
    const sErrors = parseAttrNonNegInt(suite['@_errors'], context, 'testsuite.errors');
    const sSkipped = parseAttrNonNegInt(suite['@_skipped'], context, 'testsuite.skipped');

    if (sSkipped !== 0) {
      fail(`${context}: testsuite ${project} (${file}) contains ${sSkipped} skipped test(s)`);
    }

    const cases = suite.testcase;
    if (!Array.isArray(cases) || cases.length !== sTests) {
      const found = Array.isArray(cases) ? cases.length : 0;
      fail(
        `${context}: testsuite ${project} (${file}) test count mismatch (expected ${sTests}, found ${found})`,
      );
    }

    let countedFailures = 0;
    let countedErrors = 0;
    for (const tc of cases) {
      if (!isRecord(tc)) {
        fail(`${context}: invalid testcase entry in ${file}`);
      }
      const title = tc['@_name'];
      if (typeof title !== 'string' || title.length === 0) {
        fail(`${context}: testcase in ${file} is missing name attribute`);
      }
      if (title.includes(' › ')) {
        fail(`${context}: describe wrapper detected in testcase name`);
      }
      if (tc['@_classname'] !== rawName) {
        fail(`${context}: testcase classname mismatch for ${labelKey(project, title)}`);
      }
      const label = labelKey(project, title);
      const key = makeKey(project, title);
      if (seen.has(key)) {
        fail(`${context}: duplicate testcase ${label}`);
      }
      const expected = expectedIndex.byKey.get(key);
      if (!expected) {
        fail(`${context}: unexpected testcase ${label}`);
      }
      assertFileMatchesJson(jsonFiles, key, file, context, label);

      const errorNodes = Array.isArray(tc.error) ? tc.error : [];
      if (
        errorNodes.length &&
        (!expected.failure ||
          errorNodes.length !== 1 ||
          errorNodes[0]?.['@_message'] !== expected.failure)
      ) {
        fail(`${context}: unexpected error element on ${label}`);
      }
      const skippedNodes = Array.isArray(tc.skipped) ? tc.skipped : [];
      if (skippedNodes.length > 0) {
        fail(`${context}: unexpected skipped element on ${label}`);
      }

      const props = parseProperties(tc.properties, context, label);
      assertRuntimeAndFailureAnnotations(props, expected, runtime, context, label);

      const failureNodes = Array.isArray(tc.failure) ? tc.failure : [];
      if (expected.failure === undefined) {
        if (failureNodes.length !== 0) {
          fail(`${context}: unexpected failure element on passing test ${label}`);
        }
      } else {
        if (failureNodes.length + errorNodes.length !== 1) {
          fail(
            `${context}: expected exactly 1 failure element on fault ${label} (found ${failureNodes.length})`,
          );
        }
        countedFailures += failureNodes.length;
        countedErrors += errorNodes.length;
      }

      seen.add(key);
    }

    if (countedFailures !== sFailures) {
      fail(
        `${context}: testsuite ${project} (${file}) failure count mismatch (expected ${sFailures}, found ${countedFailures})`,
      );
    }
    if (countedErrors !== sErrors) fail(`${context}: testsuite error count mismatch`);
    totalSuiteErrors += sErrors;
    totalSuiteTests += sTests;
    totalSuiteFailures += sFailures;
  }

  if (totalSuiteErrors !== rootErrors) fail('junit: inconsistent error totals');
  if (totalSuiteTests !== rootTests) {
    fail(
      `${context}: sum of testsuite tests (${totalSuiteTests}) does not match root (${rootTests})`,
    );
  }
  if (totalSuiteFailures !== rootFailures) {
    fail(
      `${context}: sum of testsuite failures (${totalSuiteFailures}) does not match root (${rootFailures})`,
    );
  }

  assertExactKeys(seen, expectedIndex, context);
}
