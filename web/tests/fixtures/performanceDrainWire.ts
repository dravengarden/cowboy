// Decode the bytes sent to the synthetic OTLP endpoint, not the monitor's
// local drain result. Only the OTLP histogram request fields used here matter.
import { strict as assert } from "node:assert";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { DeliveryCoverage, readDelivery } from "../../../tools/frontend-performance-delivery";
import {
  performanceOperations,
  type PerformanceOperation,
} from "../../src/services/performanceMonitor";

type Field = number | Buffer;
function fields(bytes: Buffer): Map<number, Field[]> {
  let offset = 0;
  const varint = (): number => {
    let result = 0;
    let shift = 0;
    for (;;) {
      const value = bytes[offset++];
      assert(value !== undefined && shift <= 49, "invalid protobuf varint");
      result += (value & 127) * 2 ** shift;
      if (value < 128) return result;
      shift += 7;
    }
  };
  const result = new Map<number, Field[]>();
  while (offset < bytes.length) {
    const tag = varint();
    const wire = tag & 7;
    let field: Field;
    if (wire === 0) field = varint();
    else {
      const size = wire === 1 ? 8 : wire === 5 ? 4 : wire === 2 ? varint() : -1;
      assert(size >= 0 && offset + size <= bytes.length, "invalid protobuf field");
      field = bytes.subarray(offset, offset + size);
      offset += size;
    }
    const number = tag >>> 3;
    const values = result.get(number) ?? [];
    values.push(field);
    result.set(number, values);
  }
  return result;
}

function messages(parent: Map<number, Field[]>, tag: number) {
  return (parent.get(tag) ?? []).map((value) => {
    assert(Buffer.isBuffer(value));
    return fields(value);
  });
}

function stringField(field: Field | undefined): string {
  assert(Buffer.isBuffer(field));
  return field.toString("utf8");
}

function intField(field: Field | undefined): number {
  if (field === undefined) return 0;
  if (typeof field === "number") return field;
  assert.equal(field.byteLength, 8);
  return Number(field.readBigUInt64LE());
}

function histogramCounts(point: Map<number, Field[]>): number[] {
  return (point.get(6) ?? []).flatMap((field) => {
    assert(Buffer.isBuffer(field) && field.byteLength % 8 === 0);
    return Array.from({ length: field.byteLength / 8 }, (_, i) =>
      Number(field.readBigUInt64LE(i * 8)),
    );
  });
}

export function decodePerformanceRequest(body: Uint8Array) {
  const [resource, ...otherResources] = messages(fields(Buffer.from(body)), 1);
  assert(resource && otherResources.length === 0);
  const [scope, ...otherScopes] = messages(resource, 2);
  assert(scope && otherScopes.length === 0);
  const [metric, ...otherMetrics] = messages(scope, 2);
  assert(metric && otherMetrics.length === 0, "one operation per request");
  const name = stringField(metric.get(1)?.[0]);
  const operation = (Object.keys(performanceOperations) as PerformanceOperation[]).find(
    (operation) => performanceOperations[operation].metric === name,
  );
  assert(operation, name);
  const [histogram, ...others] = messages(metric, 9);
  assert(histogram && others.length === 0);
  const points = messages(histogram, 1).map((point) => {
    const attrs = Object.fromEntries(
      messages(point, 9).map((attribute) => {
        const key = stringField(attribute.get(1)?.[0]);
        const [value] = messages(attribute, 2);
        assert(value);
        return [key, value.has(1) ? stringField(value.get(1)?.[0]) : intField(value.get(3)?.[0])];
      }),
    );
    const buckets = histogramCounts(point);
    const count = intField(point.get(4)?.[0]);
    assert.equal(
      count,
      buckets.reduce((sum, n) => sum + n, 0),
    );
    assert.equal(buckets.length, 22);
    // Match the Controller's page normalization for this synthetic principal.
    const delivery = readDelivery({
      ...attrs,
      page: createHash("sha256").update(`test:${attrs.page}`).digest("hex").slice(0, 32),
    });
    assert(delivery, "invalid delivery snapshot");
    return { attrs, count, buckets, delivery };
  });
  assert(points.length > 0);
  for (const point of points)
    assert.deepEqual(point.delivery, points[0]!.delivery, "split coverage snapshot");
  return { operation, points, snapshot: points[0]!.delivery.snapshot };
}

export type PerformanceWireBatch = ReturnType<typeof decodePerformanceRequest>;

export function deliveredEnds(batch: PerformanceWireBatch): number {
  return batch.points.reduce(
    (count, point) => count + (point.attrs.milestone === "end" ? point.count : 0),
    0,
  );
}

/** Use the same delivery formula as the Controller/Clio reference report,
 * including sequence gaps, not a ratio inferred from local queue removal. */
export function summarizeDelivery(
  batches: PerformanceWireBatch[],
  operation: PerformanceOperation,
) {
  const coverage = new DeliveryCoverage();
  for (const batch of batches.filter((batch) => batch.operation === operation)) {
    for (const point of batch.points) {
      const key = JSON.stringify(point.attrs);
      coverage.add(point.delivery, key, point.buckets, point.attrs.milestone === "end");
    }
  }
  return coverage.summarize();
}
