import "reflect-metadata";
import { Inject, Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { VSLogLevel, VSRepository, type VSRepoAdapterConstructor } from "vsrepo";
import { transactionStorage, VSRepoTransactionManager } from "./transaction-manager.js";
import { VSRepoPropagation } from "./vsrepo-propagation.enum.js";
import { Transactional } from "./transactional.decorator.js";
import { InjectAdapter } from "./utils.js";
import { VSRepositoryModule } from "./vsrepository.module.js";

type User = { id: string; name: string };
type FakeTx = { kind: "tx"; id: string };

/** Fake db client: opens fake transactions and nested ones (save points), logging what happens. */
class FakeDb {
    readonly kind = "root";
    readonly events: string[] = [];
    private nextTx = 1;
    private readonly nextSavepoint = new Map<string, number>();
    private readonly owners = new WeakMap<object, string>();

    constructor(readonly name: string) {}

    /** Opens a transaction from the root client, or a save point when `db` is a transaction. */
    open<R>(db: FakeDb | FakeTx, fn: (tx: FakeTx) => Promise<R>): Promise<R> {
        if (db instanceof FakeDb) {
            const tx: FakeTx = { kind: "tx", id: `${this.name}-tx${this.nextTx++}` };
            return this.run(tx, `begin ${tx.id}`, `commit ${tx.id}`, `rollback ${tx.id}`, fn);
        }

        const n = (this.nextSavepoint.get(db.id) ?? 0) + 1;
        this.nextSavepoint.set(db.id, n);
        const tx: FakeTx = { kind: "tx", id: `${db.id}-sp${n}` };
        return this.run(tx, `savepoint ${tx.id}`, `release ${tx.id}`, `rollback-to ${tx.id}`, fn);
    }

    private async run<R>(
        tx: FakeTx,
        begin: string,
        commit: string,
        rollback: string,
        fn: (tx: FakeTx) => Promise<R>,
    ): Promise<R> {
        this.owners.set(tx, this.name);
        this.events.push(begin);

        try {
            const result = await fn(tx);
            this.events.push(commit);
            return result;
        } catch (err) {
            this.events.push(rollback);
            throw err;
        }
    }
}

/** Options received by every adapter call, in order. */
const calls: { method: string; options: any }[] = [];
/** What the static `execInTransaction()` received, in order. */
const execCalls: { db: unknown; options: any }[] = [];
/** The db client of the adapter of the test. */
let mainDb: FakeDb;

class FakeAdapter {
    constructor(
        private readonly db: FakeDb,
        _config: object,
    ) {}

    static execInTransaction<R>(db: FakeDb | FakeTx, fn: (tx: FakeTx) => Promise<R>, options?: unknown): Promise<R> {
        execCalls.push({ db, options });
        return mainDb.open(db, fn);
    }

    getPkName() {
        return "id";
    }

    getEntityReference() {
        return this;
    }

    getDbClient() {
        return this.db;
    }

    runInTransaction(fn: (tx: any) => Promise<any>, options?: { db?: FakeDb | FakeTx }) {
        const db = options?.db ?? this.db;
        // a root client given in `db` opens the transaction itself, so the test sees which client was used
        return (db instanceof FakeDb ? db : this.db).open(db, fn);
    }

    async findOne(_where: unknown, options: any) {
        calls.push({ method: "findOne", options });
        return null;
    }
}

const FakeAdapterClass = FakeAdapter as unknown as VSRepoAdapterConstructor;

/** What the static `detachDbClient()` received, in order. */
const detachCalls: unknown[] = [];

/**
 * Adapter of an ORM with an implicit transaction context (like MikroORM): it implements `detachDbClient()`, which
 * returns a fresh root client named `detached`, so a transaction opened from it is a new one (`begin`).
 */
class DetachingFakeAdapter extends FakeAdapter {
    static detachDbClient(db: FakeDb | FakeTx): FakeDb {
        detachCalls.push(db);
        return new FakeDb("detached");
    }
}

const DetachingFakeAdapterClass = DetachingFakeAdapter as unknown as VSRepoAdapterConstructor;

@Injectable()
class UserRepository extends VSRepository<User, string> {
    constructor(@InjectAdapter("user") adapter: any) {
        super({ adapter, logLevel: VSLogLevel.NONE });
    }
}

/**
 * Where a call ran: the transaction it used, `root` when it used the db client, or the name of another root client
 * (e.g. `detached`).
 */
const where = (call: { options: any }) => {
    const db = call.options.db;
    if (db.kind !== "root") return db.id;
    return db === mainDb ? "root" : db.name;
};
const ran = () => calls.map(where);

@Injectable()
class Service {
    constructor(@Inject(UserRepository) readonly users: UserRepository) {}

    /** Runs `inner` from inside a transaction, swallowing its error, with calls before and after it. */
    @Transactional()
    async outer(inner: (service: Service) => Promise<unknown>) {
        await this.users.get("before");
        try {
            await inner(this);
        } catch (err) {
            await this.users.get(`caught:${(err as Error).message}`);
        }
        await this.users.get("after");
    }

    @Transactional({ propagation: VSRepoPropagation.REQUIRED })
    async required() {
        await this.users.get("inner");
    }

    @Transactional({ propagation: VSRepoPropagation.REQUIRES_NEW })
    async requiresNew(fail = false) {
        await this.users.get("inner");
        if (fail) throw new Error("boom");
    }

    @Transactional({ propagation: VSRepoPropagation.NESTED })
    async nested(fail = false) {
        await this.users.get("inner");
        if (fail) throw new Error("boom");
    }

    @Transactional({ propagation: VSRepoPropagation.NESTED })
    async nestedTwice() {
        await this.users.get("middle");
        await this.nested();
        await this.users.get("middle-after");
    }

    @Transactional({ propagation: "NESTED" })
    async nestedByString() {
        await this.users.get("inner");
    }

    @Transactional({ propagation: VSRepoPropagation.SUPPORTS })
    async supports() {
        await this.users.get("inner");
    }

    @Transactional({ propagation: VSRepoPropagation.MANDATORY })
    async mandatory() {
        await this.users.get("inner");
    }

    @Transactional({ propagation: VSRepoPropagation.NEVER })
    async never() {
        await this.users.get("inner");
    }

    @Transactional({ propagation: VSRepoPropagation.NOT_SUPPORTED })
    async notSupported() {
        await this.users.get("inner");
    }

    /** Runs `inner` from a `NOT_SUPPORTED` method, with calls before and after it. */
    @Transactional({ propagation: VSRepoPropagation.NOT_SUPPORTED })
    async notSupportedAround(inner: (service: Service) => Promise<unknown>) {
        await this.users.get("ns-before");
        await inner(this);
        await this.users.get("ns-after");
    }

    /** `repository.transaction()` without `db`, from a `NOT_SUPPORTED` method. */
    @Transactional({ propagation: VSRepoPropagation.NOT_SUPPORTED })
    async notSupportedRepositoryTransaction() {
        await this.users.transaction(async tx => {
            await this.users.get("inner", { db: tx });
        });
    }

    @Transactional({
        propagation: VSRepoPropagation.NESTED,
        isolationLevel: "Serializable",
        timeoutMs: 50,
        adapterOptions: { flag: true },
    })
    async nestedWithOptions() {
        await this.users.get("inner");
    }

    @Transactional({ propagation: VSRepoPropagation.REQUIRES_NEW, isolationLevel: "Serializable", timeoutMs: 50 })
    async requiresNewWithOptions() {
        await this.users.get("inner");
    }

    @Transactional({ isolationLevel: "Serializable", propagation: VSRepoPropagation.REQUIRED })
    async joinWithOptions() {
        await this.users.get("inner");
    }

    /** No `propagation`: uses the default of the context. */
    @Transactional()
    async plain() {
        await this.users.get("inner");
    }

    /** `repository.transaction()` with `db` inside the scope: the adapter opens it as asked. */
    @Transactional()
    async repositoryTransaction(db: "active" | "root") {
        await this.users.transaction(
            async tx => {
                await this.users.get("inner", { db: tx });
            },
            { db: db === "active" ? this.users.getDbClient() : mainDb },
        );
        await this.users.get("after");
    }
}

@Module({
    imports: [VSRepositoryModule.forFeature({ entityName: "user", config: {} })],
    providers: [UserRepository, Service],
})
class FeatureModule {}

describe("@Transactional propagation", () => {
    let app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;
    let service: Service;

    beforeEach(async () => {
        calls.length = 0;
        execCalls.length = 0;
        mainDb = new FakeDb("main");

        @Module({
            imports: [VSRepositoryModule.forRoot({ adapter: FakeAdapterClass, dbClient: mainDb }), FeatureModule],
        })
        class AppModule {}

        app = await NestFactory.createApplicationContext(AppModule, { logger: false });
        service = app.get(Service);
    });

    afterEach(async () => {
        await app.close();
    });

    describe("REQUIRED", () => {
        it("joins the active transaction", async () => {
            await service.outer(s => s.required());

            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "main-tx1", "main-tx1"]);
        });
    });

    describe("REQUIRES_NEW", () => {
        it("opens an independent transaction from the db client, and goes back to the outer one", async () => {
            await service.outer(s => s.requiresNew());

            expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "commit main-tx2", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "main-tx2", "main-tx1"]);
            expect(execCalls[1]?.db).toBe(mainDb);
        });

        it("rolls back only the new transaction when it throws", async () => {
            await service.outer(s => s.requiresNew(true));

            expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "rollback main-tx2", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "main-tx2", "main-tx1", "main-tx1"]);
        });

        it("opens a transaction when there is no active one", async () => {
            await service.requiresNew();

            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
        });
    });

    describe("NESTED", () => {
        it("opens a save point in the active transaction, and goes back to it", async () => {
            await service.outer(s => s.nested());

            expect(mainDb.events).toEqual([
                "begin main-tx1",
                "savepoint main-tx1-sp1",
                "release main-tx1-sp1",
                "commit main-tx1",
            ]);
            expect(ran()).toEqual(["main-tx1", "main-tx1-sp1", "main-tx1"]);
            expect(execCalls[1]?.db).toEqual({ kind: "tx", id: "main-tx1" });
        });

        it("rolls back only the save point when it throws, and the outer one commits", async () => {
            await service.outer(s => s.nested(true));

            expect(mainDb.events).toEqual([
                "begin main-tx1",
                "savepoint main-tx1-sp1",
                "rollback-to main-tx1-sp1",
                "commit main-tx1",
            ]);
            expect(ran()).toEqual(["main-tx1", "main-tx1-sp1", "main-tx1", "main-tx1"]);
        });

        it("nests save points inside each other", async () => {
            await service.outer(s => s.nestedTwice());

            expect(mainDb.events).toEqual([
                "begin main-tx1",
                "savepoint main-tx1-sp1",
                "savepoint main-tx1-sp1-sp1",
                "release main-tx1-sp1-sp1",
                "release main-tx1-sp1",
                "commit main-tx1",
            ]);
            expect(ran()).toEqual(["main-tx1", "main-tx1-sp1", "main-tx1-sp1-sp1", "main-tx1-sp1", "main-tx1"]);
        });

        it("opens a new transaction from the db client when there is no active one", async () => {
            await service.nested();

            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
            expect(execCalls[0]?.db).toBe(mainDb);
        });

        it("accepts the propagation as a string", async () => {
            await service.outer(s => s.nestedByString());

            expect(mainDb.events).toContain("savepoint main-tx1-sp1");
        });
    });

    describe("SUPPORTS", () => {
        it("joins the active transaction", async () => {
            await service.outer(s => s.supports());

            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "main-tx1", "main-tx1"]);
        });

        it("runs without a transaction when there is none", async () => {
            await service.supports();

            expect(mainDb.events).toEqual([]);
            expect(ran()).toEqual(["root"]);
        });
    });

    describe("MANDATORY", () => {
        it("joins the active transaction", async () => {
            await service.outer(s => s.mandatory());

            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "main-tx1", "main-tx1"]);
        });

        it("throws without running when there is no active transaction", async () => {
            await expect(service.mandatory()).rejects.toThrow("MANDATORY requires an active transaction");

            expect(calls).toEqual([]);
            expect(mainDb.events).toEqual([]);
        });
    });

    describe("NEVER", () => {
        it("runs without a transaction when there is none", async () => {
            await service.never();

            expect(mainDb.events).toEqual([]);
            expect(ran()).toEqual(["root"]);
        });

        it("throws without running when there is an active transaction", async () => {
            await service.outer(s => s.never());

            expect(ran()).toEqual(["main-tx1", "main-tx1", "main-tx1"]);
            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
        });

        it("reports why it didn't run", async () => {
            let message = "";
            await service.outer(async s => {
                try {
                    await s.never();
                } catch (err) {
                    message = (err as Error).message;
                    throw err;
                }
            });

            expect(message).toContain("NEVER doesn't allow an active transaction");
        });
    });

    describe("NOT_SUPPORTED", () => {
        it("runs outside the active transaction and goes back to it", async () => {
            await service.outer(s => s.notSupported());

            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "root", "main-tx1"]);
        });

        it("runs without a transaction when there is none", async () => {
            await service.notSupported();

            expect(mainDb.events).toEqual([]);
            expect(ran()).toEqual(["root"]);
        });
    });

    describe("options", () => {
        it("forwards isolationLevel, timeoutMs and adapterOptions (without propagation or db) when nesting", async () => {
            await service.outer(s => s.nestedWithOptions());

            expect(execCalls[1]?.options).toEqual({
                isolationLevel: "Serializable",
                timeoutMs: 50,
                adapterOptions: { flag: true },
            });
        });

        it("forwards them when opening an independent transaction", async () => {
            await service.outer(s => s.requiresNewWithOptions());

            expect(execCalls[1]?.options).toEqual({ isolationLevel: "Serializable", timeoutMs: 50 });
        });

        it("doesn't open anything, nor use the options, when it joins", async () => {
            await service.outer(s => s.joinWithOptions());

            expect(execCalls).toHaveLength(1);
        });

        it("doesn't open anything when it runs without a transaction", async () => {
            await service.supports();
            await service.notSupported();

            expect(execCalls).toHaveLength(0);
        });
    });

    describe("repository.transaction() with db inside a scope", () => {
        it("opens a nested transaction when db is the active transaction", async () => {
            await service.repositoryTransaction("active");

            expect(mainDb.events).toEqual([
                "begin main-tx1",
                "savepoint main-tx1-sp1",
                "release main-tx1-sp1",
                "commit main-tx1",
            ]);
            expect(ran()).toEqual(["main-tx1-sp1", "main-tx1"]);
        });

        it("opens an independent transaction when db is the root client", async () => {
            await service.repositoryTransaction("root");

            expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "commit main-tx2", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx2", "main-tx1"]);
        });
    });
});

describe("@Transactional propagation with an adapter that implements detachDbClient", () => {
    let app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;
    let service: Service;

    beforeEach(async () => {
        calls.length = 0;
        execCalls.length = 0;
        detachCalls.length = 0;
        mainDb = new FakeDb("main");

        @Module({
            imports: [
                VSRepositoryModule.forRoot({ adapter: DetachingFakeAdapterClass, dbClient: mainDb }),
                FeatureModule,
            ],
        })
        class AppModule {}

        app = await NestFactory.createApplicationContext(AppModule, { logger: false });
        service = app.get(Service);
    });

    afterEach(async () => {
        await app.close();
    });

    const isDetached = (db: unknown) => db instanceof FakeDb && db.name === "detached";

    describe("outside of any scope", () => {
        it("opens a transaction from the db client itself, without detaching it", async () => {
            await service.plain();

            expect(execCalls[0]?.db).toBe(mainDb);
            expect(detachCalls).toEqual([]);
            expect(ran()).toEqual(["main-tx1"]);
        });

        it("runs NOT_SUPPORTED on the db client itself, without detaching it", async () => {
            await service.notSupported();

            expect(detachCalls).toEqual([]);
            expect(ran()).toEqual(["root"]);
        });
    });

    describe("REQUIRES_NEW", () => {
        it("opens the independent transaction from the client detached from the db client", async () => {
            await service.outer(s => s.requiresNew());

            expect(detachCalls).toEqual([mainDb]);
            expect(isDetached(execCalls[1]?.db)).toBe(true);
            expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "commit main-tx2", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "main-tx2", "main-tx1"]);
        });

        it("rolls back only the independent transaction when it throws", async () => {
            await service.outer(s => s.requiresNew(true));

            expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "rollback main-tx2", "commit main-tx1"]);
        });
    });

    describe("inside repository.transaction(), outside of any scope", () => {
        const insideRepositoryTransaction = (fn: () => Promise<unknown>) => service.users.transaction(async () => fn());

        it("opens REQUIRES_NEW from a detached client", async () => {
            await insideRepositoryTransaction(() => service.requiresNew());

            expect(detachCalls).toEqual([mainDb]);
            expect(isDetached(execCalls[0]?.db)).toBe(true);
            expect(ran()).toEqual(["main-tx2"]);
        });

        it("runs NOT_SUPPORTED on a detached client, and only detaches once when it is nested", async () => {
            await insideRepositoryTransaction(() => service.notSupportedAround(inner => inner.notSupported()));

            expect(detachCalls).toEqual([mainDb]);
            expect(ran()).toEqual(["detached", "detached", "detached"]);
        });

        it("also detaches when repository.transaction() receives a db", async () => {
            await service.users.transaction(async () => service.requiresNew(), { db: mainDb } as any);

            expect(isDetached(execCalls[0]?.db)).toBe(true);
        });

        it.each([
            ["REQUIRED", () => service.required()],
            ["NESTED", () => service.nested()],
        ] as const)("keeps opening %s from the db client, which the ORM resolves to it", async (_name, inner) => {
            await insideRepositoryTransaction(inner);

            expect(detachCalls).toEqual([]);
            expect(execCalls[0]?.db).toBe(mainDb);
        });

        it("doesn't detach after it ends", async () => {
            await insideRepositoryTransaction(async () => undefined);
            await service.requiresNew();

            expect(detachCalls).toEqual([]);
        });
    });

    describe("NESTED", () => {
        it("still opens the save point from the active transaction, without detaching anything", async () => {
            await service.outer(s => s.nested());

            expect(detachCalls).toEqual([]);
            expect(execCalls[1]?.db).toEqual({ kind: "tx", id: "main-tx1" });
            expect(ran()).toEqual(["main-tx1", "main-tx1-sp1", "main-tx1"]);
        });
    });

    describe("NOT_SUPPORTED", () => {
        it("runs the calls of the method on the detached client, and goes back to the active transaction", async () => {
            await service.outer(s => s.notSupported());

            expect(detachCalls).toEqual([mainDb]);
            expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "detached", "main-tx1"]);
        });

        it("detaches one client per call, shared by every call of the method", async () => {
            await service.outer(s => s.notSupportedAround(async () => undefined));

            expect(detachCalls).toHaveLength(1);
            expect(calls[1]?.options.db).toBe(calls[2]?.options.db);
        });

        it("still has no active transaction for current(), MANDATORY and NEVER", async () => {
            await service.outer(s =>
                s.notSupportedAround(async inner => {
                    await expect(inner.mandatory()).rejects.toThrow("MANDATORY requires an active transaction");
                    await inner.never();
                }),
            );

            expect(ran()).toEqual(["main-tx1", "detached", "detached", "detached", "main-tx1"]);
        });

        it.each([
            ["REQUIRED", (s: Service) => s.required()],
            ["NESTED", (s: Service) => s.nested()],
            ["REQUIRES_NEW", (s: Service) => s.requiresNew()],
        ] as const)("opens %s inside it as a new transaction from a detached client", async (_name, inner) => {
            await service.outer(s => s.notSupportedAround(inner));

            expect(isDetached(execCalls[1]?.db)).toBe(true);
            expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "commit main-tx2", "commit main-tx1"]);
            expect(ran()).toEqual(["main-tx1", "detached", "main-tx2", "detached", "main-tx1"]);
        });

        it("opens repository.transaction() without db on the detached client", async () => {
            await service.outer(s => s.notSupportedRepositoryTransaction());

            expect(ran()).toEqual(["main-tx1", "detached-tx1", "main-tx1"]);
        });

        it("still lets repository.transaction() open its transaction on the db given to it", async () => {
            await service.outer(s => s.notSupportedAround(inner => inner.repositoryTransaction("root")));

            // `repositoryTransaction` is NESTED: inside NOT_SUPPORTED it opens a new transaction (main-tx2), and its
            // `repository.transaction({ db: mainDb })` opens one more on mainDb, as asked.
            expect(ran()).toEqual(["main-tx1", "detached", "main-tx3", "main-tx2", "detached", "main-tx1"]);
        });
    });
});

describe("VSRepoTransactionManager with an adapter class that implements detachDbClient", () => {
    const KEY = Symbol("ctx");
    let manager: VSRepoTransactionManager;

    beforeEach(() => {
        detachCalls.length = 0;
        execCalls.length = 0;
        mainDb = new FakeDb("main");
        manager = new VSRepoTransactionManager(KEY, DetachingFakeAdapterClass, mainDb);
    });

    it("has no active transaction inside NOT_SUPPORTED, and restores it afterwards", async () => {
        const seen = await manager.run(async () => {
            const active = manager.current();
            const inside = await manager.run(async () => manager.current(), { propagation: "NOT_SUPPORTED" });
            return { active, inside, after: manager.current() };
        });

        expect(seen.inside).toBeUndefined();
        expect(seen.after).toBe(seen.active);
    });

    it("detaches the db client, never the active transaction", async () => {
        await manager.run(() => manager.run(async () => undefined, { propagation: "REQUIRES_NEW" }));

        expect(detachCalls).toEqual([mainDb]);
    });
});

describe("defaultPropagation", () => {
    const apps: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>[] = [];

    /** Builds an app whose only context is configured by `rootModule`. */
    async function createApp(rootModule: ReturnType<typeof VSRepositoryModule.forRoot>) {
        @Module({ imports: [rootModule, FeatureModule] })
        class AppModule {}

        // abortOnError: false, so an initialization error rejects instead of aborting the process
        const app = await NestFactory.createApplicationContext(AppModule, { logger: false, abortOnError: false });
        apps.push(app);

        return app;
    }

    const forRoot = (options: object = {}) =>
        VSRepositoryModule.forRoot({ adapter: FakeAdapterClass, dbClient: mainDb, ...options });

    beforeEach(() => {
        calls.length = 0;
        execCalls.length = 0;
        mainDb = new FakeDb("main");
    });

    afterEach(async () => {
        await Promise.all(apps.splice(0).map(app => app.close()));
        vi.restoreAllMocks();
    });

    it("is NESTED when omitted: a method without propagation opens a save point in the active transaction", async () => {
        const app = await createApp(forRoot());

        await app.get(Service).outer(s => s.plain());

        expect(mainDb.events).toEqual([
            "begin main-tx1",
            "savepoint main-tx1-sp1",
            "release main-tx1-sp1",
            "commit main-tx1",
        ]);
        expect(ran()).toEqual(["main-tx1", "main-tx1-sp1", "main-tx1"]);
    });

    it("opens a normal transaction when there is no active one", async () => {
        const app = await createApp(forRoot());

        await app.get(Service).plain();

        expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
    });

    it("can be changed to REQUIRED, so a method without propagation joins the active transaction", async () => {
        const app = await createApp(forRoot({ defaultPropagation: VSRepoPropagation.REQUIRED }));

        await app.get(Service).outer(s => s.plain());

        expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
        expect(ran()).toEqual(["main-tx1", "main-tx1", "main-tx1"]);
    });

    it("accepts the default as a string", async () => {
        const app = await createApp(forRoot({ defaultPropagation: "REQUIRES_NEW" }));

        await app.get(Service).outer(s => s.plain());

        expect(mainDb.events).toEqual(["begin main-tx1", "begin main-tx2", "commit main-tx2", "commit main-tx1"]);
    });

    it("is overridden by the propagation of the method", async () => {
        const app = await createApp(forRoot({ defaultPropagation: VSRepoPropagation.REQUIRED }));

        await app.get(Service).outer(s => s.nested());

        expect(mainDb.events).toContain("savepoint main-tx1-sp1");
    });

    it("is used by manager.run() when its options have no propagation", async () => {
        const app = await createApp(forRoot({ defaultPropagation: VSRepoPropagation.REQUIRED }));
        const manager = app.get(VSRepoTransactionManager);

        await manager.run(() => manager.run(async () => undefined));

        expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
    });

    it("works with forRootAsync", async () => {
        const app = await createApp(
            VSRepositoryModule.forRootAsync({
                useFactory: () => ({
                    adapter: FakeAdapterClass,
                    dbClient: mainDb,
                    defaultPropagation: VSRepoPropagation.REQUIRED,
                }),
            }),
        );

        await app.get(Service).outer(s => s.plain());

        expect(mainDb.events).toEqual(["begin main-tx1", "commit main-tx1"]);
    });

    it.each([false, true])("isn't applied to the VSRepository config (forRootAsync: %s)", async async => {
        const setGlobalConfig = vi.spyOn(VSRepository, "setGlobalConfig");
        const options = {
            adapter: FakeAdapterClass,
            dbClient: mainDb,
            defaultPropagation: VSRepoPropagation.REQUIRED,
        };

        await createApp(
            async
                ? VSRepositoryModule.forRootAsync({ useFactory: () => options })
                : VSRepositoryModule.forRoot(options),
        );

        expect(setGlobalConfig.mock.calls).toEqual([[{}, undefined]]);
    });

    it("rejects an unknown default when the module initializes", async () => {
        await expect(createApp(forRoot({ defaultPropagation: "BOGUS" }))).rejects.toThrow(
            "Unknown transaction propagation 'BOGUS'",
        );
    });
});

describe("VSRepoTransactionManager.run propagation", () => {
    /** An adapter class without the optional static `execInTransaction`. */
    class PlainAdapter {}
    const PlainAdapterClass = PlainAdapter as unknown as VSRepoAdapterConstructor;
    const KEY = Symbol("ctx");

    let manager: VSRepoTransactionManager;
    let db: FakeDb;
    const tx: FakeTx = { kind: "tx", id: "active" };

    const inScope = <R>(fn: () => Promise<R>) => transactionStorage.run(new Map([[(manager as any).scopeKey, tx]]), fn);

    beforeEach(() => {
        db = new FakeDb("plain");
        manager = new VSRepoTransactionManager(KEY, PlainAdapterClass, db);
    });

    it.each([VSRepoPropagation.REQUIRED, VSRepoPropagation.REQUIRES_NEW, VSRepoPropagation.NESTED])(
        "%s throws without running when it must open a transaction and the adapter can't",
        async propagation => {
            const fn = vi.fn();

            await expect(manager.run(fn, { propagation })).rejects.toThrow(
                "doesn't implement the static execInTransaction()",
            );
            expect(fn).not.toHaveBeenCalled();
        },
    );

    it("doesn't need execInTransaction when REQUIRED joins the active transaction", async () => {
        await expect(
            inScope(() => manager.run(async () => manager.current(), { propagation: "REQUIRED" })),
        ).resolves.toBe(tx);
    });

    it("doesn't need execInTransaction for SUPPORTS, MANDATORY, NEVER and NOT_SUPPORTED", async () => {
        await expect(manager.run(async () => manager.current(), { propagation: "SUPPORTS" })).resolves.toBeUndefined();
        await expect(
            inScope(() => manager.run(async () => manager.current(), { propagation: "MANDATORY" })),
        ).resolves.toBe(tx);
        await expect(manager.run(async () => manager.current(), { propagation: "NEVER" })).resolves.toBeUndefined();
        await expect(
            inScope(() => manager.run(async () => manager.current(), { propagation: "NOT_SUPPORTED" })),
        ).resolves.toBeUndefined();
    });

    it("restores the suspended transaction after NOT_SUPPORTED", async () => {
        const seen = await inScope(async () => {
            await manager.run(async () => undefined, { propagation: "NOT_SUPPORTED" });
            return manager.current();
        });

        expect(seen).toBe(tx);
    });

    it("rejects an unknown propagation without running", async () => {
        const fn = vi.fn();

        await expect(manager.run(fn, { propagation: "BOGUS" as any })).rejects.toThrow(
            "Unknown transaction propagation 'BOGUS'",
        );
        expect(fn).not.toHaveBeenCalled();
    });

    it("returns what fn returns for every propagation that runs it", async () => {
        await expect(manager.run(async () => 7, { propagation: "SUPPORTS" })).resolves.toBe(7);
        await expect(inScope(() => manager.run(() => 8, { propagation: "MANDATORY" }))).resolves.toBe(8);
    });
});
