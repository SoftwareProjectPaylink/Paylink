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
 