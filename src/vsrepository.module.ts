import { DynamicModule, Module, Provider } from "@nestjs/common";
import type { Primitive } from "vsrepo";
import { VSRepoAdapter, VSRepoAdapterConstructor, VSRepoGlobalConfig, VSRepository } from "vsrepo";
import { resolveRepositoryConfig } from "./resolve-repository-config.js";
import { createTransactionManager, VSRepoTransactionManager } from "./transaction-manager.js";
import {
    AdapterEntity,
    PartialVSRepositoryModuleOptions,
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
    getVSRepoConfigToken,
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
    private static configureAdapter<T extends VSRepoAdapterConstructor>(options: VSRepositoryModuleOptions<T>): T {
        const {
            dbClient: _,
            contextName: _1,
            lazyConfig,
            adapter,
            adapterConfig,
            defaultPropagation: _2,
            provideRepositories: _3,
            ...vsrepoConfig
        } = options;

        if (!lazyConfig) {
            VSRepository.setGlobalConfig(vsrepoConfig);

            if (adapterConfig !== undefined) {
                adapter.setGlobalConfig?.(adapterConfig);
            }
        }

        return adapter;
    }

    /**
     * Registers a context: its db client, its adapter class and its `VSRepository` config. The module
     * is global, so it is imported once (usually in the root module) and the context is available
     * everywhere.
     *
     * Without `lazyConfig`, the config is applied through the static `VSRepository.setGlobalConfig()`
     * and `adapter.setGlobalConfig()` when the module initializes, before any repository is created.
     * Those are process-wide and each call replaces the previous one, so with several contexts the last
     * one wins: set `lazyConfig: true` on them to leave the static config alone.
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
        const VSRepoConfigToken = getVSRepoConfigToken(options.contextName);
        const transactionManagerToken = getTransactionManagerToken(options.contextName);

        return {
            module: VSRepositoryModule,
            providers: [
                {
                    provide: VSRepoModuleOptionsToken,
                    useValue: options,
                },
                {
                    provide: adapterClassToken,
                    inject: [VSRepoModuleOptionsToken],
                    useFactory: (config: VSRepositoryModuleOptions<T>) => this.configureAdapter(config),
                },
                {
                    provide: dbClientToken,
                    inject: [VSRepoModuleOptionsToken],
                    useFactory: (config: VSRepositoryModuleOptions<T>) => config.dbClient,
                },
                {
                    provide: VSRepoConfigToken,
                    inject: [VSRepoModuleOptionsToken],
                    useFactory: ({
                        adapter: _0,
                        dbClient: _1,
                        adapterConfig: _2,
                        contextName: _3,
                        lazyConfig: _4,
                        defaultPropagation: _5,
                        provideRepositories: _6,
                        ...config
                    }: VSRepositoryModuleOptions<T>): VSRepoGlobalConfig => config,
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
            exports: [
                adapterClassToken,
                dbClientToken,
                VSRepoConfigToken,
                VSRepoModuleOptionsToken,
                transactionManagerToken,
            ],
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
        const VSRepoConfigToken = getVSRepoConfigToken(options.contextName);
        const transactionManagerToken = getTransactionManagerToken(options.contextName);
        const providers = [];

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
                inject: [VSRepoModuleOptionsToken],
                useFactory: (config: PartialVSRepositoryModuleOptions<T>) => this.configureAdapter(config),
            },
            {
                provide: dbClientToken,
                inject: [VSRepoModuleOptionsToken],
                useFactory: (config: PartialVSRepositoryModuleOptions<T>) => config.dbClient,
            },
            {
                provide: VSRepoConfigToken,
                inject: [VSRepoModuleOptionsToken],
                useFactory: ({
                    adapter: _0,
                    dbClient: _1,
                    adapterConfig: _2,
                    lazyConfig: _3,
                    defaultPropagation: _4,
                    provideRepositories: _5,
                    ...config
                }: PartialVSRepositoryModuleOptions<T>): VSRepoGlobalConfig => config,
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
            exports: [
                adapterClassToken,
                dbClientToken,
                VSRepoConfigToken,
                VSRepoModuleOptionsToken,
                transactionManagerToken,
            ],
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
     * The `config` is passed to the adapter constructor. When the context uses `lazyConfig`, its
     * `adapterConfig` is merged first and this feature's `config` takes precedence.
     *
     * With `provideRepository` (or the context's `provideRepositories`), it also provides a
     * `VSRepository` that uses this adapter, injectable with `@InjectVSRepository(entityName?, contextName?)`.
     * Pass a `VSRepoConfig` object instead of `true` to merge it over the config of the context.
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
     *     provideRepository: { logLevel: VSLogLevel.DEBUG },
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

        providers.push({
            provide: adapterToken,
            inject: [adapterClassToken, dbClientToken, VSRepoModuleOptionsToken, transactionManagerToken],
            useFactory: (
                Adapter: VSRepoAdapterConstructor,
                dbClient: any,
                moduleConfig: VSRepositoryModuleOptions<any>,
                transactionManager: VSRepoTransactionManager,
            ) => {
                const adapter = new Adapter(
                    dbClient,
                    moduleConfig.adapterConfig && moduleConfig.lazyConfig
                        ? { ...moduleConfig.adapterConfig, ...options.config }
                        : options.config,
                );

                transactionManager.attach(adapter);

                return adapter;
            },
        });

        if (options.provideRepository !== false) {
            const VSRepositoryToken = getVSRepositoryToken(options.entityName, options.contextName);
            const VSRepoConfigToken = getVSRepoConfigToken(options.contextName);

            providers.push({
                provide: VSRepositoryToken,
                inject: [VSRepoModuleOptionsToken, adapterToken, VSRepoConfigToken],
                useFactory: (
                    moduleConfig: VSRepositoryModuleOptions<any>,
                    adapter: A,
                    globalConfig: VSRepoGlobalConfig,
                ) => {
                    const provide = options.provideRepository ?? moduleConfig.provideRepositories ?? false;

                    if (!provide) return null;

                    function capitalize(str: string): string {
                        return str.charAt(0).toUpperCase() + str.slice(1);
                    }

                    const className = `${options.entityName ? capitalize(options.entityName) : "Unnamed"}VSRepository`;

                    const Repository = class extends VSRepository<AdapterEntity<A>, PK> {};
                    Object.defineProperty(Repository, "name", { value: className });

                    return new Repository({
                        ...resolveRepositoryConfig(globalConfig, typeof provide === "boolean" ? undefined : provide),
                        adapter,
                    });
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
