import { formatModelContextWindowTokens } from "@t3tools/shared/model";
import {
  matchesOpenRouterModelFilters,
  type OpenRouterModelFilter,
} from "@t3tools/shared/modelCatalogFilters";

import { type ModelEsque } from "../../components/chat/providerIconUtils";
import { useInterfaceTranslator } from "../../hooks/useInterfaceTranslator";

const FREE_MODEL_FILTER = new Set<OpenRouterModelFilter>(["free"]);

const VISION_MODEL_FILTER = new Set<OpenRouterModelFilter>(["vision"]);

const REASONING_MODEL_FILTER = new Set<OpenRouterModelFilter>(["reasoning"]);

export function ModelCatalogMetadata(props: {
  readonly model: ModelEsque;
  readonly providerLabel: string;
}) {
  const translate = useInterfaceTranslator().message;
  const contextTokens = props.model.capabilities?.contextWindow?.maxTokens;
  const isFree = matchesOpenRouterModelFilters(props.model, FREE_MODEL_FILTER);
  const supportsVision = matchesOpenRouterModelFilters(props.model, VISION_MODEL_FILTER);
  const supportsReasoning = matchesOpenRouterModelFilters(props.model, REASONING_MODEL_FILTER);
  const hasFeatureBadges = isFree || supportsVision || supportsReasoning;

  return (
    <div
      className="mt-1 flex min-w-0 items-center gap-1.5 overflow-hidden text-3xs leading-none text-muted-foreground/70"
      data-model-picker-catalog-metadata="true"
    >
      <span className="max-w-[38%] shrink-0 truncate font-medium text-muted-foreground">
        {props.providerLabel}
      </span>
      {contextTokens ? (
        <>
          <span className="shrink-0 opacity-35" aria-hidden="true">
            ·
          </span>
          <span className="shrink-0 tabular-nums">
            {translate("chat.model.context", {
              tokens: formatModelContextWindowTokens(contextTokens),
            })}
          </span>
        </>
      ) : null}
      {hasFeatureBadges ? (
        <span className="flex min-w-0 items-center gap-1 overflow-hidden">
          {isFree ? (
            <span className="shrink-0 rounded-catalog-chip bg-success/10 px-1 py-0.5 font-medium text-success-foreground">
              {translate("chat.model.free")}
            </span>
          ) : null}
          {supportsVision ? (
            <span className="shrink-0 rounded-catalog-chip bg-foreground/[0.045] px-1 py-0.5">
              {translate("chat.model.vision")}
            </span>
          ) : null}
          {supportsReasoning ? (
            <span className="shrink-0 rounded-catalog-chip bg-foreground/[0.045] px-1 py-0.5">
              {translate("chat.model.reasoning")}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
