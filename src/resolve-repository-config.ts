import type { VSRepoGlobalConfig } from "vsrepo";

/**
 * Builds the config of a repository from the `VSRepository` config of its context and its own
 * options, which win over it. `mergeConfig` is merged instead of replaced, so the repository's own
 * `mergeConfig` only overrides the properties it sets, as `VSRepository` does with the global one.
 *
 * Used by `VSRepositoryBase()` and by the repository `forFeature({ provideRepository })` provides.
 *
 * @param contextConfig `VSRepository` config of the context (`InjectVSRepoConfig()`).
 * @param options Options of the repository. Omit them to use the context config as it is.
 *
 * @internal
 */
export function resolveRepositoryConfig<O extends { mergeConfig?: object }>(
    contextConfig: VSRepoGlobalConfig,
    options?: O,
) {
    const { mergeConfig: contextMergeConfig, ...config } = contextConfig;
    const { mergeConfig: ownMergeConfig, ...ownConfig } = options ?? {};

    const mergeConfig =
        ownMergeConfig && contextMergeConfig
            ? { ...contextMergeConfig, ...ownMergeConfig }
            : (ownMergeConfig ?? contextMergeConfig);

    return { ...config, ...ownConfig, ...(mergeConfig ? { mergeConfig } : {}) };
}
