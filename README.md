# Playwright-Test-Auto-Framework-v2

A template for creating a test automation framework using Playwright.

## Description

This project can be used as the base for any type of test framework, from the simplest to the most advanced.

## Getting Started

Install [Bun](https://bun.com/docs/installation) 1.5.0, the version pinned in
`.bun-version` and `package.json`. Clone the [repository](https://github.com/joshuaManlunas/playwright-test-auto-v2)
and run these commands from the project root.

```sh
bun install --frozen-lockfile
bun run playwright install --only-shell chromium
bun run test:smoke
```

On Linux, add `--with-deps` to the browser installation command if system
libraries are missing. The tests use the local environment by default and
require network access to the Playwright demo sites and JSONPlaceholder.

### Running tests and checks

Use `bun run test` to launch Playwright under Bun. The shorter `bun test`
command starts Bun's own test runner. The `[run]` setting in `bunfig.toml`
also runs local command-line tools under Bun.

| Command                 | Purpose                                                       |
| ----------------------- | ------------------------------------------------------------- |
| `bun run test`          | Run the full Chromium suite                                   |
| `bun run test:smoke`    | Run Chromium tests tagged `@SMOKE`                            |
| `bun run test:report`   | Open the Playwright HTML report                               |
| `bun run allure:report` | Generate and open the Allure report with Java 17              |
| `bun run typecheck`     | Check TypeScript with Bun                                     |
| `bun run lint`          | Run Bun's linter and fail on warnings                         |
| `bun run format`        | Format source files, configuration and documentation with Bun |
| `bun run format:check`  | Check formatting without writing files                        |
| `bun audit`             | Check the locked dependencies for published advisories        |

## Authoring Tests

- There are 2 ways to author tests:
  - [Using page object models](https://playwright.dev/docs/pom) -- where you create a layer of abstraction between the page and the underlying test functionality.
  - Using declarative tests -- where you write the test logic directly in the test file. _**This is the default approach.See tests in `framework-self-test` directory.**_
- Recommended IDEs:
  - [Visual Studio Code](https://code.visualstudio.com/) - With Playwright extension
  - [WebStorm](https://www.jetbrains.com/webstorm/)
- Recommended Reading
  - https://playwright.dev/docs/writing-tests
  - https://playwright.dev/docs/intro -- The Playwright documentation is very good and should be your first stop for any questions.

## Framework Features

- The framework is bootstrapped by the `Framework.Bootstrap.ts` file. This file is responsible for supplying the tests with all the fixtures(objects) it needs to perform the tests.
- The framework is initialised & configured by the `Framework.Initialise.ts` file. This file is responsible for supplying the tests with all the configuration settings it needs to perform the tests.
- Global setup loads `environment/.env.local` by default. Set `TARGET` to select another environment.

## Authors

Joshua Manlunas -- original work

## Version History

- 2.0
  - Added the use of a (test) data store to the project.
- 0.1
  - Initial Release

## License

This project is licensed under the GNU General Public License (GPL) License - see the LICENSE file for details

## How to Contribute

- Fork or clone the project
- Create a feature branch
- Commit your changes
- Push to the branch
- Open a pull request

### Give credit to the original author if you're using this project as a base for your own project.

## Acknowledgments

Me, myself and I
