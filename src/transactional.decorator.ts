import { Inject, Optional } from "@nestjs/common";
import { VSRepoOrmTypes } from "vsrepo";
import { getTransactionManager, VSRepoTransactionManager } from "./transaction-manager.js";
import { TransactionalOptions } from "./types.js";
import { getDbClientToken, getTransactionManagerToken } from "./utils.js";

/**
 * Runs the method inside a transaction of the context. Every `VSRepository` call made while it
 * runs (base methods, dynamic methods, `query()` and the query builders, in any repository of the
 * context) uses the transaction automatically — no need to pass `{ db: tx }`. Other options such as
 * `select` and `relations` work as usual, and an explicit `db` still wins over the transaction.
 *
 * - The transaction commits when the method resolves and rolls back when it throws.
 * - What happens when the context already has an active transaction (e.g. a `@Transactional` method
 *   called by another one) depends on `propagation`. By default (`NESTED`, or the `defaultPropagation`
 *   of the context) the method opens a save point in it; `REQUIRED` takes part in it, `REQUIRES_NEW`
 *   opens an independent transaction, and so on (see `VSRepoPropagation`).
 * - The method must be `async`, or the decorator throws. Generators and methods that return an
 *   `Observable` aren't supported: they only run after the transaction ends. For the same reason, don't
 *   leave work running after the method returns (promises that are not awaited).
 * - Only the repositories of the context take part. A db client used directly doesn't.
 * - The transaction is opened with the static `execInTransaction()` of the adapter class, so the
 *   adapter of the context must implement it (and, for `NESTED`, open a nested transaction when it
 *   receives a transaction as `db`): otherwise the method throws an error explaining it, without
 *   running.
 *
 * @template T ORM types of the adapter, used to type `adapterOptions`.
 *
 * @param options `propagation`, `isolationLevel`, `timeoutMs` and `adapterOptions` of the transaction,
 * and the `contextName` it runs in. The transaction options are ignored when the method joins a
 * transaction that is already active, or runs without one.
 *
 * @example
 * ```typescript
 * *@Transactional({ isolationLevel: VSRepoIsolationLevel.SERIALIZABLE })
 * async checkout(dto: CheckoutDto) {
 *     const order = await this.ordersRepository.create(dto.order);
 *     await this.itemsRepository.createMany(dto.items.map(item => ({ ...item, orderId: order.id })));
 * }
 *
 * // takes part in the transaction of the caller instead of opening a save point
 * *@Transactional({ propagation: VSRepoPropagation.REQUIRED })
 * async audit(entry: AuditEntry) {
 *     await this.auditRepository.create(entry);
 * }
 * ```
 *
 * @publicApi
 */
export function Transactional<T extends VSRepoOrmTypes = VSRepoOrmTypes>(
    options: TransactionalOptions<T> = {},
): MethodDecorator {
    const { contextName, ...transactionOptions } = options;

    // the same for every method of the class that uses the context; a symbol, so it can't clash with a field of the class
    const managerProperty = Symbol.for(`VSRepoTransactionManager(${contextName ?? ""})`);

    return (target, propertyKey, descriptor?: PropertyDescriptor) => {
        // there is no descriptor when it is applied to a class or to a property
        if (typeof descriptor?.value !== "function") {
            throw new Error("@Transactional can only be applied to methods.");
        }

        const original = descriptor.value;

        if (original.constructor.name !== "AsyncFunction") {
            throw new Error(
                `@Transactional can only be applied to async methods, and '${String(propertyKey)}' isn't one.`,
            );
        }

        // Nest fills the property when it creates the object, with the manager that object should use. Optional, so the
        // class still works without the module, until the method is called. In a static method there is no object
        if (typeof target !== "function") {
            Inject(getTransactionManagerToken(contextName))(target, managerProperty);
            Optional()(target, managerProperty);
        }

        const wrapped = async function (this: any, ...args: unknown[]) {
            const manager: VSRepoTransactionManager | undefined =
                this?.[managerProperty] ?? getTransactionManager(getDbClientToken(contextName));

            if (!manager) {
                throw new Error(
                    `VSRepositoryModule is not initialized for ${contextName ? `the context '${contextName}'` : "the default context"}.`,
                );
            }

            return manager.run(() => original.apply(this, args), transactionOptions);
        };

        // keeps the metadata other decorators (@Get, @UseGuards, ...) put on the method, and its name
        for (const key of Reflect.getMetadataKeys(original)) {
            Reflect.defineMetadata(key, Reflect.getMetadata(key, original), wrapped);
        }
        Object.defineProperty(wrapped, "name", { value: original.name, configurable: true });

        descriptor.value = wrapped;
    };
}
