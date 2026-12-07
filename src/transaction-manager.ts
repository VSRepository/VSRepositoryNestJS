import type { VSRepoAdapter, VSRepoAdapterConstructor, VSRepoOrmTypes } from "vsrepo";
import { AsyncLocalStorage } from "node:async_hooks";
import { OnModuleDestroy } from "@nestjs/common";
import { VSRepoPropagation } from "./vsrepo-propagation.enum.js";
import type { TransactionRunOptions } from "./types.js";

/**
 * Transactions active in the current async execution flow, keyed by the context's db client token
 * (see `getDbClientToken`). One entry per context, so several contexts can be inside a
 * `@Transactional` scope at the same time without interfering with each other.
 */
export type TransactionScope = ReadonlyMap<string | symbol, unknown>;

export const transactionStorage = new AsyncLocalStorage<TransactionScope>();

/**
 * Managers of every initialized context, so `@Transactional` (a decorator, with no access to DI)
 * can find the manager of its context. Filled by `VSRepositoryModule`.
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
 * There is one per context, created by `VSRepositoryModule.forRoot()`/`forRootAsync()`. In the default
 * context it is provided under this class itself, so it can be injected by type; for a named context use
 * `@InjectTransactionManager(contextName)`.
 *
 * @template T ORM types, used to type the `adapterOptions` of `run()`.
 *
 * @publicApi
 */
export class VSRepoTransactionManager<T extends VSRepoOrmTypes = VSRepoOrmTypes> implements OnModuleDestroy {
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
    }

    /**
     * The transaction client active in the current async flow for this context, if any.
     *
     * @template T Type of the transaction client.
     */
    current<T = any>(): T | undefined {
        return transactionStorage.getStore()?.get(this.key) as T | undefined;
    }

    /**
     * Makes `adapter` transaction-aware: inside a scope `getDbClient()` returns the transaction
     * client, and `runInTransaction()` (i.e. `repository.transaction()`) joins the active
     * transaction instead of opening another one, unless the call passes `options.db`: then the
     * adapter opens the transaction as asked (on that client, or nested in that transaction).
     * Outside a scope nothing changes.
     *
     * `VSRepositoryModule.forFeature()` calls it for every adapter it creates; call it yourself only
     * for an adapter you instantiate by hand.
     *
     * @param adapter Adapter of this context.
     */
    attach(adapter: VSRepoAdapter): void {
        const rawGetDbClient = adapter.getDbClient.bind(adapter);
        const rawRunInTransaction = adapter.runInTransaction.bind(adapter);

        adapter.getDbClient = () => this.current() ?? rawGetDbClient();
        adapter.runInTransaction = ((fn, options) => {
            const tx = this.current();
            return tx === undefined || options?.db !== undefined ? rawRunInTransaction(fn, options) : fn(tx);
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
     * nested one from the active transaction, which `execInTransaction()` receives as `db`.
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
     *
     * // a failure here rolls back only what `fn` did, not the active transaction
     * await this.transactionManager.run(() => this.auditRepository.create(entry), {
     *     propagation: VSRepoPropagation.NESTED,
     * });
     * ```
     */
    async run<R>(fn: () => R | Promise<R>, options: TransactionRunOptions<T> = {}): Promise<R> {
        const { propagation = this.defaultPropagation, ...transactionOptions } = options;
        const active = this.current();

        switch (propagation) {
            case VSRepoPropagation.REQUIRED:
                return active !== undefined ? fn() : this.open(this.dbClient, fn, transactionOptions);
            case VSRepoPropagation.REQUIRES_NEW:
                return this.open(this.dbClient, fn, transactionOptions);
            case VSRepoPropagation.NESTED:
                return this.open(active ?? this.dbClient, fn, transactionOptions);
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
                return active === undefined ? fn() : this.suspend(fn);
            default:
                throw new Error(`Unknown transaction propagation '${String(propagation)}'.`);
        }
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
                scope.set(this.key, tx);

                return transactionStorage.run(scope, async () => fn());
            },
            options,
        );
    }

    /**
     * Runs `fn` with no active transaction for this context, so its repositories use the root client
     * again. The suspended transaction is back when `fn` ends.
     */
    private suspend<R>(fn: () => R | Promise<R>): Promise<R> {
        const scope = new Map(transactionStorage.getStore());
        scope.delete(this.key);

        return transactionStorage.run(scope, async () => fn());
    }

    /**
     * Removes the manager from the registry `@Transactional()` uses when the module is destroyed.
     */
    onModuleDestroy(): void {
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
