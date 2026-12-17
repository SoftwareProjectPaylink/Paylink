# PayLink
 
Bill-payment and wallet backend (Year Work Project).
**Stack:** TypeScript, Node.js 20, NestJS, PostgreSQL 16, Docker Compose, GitHub Actions, Jest, ESLint.
 
## Run (needs only Docker)
```bash
git clone https://github.com/SoftwareProjectPaylink/Paylink.git
cd Paylink && docker compose up --build
```
Then open http://localhost:3000/health (expect `{"status":"ok",...}`) and http://localhost:3000/docs (OpenAPI).
Copy `.env.example` to `.env` only if you also want to run the application locally with npm.

Compose enables M2 payment routes with development-only fake integrations. The fake
biller returns the configured amount and outcome, and fake events are logged rather
than delivered to notification providers. These fakes must not be used for production
payments.

Compose also starts RabbitMQ. Set `PAYLINK_USE_BROKER=true` in the app environment to
publish payment events to RabbitMQ; the in-process publisher remains the default for
unit tests and local `.env.example` settings. The app waits for PostgreSQL and RabbitMQ
health before startup.

Agent payments use a separate confirmation-code request before `POST /payments`.
The development notification fake does not deliver codes; see the [M2 agent
confirmation contract](docs/payment-processing-agent-confirmation.md) for the API
flow and the provisional M1/M4 interfaces.

Payment requests with the same account and idempotency key are serialized across
app instances using a PostgreSQL advisory lock. A retry waits for the first
request and then reads its stored result instead of returning an intermediate
payment state.

To let a registered customer use the payment routes:

1. Copy `.env.example` to `.env` before starting Compose.
2. Register an account through `POST /accounts` and note the returned `id` and `walletId`.
3. Set `PAYLINK_FAKE_WALLET_MAP` in `.env` to map that account to its wallet:
   `{"<account-id>":{"customerWalletId":"<wallet-id>"}}`
4. Recreate the app container to load the mapping:
   `docker compose up -d --force-recreate app`

The map is deliberately empty by default. Payment attempts without a configured
mapping fail explicitly; the fake does not infer wallet ownership from database tables.
To exercise timeout handling locally, set `PAYLINK_FAKE_BILLER_DELAY_MS=12000` and
`PAYLINK_BILLER_TIMEOUT_SECONDS=10` in `.env`, then run
`docker compose up -d --force-recreate app`. A timed-out payment stays `Unknown`
with funds held. Restore the fake delay to `0` and recreate the app afterward.
Unknown payments are then queried for status on the configured retry schedule;
see [M2 Unknown-payment retries](docs/payment-processing-retries.md). The fake
biller's status result follows `PAYLINK_FAKE_BILLER_OUTCOME`.
 
## Develop and test locally
```bash
npm ci
npm run lint
npm test
npm run start:dev
```

## CI/CD

GitHub Actions runs lint, build, unit coverage with a 70% threshold, and integration tests against its own PostgreSQL service on pushes and pull requests. On pushes to `main`, the deploy job builds and starts the Compose stack on its runner, waits for the application, and checks `/health`, failing if the check does not return HTTP 200. It runs on `ubuntu-latest` unless the repository variable `DEPLOY_RUNNER` selects a self-hosted runner. This verifies the stack; it is not a persistent server deployment. The Compose stack runs with the RabbitMQ broker enabled, while `.env.example` keeps it disabled for local runs.

## Architecture and project evidence

- [Architecture Decision Records](docs/adr/README.md)
- [Payment State pattern note](docs/patterns/payment-state.md)
- [Fraud Chain pattern note](docs/patterns/fraud-chain.md)
- [Adapter pattern note (billers)](docs/patterns/adapter.md)
- [Factory pattern note (billers)](docs/patterns/factory.md)
- [Command pattern note (re-query)](docs/patterns/command.md)
- [Biller Integration guide (modes, callbacks, hard cases 2, 6, 8)](docs/biller-integration.md)
- [ElectroCo API v2 change report](docs/change-requests/electroco-v2-change-report.md)
- [M2 agent confirmation flow and contracts](docs/payment-processing-agent-confirmation.md)
- [M2 Unknown-payment retry worker](docs/payment-processing-retries.md)
- [Local and cloud deployment comparison](docs/deployment-comparison.md)
 
## Integration tests

With Docker Desktop running and npm dependencies installed, run:

```sh
npm run test:int:docker
```

This starts a separate PostgreSQL 16 container on 127.0.0.1:55432 and runs
the integration suites serially. The container uses temporary storage.
Run `npm run test:int` to repeat the tests while it is running.
Run `npm run test:db:stop` to stop the test container and discard its data.

**The tests erase the public schema in paylink_test.** Jest ignores the
application DATABASE_URL and checks the connected database name before each
reset. Leave TEST_DATABASE_URL unset for the Docker setup. Only set it to
use another disposable local database named paylink_test. Never point it at
data you need to keep. Do not run multiple test processes against one database.

## Rollback

Redeploy the previous known-good commit or image tag with Docker Compose:

```sh
git checkout <previous-commit>
docker compose up -d --build
```

For the previous container image tag, use the image/tag recorded by the deployment
job in the Compose configuration or deployment environment, then rerun
`docker compose up -d --build`.

If the deployed migrations introduce an incompatible schema, roll the database
back with the repository's real migration command:

```sh
npm run migrate:down
```

Run one migration rollback at a time and verify `/health` after each step. Do not
run `migrate:down` unless the corresponding migration is safe to reverse.

## Workflow and branch protection
- All work is done on a branch and merged into `main` through a pull request.
- Every pull request needs **1 approval from a teammate** (not the author) and a **green CI pipeline** (`build-lint-test`) before merging.
- Nobody pushes directly to `main` and nobody force-pushes.
- Prompt log: `docs/prompt-log.md`.
### Note on enforcement
The protection rules for `main` (require pull request, 1 approval, required status check `build-lint-test`, block force pushes and deletion) are configured as repository rulesets in Settings → Rules. Our private repository is on GitHub's Free plan, and GitHub only enforces rules on private repositories with a paid plan (GitHub Team or Enterprise). GitHub shows the rules as "Not enforced" for this reason.
 
Because of this limitation the team enforces the rules **by agreement**: no direct pushes to `main`, every change goes through a reviewed pull request, and the PR history shows this process. The rules will be enforced automatically if the repository moves to a paid plan (for example, an account with the GitHub Student Developer Pack).
 
## Team
| Role | Member |
|---|---|
| A Requirements | SaifEldin Mohamed |
| B DevOps | Mohamed Ibrahim |
| C Domain and architecture | Ahmed Mohamed Saed  |
| D Payment flow and delivery | Sara Emad |
