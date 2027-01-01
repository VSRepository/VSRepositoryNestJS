import { DynamicModule, Module, Provider } from "@nestjs/common";
import type { Primitive } from "vsrepo";
import { EnableSoftDelete, VSRepoAdapter, VSRepoAdapterConstructor, VSRepository } from "vsrepo";
import { CONTEXT_RESET, FEATURE_OPTIONS } from "./constants.js";
import { createTransactionManager, VSRepoTransactionManager } from "./transaction-manager.js";
import {
    AdapterEntity,
    PartialVSRepositoryModuleOptions,
    ProvidedRepositoryConfig,
    VSRepositoryModuleAsyncOptions,
    VSRepositoryModuleFeatureOptions,
    VSRepositoryModuleOptions,
    VSRepositoryOptionsFactory,
} from "./types.js";
import {
    getAdapterClassToken,
    getAdapterToken,
    getDbClientToken,
    getTransactionManagerToken,
    getVSRepoModuleOptionsToken,
    getVSRepositoryToken,
} from "./utils.js";

/**
 * NestJS module for VSRepository. `forRoot()`/`forRootAsync()` register a context (its db client and
 * adapter class) and `forFeature()` provides the adapter of each entity, so repositories receive
 * them through dependency injection.
 *
 * A **context** is a database: use the default one (no `contextName`), or name each one to work
 * with several in the same application.
 *
 * @example
 * ```typescript
 * *@Module({
 *     imports: [VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: prisma }), UserModule],
 * })
 * export class AppModule {}
 *
 * *@Module({
 *     imports: [VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
 *         entityName: "User",
 *         config: { modelName: "user", pkName: "id" },
 *     })],
 *     providers: [UserRepository],
 * })
 * export class UserModule {}
 * ```
 *
 * @publicApi
 */
@Module({})
export class VSRepositoryModule {
    /**
     * Applies the config of a context to the adapters and the repositories created from now on. `contextName`
     * is a parameter because what the factory of `forRootAsync()` returns doesn't have it.
     */
    private static configureContext<T extends VSRepoAdapterConstructor>(
        options: VSRepositoryModuleOptions<T>,
        contextName: string | undefined,
        resetAdapter: (adapter: VSRepoAdapterConstructor) => void,
    ): T {
        const {
            dbClient: _,
            contextName: _1,
            adapter,
            adapterConfig,
            defaultPropagation: _2,
            provideRepositories: _3,
            ...vsrepoConfig
        } = options;

        resetAdapter(adapter);

        VSRepository.setGlobalConfig(vsrepoConfig, contextName);

        // always set: it is static, so the one of a previous application in the same process would be kept
        adapter.setGlobalConfig?.(adapterConfig ?? {}, contextName);

        return adapter;
    }

    /**
     * Discards what a previous application in the same process left in the (static) context. It is a provider of its
     * own, and not part of `configureContext()`, to run once per application even when the options are request-scoped:
     * resetting on each request would lose the entities registered by the others.
     *
     * The adapter class is only known with the options, so it provides a function that resets each class once.
     */
    private static contextResetProvider(contextName: string | undefined): Provider {
        return {
            provide: CONTEXT_RESET,
            useFactory: () => {
                VSRepository.resetContext(contextName);

                const resetAdapters = new Set<VSRepoAdapterConstructor>();

                return (adapter: VSRepoAdapterConstructor) => {
                    if (resetAdapters.has(adapter)) return;

                    resetAdapters.add(adapter);
                    adapter.resetContext?.(contextName);
                };
            },
        };
    }

    /**
     * Registers a context: its db client, its adapter class and its `VSRepository` config. The module
     * is global, so it is imported once (usually in the root module) and the context is available
     * everywhere.
     *
     * The config is applied through the static `VSRepository.setGlobalConfig()` and
     * `adapter.setGlobalConfig()` when the module initializes, before any repository is created. It only
     * applies to this context, so contexts don't override each other.
     *
     * @param options Adapter class, db client, config and, optionally, the name of the context.
     *
     * @example
     * ```typescript
     * VSRepositoryModule.forRoot({
     *     adapter: Prisma7Adapter,
     *     dbClient: prisma,
     *     logLevel: VSLogLevel.WARN,
     * })
     * ```
     *
     * @publicApi
     */
    static forRoot<T extends VSRepoAdapterConstructor>(options: VSRepositoryModuleOptions<T>): DynamicModule {
        const adapterClassToken = getAdapterClassToken(options.contextName);
        const VSRepoModuleOptionsToken = getVSRepoModuleOptionsToken(options.contextName);
        const dbClientToken = getDbClientToken(options.contextName);
        const transactionManagerToken = getTransactionManagerToken(options.contextName);

        return {
            module: VSRepositoryModule,
            providers: [
                this.contextResetProvider(options.contextName),
                {
                    provide: VSRepoModuleOptionsToken,
                    useValue: options,
                },
                {
                    provide: adapterClassToken,
                    inject: [VSRepoModuleOptionsToken, CONTEXT_RESET],
                    useFactory: (
                        config: VSRepositoryModuleOptions<T>,
                        resetAdapter: (adapter: VSRepoAdapterConstructor) => void,
                    ) => this.configureContext(config, options.contextName, resetAdapter),
                },
                {
                    provide: dbClientToken,
                    inject: [VSRepoModuleOptionsToken],
                    useFactory: (config: VSRepositoryModuleOptions<T>) => config.dbClient,
                },
                {
                    provide: transactionManagerToken,
                    inject: [adapterClassToken, dbClientToken, VSRepoModuleOptionsToken],
                    useFactory: (
                        adapterClass: VSRepoAdapterConstructor,
                        dbClient: unknown,
                        config: VSRepositoryModuleOptions<T>,
                    ) => createTransactionManager(dbClientToken, adapterClass, dbClient, config.defaultPropagation),
                },
            ],
            exports: [adapterClassToken, dbClientToken, VSRepoModuleOptionsToken, transactionManagerToken],
            global: true,
        };
    }

    /**
     * Same as `forRoot()`, but the options come from a factory, so they can depend on other providers
     * (e.g. a config service) and be built asynchronously. The module is global.
     *
     * @param options Where the options come from (`useFactory`, `useClass` or `useExisting`) and,
     * optionally, the name of the context.
     *
     * @example
     * ```typescript
     * VSRepositoryModule.forRootAsync({
     *     imports: [PrismaModule],
     *     inject: [PrismaService],
     *     useFactory: (prisma: PrismaService) => ({
     *         adapter: Prisma7Adapter,
     *         dbClient: prisma,
     *     }),
     * });
     * ```
     *
     * @publicApi
     */
    static forRootAsync<T extends VSRepoAdapterConstructor>(options: VSRepositoryModuleAsyncOptions<T>): DynamicModule {
        const adapterClassToken = getAdapterClassToken(options.contextName);
        const VSRepoModuleOptionsToken = getVSRepoModuleOptionsToken(options.contextName);
        const dbClientToken = getDbClientToken(options.contextName);
        const transactionManagerToken = getTransactionManagerToken(options.contextName);
        const providers: Provider[] = [this.contextResetProvider(options.contextName)];

        if (options.useFactory) {
            providers.push({
                provide: VSRepoModuleOptionsToken,
                useFactory: options.useFactory,
                inject: options.inject ?? [],
            });
        } else if (options.useClass) {
            providers.push(
                {
                    provide: options.useClass,
                    useClass: options.useClass,
                },
                {
                    provide: VSRepoModuleOptionsToken,
                    useFactory: (factory: VSRepositoryOptionsFactory<T>) => factory.createVSRepositoryOptions(),
                    inject: [options.useClass],
                },
            );
        } else if (options.useExisting) {
            providers.push({
                provide: VSRepoModuleOptionsToken,
                useFactory: (factory: VSRepositoryOptionsFactory<T>) => factory.createVSRepositoryOptions(),
                inject: [options.useExisting],
            });
        } else {
            throw new Error("One of useFactory, useClass or useExisting must be provided.");
        }

        providers.push(
            {
                provide: adapterClassToken,
                inject: [VSRepoModuleOptionsToken, CONTEXT_RESET],
                useFactory: (
                    config: PartialVSRepositoryModuleOptions<T>,
                    resetAdapter: (adapter: VSRepoAdapterConstructor) => void,
                ) => this.configureContext(config, options.contextName, resetAdapter),
            },
            {
                provide: dbClientToken,
                inject: [VSRepoModuleOptionsToken],
                useFactory: (config: PartialVSRepositoryModuleOptions<T>) => config.dbClient,
            },
            {
                provide: transactionManagerToken,
                inject: [adapterClassToken, dbClientToken, VSRepoModuleOptionsToken],
                useFactory: (
                    adapterClass: VSRepoAdapterConstructor,
                    dbClient: unknown,
                    config: PartialVSRepositoryModuleOptions<T>,
                ) => createTransactionManager(dbClientToken, adapterClass, dbClient, config.defaultPropagation),
            },
        );

        return {
            module: VSRepositoryModule,
            imports: options.imports ?? [],
            providers,
            exports: [adapterClassToken, dbClientToken, VSRepoModuleOptionsToken, transactionManagerToken],
            global: true,
        };
    }

    /**
     * Registers an adapter for a feature module, using the db client and adapter class of the
     * selected context. The adapter is transaction-aware, so repositories using it participate in
     * active transactions.
     *
     * Set `entityName` to register a named adapter, which can be injected with
     * `@InjectAdapter(entityName)` or selected through `VSRepositoryBase` options. Omit it to
     * register the unnamed adapter, injectable with `@InjectAdapter()` or `VSRepoAdapter`.
     * `contextName` selects a non-default context registered through `forRoot()` or `forRootAsync()`.
     *
     * The `config` is passed to the adapter constructor, with the `contextName`, and takes precedence over
     * the `adapterConfig` of the context.
     *
     * With `provideRepository` (or the context's `provideRepositories`), it also provides a
     * `VSRepository` that uses this adapter, injectable with `@InjectVSRepository(entityName?, contextName?)`.
     * Pass a config object instead of `true` to override the config of the context or to enable soft delete.
     * The repository represents its entity in the context: if the entity also has a repository class of its
     * own, use `false` or `{ registerEntity: false }`.
     *
     * @template A Adapter type, used to type `config`.
     * @template PK Type of the entity's primary key value, used to type `provideRepository.pkName`.
     *
     * @param options Adapter config, optional entity and context names and whether to provide a repository.
     *
     * @example
     * ```typescript
     * VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
     *     entityName: "User",
     *     config: { modelName: "user", pkName: "id" },
     * });
     *
     * VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
     *     config: { modelName: "user", pkName: "id" },
     * });
     *
     * VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
     *     entityName: "User",
     *     config: { modelName: "user", pkName: "id" },
     *     provideRepository: { softDelete: "deletedAt" },
     * });
     * ```
     *
     * @publicApi
     */
    static forFeature<A extends VSRepoAdapter, PK = Primitive>(
        options: VSRepositoryModuleFeatureOptions<A, PK>,
    ): DynamicModule {
        const providers: Provider[] = [];
        const exports = [];

        const adapterToken = getAdapterToken(options.entityName, options.contextName);
        const adapterClassToken = getAdapterClassToken(options.contextName);
        const dbClientToken = getDbClientToken(options.contextName);
        const VSRepoModuleOptionsToken = getVSRepoModuleOptionsToken(options.contextName);
        const transactionManagerToken = getTransactionManagerToken(options.contextName);

        exports.push(adapterToken);

        // Nest's "deep-hash" algorithm identifies a module by its metadata, which doesn't show what the factories below
        // close over: without the options in it, modules with different configs would be taken as the same one
        providers.push({ provide: FEATURE_OPTIONS, useValue: options });

        providers.push({
            provide: adapterToken,
            inject: [adapterClassToken, dbClientToken, transactionManagerToken],
            useFactory: (
                Adapter: VSRepoAdapterConstructor,
                dbClient: any,
                transactionManager: VSRepoTransactionManager,
            ) => {
                const adapter = new Adapter(dbClient, { ...options.config, contextName: options.contextName });

                transactionManager.attach(adapter);

                return adapter;
            },
        });

        if (options.provideRepository !== false) {
            const VSRepositoryToken = getVSRepositoryToken(options.entityName, options.contextName);

            providers.push({
                provide: VSRepositoryToken,
                inject: [VSRepoModuleOptionsToken, adapterToken],
                useFactory: (moduleConfig: VSRepositoryModuleOptions<any>, adapter: A) => {
                    const provide = options.provideRepository ?? moduleConfig.provideRepositories ?? false;

                    if (!provide) return null;

                    const {
                        softDelete,
                        ...config
                    }: ProvidedRepositoryConfig<AdapterEntity<A>, PK> = provide === true ? {} : provide;

                    function capitalize(str: string): string {
                        return str.charAt(0).toUpperCase() + str.slice(1);
                    }

                    const className = `${options.entityName ? capitalize(options.entityName) : "Unnamed"}VSRepository`;

                    const Repository = class extends VSRepository<AdapterEntity<A>, PK> {};
                    Object.defineProperty(Repository, "name", { value: className });

                    if (softDelete) EnableSoftDelete(softDelete === true ? undefined : softDelete)(Repository);

                    return new Repository({ ...config, contextName: options.contextName, adapter });
                },
            });

            exports.push(VSRepositoryToken);
        }

        return {
            module: VSRepositoryModule,
            providers,
            exports,
        };
    }
}
