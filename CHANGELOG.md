# Changelog

All notable changes to this project will be documented in this file.

(Português) Todas as mudanças notáveis neste projeto serão documentadas neste arquivo.

---

## [0.2.2] - 2027-01-01

### Changed

- `vsrepo` peer dependency updated to `^3.0.0-dev.17`
- **Breaking:** `@Transactional()` now only accepts `async` methods, and throws when the class is loaded otherwise. Before, generators and methods that return an `Observable` ran outside of the transaction, **without a rollback**. Add `async` to the methods that return a promise, and put `@Transactional()` below the decorators that replace the method with a regular function
- A repository that extends `VSRepositoryBase()` with a constructor whose first parameter is another dependency now fails on creation with a clear error. Before, that parameter received the adapter, and the error only appeared when it was used. Move the adapter to the first position or use `@Inject()` in the parameter
- A repository of `VSRepositoryBase({ contextName })` now fails on creation when the adapter it receives is of another context. Before, with the unnamed adapter, it silently used the database of the other context
- `forRoot()`/`forRootAsync()` reset the context when the module initializes, in `VSRepository` and in the adapter (with its optional static `resetContext()`), and always set the config of the adapter. What was set by hand before it, with the static `setGlobalConfig()` of the adapter, is replaced even without `adapterConfig`
- When the context isn't initialized, a `@Transactional()` method now rejects its promise instead of throwing synchronously, so `.catch()` also gets the error
- `VSRepoTransactionManager` implements `onApplicationShutdown` instead of `onModuleDestroy`
- `@Transactional()` now injects the manager of its context in the class, as an optional property. With request-scoped options in `forRootAsync()`, the classes that use it become request-scoped, as the ones that inject the repositories of the context already are

### Fixed

- `REQUIRES_NEW` and `NOT_SUPPORTED` are now independent inside `repository.transaction()` with an adapter that implements `detachDbClient()`, such as the MikroORM one. Before, they took part in its transaction, and **what they wrote was lost** if it was rolled back
- `@Transactional()` no longer uses the database of another manager of the same context. Before, with one db client per request or with several applications in the same process, it used the last manager created and could **write to the wrong database**, and a repository could join a transaction of another application
- A lazy subclass of `VSRepositoryBase()` that calls `resolveDynamicMethods()` in its constructor no longer has the methods resolved again on `onModuleInit`, nor logs the misleading `WARN`
- `@Transactional()` no longer fails with "VSRepositoryModule is not initialized" in the requests that are still in progress during `app.close()`
- `repository.transaction(fn, { db: null })` now joins the active transaction, as it does without `db`, instead of opening another one
- `@Transactional()` applied to a class or to a property now throws the error that explains it can only be applied to methods, instead of a `TypeError`
- A second application in the same process, such as in tests, no longer inherits the `adapterConfig` and the registered entities of the previous one, nor fails with "already registered"
- With `moduleIdGeneratorAlgorithm: "deep-hash"`, `forFeature()` modules with the same name (or without one) and different configs are no longer taken as the same module

### Documentation

- Documented in the README (EN and pt-BR) how to use `lazyDynamicMethods` when Nest doesn't call `onModuleInit`, such as in request-scoped repositories
- Documented how to run outside of the active transaction in MikroORM with an explicit `db`, and that `emitDecoratorMetadata` is required to inject by type
- Added warnings about running `NESTED` methods in parallel and about using more than one MikroORM instance
- Fixed the example of the unnamed adapter with `provideRepository`, which was missing the `pkName`

## [0.2.2] - 2027-01-01 (Português)

### Alterado

- A peer dependency `vsrepo` foi atualizada para a `^3.0.0-dev.17`
- **Breaking:** O `@Transactional()` agora só aceita métodos `async` e, caso contrário, lança um erro quando a classe é carregada. Antes, generators e métodos que retornam um `Observable` executavam fora da transação, **sem rollback**. Adicione `async` aos métodos que retornam uma promise e coloque o `@Transactional()` abaixo dos decorators que trocam o método por uma função comum
- Um repository que estende o `VSRepositoryBase()` com um construtor cujo primeiro parâmetro é outra dependência agora falha ao ser criado, com um erro claro. Antes, esse parâmetro recebia o adapter, e o erro só aparecia quando ele era usado. Mova o adapter para a primeira posição ou use `@Inject()` no parâmetro
- Um repository do `VSRepositoryBase({ contextName })` agora falha ao ser criado quando o adapter que ele recebe é de outro contexto. Antes, com o adapter sem nome, ele usava em silêncio o banco do outro contexto
- O `forRoot()`/`forRootAsync()` redefine o contexto quando o módulo inicializa, no `VSRepository` e no adapter (com o `resetContext()` estático opcional dele), e sempre define a config do adapter. O que foi definido à mão antes dele, com o `setGlobalConfig()` estático do adapter, é substituído mesmo sem `adapterConfig`
- Quando o contexto não foi inicializado, um método `@Transactional()` agora rejeita a promise em vez de lançar o erro de forma síncrona, então o `.catch()` também o recebe
- O `VSRepoTransactionManager` implementa `onApplicationShutdown` em vez de `onModuleDestroy`
- O `@Transactional()` agora injeta o manager do contexto dele na classe, como uma propriedade opcional. Com opções por requisição no `forRootAsync()`, as classes que o usam passam a ter escopo de request, como as que injetam os repositories do contexto já têm

### Corrigido

- O `REQUIRES_NEW` e o `NOT_SUPPORTED` agora são independentes dentro do `repository.transaction()` com um adapter que implementa o `detachDbClient()`, como o do MikroORM. Antes, eles participavam da transação dele, e **o que gravavam era perdido** se ela sofresse rollback
- O `@Transactional()` não usa mais o banco de outro manager do mesmo contexto. Antes, com um db client por requisição ou com várias aplicações no mesmo processo, ele usava o último manager criado e podia **gravar no banco errado**, e um repository podia entrar em uma transação de outra aplicação
- Uma subclasse lazy de `VSRepositoryBase()` que chama `resolveDynamicMethods()` no construtor não tem mais os métodos resolvidos de novo no `onModuleInit`, nem loga o `WARN` enganoso
- O `@Transactional()` não falha mais com "VSRepositoryModule is not initialized" nas requisições ainda em andamento durante o `app.close()`
- O `repository.transaction(fn, { db: null })` agora entra na transação ativa, como já faz sem `db`, em vez de abrir outra
- O `@Transactional()` aplicado em uma classe ou propriedade agora lança o erro que explica que ele só pode ser aplicado em métodos, em vez de um `TypeError`
- Uma segunda aplicação no mesmo processo, como em testes, não herda mais o `adapterConfig` e as entidades registradas da anterior, nem falha com "already registered"
- Com `moduleIdGeneratorAlgorithm: "deep-hash"`, módulos do `forFeature()` com o mesmo nome (ou sem nome) e configs diferentes não são mais tratados como o mesmo módulo

### Documentação

- Documentado no README (EN e pt-BR) como usar o `lazyDynamicMethods` quando o Nest não chama o `onModuleInit`, como em repositories com escopo de request
- Documentado como executar fora da transação ativa no MikroORM com um `db` explícito, e que o `emitDecoratorMetadata` é necessário para injetar pelo tipo
- Adicionados avisos sobre executar métodos `NESTED` em paralelo e sobre usar mais de uma instância do MikroORM
- Corrigido o exemplo do adapter sem nome com `provideRepository`, em que faltava o `pkName`

## [0.2.1] - 2026-12-26

### Changed

- `vsrepo` peer dependency updated to `^3.0.0-dev.14`

## [0.2.1] - 2026-12-26 (Português)

### Alterado

- A peer dependency `vsrepo` foi atualizada para a `^3.0.0-dev.14`

## [0.2.0] - 2026-12-24

### Added

- **Isolated contexts.** The config of a `forRoot()`/`forRootAsync()` now only applies to its own context, both in the repositories and in the adapters, and `forFeature()` passes the `contextName` to the adapter. A class that extends `VSRepository` directly belongs to the context of its adapter, with nothing to configure
- `softDelete` in the `provideRepository` object of `forFeature()`: enables soft delete in the provided repository, as `@EnableSoftDelete` does on a class. Pass the name of the field, or `true` to use the `softDeleteField` of the context
- `ProvidedRepositoryConfig<E, PK>` type: the config object of `provideRepository`

### Changed

- **Breaking:** the constructor of `VSRepositoryBase()` only receives the adapter
- **Breaking:** the repository of `provideRepository`/`provideRepositories` represents its entity in the context. If the entity also has a repository class of its own, the application fails to start: use `provideRepository: false`, or `{ registerEntity: false }`, in its `forFeature()`
- **Breaking:** requires a `vsrepo` and an adapter with support for contexts and `getEntityReference()`
- `vsrepo` peer dependency updated to `^3.0.0-dev.13`

### Removed

- **Breaking:** `lazyConfig`, `InjectVSRepoConfig()` and `getVSRepoConfigToken()`. They existed to keep contexts from overriding each other, which no longer happens

### Migration

- Remove `lazyConfig` from `forRoot()`/`forRootAsync()`
- In subclasses of `VSRepositoryBase()` with their own constructor, remove the `@InjectVSRepoConfig()` parameter and replace `super(adapter, config)` with `super(adapter)`
- In classes that extend `VSRepository`, remove the `@InjectVSRepoConfig()` parameter and replace `super({ ...config, adapter })` with `super({ adapter })`

### Documentation

- Documented soft delete in loaded relations and isolated contexts in the README (EN and pt-BR)

## [0.2.0] - 2026-12-24 (Português)

### Adicionado

- **Contextos isolados.** A config de um `forRoot()`/`forRootAsync()` agora só vale para o próprio contexto, tanto nos repositories quanto nos adapters, e o `forFeature()` passa o `contextName` ao adapter. Uma classe que estende o `VSRepository` diretamente pertence ao contexto do adapter dela, sem nada para configurar
- `softDelete` no objeto do `provideRepository` do `forFeature()`: habilita o soft delete no repository fornecido, como o `@EnableSoftDelete` faz em uma classe. Passe o nome do campo, ou `true` para usar o `softDeleteField` do contexto
- Tipo `ProvidedRepositoryConfig<E, PK>`: o objeto de config do `provideRepository`

### Alterado

- **Breaking:** o construtor do `VSRepositoryBase()` só recebe o adapter
- **Breaking:** o repository do `provideRepository`/`provideRepositories` representa a entidade dele no contexto. Se a entidade também tem uma classe de repository própria, a aplicação falha ao iniciar: use `provideRepository: false`, ou `{ registerEntity: false }`, no `forFeature()` dela
- **Breaking:** exige um `vsrepo` e um adapter com suporte a contextos e ao `getEntityReference()`
- A peer dependency `vsrepo` foi atualizada para a `^3.0.0-dev.13`

### Removido

- **Breaking:** `lazyConfig`, `InjectVSRepoConfig()` e `getVSRepoConfigToken()`. Eles existiam para um contexto não sobrescrever o outro, o que não acontece mais

### Migração

- Remova o `lazyConfig` do `forRoot()`/`forRootAsync()`
- Nas subclasses do `VSRepositoryBase()` com construtor próprio, remova o parâmetro `@InjectVSRepoConfig()` e troque `super(adapter, config)` por `super(adapter)`
- Nas classes que estendem o `VSRepository`, remova o parâmetro `@InjectVSRepoConfig()` e troque `super({ ...config, adapter })` por `super({ adapter })`

### Documentação

- Documentados o soft delete nas relações carregadas e os contextos isolados no README (EN e pt-BR)

## [0.1.4] - 2026-12-22

### Added

- `provideRepository` option in `forFeature()`: also provides a `VSRepository` that uses the adapter of the feature, so a repository with no code of its own needs no class. `true` uses the `VSRepository` config of the context, a `VSRepoConfig` object is merged over it (its `mergeConfig` too, as in `VSRepositoryBase`), and `false` doesn't register the repository at all
- `provideRepositories` option in `forRoot()`/`forRootAsync()`: turns `provideRepository` on for every `forFeature()` of the context, which can override it. When a `forFeature()` doesn't set `provideRepository` and `provideRepositories` is off, the repository token is registered but resolves to `null` (with `provideRepository: false` it isn't registered at all)
- `@InjectVSRepository(entityName?, contextName?)` decorator and `getVSRepositoryToken(entityName?, contextName?)` token function, to inject that repository. The repository of the unnamed adapter can also be injected by type, as `VSRepository<Entity, PK>`
- `PK` generic in `forFeature<A, PK>()` and `VSRepositoryModuleFeatureOptions<A, PK>`, which types the `pkName` of the `provideRepository` object (`Primitive` when omitted)
- `AdapterEntity<A>` type: the entity of an adapter type, e.g. `AdapterEntity<Prisma7Adapter<User>>` is `User` (`any` when the adapter type doesn't carry its entity)

### Fixed

- `VSRepositoryBase`: a `mergeConfig` in its options replaced the whole `mergeConfig` of the context. It is now merged over it, so only the properties it sets are overridden, as in `VSRepository`
- `REQUIRES_NEW` and `NOT_SUPPORTED` with ORMs whose db client resolves to the transaction of the async context, like MikroORM: `REQUIRES_NEW` ran as a save point of the active transaction (so it was rolled back with it and saw its uncommitted writes), and `NOT_SUPPORTED` kept running inside it. The manager now uses the client returned by the adapter class's optional static `detachDbClient()` (from `vsrepo`, implemented by `@vsrepo/mikro-orm-adapter`) to open independent transactions and to run outside of the active one. A `NOT_SUPPORTED` method gets one detached client, shared by every call it makes, and a `@Transactional` method or `repository.transaction()` called from it opens a new transaction from a detached client too. Outside of any scope, and with adapters that don't implement the hook (like Prisma's), the db client of the context is used as before

### Documentation

- Documented `provideRepository`, `provideRepositories` and `@InjectVSRepository()` in the README (EN and pt-BR)
- Documented how `REQUIRES_NEW` and `NOT_SUPPORTED` work with ORMs that have an implicit transaction context (`detachDbClient()`), and that they need a database with more than one connection, in the README (EN and pt-BR)

### Changed

- `vsrepo` peer dependency updated to `^3.0.0-dev.12`

## [0.1.4] - 2026-12-22 (Português)

### Adicionado

- Option `provideRepository` no `forFeature()`: também fornece um `VSRepository` que usa o adapter da feature, então um repository sem código próprio não precisa de classe. `true` usa a config de `VSRepository` do contexto, um objeto `VSRepoConfig` é mesclado por cima dela (o `mergeConfig` dele também, como no `VSRepositoryBase`), e `false` nem registra o repository
- Option `provideRepositories` no `forRoot()`/`forRootAsync()`: liga o `provideRepository` para todos os `forFeature()` do contexto, que podem sobrescrevê-la. Quando um `forFeature()` não define `provideRepository` e o `provideRepositories` está desligado, o token do repository é registrado, mas resolve para `null` (com `provideRepository: false` ele nem é registrado)
- Decorator `@InjectVSRepository(entityName?, contextName?)` e função de token `getVSRepositoryToken(entityName?, contextName?)`, para injetar esse repository. O repository do adapter sem nome também pode ser injetado pelo tipo, como `VSRepository<Entity, PK>`
- Generic `PK` no `forFeature<A, PK>()` e no `VSRepositoryModuleFeatureOptions<A, PK>`, que tipa o `pkName` do objeto do `provideRepository` (`Primitive` quando omitida)
- Tipo `AdapterEntity<A>`: a entidade de um tipo de adapter, por exemplo `AdapterEntity<Prisma7Adapter<User>>` é `User` (`any` quando o tipo do adapter não carrega a entidade)

### Corrigido

- `VSRepositoryBase`: um `mergeConfig` nas opções substituía o `mergeConfig` inteiro do contexto. Agora ele é mesclado por cima, então só as propriedades que ele define são sobrescritas, como no `VSRepository`
- `REQUIRES_NEW` e `NOT_SUPPORTED` com ORMs cujo db client resolve para a transação do contexto assíncrono, como o MikroORM: o `REQUIRES_NEW` rodava como save point da transação ativa (então sofria rollback junto com ela e enxergava o que ela ainda não tinha commitado), e o `NOT_SUPPORTED` continuava rodando dentro dela. O manager agora usa o client devolvido pelo `detachDbClient()`, hook estático opcional da classe do adapter (do `vsrepo`, implementado pelo `@vsrepo/mikro-orm-adapter`), para abrir transações independentes e para rodar fora da transação ativa. Um método `NOT_SUPPORTED` recebe um client desanexado, compartilhado por todas as chamadas que ele faz, e um método `@Transactional` ou um `repository.transaction()` chamado a partir dele também abre uma transação nova a partir de um client desanexado. Fora de qualquer escopo, e com adapters que não implementam o hook (como o do Prisma), o db client do contexto é usado como antes

### Documentação

- Documentados o `provideRepository`, o `provideRepositories` e o `@InjectVSRepository()` no README (EN e pt-BR)
- Documentado como o `REQUIRES_NEW` e o `NOT_SUPPORTED` funcionam com ORMs que têm contexto de transação implícito (`detachDbClient()`), e que eles precisam de um banco com mais de uma conexão, no README (EN e pt-BR)

### Alterado

- A peer dependency `vsrepo` foi atualizada para a `^3.0.0-dev.12`

---

## [0.1.3] - 2026-12-20

### Added

- `OrmTypes` generic in `@Transactional<T>()`, `TransactionRunOptions<T>`, `TransactionalOptions<T>` and `VSRepoTransactionManager<T>`, which types the `adapterOptions` option. It is compile-time only; omitting it falls back to `VSRepoOrmTypes`, whose `adapterOptions` is `any`

### Documentation

- Documented the generic of `@Transactional()` and `VSRepoTransactionManager` in the README (EN and pt-BR)

### Changed

- Updated the `vsrepo` peer dependency to `^3.0.0-dev.11`

## [0.1.3] - 2026-12-20 (Português)

### Adicionado

- Generic `OrmTypes` no `@Transactional<T>()`, no `TransactionRunOptions<T>`, no `TransactionalOptions<T>` e no `VSRepoTransactionManager<T>`, que tipa a option `adapterOptions`. É só de compilação; omiti-la cai em `VSRepoOrmTypes`, cujo `adapterOptions` é `any`

### Documentação

- Documentada a generic do `@Transactional()` e do `VSRepoTransactionManager` no README (EN e pt-BR)

### Alterado

- Atualizada a peer dependency `vsrepo` para `^3.0.0-dev.11`

---

## [0.1.2] - 2026-12-07

### Added

- `propagation` option for `@Transactional()` and `VSRepoTransactionManager.run()`, with the new `VSRepoPropagation` enum (`REQUIRED`, `REQUIRES_NEW`, `NESTED`, `SUPPORTS`, `MANDATORY`, `NEVER`, `NOT_SUPPORTED`, the same names and meanings as MikroORM's), also accepted as a string. The default is `NESTED`, as in MikroORM, which opens a nested transaction (save point) by passing the active transaction as `db` to the adapter's static `execInTransaction()`, so the adapter must open a nested transaction when it receives a transaction there
- `defaultPropagation` option in `forRoot()`/`forRootAsync()`: the propagation of the `@Transactional()` and `manager.run()` calls of the context that don't pass their own (`NESTED` when omitted). Use `REQUIRED` with an adapter that can't open save points. It is not part of the `VSRepoGlobalConfig` given to `VSRepository`, and an unknown value fails when the module initializes. `VSRepoTransactionManager` takes it as its fourth constructor argument
- `TransactionRunOptions` type: the options of `VSRepoTransactionManager.run()` (`VSRepoTransactionOptions` without `db`, plus `propagation`). `TransactionalOptions` now extends it

### Changed

- **BREAKING:** a `@Transactional()` method called inside another one now opens a save point (`NESTED`, the new default) instead of joining the active transaction. Set `defaultPropagation: VSRepoPropagation.REQUIRED` in `forRoot()`/`forRootAsync()` to keep the previous behavior, or `propagation: VSRepoPropagation.REQUIRED` in a single method
- `repository.transaction(fn, { db })` called inside a `@Transactional` scope no longer joins the active transaction: the call goes to the adapter, which opens the transaction on that `db` (a nested one when it is the active transaction). Without `db` it still joins
- `run()` only requires the adapter's `execInTransaction()` when it has to open a transaction, so `SUPPORTS`, `MANDATORY`, `NEVER`, `NOT_SUPPORTED` and joining an active transaction work with any adapter

### Documentation

- Documented the propagation, nested transactions with `repository.transaction()` and the updated `execInTransaction(db, fn, options)` contract in the README (EN and pt-BR), and added unit tests for every propagation

## [0.1.2] - 2026-12-07 (Português)

### Adicionado

- Option `propagation` no `@Transactional()` e no `VSRepoTransactionManager.run()`, com o novo enum `VSRepoPropagation` (`REQUIRED`, `REQUIRES_NEW`, `NESTED`, `SUPPORTS`, `MANDATORY`, `NEVER`, `NOT_SUPPORTED`, os mesmos nomes e significados do MikroORM), aceita também como string. O padrão é `NESTED`, como no MikroORM, que abre uma transação aninhada (save point) passando a transação ativa como `db` ao `execInTransaction()` estático do adapter, então o adapter precisa abrir uma transação aninhada quando recebe uma transação ali
- Option `defaultPropagation` no `forRoot()`/`forRootAsync()`: a propagation das chamadas de `@Transactional()` e `manager.run()` do contexto que não passam a própria (`NESTED` quando omitida). Use `REQUIRED` com um adapter que não abre save points. Ela não faz parte do `VSRepoGlobalConfig` repassado ao `VSRepository`, e um valor desconhecido falha quando o módulo inicializa. O `VSRepoTransactionManager` a recebe como quarto argumento do construtor
- Tipo `TransactionRunOptions`: as options do `VSRepoTransactionManager.run()` (`VSRepoTransactionOptions` sem o `db`, mais `propagation`). O `TransactionalOptions` agora o estende

### Alterado

- **BREAKING:** um método `@Transactional()` chamado dentro de outro agora abre um save point (`NESTED`, o novo padrão) em vez de participar da transação ativa. Defina `defaultPropagation: VSRepoPropagation.REQUIRED` no `forRoot()`/`forRootAsync()` para manter o comportamento anterior, ou `propagation: VSRepoPropagation.REQUIRED` em um único método
- O `repository.transaction(fn, { db })` chamado dentro de um escopo `@Transactional` não participa mais da transação ativa: a chamada vai ao adapter, que abre a transação nesse `db` (uma aninhada quando ele é a transação ativa). Sem `db`, continua participando
- O `run()` só exige o `execInTransaction()` do adapter quando precisa abrir uma transação, então `SUPPORTS`, `MANDATORY`, `NEVER`, `NOT_SUPPORTED` e participar de uma transação ativa funcionam com qualquer adapter

### Documentação

- Documentadas a propagation, as transações aninhadas com `repository.transaction()` e o contrato atualizado do `execInTransaction(db, fn, options)` no README (EN e pt-BR), e adicionados testes unitários para cada propagation

---

## [0.1.1] - 2026-11-29

### Changed

- Updated the `vsrepo` peer dependency to `^3.0.0-dev.8`
- Reordered the `forFeature` overloads for named and unnamed adapters

## [0.1.1] - 2026-11-29 (Português)

### Alterado

- Atualizada a peer dependency `vsrepo` para `^3.0.0-dev.8`
- Reordenadas as sobrecargas de `forFeature` para adapters nomeados e sem nome

---

## [0.1.0] - 2026-11-20

First release of `@vsrepo/nestjs`, the NestJS module for [VSRepository v3](https://github.com/VSRepository/VSRepository).

### Added

- **`VSRepositoryModule`** with `forRoot`, `forRootAsync` (`useFactory`, `useClass` and `useExisting`) and `forFeature`. `forRoot`/`forRootAsync` register a context (its db client and adapter class) as a global module, and `forFeature` provides the adapter of each entity, either named (`forFeature(entityName, config)`, injected with `@InjectAdapter(entityName)`) or as the single unnamed adapter of the module (`forFeature(config)`, injected with `@InjectAdapter()` or `VSRepoAdapter`)
- **Multiple contexts.** Every entry point accepts a `contextName`, so several databases can live in the same application. The default context has no name
- **`lazyConfig`.** By default the module applies its config through the static `VSRepository.setGlobalConfig()` and the adapter's `setGlobalConfig()`. With `lazyConfig: true` nothing static is touched, so contexts don't override each other: the `VSRepository` config is injected with `@InjectVSRepoConfig()` and `adapterConfig` is merged into each adapter created by `forFeature`
- **`VSRepositoryBase`**, a base class for repositories that injects the adapter and the `VSRepository` config of the context, merges the options passed to it over the module config, never lets the options replace the injected adapter, and resolves the dynamic and query methods on `onModuleInit` when `lazyDynamicMethods` is on
- **`@Transactional`** and **`VSRepoTransactionManager`**. Repositories of a context share the transaction opened by a `@Transactional` method, without passing `{ db: tx }`, and keep working with `select`, `relations` and the other options. A nested `@Transactional` method joins the active transaction, `repository.transaction()` joins it too, and an explicit `db` still wins. Transactions are tracked per async flow (`AsyncLocalStorage`), and each context has its own manager, injectable by type in the default context (or `@InjectTransactionManager(ctx)` for any context). The transaction is opened with the static `execInTransaction()` of the adapter class, straight from the context's db client (no adapter instance or `forFeature` needed), and `@Transactional` throws an error explaining it when the adapter doesn't implement that hook
- **Injection helpers:** `InjectAdapter`, `InjectDbClient`, `InjectVSRepoConfig` and `InjectTransactionManager`, with the matching token functions (`getAdapterToken`, `getAdapterClassToken`, `getVSRepoModuleOptionsToken`, `getDbClientToken`, `getVSRepoConfigToken` and `getTransactionManagerToken`)
- **Typed options.** `dbClient` and `adapterConfig` are typed from the adapter class given to the module
- JSDoc (`@publicApi`) on the whole public API, README (EN and pt-BR) and unit tests for `@Transactional` and `VSRepositoryBase`

---

## [0.1.0] - 2026-11-20 (Português)

Primeira release do `@vsrepo/nestjs`, o módulo NestJS do [VSRepository v3](https://github.com/VSRepository/VSRepository).

### Adicionado

- **`VSRepositoryModule`** com `forRoot`, `forRootAsync` (`useFactory`, `useClass` e `useExisting`) e `forFeature`. O `forRoot`/`forRootAsync` registram um contexto (o db client e a classe do adapter) como um módulo global, e o `forFeature` fornece o adapter de cada entidade, nomeado (`forFeature(entityName, config)`, injetado com `@InjectAdapter(entityName)`) ou como o único adapter sem nome do módulo (`forFeature(config)`, injetado com `@InjectAdapter()` ou `VSRepoAdapter`)
- **Múltiplos contextos.** Todo ponto de entrada aceita um `contextName`, então vários bancos podem conviver na mesma aplicação. O contexto padrão não tem nome
- **`lazyConfig`.** Por padrão o módulo aplica a config pelo `VSRepository.setGlobalConfig()` estático e pelo `setGlobalConfig()` do adapter. Com `lazyConfig: true` nada estático é tocado, então os contextos não se sobrescrevem: a config do `VSRepository` é injetada com `@InjectVSRepoConfig()` e o `adapterConfig` é mesclado em cada adapter criado pelo `forFeature`
- **`VSRepositoryBase`**, uma classe base para repositories que injeta o adapter e a config do `VSRepository` do contexto, mescla as opções recebidas por cima da config do módulo, nunca deixa as opções substituírem o adapter injetado e resolve os dynamic e query methods no `onModuleInit` quando o `lazyDynamicMethods` está ligado
- **`@Transactional`** e **`VSRepoTransactionManager`**. Os repositories de um contexto compartilham a transação aberta por um método `@Transactional`, sem passar `{ db: tx }`, e continuam funcionando com `select`, `relations` e as demais opções. Um método `@Transactional` aninhado participa da transação ativa, o `repository.transaction()` também participa, e um `db` explícito continua tendo prioridade. As transações são rastreadas por fluxo assíncrono (`AsyncLocalStorage`), e cada contexto tem o seu manager, injetável pelo tipo no contexto padrão (ou `@InjectTransactionManager(ctx)` em qualquer contexto). A transação é aberta com o `execInTransaction()` estático da classe do adapter, direto a partir do db client do contexto (sem precisar de uma instância de adapter nem de um `forFeature`), e o `@Transactional` lança um erro explicando isso quando o adapter não implementa esse hook
- **Helpers de injeção:** `InjectAdapter`, `InjectDbClient`, `InjectVSRepoConfig` e `InjectTransactionManager`, com as funções de token correspondentes (`getAdapterToken`, `getAdapterClassToken`, `getVSRepoModuleOptionsToken`, `getDbClientToken`, `getVSRepoConfigToken` e `getTransactionManagerToken`)
- **Opções tipadas.** O `dbClient` e o `adapterConfig` são tipados a partir da classe do adapter passada ao módulo
- JSDoc (`@publicApi`) em toda a API pública, README (EN e pt-BR) e testes unitários do `@Transactional` e do `VSRepositoryBase`

---
