import type { VSRepoAdapter, VSRepoAdapterConstructor, VSRepoOrmTypes } from "vsrepo";
import { AsyncLocalStorage } from "node:async_hooks";
import { OnApplicationShutdown } from "@nestjs/common";
import { VSRepoPropagation } from "./vsrepo-propagation.enum.js";
import type { TransactionRunOptions } from "./types.js";

/**
 * Transactions active in the current async execution flow, keyed by a symbol of their manager. One entry per
 * manager, and not per context name, so several contexts can be inside a `@Transactional` scope at the same time, and
 * managers of contexts with the same name (e.g. of two applications, or one per request) never see the transactions of
 * each other, which belong to another database.
 */
export type TransactionScope = ReadonlyMap<symbol, unknown>;

export const transactionStorage = new AsyncLocalStorage<TransactionScope>();

/**
 * The last manager created for each context. `@Transactional` only uses it where Nest can't inject the manager: in
 * static methods and in objects that weren't created by Nest. Filled by `VSRepositoryModule`.
 */
const managers = new Map<string | symbol, VSRepoTransactionManager>();

export function registerTransactionManager(manager: VSRepoTransactionManager): void {
    managers.set(manager.key, manager);
}

export function unregisterTransactionManager(manager: VSRepoTransactionManager): void {
    // only removes its own entry: a newer manager of the same context must be kept
    if (managers.get(manager.key) === manager) managers.delete(manager.key);
}

export function getTransactionManager(key: string | symbol): VSRepoTransactionManager | undefined {
    return managers.get(key);
}

/**
 * Opens transactions for one context and makes every repository of that context take part in the
 * one that is active in the current async flow.
 *
 * It works without touching `VSRepository`: the repository fills `options.db` with
 * `adapter.getDbClient()` whenever the call doesn't pass one, so the adapters of the context are
 * patched (`attach`) to return the active transaction client while a scope is open.
 *
 * The transaction itself is opened by the static `execInTransaction()` of the adapter class, straight
 * from the context's db client (or from the active transaction, to nest one in it), so no adapter
 * instance is needed. That hook is optional in `VSRepoAdapter`, but `run()` (and so `@Transactional`)
 * requires it to open a transaction and throws an error explaining it when the adapter doesn't
 * implement it. The `propagation` option (`NESTED` by default, see `defaultPropagation`) decides when a
 * transaction is opened, joined or skipped.
 *
 * When the adapter class implements the optional static `detachDbClient()` (e.g. `@vsrepo/mikro-orm-adapter`, whose
 * `EntityManager` resolves to the transaction of the async context), the manager uses the client it returns to work
 * outside of the active transaction: to open an independent transaction (`REQUIRES_NEW`, or a new one inside a
 * `NOT_SUPPORTED` scope) and to run a `NOT_SUPPORTED` method. Without it, the context's db client is used as is,
 * which is right for ORMs whose root client is always outside of any transaction (e.g. Prisma).
 *
 * There is one per context, created by `VSRepositoryModule.forRoot()`/`forRootAsync()`. In the default
 * context it is provided under this class itself, so it can be injected by type; for a named context use
 * `@InjectTransactionManager(contextName)`.
 *
 * @template T ORM types, used to type the `adapterOptions` of `run()`.
 *
 * @publicApi
 */
export class VSRepoTransactionManager<T extends VSRepoOrmTypes = VSRepoOrmTypes> implements OnApplicationShutdown {
    /**
     * @param key Token of the context's db client (see `getDbClientToken`), which identifies the context.
     * @param adapterClass Adapter class of the context. `run()` opens the transactions with its static
     * `execInTransaction()`.
     * @param dbClient Db client of the context, handed to `adapterClass.execInTransaction()`.
     * @param defaultPropagation Propagation `run()` uses when its options don't have one.
     */
    constructor(
        readonly key: string | symbol,
        private readonly adapterClass: VSRepoAdapterConstructor,
        private readonly dbClient: unknown,
        private readonly defaultPropagation: VSRepoPropagation | `${VSRepoPropagation}` = VSRepoPropagation.NESTED,
    ) {
        if (!Object.values<string>(VSRepoPropagation).includes(defaultPropagation)) {
            throw new Error(`Unknown transaction propagation '${String(defaultPropagation)}' in defaultPropagation.`);
        }

        this.scopeKey = Symbol(`VSRepoTransaction(${String(key)})`);
        this.detachedKey = Symbol(`VSRepoDetachedDbClient(${String(key)})`);
    }

    /** Key, in the scope, that tells it is inside `repository.transaction()` (see `insideRepositoryTransaction()`). */
    private readonly repositoryTransactionKey = Symbol("VSRepoRepositoryTransaction");

    /** Key, in the scope, of the active transaction of this manager. */
    private readonly scopeKey: symbol;

    /**
     * Key, in the scope, of the client a `NOT_SUPPORTED` method runs on (see `detachDbClient()`). It is kept apart
     * from the transaction, so `current()`, `MANDATORY` and `NEVER` still see no active transaction.
     */
    private readonly detachedKey: symbol;

    /**
     * The transaction client active in the current async flow for this context, if any.
     *
     * @template T Type of the transaction client.
     */
    current<T = any>(): T | undefined {
        return transactionStorage.getStore()?.get(this.scopeKey) as T | undefined;
    }

    /**
     * Makes `adapter` transaction-aware: inside a scope `getDbClient()` returns the transaction
     * client, and `runInTransaction()` (i.e. `repository.transaction()`) joins the active
     * transaction instead of opening another one, unless the call passes `options.db`: then the
     * adapter opens the transaction as asked (on that client, or nested in that transaction).
     * Inside a `NOT_SUPPORTED` scope of an adapter class that implements `detachDbClient()`, both use the
     * detached client instead, so the calls run (and `repository.transaction()` opens its transaction) outside
     * of the suspended one. Outside a scope nothing changes.
     *
     * `VSRepositoryModule.forFeature()` calls it for every adapter it creates; call it yourself only
     * for an adapter you instantiate by hand.
     *
     * @param adapter Adapter of this context.
     */
    attach(adapter: VSRepoAdapter): void {
        const rawGetDbClient = adapter.getDbClient.bind(adapter);
        const rawRunInTransaction = adapter.runInTransaction.bind(adapter);

        adapter.getDbClient = () => this.current() ?? this.detached() ?? rawGetDbClient();
        adapter.runInTransaction = ((fn, options) => {
            if (options?.db != null) return rawRunInTransaction(this.insideRepositoryTransaction(fn), options);

            const tx = this.current();
            if (tx !== undefined) return fn(tx);

            const detached = this.detached();
            return rawRunInTransaction(
                this.insideRepositoryTransaction(fn),
                detached === undefined ? options : { ...options, db: detached },
            );
        }) as VSRepoAdapter["runInTransaction"];
    }

    /**
     * Runs `fn` according to `options.propagation` (default: the `defaultPropagation` of the context,
     * `NESTED` unless changed): it joins the transaction
     * active for this context, or opens a new, independent or nested one, or runs without a
     * transaction. A transaction commits when `fn` resolves and rolls back when it throws.
     *
     * | Propagation     | With an active transaction              | Without one                  |
     * | --------------- | --------------------------------------- | ---------------------------- |
     * | `REQUIRED`      | joins it                                | opens a new one              |
     * | `REQUIRES_NEW`  | opens a new, independent one            | opens a new one              |
     * | `NESTED`        | opens a nested one (save point) in it   | opens a new one              |
     * | `SUPPORTS`      | joins it                                | runs without a transaction   |
     * | `MANDATORY`     | joins it                                | throws, `fn` is not run      |
     * | `NEVER`         | throws, `fn` is not run                 | runs without a transaction   |
     * | `NOT_SUPPORTED` | runs outside it (suspended meanwhile)   | runs without a transaction   |
     *
     * `isolationLevel`, `timeoutMs` and `adapterOptions` are used only when a transaction is opened
     * (`REQUIRED`, `REQUIRES_NEW` and `NESTED`): they are ignored when `fn` joins one or runs without.
     *
     * A new transaction is opened with the static `execInTransaction()` of the adapter class, which
     * works even before any `forFeature`. A new one is opened from the context's db client, and a
     * nested one from the active transaction, which `execInTransaction()` receives as `db`. Inside a
     * scope (an active transaction, or a `NOT_SUPPORTED` method), a new one is opened from the client
     * the adapter class's `detachDbClient()` returns, when it implements it, so an ORM whose root client
     * resolves to the active transaction still opens an independent one. A `NOT_SUPPORTED` method runs on
     * that client too.
     *
     * @param fn Code to run. Repositories of the context use the transaction automatically.
     * @param options Propagation, plus the isolation level, timeout and adapter options of a new transaction.
     *
     * @example
     * ```typescript
     * await this.transactionManager.run(async () => {
     *     await this.usersRepository.create(user);
     *     await this.auditRepository.create(entry);
     * });
     * ```
     */
    async run<R>(fn: () => R | Promise<R>, options: TransactionRunOptions<T> = {}): Promise<R> {
        const { propagation = this.defaultPropagation, ...transactionOptions } = options;
        const active = this.current();

        switch (propagation) {
            case VSRepoPropagation.REQUIRED:
                return active !== undefined ? fn() : this.open(this.independentClient(), fn, transactionOptions);
            case VSRepoPropagation.REQUIRES_NEW:
                return this.open(
                    this.isInsideRepositoryTransaction() ? this.detach(this.dbClient) : this.independentClient(),
                    fn,
                    transactionOptions,
                );
            case VSRepoPropagation.NESTED:
                return this.open(active ?? this.independentClient(), fn, transactionOptions);
            case VSRepoPropagation.SUPPORTS:
                return fn();
            case VSRepoPropagation.MANDATORY:
                if (active === undefined) {
                    throw new Error(
                        "Propagation MANDATORY requires an active transaction, but there is none in this context.",
                    );
                }
                return fn();
            case VSRepoPropagation.NEVER:
                if (active !== undefined) {
                    throw new Error(
                        "Propagation NEVER doesn't allow an active transaction, but there is one in this context.",
                    );
                }
                return fn();
            case VSRepoPropagation.NOT_SUPPORTED:
                return active !== undefined || (this.isInsideRepositoryTransaction() && this.detached() === undefined)
                    ? this.suspend(fn)
                    : fn();
            default:
                throw new Error(`Unknown transaction propagation '${String(propagation)}'.`);
        }
    }

    /**
     * Marks the scope while `fn` runs in a transaction opened by `repository.transaction()`. It isn't the active
     * transaction of the manager (its `tx` is passed by hand), but an ORM with an implicit transaction context still
     * resolves the context's db client to it, so `REQUIRES_NEW` and `NOT_SUPPORTED` have to detach from it. The other
     * propagations don't: `REQUIRED` and `NESTED` keep taking part in it through the ORM.
     */
    private insideRepositoryTransaction<R>(fn: (tx: any) => Promise<R>): (tx: any) => Promise<R> {
        const scope = new Map(transactionStorage.getStore()).set(this.repositoryTransactionKey, true);

        return tx => transactionStorage.run(scope, () => fn(tx));
    }

    private isInsideRepositoryTransaction(): boolean {
        return transactionStorage.getStore()?.has(this.repositoryTransactionKey) ?? false;
    }

    /**
     * The client a `NOT_SUPPORTED` method of this context runs on, if the current flow is inside one.
     */
    private detached(): unknown {
        return transactionStorage.getStore()?.get(this.detachedKey);
    }

    /**
     * Client outside of any active transaction, from the adapter class's `detachDbClient()`, or `db` itself when the
     * adapter class doesn't implement it.
     */
    private detach(db: unknown): unknown {
        return this.adapterClass.detachDbClient ? this.adapterClass.detachDbClient(db) : db;
    }

    /**
     * Client a new, independent transaction is opened from. Inside a scope of this context (an active transaction
     * or a `NOT_SUPPORTED` method), the ORM may still resolve the context's db client to the outer transaction, so it
     * is detached from it. Outside of any scope the db client is used as is, so the ORM keeps its own context (e.g.
     * MikroORM's `RequestContext`, which receives the entities of the transaction on commit).
     */
    private independentClient(): unknown {
        const scope = transactionStorage.getStore();
        return scope?.has(this.scopeKey) || scope?.has(this.detachedKey) ? this.detach(this.dbClient) : this.dbClient;
    }

    /**
     * Opens a transaction with the adapter class, from `db`: the context's db client for a new
     * independent transaction, or the active transaction to nest one in it. Makes `fn` run with the
     * opened transaction as the active one, and restores the previous one when it ends.
     */
    private open<R>(
        db: unknown,
        fn: () => R | Promise<R>,
        options: Omit<TransactionRunOptions, "propagation">,
    ): Promise<R> {
        if (!this.adapterClass.execInTransaction) {
            throw new Error(
                `The adapter ${this.adapterClass.name || "of this context"} doesn't implement the static execInTransaction(), ` +
                    "which @Transactional and VSRepoTransactionManager.run() use to open transactions. " +
                    "Use an adapter that implements it (e.g. @vsrepo/prisma7-adapter).",
            );
        }

        const outer = transactionStorage.getStore();

        // returned (not awaited here) so the transaction only ends when `fn` does
        return this.adapterClass.execInTransaction(
            db,
            tx => {
                const scope = new Map(outer);
                scope.set(this.scopeKey, tx);

                return transactionStorage.run(scope, async () => fn());
            },
            options,
        );
    }

    /**
     * Runs `fn` with no active transaction for this context, so its repositories use the root client
     * again, or the client the adapter class's `detachDbClient()` returns, when it implements it (one per
     * call, shared by everything `fn` runs). The suspended transaction is back when `fn` ends.
     */
    private suspend<R>(fn: () => R | Promise<R>): Promise<R> {
        const scope = new Map(transactionStorage.getStore());
        scope.delete(this.scopeKey);

        if (this.adapterClass.detachDbClient) {
            scope.set(this.detachedKey, this.adapterClass.detachDbClient(this.dbClient));
        }

        return transactionStorage.run(scope, async () => fn());
    }

    /**
     * Removes the manager from the registry `@Transactional()` uses when the application shuts down. It isn't
     * done in `onModuleDestroy`, which runs before Nest finishes the requests that are still in progress.
     */
    onApplicationShutdown(): void {
        unregisterTransactionManager(this);
    }
}

export function createTransactionManager(
    key: string | symbol,
    adapterClass: VSRepoAdapterConstructor,
    dbClient: unknown,
    defaultPropagation?: VSRepoPropagation | `${VSRepoPropagation}`,
): VSRepoTransactionManager {
    const manager = new VSRepoTransactionManager(key, adapterClass, dbClient, defaultPropagation);
    registerTransactionManager(manager);
    return manager;
}
