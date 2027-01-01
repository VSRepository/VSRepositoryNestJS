import { Inject, Injectable, OnModuleInit } from "@nestjs/common";
import { VSRepoAdapter, VSRepoOrmTypes, VSRepository } from "vsrepo";
import { getAdapterToken, InjectAdapter } from "./utils.js";
import { VSRepositoryBaseConstructor, VSRepositoryBaseOptions } from "./types.js";

/**
 * Throws when the first constructor parameter of a repository isn't the adapter but would receive it: a subclass
 * inherits the `@Inject()` of the base class by position, so Nest would inject the adapter in place of the dependency.
 */
function assertAdapterIsFirstParameter(repository: object, adapterToken: unknown, adapter: unknown): void {
    const type: unknown = Reflect.getMetadata("design:paramtypes", repository)?.[0];

    // interfaces and union types are emitted as `Object`, which says nothing about the parameter
    if (typeof type !== "function" || type === Object) return;
    if (type === VSRepoAdapter || type.prototype instanceof VSRepoAdapter || adapter instanceof type) return;

    // where `@Inject()` stores the tokens; the last one of an index wins, and a subclass can have its own
    const dependencies: { index: number; param: unknown }[] = Reflect.getMetadata("self:paramtypes", repository) ?? [];
    if (dependencies.findLast(dependency => dependency.index === 0)?.param !== adapterToken) return;

    const { name } = repository as { name: string };
    throw new Error(
        `${name}: the adapter must be the first parameter of the constructor, but the first one is '${type.name}', which ` +
            `would receive the adapter. Move the adapter to the first position, or use @Inject(${type.name}) in this parameter.`,
    );
}

/**
 * Throws when the adapter isn't of the context the repository asks for. The token of the unnamed adapter is the same
 * in every context, so without this the repository would silently use the database of another one.
 */
function assertAdapterContext(repositoryName: string, contextName: string | undefined, adapter: VSRepoAdapter): void {
    if (!contextName || !adapter.getContextName) return;

    const actual = adapter.getContextName();
    if (actual === contextName) return;

    throw new Error(
        `${repositoryName}: expected an adapter of the context '${contextName}', but received one of ` +
            `${actual ? `the context '${actual}'` : "the default context"}. Import a forFeature() with ` +
            `contextName: '${contextName}' in its module, and use entityName if the module has adapters of other contexts.`,
    );
}

/**
 * Creates a base class for repositories, to `extend` instead of `VSRepository`. It injects the
 * adapter, so the repository needs no constructor and no `@Inject`, and it resolves the
 * `@DynamicMethod`/`@QueryMethod` fields on module init when `lazyDynamicMethods` is on.
 *
 * - The config comes from the module (`forRoot`), and the options passed here win over it.
 * - The adapter is always the injected one.
 * - A subclass that overrides `onModuleInit` must call `super.onModuleInit()` or
 *   `this.resolveDynamicMethods({ skipIfResolved: true })`; otherwise the dynamic methods are never resolved when `lazyDynamicMethods` is on.
 * - A subclass that declares its own constructor receives the adapter, as the first parameter, and passes it to
 *   `super(adapter)`.
 *
 * @template E Entity type managed by the repository.
 * @template PK Type of the entity's primary key value.
 * @template Orm ORM types of the adapter.
 *
 * @param options `VSRepoConfig` options of the repository and which adapter to inject.
 *
 * @example
 * ```typescript
 * *@Injectable()
 * export class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {
 *     *@DynamicMethod()
 *     declare findByName: (name: string) => Promise<User[]>;
 * }
 * ```
 *
 * @publicApi
 */
export function VSRepositoryBase<E, PK, Orm extends VSRepoOrmTypes = VSRepoOrmTypes>(
    options?: VSRepositoryBaseOptions<E, PK>,
): VSRepositoryBaseConstructor<E, PK, Orm> {
    const { contextName, entityName, ...config } = options ?? {};

    const AdapterDecorator = () => (entityName ? InjectAdapter(entityName, contextName) : Inject(VSRepoAdapter));

    @Injectable()
    class Base extends VSRepository<E, PK, Orm> implements OnModuleInit {
        constructor(@AdapterDecorator() adapter: VSRepoAdapter<E>) {
            assertAdapterIsFirstParameter(new.target, getAdapterToken(entityName, contextName), adapter);
            assertAdapterContext(new.target.name, contextName, adapter);
            super({ ...config, contextName, adapter });
        }

        onModuleInit(): void {
            this.resolveDynamicMethods({ skipIfResolved: true });
        }
    }
    return Base;
}
