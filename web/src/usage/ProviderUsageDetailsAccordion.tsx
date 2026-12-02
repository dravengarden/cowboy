import ExpandMore from "@mui/icons-material/ExpandMore";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Stack,
  Typography,
} from "@mui/material";
import {
  activityCacheStats,
  activityCostStats,
  percentLabel,
} from "../activityUsage";
import { InfoRow } from "../components/InfoRow";
import { usageActivityModelLabel } from "../usageHostMap";
import { type JsonRecord, num, type ProviderUsage, record } from "../usageLimits";
import {
  agentName,
  formatBytes,
  formatCurrency,
  formatEstimatedCost,
  formatTokens,
  lowHitCauseName,
  type ProviderActivityStats,
  str,
} from "./providerUsageActivityModel";

function AgentDetailExtraRows({
  usage,
  cache,
  cost,
  totals,
  durationObservations,
  requestShapeObservations,
  operationSummary,
  pricingCurrency,
}: {
  usage: ProviderUsage;
  cache: ReturnType<typeof activityCacheStats>;
  cost: ReturnType<typeof activityCostStats>;
  totals: JsonRecord | undefined;
  durationObservations: number;
  requestShapeObservations: number;
  operationSummary: string;
  pricingCurrency: string | undefined;
}): React.JSX.Element {
  return (
    <>
                          {cost && (
                            <>
                              <InfoRow
                                k="Cache savings"
                                v={formatCurrency(
                                  cost.cacheSavings,
                                  pricingCurrency,
                                )}
                              />
                              <InfoRow
                                k="Cache miss premium"
                                v={formatCurrency(
                                  cost.cacheMissPremium,
                                  pricingCurrency,
                                )}
                              />
                              {cost.searchRequests + cost.fetchRequests > 0 && (
                                <InfoRow
                                  k="Search / fetch"
                                  v={`${formatTokens(cost.searchRequests)} / ${
                                    formatTokens(cost.fetchRequests)
                                  } · ${
                                    formatCurrency(
                                      cost.serverToolCost,
                                      pricingCurrency,
                                    )
                                  }`}
                                />
                              )}
                              <InfoRow
                                k="Price coverage"
                                v={percentLabel(cost.priceCoverageRate)}
                              />
                              <InfoRow
                                k="Model family"
                                v={cost.modelFamilies.length > 0
                                  ? cost.modelFamilies.map((family) =>
                                    usageActivityModelLabel(
                                      family,
                                      usage.provider,
                                    )
                                  ).join(" + ")
                                  : "Unknown"}
                              />
                            </>
                          )}
                          <Typography variant="caption" color="text.secondary">
                            {formatTokens(cache.explicitRequests)} explicit ·
                            {" "}
                            {formatTokens(cache.derivedRequests)}{" "}
                            exact-derived · {formatTokens(cache.absentRequests)}
                            {" "}
                            missing cache observations
                          </Typography>
                          {operationSummary && (
                            <InfoRow k="Operations" v={operationSummary} />
                          )}
                          {requestShapeObservations > 0 && (
                            <InfoRow
                              k="Average request"
                              v={formatBytes(
                                (num(totals?.requestBytes) ?? 0) /
                                  requestShapeObservations,
                              )}
                            />
                          )}
                          {durationObservations > 0 && (
                            <InfoRow
                              k="Average gateway time"
                              v={`${
                                Math.round(
                                  (num(totals?.durationMs) ?? 0) /
                                    durationObservations,
                                ).toLocaleString()
                              } ms`}
                            />
                          )}
                          {(num(totals?.completionObservations) ?? 0) > 0 && (
                            <InfoRow
                              k="Complete responses"
                              v={`${
                                formatTokens(num(totals?.completedRequests))
                              } / ${
                                formatTokens(
                                  num(totals?.completionObservations),
                                )
                              }`}
                            />
                          )}
                          {(num(totals?.compatibilityFixes) ?? 0) > 0 && (
                            <InfoRow
                              k="Compatibility fixes"
                              v={formatTokens(num(totals?.compatibilityFixes))}
                            />
                          )}
    </>
  );
}

function AgentDetailCard({
  agent,
  value,
  usage,
  stats,
}: {
  agent: string;
  value: unknown;
  usage: ProviderUsage;
  stats: ProviderActivityStats;
}): React.JSX.Element {
  const { costByAgent, byAgentOperation, pricingCurrency } = stats;

                    const totals = record(value);
                    const cache = activityCacheStats(totals);
                    const cost = activityCostStats(
                      record(costByAgent?.[agent]),
                    );
                    const durationObservations =
                      num(totals?.durationObservations) ?? 0;
                    const requestShapeObservations =
                      num(totals?.requestShapeObservations) ?? 0;
                    const operations = record(byAgentOperation?.[agent]);
                    const operationSummary = operations
                      ? Object.entries(operations)
                        .filter(([operation]) => operation !== "legacy")
                        .map(([operation, operationTotals]) =>
                          `${
                            operation === "responses"
                              ? "Responses"
                              : operation === "compact"
                              ? "Compact"
                              : operation === "messages"
                              ? "Messages"
                              : operation
                          } ${
                            formatTokens(num(record(operationTotals)?.requests))
                          }`
                        )
                        .join(" · ")
                      : "";
                    return (
                      <Box
                        key={agent}
                        sx={{
                          borderRadius: 1.5,
                          bgcolor: "action.hover",
                          px: 1.1,
                          py: 0.9,
                        }}
                      >
                        <Stack spacing={0.55}>
                          <Stack direction="row" justifyContent="space-between">
                            <Typography variant="body2" fontWeight={700}>
                              {agentName(agent, usage.provider)}
                            </Typography>
                            <Typography
                              variant="caption"
                              color="text.secondary"
                            >
                              {formatTokens(num(totals?.requests))} requests
                            </Typography>
                          </Stack>
                          <InfoRow
                            k="Input / output"
                            v={`${formatTokens(num(totals?.inputTokens))} / ${
                              formatTokens(num(totals?.outputTokens))
                            }`}
                          />
                          <InfoRow
                            k="Reasoning"
                            v={formatTokens(num(totals?.reasoningTokens))}
                          />
                          <InfoRow
                            k="Cache hit rate"
                            v={percentLabel(cache.hitRate)}
                          />
                          <InfoRow
                            k="Est. spend"
                            v={formatEstimatedCost(cost, pricingCurrency)}
                          />
                          <InfoRow
                            k="Cost / request"
                            v={formatEstimatedCost(
                              cost,
                              pricingCurrency,
                              cost?.costPerRequest,
                            )}
                          />
                          <InfoRow
                            k="Cost / 1M tokens"
                            v={formatEstimatedCost(
                              cost,
                              pricingCurrency,
                              cost?.costPerMTokens,
                            )}
                          />
                          <AgentDetailExtraRows
                            usage={usage}
                            cache={cache}
                            cost={cost}
                            totals={totals}
                            durationObservations={durationObservations}
                            requestShapeObservations={requestShapeObservations}
                            operationSummary={operationSummary}
                            pricingCurrency={pricingCurrency}
                          />
                        </Stack>
                      </Box>
                    );

}

function AgentDetailsBreakdown({
  usage,
  stats,
}: {
  usage: ProviderUsage;
  stats: ProviderActivityStats;
}): React.JSX.Element {
  const { byAgent } = stats;
  return (
    <>
{byAgent && Object.entries(byAgent).map(([agent, value]) => (
        <AgentDetailCard key={agent} agent={agent} value={value} usage={usage} stats={stats} />
      ))}
    </>
  );
}

function TelemetryQualitySection({
  stats,
}: {
  stats: ProviderActivityStats;
}): React.JSX.Element {
  const {
    byMachine,
    requests,
    lineageRequests,
    bySessionAttribution,
    attributedRoleRequests,
    byRequestRole,
    byResolvedModel,
    byModelRevision,
    byGatewayBuild,
  } = stats;
  return (
    <>
                  {byMachine && Object.keys(byMachine).length > 0 && (
                    <Box sx={{ pt: 0.35 }}>
                      <Typography variant="caption" color="text.secondary">
                        Coverage by Machine
                      </Typography>
                      {Object.entries(byMachine).map(([machine, value]) => (
                        <InfoRow
                          key={machine}
                          k={machine}
                          v={`${
                            formatTokens(num(record(value)?.requests))
                          } requests`}
                        />
                      ))}
                    </Box>
                  )}
                  {requests !== undefined && requests > 0 && (
                    <Stack spacing={0.35} sx={{ pt: 0.25 }}>
                      <Typography variant="caption" color="text.secondary">
                        Telemetry quality
                      </Typography>
                      <InfoRow
                        k="Schema v3+"
                        v={`${formatTokens(lineageRequests)} / ${
                          formatTokens(requests)
                        } · ${
                          percentLabel(
                            requests > 0
                              ? lineageRequests * 100 / requests
                              : undefined,
                          )
                        }`}
                      />
                      {bySessionAttribution && (
                        <InfoRow
                          k="Lineage attribution"
                          v={Object.entries(bySessionAttribution)
                            .map(([name, value]) =>
                              `${name} ${
                                formatTokens(num(record(value)?.requests))
                              }`
                            )
                            .join(" · ")}
                        />
                      )}
                      {lineageRequests > 0 && (
                        <InfoRow
                          k="Request role attribution"
                          v={`${formatTokens(attributedRoleRequests)} / ${
                            formatTokens(lineageRequests)
                          } · ${
                            percentLabel(
                              attributedRoleRequests * 100 / lineageRequests,
                            )
                          }`}
                        />
                      )}
                      {byRequestRole && attributedRoleRequests > 0 && (
                        <InfoRow
                          k="Attributed roles"
                          v={Object.entries(byRequestRole)
                            .filter(([role]) => role !== "unknown")
                            .map(([role, value]) =>
                              `${role} ${
                                formatTokens(num(record(value)?.requests))
                              }`
                            )
                            .join(" · ")}
                        />
                      )}
                      {byResolvedModel &&
                        Object.keys(byResolvedModel).some(Boolean) && (
                        <InfoRow
                          k="Resolved models"
                          v={Object.entries(byResolvedModel)
                            .filter(([model]) => model !== "")
                            .map(([model, value]) =>
                              `${model} ${
                                formatTokens(num(record(value)?.requests))
                              }`
                            )
                            .join(" · ")}
                        />
                      )}
                      {byModelRevision &&
                        Object.keys(byModelRevision).some(Boolean) && (
                        <InfoRow
                          k="Provider revisions"
                          v={Object.entries(byModelRevision)
                            .filter(([revision]) => revision !== "")
                            .map(([revision, value]) =>
                              `${revision} ${
                                formatTokens(num(record(value)?.requests))
                              }`
                            )
                            .join(" · ")}
                        />
                      )}
                      {byGatewayBuild &&
                        Object.keys(byGatewayBuild).filter(Boolean).length >
                          0 &&
                        (
                          <InfoRow
                            k="Gateway builds"
                            v={String(
                              Object.keys(byGatewayBuild).filter(Boolean)
                                .length,
                            )}
                          />
                        )}
                    </Stack>
                  )}
    </>
  );
}

function LowHitAndTimelineSection({
  activity,
  stats,
}: {
  activity: JsonRecord | undefined;
  stats: ProviderActivityStats;
}): React.JSX.Element {
  const { lowHitByCause, lowHitCostByCause, pricingCurrency, timeline } = stats;
  return (
    <>
                  {lowHitByCause && Object.keys(lowHitByCause).length > 0 && (
                    <Stack spacing={0.35} sx={{ pt: 0.25 }}>
                      <Typography variant="caption" color="text.secondary">
                        Low-hit diagnosis · ≥8K input and &lt;10% hit
                      </Typography>
                      {Object.entries(lowHitByCause).map(([cause, value]) => {
                        const totals = record(value);
                        const cost = activityCostStats(
                          record(lowHitCostByCause?.[cause]),
                        );
                        return (
                          <InfoRow
                            key={cause}
                            k={lowHitCauseName(cause)}
                            v={`${formatTokens(num(totals?.requests))} req${
                              cost
                                ? ` · ${
                                  formatEstimatedCost(
                                    cost,
                                    pricingCurrency,
                                    cost.cacheMissPremium,
                                  )
                                } miss premium`
                                : ""
                            }`}
                          />
                        );
                      })}
                    </Stack>
                  )}
                  {timeline.length > 0 && (
                    <Stack spacing={0.35} sx={{ pt: 0.25 }}>
                      <Typography variant="caption" color="text.secondary">
                        Recent activity
                      </Typography>
                      {timeline.map((entry) => {
                        const totals = record(entry.totals);
                        const bucketCache = activityCacheStats(totals);
                        const cacheLabel = bucketCache.hitRate === undefined
                          ? ""
                          : ` · ${percentLabel(bucketCache.hitRate)} cache`;
                        const startMs = num(entry.startMs);
                        const label = startMs === undefined
                          ? "Unknown time"
                          : new Intl.DateTimeFormat(
                            undefined,
                            str(activity?.bucket) === "hour"
                              ? {
                                month: "short",
                                day: "numeric",
                                hour: "2-digit",
                              }
                              : { month: "short", day: "numeric" },
                          ).format(new Date(startMs));
                        return (
                          <InfoRow
                            key={String(startMs ?? label)}
                            k={label}
                            v={`${formatTokens(num(totals?.requests))} req · ${
                              formatTokens(num(totals?.inputTokens))
                            } in${cacheLabel}`}
                          />
                        );
                      })}
                    </Stack>
                  )}
                
    </>
  );
}

export function ProviderUsageDetailsAccordion({
  usage,
  activity,
  stats,
}: {
  usage: ProviderUsage;
  activity: JsonRecord | undefined;
  stats: ProviderActivityStats;
}): React.JSX.Element {
  const { summary, blockingErrors, transientErrors, errors } = stats;
  return (
            <Accordion
              disableGutters
              elevation={0}
              sx={{
                bgcolor: "transparent",
                "&::before": { display: "none" },
              }}
            >
              <AccordionSummary
                expandIcon={<ExpandMore />}
                sx={{
                  minHeight: 40,
                  px: 0,
                  "& .MuiAccordionSummary-content": { my: 0.5 },
                }}
              >
                <Typography variant="body2" fontWeight={600}>
                  Usage details
                </Typography>
              </AccordionSummary>
              <AccordionDetails sx={{ px: 0, pt: 0 }}>
                <Stack spacing={0.75}>
                  <InfoRow
                    k="Input tokens"
                    v={formatTokens(num(summary?.inputTokens))}
                  />
                  <InfoRow
                    k="Output tokens"
                    v={formatTokens(num(summary?.outputTokens))}
                  />
                  <InfoRow
                    k="Reasoning tokens"
                    v={formatTokens(num(summary?.reasoningTokens))}
                  />
                  <InfoRow
                    k="Blocking provider errors"
                    v={(blockingErrors ?? 0).toLocaleString()}
                  />
                  <InfoRow
                    k="Retryable provider failures"
                    v={(transientErrors ?? 0).toLocaleString()}
                  />
                  <InfoRow
                    k="All failed requests"
                    v={(errors ?? 0).toLocaleString()}
                  />
                  
                  <AgentDetailsBreakdown usage={usage} stats={stats} />
                  <TelemetryQualitySection stats={stats} />
                  <LowHitAndTimelineSection activity={activity} stats={stats} />
</Stack>
              </AccordionDetails>
            </Accordion>
  );
}
