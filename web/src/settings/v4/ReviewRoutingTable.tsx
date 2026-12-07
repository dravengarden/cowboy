import { Table, TableBody, TableCell, TableHead, TableRow } from "@mui/material";
import { Notice, Text, useUiTokens } from "../../ui/primitives";
import { uiSize } from "../../ui/tokens/designTokens";
import { useReviewRoutingController } from "./useReviewRoutingController";

export function ReviewRoutingTable() {
  const { routing, error, loading } = useReviewRoutingController();
  const tokens = useUiTokens();
  if (error)
    return (
      <Notice tone="warning" compact>
        {error}
      </Notice>
    );
  if (!routing)
    return (
      <Text role="caption" tone="muted">
        {loading ? "Loading review routing…" : "No routing table published by this Service."}
      </Text>
    );
  return (
    <Table
      size="small"
      sx={{
        "& td, & th": { px: uiSize(6), py: uiSize(5), borderColor: tokens.border.subtle },
        "& tr:last-child td": { borderBottom: 0 },
      }}
    >
      <TableHead>
        <TableRow>
          {["Provider", "Risk", "Automatic reviewer"].map((label) => (
            <TableCell key={label}>
              <Text role="overline" tone="muted">
                {label}
              </Text>
            </TableCell>
          ))}
        </TableRow>
      </TableHead>
      <TableBody>
        {Object.entries(routing.providers).flatMap(([provider, tiers]) =>
          (["high", "routine", "economy"] as const).flatMap((tier) => {
            const rows = tiers[tier]?.auto;
            return rows?.length
              ? [
                  <TableRow key={provider + tier}>
                    <TableCell>
                      <Text role="caption" weight={620}>
                        {provider}
                      </Text>
                    </TableCell>
                    <TableCell>
                      <Text role="mono" tone="secondary">
                        {tier}
                      </Text>
                    </TableCell>
                    <TableCell>
                      <Text role="caption">
                        {rows
                          .map((row) =>
                            [row.family, row.model, row.efforts?.join("/")]
                              .filter(Boolean)
                              .join(" "),
                          )
                          .join(" · ")}
                      </Text>
                    </TableCell>
                  </TableRow>,
                ]
              : [];
          }),
        )}
      </TableBody>
    </Table>
  );
}
