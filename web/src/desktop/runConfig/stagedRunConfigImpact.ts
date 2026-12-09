import type { ConfigOption } from "../../protocol";
import type { ProviderConfigOptionPresentation } from "../../providerConfigOptions";
import {
  type CacheImpactContext,
  cacheBreakingChanges,
  currentModelOptionValue,
} from "../cacheImpactPolicy";
import { currentOptionName, optionLabel } from "../runConfigOptions";

/** Report the effective draft differences using the exact Provider presentation
 * and live Service cache-impact policy. */
export function stagedRunConfigImpact(
  options: readonly ConfigOption[],
  draftOptions: readonly ConfigOption[],
  draftChanges: readonly { configId: string; value: string | boolean }[],
  presentations: ReadonlyMap<string, ProviderConfigOptionPresentation>,
  context?: CacheImpactContext | null,
) {
  const resolvedContext = context
    ? { ...context, model: context.model ?? currentModelOptionValue(options) }
    : undefined;
  return cacheBreakingChanges(
    draftChanges.flatMap(({ configId }) => {
      const from = options.find((option) => option.id === configId);
      const to = draftOptions.find((option) => option.id === configId);
      return from && to
        ? [
            {
              optionId: configId,
              label: optionLabel(from),
              from: currentOptionName(from),
              to: currentOptionName(to),
              reason: "The provider may rebuild its cached prompt prefix",
            },
          ]
        : [];
    }),
    { configuration: { options: [...presentations.values()] } },
    "live",
    resolvedContext,
  );
}
