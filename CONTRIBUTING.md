# Contributing to VSRepositoryNestJS

🇺🇸 English | [🇧🇷 Português](./CONTRIBUTING.pt-BR.md)

Contributions are very welcome — bug reports, features and documentation. This repository is the **NestJS module** (`@vsrepo/nestjs`) for [VSRepository](https://github.com/VSRepository/VSRepository); knowing where your change belongs is the fastest way to get it merged.

## Scope: this module vs. the core and the adapters

| Your change belongs in…                                                                                                                               | When                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **this repository (`@vsrepo/nestjs`)**                                                                                                                | Anything about the NestJS integration: `VSRepositoryModule` (`forRoot`, `forRootAsync`, `forFeature`), `VSRepositoryBase`, multiple contexts, `lazyConfig`, `@Transactional`, `VSRepoTransactionManager` and the injection helpers. |
| **[core (`vsrepo`)](https://github.com/VSRepository/VSRepository)**                                                                                   | The repository class, the `@DynamicMethod`/`@QueryMethod` decorators, the name-parsing engine, the query builders, soft-delete, logging, and the `VSRepoAdapter` contract itself.                                                   |
| **an adapter** — [Prisma 7](https://github.com/VSRepository/VSRepoPrisma7Adapter), [Mikro ORM](https://github.com/VSRepository/VSRepoMikroOrmAdapter) | Anything specific to one ORM: how a query is translated, how a transaction is opened, how errors are mapped.                                                                                                                        |

This module is ORM-agnostic: it works with any `VSRepoAdapter`. If a problem only shows up with one adapter, it most likely belongs to that adapter. When in doubt, open an issue here and we'll sort it out.

## Reporting a bug

Open an **Issue** using the [Bug report form](https://github.com/VSRepository/VSRepositoryNestJS/issues/new?template=bug_report.yml), which asks for:

1. Versions of `@vsrepo/nestjs`, `vsrepo`, NestJS, the adapter you use and Node.js.
2. What you expected, and what happened instead.
3. A minimal reproduction: the module setup, the repository or service and the call that misbehaves.
4. The full error, including the stack.

## Requesting a feature

Open an **Issue** with the [Feature request form](https://github.com/VSRepository/VSRepositoryNestJS/issues/new?template=feature_request.yml), describing the use case. Check the [scope](#scope-this-module-vs-the-core-and-the-adapters) first.

## Submitting a pull request

1. **Fork** the project and clone your fork.
2. **Create a branch** off `main`, named after the change.
3. **Make the change.** Keep the commit history readable — [Conventional Commits](https://www.conventionalcommits.org/), with the description written in Portuguese, as the rest of the history is.
4. **Run the local gate**: `bun run full-validation` (typecheck + lint + format:check + tests).
5. **Push** the branch and open a **Pull Request** against `main`.

A good PR description answers:

- **What** changed and **why** — the problem, not just the diff.
- **How** you verified it — which tests were added and what you ran.
- **Whether it breaks anything** — a renamed option, a changed default (such as `defaultPropagation`), a validation that now throws where it previously didn't.
- **Both languages** — if you touched the README, the English and the Portuguese version changed together, in the same PR.
- **A `CHANGELOG.md` entry**, if the change is user-facing (English and Portuguese sections). Documentation-only and internal changes don't need one.

## Review

Every PR runs the full CI suite before it can be merged, and every PR gets a review.

## Code of conduct

Be respectful and assume good faith. Reviews are about the code, not the person who wrote it. Harassment or personal attacks of any kind are not tolerated in issues, PRs, or discussions.

## Reporting a security issue

Please don't open a public issue for a vulnerability. Report it privately, as described in the [security policy](./SECURITY.md).

---

## Setting up

| Tool       | Version |
| ---------- | ------- |
| Node.js    | 22+     |
| Bun        | latest  |
| TypeScript | 7.x     |

```bash
bun install
```

## Scripts

| Script                    | What it does                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `bun run full-validation` | `typecheck` + `lint` + `format:check` + `test` — the gate to run before opening a PR.             |
| `bun run build`           | `clean` + `tsc -p tsconfig.build.json` — compiles `src/` into `dist/`.                            |
| `bun run test`            | `vitest run` — runs every `src/**/*.spec.ts` once.                                                |
| `bun run test:cov`        | The same, with a coverage report. `test:watch` runs in watch mode.                                |
| `bun run typecheck`       | `tsc --noEmit` — type validation.                                                                 |
| `bun run lint`            | `oxlint --type-aware src/` (`lint:fix` applies the safe fixes).                                   |
| `bun run format:check`    | Prettier in check mode over `src/**/*.ts` (`format` writes).                                      |
| `bun run format:docs`     | Prettier over the root `*.md` files — run it after editing the docs (`format:docs:check` checks). |

## Tests

The tests are unit tests, written with [Vitest](https://vitest.dev/) as `src/**/*.spec.ts` files next to the code they cover. They need no database: they exercise the module, `VSRepositoryBase` and `@Transactional` with in-memory adapters, plus a `Prisma7Adapter` (from the `@vsrepo/prisma7-adapter` dev dependency) for the static `execInTransaction` path.

When you fix a bug or add behavior, add a test for it — in particular for transaction propagation (`REQUIRED`, `REQUIRES_NEW`, `NESTED`, ...), which is the easiest thing to break without noticing.

## Repository layout

```text
src/
  index.ts                     # public entry point
  vsrepository.module.ts       # VSRepositoryModule: forRoot, forRootAsync, forFeature
  vsrepository-base.ts         # VSRepositoryBase
  transactional.decorator.ts   # @Transactional
  transaction-manager.ts       # VSRepoTransactionManager and the AsyncLocalStorage scope
  vsrepo-propagation.enum.ts   # transaction propagation modes
  types.ts, constants.ts, utils.ts
  *.spec.ts                    # Vitest — unit tests live next to the code they cover
```

`src/index.ts` is the only public surface: anything not re-exported from it is internal.

## Conventions

- **Formatting** — Prettier (see [.prettierrc](./.prettierrc)).
- **Lint** — oxlint (see [.oxlintrc.json](./.oxlintrc.json)).
- **Decorators** — the project uses `experimentalDecorators` (see [tsconfig.json](./tsconfig.json)), like NestJS itself.
- **Commits** — [Conventional Commits](https://www.conventionalcommits.org/), with the description written in Portuguese: `feat:`, `fix(scope):`, `docs:`, `test:`, `build:`, `ci:`, `style:`, `chore:`, and `version: X.Y.Z` for the release bump.
- **Docs** — the README and the CHANGELOG exist in English and Portuguese, and a change to one is a change to both.

## CI

`.github/workflows/ci.yml` runs on every push and pull request to `main`, with `concurrency` cancelling any in-flight run for the same ref.

| Job     | Runs                                                 | Depends on     |
| ------- | ---------------------------------------------------- | -------------- |
| `lint`  | Typecheck, `bun run lint` and `bun run format:check` | —              |
| `test`  | Unit tests on Node 22, 24 and 26                     | —              |
| `build` | `bun run build`, then uploads `dist/` as an artifact | `lint`, `test` |
