# Contribuindo com o VSRepositoryNestJS

🇧🇷 Português | [🇺🇸 English](./CONTRIBUTING.md)

Contribuições são muito bem-vindas — bug reports, features e documentação. Este repositório é o **módulo NestJS** (`@vsrepo/nestjs`) para o [VSRepository](https://github.com/VSRepository/VSRepository); saber onde a sua mudança pertence é o caminho mais rápido para ela ser aceita.

## Escopo: este módulo vs. o core e os adapters

| Sua mudança pertence a…                                                                                                                               | Quando                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **este repositório (`@vsrepo/nestjs`)**                                                                                                               | Qualquer coisa da integração com o NestJS: `VSRepositoryModule` (`forRoot`, `forRootAsync`, `forFeature`), `VSRepositoryBase`, múltiplos contextos, `lazyConfig`, `@Transactional`, `VSRepoTransactionManager` e os helpers de injeção. |
| **[core (`vsrepo`)](https://github.com/VSRepository/VSRepository)**                                                                                   | A classe do repository, os decorators `@DynamicMethod`/`@QueryMethod`, o motor de parsing de nomes, os query builders, soft-delete, logging e o próprio contrato `VSRepoAdapter`.                                                       |
| **um adapter** — [Prisma 7](https://github.com/VSRepository/VSRepoPrisma7Adapter), [Mikro ORM](https://github.com/VSRepository/VSRepoMikroOrmAdapter) | Qualquer coisa específica de um ORM: como uma query é traduzida, como uma transação é aberta, como os erros são mapeados.                                                                                                               |

Este módulo é agnóstico de ORM: funciona com qualquer `VSRepoAdapter`. Se um problema só aparece com um adapter, ele provavelmente pertence a esse adapter. Na dúvida, abra uma issue aqui e a gente resolve.

## Reportando um bug

Abra uma **Issue** usando o [formulário de bug report](https://github.com/VSRepository/VSRepositoryNestJS/issues/new?template=bug_report.yml), que pede:

1. Versões do `@vsrepo/nestjs`, do `vsrepo`, do NestJS, do adapter que você usa e do Node.js.
2. O que você esperava e o que aconteceu.
3. Uma reprodução mínima: a configuração do módulo, o repository ou service e a chamada que se comporta mal.
4. O erro completo, incluindo a stack.

## Pedindo uma feature

Abra uma **Issue** com o [formulário de feature request](https://github.com/VSRepository/VSRepositoryNestJS/issues/new?template=feature_request.yml), descrevendo o caso de uso. Confira antes o [escopo](#escopo-este-módulo-vs-o-core-e-os-adapters).

## Enviando um pull request

1. Faça um **fork** do projeto e clone o seu fork.
2. **Crie uma branch** a partir da `main`, com o nome da mudança.
3. **Faça a mudança.** Mantenha o histórico de commits legível — [Conventional Commits](https://www.conventionalcommits.org/), com a descrição escrita em português, como o resto do histórico.
4. **Rode o gate local**: `bun run full-validation` (typecheck + lint + format:check + testes).
5. Faça o **push** da branch e abra um **Pull Request** para a `main`.

Uma boa descrição de PR responde:

- **O que** mudou e **por quê** — o problema, não só o diff.
- **Como** você verificou — quais testes foram adicionados e o que você rodou.
- **Se quebra alguma coisa** — uma option renomeada, um default alterado (como o `defaultPropagation`), uma validação que agora lança erro onde antes não lançava.
- **Os dois idiomas** — se você mexeu no README, as versões em inglês e em português mudam juntas, no mesmo PR.
- **Uma entrada no `CHANGELOG.md`**, se a mudança é visível para quem usa (seções em inglês e em português). Mudanças só de documentação e internas não precisam.

## Revisão

Todo PR roda a suíte completa de CI antes de poder ser mergeado, e todo PR recebe uma revisão.

## Código de conduta

Seja respeitoso e assuma boa-fé. Revisões são sobre o código, não sobre quem o escreveu. Assédio ou ataques pessoais de qualquer tipo não são tolerados em issues, PRs ou discussões.

## Reportando um problema de segurança

Por favor, não abra uma issue pública para uma vulnerabilidade. Reporte em privado, como descrito na [política de segurança](./SECURITY.pt-BR.md).

---

## Configurando o ambiente

| Ferramenta | Versão |
| ---------- | ------ |
| Node.js    | 22+    |
| Bun        | latest |
| TypeScript | 7.x    |

```bash
bun install
```

## Scripts

| Script                    | O que faz                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| `bun run full-validation` | `typecheck` + `lint` + `format:check` + `test` — o gate a rodar antes de abrir um PR.                  |
| `bun run build`           | `clean` + `tsc -p tsconfig.build.json` — compila `src/` em `dist/`.                                    |
| `bun run test`            | `vitest run` — roda todo `src/**/*.spec.ts` uma vez.                                                   |
| `bun run test:cov`        | O mesmo, com relatório de cobertura. O `test:watch` roda em modo watch.                                |
| `bun run typecheck`       | `tsc --noEmit` — validação de tipos.                                                                   |
| `bun run lint`            | `oxlint --type-aware src/` (o `lint:fix` aplica as correções seguras).                                 |
| `bun run format:check`    | Prettier em modo de checagem sobre `src/**/*.ts` (o `format` escreve).                                 |
| `bun run format:docs`     | Prettier sobre os `*.md` da raiz — rode depois de editar a documentação (o `format:docs:check` checa). |

## Testes

Os testes são unitários, escritos com [Vitest](https://vitest.dev/) como arquivos `src/**/*.spec.ts` ao lado do código que cobrem. Não precisam de banco: exercitam o módulo, o `VSRepositoryBase` e o `@Transactional` com adapters em memória, além de um `Prisma7Adapter` (da dev dependency `@vsrepo/prisma7-adapter`) para o caminho do `execInTransaction` estático.

Ao corrigir um bug ou adicionar um comportamento, adicione um teste para ele — em especial para a propagação de transações (`REQUIRED`, `REQUIRES_NEW`, `NESTED`, ...), que é o que mais facilmente quebra sem ninguém notar.

## Estrutura do repositório

```text
src/
  index.ts                     # ponto de entrada público
  vsrepository.module.ts       # VSRepositoryModule: forRoot, forRootAsync, forFeature
  vsrepository-base.ts         # VSRepositoryBase
  transactional.decorator.ts   # @Transactional
  transaction-manager.ts       # VSRepoTransactionManager e o escopo do AsyncLocalStorage
  vsrepo-propagation.enum.ts   # modos de propagação de transação
  types.ts, constants.ts, utils.ts
  *.spec.ts                    # Vitest — testes unitários ficam ao lado do código que cobrem
```

O `src/index.ts` é a única superfície pública: tudo que não é re-exportado por ele é interno.

## Convenções

- **Formatação** — Prettier (veja o [.prettierrc](./.prettierrc)).
- **Lint** — oxlint (veja o [.oxlintrc.json](./.oxlintrc.json)).
- **Decorators** — o projeto usa `experimentalDecorators` (veja o [tsconfig.json](./tsconfig.json)), como o próprio NestJS.
- **Commits** — [Conventional Commits](https://www.conventionalcommits.org/), com a descrição escrita em português: `feat:`, `fix(scope):`, `docs:`, `test:`, `build:`, `ci:`, `style:`, `chore:`, e `version: X.Y.Z` para o bump de release.
- **Docs** — o README e o CHANGELOG existem em inglês e em português, e mudar um é mudar os dois.

## CI

O `.github/workflows/ci.yml` roda em todo push e pull request para a `main`, com `concurrency` cancelando qualquer execução em andamento para a mesma ref.

| Job     | Roda                                                 | Depende de     |
| ------- | ---------------------------------------------------- | -------------- |
| `lint`  | Typecheck, `bun run lint` e `bun run format:check`   | —              |
| `test`  | Testes unitários no Node 22, 24 e 26                 | —              |
| `build` | `bun run build`, depois sobe o `dist/` como artefato | `lint`, `test` |
