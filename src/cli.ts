import { accept, markReplayed, reject, verifyCandidate } from './review';
import { observe } from './authoring/observe';
import { propose } from './authoring/propose';
import { parseArgs } from './arguments';
import { compileSuite } from './compiler';
import { loadApproved, loadPolicy, impact } from './suite';
import { expectedTests, inventory } from './runner/inventory';
import { runBrowser } from './runner/execute';
import { negativeInventory } from './runner/controls';
import { revision } from './platform';

async function main() {
  if (!process.env.RUNNER_BUILD_ID || process.env.RUNNER_BUN_REVISION !== revision)
    throw new Error('Use the verified bin/runner launcher');
  const args = parseArgs(process.argv.slice(2));
  switch (args.command) {
    case 'help':
      console.log(
        [
          'Sentinel — The Agentic Test Automation Framework',
          'Local synthetic pilot',
          '  install | browsers | build | test | test-unit | qualify-toolchain | pilot',
          '  validate [selection]',
          '  replay [selection] [--build good|renamed|fault]',
          '  controls [selection] [--build good|renamed]',
          '  impact [--requirement ID] [--fixture ID] [--route PATH]',
          '  author --requirement ID --harness codex|claude|agy [model options]',
          '  diagnose --run R… --harness codex|claude|agy [model options]',
          '  explore [--build good|renamed] | capture-baseline',
          '  verify-candidate --job J… | reject --job J…',
          '  accept --job J… --digest SHA256 --build BUILD --reviewer ID',
          'Selection supports --app portal --env test --scenario ID --tag TAG --browser chromium|firefox|webkit.',
          'Model options support --peer OTHER[,OTHER] and --transport synthetic|disabled.',
          'See README.md for evidence, review, and rollback.',
        ].join('\n'),
      );
      return;
    case 'impact':
      console.log(impact(compileSuite('.', loadPolicy()), args));
      return;
    case 'validate':
    case 'replay':
    case 'controls': {
      const { suite, policy, base } = loadApproved(args);
      const build = args.command === 'validate' ? 'good' : args.build;
      const input = inventory(suite, policy, build, args.browser);
      const expected = expectedTests(input);
      if (args.command === 'validate') {
        for (const pair of suite) {
          console.log(
            pair.scenario.id,
            pair.cases.length,
            'rows',
            pair.cases.reduce((a, c) => a + c.checks.length, 0),
            'checks per applicable browser',
          );
        }
        console.log(`${expected.length} browser tests. Approved inventory ${base}`);
        return;
      }
      const data =
        args.command === 'controls' ? negativeInventory(input) : { input, failures: undefined };
      const result = await runBrowser(data.input, {
        purpose: args.command,
        build,
        base,
        failures: data.failures,
      });
      if (!args.browser)
        markReplayed(
          result,
          suite.map((pair) => pair.scenario.id),
        );
      process.exitCode = result.status === 'passed' ? 0 : result.status === 'failed' ? 1 : 2;
      return;
    }
    case 'test': {
      const { suite, policy, base } = loadApproved();
      const input = inventory(suite, policy);
      const options = { build: 'good', base };
      const replay = await runBrowser(input, { ...options, purpose: 'replay' });
      const controls = negativeInventory(input);
      const gate = await runBrowser(controls.input, {
        ...options,
        purpose: 'controls',
        failures: controls.failures,
      });
      if (replay.status !== 'passed' || gate.status !== 'passed')
        throw new Error('Qualification failed. Inspect both run summaries.');
      return;
    }
    case 'accept':
      return accept(args);
    case 'reject':
      return reject(args.job);
    case 'verify-candidate':
      return verifyCandidate(args.job);
    case 'author':
    case 'diagnose':
      return propose(args);
    case 'explore': {
      const proof = await observe(args.build, 'artifacts/explorations/' + crypto.randomUUID());
      console.log(proof.controls, proof.daemon?.bunRevision);
      return;
    }
    default:
      throw new Error('Unsupported operation');
  }
}
await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Job unresolved');
  process.exitCode = 2;
});
