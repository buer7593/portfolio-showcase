import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const projectRoot = path.resolve(import.meta.dirname, "..");

for (const entry of ["app-image-v3.js", "app.js"]) {
  test(`${entry} serializes reference asset mutations as JSON`, () => {
    const source = readFileSync(path.join(projectRoot, "public", entry), "utf8");

    assert.match(source, /postJson\("\/api\/asset-library\/selection", \{/);
    assert.match(source, /postJson\("\/api\/asset-library\/uploads", \{/);
    assert.match(
      source,
      /postJson\("\/api\/asset-library\/uploads\/complete", \{[\s\S]*?\n\s*\}, \{ timeoutMs: 120000 \}\);/
    );
    assert.match(
      source,
      /postJson\(upload\.signPartEndpoint \|\| "\/api\/asset-library\/uploads\/parts", \{\s*id: uploadSessionId,\s*partNumber\s*\}\);/
    );

    assert.doesNotMatch(source, /apiJson\("\/api\/asset-library\/(?:selection|uploads(?:\/complete)?)", \{\s*method: "POST"/);
    assert.doesNotMatch(source, /apiJson\(upload\.signPartEndpoint \|\| "\/api\/asset-library\/uploads\/parts", \{/);
    assert.match(source, /fetch\(upload\.url, \{[\s\S]*?method: upload\.method \|\| "PUT",[\s\S]*?body: file/);
    assert.match(source, /apiJson\(`\/api\/asset-library\/uploads\?id=\$\{encodeURIComponent\(uploadSessionId\)\}`, \{\s*method: "DELETE"/);
    assert.match(source, /headers: \{ "Content-Type": "application\/json" \},\s*body: JSON\.stringify\(body\)/);
  });
}
