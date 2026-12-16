import assert from "node:assert/strict";
import { test } from "node:test";
import { inPieces } from "./in-pieces.ts";

test("something large arrives whole, in small pieces, and never says how long it is", async () => {
  // Letters of more than one byte, so that some of them fall on the edge between two pieces.
  const value = { made: [{ data: "é🎵x".repeat(1_500_000) }] };
  const response = inPieces(JSON.stringify(value), { "content-disposition": "attachment" });
  assert.equal(response.headers.get("content-length"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("content-disposition"), "attachment");
  const pieces: Uint8Array[] = [];
  const reader = response.body!.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) pieces.push(next.value);
  assert.ok(pieces.length > 100);
  assert.ok(pieces.every((piece) => piece.length > 0 && piece.length <= 64 * 1024));
  assert.ok(Buffer.concat(pieces).length > 4_500_000);
  assert.deepEqual(JSON.parse(Buffer.concat(pieces).toString()), value);
});

test("something small works the same", async () => {
  assert.deepEqual(await inPieces('{"made":[]}').json(), { made: [] });
});
