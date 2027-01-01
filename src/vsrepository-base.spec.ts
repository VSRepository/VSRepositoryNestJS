import "reflect-metadata";
import { DynamicModule, Inject, Injectable, Module, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DynamicMethod, VSLogLevel, VSRepoAdapter, VSRepository, type VSRepoAdapterConstructor } from "vsrepo";
import { InjectAdapter } from "./utils.js";
import { VSRepositoryBase } from "./vsrepository-base.js";
import { VSRepositoryModule } from "./vsrepository.module.js";

type User = { id: string; uuid: string; name: string };

class FakeDb {
    constructor(readonly name: string) {}
}

/** Where clauses received by the adapter, in order. */
const calls: { method: string; where: any }[] = [];

class FakeAdapter {
    constructor(
        private readonly db: FakeDb,
        readonly config: Record<string, unknown>,
    ) {}

    getPkName() {
        return "id";
    }

    getEntityReference() {
        return this;
    }

    getDbClient() {
        return this.db;
    }

    runInTransaction(fn: (tx: any) => Promise<any>) {
        return fn(this.db);
    }

    async findOne(where: unknown) {
        calls.push({ method: "findOne", where });
        return null;
    }

    async findMany(where: unknown) {
        calls.push({ method: "findMany", where });
        return [];
    }
}

const FakeAdapterClass = FakeAdapter as unknown as VSRepoAdapterConstructor;

const quiet = { logLevel: VSLogLevel.NONE, validateDynamicMethods: false };

/**
 * Boots an app with a default context (and, optionally, an "other" one). `abortOnError: false`
 * makes initialization failures reject instead of aborting the whole test process.
 */
async function createApp(options: {
    providers: Type[];
    features: DynamicModule[];
    root?: Record<string, unknown>;
    withOtherContext?: boolean;
}) {
    const mainDb = new FakeDb("main");
    const otherDb = new FakeDb("other");

    @Module({ imports: options.features, providers: options.providers })
    class FeatureModule {}

    @Module({
        imports: [
            VSRepositoryModule.forRoot({
                adapter: FakeAdapterClass,
                dbClient: mainDb,
                ...options.root,
            }),
            ...(options.withOtherContext
                ? [
                      VSRepositoryModule.forRoot({
                          adapter: FakeAdapterClass,
                          dbClient: otherDb,
                          contextName: "other",
                      }),
                  ]
                : []),
            FeatureModule,
        ],
    })
    class AppModule {}

    const app = await NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });

    return { app, mainDb, otherDb };
}

describe("VSRepositoryBase", () => {
    let app: Awaited<ReturnType<typeof createApp>>["app"] | undefined;

    beforeEach(() => {
        calls.length = 0;
    });

    afterEach(async () => {
        await app?.close();
        app = undefined;
        VSRepository.setGlobalConfig({}); // some tests set the (static) global config
    });

    describe("adapter injection", () => {
        it("injects the unnamed adapter of forFeature({ config }) when no entityName is given", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>(quiet) {}

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
            });
            app = created.app;

            const repository = app.get(UserRepository);
            await repository.get("1");

            expect(repository.getDbClient()).toBe(created.mainDb);
            expect(calls[0]).toEqual({ method: "findOne", where: { id: "1" } });
        });

        it("injects the named adapter of forFeature({ entityName, config })", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({ ...quiet, entityName: "user" }) {}

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: { tag: "user" } })],
            });
            app = created.app;

            const repository = app.get(UserRepository);

            expect(repository.getAdapter<any>().config).toEqual({ tag: "user" });
            expect(repository.getDbClient()).toBe(created.mainDb);
        });

        it("injects the adapter of the chosen context when entityName and contextName are given", async () => {
            @Injectable()
            class MainRepository extends VSRepositoryBase<User, string>({ ...quiet, entityName: "user" }) {}

            @Injectable()
            class OtherRepository extends VSRepositoryBase<User, string>({
                ...quiet,
                entityName: "user",
                contextName: "other",
            }) {}

            const created = await createApp({
                providers: [MainRepository, OtherRepository],
                features: [
                    VSRepositoryModule.forFeature({ entityName: "user", config: { tag: "main" } }),
                    VSRepositoryModule.forFeature({
                        entityName: "user",
                        config: { tag: "other" },
                        contextName: "other",
                    }),
                ],
                withOtherContext: true,
            });
            app = created.app;

            const main = app.get(MainRepository);
            const other = app.get(OtherRepository);

            expect(main.getDbClient()).toBe(created.mainDb);
            expect(main.getAdapter<any>().config).toEqual({ tag: "main" });
            expect(other.getDbClient()).toBe(created.otherDb);
            expect(other.getAdapter<any>().config).toEqual({ tag: "other", contextName: "other" });
        });

        it("fails to initialize when the adapter it asks for was not provided by a forFeature", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({ ...quiet, entityName: "user" }) {}

            await expect(
                createApp({
                    providers: [UserRepository],
                    features: [VSRepositoryModule.forFeature({ entityName: "audit", config: {} })],
                }),
            ).rejects.toThrow("Nest can't resolve dependencies");
        });

        it("never lets options replace the injected adapter", async () => {
            const intruder = new FakeAdapter(new FakeDb("intruder"), {});

            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({ ...quiet, adapter: intruder } as any) {}

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
            });
            app = created.app;

            expect(app.get(UserRepository).getAdapter()).not.toBe(intruder);
            expect(app.get(UserRepository).getDbClient()).toBe(created.mainDb);
        });
    });

    describe("subclasses", () => {
        it("can declare their own constructor to inject extra dependencies", async () => {
            @Injectable()
            class Clock {
                readonly now = "now";
            }

            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({ ...quiet, entityName: "user" }) {
                constructor(
                    @InjectAdapter("user") adapter: any,
                    @Inject(Clock) readonly clock: Clock,
                ) {
                    super(adapter);
                }
            }

            const created = await createApp({
                providers: [Clock, UserRepository],
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: {} })],
            });
            app = created.app;

            const repository = app.get(UserRepository);

            expect(repository.clock.now).toBe("now");
            expect(repository.getDbClient()).toBe(created.mainDb);
        });
    });

    describe("config precedence", () => {
        it("uses the adapter's pkName unless the options override it", async () => {
            @Injectable()
            class DefaultPk extends VSRepositoryBase<User, string>(quiet) {}

            @Injectable()
            class OverriddenPk extends VSRepositoryBase<User, string>({
                ...quiet,
                pkName: "uuid",
                registerEntity: false,
            }) {}

            const created = await createApp({
                providers: [DefaultPk, OverriddenPk],
                features: [VSRepositoryModule.forFeature({ config: {} })],
            });
            app = created.app;

            await app.get(DefaultPk).get("1");
            await app.get(OverriddenPk).get("1");

            expect(calls.map(c => c.where)).toEqual([{ id: "1" }, { uuid: "1" }]);
        });

        it("merges its mergeConfig over the one of the context instead of replacing it", async () => {
            @Injectable()
            class Inherited extends VSRepositoryBase<User, string>(quiet) {}

            @Injectable()
            class Overridden extends VSRepositoryBase<User, string>({
                ...quiet,
                mergeConfig: { nullBehavior: "ignore" },
                registerEntity: false,
            }) {}

            const created = await createApp({
                providers: [Inherited, Overridden],
                features: [VSRepositoryModule.forFeature({ config: {} })],
                root: { mergeConfig: { undefinedBehavior: "keep", nullBehavior: "keep" } },
            });
            app = created.app;

            // private in VSRepository: there is no getter for it
            expect((app.get(Inherited) as any).mergeConfig).toEqual({
                undefinedBehavior: "keep",
                nullBehavior: "keep",
            });
            expect((app.get(Overridden) as any).mergeConfig).toEqual({
                undefinedBehavior: "keep",
                nullBehavior: "ignore",
            });
        });
    });

    describe("position of the adapter in the constructor", () => {
        @Injectable()
        class Clock {}

        /** TypeScript emits this metadata with `emitDecoratorMetadata`, but Vitest doesn't. */
        const emitTypes = (repository: Type, ...types: unknown[]) =>
            Reflect.defineMetadata("design:paramtypes", types, repository);

        const create = (repository: Type) =>
            createApp({ providers: [Clock, repository], features: [VSRepositoryModule.forFeature({ config: {} })] });

        it("fails on startup when a dependency is in the place of the adapter", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>(quiet) {
                constructor(_clock: any, adapter: any) {
                    super(adapter);
                }
            }
            emitTypes(UserRepository, Clock, VSRepoAdapter);

            @Injectable()
            class ChildRepository extends UserRepository {}

            const message = "the adapter must be the first parameter of the constructor, but the first one is 'Clock'";
            await expect(create(UserRepository)).rejects.toThrow(`UserRepository: ${message}`);
            await expect(create(ChildRepository)).rejects.toThrow(`ChildRepository: ${message}`);
        });

        it("accepts a dependency in the first position when it has its own @Inject", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>(quiet) {
                constructor(
                    @Inject(Clock) readonly clock: any,
                    adapter: any,
                ) {
                    super(adapter);
                }
            }
            emitTypes(UserRepository, Clock, VSRepoAdapter);

            app = (await create(UserRepository)).app;

            expect(app.get(UserRepository).clock).toBeInstanceOf(Clock);
        });

        it.each([
            ["VSRepoAdapter", VSRepoAdapter],
            ["the class of the adapter", FakeAdapter],
            ["an interface", Object],
        ])("accepts the adapter first, typed as %s", async (_, type) => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>(quiet) {
                constructor(
                    adapter: any,
                    readonly clock: any,
                ) {
                    super(adapter);
                }
            }
            emitTypes(UserRepository, type, Clock);

            app = (await create(UserRepository)).app;

            expect(app.get(UserRepository).clock).toBeInstanceOf(Clock);
        });
    });

    describe("lazyDynamicMethods", () => {
        /**
         * Returns a function that counts how many times the methods were resolved. A skipped call
         * (`skipIfResolved`) returns the same object as the last resolution, so it isn't counted.
         */
        const countResolutions = (repository: Type) => {
            const spy = vi.spyOn(repository.prototype as any, "resolveDynamicMethods");
            return () => new Set(spy.mock.results.map(result => result.value)).size;
        };

        it("resolves the dynamic methods once, in the constructor, when the module isn't lazy", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>(quiet) {
                @DynamicMethod() declare findByName: (name: string) => Promise<User[]>;
            }
            const resolutions = countResolutions(UserRepository);

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
            });
            app = created.app;

            expect(resolutions()).toBe(1);
            expect(typeof app.get(UserRepository).findByName).toBe("function");
        });

        it("resolves them once, on module init, when the module sets lazyDynamicMethods", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>(quiet) {
                @DynamicMethod() declare findByName: (name: string) => Promise<User[]>;
            }
            const resolutions = countResolutions(UserRepository);

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
                root: { lazyDynamicMethods: true },
            });
            app = created.app;

            const repository = app.get(UserRepository);
            await repository.findByName("john");

            expect(resolutions()).toBe(1);
            expect(calls[0]).toEqual({ method: "findMany", where: { name: "john" } });
        });

        it("lets the repository options turn it on over a non-lazy module", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({ ...quiet, lazyDynamicMethods: true }) {}
            const resolutions = countResolutions(UserRepository);

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
            });
            app = created.app;

            expect(resolutions()).toBe(1);
        });

        it("lets the repository options turn it off over a lazy module", async () => {
            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({ ...quiet, lazyDynamicMethods: false }) {}
            const resolutions = countResolutions(UserRepository);

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
                root: { lazyDynamicMethods: true },
            });
            app = created.app;

            // only the constructor resolved them: onModuleInit must not resolve them a second time
            expect(resolutions()).toBe(1);
        });

        it("doesn't resolve them again on module init when a lazy subclass resolved them in its constructor", async () => {
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

            @Injectable()
            class UserRepository extends VSRepositoryBase<User, string>({
                validateDynamicMethods: false,
                logLevel: VSLogLevel.WARN,
                lazyDynamicMethods: true,
            }) {
                @DynamicMethod() declare findByName: (name: string) => Promise<User[]>;

                constructor(@Inject(VSRepoAdapter) adapter: VSRepoAdapter<User>) {
                    super(adapter);
                    this.resolveDynamicMethods();
                }
            }
            const resolutions = countResolutions(UserRepository);

            const created = await createApp({
                providers: [UserRepository],
                features: [VSRepositoryModule.forFeature({ config: {} })],
            });
            app = created.app;

            expect(resolutions()).toBe(1);
            expect(warn).not.toHaveBeenCalled();
            expect(typeof app.get(UserRepository).findByName).toBe("function");
        });
    });
});
