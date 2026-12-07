/**
 * How `@Transactional()` and `VSRepoTransactionManager.run()` behave when the context already has an
 * active transaction (and when it doesn't). The default of a context is `NESTED`, and can be changed with
 * the `defaultPropagation` option of `VSRepositoryModule.forRoot()`/`forRootAsync()`.
 *
 * @publicApi
 */
export enum VSRepoPropagation {
    /**
     * Joins the active transaction (no save point), or opens a new one if there is none.
     */
    REQUIRED = "REQUIRED",
    /**
     * Always opens a new transaction, independent of the active one (which is suspended until it ends).
     * The two transactions use different connections, and the new one can't see what the active one
     * hasn't committed.
     */
    REQUIRES_NEW = "REQUIRES_NEW",
    /**
     * Opens a nested transaction (a save point) inside the active one, so a failure rolls back only the
     * work done in it. Without an active transaction, it opens a new one. The default.
     */
    NESTED = "NESTED",
    /**
     * Joins the active transaction, or runs without a transaction if there is none.
     */
    SUPPORTS = "SUPPORTS",
    /**
     * Joins the active transaction, and throws an error (without running) if there is none.
     */
    MANDATORY = "MANDATORY",
    /**
     * Runs without a transaction, and throws an error (without running) if there is one active.
     */
    NEVER = "NEVER",
    /**
     * Runs without a transaction: if one is active, it is suspended while the method runs.
     */
    NOT_SUPPORTED = "NOT_SUPPORTED",
}
