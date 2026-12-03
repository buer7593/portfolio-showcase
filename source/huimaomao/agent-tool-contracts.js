import {MANDRAMA_LIMITS} from './public/mandrama-limits.js';
const AGENT_TOOL_CONTRACT_VERSION = 1;

const ID = Object.freeze({ type: "string", minLength: 1, maxLength: 200 });
const REVISION = Object.freeze({ type: "integer", minimum: 0 });
const SCRIPT_REVISION = Object.freeze({ ...REVISION, description: "Use document.revision from mandrama.script.get, not project.revision. Re-read the screenplay after an applied proposal or handoff." });
const POSITIVE_REVISION = Object.freeze({ type: "integer", minimum: 1 });
const SHA256 = Object.freeze({ type: "string", pattern: "^[a-f0-9]{64}$" });
const MEDIA_TIME={type:'number',minimum:0,maximum:7200};
const MEDIA_EDIT_SETTINGS=objectSchema({schemaVersion:{type:'integer',const:1},subtitlesEnabled:{type:'boolean'},subtitleMode:{enum:['dialogue','custom']},originalVolume:{type:'number',minimum:0,maximum:2},
  cues:{type:'array',maxItems:100,items:objectSchema({id:ID,shotId:ID,inSeconds:MEDIA_TIME,outSeconds:MEDIA_TIME,text:{type:'string',minLength:1,maxLength:500}},['id','shotId','inSeconds','outSeconds','text'])},
  soundtrack:{anyOf:[{type:'null'},objectSchema({assetId:ID,assetVersionId:ID,sha256:SHA256,inSeconds:MEDIA_TIME,outSeconds:MEDIA_TIME,offsetSeconds:MEDIA_TIME,volume:{type:'number',minimum:0,maximum:2},loop:{type:'boolean'},fadeInSeconds:MEDIA_TIME,fadeOutSeconds:MEDIA_TIME},['assetId','sha256','inSeconds','outSeconds','offsetSeconds','volume','loop','fadeInSeconds','fadeOutSeconds'])]}
},['schemaVersion','subtitlesEnabled','subtitleMode','originalVolume','cues','soundtrack']);
const TEXT_ITEM = Object.freeze({ type: "string", minLength: 1, maxLength: 20_000 });
const PAID_IMAGE_MODELS = Object.freeze([
  "gpt-image-2",
  "nano-banana-pro-4k-vip",
  "nano-banana-2-4k-cl",
  "gemini-nano-banana-2.1",
  "gemini-nano-banana-2.1-ext"
]);

const PROJECT_MASK_ASSET=objectSchema({assetId:ID,assetVersionId:ID,sha256:SHA256},['assetId','assetVersionId','sha256']);
const ELEMENT_VIEWS_FIELDS={operationId:ID,expectedRevision:POSITIVE_REVISION,kind:{enum:['character','scene','prop']},source:PROJECT_MASK_ASSET,views:{type:'array',minItems:1,maxItems:6,items:objectSchema({label:{type:'string',minLength:1,maxLength:40},binding:PROJECT_MASK_ASSET},['label','binding'])},identityReviewed:{const:true}};
const PROJECT_SPEECH_INPUT=objectSchema({connectionId:ID,model:ID,text:{type:'string',minLength:1,maxLength:4096},voice:{type:'string',minLength:1,maxLength:100},speed:{type:'number',minimum:.25,maximum:4},format:{enum:['mp3','wav','flac','aac','opus']}},['connectionId','model','text','voice','speed','format']);
const PROJECT_MASK_EDIT=objectSchema({source:PROJECT_MASK_ASSET,mask:PROJECT_MASK_ASSET,width:{type:'integer',minimum:1,maximum:8192},height:{type:'integer',minimum:1,maximum:8192},alphaSemantics:{const:'zero-edits'}},['source','mask','width','height','alphaSemantics']);
const PROJECT_IMAGE_FIELDS={
  model:{type:'string',enum:[...PAID_IMAGE_MODELS]},prompt:{type:'string',minLength:1,maxLength:30000},
  count:{type:'integer',minimum:1,maximum:4},ratio:{enum:['1:1','16:9','9:16','4:3','3:4','21:9']},
  resolution:{enum:['1K','2K','4K']},referenceAssetIds:{type:'array',maxItems:4,uniqueItems:true,items:ID},
  kind:{enum:['character','scene','prop','other']},name:{type:'string',maxLength:120},maskEdit:PROJECT_MASK_EDIT,
  rightsDeclaration:objectSchema({content:{enum:['original','licensed','unknown','denied']},references:{enum:['authorized','unknown','denied']},realPerson:{enum:['none','present','unknown']}},['content','references','realPerson'])
};
const PROJECT_IMAGE_APPROVAL_FIELDS={projectId:ID,expectedRevision:REVISION,estimateId:ID,estimateSha256:SHA256,
  request:objectSchema(PROJECT_IMAGE_FIELDS,Object.keys(PROJECT_IMAGE_FIELDS).filter(key=>!['maskEdit','rightsDeclaration'].includes(key))),maximumCost:{type:'number',exclusiveMinimum:0},currency:{enum:['CNY','USD','platform-credit']}};

const noArguments = objectSchema({});
const listArguments = objectSchema({
  limit: { type: "integer", minimum: 1, maximum: 100 },
  offset: { type: "integer", minimum: 0, maximum: 100_000 },
  tail: { type: "boolean" }
});
const idArguments = objectSchema({ id: ID }, ["id"]);
const CANVAS_DRAFT_ID = Object.freeze({ type: "string", pattern: "^draft:[A-Za-z0-9._:-]{1,194}$" });
const CANVAS_POSITION = objectSchema({ x: { type: "number", minimum: -1_000_000, maximum: 1_000_000 }, y: { type: "number", minimum: -1_000_000, maximum: 1_000_000 } }, ["x", "y"]);
const CANVAS_FIELDS = {
  markup:objectSchema({width:{type:'number',minimum:100,maximum:10000},height:{type:'number',minimum:80,maximum:10000},color:{enum:['amber','blue','green','rose']},memberIds:{type:'array',minItems:2,maxItems:300,uniqueItems:true,items:ID},targetNodeId:ID}),
  label: { type: "string", minLength: 1, maxLength: 160 },
  summary: { type: "string", maxLength: 1200 }, prompt: { type: "string", maxLength: 2000 }, position: CANVAS_POSITION
};
const CANVAS_OPERATION = { oneOf: [
  objectSchema({ type: { const: "node.add" }, node: objectSchema({ id: CANVAS_DRAFT_ID, kind: { enum: ["text", "image", "video", "audio", "character", "scene", "prop","group","comment","overlay"] }, ...CANVAS_FIELDS }, ["id", "kind", "label", "position"]) }, ["type", "node"]),
  objectSchema({ type: { const: "node.update" }, id: CANVAS_DRAFT_ID, fields: { ...objectSchema(CANVAS_FIELDS), minProperties: 1 } }, ["type", "id", "fields"]),
  objectSchema({ type: { const: "node.remove" }, id: CANVAS_DRAFT_ID }, ["type", "id"]),
  objectSchema({ type: { const: "edge.add" }, id: ID, source: CANVAS_DRAFT_ID, target: CANVAS_DRAFT_ID }, ["type", "id", "source", "target"]),
  objectSchema({ type: { const: "edge.remove" }, id: { type: "string", minLength: 1, maxLength: 450 } }, ["type", "id"])
] };

const AGENT_TOOL_INPUT_SCHEMAS = Object.freeze({
  "account.get_context": noArguments,
  "mcp.list": objectSchema({ projectId: ID }, ["projectId"]),
  "mcp.call": objectSchema({
    projectId: ID, serverId: ID, expectedRevision: POSITIVE_REVISION, catalogSha256: SHA256,
    toolName: { type: "string", pattern: "^[A-Za-z0-9._:-]{1,120}$" },
    toolArguments: { type: "object", maxProperties: 1000 }
  }, ["projectId", "serverId", "expectedRevision", "catalogSha256", "toolName", "toolArguments"]),
  "history.list": listArguments,
  "history.get": idArguments,
  "chat.list": listArguments,
  "asset.search": objectSchema({
    query: { type: "string", maxLength: 500 },
    kind: { type: "string", maxLength: 80 },
    categoryId: ID,
    limit: { type: "integer", minimum: 1, maximum: 100 },
    offset: { type: "integer", minimum: 0, maximum: 100_000 }
  }),
  "asset.get": idArguments,
  "excel_review_manifest": objectSchema({ assetId: ID, expectedSha256: { type: "string", pattern: "^[a-f0-9]{64}$" } }, ["assetId", "expectedSha256"]),
  "excel_read_sheet": objectSchema({
    assetId: ID,
    expectedSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
    sheet: { type: "integer", minimum: 1, maximum: 1000 },
    offset: { type: "integer", minimum: 0, maximum: 1000000 },
    limit: { type: "integer", minimum: 1, maximum: 500 }
  }, ["assetId", "expectedSha256", "sheet"]),
  "excel_extract_images": objectSchema({
    assetId: ID,
    expectedSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
    indexes: { type: "array", items: { type: "integer", minimum: 0 }, maxItems: 4, uniqueItems: true }
  }, ["assetId", "expectedSha256"]),
  "inspect_image": objectSchema({
    assetId: ID,
    expectedSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
    mode: { type: "string", enum: ["overview", "tiles", "region"] },
    region: objectSchema({
      x: { type: "number", minimum: 0, maximum: 1 },
      y: { type: "number", minimum: 0, maximum: 1 },
      width: { type: "number", exclusiveMinimum: 0, maximum: 1 },
      height: { type: "number", exclusiveMinimum: 0, maximum: 1 }
    }, ["x", "y", "width", "height"])
  }, ["assetId", "expectedSha256", "mode"]),
  "character.list": listArguments,
  "character.get": idArguments,
  "requirement.list": listArguments,
  "requirement.get": idArguments,
  "mandrama.list": listArguments,
  "mandrama.get": idArguments,
  "mandrama.context.get": objectSchema({ projectId: ID }, ["projectId"]),
  "mandrama.canvas.update": objectSchema({ projectId: ID, expectedRevision: REVISION, operations: { type: "array", minItems: 1, maxItems: 100, items: CANVAS_OPERATION } }, ["projectId", "expectedRevision", "operations"]),
  "mandrama.canvas.history": objectSchema({ projectId: ID, limit: { type: "integer", minimum: 1, maximum: 100 } }, ["projectId"]),
  "mandrama.canvas.restore": objectSchema({ projectId: ID, expectedRevision: REVISION, targetRevision: POSITIVE_REVISION }, ["projectId", "expectedRevision", "targetRevision"]),
  "mandrama.timeline.update": objectSchema({
    projectId: ID,
    episodeId: ID,
    clips: {
      type: "array",
      minItems: 1,
      maxItems: 1_000,
      items: objectSchema({
        shotId: ID,
        durationSeconds: { type: "number", minimum: 0.5, maximum: 15 },
        trim: {
          anyOf: [
            { type: "null" },
            objectSchema({ candidateId: ID, inSeconds: { type: "number", minimum: 0 }, outSeconds: { type: "number", exclusiveMinimum: 0 } }, ["candidateId", "inSeconds", "outSeconds"])
          ]
        }
      }, ["shotId", "durationSeconds"])
    },
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "clips", "expectedRevision"]),
  "mandrama.timeline.restore": objectSchema({
    projectId: ID,
    episodeId: ID,
    snapshotId: ID,
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "snapshotId", "expectedRevision"]),
  "mandrama.graph.node.append": objectSchema({
    projectId: ID,
    node: objectSchema({
      graph: { type: "string", enum: ["canon", "adaptation", "production", "delivery"] },
      entityType: ID,
      entityId: ID,
      revision: POSITIVE_REVISION,
      payload: { type: "object" }
    }, ["graph", "entityType", "entityId", "revision", "payload"])
  }, ["projectId", "node"]),
  "mandrama.graph.edge.append": objectSchema({
    projectId: ID,
    edge: objectSchema({
      source: objectSchema({ graph: { type: "string", enum: ["canon", "adaptation", "production", "delivery"] }, entityType: ID, entityId: ID, revision: POSITIVE_REVISION }, ["graph", "entityType", "entityId", "revision"]),
      target: objectSchema({ graph: { type: "string", enum: ["canon", "adaptation", "production", "delivery"] }, entityType: ID, entityId: ID, revision: POSITIVE_REVISION }, ["graph", "entityType", "entityId", "revision"]),
      relation: ID,
      evidence: { type: "array", items: ID, maxItems: 100 }
    }, ["source", "target", "relation"])
  }, ["projectId", "edge"]),
  "mandrama.script.get": objectSchema({ projectId: ID }, ["projectId"]),
  "mandrama.script.propose": objectSchema({ projectId: ID, operationId: ID, expectedRevision: SCRIPT_REVISION,
    prompt: { type: "string", minLength: 1, maxLength: 12000 },
    selection: objectSchema({ episodeId: ID, sceneId: ID, text: { type: "string", maxLength: 12000 } })
  }, ["projectId", "operationId", "expectedRevision", "prompt"]),
  "mandrama.script.apply": objectSchema({ projectId: ID, operationId: ID, expectedRevision: SCRIPT_REVISION, proposalId: ID, changeIds: idArray(100) }, ["projectId", "operationId", "expectedRevision", "proposalId", "changeIds"]),
  "mandrama.script.handoff_preview": objectSchema({ projectId: ID, expectedRevision: SCRIPT_REVISION, episodeIds: idArray(200), shotIds: idArray(2000) }, ["projectId", "expectedRevision", "episodeIds"]),
  "mandrama.script.handoff": objectSchema({ projectId: ID, operationId: ID, expectedRevision: SCRIPT_REVISION, episodeIds: idArray(200), shotIds: idArray(2000), previewToken: ID }, ["projectId", "operationId", "expectedRevision", "episodeIds", "previewToken"]),
  'mandrama.elements.views_get':objectSchema({projectId:ID,sourceAssetId:ID},['projectId','sourceAssetId']),
  'mandrama.elements.views_status':objectSchema({projectId:ID,operationId:ID},['projectId','operationId']),
  'mandrama.elements.views_save':objectSchema({projectId:ID,...ELEMENT_VIEWS_FIELDS},['projectId',...Object.keys(ELEMENT_VIEWS_FIELDS)]),
  'mandrama.speech.capabilities':objectSchema({projectId:ID},['projectId']),
  'mandrama.speech.estimate':objectSchema({projectId:ID,operationId:ID,expectedRevision:POSITIVE_REVISION,input:PROJECT_SPEECH_INPUT},['projectId','operationId','expectedRevision','input']),
  'mandrama.speech.submit':objectSchema({projectId:ID,operationId:ID,expectedRevision:POSITIVE_REVISION,estimateSha256:SHA256,input:PROJECT_SPEECH_INPUT,maximumCost:{type:'number',exclusiveMinimum:0},currency:{const:'CNY'}},['projectId','operationId','expectedRevision','estimateSha256','input','maximumCost','currency']),
  'mandrama.speech.status':objectSchema({projectId:ID,operationId:ID},['projectId','operationId']),
  'mandrama.speech.cancel':objectSchema({projectId:ID,operationId:ID,expectedRevision:POSITIVE_REVISION,estimateSha256:SHA256},['projectId','operationId','expectedRevision','estimateSha256']),
  "mandrama.video.capabilities": objectSchema({ projectId: ID }, ["projectId"]),
  "mandrama.image.capabilities":objectSchema({projectId:ID},['projectId']),
  'mandrama.image.upscale_capabilities':objectSchema({projectId:ID},['projectId']),
  'mandrama.image.upscale_preview':objectSchema({projectId:ID,assetId:ID},['projectId','assetId']),
  'mandrama.image.upscale_estimate':objectSchema({projectId:ID,operationId:ID,expectedRevision:POSITIVE_REVISION,source:PROJECT_MASK_ASSET,magnify:{enum:[2,4]}},['projectId','operationId','expectedRevision','source','magnify']),
  'mandrama.image.upscale_submit':objectSchema({projectId:ID,operationId:ID,expectedRevision:POSITIVE_REVISION,estimateSha256:SHA256,maximumCost:{type:'number',exclusiveMinimum:0},currency:{const:'CNY'}},['projectId','operationId','expectedRevision','estimateSha256','maximumCost','currency']),
  'mandrama.image.upscale_status':objectSchema({projectId:ID,operationId:ID},['projectId','operationId']),
  'mandrama.image.upscale_cancel':objectSchema({projectId:ID,operationId:ID,expectedRevision:POSITIVE_REVISION,estimateSha256:SHA256},['projectId','operationId','expectedRevision','estimateSha256']),
  'mandrama.image.mask_prepare':objectSchema({projectId:ID,source:PROJECT_MASK_ASSET,maskAssetId:ID},['projectId','source','maskAssetId']),
  'mandrama.image.transform_preview':objectSchema({projectId:ID,assetId:ID},['projectId','assetId']),
  'mandrama.image.transform_status':objectSchema({projectId:ID,operationId:ID},['projectId','operationId']),
  'mandrama.image.transform':objectSchema({projectId:ID,operationId:ID,expectedRevision:REVISION,
    source:objectSchema({assetId:ID,assetVersionId:ID,sha256:SHA256},['assetId','assetVersionId','sha256']),
    crop:objectSchema({x:{type:'integer',minimum:0,maximum:8192},y:{type:'integer',minimum:0,maximum:8192},width:{type:'integer',minimum:1,maximum:8192},height:{type:'integer',minimum:1,maximum:8192}},['x','y','width','height']),rotation:{enum:[0,90,180,270]}},['projectId','operationId','expectedRevision','source','crop','rotation']),
  "mandrama.image.status":objectSchema({projectId:ID,estimateId:ID},['projectId']),
  "mandrama.image.estimate":objectSchema({projectId:ID,expectedRevision:REVISION,request:objectSchema(PROJECT_IMAGE_FIELDS,['model','prompt'])},['projectId','expectedRevision','request']),
  "mandrama.image.submit":objectSchema(PROJECT_IMAGE_APPROVAL_FIELDS,Object.keys(PROJECT_IMAGE_APPROVAL_FIELDS)),
  "mandrama.image.resume":objectSchema({...PROJECT_IMAGE_APPROVAL_FIELDS,confirmationId:ID,attemptIds:idArray(4)},[...Object.keys(PROJECT_IMAGE_APPROVAL_FIELDS),'confirmationId','attemptIds']),
  "mandrama.image.reconcile":objectSchema({projectId:ID,attemptId:ID},['projectId','attemptId']),
  "mandrama.image.cancel":objectSchema({projectId:ID,expectedRevision:REVISION,confirmationId:ID},['projectId','expectedRevision','confirmationId']),
  "mandrama.video.status": objectSchema({ projectId: ID, episodeId: ID }, ["projectId", "episodeId"]),
  "mandrama.video.submit": { ...objectSchema({ projectId: ID, episodeId: ID, shotId: ID, expectedRevision: REVISION,
    estimateId: ID, estimateSha256: SHA256, model: ID, maximumCostCny: { type: "number", exclusiveMinimum: 0 },
    maximumCost: { type: "number", exclusiveMinimum: 0 }, currency: { enum: ["CNY","USD","platform-credit"] },
    durationSeconds: { type: "integer", minimum: 2, maximum: 15 }
  }, ["projectId", "episodeId", "shotId", "expectedRevision", "estimateId", "estimateSha256", "model", "durationSeconds"]),
    oneOf: [
      { required: ["maximumCost","currency"], properties: { maximumCost:{},currency:{},maximumCostCny:false } },
      { required: ["maximumCostCny"], properties: { maximumCostCny:{},maximumCost:false,currency:false } }
    ] },
  "mandrama.video.select": objectSchema({ projectId: ID, episodeId: ID, shotId: ID, candidateId: ID, expectedRevision: REVISION }, ["projectId", "episodeId", "shotId", "candidateId", "expectedRevision"]),
  "mandrama.video.reference": objectSchema({projectId:ID,episodeId:ID,shotId:ID,assetId:{...ID,description:"Use an existing libraryVideos ID from mandrama.video.capabilities for this project. This links existing media without generation or automatic final selection."},assetSha256:SHA256,expectedRevision:REVISION},["projectId","episodeId","shotId","assetId","assetSha256","expectedRevision"]),
  "mandrama.delivery.render": objectSchema({ projectId: ID, episodeId: ID, expectedRevision: REVISION, width: { type: "integer", minimum: 64, maximum: 3840 }, height: { type: "integer", minimum: 64, maximum: 3840 }, subtitlesEnabled: { type: "boolean" }, audioAssetId: ID,editSettings:MEDIA_EDIT_SETTINGS }, ["projectId", "episodeId", "expectedRevision"]),
  'mandrama.delivery.edit_get':objectSchema({projectId:ID,episodeId:ID},['projectId','episodeId']),
  'mandrama.delivery.edit_save':objectSchema({projectId:ID,episodeId:ID,expectedRevision:REVISION,settings:MEDIA_EDIT_SETTINGS},['projectId','episodeId','expectedRevision','settings']),
  "mandrama.delivery.status": objectSchema({ projectId: ID, episodeId: ID }, ["projectId", "episodeId"]),
  "mandrama.delivery.restore_preview": objectSchema({projectId:ID,episodeId:ID,renderId:ID},['projectId','episodeId','renderId']),
  "mandrama.delivery.restore": objectSchema({projectId:ID,episodeId:ID,renderId:ID,expectedRevision:REVISION,artifactHash:SHA256,inputSha256:SHA256,restoreTimeline:{type:'boolean',const:true}},['projectId','episodeId','renderId','expectedRevision','artifactHash','inputSha256','restoreTimeline']),
  "mandrama.fusion.capabilities.read": objectSchema({
    ownerId: ID,
    projectId: ID,
    capabilityIds: idArray(183),
    sourceProject: { type: "string", enum: ["seedance20", "lumenx", "jellyfish", "vimax"] },
    disposition: { type: "string", enum: ["included", "deferred", "excluded"] },
    implementationState: {
      type: "string",
      enum: ["not_started", "source_locked", "adapted", "tested", "enabled", "production_verified"]
    }
  }, ["ownerId", "projectId"]),
  "mandrama.fusion.planning.intake": objectSchema({
    ownerId: ID,
    projectId: ID,
    sessionId: ID,
    mode: { type: "string", enum: ["idea", "script", "novel"] },
    source: objectSchema({
      id: ID,
      revision: POSITIVE_REVISION,
      text: { type: "string", minLength: 1, maxLength: 20_000_000 }
    }, ["id", "revision", "text"]),
    session: objectSchema({
      sourceSha256: SHA256,
      sourceRevision: POSITIVE_REVISION,
      businessEntityCount: { type: "integer", minimum: 0 }
    }),
    chunking: objectSchema({
      maxChars: { type: "integer", minimum: 100, maximum: 100_000 },
      overlapChars: { type: "integer", minimum: 0, maximum: 99_999 }
    })
  }, ["ownerId", "projectId", "sessionId", "mode", "source"]),
  "mandrama.fusion.shot.compile_dry_run": objectSchema({
    ownerId: ID,
    projectId: ID,
    productionRevision: POSITIVE_REVISION,
    sourceRevisions: {
      type: "object",
      minProperties: 1,
      additionalProperties: POSITIVE_REVISION
    },
    assetRevisionIds: idArray(1_000),
    seedanceClip: { type: "object" },
    generationInput: objectSchema({
      sequence: { type: "boolean" },
      parentClipId: ID,
      acceptedSource: { type: "boolean" },
      firstFrame: ID,
      lastFrame: ID,
      edit: { type: "boolean" },
      sourceVideo: ID,
      extend: { type: "boolean" },
      nativeExtend: { type: "boolean" },
      referenceToVideo: { type: "boolean" },
      sourceImage: ID,
      sourceAudio: ID,
      repairTail: { type: "boolean" },
      references: { type: "array", items: { type: "object" }, maxItems: 64 }
    }),
    references: { type: "array", items: { type: "object" }, maxItems: 64 },
    characters: { type: "array", items: { type: "object" }, maxItems: 1_000 },
    scenes: { type: "array", items: { type: "object" }, maxItems: 1_000 },
    frame: { type: "object" },
    shotPlan: { type: "object" },
    promptLayers: objectSchema({
      motion: textArray(200),
      camera: textArray(200),
      lighting: textArray(200),
      environment: textArray(200),
      style: textArray(200),
      audio: textArray(200),
      constraints: textArray(200),
      feltIntentCarriers: textArray(200)
    }),
    openingState: { type: "object" },
    currentClipAction: TEXT_ITEM,
    endpoint: TEXT_ITEM,
    negativePrompt: { type: "string", maxLength: 30_000 },
    promptVersion: { type: "string", minLength: 1, maxLength: 80 },
    frameRole: { type: "string", enum: ["first", "key", "last"] },
    surfaceCapabilityEvidence: objectSchema({
      mode: { type: "string", enum: ["FLF2V", "edit", "native_extend"] },
      supported: { type: "boolean" },
      observedAt: { type: "string", minLength: 1, maxLength: 80 },
      expiresAt: { type: "string", minLength: 1, maxLength: 80 }
    }, ["mode", "supported", "observedAt", "expiresAt"]),
    now: { type: "integer", minimum: 0 }
  }, [
    "ownerId", "projectId", "productionRevision", "sourceRevisions", "assetRevisionIds",
    "seedanceClip", "generationInput", "frame", "shotPlan"
  ]),
  "mandrama.fusion.render.preflight": objectSchema({
    ownerId: ID,
    projectId: ID,
    storyboardRevision: POSITIVE_REVISION,
    shotRevision: POSITIVE_REVISION,
    frameRevision: POSITIVE_REVISION,
    shotIds: idArray(1_000),
    staleKeys: {
      type: "array",
      items: { type: "string", enum: ["storyboard", "shots", "frames", "clips", "master"] },
      maxItems: 5,
      uniqueItems: true
    },
    evidence: textArray(1_000)
  }, ["ownerId", "projectId", "shotIds", "evidence"]),
  "prompt.optimize": objectSchema({
    prompt: { type: "string", minLength: 1, maxLength: 20_000 },
    imageModel: { type: "string", enum: [...PAID_IMAGE_MODELS] },
    aspectRatio: { type: "string", minLength: 1, maxLength: 40 },
    imageSize: { type: "string", maxLength: 20 },
    resolution: { type: "string", maxLength: 20 },
    referenceAssetIds: idArray(4)
  }, ["prompt"]),
  "character.create_draft": objectSchema({
    sourceText: { type: "string", minLength: 1, maxLength: 20_000 },
    sourceAssetIds: idArray(4),
    clarifications: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 2_000 },
      maxItems: 20
    },
    recordId: ID
  }, ["sourceText"]),
  "mandrama.project.create": objectSchema({
    title: { type: "string", minLength: 1, maxLength: 160 }
  }, ["title"]),
  "mandrama.content.import": objectSchema({
    projectId: ID,
    kind: {
      type: "string",
      enum: ["idea", "novel", "outline", "complete_script", "episode_scripts", "storyboard_script"]
    },
    mode: {
      type: "string",
      enum: ["original", "inspect", "complete_after_confirm", "optimized_copy"]
    },
    content: { type: "string", minLength: 1, maxLength: 2_000_000 },
    workingContent: { type: "string", maxLength: 2_000_000 },
    expectedRevision: REVISION
  }, ["projectId", "kind", "mode", "content", "expectedRevision"]),
  "mandrama.series.update": objectSchema({
    projectId: ID,
    episodeCount: { type: "integer", minimum: MANDRAMA_LIMITS.seriesPlanning.minEpisodes, maximum: MANDRAMA_LIMITS.seriesPlanning.maxEpisodes },
    targetDurationSeconds: { type: "integer", minimum: MANDRAMA_LIMITS.seriesPlanning.minTargetSeconds, maximum: MANDRAMA_LIMITS.seriesPlanning.maxTargetSeconds },
    world: { type: "string", maxLength: 100_000 },
    characters: { type: "string", maxLength: 100_000 },
    conflict: { type: "string", maxLength: 100_000 },
    climax: { type: "string", maxLength: 100_000 },
    ending: { type: "string", maxLength: 100_000 },
    expectedRevision: REVISION
  }, ["projectId", "episodeCount", "targetDurationSeconds", "expectedRevision"]),
  "mandrama.episode.update": objectSchema({
    projectId: ID,
    episodeId: ID,
    title: { type: "string", minLength: 1, maxLength: 160 },
    goal: { type: "string", maxLength: 50_000 },
    conflict: { type: "string", maxLength: 50_000 },
    reversal: { type: "string", maxLength: 50_000 },
    hook: { type: "string", maxLength: 50_000 },
    script: { type: "string", minLength: 1, maxLength: 2_000_000 },
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "script", "expectedRevision"]),
  "mandrama.episode.approve": objectSchema({
    projectId: ID,
    episodeId: ID,
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "expectedRevision"]),
  "mandrama.storyboard.update": objectSchema({
    projectId: ID,
    episodeId: ID,
    shots: { type: "array", items: { type: "object", description: "Shot draft fields: id (preserve an existing ID when updating), number, framing, camera, composition, action, dialogue, sound, transition, durationSeconds (0.5-15), assetIds, imagePrompt, videoPrompt. Asset IDs must come from this owner's project or library reads. Do not invent generated media URLs or hashes. For targeted existing-shot edits use patchMode=merge and only editable changed fields, preserving unrelated shots, media versions and layout. Default replace replaces the episode's full shot list." }, minItems: 1, maxItems: 1_000 },
    patchMode:{type:'string',enum:['merge','replace']},
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "shots", "expectedRevision"]),
  "mandrama.assets.link": objectSchema({
    projectId: ID,
    episodeId: ID,
    assets: { type: "array", items: { type: "object", description: "Asset fields: id (required), name, kind (character/scene/prop), scope (series/episode), status, optional libraryAssetId and generation.prompt. New definitions without media must explicitly use status=draft. libraryAssetId must come from an authorized library read; never invent media URLs or SHA-256 values. The list replaces this episode's asset links; preserve unrelated entries." }, minItems: 1, maxItems: 1_000 },
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "assets", "expectedRevision"]),
  "mandrama.roughcut.render": objectSchema({
    projectId: ID,
    episodeId: ID,
    imageAssetIds: idArray(1_000),
    audioAssetId: ID,
    subtitlesEnabled: { type: "boolean" },
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "imageAssetIds", "expectedRevision"]),
  "mandrama.video.estimate": objectSchema({
    projectId: ID,
    episodeId: ID,
    model: { type: "string", minLength: 1, maxLength: 120 },
    connectionId: ID,
    shotIds: idArray(100),
    prompt: { type: "string", minLength: 1, maxLength: 12000 },
    parentCandidateId: ID,
    mode: { type: "string", enum: ["text", "first_frame", "first_last_frame", "reference", "edit", "extend"] },
    duration: { type: "integer", minimum: 2, maximum: 15 },
    ratio: { type: "string", enum: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"] },
    resolution: { type: "string", enum: ["480p", "720p", "1080p"] },
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "model", "expectedRevision"]),
  "mandrama.delivery.report": objectSchema({
    projectId: ID,
    episodeId: ID,
    qualityChecks: {
      type: "array",
      items: { type: "string", minLength: 1, maxLength: 2_000 },
      maxItems: 100
    },
    expectedRevision: REVISION
  }, ["projectId", "episodeId", "expectedRevision"]),
  "image.generate": objectSchema({
    model: { type: "string", enum: [...PAID_IMAGE_MODELS] },
    prompt: { type: "string", minLength: 1, maxLength: 30_000 },
    count: { type: "integer", minimum: 1, maximum: 4 },
    aspectRatio: { type: "string", minLength: 1, maxLength: 40 },
    ratio: { type: "string", maxLength: 20 },
    resolution: { type: "string", enum: ["1K", "2K", "4K"] },
    imageSize: { type: "string", enum: ["1K", "2K", "4K"] },
    referenceAssetIds: idArray(4),
    optimizePrompt: { type: "boolean" }
  }, ["model", "prompt", "count", "aspectRatio"])
});

const AGENT_TOOL_CONTRACTS = Object.freeze([
  tool("mcp.list", "read", false, ["connector:read"], { executionAuthority: "kernel_mcp", shellAllowed: false }),
  tool("mcp.call", "local_write", true, ["connector:execute"], { executionAuthority: "kernel_mcp", shellAllowed: false, successCheck: "durable_mcp_success_receipt" }),
  tool("account.get_context", "read", false, ["account:read"]),
  tool("history.list", "read", false, ["history:read"]),
  tool("history.get", "read", false, ["history:read"]),
  tool("chat.list", "read", false, ["chat:read"]),
  tool("asset.search", "read", false, ["asset:read"]),
  tool("asset.get", "read", false, ["asset:read"]),
  tool("excel_review_manifest", "read", false, ["asset:read"]),
  tool("excel_read_sheet", "read", false, ["asset:read"]),
  tool("excel_extract_images", "read", false, ["asset:read"]),
  tool("inspect_image", "read", false, ["asset:read"]),
  tool("character.list", "read", false, ["character:read"]),
  tool("character.get", "read", false, ["character:read"]),
  tool("requirement.list", "read", false, ["requirement:read"], { adminOnly: true }),
  tool("requirement.get", "read", false, ["requirement:read"], { adminOnly: true }),
  tool("mandrama.list", "read", false, ["mandrama:read"]),
  tool("mandrama.get", "read", false, ["mandrama:read"]),
  tool("mandrama.context.get", "read", false, ["mandrama:read"]),
    tool("mandrama.canvas.update", "local_write", true, ["mandrama:write"], { shellAllowed: false, providerCallsAllowed: false }),
    tool("mandrama.canvas.history", "read", false, ["mandrama:read"]),
    tool("mandrama.canvas.restore", "local_write", true, ["mandrama:write"], { shellAllowed: false, providerCallsAllowed: false }),
  tool("mandrama.timeline.update", "local_write", true, ["mandrama:write"]),
  tool("mandrama.timeline.restore", "local_write", true, ["mandrama:write"]),
  tool("mandrama.graph.node.append", "local_write", true, ["mandrama:write"]),
  tool("mandrama.graph.edge.append", "local_write", true, ["mandrama:write"]),
  tool("mandrama.script.get", "read", false, ["mandrama:read"]),
  tool("mandrama.script.propose", "local_write", true, ["mandrama:write"]),
  tool("mandrama.script.apply", "local_write", true, ["mandrama:write"]),
  tool("mandrama.script.handoff_preview", "read", false, ["mandrama:read"]),
  tool("mandrama.script.handoff", "local_write", true, ["mandrama:write"]),
  tool('mandrama.elements.views_get','read',false,['mandrama:read'],{successCheck:'project_actual_element_views'}),
  tool('mandrama.elements.views_status','read',false,['mandrama:read'],{successCheck:'original_element_view_operation'}),
  tool('mandrama.elements.views_save','local_write',true,['mandrama:write'],{successCheck:'reviewed_element_image_versions'}),
  tool('mandrama.speech.capabilities','read',false,['mandrama:read'],{successCheck:'project_speech_readiness'}),
  tool('mandrama.speech.estimate','local_write',false,['mandrama:write'],{successCheck:'project_speech_exact_input_quote'}),
  tool('mandrama.speech.submit','paid',true,['mandrama:execute'],{paid:true,successCheck:'project_speech_approved_audio_version'}),
  tool('mandrama.speech.status','read',false,['mandrama:read'],{successCheck:'project_speech_existing_operation'}),
  tool('mandrama.speech.cancel','local_write',true,['mandrama:write'],{successCheck:'project_speech_cancel_before_dispatch'}),
  tool("mandrama.video.capabilities", "read", false, ["mandrama:read"]),
  tool('mandrama.image.capabilities','read',false,['mandrama:read']),
  tool('mandrama.image.upscale_capabilities','read',false,['mandrama:read'],{successCheck:'project_upscale_capability_readiness'}),
  tool('mandrama.image.upscale_preview','local_write',false,['mandrama:write'],{successCheck:'project_upscale_source_version_sha'}),
  tool('mandrama.image.upscale_estimate','local_write',false,['mandrama:write'],{successCheck:'independent_project_upscale_estimate'}),
  tool('mandrama.image.upscale_submit','paid',true,['mandrama:execute'],{paid:true,successCheck:'project_upscale_approval_and_derived_receipt'}),
  tool('mandrama.image.upscale_status','read',false,['mandrama:read'],{successCheck:'project_upscale_existing_operation'}),
  tool('mandrama.image.upscale_cancel','local_write',true,['mandrama:write'],{successCheck:'project_upscale_cancel_before_dispatch'}),
  tool('mandrama.image.mask_prepare','local_write',false,['mandrama:write'],{successCheck:'owned_mask_source_versions_sha'}),
  tool('mandrama.image.transform_preview','local_write',false,['mandrama:write'],{successCheck:'authorized_source_version_sha'}),
  tool('mandrama.image.transform_status','read',false,['mandrama:read'],{successCheck:'durable_image_transform_receipt'}),
  tool('mandrama.image.transform','local_write',true,['mandrama:write'],{successCheck:'durable_image_transform_pixels',paid:false}),
  tool('mandrama.image.status','read',false,['mandrama:read']),
  tool('mandrama.image.estimate','local_write',true,['mandrama:write']),
  tool('mandrama.image.submit','paid',true,['mandrama:execute'],{paid:true,successCheck:'project_image_approval_and_durable_attempts'}),
  tool('mandrama.image.resume','paid',true,['mandrama:execute'],{paid:true,successCheck:'project_image_approval_and_durable_attempts'}),
  tool('mandrama.image.reconcile','local_write',false,['mandrama:write'],{successCheck:'project_image_existing_receipt'}),
  tool('mandrama.image.cancel','local_write',true,['mandrama:write']),
  tool("mandrama.video.status", "local_write", false, ["mandrama:read"]),
  tool("mandrama.video.submit", "paid", true, ["mandrama:execute"], { version: 3, paid: true, successCheck: "durable_video_operation_receipt_not_generation_completion" }),
  tool("mandrama.video.select", "local_write", true, ["mandrama:approve"]),
  tool("mandrama.video.reference", "local_write", true, ["mandrama:write"], {successCheck:"owned_video_reference_and_durable_receipt"}),
  tool("mandrama.delivery.render", "local_write", true, ["mandrama:execute"], { successCheck: "durable_render_receipt_not_export_completion" }),
  tool("mandrama.delivery.status", "local_write", false, ["mandrama:read"]),
  tool('mandrama.delivery.edit_get','read',false,['mandrama:read'],{providerCallsAllowed:false}),
  tool('mandrama.delivery.edit_save','local_write',true,['mandrama:write'],{providerCallsAllowed:false,successCheck:'durable_actor_bound_media_edit_settings_receipt'}),
  tool('mandrama.delivery.restore_preview','read',false,['mandrama:read'],{providerCallsAllowed:false}),
  tool('mandrama.delivery.restore','local_write',true,['mandrama:write'],{providerCallsAllowed:false,successCheck:'durable_same_project_film_and_timeline_restore_receipt'}),
  localFusionTool("mandrama.fusion.capabilities.read"),
  localFusionTool("mandrama.fusion.planning.intake"),
  localFusionTool("mandrama.fusion.shot.compile_dry_run"),
  localFusionTool("mandrama.fusion.render.preflight"),
  tool("prompt.optimize", "local_write", false, ["prompt:write"]),
  tool("character.create_draft", "local_write", false, ["character:write"]),
  tool("mandrama.project.create", "local_write", false, ["mandrama:write"]),
  tool("mandrama.content.import", "local_write", true, ["mandrama:write"]),
  tool("mandrama.series.update", "local_write", true, ["mandrama:write"]),
  tool("mandrama.episode.update", "local_write", true, ["mandrama:write"]),
  tool("mandrama.episode.approve", "local_write", true, ["mandrama:approve"]),
  tool("mandrama.storyboard.update", "local_write", true, ["mandrama:write"]),
  tool("mandrama.assets.link", "local_write", true, ["mandrama:write"]),
  tool("mandrama.roughcut.render", "local_write", true, ["mandrama:execute"]),
  tool("mandrama.video.estimate", "local_write", true, ["mandrama:read"]),
  tool("mandrama.delivery.report", "local_write", true, ["mandrama:approve"]),
  tool("image.generate", "paid", true, ["image:generate"], {
    paid: true,
    allowedModels: PAID_IMAGE_MODELS
  })
]);

const AGENT_TOOL_CONTRACT_MAP = new Map(
  AGENT_TOOL_CONTRACTS.map((contract) => [contract.id, contract])
);

function objectSchema(properties, required = []) {
  return Object.freeze({
    type: "object",
    properties: Object.freeze({ ...properties }),
    required: Object.freeze([...required]),
    additionalProperties: false
  });
}

function idArray(maxItems) {
  return {
    type: "array",
    items: ID,
    maxItems,
    uniqueItems: true
  };
}

function textArray(maxItems) {
  return {
    type: "array",
    items: TEXT_ITEM,
    maxItems,
    uniqueItems: true
  };
}

function localFusionTool(id) {
  return tool(id, "read", false, ["mandrama:fusion:read"], {
    idempotent: true,
    localPure: true,
    executionAuthority: "none",
    shellAllowed: false,
    providerCallsAllowed: false,
    writesAuthoritativeState: false,
    successCheck: "local_pure_contract_validated"
  });
}

function tool(id, risk, requiresConfirmation, permissions, extra = {}) {
  const inputSchema = AGENT_TOOL_INPUT_SCHEMAS[id];
  if (!inputSchema) throw new Error(`Missing Agent tool schema: ${id}`);
  return Object.freeze({
    id,
    version: AGENT_TOOL_CONTRACT_VERSION,
    risk,
    requiresConfirmation,
    permissions: Object.freeze([...permissions]),
    idempotent: risk !== "read",
    paid: false,
    inputSchema,
    outputSchema: Object.freeze({ type: "object" }),
    successCheck: "business_http_2xx_and_persisted_state",
    ...extra
  });
}

function agentToolContract(id) {
  return AGENT_TOOL_CONTRACT_MAP.get(String(id || "").trim()) || null;
}

function publicAgentToolContracts() {
  return AGENT_TOOL_CONTRACTS.map((contract) => structuredClone(contract));
}

export {
  AGENT_TOOL_CONTRACT_VERSION,
  AGENT_TOOL_CONTRACTS,
  AGENT_TOOL_INPUT_SCHEMAS,
  PAID_IMAGE_MODELS,
  agentToolContract,
  publicAgentToolContracts
};
