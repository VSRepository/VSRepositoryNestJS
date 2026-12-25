import type { DynamicModule, Type } from "@nestjs/common";
import type {
    Primitive,
    VSRepoAdapter,
    VSRepoAdapterConstructor,
    VSRepoConfig,
    VSRepoGlobalConfig,
    VSRepoOrmTypes,
    VSRepository,
    VSRepoTransactionOptions,
} from "vsrepo";
import type { VSRepoPropagation } from "./vsrepo-propagation.enum.js";

/**
 * Options of `VSRepositoryModule.forRoot()`. Besides the fields below, it accepts every
 * `VSRepoGlobalConfig` option (`logLevel`, `lazyDynamicMethods`, `vsPlaceholders`, `mergeConfig`,
 * `softDeleteField`, ...), which configure the repositories of the context.
 *
 * @template T Adapter class used by the context.
 *
 * @publicApi
 */
export interface VSRepositoryModuleOptions<T extends VSRepoAdapterConstructor> extends VSRepoGlobalConfig {
    /** Adapter class used by every repository of the context, e.g. `Prisma7Adapter`. */
    adapter: T;
    /**
     * Global config of the adapters of the context, typed from the argument of the adapter's static
     * `setGlobalConfig`, which receives it. The config an adapter gets in `forFeature()` wins over it.
     */
    adapterConfig?: T extends { setGlobalConfig(config: infer C, contextName?: string): void } ? C : undefined;
    /** Db client the adapters work on, typed from the first argument of the adapter's constructor. */
    dbClient: ConstructorParameters<T>[0];
    /** Name of the context. Omit it for the default context; give each extra context a distinct name. */
    contextName?: string;
    /**
     * Propagation used by `@Transactional()` and `VSRepoTransactionManager.run()` of this context
     * when the call doesn't pass `propagation`.
     *
     * @default VSRepoPropagation.NESTED
     */
    defaultPropagation?: VSRepoPropagation | `${VSRepoPropagation}`;
    /**
     * When `true`, every `forFeature()` of this context also provides a `VSRepository` for its
     * adapter, injectable with `@InjectVSRepository(entityName?, contextName?)`. A `forFeature()` can
     * override it with its own `provideRepository`.
     *
     * @default false
     */
    provideRepositories?: boolean;
}

/**
 * What the factory of `VSRepositoryModule.forRootAsync()` returns.
 *
 * @template T Adapter class used by the context.
 *
 * @publicApi
 */
export interface PartialVSRepositoryModuleOptions<T extends VSRepoAdapterConstructor> extends Omit<
    VSRepositoryModuleOptions<T>,
    "contextName"
> {}

/**
 * @publicApi
 */
export type MaybePromise<T> = T | Promise<T>;

/**
 * Contract of the class given to `forRootAsync({ useClass })` or `forRootAsync({ useExisting })`.
 *
 * @template T Adapter class used by the context.
 *
 * @publicApi
 */
export interface VSRepositoryOptionsFactory<T extends VSRepoAdapterConstructor> {
    /** Builds the module options. */
    createVSRepositoryOptions(): MaybePromise<PartialVSRepositoryModuleOptions<T>>;
}

/**
 * Options of `VSRepositoryModule.forRootAsync()`.
 *
 * @template T Adapter class used by the context.
 *
 * @publicApi
 */
export interface VSRepositoryModuleAsyncOptions<T extends VSRepoAdapterConstructor> {
    /** Name of the context. Omit it for the default context. */
    contextName?: string;
    /** Modules whose providers `inject` and `useClass` need. */
    imports?: DynamicModule["imports"];
    /** Providers injected as the arguments of `useFactory`. */
    inject?: any[];
    /** Factory that builds the module options. */
    useFactory?: (...args: any[]) => MaybePromise<PartialVSRepositoryModuleOptions<T>>;
    /** Class that implements `VSRepositoryOptionsFactory`. */
    useClass?: Type<VSRepositoryOptionsFactory<T>>;
    /** Already provided class that implements `VSRepositoryOptionsFactory`, to be reused. */
    useExisting?: Type<VSRepositoryOptionsFactory<T>>;
}

/**
 * Options of `VSRepoTransactionManager.run()`: the `VSRepoTransactionOptions` of the transaction
 * (except `db`, which the manager chooses from the propagation) plus its propagation.
 *
 * @template T ORM types, used to type `adapterOptions`.
 *
 * @publicApi
 */
export interface TransactionRunOptions<T extends VSRepoOrmTypes = VSRepoOrmTypes> extends Omit<
    VSRepoTransactionOptions<T>,
    "db"
> {
    /**
     * What to do when the context already has an active transaction, and when it doesn't.
     *
     * Defaults to the `defaultPropagation` of the context, which is `VSRepoPropagation.NESTED` unless changed.
     */
    propagation?: VSRepoPropagation | `${VSRepoPropagation}`;
}

/**
 * Options of `@Transactional()`: the options of `VSRepoTransactionManager.run()` plus the context
 * it runs in.
 *
 * @template T ORM types, used to type `adapterOptions`.
 *
 * @publicApi
 */
export interface TransactionalOptions<T extends VSRepoOrmTypes = VSRepoOrmTypes> extends TransactionRunOptions<T> {
    /** Context whose repositories take part in the transaction. Defaults to the default context. */
    contextName?: string;
}

/**
 * Type of the class returned by `VSRepositoryBase()`: a `VSRepository` that also implements
 * `onModuleInit`. Its constructor receives the injected adapter, which matters only to subclasses
 * that declare their own constructor.
 *
 * @template E Entity type managed by the repository.
 * @template PK Type of the entity's primary key value.
 * @template Orm ORM types of the adapter.
 *
 * @publicApi
 */
export interface VSRepositoryBaseConstructor<E, PK, Orm extends VSRepoOrmTypes = VSRepoOrmTypes> extends Function {
    new (adapter: VSRepoAdapter<E>): VSRepository<E, PK, Orm> & { onModuleInit(): void };
}

/**
 * Options of `VSRepositoryBase()`: any `VSRepoConfig` option except `adapter` (which is always the
 * injected one), plus which adapter to inject.
 *
 * @template T Entity type managed by the repository.
 * @template K Type of the entity's primary key value.
 *
 * @publicApi
 */
export type VSRepositoryBaseOptions<T, K> = Omit<Partial<VSRepoConfig<T, K>>, "adapter"> & {
    /**
     * Name the adapter was given in `forFeature({ entityName, config })`. Omit it to inject the
     * unnamed adapter of `forFeature({ config })`.
     */
    entityName?: string;
    /**
     * Context of the adapter and of the repository. Omit for the default context.
     */
    contextName?: string;
};

/**
 * Entity type of an adapter, e.g. `AdapterEntity<Prisma7Adapter<User>>` is `User`. It is `any`
 * when the adapter type doesn't carry its entity.
 *
 * @template A Adapter type.
 *
 * @publicApi
 */
export type AdapterEntity<A extends VSRepoAdapter> = A extends VSRepoAdapter<infer E> ? E : any;

/**
 * Config of the `VSRepository` that `forFeature({ provideRepository })` provides: any `VSRepoConfig`
 * option except `adapter` and `contextName` (which come from the `forFeature()`), plus `softDelete`.
 *
 * @template E Entity type managed by the repository.
 * @template PK Type of the entity's primary key value.
 *
 * @publicApi
 */
export type ProvidedRepositoryConfig<E, PK> = Omit<VSRepoConfig<E, PK>, "adapter" | "contextName"> & {
    /**
     * Enables soft delete, as `@EnableSoftDelete` does on a class: pass the name of the field, or `true` to
     * use the `softDeleteField` of the context.
     *
     * @default false
     */
    softDelete?: boolean | (keyof E & string) | (string & {});
};

/**
 * Options for `VSRepositoryModule.forFeature()`.
 *
 * The adapter type parameter determines the type of `config`. Provide `entityName` to register a
 * named adapter that can be injected by entity name, or omit it to register the context's unnamed
 * adapter. `contextName` selects the context registered with `forRoot()` or `forRootAsync()`.
 *
 * @template A Adapter type registered by `forRoot()`.
 * @template PK Type of the entity's primary key value, used to type `provideRepository.pkName`.
 *
 * @publicApi
 */
export interface VSRepositoryModuleFeatureOptions<A extends VSRepoAdapter, PK = Primitive> {
    /**
     * Constructor config for this adapter, typed from `A["configType"]`. Its `contextName`, if the adapter
     * has one, is always the one of this `forFeature()`.
     */
    config: NonNullable<A["configType"]>;
    /** Optional entity name used to register and inject this adapter. */
    entityName?: string;
    /** Optional context name. Omit it to use the default context. */
    contextName?: string;
    /**
     * Also provides a `VSRepository` for this adapter, injectable with `@InjectVSRepository(entityName?, contextName?)`.
     * Overrides the `provideRepositories` of the context:
     *
     * - `true`: provides it with the `VSRepository` config of the context;
     * - an object: provides it with this config, which wins over the config of the context;
     * - `false`: doesn't register the repository token at all;
     * - omitted: follows `provideRepositories` (and resolves to `null` when it is off).
     *
     * The repository represents its entity in the context (`registerEntity`), so an entity that also has a
     * repository class of its own needs `false` or `{ registerEntity: false }` here.
     */
    provideRepository?: boolean | ProvidedRepositoryConfig<AdapterEntity<A>, PK>;
}
