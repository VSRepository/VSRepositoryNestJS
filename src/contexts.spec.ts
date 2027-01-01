import "reflect-metadata";
import { DynamicModule, Injectable, Module, Scope, Type } from "@nestjs/common";
import { NestFactory, REQUEST } from "@nestjs/core";
import { Prisma7Adapter } from "@vsrepo/prisma7-adapter";
import { EnableSoftDelete, VSLogLevel, VSRepoAdapter, VSRepoErrorType, VSRepository } from "vsrepo";
import { getVSRepositoryToken } from "./utils.js";
import { VSRepositoryBase } from "./vsrepository-base.js";
import { VSRepositoryModule } from "./vsrepository.module.js";

type User = { id: number; name: string; deletedAt: Date | null; posts: Post[] };
type Post = { id: number; title: string; deletedAt: Date | null; author: User | null; comments: Comment[] };
type Comment = { id: number; text: string; removedAt: Date | null };

const scalar = (name: string) => ({ name, kind: "scalar" });
const relation = (name: string, type: string) => ({ name, kind: "object", type });

/** A Prisma Client with only what the adapter reads. `findMany` gets the args of each query. */
function createPrisma() {
    const findMany = vi.fn(async (_args: any) => []);
    const delegate = ($name: string, fields: string[]) => ({
        $name,
        fields: Object.fromEntries(fields.map(field => [field, {}])),
        findMany,
    });

    return {
        user: delegate("User", ["id", "name", "deletedAt"]),
        post: delegate("Post", ["id", "title", "deletedAt"]),
        comment: delegate("Comment", ["id", "text", "removedAt"]),
        $on: vi.fn(),
        _engineConfig: { activeProvider: "postgresql" },
        _runtimeDataModel: {
            models: {
                User: { fields: [scalar("id"), scalar("name"), scalar("deletedAt"), relation("posts", "Post")] },
                Post: {
                    fields: [
                        scalar("id"),
                        scalar("title"),
                        scalar("deletedAt"),
                        relation("author", "User"),
                        relation("comments", "Comment"),
                    ],
                },
                Comment: { fields: [scalar("id"), scalar("text"), scalar("removedAt")] },
            },
        },
    } as any;
}

const userFeature = (options: object = {}) =>
    VSRepositoryModule.forFeature<Prisma7Adapter<User>, number>({
        entityName: "User",
        config: { modelName: "user", pkName: "id" },
        ...options,
    });

const postFeature = (options: object = {}) =>
    VSRepositoryModule.forFeature<Prisma7Adapter<Post>, number>({
        entityName: "Post",
        config: { modelName: "post", pkName: "id" },
        ...options,
    });

/** Effective level of the logger, which is private: there is no getter for it. */
const levelOf = (target: any): VSLogLevel => target.logger.getLogLevel();

describe("contexts and soft delete in loaded relations", () => {
    const apps: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>[] = [];

    async function createApp(imports: DynamicModule[], providers: Type[] = []) {
        @Module({ imports: imports.filter(m => !m.global), providers })
        class FeatureModule {}

        @Module({ imports: [...imports.filter(m => m.global), FeatureModule] })
        class AppModule {}

        const app = await NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
        apps.push(app);

        return app;
    }

    afterEach(async () => {
        await Promise.all(apps.splice(0).map(app => app.close()));
    });

    describe("more than one application in the same process", () => {
        const root = (options: object = {}) =>
            VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: createPrisma(), ...options });

        it("doesn't inherit the adapterConfig of the previous one", async () => {
            const level = (app: (typeof apps)[number]) =>
                levelOf(app.get<VSRepository<User, number>>(getVSRepositoryToken("User")).getAdapter());
            const feature = userFeature({ provideRepository: true });

            const first = await createApp([root({ adapterConfig: { logLevel: VSLogLevel.NONE } }), feature]);
            const second = await createApp([root(), feature]);

            expect(level(first)).toBe(VSLogLevel.NONE);
            expect(level(second)).not.toBe(VSLogLevel.NONE);
        });

        it("lets another repository class represent the same entity, even if the previous one wasn't closed", async () => {
            const options = { entityName: "User", logLevel: VSLogLevel.NONE };

            @Injectable()
            class UserRepository extends VSRepositoryBase<User, number>(options) {}

            @Injectable()
            class FakeUserRepository extends VSRepositoryBase<User, number>(options) {}

            await createApp([root(), userFeature()], [UserRepository]);

            await expect(createApp([root(), userFeature()], [FakeUserRepository])).resolves.toBeDefined();
        });

        it("resets the context once per application when the options are request-scoped", async () => {
            const reset = vi.spyOn(VSRepository, "resetContext");
            const resetAdapter = vi.fn();
            const AdapterWithReset = Object.assign(class extends Prisma7Adapter<User> {}, {
                resetContext: resetAdapter,
            });

            @Injectable({ scope: Scope.REQUEST })
            class UserRepository extends VSRepositoryBase<User, number>({ entityName: "User" }) {}

            const app = await createApp(
                [
                    VSRepositoryModule.forRootAsync({
                        inject: [REQUEST],
                        useFactory: () => ({ adapter: AdapterWithReset, dbClient: createPrisma() }),
                    }),
                    userFeature(),
                ],
                [UserRepository],
            );
            const [first, second] = [await app.resolve(UserRepository), await app.resolve(UserRepository)];
            const resets = reset.mock.calls.length;
            reset.mockRestore();

            expect(first.getDbClient()).not.toBe(second.getDbClient());
            expect(resets).toBe(1);
            expect(resetAdapter).toHaveBeenCalledTimes(1);
        });

        it("calls the optional resetContext() of the adapter in each application, before its setGlobalConfig()", async () => {
            const order: unknown[] = [];
            const AdapterWithReset = Object.assign(class extends Prisma7Adapter<User> {}, {
                resetContext: (contextName?: string) => order.push(["reset", contextName]),
                setGlobalConfig: (_config: object, contextName?: string) => order.push(["config", contextName]),
            });
            const create = () => createApp([root({ adapter: AdapterWithReset, contextName: "other" })]);

            await create();
            await create();

            const once = [
                ["reset", "other"],
                ["config", "other"],
            ];
            expect(order).toEqual([...once, ...once]);
        });
    });

    it("keeps forFeature modules with different configs apart with the deep-hash algorithm", async () => {
        @Injectable()
        class UserRepository extends VSRepositoryBase<User, number>() {}

        @Injectable()
        class PostRepository extends VSRepositoryBase<Post, number>() {}

        @Module({
            imports: [
                VSRepositoryModule.forFeature<Prisma7Adapter<User>>({ config: { modelName: "user", pkName: "id" } }),
            ],
            providers: [UserRepository],
        })
        class UserModule {}

        @Module({
            imports: [
                VSRepositoryModule.forFeature<Prisma7Adapter<Post>>({ config: { modelName: "post", pkName: "id" } }),
            ],
            providers: [PostRepository],
        })
        class PostModule {}

        @Module({
            imports: [
                VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: createPrisma() }),
                UserModule,
                PostModule,
            ],
        })
        class AppModule {}

        const app = await NestFactory.createApplicationContext(AppModule, {
            logger: false,
            abortOnError: false,
            moduleIdGeneratorAlgorithm: "deep-hash",
        });
        apps.push(app);

        expect(app.get(UserRepository).getAdapter().getEntityReference?.()).toBe("User");
        expect(app.get(PostRepository).getAdapter().getEntityReference?.()).toBe("Post");
    });

    describe("contexts", () => {
        const roots = (async: boolean) => {
            const root = (logLevel: VSLogLevel, adapterLevel: VSLogLevel) => ({
                adapter: Prisma7Adapter,
                dbClient: createPrisma(),
                logLevel,
                adapterConfig: { logLevel: adapterLevel },
            });
            const main = root(VSLogLevel.NONE, VSLogLevel.ERROR);
            const other = root(VSLogLevel.ERROR, VSLogLevel.NONE);

            return async
                ? [
                      VSRepositoryModule.forRootAsync({ useFactory: () => main }),
                      VSRepositoryModule.forRootAsync({ useFactory: () => other, contextName: "other" }),
                  ]
                : [VSRepositoryModule.forRoot(main), VSRepositoryModule.forRoot({ ...other, contextName: "other" })];
        };

        it.each([false, true])("keeps the configs of each context apart (forRootAsync: %s)", async async => {
            const app = await createApp([
                ...roots(async),
                userFeature({ provideRepository: true }),
                userFeature({ provideRepository: true, contextName: "other" }),
            ]);

            const main = app.get<VSRepository<User, number>>(getVSRepositoryToken("User"));
            const other = app.get<VSRepository<User, number>>(getVSRepositoryToken("User", "other"));

            expect([levelOf(main), levelOf(main.getAdapter())]).toEqual([VSLogLevel.NONE, VSLogLevel.ERROR]);
            expect([levelOf(other), levelOf(other.getAdapter())]).toEqual([VSLogLevel.ERROR, VSLogLevel.NONE]);
        });

        it("lets the config of forFeature win over the adapterConfig of the context", async () => {
            const app = await createApp([
                ...roots(false),
                userFeature({
                    config: { modelName: "user", pkName: "id", logLevel: VSLogLevel.NONE },
                    provideRepository: true,
                }),
            ]);

            expect(levelOf(app.get<VSRepository<User, number>>(getVSRepositoryToken("User")).getAdapter())).toBe(
                VSLogLevel.NONE,
            );
        });

        it("puts a repository in the context of its adapter, with or without VSRepositoryBase", async () => {
            @Injectable()
            class BaseRepository extends VSRepositoryBase<User, number>() {}

            @Injectable()
            class PlainRepository extends VSRepository<User, number> {
                constructor(adapter: VSRepoAdapter<User>) {
                    super({ adapter, registerEntity: false });
                }
            }
            // what `emitDecoratorMetadata` emits for the constructor above (vitest doesn't emit it)
            Reflect.defineMetadata("design:paramtypes", [VSRepoAdapter], PlainRepository);

            const app = await createApp(
                [...roots(false), userFeature({ entityName: undefined, contextName: "other" })],
                [BaseRepository, PlainRepository],
            );

            expect(levelOf(app.get(BaseRepository))).toBe(VSLogLevel.ERROR);
            expect(levelOf(app.get(PlainRepository))).toBe(VSLogLevel.ERROR);
        });

        it("fails when a repository of a context receives the unnamed adapter of another one", async () => {
            @Injectable()
            class OtherRepository extends VSRepositoryBase<User, number>({ contextName: "other" }) {}

            const unnamed = (contextName?: string) => userFeature({ entityName: undefined, contextName });

            await expect(createApp([...roots(false), unnamed()], [OtherRepository])).rejects.toThrow(
                "OtherRepository: expected an adapter of the context 'other', but received one of the default context",
            );
            await expect(createApp([...roots(false), unnamed("other")], [OtherRepository])).resolves.toBeDefined();
        });

        it("lets two contexts have a model with the same name", async () => {
            @Injectable()
            class MainRepository extends VSRepositoryBase<User, number>({ entityName: "User" }) {}

            @Injectable()
            class OtherRepository extends VSRepositoryBase<User, number>({
                entityName: "User",
                contextName: "other",
            }) {}

            await expect(
                createApp(
                    [...roots(false), userFeature(), userFeature({ contextName: "other" })],
                    [MainRepository, OtherRepository],
                ),
            ).resolves.toBeDefined();
        });
    });

    describe("provideRepository", () => {
        const root = (prisma: any, options: object = {}) =>
            VSRepositoryModule.forRoot({
                adapter: Prisma7Adapter,
                dbClient: prisma,
                logLevel: VSLogLevel.NONE,
                adapterConfig: { logLevel: VSLogLevel.NONE },
                ...options,
            });

        const repositoryOf = <E>(app: Awaited<ReturnType<typeof createApp>>, name: string) =>
            app.get<VSRepository<E, number>>(getVSRepositoryToken(name));

        it("enables soft delete on the field given in softDelete", async () => {
            const prisma = createPrisma();
            const app = await createApp([
                root(prisma),
                userFeature({ provideRepository: { softDelete: "deletedAt" } }),
                postFeature({ provideRepository: true }),
            ]);

            await repositoryOf<User>(app, "User").find();
            await repositoryOf<Post>(app, "Post").find();

            expect(prisma.user.findMany.mock.calls.map(([args]: any) => args.where)).toEqual([
                { AND: [{ deletedAt: null }] },
                {},
            ]);
        });

        it("uses the softDeleteField of the context with softDelete: true", async () => {
            const prisma = createPrisma();
            const app = await createApp([
                root(prisma, { softDeleteField: "deletedAt" }),
                userFeature({ provideRepository: { softDelete: true } }),
            ]);

            await repositoryOf<User>(app, "User").find();

            expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ AND: [{ deletedAt: null }] });
        });

        it("applies see to the relations, through several provided repositories", async () => {
            const prisma = createPrisma();
            const app = await createApp([
                root(prisma),
                userFeature({ provideRepository: { relationsConfig: { posts: { see: "active" } } } }),
                postFeature({
                    provideRepository: { softDelete: "deletedAt", relationsConfig: { comments: { see: "active" } } },
                }),
                VSRepositoryModule.forFeature<Prisma7Adapter<Comment>, number>({
                    entityName: "Comment",
                    config: { modelName: "comment", pkName: "id" },
                    provideRepository: { softDelete: "removedAt" },
                }),
            ]);

            await repositoryOf<User>(app, "User").find({}, { relations: { posts: { comments: true } } });

            expect(prisma.user.findMany.mock.calls[0][0].include).toEqual({
                posts: {
                    where: { AND: [{ deletedAt: null }] },
                    include: { comments: { where: { AND: [{ removedAt: null }] } } },
                },
            });
        });

        it("rejects see on a relation whose provided repository has no soft delete", async () => {
            const app = await createApp([
                root(createPrisma()),
                userFeature({ provideRepository: { relationsConfig: { posts: { see: "active" } } } }),
                postFeature({ provideRepository: true }),
            ]);

            await expect(
                repositoryOf<User>(app, "User").find({}, { relations: { posts: true } }),
            ).rejects.toMatchObject({ type: VSRepoErrorType.RELATIONS });
        });

        describe("with a repository class of the same entity", () => {
            @Injectable()
            @EnableSoftDelete("deletedAt")
            class PostRepository extends VSRepositoryBase<Post, number>({ entityName: "Post" }) {}

            it("fails to initialize, since both represent the entity", async () => {
                await expect(
                    createApp([root(createPrisma(), { provideRepositories: true }), postFeature()], [PostRepository]),
                ).rejects.toThrow("set 'registerEntity: false' in one of them");
            });

            it.each([false, { registerEntity: false }])("works with provideRepository: %j", async provideRepository => {
                const prisma = createPrisma();
                const app = await createApp(
                    [
                        root(prisma, { provideRepositories: true }),
                        userFeature({ provideRepository: { relationsConfig: { posts: { see: "active" } } } }),
                        postFeature({ provideRepository }),
                    ],
                    [PostRepository],
                );

                await repositoryOf<User>(app, "User").find({}, { relations: { posts: true } });

                expect(prisma.user.findMany.mock.calls[0][0].include).toEqual({
                    posts: { where: { AND: [{ deletedAt: null }] } },
                });
            });
        });
    });
});
