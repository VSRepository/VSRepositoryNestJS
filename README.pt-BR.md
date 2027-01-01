<div align="center">
  <img src="https://res.cloudinary.com/ddbfifdxd/image/upload/w_200,q_auto,f_auto/v1786386427/VS_logo_TextoAbaixo_yev4tq.png" alt="VSRepository Logo" width="200"/>

  <p style="margin-top: 12px;">
    <img src="https://img.shields.io/npm/v/@vsrepo/nestjs?style=flat-square" alt="npm version"/>
    <img src="https://img.shields.io/npm/l/@vsrepo/nestjs?style=flat-square" alt="npm license"/>
    <img src="https://img.shields.io/npm/dt/@vsrepo/nestjs?style=flat-square" alt="npm downloads"/>
    <img src="https://img.shields.io/badge/inspired%20by-Spring%20Data%20JPA-E6DB33F?style=flat-square" alt="inspired by Spring Data JPA"/>
  </p>
</div>

# VSRepositoryNestJS

🇺🇸 [Read in English](./README.md)

> 🚧 **Versão inicial.** O `@vsrepo/nestjs` é feito para o [VSRepository v3](https://github.com/VSRepository/VSRepository), que ainda está em desenvolvimento, então a API pode mudar.

Módulo [NestJS](https://nestjs.com/) para o [VSRepository](https://github.com/VSRepository/VSRepository). Ele registra o client do banco e o adapter uma única vez, entrega a cada repository o seu adapter por injeção de dependência, suporta vários bancos (contextos) na mesma aplicação e traz um decorator `@Transactional()` para que os repositories compartilhem uma transação sem precisar passar `{ db: tx }` para todo lado.

Ele é agnóstico de ORM, como o próprio VSRepository: funciona com qualquer `VSRepoAdapter`. Os exemplos usam o [`@vsrepo/prisma7-adapter`](https://github.com/VSRepository/VSRepoPrisma7Adapter).

---

## Sumário

- [Instalação](#instalação)
- [Uso básico](#uso-básico)
- [Vindo do Spring Data JPA](#vindo-do-spring-data-jpa)
- [Registrando o módulo](#registrando-o-módulo)
    - [`forRoot`](#forroot)
    - [`forRootAsync`](#forrootasync)
    - [`forFeature`](#forfeature)
- [Repositories](#repositories)
    - [`VSRepositoryBase`](#vsrepositorybase)
    - [Sem o `VSRepositoryBase`](#sem-o-vsrepositorybase)
    - [Fornecido pelo `forFeature`](#fornecido-pelo-forfeature)
- [Múltiplos contextos](#múltiplos-contextos)
- [Config global](#config-global)
- [Soft delete nas relações carregadas](#soft-delete-nas-relações-carregadas)
- [Transações](#transações)
    - [`@Transactional`](#transactional)
    - [Como funciona](#como-funciona)
    - [Propagation](#propagation)
    - [Aninhamento e participação](#aninhamento-e-participação)
    - [O que você precisa saber](#o-que-você-precisa-saber)
    - [`VSRepoTransactionManager`](#vsrepotransactionmanager)
- [Helpers de injeção](#helpers-de-injeção)
- [Requisitos](#requisitos)
- [Contribuindo](#contribuindo)
- [Segurança](#segurança)
- [Licença](#licença)

---

## Instalação

Enquanto o VSRepository v3 está em desenvolvimento, instale todos os pacotes do VSRepository com a dist-tag `dev`: o core, este módulo e o adapter do seu ORM.

Com Prisma 7:

```bash
npm install @vsrepo/nestjs@dev vsrepo@dev @vsrepo/prisma7-adapter@dev
```

Com MikroORM:

```bash
npm install @vsrepo/nestjs@dev vsrepo@dev @vsrepo/mikro-orm-adapter@dev
```

## Uso básico

Registre o contexto uma única vez, no módulo raiz:

```typescript
import { Module } from "@nestjs/common";
import { VSRepositoryModule } from "@vsrepo/nestjs";
import { Prisma7Adapter } from "@vsrepo/prisma7-adapter";
import { prisma } from "./prisma";

@Module({
    imports: [VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: prisma }), UserModule],
})
export class AppModule {}
```

Forneça o adapter de cada entidade no módulo que é dono dela:

```typescript
@Module({
    imports: [
        VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
        }),
    ],
    providers: [UserRepository, UserService],
})
export class UserModule {}
```

Estenda o `VSRepositoryBase` para ter o adapter e a config injetados:

```typescript
import { Injectable } from "@nestjs/common";
import { DynamicMethod, type MethodOptions } from "vsrepo";
import { VSRepositoryBase } from "@vsrepo/nestjs";
import type { User } from "./generated/prisma/client";

@Injectable()
export class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {
    @DynamicMethod()
    declare findByEmail: (email: string, options?: MethodOptions<User>) => Promise<User[]>;
}
```

E use como qualquer outro provider:

```typescript
@Injectable()
export class UserService {
    constructor(private readonly userRepository: UserRepository) {}

    findByEmail(email: string) {
        return this.userRepository.findByEmail(email, { relations: { posts: true } });
    }
}
```

## Vindo do Spring Data JPA

A maioria dos conceitos tem um equivalente direto:

| Spring Data JPA                                              | `@vsrepo/nestjs`                                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `DataSource` + `@EnableJpaRepositories`                      | `VSRepositoryModule.forRoot({ adapter, dbClient })`                                                                   |
| Mapeamento com `@Entity`                                     | O schema do próprio ORM (ex.: o schema do Prisma), mais `forFeature({ entityName, config })`                          |
| `interface UserRepository extends JpaRepository<User, Long>` | `class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" })`                                 |
| Derived queries (`findByEmailAndActive`)                     | `@DynamicMethod() declare findByEmailAndActive: ...`                                                                  |
| `@Query(nativeQuery = true)` + `@Modifying`                  | `@QueryMethod("...", { modifying: true })` (SQL puro com placeholders `?1`, `?2`; não existe JPQL)                    |
| `save`, `findById`, `findAll`, `deleteById`                  | `save`, `get`, `find`, `remove` (veja a [documentação do VSRepository](https://github.com/VSRepository/VSRepository)) |
| Vários `DataSource`s                                         | Vários `forRoot` com `contextName`                                                                                    |
| `@Transactional`                                             | `@Transactional()`                                                                                                    |
| `Propagation.*`                                              | `VSRepoPropagation.*`, com os mesmos nomes e significados                                                             |
| `TransactionTemplate.execute()`                              | `VSRepoTransactionManager.run()`                                                                                      |

As diferenças que importam:

- **Os repositories não são descobertos.** Não há scan de classpath: cada repository é uma classe listada em `providers`, e cada entidade ganha um `forFeature` no seu módulo.
- **Repositories são classes, não interfaces.** As derived queries são campos `declare` com `@DynamicMethod()`, então você mesmo tipa as assinaturas, e pode adicionar métodos comuns ao lado delas.
- **A propagation padrão é `NESTED`, não `REQUIRED`.** Um método `@Transactional` chamado dentro de outro abre um save point por padrão. Use `defaultPropagation: VSRepoPropagation.REQUIRED` no `forRoot` para ter o comportamento do Spring (veja [Mudando o padrão](#mudando-o-padrão)).
- **Qualquer erro faz rollback.** Não há distinção entre checked/unchecked nem `rollbackFor`/`noRollbackFor`: se o método lançar um erro, a transação sofre rollback.
- **Auto-invocação funciona.** O `@Transactional()` envolve o próprio método em vez de passar por um proxy, então `this.outroMetodo()` respeita o decorator de `outroMetodo`.
- **O contexto de persistência vem do ORM.** O VSRepository em si não rastreia as entidades que retorna, então com um ORM como o Prisma, carregue relações explicitamente com `relations` e grave alterações com `save`/`patch`/`update`. Se você quer o que o `EntityManager` do JPA oferece (identity map, Unit of Work, dirty checking, `Reference`/`Collection` lazy), use o [`@vsrepo/mikro-orm-adapter`](https://github.com/VSRepository/VSRepoMikroOrmAdapter): ele lê e grava pelo `EntityManager` do Mikro ORM e, como o `@Transactional` abre a transação com `em.transactional()`, as entidades carregadas dentro do método e alteradas em memória recebem flush no commit, igual no Spring.

## Registrando o módulo

Um **contexto** é um banco de dados. O contexto padrão não tem nome; os extras se distinguem pelo `contextName` (veja [Múltiplos contextos](#múltiplos-contextos)).

### `forRoot`

```typescript
VSRepositoryModule.forRoot({
    adapter: Prisma7Adapter, // a classe do adapter (não uma instância)
    dbClient: prisma, // tipado a partir do construtor do adapter
    adapterConfig: { logLevel: VSLogLevel.WARN }, // opcional — tipado a partir do setGlobalConfig estático do adapter
    contextName: "reporting", // opcional — omita para o contexto padrão
    defaultPropagation: VSRepoPropagation.NESTED, // opcional — veja "Propagation" (padrão: NESTED)
    provideRepositories: false, // opcional — veja "Fornecido pelo forFeature" (padrão: false)
    logLevel: VSLogLevel.WARN, // opcional — qualquer opção do VSRepoGlobalConfig
});
```

Além dos campos acima, o `forRoot` aceita todas as opções do [`VSRepoGlobalConfig`](https://github.com/VSRepository/VSRepository/blob/main/docs/base-methods.pt-BR.md). O módulo é **global**: importe uma vez e o contexto fica disponível em toda a aplicação.

### `forRootAsync`

Igual ao `forRoot`, com as opções vindo de uma factory, para poderem depender de outros providers:

```typescript
VSRepositoryModule.forRootAsync({
    imports: [PrismaModule],
    inject: [PrismaService],
    useFactory: (prisma: PrismaService) => ({
        adapter: Prisma7Adapter,
        dbClient: prisma,
    }),
});
```

Com `useClass`/`useExisting`, a classe implementa `VSRepositoryOptionsFactory` e devolve as opções em `createVSRepositoryOptions()`. O `contextName` vai no próprio `forRootAsync`, não no que a factory retorna.

### `forFeature`

O `forFeature` fornece o adapter de uma entidade. O adapter é criado com o db client do contexto e [sabe participar de transações](#como-funciona).

```typescript
// nomeado: um adapter por entidade, injetado com @InjectAdapter("User")
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
    entityName: "User",
    config: { modelName: "user", pkName: "id" },
});

// nomeado, em um contexto que não é o padrão
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
    entityName: "User",
    config: { modelName: "user", pkName: "id" },
    contextName: "reporting",
});

// sem nome: um único adapter para o módulo, injetado com @InjectAdapter()
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({ config: { modelName: "user", pkName: "id" } });
```

O `config` é a config do construtor do próprio adapter. A forma sem nome é um atalho para módulos com uma única entidade; injete-a com `@InjectAdapter()` (ou como `VSRepoAdapter`). Um módulo só pode ter um adapter sem nome, então use os nomeados quando houver várias entidades.

Com `provideRepository`, o `forFeature` também fornece um `VSRepository` pronto para o adapter: veja [Fornecido pelo `forFeature`](#fornecido-pelo-forfeature).

#### A generic

O argumento de tipo é o **tipo do adapter**: a mesma classe registrada no `forRoot`. Ele existe para tipar o `config`.

```typescript
VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
    entityName: "User",
    config: { modelName: "user", pkName: "id" },
});
```

A generic é **só de compilação**: em runtime a classe do adapter continua vindo do `forRoot`, e o `config` é repassado sem alteração. Ele também funciona na forma sem nome: `forFeature<Prisma7Adapter<User>>({ config: { modelName: "user", pkName: "id" } })`.

Se você omitir, `configType` é `any`.

## Repositories

### `VSRepositoryBase`

`VSRepositoryBase<Entity, PK>(options?)` devolve uma classe base para estender no lugar do `VSRepository`. Ela injeta o adapter, então o repository não precisa de construtor nem de `@Inject`.

```typescript
// o adapter do forFeature({ entityName: "User", config: ... })
class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {}

// o adapter sem nome do forFeature({ config: ... })
class UserRepository extends VSRepositoryBase<User, string>() {}

// um adapter nomeado de outro contexto
class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User", contextName: "reporting" }) {}
```

As opções são as do [`VSRepoConfig`](https://github.com/VSRepository/VSRepository/blob/main/docs/base-methods.pt-BR.md) do repository (`pkName`, `defaultOrdering`, `logLevel`, ...) mais `entityName` e `contextName`:

- O `entityName` escolhe o adapter: omita para injetar o sem nome.
- A config vem do módulo, e as opções que você passa têm prioridade sobre ela.
- O adapter é sempre o injetado.
- Com `lazyDynamicMethods`, os dynamic e query methods são resolvidos no `onModuleInit`. Uma subclasse que sobrescreve o `onModuleInit` precisa chamar `super.onModuleInit()` ou `this.resolveDynamicMethods({ skipIfResolved: true })`.
- Uma subclasse pode declarar o próprio construtor para injetar mais dependências. O adapter precisa ser o primeiro parâmetro, e é repassado ao `super`:

```typescript
@Injectable()
class UserRepository extends VSRepositoryBase<User, string>() {
    constructor(
        adapter: VSRepoAdapter<User>,
        private readonly clock: Clock,
    ) {
        super(adapter);
    }
}
```

#### Quando o `onModuleInit` não roda

O Nest não chama o `onModuleInit` em repositories com escopo de request, em módulos carregados com lazy loading, nem em repositories transient obtidos com `resolve()`. No Nest 11, um provider também pode usar o repository antes de o hook dele rodar. Com `lazyDynamicMethods`, os dynamic e query methods não existem nesses casos, e chamar um deles falha com "is not a function". Escolha uma das opções:

- Passe `lazyDynamicMethods: false` ao repository. Os campos precisam do `declare`.
- Resolva-os no construtor do próprio repository; nesse caso, o `declare` é opcional:

```typescript
@Injectable({ scope: Scope.REQUEST })
class UserRepository extends VSRepositoryBase<User, string>({ lazyDynamicMethods: true }) {
    @DynamicMethod()
    findByName!: (name: string) => Promise<User[]>;

    constructor(adapter: VSRepoAdapter<User>) {
        super(adapter);
        this.resolveDynamicMethods();
    }
}
```

### Sem o `VSRepositoryBase`

Estender o `VSRepository` diretamente também funciona: injete o adapter. O repository pertence ao contexto do adapter dele e segue a config desse contexto.

```typescript
@Injectable()
class UserRepository extends VSRepository<User, string> {
    constructor(adapter: VSRepoAdapter<User>) {
        super({ adapter });
    }
}
```

### Fornecido pelo `forFeature`

Quando um repository não precisa de dynamic methods nem de código próprio, o `forFeature` pode fornecer um `VSRepository` simples, sem classe para escrever:

```typescript
@Module({
    imports: [
        VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
            provideRepository: true,
        }),
    ],
    providers: [UserService],
})
export class UserModule {}

@Injectable()
export class UserService {
    constructor(@InjectVSRepository("User") private readonly userRepository: VSRepository<User, string>) {}
}
```

- `provideRepository: true` usa a config de `VSRepository` do contexto. Um objeto (`{ defaultOrdering: [...], logLevel: VSLogLevel.DEBUG }`) é mesclado por cima dela, como as opções do `VSRepositoryBase`.
- O `softDelete` no objeto habilita o soft delete, como o `@EnableSoftDelete` faz em uma classe: `{ softDelete: "deletedAt" }`, ou `{ softDelete: true }` para usar o `softDeleteField` do contexto.
- Ele representa a entidade dele no contexto (veja [Soft delete nas relações carregadas](#soft-delete-nas-relações-carregadas)). Uma entidade só pode ser representada por um repository, então, se ela também tem uma classe própria, use `provideRepository: false`, ou `{ registerEntity: false }` para manter os dois. Do contrário, a aplicação falha ao iniciar.
- `provideRepositories: true` no `forRoot`/`forRootAsync` liga para todos os `forFeature` do contexto. Um `forFeature` sobrescreve com o próprio `provideRepository`, e `provideRepository: false` desliga para aquela entidade.
- Quando o `forFeature` não define `provideRepository` e o `provideRepositories` está desligado, o token continua registrado, mas injeta `null`. O `provideRepository: false` é diferente: o token nem é registrado, então injetá-lo falha na inicialização.
- O repository do adapter sem nome é injetado com `@InjectVSRepository()`, ou só pelo tipo, já que o token dele é a classe `VSRepository` (assim como o do adapter sem nome é `VSRepoAdapter`):

    ```typescript
    VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
        config: { modelName: "user", pkName: "id" },
        provideRepository: true,
    });

    @Injectable()
    export class UserService {
        constructor(private readonly userRepository: VSRepository<User, string>) {}
    }
    ```

    A injeção pelo tipo só funciona para o sem nome: um repository nomeado tem um token string, então precisa do `@InjectVSRepository("User")`.

- O repository de outro contexto é injetado com `@InjectVSRepository("User", "reporting")`.
- Ele usa o adapter do mesmo `forFeature`, então participa de [transações](#transações) como qualquer outro repository.
- A segunda generic (`PK`) tipa o `pkName` do objeto, checado contra a entidade do tipo do adapter (`Prisma7Adapter<User>`). Sem a entidade (ou com `any`), o `pkName` aceita qualquer nome de campo.
- Para dynamic methods, query methods ou métodos próprios, escreva a classe com o [`VSRepositoryBase`](#vsrepositorybase).

## Múltiplos contextos

Dê a cada banco extra o seu `contextName`, no `forRoot`, no `forFeature` e onde for injetar:

```typescript
@Module({
    imports: [
        VSRepositoryModule.forRoot({ adapter: Prisma7Adapter, dbClient: mainPrisma }),
        VSRepositoryModule.forRoot({
            adapter: Prisma7Adapter,
            dbClient: reportingPrisma,
            contextName: "reporting",
        }),
    ],
})
export class AppModule {}

@Module({
    imports: [
        VSRepositoryModule.forFeature<Prisma7Adapter<User>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
        }),
        VSRepositoryModule.forFeature<Prisma7Adapter<UserReporting>>({
            entityName: "User",
            config: { modelName: "user", pkName: "id" },
            contextName: "reporting",
        }),
    ],
    providers: [UserRepository, ReportingUserRepository],
})
export class UserModule {}

class UserRepository extends VSRepositoryBase<User, string>({ entityName: "User" }) {}
class ReportingUserRepository extends VSRepositoryBase<User, string>({
    entityName: "User",
    contextName: "reporting",
}) {}
```

Cada contexto tem a própria [config](#config-global) e as próprias [entidades registradas](#soft-delete-nas-relações-carregadas), então dois bancos podem ter uma entidade com o mesmo nome.

O `forFeature` passa o `contextName` ao adapter, que diz ao repository a qual contexto ele pertence. O adapter precisa ter suporte a contextos: confira a documentação dele.

> [!WARNING]
>
> Com mais de uma instância do MikroORM, dê também a cada uma o próprio nome no `MikroORM.init({ contextName: "reporting" })`. Sem isso, uma transação de uma pode capturar as escritas da outra, no banco errado.

## Config global

O `forRoot` aplica a config pelo `VSRepository.setGlobalConfig()` estático e pelo `setGlobalConfig()` do adapter, quando o módulo inicializa e antes de qualquer repository ser criado. Ela só vale para o contexto daquele `forRoot`: um contexto não sobrescreve o outro, e um contexto nomeado não herda nada do padrão.

O que um adapter recebe no `forFeature`, ou um repository nas opções dele, tem prioridade sobre ela.

## Soft delete nas relações carregadas

Com o `relationsConfig`, um repository decide se os registros com soft delete das relações dele são carregados (veja [Soft-delete nas relations carregadas](https://github.com/VSRepository/VSRepository/blob/main/docs/base-methods.pt-BR.md#soft-delete-nas-relations-carregadas)). Para aplicá-lo, o `vsrepo` precisa do repository da entidade **relacionada**, instanciado no mesmo contexto e com o soft delete habilitado:

```typescript
@Injectable()
class UserRepository extends VSRepositoryBase<User, string>({
    entityName: "User",
    relationsConfig: { posts: { see: "active" } },
}) {}

// Post não tem uma classe de repository: o forFeature fornece um, com soft delete
VSRepositoryModule.forFeature<Prisma7Adapter<Post>>({
    entityName: "Post",
    config: { modelName: "post", pkName: "id" },
    provideRepository: { softDelete: "deletedAt" },
});
```

O Nest instancia os providers de todos os módulos importados na inicialização, então basta o repository estar em um módulo da aplicação. As exceções são repositories com escopo de requisição e módulos carregados sob demanda, que só são registrados quando são instanciados pela primeira vez.

## Transações

### `@Transactional`

```typescript
import { VSRepoIsolationLevel } from "vsrepo";
import { Transactional } from "@vsrepo/nestjs";

@Injectable()
export class OrderService {
    constructor(
        private readonly orderRepository: OrderRepository,
        private readonly itemRepository: ItemRepository,
    ) {}

    @Transactional({ isolationLevel: VSRepoIsolationLevel.SERIALIZABLE })
    async checkout(dto: CheckoutDto) {
        const order = await this.orderRepository.create(dto.order, { select: { id: true } }); // sem { db: tx }
        await this.itemRepository.createMany(dto.items.map(item => ({ ...item, orderId: order.id })));
    }
}
```

Toda chamada ao `VSRepository` feita enquanto o método executa usa a transação: métodos base, dynamic methods, `query()` e os query builders, em qualquer repository do contexto. As outras opções (`select`, `relations`, `order`, `pagination`, ...) funcionam normalmente. A transação faz commit quando o método resolve e rollback quando ele lança.

Opções: `propagation` (veja [Propagation](#propagation)), `isolationLevel`, `timeoutMs` e `adapterOptions` (as `VSRepoTransactionOptions` de sempre, exceto o `db`, que a propagation escolhe) e `contextName`, para escolher o contexto (padrão: o contexto padrão).

A generic tipa o `adapterOptions`: o `@Transactional<T>()` recebe a mesma generic `OrmTypes` do `VSRepository`, e o `VSRepoTransactionManager<T>` também. É só de compilação; omita-a e o `adapterOptions` é `any`.

```typescript
import type { Prisma7OrmTypes } from "@vsrepo/prisma7-adapter";
import { Transactional } from "@vsrepo/nestjs";
import type { PrismaClient } from "./generated/prisma/client";

type MyOrmTypes = Prisma7OrmTypes<PrismaClient>;

class OrderService {
    @Transactional<MyOrmTypes>({ adapterOptions: { maxWait: 5_000 } })
    async checkout(dto: CheckoutDto) {
        /* ... */
    }
}
```

### Como funciona

O core preenche o `options.db` com `adapter.getDbClient()` sempre que a chamada não passa um. O `forFeature` faz todo adapter que cria participar de transações: dentro de um escopo `@Transactional`, o `getDbClient()` devolve o client da transação, e o `runInTransaction()` (ou seja, o `repository.transaction()`) entra na transação ativa em vez de abrir outra, a não ser que a chamada passe `db` (veja [Transações aninhadas com `repository.transaction()`](#transações-aninhadas-com-repositorytransaction)). A transação ativa é rastreada por fluxo assíncrono com `AsyncLocalStorage`, então requisições concorrentes nunca compartilham uma. Fora de um escopo, nada muda.

A transação em si é aberta pelo `execInTransaction(db, fn, options)` estático da classe do adapter, direto a partir do db client do contexto (ou da transação ativa, para aninhar uma dentro dela), então nenhuma instância de adapter (e nenhum `forFeature`) é necessária. É um hook opcional do `VSRepoAdapter`: o `@Transactional` e o `manager.run()` o exigem sempre que precisam abrir uma transação, e lançam um erro explicando isso quando o adapter não o tem.

Um `db` explícito sempre vence a transação ativa: `{ db: prisma }` executa fora dela, de propósito. No MikroORM, o `EntityManager` raiz ainda resolve para a transação ativa, então passe um desanexado: `{ db: MikroOrmAdapter.detachDbClient(em) }` (veja [Propagation](#propagation)).

### Propagation

A `propagation` decide o que um método `@Transactional` (ou o `manager.run()`) faz quando o contexto já tem uma transação ativa, e quando não tem. Os nomes e significados são os do `@Transactional` do MikroORM, e o padrão também, `NESTED`:

| Propagation     | Com uma transação ativa                             | Sem uma                     |
| --------------- | --------------------------------------------------- | --------------------------- |
| `REQUIRED`      | Participa dela (sem save point)                     | Abre uma nova               |
| `REQUIRES_NEW`  | Abre uma nova e independente (a ativa fica pausada) | Abre uma nova               |
| `NESTED`        | Abre uma aninhada (save point) dentro dela (padrão) | Abre uma nova               |
| `SUPPORTS`      | Participa dela                                      | Executa sem transação       |
| `MANDATORY`     | Participa dela                                      | Lança um erro, sem executar |
| `NEVER`         | Lança um erro, sem executar                         | Executa sem transação       |
| `NOT_SUPPORTED` | Executa fora dela (a ativa fica pausada)            | Executa sem transação       |

```typescript
import { Transactional, VSRepoPropagation } from "@vsrepo/nestjs";

@Injectable()
export class OrderService {
    @Transactional()
    async checkout(dto: CheckoutDto) {
        const order = await this.orderRepository.create(dto.order);

        // uma falha na auditoria faz rollback só da auditoria, não do pedido
        try {
            await this.audit(order);
        } catch (err) {
            this.logger.warn(err);
        }
    }

    @Transactional() // NESTED por padrão: um save point dentro da transação do `checkout`
    async audit(order: Order) {
        await this.auditRepository.create({ orderId: order.id });
    }
}
```

- **`REQUIRED`** participa da transação ativa: o que o método interno gravou sofre commit ou rollback junto com o externo, então um erro capturado pelo método externo não o desfaz.
- **`REQUIRES_NEW`** abre uma transação em outra conexão, a partir do db client do contexto. Ela faz commit ou rollback por conta própria, e não enxerga o que a transação ativa ainda não commitou. Com um ORM cujo db client resolve para a transação ativa (como o MikroORM, veja abaixo), ela é aberta a partir do client que o `detachDbClient()` do adapter devolve.
- **`NESTED`** (o padrão) abre um **save point** dentro da transação ativa. Se o método lançar um erro, só o que foi feito nele sofre rollback, e a transação externa pode seguir em frente (se o método externo capturar o erro). Sem transação ativa, abre uma nova.
- **`SUPPORTS`**, **`MANDATORY`** e **`NEVER`** não abrem nada: só participam da transação ativa ou exigem a presença ou a ausência dela. **`NOT_SUPPORTED`** pausa a transação ativa enquanto o método executa, então os repositories dele voltam a usar o db client (ou, com um adapter que implementa o `detachDbClient()`, um client desanexado da transação ativa, compartilhado pelo método inteiro). Um método `@Transactional` ou um `repository.transaction()` chamado a partir dele abre uma transação nova, independente da pausada.
- `isolationLevel`, `timeoutMs` e `adapterOptions` só são usados quando uma transação é aberta (`REQUIRED` sem transação ativa, `REQUIRES_NEW` e `NESTED`). No `NESTED`, eles chegam ao `execInTransaction()` do adapter, e se um save point consegue respeitá-los depende do banco.
- **ORMs com contexto de transação implícito.** No MikroORM, o `EntityManager` resolve para a transação ativa no contexto assíncrono, então, enquanto uma está aberta, até o db client do contexto roda dentro dela. Para abrir uma transação independente e para rodar fora da transação ativa, o manager usa o client devolvido pelo `detachDbClient()`, hook estático opcional da classe do adapter, que o `@vsrepo/mikro-orm-adapter` implementa. Um adapter de um ORM assim que não o implementa roda o `REQUIRES_NEW` como save point e o `NOT_SUPPORTED` dentro da transação ativa. O mesmo acontece dentro de uma transação aberta direto no ORM (ex.: `em.transactional()`), que o manager não enxerga: abra-a com `@Transactional`, `manager.run()` ou `repository.transaction()`. Adapters de ORMs cujo client raiz está sempre fora de qualquer transação, como o Prisma, não precisam dele.
- **`REQUIRES_NEW` e `NOT_SUPPORTED` precisam de uma segunda conexão.** Em bancos com uma conexão só (SQLite, PGlite), eles esperam a transação ativa terminar, o que nunca acontece enquanto ela espera por eles: use-os com um banco que tenha pool de conexões.

> [!WARNING]
>
> Não execute métodos `NESTED` da mesma transação em paralelo (ex.: com `Promise.all`): o Prisma os rejeita, e no MikroORM um rollback pode desfazer ou manter as escritas erradas. Execute-os em sequência ou use `REQUIRED`.

#### Mudando o padrão

A option `defaultPropagation` do `forRoot`/`forRootAsync` define a propagation de todo `@Transactional` e `manager.run()` do contexto que não passa uma `propagation` própria. Ela recebe um `VSRepoPropagation` ou o valor string dele:

```typescript
VSRepositoryModule.forRoot({
    adapter: Prisma7Adapter,
    dbClient: prisma,
    defaultPropagation: VSRepoPropagation.REQUIRED,
});
```

Cada contexto tem o seu padrão.

### Transações aninhadas com `repository.transaction()`

Dentro de um escopo `@Transactional`, o `repository.transaction(fn)` participa da transação ativa. Quando a chamada passa `db`, o adapter abre a transação como pedido: passe a transação ativa (o `repository.getDbClient()` a devolve dentro de um escopo) para abrir uma aninhada, ou o client raiz para abrir uma independente (no MikroORM, o client devolvido pelo `MikroOrmAdapter.detachDbClient(em)`). O `tx` que o `fn` recebe precisa ser passado como `{ db: tx }`, como em qualquer chamada de `repository.transaction()`:

```typescript
@Transactional()
async checkout(dto: CheckoutDto) {
    await this.orderRepository.transaction(
        async nestedTx => {
            await this.auditRepository.create(dto.audit, { db: nestedTx });
        },
        { db: this.orderRepository.getDbClient() }, // a transação ativa: um save point
    );
}
```

### Aninhamento e participação

- Um método `@Transactional` chamado dentro de outro abre um **save point** na transação ativa daquele contexto por padrão (`NESTED`): se o método interno lançar e o externo capturar o erro, só o que o interno gravou sofre rollback. Veja [Propagation](#propagation).
- Um método sem `@Transactional` chamado de dentro de um transacional executa na mesma transação.
- Chamado fora de uma transação, um método `@Transactional` abre a sua própria, e ela termina quando ele termina. Dois métodos transacionais chamados em sequência por um método não transacional são duas transações separadas: para torná-los atômicos, deixe o chamador `@Transactional` também.
- Os contextos são independentes: um método `@Transactional({ contextName: "reporting" })` abre uma transação apenas nesse banco. Não há atomicidade entre bancos.

### O que você precisa saber

- **O `getDbClient()` muda de significado dentro de um escopo.** Ele é documentado como o client usado fora de transações; dentro de um `@Transactional` ele devolve o client da transação.
- **O método precisa ser `async`.** Caso contrário, o `@Transactional` lança um erro quando a classe é carregada.
- **Não deixe trabalho rodando.** Promises sem `await` que continuam executando depois que o método retorna usariam uma transação que já terminou.
- **Generators e Observables não são suportados.** Eles só executam depois que o método retorna, quando a transação já terminou: o que gravam **não sofre rollback** em caso de erro. Consuma-os dentro de um método `async`, com `for await` ou `await lastValueFrom(observable)`. Um método `async` que retorna um `Observable` não é detectado.
- **Objetos que o Nest não cria usam o último manager do contexto.** O Nest dá a cada provider e controller o próprio transaction manager. Em métodos estáticos e em objetos criados com `new` ou em um `useFactory`, o `@Transactional` usa o último que foi criado, que pode ser outro quando o contexto tem um db client por requisição ou há várias aplicações no processo.
- **Só os repositories participam.** Um db client usado diretamente (ex.: `prisma.user.findMany()`) não participa. Leia a transação com `VSRepoTransactionManager.current()` se precisar dela.
- **O adapter precisa implementar o `execInTransaction`.** Quando a classe do adapter não tem o hook estático, o `@Transactional` e o `manager.run()` lançam um erro explicando isso, sem executar o método, sempre que precisam abrir uma transação.
- **O timeout é o do ORM.** Sem `timeoutMs`, vale o padrão do ORM (as transações interativas do Prisma têm padrão de 5 segundos).
- **Funciona com outros decorators do Nest.** O `@Transactional()` preserva a metadata que decorators como `@Get()` ou `@UseGuards()` colocam no método.

### `VSRepoTransactionManager`

Cada contexto tem um manager, criado pelo `forRoot`/`forRootAsync`, para os casos em que um decorator não serve:

```typescript
@Injectable()
export class ImportService {
    constructor(
        private readonly transactionManager: VSRepoTransactionManager,
        private readonly userRepository: UserRepository,
    ) {}

    async importAll(rows: UserRow[]) {
        await this.transactionManager.run(async () => {
            for (const row of rows) await this.userRepository.save(row);
        });
    }
}
```

No contexto padrão o manager é fornecido sob a própria classe `VSRepoTransactionManager`, então pode ser injetado pelo tipo. Para um contexto nomeado, use `@InjectTransactionManager("context")`. O manager também é genérico: `VSRepoTransactionManager<T>` tipa o `adapterOptions` do `run()`.

| Membro              | Descrição                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `run(fn, options?)` | Executa `fn` conforme `options.propagation` (padrão: o `defaultPropagation` do contexto, `NESTED`) e devolve o que ela retorna. |
| `current()`         | O client da transação ativa no fluxo assíncrono atual, ou `undefined` fora de uma transação.                                    |
| `attach(adapter)`   | Faz um adapter participar de transações. O `forFeature` já faz isso; use só para adapters criados à mão.                        |

## Helpers de injeção

| Decorator                            | Injeta                                                                                                                                                        | Função do token                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `@InjectAdapter(entity?, ctx?)`      | O adapter de uma entidade, ou o adapter sem nome quando `entity` é omitido                                                                                    | `getAdapterToken(entity?, ctx?)`      |
| `@InjectDbClient(ctx?)`              | O db client passado ao `forRoot`                                                                                                                              | `getDbClientToken(ctx?)`              |
| `@InjectTransactionManager(ctx?)`    | O `VSRepoTransactionManager` do contexto                                                                                                                      | `getTransactionManagerToken(ctx?)`    |
| `@InjectVSRepository(entity?, ctx?)` | O `VSRepository` fornecido pelo `forFeature` com `provideRepository` (`null` quando o `provideRepository` é omitido e o `provideRepositories` está desligado) | `getVSRepositoryToken(entity?, ctx?)` |

`ctx` é o `contextName`; omita para o contexto padrão.

## Requisitos

- Node.js `>=22.12`
- `@nestjs/common` e `@nestjs/core` `^11.0.5 || ^12.0.0`
- `vsrepo` `^3.0.0-dev.17`
- Um adapter para o seu banco, como o [`@vsrepo/prisma7-adapter`](https://github.com/VSRepository/VSRepoPrisma7Adapter)
- Para usar o `@Transactional`, um adapter que implemente o `execInTransaction` estático; para o `NESTED` padrão, um que também abra uma transação aninhada quando recebe uma transação como `db` (senão, defina `defaultPropagation` como `REQUIRED`)
- `experimentalDecorators` e `emitDecoratorMetadata` habilitados no seu `tsconfig.json`

## Contribuindo

Contribuições são bem-vindas — bug reports, features e documentação. Veja o [CONTRIBUTING.pt-BR.md](./CONTRIBUTING.pt-BR.md) para as regras de escopo (este módulo vs. o [core do VSRepository](https://github.com/VSRepository/VSRepository) e os adapters), como configurar o projeto e como abrir um pull request.

## Segurança

Por favor, não abra uma issue pública para uma vulnerabilidade. Veja o [SECURITY.pt-BR.md](./SECURITY.pt-BR.md) para saber como reportar em privado.

## Licença

[MIT](./LICENSE)
