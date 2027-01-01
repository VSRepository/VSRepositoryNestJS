<div align="center">
  <img src="https://res.cloudinary.com/ddbfifdxd/image/upload/w_200,q_auto,f_auto/v1786386427/VS_logo_TextoAbaixo_yev4tq.png" alt="VSRepository Logo" width="200"/>

  <p style="margin-top: 12px;">
    <img src="https://img.shields.io/npm/v/@vsrepo/nestjs?style=flat-square" alt="npm version"/>
    <img src="https://img.shields.io/npm/l/@vsrepo/nestjs?style=flat-square" alt="npm license"/>
    <img src="https://img.shields.io/npm/dt/@vsrepo/nestjs?style=flat-square" alt="npm downloads"/>
    <img src="https://img.shields.io/badge/inspired%20by-Spring%20Data%20JPA-E6DB33F?style=flat-square" alt="inspired by Spring Data JPA"/>
  </p>
</div>

# VSRepositoryNestJS

🇧🇷 [Ler em português](./README.pt-BR.md)

> 🚧 **Early release.** `@vsrepo/nestjs` targets [VSRepository v3](https://github.com/VSRepository/VSRepository), which is still in development, so its API may change.

[NestJS](https://nestjs.com/) module for [VSRepository](https://github.com/VSRepository/VSRepository). It registers your database client and adapter once, hands each repository its adapter through dependency injection, supports several databases (contexts) in the same application, and adds a `@Transactional()` decorator so repositories share a transaction without passing `{ db: tx }` around.

It is ORM-agnostic, like VSRepository itself: it works with any `VSRepoAdapter`. The examples use [`@vsrepo/prisma7-adapter`](https://github.com/VSRepository/VSRepoPrisma7Adapter).

---

## Table of contents

- [Installation](#installation)
- [Basic usage](#basic-usage)
- [Coming from Spring Data JPA](#coming-from-spring-data-jpa)
- [Registering the module](#registering-the-module)
    - [`forRoot`](#forroot)
    - [`forRootAsync`](#forrootasync)
    - [`forFeature`](#forfeature)
- [Repositories](#repositories)
    - [`VSRepositoryBase`](#vsrepositorybase)
    - [Without `VSRepositoryBase`](#without-vsrepositorybase)
    - [Provided by `forFeature`](#provided-by-forfeature)
- [Multiple contexts](#multiple-contexts)
- [Global config](#global-config)
- [Soft delete in loaded relations](#soft-delete-in-loaded-relations)
- [Transactions](#transactions)
    - [`@Transactional`](#transactional)
    - [How it works](#how-it-works)
    - [Propagation](#propagation)
    - [Nesting and joining](#nesting-and-joining)
    - [Things to know](#things-to-know)
    - [`VSRepoTransactionManager`](#vsrepotransactionmanager)
- [Injection helpers](#injection-helpers)
- [Requirements](#requirements)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

---

## Installation

While VSRepository v3 is in development, install every VSRepository package with the `dev` dist-tag: the core, this module and the adapter for your ORM.

With Prisma 7:

```bash
npm install @vsrepo/nestjs@dev vsrepo@dev @vsrepo/prisma7-adapter@dev
```

With MikroORM:

```bash
npm install @vsrepo/nestjs@dev vsrepo@dev @vsrepo/mikro-orm-adapter@dev
```

## Basic usage

Register the context once, in the root module:

```typescript
import { Module } from "@nestjs/common";
import { VSRepositoryModule } from "@vsrepo/nestjs";
import { Prisma7Adapter } from "@vsrepo/prisma7-adapter";
import { prisma } from "./prisma";

@Module({
    imports: [VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: prisma }), UserModule],
})
export class AppModule {}
```

Provide the adapter of each entity in the module that owns it:

```typescript
@Module({
    imports: [
        VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
        }),
    ],
    providers: [UserRepository, UserService],
})
export class UserModule {}
```

Extend `VSRepositoryBase` to get the adapter and the config injected:

```typescript
import { Injectable } from "@nestjs/common";
import { DynamicMethod, type MethodOptions } from "vsrepo";
import { VSRepositoryBase } from "@vsrepo/nestjs";
import type { User } from "./generated/prisma/client";

@Injectable()
export class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {
    @DynamicMethod()
    declare findByEmail: (email: string, options?: MethodOptions<User>) => Promise<User[]>;
}
```

And use it like any other provider:

```typescript
@Injectable()
export class UserService {
    constructor(private readonly userRepository: UserRepository) {}

    findByEmail(email: string) {
        return this.userRepository.findByEmail(email, { relations: { posts: true } });
    }
}
```

## Coming from Spring Data JPA

Most concepts map one to one:

| Spring Data JPA                                              | `@vsrepo/nestjs`                                                                                            |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `DataSource` + `@EnableJpaRepositories`                      | `VSRepositoryModule.forRoot({ adapter, dbClient })`                                                         |
| `@Entity` mapping                                            | Your ORM's own schema (e.g. the Prisma schema), plus `forFeature({ entityName, config })`                   |
| `interface UserRepository extends JpaRepository<User, Long>` | `class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" })`                       |
| Derived queries (`findByEmailAndActive`)                     | `@DynamicMethod() declare findByEmailAndActive: ...`                                                        |
| `@Query(nativeQuery = true)` + `@Modifying`                  | `@QueryMethod("...", { modifying: true })` (raw SQL with `?1`, `?2` placeholders; there is no JPQL)         |
| `save`, `findById`, `findAll`, `deleteById`                  | `save`, `get`, `find`, `remove` (see the [VSRepository docs](https://github.com/VSRepository/VSRepository)) |
| Several `DataSource`s                                        | Several `forRoot` calls with a `contextName`                                                                |
| `@Transactional`                                             | `@Transactional()`                                                                                          |
| `Propagation.*`                                              | `VSRepoPropagation.*`, same names and meanings                                                              |
| `TransactionTemplate.execute()`                              | `VSRepoTransactionManager.run()`                                                                            |

The differences that matter:

- **Repositories are not discovered.** There is no classpath scanning: each repository is a class listed in `providers`, and each entity gets a `forFeature` in its module.
- **Repositories are classes, not interfaces.** Derived queries are `declare` fields with `@DynamicMethod()`, so their signatures are typed by you, and you can add regular methods next to them.
- **The default propagation is `NESTED`, not `REQUIRED`.** A `@Transactional` method called inside another one opens a save point by default. Set `defaultPropagation: VSRepoPropagation.REQUIRED` in `forRoot` to get Spring's behavior (see [Changing the default](#changing-the-default)).
- **Any error rolls back.** There is no checked/unchecked distinction and no `rollbackFor`/`noRollbackFor`: if the method throws, the transaction rolls back.
- **Self-invocation works.** `@Transactional()` wraps the method itself instead of going through a proxy, so `this.otherMethod()` honors the decorator of `otherMethod`.
- **The persistence context comes from the ORM.** VSRepository itself doesn't track the entities it returns, so with an ORM like Prisma, load relations explicitly with `relations` and write changes with `save`/`patch`/`update`. If you want what JPA's `EntityManager` gives you (identity map, Unit of Work, dirty checking, lazy `Reference`/`Collection`), use [`@vsrepo/mikro-orm-adapter`](https://github.com/VSRepository/VSRepoMikroOrmAdapter): it reads and writes through Mikro ORM's `EntityManager`, and since `@Transactional` opens the transaction with `em.transactional()`, entities loaded inside the method and changed in memory are flushed on commit, just like in Spring.

## Registering the module

A **context** is a database. The default context has no name; extra ones are told apart by `contextName` (see [Multiple contexts](#multiple-contexts)).

### `forRoot`

```typescript
VSRepositoryModule.forRoot({
    adapter: Prisma7Adapter, // the adapter class (not an instance)
    dbClient: prisma, // typed from the adapter's constructor
    adapterConfig: { logLevel: VSLogLevel.WARN }, // optional — typed from the adapter's static setGlobalConfig
    contextName: "reporting", // optional — omit for the default context
    defaultPropagation: VSRepoPropagation.NESTED, // optional — see "Propagation" (default: NESTED)
    provideRepositories: false, // optional — see "Provided by forFeature" (default: false)
    logLevel: VSLogLevel.WARN, // optional — any VSRepoGlobalConfig option
});
```

Besides the fields above, `forRoot` accepts every [`VSRepoGlobalConfig`](https://github.com/VSRepository/VSRepository/blob/main/docs/base-methods.md) option. The module is **global**: import it once and the context is available everywhere.

### `forRootAsync`

Same as `forRoot`, with the options coming from a factory, so they can depend on other providers:

```typescript
VSRepositoryModule.forRootAsync({
    imports: [PrismaModule],
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => ({
        adapter: Prisma7Adapter,
        dbClient: prisma,
    }),
});
```

With `useClass`/`useExisting`, the class implements `VSRepositoryOptionsFactory` and returns the options from `createVSRepositoryOptions()`. `contextName` goes on `forRootAsync` itself, not on what the factory returns.

### `forFeature`

`forFeature` provides the adapter of an entity. The adapter is created with the db client of the context and is [transaction-aware](#how-it-works).

```typescript
// named: one adapter per entity, injected with @InjectAdapter("User")
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
    entityName: "User",
    config: { modelName: "user", pkName: "id" },
});

// named, in a non-default context
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
    entityName: "User",
    config: { modelName: "user", pkName: "id" },
    contextName: "reporting",
});

// unnamed: a single adapter for the module, injected with @InjectAdapter()
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({ config: { modelName: "user", pkName: "id" } });
```

The `config` is the adapter's own constructor config. The unnamed form is a shortcut for modules with a single entity; inject it with `@InjectAdapter()` (or as `VSRepoAdapter`). A module can have only one unnamed adapter, so use named ones when it has several entities.

With `provideRepository`, `forFeature` also provides a ready-to-use `VSRepository` for the adapter: see [Provided by `forFeature`](#provided-by-forfeature).

#### The generic

The type argument is the **adapter type**: the same class registered in `forRoot`. It exists to type `config`.

```typescript
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
    entityName: "User",
    config: { modelName: "user", pkName: "id" },
});
```

The generic is **compile-time only**: at runtime the adapter class still comes from `forRoot`, and `config` is passed through unchanged. It works with the unnamed form too: `forFeature<Prisma7Adapter<User>>({ config: { modelName: "user", pkName: "id" } })`.

If you omit it, `configType` is `any`.

## Repositories

### `VSRepositoryBase`

`VSRepositoryBase<Entity, PK>(options?)` returns a base class to extend instead of `VSRepository`. It injects the adapter, so the repository needs no constructor and no `@Inject`.

```typescript
// the adapter of forFeature({ entityName: "User", config: ... })
class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {}

// the unnamed adapter of forFeature({ config: ... })
class UserRepository extends VSRepositoryBase<User, string>() {}

// a named adapter of another context
class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User", contextName: "reporting" }) {}
```

The options are the [`VSRepoConfig`](https://github.com/VSRepository/VSRepository/blob/main/docs/base-methods.md) options of the repository (`pkName`, `defaultOrdering`, `logLevel`, ...) plus `entityName` and `contextName`:

- `entityName` picks the adapter: omit it to inject the unnamed one.
- The config comes from the module, and the options you pass win over it.
- The adapter is always the injected one.
- With `lazyDynamicMethods`, the dynamic and query methods are resolved on `onModuleInit`. A subclass that overrides `onModuleInit` must call `super.onModuleInit()` or `this.resolveDynamicMethods({ skipIfResolved: true })`.
- A subclass can declare its own constructor to inject more dependencies. The adapter must be the first parameter, and it is passed to `super`:

```typescript
@Injectable()
class UserRepository extends VSRepositoryBase<User, string>() {
    constructor(
        adapter: VSRepoAdapter<User>,
        private readonly clock: Clock,
    ) {
        super(adapter);
    }
}
```

#### When `onModuleInit` doesn't run

Nest doesn't call `onModuleInit` in request-scoped repositories, in lazy-loaded modules, nor in transient repositories obtained with `resolve()`. In Nest 11, a provider can also use the repository before its hook runs. With `lazyDynamicMethods`, the dynamic and query methods don't exist in these cases, and calling one fails with "is not a function". Choose one of:

- Pass `lazyDynamicMethods: false` to the repository. The fields need `declare`.
- Resolve them in the constructor of the repository itself, in which case `declare` is optional:

```typescript
@Injectable({ scope: Scope.REQUEST })
class UserRepository extends VSRepositoryBase<User, string>({ lazyDynamicMethods: true }) {
    @DynamicMethod()
    findByName!: (name: string) => Promise<User[]>;

    constructor(adapter: VSRepoAdapter<User>) {
        super(adapter);
        this.resolveDynamicMethods();
    }
}
```

### Without `VSRepositoryBase`

Extending `VSRepository` directly also works: inject the adapter. The repository belongs to the context of its adapter and follows its config.

```typescript
@Injectable()
class UserRepository extends VSRepository<User, string> {
    constructor(adapter: VSRepoAdapter<User>) {
        super({ adapter });
    }
}
```

### Provided by `forFeature`

When a repository needs no dynamic methods or code of its own, `forFeature` can provide a plain `VSRepository`, so there is no class to write:

```typescript
@Module({
    imports: [
        VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
            provideRepository: true,
        }),
    ],
    providers: [UserService],
})
export class UserModule {}

@Injectable()
export class UserService {
    constructor(@InjectVSRepository("User") private readonly userRepository: VSRepository<User, string>) {}
}
```

- `provideRepository: true` uses the `VSRepository` config of the context. An object (`{ defaultOrdering: [...], logLevel: VSLogLevel.DEBUG }`) is merged over it, as the options of `VSRepositoryBase` are.
- `softDelete` in the object enables soft delete, as `@EnableSoftDelete` does on a class: `{ softDelete: "deletedAt" }`, or `{ softDelete: true }` to use the `softDeleteField` of the context.
- It represents its entity in the context (see [Soft delete in loaded relations](#soft-delete-in-loaded-relations)). An entity can only be represented by one repository, so if it also has a class of its own, use `provideRepository: false`, or `{ registerEntity: false }` to keep both. Otherwise the application fails to start.
- `provideRepositories: true` in `forRoot`/`forRootAsync` turns it on for every `forFeature` of the context. A `forFeature` overrides it with its own `provideRepository`, and `provideRepository: false` turns it off for that entity.
- When the `forFeature` doesn't set `provideRepository` and `provideRepositories` is off, the token is still registered but injects `null`. `provideRepository: false` is different: the token isn't registered at all, so injecting it fails on startup.
- The repository of the unnamed adapter is injected with `@InjectVSRepository()`, or just by its type, since its token is the `VSRepository` class (as the unnamed adapter's is `VSRepoAdapter`):

    ```typescript
    VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
        config: { modelName: "user", pkName: "id" },
        provideRepository: true,
    });

    @Injectable()
    export class UserService {
        constructor(private readonly userRepository: VSRepository<User, string>) {}
    }
    ```

    Injection by type only works for the unnamed one: a named repository has a string token, so it needs `@InjectVSRepository("User")`.

- The repository of another context is injected with `@InjectVSRepository("User", "reporting")`.
- It uses the adapter of the same `forFeature`, so it takes part in [transactions](#transactions) like any other repository.
- The second generic (`PK`) types `pkName` in the object, checked against the entity of the adapter type (`Prisma7Adapter<User>`). Without the entity (or with `any`), `pkName` accepts any field name.
- For dynamic methods, query methods or methods of your own, write the class with [`VSRepositoryBase`](#vsrepositorybase).

## Multiple contexts

Give each extra database its own `contextName`, in `forRoot`, in `forFeature` and wherever you inject:

```typescript
@Module({
    imports: [
        VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: mainPrisma }),
        VSRepositoryModule.forRoot({
            adapter: Prisma7Adapter,
            dbClient: reportingPrisma,
            contextName: "reporting",
        }),
    ],
})
export class AppModule {}

@Module({
    imports: [
        VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
        }),
        VSRepositoryModule.forFeature<Prisma7Adapter<UserReporting>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
            contextName: "reporting",
        }),
    ],
    providers: [UserRepository, ReportingUserRepository],
})
export class UserModule {}

class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {}
class ReportingUserRepository extends VSRepositoryBase<User, string>({
    entityName: "User",
    contextName: "reporting",
}) {}
```

Each context has its own [config](#global-config) and its own [registered entities](#soft-delete-in-loaded-relations), so two databases can have an entity with the same name.

`forFeature` gives the `contextName` to the adapter, which tells the repository which context it belongs to. The adapter has to support contexts: check its documentation.

> [!WARNING]
>
> With more than one MikroORM instance, also give each one its own name in `MikroORM.init({ contextName: "reporting" })`. Otherwise, a transaction of one can capture the writes of the other, in the wrong database.

## Global config

`forRoot` applies its config through the static `VSRepository.setGlobalConfig()` and the adapter's `setGlobalConfig()`, when the module initializes and before any repository is created. It only applies to the context of that `forRoot`: contexts don't override each other, and a named context doesn't inherit anything from the default one.

What an adapter gets in `forFeature`, or a repository in its options, wins over it.

## Soft delete in loaded relations

With `relationsConfig`, a repository decides whether the soft-deleted records of its relations are loaded (see [Soft-delete in loaded relations](https://github.com/VSRepository/VSRepository/blob/main/docs/base-methods.md#soft-delete-in-loaded-relations)). To apply it, `vsrepo` needs the repository of the **related** entity, instantiated in the same context and with soft delete enabled:

```typescript
@Injectable()
class UserRepository extends VSRepositoryBase<User, string>({
    entityName: "User",
    relationsConfig: { posts: { see: "active" } },
}) {}

// Post has no repository class: forFeature provides one, with soft delete
VSRepositoryModule.forFeature<Prisma7Adapter<Post>>({
    entityName: "Post",
    config: { modelName: "post", pkName: "id" },
    provideRepository: { softDelete: "deletedAt" },
});
```

Nest instantiates the providers of every imported module on startup, so it is enough to have the repository in a module of the application. The exceptions are request-scoped repositories and lazy-loaded modules, which are only registered when they are first instantiated.

## Transactions

### `@Transactional`

```typescript
import { VSRepoIsolationLevel } from "vsrepo";
import { Transactional } from "@vsrepo/nestjs";

@Injectable()
export class OrderService {
    constructor(
        private readonly orderRepository: OrderRepository,
        private readonly itemRepository: ItemRepository,
    ) {}

    @Transactional({ isolationLevel: VSRepoIsolationLevel.SERIALIZABLE })
    async checkout(dto: CheckoutDto) {
        const order = await this.orderRepository.create(dto.order, { select: { id: true } }); // no { db: tx }
        await this.itemRepository.createMany(dto.items.map(item => ({ ...item, orderId: order.id })));
    }
}
```

Every `VSRepository` call made while the method runs uses the transaction: base methods, dynamic methods, `query()` and the query builders, in any repository of the context. Other options (`select`, `relations`, `order`, `pagination`, ...) work as usual. The transaction commits when the method resolves and rolls back when it throws.

Options: `propagation` (see [Propagation](#propagation)), `isolationLevel`, `timeoutMs` and `adapterOptions` (the usual `VSRepoTransactionOptions`, except `db`, which the propagation chooses) and `contextName`, to choose the context (default: the default context).

The generic types the `adapterOptions`: `@Transactional<T>()` takes the same `OrmTypes` generic as `VSRepository`, and so do `VSRepoTransactionManager<T>`. It is compile-time only; omit it and `adapterOptions` is `any`.

```typescript
import type { Prisma7OrmTypes } from "@vsrepo/prisma7-adapter";
import { Transactional } from "@vsrepo/nestjs";
import type { PrismaClient } from "./generated/prisma/client";

type MyOrmTypes = Prisma7OrmTypes<PrismaClient>;

class OrderService {
    @Transactional<MyOrmTypes>({ adapterOptions: { maxWait: 5_000 } })
    async checkout(dto: CheckoutDto) {
        /* ... */
    }
}
```

### How it works

The core fills `options.db` with `adapter.getDbClient()` whenever a call doesn't pass one. `forFeature` makes every adapter it creates transaction-aware: inside a `@Transactional` scope, `getDbClient()` returns the transaction client, and `runInTransaction()` (that is, `repository.transaction()`) joins the active transaction instead of opening another, unless the call passes `db` (see [Nested transactions with `repository.transaction()`](#nested-transactions-with-repositorytransaction)). The active transaction is tracked per async flow with `AsyncLocalStorage`, so concurrent requests never share one. Nothing changes outside a scope.

The transaction itself is opened by the adapter class's static `execInTransaction(db, fn, options)`, straight from the db client of the context (or from the active transaction, to nest one in it), so no adapter instance (and no `forFeature`) is needed. It is an optional hook of `VSRepoAdapter`: `@Transactional` and `manager.run()` require it whenever they have to open a transaction, and throw an error explaining it when the adapter doesn't have it.

An explicit `db` always wins over the active transaction: `{ db: prisma }` runs outside of it, on purpose. In MikroORM the root `EntityManager` still resolves to the active transaction, so pass a detached one: `{ db: MikroOrmAdapter.detachDbClient(em) }` (see [Propagation](#propagation)).

### Propagation

`propagation` decides what a `@Transactional` method (or `manager.run()`) does when the context already has an active transaction, and when it doesn't. The names and meanings are the ones of MikroORM's `@Transactional`, and so is the default, `NESTED`:

| Propagation     | With an active transaction                          | Without one                |
| --------------- | --------------------------------------------------- | -------------------------- |
| `REQUIRED`      | Joins it (no save point)                            | Opens a new one            |
| `REQUIRES_NEW`  | Opens a new, independent one (the active is paused) | Opens a new one            |
| `NESTED`        | Opens a nested one (save point) in it (default)     | Opens a new one            |
| `SUPPORTS`      | Joins it                                            | Runs without a transaction |
| `MANDATORY`     | Joins it                                            | Throws, without running    |
| `NEVER`         | Throws, without running                             | Runs without a transaction |
| `NOT_SUPPORTED` | Runs outside of it (the active is paused)           | Runs without a transaction |

```typescript
import { Transactional, VSRepoPropagation } from "@vsrepo/nestjs";

@Injectable()
export class OrderService {
    @Transactional()
    async checkout(dto: CheckoutDto) {
        const order = await this.orderRepository.create(dto.order);

        // a failure in the audit rolls back only the audit, not the order
        try {
            await this.audit(order);
        } catch (err) {
            this.logger.warn(err);
        }
    }

    @Transactional() // NESTED by default: a save point inside the transaction of `checkout`
    async audit(order: Order) {
        await this.auditRepository.create({ orderId: order.id });
    }
}
```

- **`REQUIRED`** joins the active transaction: what the inner method wrote is committed or rolled back with the outer one, so an error caught by the outer method doesn't undo it.
- **`REQUIRES_NEW`** opens a transaction on another connection, from the db client of the context. It commits or rolls back on its own, and it can't see what the active transaction hasn't committed. With an ORM whose db client resolves to the active transaction (like MikroORM, see below), it is opened from the client the adapter's `detachDbClient()` returns.
- **`NESTED`** (the default) opens a **save point** inside the active transaction. If the method throws, only the work done in it is rolled back, and the outer transaction can go on (if the outer method catches the error). Without an active transaction, it opens a new one.
- **`SUPPORTS`**, **`MANDATORY`** and **`NEVER`** don't open anything: they only join the active transaction or require its presence or absence. **`NOT_SUPPORTED`** pauses the active transaction while the method runs, so its repositories use the db client again (or, with an adapter that implements `detachDbClient()`, a client detached from the active transaction, shared by the whole method). A `@Transactional` method or a `repository.transaction()` called from it opens a new transaction, independent of the paused one.
- `isolationLevel`, `timeoutMs` and `adapterOptions` are used only when a transaction is opened (`REQUIRED` without an active one, `REQUIRES_NEW` and `NESTED`). For `NESTED`, they reach the adapter's `execInTransaction()`, and whether a save point can honor them depends on the database.
- **ORMs with an implicit transaction context.** In MikroORM, the `EntityManager` resolves to the transaction active in the async context, so while one is open even the db client of the context runs inside it. To open an independent transaction and to run outside of the active one, the manager uses the client returned by the adapter class's optional static `detachDbClient()`, which `@vsrepo/mikro-orm-adapter` implements. An adapter of such an ORM that doesn't implement it runs `REQUIRES_NEW` as a save point and `NOT_SUPPORTED` inside the active transaction. The same happens inside a transaction opened directly with the ORM (e.g. `em.transactional()`), which the manager can't see: open it with `@Transactional`, `manager.run()` or `repository.transaction()`. Adapters of ORMs whose root client is always outside of any transaction, like Prisma, don't need it.
- **`REQUIRES_NEW` and `NOT_SUPPORTED` need a second connection.** On databases with a single connection (SQLite, PGlite), they wait for the active transaction to end, which never happens while it waits for them: use them with a database that has a connection pool.

> [!WARNING]
>
> Don't run `NESTED` methods of the same transaction in parallel (e.g. with `Promise.all`): Prisma rejects them, and in MikroORM a rollback can undo or keep the wrong writes. Run them in sequence, or use `REQUIRED`.

#### Changing the default

The `defaultPropagation` option of `forRoot`/`forRootAsync` sets the propagation of every `@Transactional` and `manager.run()` of the context that doesn't pass its own `propagation`. It takes a `VSRepoPropagation` or its string value:

```typescript
VSRepositoryModule.forRoot({
    adapter: Prisma7Adapter,
    dbClient: prisma,
    defaultPropagation: VSRepoPropagation.REQUIRED,
});
```

Each context has its own default.

### Nested transactions with `repository.transaction()`

Inside a `@Transactional` scope, `repository.transaction(fn)` joins the active transaction. When the call passes `db`, the adapter opens the transaction as asked instead: pass the active transaction (`repository.getDbClient()` returns it inside a scope) to open a nested one, or the root client to open an independent one (in MikroORM, the client returned by `MikroOrmAdapter.detachDbClient(em)`). The `tx` that `fn` receives must be passed as `{ db: tx }`, as in any `repository.transaction()` call:

```typescript
@Transactional()
async checkout(dto: CheckoutDto) {
    await this.orderRepository.transaction(
        async nestedTx => {
            await this.auditRepository.create(dto.audit, { db: nestedTx });
        },
        { db: this.orderRepository.getDbClient() }, // the active transaction: a save point
    );
}
```

### Nesting and joining

- A `@Transactional` method called inside another one opens a **save point** in the active transaction of that context by default (`NESTED`): if the inner method throws and the outer one catches the error, only what the inner one wrote is rolled back. See [Propagation](#propagation).
- A method without `@Transactional` called from inside a transactional one runs in the same transaction.
- Called from outside a transaction, a `@Transactional` method opens its own, and the transaction ends when it does. Two transactional methods called in sequence by a non-transactional one are two separate transactions: to make them atomic, make the caller `@Transactional` too.
- Contexts are independent: a `@Transactional({ contextName: "reporting" })` method opens a transaction on that database only. There is no atomicity across databases.

### Things to know

- **`getDbClient()` changes meaning inside a scope.** It is documented as the client used outside of transactions; inside `@Transactional` it returns the transaction client.
- **The method becomes asynchronous.** A synchronous method decorated with `@Transactional` returns a promise.
- **Don't leave work running.** Promises that aren't awaited and keep running after the method returns would use a transaction that has already ended.
- **Observables aren't supported.** In a method that returns an `Observable`, the transaction ends as soon as it is returned, and Nest only subscribes to it after that: what it writes is outside of the transaction and **isn't rolled back** on an error. Return a promise instead, e.g. with `await lastValueFrom(observable)` inside the method.
- **Objects that Nest doesn't create use the last manager of the context.** Nest gives each provider and controller its own transaction manager. In static methods and in objects created with `new` or in a `useFactory`, `@Transactional` uses the last one created, which may be another one when the context has one db client per request or there are several applications in the process.
- **Only repositories take part.** A db client used directly (e.g. `prisma.user.findMany()`) doesn't. Read the transaction with `VSRepoTransactionManager.current()` if you need it.
- **The adapter must implement `execInTransaction`.** When the adapter class doesn't have the static hook, `@Transactional` and `manager.run()` throw an error explaining it, without running the method, whenever they have to open a transaction.
- **Timeouts are the ORM's.** Without `timeoutMs`, the ORM's default applies (Prisma interactive transactions default to 5 seconds).
- **It works with other Nest decorators.** `@Transactional()` keeps the metadata that decorators like `@Get()` or `@UseGuards()` put on the method.

### `VSRepoTransactionManager`

Each context has a manager, created by `forRoot`/`forRootAsync`, for the cases where a decorator doesn't fit:

```typescript
@Injectable()
export class ImportService {
    constructor(
        private readonly transactionManager: VSRepoTransactionManager,
        private readonly userRepository: UserRepository,
    ) {}

    async importAll(rows: UserRow[]) {
        await this.transactionManager.run(async () => {
            for (const row of rows) await this.userRepository.save(row);
        });
    }
}
```

In the default context the manager is provided under the `VSRepoTransactionManager` class itself, so it can be injected by type. For a named context, use `@InjectTransactionManager("context")`. The manager is generic too: `VSRepoTransactionManager<T>` types the `adapterOptions` of `run()`.

| Member              | Description                                                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `run(fn, options?)` | Runs `fn` according to `options.propagation` (default: the `defaultPropagation` of the context, `NESTED`) and returns what it returns. |
| `current()`         | The transaction client active in the current async flow, or `undefined` outside of a transaction.                                      |
| `attach(adapter)`   | Makes an adapter transaction-aware. `forFeature` does it for you; use it only for adapters created by hand.                            |

## Injection helpers

| Decorator                            | Injects                                                                                                                                            | Token function                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `@InjectAdapter(entity?, ctx?)`      | The adapter of an entity, or the unnamed adapter when `entity` is omitted                                                                          | `getAdapterToken(entity?, ctx?)`      |
| `@InjectDbClient(ctx?)`              | The db client given to `forRoot`                                                                                                                   | `getDbClientToken(ctx?)`              |
| `@InjectTransactionManager(ctx?)`    | The `VSRepoTransactionManager` of the context                                                                                                      | `getTransactionManagerToken(ctx?)`    |
| `@InjectVSRepository(entity?, ctx?)` | The `VSRepository` provided by `forFeature` with `provideRepository` (`null` when `provideRepository` is omitted and `provideRepositories` is off) | `getVSRepositoryToken(entity?, ctx?)` |

`ctx` is the `contextName`; omit it for the default context.

## Requirements

- Node.js `>=22.12`
- `@nestjs/common` and `@nestjs/core` `^11.0.5 || ^12.0.0`
- `vsrepo` `^3.0.0-dev.17`
- An adapter for your database, such as [`@vsrepo/prisma7-adapter`](https://github.com/VSRepository/VSRepoPrisma7Adapter)
- To use `@Transactional`, an adapter that implements the static `execInTransaction`; for the default `NESTED`, one that also opens a nested transaction when it receives a transaction as `db` (otherwise, set `defaultPropagation` to `REQUIRED`)
- `experimentalDecorators` and `emitDecoratorMetadata` enabled in your `tsconfig.json`

## Contributing

Contributions are welcome — bug reports, features and documentation alike. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the scope rules (this module vs. the [VSRepository core](https://github.com/VSRepository/VSRepository) and the adapters), how to set up the project and how to open a pull request.

## Security

Please don't open a public issue for a vulnerability. See [SECURITY.md](./SECURITY.md) for how to report it privately.

## License

[MIT](./LICENSE)
