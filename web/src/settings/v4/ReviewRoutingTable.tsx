import { Alert, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";
import { useReviewRoutingController } from "./useReviewRoutingController";

export function ReviewRoutingTable() {
  const { routing, error, loading } = useReviewRoutingController();
  if (error) return <Alert severity="warning">{error}</Alert>;
  if (!routing)
    return (
      <Typography color="text.secondary">
        {loading ? "Loading review routing…" : "No routing table published by this Service."}
      </Typography>
    );
  return (
    <Table size="small">
      <TableHead>
        <TableRow>
          <TableCell>Provider</TableCell>
          <TableCell>Risk</TableCell>
          <TableCell>Automatic reviewer</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {Object.entries(routing.providers).flatMap(([provider, tiers]) =>
          (["high", "routine", "economy"] as const).flatMap((tier) => {
            const rows = tiers[tier]?.auto;
            return rows?.length
              ? [
                  <TableRow key={provider + tier}>
                    <TableCell>{provider}</TableCell>
                    <TableCell>{tier}</TableCell>
                    <TableCell>
                      {rows
                        .map((row) =>
                          [row.family, row.model, row.efforts?.join("/")].filter(Boolean).join(" "),
                        )
                        .join(" · ")}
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
