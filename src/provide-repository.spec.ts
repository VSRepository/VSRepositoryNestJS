import "reflect-metadata";
import { DynamicModule, Injectable, Module, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { VSLogLevel, VSRepository, type VSRepoAdapter, type VSRepoAdapterConstructor } from "vsrepo";
import type { AdapterEntity, VSRepositoryModuleFeatureOptions } from "./types.js";
import { getVSRepoConfigToken, getVSRepositoryToken, InjectVSRepository } from "./utils.js";
import { VSRepositoryModule } from "./vsrepository.module.js";

type User = { id: string; uuid: string; name: string; age: number };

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
}

const FakeAdapterClass = FakeAdapter as unknown as VSRepoAdapterConstructor;

const quiet = { logLevel: VSLogLevel.NONE, validateDynamicMethods: false };

/**
 * Boots an app with a default context (and, optionally, an "other" one). `root` goes into the
 * `forRoot()` of the default context; with `async`, it is registered through `forRootAsync()` instead.
 */
async function createApp(options: {
    features: DynamicModule[];
    providers?: Type[];
    root?: Record<string, unknown>;
    async?: boolean;
    withOtherContext?: boolean;
}) {
    const mainDb = new FakeDb("main");
    const otherDb = new FakeDb("other");
    const rootOptions = { adapter: FakeAdapterClass, dbClient: mainDb, lazyConfig: true, ...quiet, ...options.root };

    @Module({ imports: options.features, providers: options.providers ?? [] })
    class FeatureModule {}

    @Module({
        imports: [
            options.async
                ? VSRepositoryModule.forRootAsync({ useFactory: () => rootOptions })
                : VSRepositoryModule.forRoot(rootOptions),
            ...(options.withOtherContext
                ? [
                      VSRepositoryModule.forRoot({
                          adapter: FakeAdapterClass,
                          dbClient: otherDb,
                          lazyConfig: true,
                          contextName: "other",
                          provideRepositories: true,
                          ...quiet,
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

describe("provideRepository / provideRepositories", () => {
    let app: Awaited<ReturnType<typeof createApp>>["app"] | undefined;

    beforeEach(() => {
        calls.length = 0;
    });

    afterEach(async () => {
        await app?.close();
        app = undefined;
        VSRepository.setGlobalConfig({});
    });

    describe("precedence", () => {
        it("provides null when neither forRoot nor forFeature turn it on", async () => {
            const created = await createApp({
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: {} })],
            });
            app = created.app;

            expect(app.get(getVSRepositoryToken("user"))).toBeNull();
        });

        it("provides a repository for every feature when forRoot sets provideRepositories", async () => {
            const created = await createApp({
                features: [
                    VSRepositoryModule.forFeature({ entityName: "user", config: {} }),
                    VSRepositoryModule.forFeature({ entityName: "audit", config: {} }),
                ],
                root: { provideRepositories: true },
            });
            app = created.app;

            expect(app.get(getVSRepositoryToken("user"))).toBeInstanceOf(VSRepository);
            expect(app.get(getVSRepositoryToken("audit"))).toBeInstanceOf(VSRepository);
        });

        it("lets forFeature turn it on over a forRoot that leaves it off", async () => {
            const created = await createApp({
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: {}, provideRepository: true })],
            });
            app = created.app;

            expect(app.get(getVSRepositoryToken("user"))).toBeInstanceOf(VSRepository);
        });

        it("doesn't register the provider when forFeature sets false, even if forRoot turns it on", async () => {
            @Injectable()
            class UserService {
                constructor(@InjectVSRepository("user") readonly repository: VSRepository<User, string>) {}
            }

            await expect(
                createApp({
                    providers: [UserService],
                    features: [
                        VSRepositoryModule.forFeature({ entityName: "user", config: {}, provideRepository: false }),
                    ],
                    root: { provideRepositories: true },
                }),
            ).rejects.toThrow("Nest can't resolve dependencies");
        });

        it("reads provideRepositories from the options forRootAsync resolves", async () => {
            const created = await createApp({
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: {} })],
                root: { provideRepositories: true },
                async: true,
            });
            app = created.app;

            expect(app.get(getVSRepositoryToken("user"))).toBeInstanceOf(VSRepository);
        });
    });

    describe("the repository", () => {
        it("is injectable with @InjectVSRepository in the module that imports the forFeature", async () => {
            @Injectable()
            class UserService {
                constructor(@InjectVSRepository("user") readonly repository: VSRepository<User, string>) {}
            }

            const created = await createApp({
                providers: [UserService],
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: {}, provideRepository: true })],
            });
            app = created.app;

            const { repository } = app.get(UserService);
            await repository.get("1");

            expect(repository).toBeInstanceOf(VSRepository);
            expect(repository.getDbClient()).toBe(created.mainDb);
            expect(calls[0]).toEqual({ method: "findOne", where: { id: "1" } });
        });

        it("uses the adapter that the same forFeature provides", async () => {
            const created = await createApp({
                features: [
                    VSRepositoryModule.forFeature({
                        entityName: "user",
                        config: { tag: "user" },
                        provideRepository: true,
                    }),
                ],
            });
            app = created.app;

            const repository = app.get<VSRepository<User, string>>(getVSRepositoryToken("user"));

            expect(repository.getAdapter<any>().config).toEqual({ tag: "user" });
        });

        it("of the unnamed adapter is injectable by type, as VSRepository", async () => {
            @Injectable()
            class UserService {
                constructor(readonly repository: VSRepository<User, string>) {}
            }
            // what `emitDecoratorMetadata` emits for the constructor above (vitest doesn't emit it)
            Reflect.defineMetadata("design:paramtypes", [VSRepository], UserService);

            const created = await createApp({
                providers: [UserService],
                features: [VSRepositoryModule.forFeature({ config: {}, provideRepository: true })],
            });
            app = created.app;

            const { repository } = app.get(UserService);

            expect(repository).toBeInstanceOf(VSRepository);
            expect(repository.getDbClient()).toBe(created.mainDb);
        });

        it("is named after the entity, and UnnamedVSRepository for the unnamed adapter", async () => {
            @Injectable()
            class UnnamedService {
                constructor(@InjectVSRepository() readonly repository: VSRepository<User, string>) {}
            }

            const created = await createApp({
                providers: [UnnamedService],
                features: [
                    VSRepositoryModule.forFeature({ entityName: "user", config: {} }),
                    VSRepositoryModule.forFeature({ config: {} }),
                ],
                root: { provideRepositories: true },
            });
            app = created.app;

            expect(app.get(getVSRepositoryToken("user")).constructor.name).toBe("UserVSRepository");
            expect(app.get(UnnamedService).repository.constructor.name).toBe("UnnamedVSRepository");
        });

        it("merges the config object of forFeature over the config of the context", async () => {
            const created = await createApp({
                features: [
                    VSRepositoryModule.forFeature<VSRepoAdapter<User>, string>({
                        entityName: "user",
                        config: {},
                        provideRepository: { pkName: "uuid" },
                    }),
                ],
            });
            app = created.app;

            await app.get<VSRepository<User, string>>(getVSRepositoryToken("user")).get("1");

            expect(calls[0]).toEqual({ method: "findOne", where: { uuid: "1" } });
        });

        it("merges the mergeConfig of forFeature over the one of the context instead of replacing it", async () => {
            const created = await createApp({
                features: [
                    VSRepositoryModule.forFeature({ entityName: "user", config: {}, provideRepository: true }),
                    VSRepositoryModule.forFeature({
                        entityName: "audit",
                        config: {},
                        provideRepository: { mergeConfig: { nullBehavior: "ignore" } },
                    }),
                ],
                root: { mergeConfig: { undefinedBehavior: "keep", nullBehavior: "keep" } },
            });
            app = created.app;

            // private in VSRepository: there is no getter for it
            expect(app.get<any>(getVSRepositoryToken("user")).mergeConfig).toEqual({
                undefinedBehavior: "keep",
                nullBehavior: "keep",
            });
            expect(app.get<any>(getVSRepositoryToken("audit")).mergeConfig).toEqual({
                undefinedBehavior: "keep",
                nullBehavior: "ignore",
            });
        });

        it("belongs to the context of the forFeature", async () => {
            @Injectable()
            class OtherService {
                constructor(@InjectVSRepository("user", "other") readonly repository: VSRepository<User, string>) {}
            }

            const created = await createApp({
                providers: [OtherService],
                features: [VSRepositoryModule.forFeature({ entityName: "user", config: {}, contextName: "other" })],
                withOtherContext: true,
            });
            app = created.app;

            expect(app.get(OtherService).repository.getDbClient()).toBe(created.otherDb);
        });
    });

    describe("module options", () => {
        it.each([false, true])(
            "keeps provideRepositories out of the injected VSRepoGlobalConfig (forRootAsync: %s)",
            async async => {
                const created = await createApp({
                    features: [VSRepositoryModule.forFeature({ config: {} })],
                    root: { provideRepositories: true },
                    async,
                });
                app = created.app;

                expect(app.get(getVSRepoConfigToken())).not.toHaveProperty("provideRepositories");
            },
        );

        it("keeps provideRepositories out of VSRepository.setGlobalConfig() without lazyConfig", async () => {
            const spy = vi.spyOn(VSRepository, "setGlobalConfig");

            const created = await createApp({
                features: [VSRepositoryModule.forFeature({ config: {} })],
                root: { provideRepositories: true, lazyConfig: false },
            });
            app = created.app;

            expect(spy).toHaveBeenCalled();
            expect(spy.mock.calls[0]![0]).not.toHaveProperty("provideRepositories");

            spy.mockRestore();
        });
    });

    // compile-time checks: `tsc` (bun run typecheck) fails if they stop holding
    describe("typing", () => {
        it("infers the entity of an adapter type, and any when it doesn't carry one", () => {
            expectTypeOf<AdapterEntity<VSRepoAdapter<User>>>().toEqualTypeOf<User>();
            expectTypeOf<AdapterEntity<VSRepoAdapter>>().toBeAny();
            expectTypeOf<AdapterEntity<any>>().toBeAny();
        });

        it("checks pkName against the entity and PK of the adapter type", () => {
            const ok: VSRepositoryModuleFeatureOptions<VSRepoAdapter<User>, string>["provideRepository"] = {
                pkName: "uuid",
            };
            const wrongType: VSRepositoryModuleFeatureOptions<VSRepoAdapter<User>, string>["provideRepository"] = {
                // @ts-expect-error age is a number, not a string
                pkName: "age",
            };

            expect([ok, wrongType]).toHaveLength(2);
        });

        it("accepts any pkName when the adapter type is any", () => {
            const options: VSRepositoryModuleFeatureOptions<any, string>["provideRepository"] = { pkName: "uuid" };

            expect(options).toEqual({ pkName: "uuid" });
        });
    });
});
