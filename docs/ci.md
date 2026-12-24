# Provisioning and CI

The local path is ready for the synthetic portal. The Jenkins pipelines and Linux worker recipe require qualification on the destination infrastructure. No hosted job, registry publication or production access is enabled by running the local pilot.

## Three Jenkins jobs

Install the Jenkinsfiles from protected, reviewed SCM. Do not point a job definition at a submitted branch or a proposal. Each job uses `skipDefaultCheckout()`. The host prepares a fresh `$WORKSPACE/trusted` tree containing the **same** approved revision, prebuilt verifier, dependencies and browser pins. The paths under `trusted/artifacts` and `trusted/.runner` must be empty, private writable mounts for that invocation. Mount the executable, configuration, acceptance manifest, scenarios and baselines read-only. Provide a private writable `/tmp`.

| Jenkins job     | File                                           | Worker label          | Inputs and output                                                                                                                                |
| --------------- | ---------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `portal-replay` | [Jenkinsfile](../Jenkinsfile)                  | `portal-pilot-replay` | Enumerated selection, engine and synthetic build. Archives approved run evidence and publishes only the replay JUnit.                            |
| `portal-author` | [Jenkinsfile.author](../ci/Jenkinsfile.author) | `portal-pilot-author` | Approved brief or exact failed replay, coordinator and optional peer. Produces a proposed pair and controller records using synthetic transport. |
| `portal-verify` | [Jenkinsfile.verify](../ci/Jenkinsfile.verify) | `portal-pilot-verify` | Exact author build number and job ID. Rechecks the protected base and candidate, runs controls and prepares the review packet.                   |

The job names above also identify the allowed upstream projects for [Copy Artifact](https://www.jenkins.io/doc/pipeline/steps/copyartifact/). Configure project-specific copy permissions only for the named downstream job. Keep authentication for the build service outside the runner and its child environments. A worker must have no repository write token, automatic merge permission or baseline update permission.

1. Trigger replay with `SELECTION=smoke`, `ENGINE=all` and `PORTAL_BUILD=good`. The default `all` selection also requires a matching visual reference. A changed application build triggers replay. There is no automatic author or repair trigger.
2. For a new brief, select `author` and the named requirement. For diagnosis, choose `diagnose`, the exact replay build number and a failed `R` ID. The author job copies archived evidence and the corresponding summary digests. An unrecognized run or changed verifier blocks diagnosis.
3. Copy the author build number and the validated `J` ID into verification. The copy filter includes job and run evidence plus their separate state digests. Only the candidate data may come from a proposer. The controller must own the rest. The verifier must never load a proposed package, configuration, executable or Jenkinsfile.
4. Inspect the packet in the restricted archive. An owner follows the [decision procedure](review.md) using that same protected verifier and base. Restoring a packet for a decision requires the exact job, run and `.runner` digest records from the verified build in private storage. Obtain the digest independently from the verification log. Keep human admission, source changes and repository authorization separate from the three jobs.

The local reservations prevent duplicates within a controller state root. The jobs disable concurrent builds. If workers have independent state stores, the deployment must coordinate reservations and decision locks across workspaces before operating multiple queues.

## Reports and retention

[ci/run-selection](../ci/run-selection) validates the choices and calls the same launcher used locally. It copies only the run ID printed by its own process to `artifacts/export/replay` or `artifacts/export/controls`. Existing output directories block reuse. The replay stage retains a failing product status while allowing a separate evaluator stage. Controls have deliberately red raw reports. Never include them in the product JUnit glob.

The pipeline uses [JUnit](https://www.jenkins.io/doc/pipeline/steps/junit/) with empty output disallowed. The complete HTML report and referenced files are archived together even on an application failure. Leave `RESTRICTED_HTML_APPROVED` unset until the authorized Jenkins administrator verifies [HTML Publisher](https://www.jenkins.io/doc/pipeline/steps/htmlpublisher/), report permissions and the controller content policy. The restricted job may then set it to `true` to publish the report as `Sentinel — Restricted replay`. Never relax the controller's global browser protections to display a report.

Limit job and artifact access to reviewers. The pipelines retain at most 20 builds and request seven days of artifacts. Ensure the host removes job mounts and owns process cleanup on cancellation. Preserve linked failure, review and rollback evidence together if longer retention is approved.

## Linux worker recipe

The [Dockerfile](../ci/Dockerfile) pins the published `mcr.microsoft.com/playwright:v1.66.1-noble` multi-architecture OCI index by digest. The digest is `sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199`. The [build script](../ci/build-image) checks the Bun archive and binary against [the release record](../toolchain/bun-release.txt), uses a separate BuildKit context and requires a clean Git revision.

```sh
# On an approved native builder with Docker Buildx, curl, unzip, shasum and Git
./ci/build-image amd64
# Or on an arm64 builder
./ci/build-image arm64
```

The build uses `pwuser` and `/ms-playwright`, installs the frozen graph and bundles offline. It loads the local image as `sentinel:<commit>-<architecture>`. The image runs from `/opt/sentinel`. Release engineering must qualify and publish the derived image and record its actual digest. Start by that digest with `RUNNER_IMAGE_DIGEST=sha256:<64 lowercase hex digits>` supplied by the trusted deployment. The launcher validates syntax. An external admission policy must verify that it matches the image actually launched.

Before admitting any worker, complete all of the following.

- Use a non-root user, a reviewed seccomp profile, a read-only root and bounded disposable writable mounts. The portal requires only loopback. Deny all other network destinations at the host or container boundary. Provision browser binaries before disabling egress.
- Confirm full Chromium, Firefox, WebKit, `/bin/ps` and `/usr/bin/setsid` are present. Check both the Playwright driver and every worker. The Linux Chromium preflight requires evidence of seccomp and process isolation from the running browser. Verify the explorer's actual sandbox, process identity and cleanup independently.
- Run the toolchain probes in a separate writable qualification checkout. Test cancellation, unavailable registry, blocked external traffic, parallel reset and lease cleanup. Verify restricted reports and redaction with the same worker policies and binaries.
- Use the explicit functional selections until the intended image has its own reviewed visual reference. The bundled Darwin image cannot validate Linux pixels. The full gate must remain blocked when a required baseline or runtime proof is missing.

The [Playwright container guide](https://playwright.dev/docs/docker) describes the upstream browser image. The Docker recipe has not been run on the local macOS host. A digest check of the upstream manifest alone cannot qualify a running worker.

## GitHub Actions

[The compatibility workflow](../.github/workflows/playwright.yml) runs for pull requests targeting `main` and pushes to `main`. It uses read-only repository permissions and needs no application credentials or model accounts. The job ID `test` supplies the required status on `main`. Keep that name when changing the workflow.

The workflow pins the checkout and upload actions, verifies a Bun archive on a hosted macOS arm64 runner, checks the generated contracts and runs the launcher, unit and functional tests. The explicit `auth`, `layout` and `popup` groups exercise all functional cases and their controls. It publishes only synthetic summaries and provenance for seven days. The pinned visual gate and the disposable acceptance pilot are separate checks on the reference worker. No PR job can admit a candidate.
