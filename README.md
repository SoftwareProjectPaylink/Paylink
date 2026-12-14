# PayLink
 
Bill-payment and wallet backend (Year Work Project).
**Stack:** TypeScript, Node.js 20, NestJS, PostgreSQL 16, Docker Compose, GitHub Actions, Jest, ESLint.
 
## Run (needs only Docker)
```bash
git clone <repo-url> && cd paylink
docker compose up --build
```
Then open http://localhost:3000/health (expect `{"status":"ok",...}`) and http://localhost:3000/docs (OpenAPI).
 
## Develop and test locally
```bash
npm ci
npm run lint
npm test
npm run start:dev
```
 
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
