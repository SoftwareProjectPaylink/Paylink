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

## Workflow
- `main` is protected: work on a branch, open a PR, one teammate reviews, CI must be green.
- Prompt log: `docs/prompt-log.md`.

## Team
| Role | Member |
|---|---|
| A Requirements | SaifElden Mohamed |
| B DevOps | Mohamed Ibrahim |
| C Domain and architecture | Ahmed Mohamed Saed |
| D Payment flow and delivery | Sare Emad |
