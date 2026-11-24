# Technology declaration (fixed for Phase 2)
- Language/framework: TypeScript + Node.js 20 + NestJS 10 (OpenAPI via @nestjs/swagger)
- Database: PostgreSQL 16 (migrations stored in the repo, added in Phase 2)
- Tests: Jest; Lint: ESLint (typescript-eslint)
- Containers: Docker + docker compose; CI/CD: GitHub Actions
- Why: modular architecture (modules/providers) fits our modular monolith; built-in dependency injection helps patterns such as Strategy and Factory.
