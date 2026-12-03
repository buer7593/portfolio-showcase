import test from "node:test";
import assert from "node:assert/strict";
import { prepareClientHistoryRecord, assertUnambiguousAssetOwner, createHistoryAssetOwnerLookup, unreferencedHistoryObjects } from "../history-asset-security.js";
import { createAssetLibraryStore } from "../asset-library-store.js";

const existing = { localId: "alice-output", owner: "alice", storedImage: "alice.png",
  url: "/api/stored-image?file=alice.png", originalUrl: "https://provider.invalid/alice.png", cosImageKey: "images/alice.png" };

test("request ownership lookup visits each record once and preserves all conflicting owners", () => {
  let reads=0;
  const records=Array.from({length:1910},(_,i)=>({owner:"alice",files:[{category:"images",file:`${i}.png`}]}));
  records.push({owner:"bob",files:[{category:"images",file:"0.png"}]});
  records.push({owner:"",files:[{category:"images",file:"1.png"}]});
  const check=createHistoryAssetOwnerLookup(records,r=>{reads++;return r.files;},r=>r.owner);
  for(let i=2;i<202;i++)check("images",`${i}.png`,"alice");
  assert.equal(reads,1912);
  for(const file of ["0.png","1.png","absent.png"])assert.throws(()=>check("images",file,"alice"),{status:404});
  assert.throws(()=>check("previews","2.png","alice"),{status:404});
  assert.throws(()=>check("images","2.png","bob"),{status:404});
});

test("client cannot introduce storage paths, COS keys or URLs into a new or existing history", () => {
  for (const field of ["storedImage", "sourceStoredImage", "storedPreview", "storedThumbnail", "cosImageKey", "cosSourceImageKey", "cosPreviewKey", "cosThumbnailKey", "url", "originalUrl", "sourceOriginalUrl", "previewUrl", "thumbnailUrl"]) {
    for (const previous of [undefined, existing]) {
      assert.throws(() => prepareClientHistoryRecord({ localId: "alice-output", [field]: "victim.png" }, previous, "alice"), { status: 403 });
    }
  }
});

test("roundtrip accepts own CDN and provider aliases but strips all client-controlled output metadata", () => {
  const result = prepareClientHistoryRecord({ ...existing, url: "https://cdn.invalid/images/alice.png?signature=fixture",
    raw: { url: "victim.png" }, archiveStatus: "archived", batchItems: [{ cosImageKey: "victim" }],
    payload: { prompt: "draft", owner: "victim", cosImageKey: "victim", images: [] }, unknown: true }, existing, "alice");
  assert.deepEqual(result, { localId: "alice-output", owner: "alice", payload: { prompt: "draft", images: [], owner: "alice" } });
  assert.doesNotThrow(() => prepareClientHistoryRecord({ localId: "alice-output", url: existing.originalUrl }, existing, "alice"));
  assert.equal(prepareClientHistoryRecord({ localId: "draft", payload: { prompt: "new prompt" } }, undefined, "alice").payload.prompt, "new prompt");
});

test("conflicting ownership fails regardless of history order and shared references prevent physical deletion", () => {
  const records = [{ owner: "alice", file: "shared.png" }, { owner: "bob", file: "shared.png" }];
  const includes = (record, category, file) => record.file === file;
  for (const ordered of [records, [...records].reverse()]) {
    for (const owner of ["alice", "bob"]) assert.throws(() => assertUnambiguousAssetOwner(ordered, "images", "shared.png", owner, includes, (r) => r.owner), { status: 404 });
  }
  assert.doesNotThrow(() => assertUnambiguousAssetOwner([records[0]], "images", "shared.png", "alice", includes, (r) => r.owner));
  assert.deepEqual(unreferencedHistoryObjects([{ category: "images", file: "shared.png" }, { category: "images", file: "unused.png" }], records,
    (r) => [{ category: "images", file: r.file }]), [{ category: "images", file: "unused.png" }]);
});

test("asset library retains generated objects referenced by active or trashed assets across accounts", async () => {
  const store = createAssetLibraryStore({ dbPath: ":memory:" });
  await store.init();
  try {
    await store.createAsset({ id: "library-copy", owner: "bob", name: "retained", kind: "other", sourceType: "generation",
      sourceHistoryId: "alice-output", referenceUrl: "/api/stored-reference?file=retained.png", cosObject: "images/retained.png" });
    assert.equal(await store.isGeneratedObjectReferenced({ file: "anything.png", historyIds: ["alice-output"] }), true);
    assert.equal(await store.isGeneratedObjectReferenced({ file: "retained.png" }), true);
    await store.softDeleteAsset("bob", "library-copy");
    assert.equal(await store.isGeneratedObjectReferenced({ file: "retained.png" }), true);
    assert.equal(await store.isGeneratedObjectReferenced({ file: "unused.png" }), false);
  } finally { store.close(); }
});
