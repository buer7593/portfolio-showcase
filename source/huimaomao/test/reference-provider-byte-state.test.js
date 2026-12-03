import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { cliProxyReferenceImage, expandRequestImage } from "../server.js";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=", "base64");

test("reference bytes survive the same expansion and provider preparation used by generation", async () => {
  const source = `data:image/png;base64,${PNG.toString("base64")}`;
  const expanded = await expandRequestImage(source);
  const providerReference = await cliProxyReferenceImage(expanded, 0);

  assert.equal(
    createHash("sha256").update(providerReference.buffer).digest("hex"),
    createHash("sha256").update(PNG).digest("hex")
  );
  assert.equal(providerReference.mime, "image/png");
});
