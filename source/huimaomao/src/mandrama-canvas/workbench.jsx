import {ui,useInterfaceLocale} from '../ui/locale-react.js';
import { centerCanvasViewport } from "./center-viewport.js";
import { estimateCurrencyTotals,formatQuotedMoney } from './price-display.js';
import { layoutFreeFlowNodes, restoreLayoutPositions } from "./free-flow-layout.js";
import { CANVAS_WORKFLOWS, createWorkflowGraph, workflowForIntent,normalizeWorkflow } from "../../public/canvas-workflows.js";
import {canvasNodeRenderers,WORKFLOW_STATE_LABELS} from '../../public/canvas-node-capabilities.js';
import {completeWorkflowResult,verifiedWorkflowState,resetWorkflowResult,workflowInput,pendingWorkflowInput} from '../../public/canvas-workflow-results.js';
import { WorkflowEditor } from "./workflow-editor.jsx";
import { PrevisEditor } from "./previs-editor.jsx";
import { VideoProductionPanel } from "./video-production-panel.jsx";
import { ProjectMaskEditor } from './project-mask-editor.jsx';
import { ProjectUpscaleEditor } from './project-upscale-editor.jsx';
import {ElementViewsEditor} from './element-views-editor.jsx';
import {MarkupEditor} from './markup-editor.jsx';
import {isCanvasMarkup,MARKUP_TYPES,normalizeCanvasMarkup,moveCanvasGroup,pruneCanvasGroups,layoutCanvasGroups,duplicateCanvasMarkup} from './canvas-markup.js';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ViewportPortal,
  useEdgesState,
  useNodesState
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { createDefaultMandramaCanvas } from "../../public/mandrama-canvas/layout.js";
import {
  clearMandramaCanvasLocalView,
  createFreeCanvasGraph,
  createMandramaOnboardingViewport,
  mergeMandramaCanvasView,
  mergeLiveCanvasProjection,
  readMandramaCanvasLocalView,
  writeMandramaCanvasLocalView
} from "./canvas-state.js";
import "./workbench.css";

const STAGES = Object.freeze([
  ["intake", "01", "内容接入"],
  ["series", "02", "总设定与卷章"],
  ["episodes", "03", "章节与分集剧本"],
  ["assets", "04", "角色、场景与道具资产"],
  ["storyboard", "05", "导演与分镜"],
  ["roughcut", "06", "静态分镜"],
  ["dynamic", "07", "动态镜头"],
  ["delivery", "08", "验收与交付"],
  ["unorganized", "··", "待整理"]
]);

const CANVAS_STAGE_ORDER = Object.freeze(STAGES.map(([stageId]) => stageId));
const TYPE_LABELS = Object.freeze({
  project: "项目",
  source: "原始资料",
  series: "总设定与卷章",
  episode: "分集剧本",
  shot: "镜头",
  asset: "资产",
  roughcut: "静态分镜",
  dynamic: "动态镜头",
  candidate: "动态候选",
  delivery: "交付",
  approval: "人工确认",
  artifact: "阶段产物",
  unorganized: "待整理",
  character: "角色",
  scene: "场景",
  prop: "道具",
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频"
});

const IMAGE_MODELS = Object.freeze([
  ["gpt-image-2", "GPT Image 2"],
  ["nano-banana-pro-4k-vip", "Nano Banana Pro"],
  ["nano-banana-2-4k-cl", "Nano Banana 2"],
  ["doubao-seedream-5-0-pro-260628", "Seedream 5 Pro"],
  ["doubao-seedream-5-0-260128", "Seedream 5 Lite"],
  ["doubao-seedream-4-5-251128", "Seedream 4.5"]
]);
const IMAGE_RATIOS = Object.freeze([
  ["1:1", "1:1"], ["3:2", "3:2"], ["2:3", "2:3"], ["3:4", "3:4"], ["4:3", "4:3"],
  ["4:5", "4:5"], ["5:4", "5:4"], ["9:16", "9:16"], ["16:9", "16:9"], ["21:9", "21:9"],
  ["original", "保持原图"]
]);
const IMAGE_RESOLUTIONS = Object.freeze(["1K", "2K", "3K", "4K"]);
const IMAGE_COUNTS = Object.freeze([1, 2, 3, 4]);
const IMAGE_STYLES = Object.freeze(["跟随项目美术DNA", "国风漫剧", "电影写实", "二维动画", "水墨叙事", "厚涂插画"]);
const ASSET_EXTENSION_ACTIONS = Object.freeze({
  character: ["角色三视图", "角色特写图", "表情九宫格", "妆容调整", "表情调节", "人像质感", "局部编辑", "超分", "图层分离", "裁剪", "旋转"],
  scene: ["场景全景", "多机位视图", "昼夜变化", "灯光调整", "氛围调整", "局部编辑", "超分", "图层分离", "裁剪", "旋转"],
  prop: ["道具三视图", "材质变化", "使用状态", "细节特写", "局部编辑", "超分", "图层分离", "裁剪", "旋转"]
});
const CREATE_NODE_TYPES = Object.freeze([
  ["character", "角", "角色", "建立空白角色母版"],
  ["scene", "景", "场景", "建立空白场景母版"],
  ["prop", "道", "道具", "建立空白道具母版"],
  ["text", "文", "文本", "记录剧情、导演说明或提示词"],
  ["image", "图", "图片", "上传、选择或准备图片任务"],
  ["video", "影", "视频", "导入视频或准备动态镜头"],
  ["audio", "音", "音频", "导入配音、音乐或环境声音"]
]);
const FLOATING_CONVERSATION_VIEWPORT_OFFSET_X = 426;
const MAX_CANVAS_HISTORY = 50;

function WorkbenchIcon({ name }) {
  const shapes = {
    back: <><path d="m14.5 5-7 7 7 7"/><path d="M8 12h10"/></>,
    more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    plus: <><path d="M12 5v14"/><path d="M5 12h14"/></>,
    undo: <><path d="m9 7-4 4 4 4"/><path d="M5.5 11H14a5 5 0 0 1 5 5v1"/></>,
    redo: <><path d="m15 7 4 4-4 4"/><path d="M18.5 11H10a5 5 0 0 0-5 5v1"/></>,
    search: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/></>,
    stages: <><path d="M5 6h14M5 12h14M5 18h14"/><circle cx="8" cy="6" r="1"/><circle cx="14" cy="12" r="1"/><circle cx="10" cy="18" r="1"/></>,
    layout: <><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></>
  };
  return <svg className="mw-interface-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{shapes[name] || null}</svg>;
}

const ProductionNode = memo(function ProductionNode({ data, selected, type }) {
  const status = String(data?.status || "draft");
  const details = Array.isArray(data?.presentation?.details) ? data.presentation.details : [];
  return (
    <article
      className={`mw-node mw-production-node mw-node--${type}${selected ? " is-selected" : ""}${data?.lineageActive ? " is-lineage" : ""}`}
      aria-label={`${TYPE_LABELS[type] || type}：${data?.label || "未命名节点"}`}
    >
      <Handle type="target" position={Position.Left} className="mw-handle" />
      <header>
        <span className="mw-node-icon" aria-hidden="true"><i /><b /></span>
        <span>{TYPE_LABELS[type] || type}</span>
        <small>{nodeRevisionLabel(data)}</small>
      </header>
      <strong>{data?.label || "未命名节点"}</strong>
      {data?.presentation?.summary && <p>{data.presentation.summary}</p>}
      {details.length > 0 && (
        <dl>{details.slice(0, 4).map(([label, value]) => <div key={`${label}:${value}`}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      )}
      <footer>
        <span>{stageName(data?.stageId)}</span>
        <em data-status={status}>{statusLabel(status)}</em>
      </footer>
      <Handle type="source" position={Position.Right} className="mw-handle" />
    </article>
  );
});

const AssetNode = memo(function AssetNode({ data, selected, type }) {
  const presentation = data?.presentation || {};
  const kind = presentation.assetKind || typeToAssetKind(type);
  const previewUrl = presentation.previewUrl || "";
  return (
    <article
      className={`mw-node mw-asset-node${previewUrl ? " has-preview" : " is-blank"}${selected ? " is-selected" : ""}${data?.lineageActive ? " is-lineage" : ""}`}
      aria-label={`${assetKindLabel(kind)}：${data?.label || "未命名资产"}`}
    >
      <Handle type="target" position={Position.Left} className="mw-handle" />
      <header>
        <span className="mw-asset-kind">{assetKindLabel(kind)}</span>
        <small>{nodeRevisionLabel(data)}</small>
      </header>
      <strong>{data?.label || `未命名${assetKindLabel(kind)}`}</strong>
      <div className="mw-asset-preview">
        {previewUrl ? <img src={previewUrl} alt="" /> : <>
          <b>{assetKindGlyph(kind)}</b>
          <span>建立{assetKindLabel(kind)}母版</span>
          <small>点击卡片自动准备提示词</small>
          <div className="mw-asset-direct-actions">
            <button type="button" className="nodrag nopan" data-asset-action="upload">上传</button>
            <button type="button" className="nodrag nopan" data-asset-action="library">{ui('资产库')}</button>
          </div>
        </>}
      </div>
      {presentation.summary && <p>{presentation.summary}</p>}
      <footer>
        <span>{presentation.usageCount || 0} 处镜头引用</span>
        <em data-status={data?.status}>{previewUrl ? "母版已建立" : "待生成母版"}</em>
      </footer>
      <Handle type="source" position={Position.Right} className="mw-handle" />
    </article>
  );
});

const DraftNode = memo(function DraftNode({ data, selected, type }) {
  useInterfaceLocale();
  const isNote = type === "text";
  const creative = data?.workspaceKind === "creative" || Boolean(data?.workflow);
  const previewUrl = creative ? safePreviewUrl(data?.presentation?.previewUrl) : "";
  return (
    <article className={`mw-node mw-draft-node mw-draft-node--${type}${isNote ? " mw-note-node" : ""}${selected ? " is-selected" : ""}`}>
      <Handle type="target" position={Position.Left} className="mw-handle" />
      <header><span>{TYPE_LABELS[type] || "草稿"}</span><small>{creative ? "项目节点" : `画布草稿 · r${Number(data?.draftRevision || 1)}`}</small></header>
      <strong>{data?.label || `未命名${TYPE_LABELS[type] || "节点"}`}</strong>
      {previewUrl && <div className="mw-generic-preview">{type === "video" ? <video src={previewUrl} controls className="nodrag nopan" preload="metadata" /> : type === "audio" ? <audio src={previewUrl} controls className="nodrag nopan" preload="metadata" /> : <img src={previewUrl} alt="" />}</div>}
      <p>{data?.presentation?.summary || CREATE_NODE_TYPES.find(([id]) => id === type)?.[3] || "等待补充内容"}</p>
      <footer><span>{creative ? TYPE_LABELS[type] || "素材" : stageName(data?.stageId)}</span><em>{data?.workflow ? ui(WORKFLOW_STATE_LABELS[data.workflow.state]||'待核对') : creative ? statusLabel(data?.status) || "待编辑" : "未写入业务正史"}</em></footer>
      <Handle type="source" position={Position.Right} className="mw-handle" />
    </article>
  );
});

const MarkupNode=memo(function MarkupNode({data,type,selected}){
  const m=data.markup,color=({amber:'#eab308',blue:'#60a5fa',green:'#34d399',rose:'#fb7185'})[m.color];
  return <article aria-label={ui({group:'画布编组',comment:'画布评论',overlay:'画布覆盖层'}[type])+': '+data.label} style={{boxSizing:'border-box',width:m.width,height:m.height,border:`${selected?3:2}px ${type==='group'?'dashed':'solid'} ${color}`,borderRadius:8,background:type==='comment'?'var(--mw-panel,#222)':color+'15',color:'var(--mw-text)',padding:10,overflow:'hidden',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}><strong>{data.label}</strong>{type==='group'?<small style={{display:'block'}}>{m.memberIds.length} {ui('个编组节点')}</small>:<p>{data.presentation.summary}</p>}{type==='comment'&&<small>{ui('评论作者')}：{m.author||ui('保存后记录本人账号')}</small>}</article>;
});

const NODE_TYPES = Object.freeze(canvasNodeRenderers({markup:MarkupNode,production:ProductionNode,asset:AssetNode,draft:DraftNode}));

export function mountMandramaWorkbench(options = {}) {
  const container = options.container;
  if (!container) return { update() {}, dispose() {} };
  const root = createRoot(container);
  let currentOptions = options;
  let disposed = false;
  const renderWorkbench = () => root.render(<MandramaWorkbench {...currentOptions} />);
  renderWorkbench();
  return {
    update(nextOptions = {}) {
      if (disposed) return;
      currentOptions = { ...currentOptions, ...nextOptions };
      renderWorkbench();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.unmount();
    }
  };
}

export function MandramaWorkbench({
  project,
  activeEpisodeId = "",
  onSelectEpisode,
  onReturnToEntry,
  onDeleteProject,
  onOpenStage,
  onCloseStage,
  stagePanelElement,
  stagePanelStageId = "",
  stagePanelNodeId = "",
  onOpenAssets,
  onUploadAsset,
  onPickAsset,
  onPrepareImageGeneration,
  onLockAsset,
  onSaveShot,
  onLockStaticFrame,
  onEstimateDynamic,
  onProductionAction,
  onOpenAgent,
  onRunWorkflow,
  onSavePrevis,
  canvasAdapter
}) {
  useInterfaceLocale();
  const generic = Boolean(canvasAdapter);
  const free = project.canvasMode === "free";
  const editableEdges = generic || free;
  const canvasReadOnly=!generic&&project.workspace?.canWrite===false;
  const [canvasActor,setCanvasActor]=useState(''),[markupEditor,setMarkupEditor]=useState(null);
  const adapterRef = useRef(canvasAdapter);
  adapterRef.current = canvasAdapter;
  const surfaceRef = useRef(null);
  const nodeTypes = useMemo(() => generic ? { ...NODE_TYPES, character: DraftNode, scene: DraftNode, prop: DraftNode, ...canvasAdapter?.nodeTypes } : NODE_TYPES, [generic, canvasAdapter?.nodeTypes]);
  const scopedProject = useMemo(() => ({
    ...project,
    episodes: (project.episodes || []).filter((episode) => episode.id === activeEpisodeId || (!activeEpisodeId && episode === project.episodes?.[0]))
  }), [activeEpisodeId, project]);
  const defaultGraph = useMemo(() => canvasAdapter?.graph || createWorkbenchGraph(scopedProject), [canvasAdapter?.graph, scopedProject]);
  const initialGraph = useMemo(() => {
    if (generic) return { ...defaultGraph, viewport: defaultGraph.viewport || { x: 0, y: 0, zoom: 1 } };
    const saved = readMandramaCanvasLocalView(window.localStorage, project.id);
    const merged = saved ? mergeMandramaCanvasView(defaultGraph, saved) : defaultGraph;
    return prepareInitialWorkbenchViewport(
      (free ? merged : repairWorkbenchNodeOverlaps(appendDraftNodes(merged, readDraftNodes(window.localStorage, project.id)))),
      scopedProject,
      Boolean(saved)
    );
  }, [defaultGraph, free, generic, project.id, scopedProject]);
  const [nodes, setNodes, onNodesChange] = useNodesState(initialGraph.nodes);
  const [edges, setEdges] = useEdgesState(initialGraph.edges);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("all");
  const [showMinimap, setShowMinimap] = useState(free || (generic ? initialGraph.preferences?.showMinimap !== false : false));
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("正在同步当前账户的画布布局…");
  const [beforeAutoLayout, setBeforeAutoLayout] = useState(null);
  const [pointerMode, setPointerMode] = useState("pan");
  const [viewport, setViewport] = useState(initialGraph.viewport);
  const [flow, setFlow] = useState(null);
  const [canvasViewRevision, setCanvasViewRevision] = useState(0);
  const [canvasReloadKey, setCanvasReloadKey] = useState(0);
  const [canvasVersions, setCanvasVersions] = useState(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [syncMode, setSyncMode] = useState(generic ? "server" : "loading");
  const [saving, setSaving] = useState(false);
  const [contextMenu, setContextMenu] = useState(null);
  const [traceNode, setTraceNode] = useState(null);
  const [generationNode, setGenerationNode] = useState(null);
  const [productionNode, setProductionNode] = useState(null);
  const [videoPanelOpen, setVideoPanelOpen] = useState(false);
  const [editingNoteNode, setEditingNoteNode] = useState(null);
  const [workflowNodeId, setWorkflowNodeId] = useState("");
  const [previsNodeId, setPrevisNodeId] = useState("");
  const entryWorkflowApplied = useRef(false);
  const entryCenterApplied = useRef(false);
  const restoredViewportRef = useRef(false);
  const [centerRequest, setCenterRequest] = useState(null);
  const [deletingProject, setDeletingProject] = useState(false);
  const [stagePanelSuppressed, setStagePanelSuppressed] = useState(false);
  const [toolPanel, setToolPanel] = useState("");
  const flowRef = useRef(null);
  const pendingViewportRef = useRef(initialGraph.viewport);
  const suppressViewportDirtyRef = useRef(true);
  const viewportDirtyTimerRef = useRef(0);
  const viewportInteractionRevisionRef = useRef(0);
  const nodesRef = useRef(initialGraph.nodes);
  const edgesRef = useRef(initialGraph.edges);
  const showMinimapRef = useRef(showMinimap);
  const dirtyRef = useRef(dirty);
  const syncModeRef = useRef(syncMode);
  syncModeRef.current = syncMode;
  const businessProjectionRef = useRef({projectId:project.id,graph:defaultGraph});
  const savingRef = useRef(saving);
  const projectIdRef = useRef(project.id);
  projectIdRef.current = project.id;
  const canvasRevisionRef = useRef(canvasViewRevision);
  canvasRevisionRef.current = canvasViewRevision;
  const genericProjectRef = useRef(canvasAdapter?.projectKey);
  const genericInputRef = useRef("");
  const genericEmittedRef = useRef("");
  const genericApplyingRef = useRef(false);
  const canvasHistoryRef = useRef({ undo: [], redo: [] });
  const dragStartSnapshotRef = useRef(null);
  const [historyAvailability, setHistoryAvailability] = useState({ canUndo: false, canRedo: false });
  const selectedNode = nodes.find((node) => node.id === selectedNodeId) || null;
  const activeGenerationNode = generationNode
    ? nodes.find((node) => node.id === generationNode.id) || generationNode
    : null;
  const stagePanelVisible = Boolean(stagePanelElement) && !stagePanelSuppressed;
  const activeStageNode = stagePanelVisible
    ? nodes.find((node) => node.id === stagePanelNodeId)
      || nodes.find((node) => node.data?.stageId === stagePanelStageId)
      || null
    : null;

  const syncHistoryAvailability = useCallback(() => {
    setHistoryAvailability({
      canUndo: canvasHistoryRef.current.undo.length > 0,
      canRedo: canvasHistoryRef.current.redo.length > 0
    });
  }, []);

  const clearCanvasHistory = useCallback(() => {
    canvasHistoryRef.current = { undo: [], redo: [] };
    dragStartSnapshotRef.current = null;
    syncHistoryAvailability();
  }, [syncHistoryAvailability]);

  const rememberForUndo = useCallback((snapshot = nodesRef.current) => {
    const history = canvasHistoryRef.current;
    history.undo.push(editableEdges ? { nodes: cloneWorkbenchNodes(snapshot), edges: cloneWorkbenchNodes(edgesRef.current) } : cloneWorkbenchNodes(snapshot));
    if (history.undo.length > MAX_CANVAS_HISTORY) history.undo.shift();
    history.redo = [];
    syncHistoryAvailability();
  }, [editableEdges, syncHistoryAvailability]);

  const suppressProgrammaticViewport = useCallback((duration = 0) => {
    suppressViewportDirtyRef.current = true;
    window.clearTimeout(viewportDirtyTimerRef.current);
    viewportDirtyTimerRef.current = window.setTimeout(() => {
      suppressViewportDirtyRef.current = false;
    }, Math.max(100, Number(duration) + 60));
  }, []);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);
  useEffect(() => { showMinimapRef.current = showMinimap; }, [showMinimap]);
  useEffect(() => { dirtyRef.current = dirty; savingRef.current = saving; }, [dirty, saving]);
  useEffect(() => {
    if (generic) return;
    const refreshCanvas = event => {
      if (event.detail?.projectId !== project.id) return;
      if (!Number.isSafeInteger(event.detail.revision) || event.detail.revision <= canvasRevisionRef.current) return;
      if (dirtyRef.current || savingRef.current) {
        setSyncMode("conflict");
        setNotice("Agent 已更新此画布；本机改动已保留，请先核对远端版本再继续保存");
      } else setCanvasReloadKey(value => value + 1);
    };
    window.addEventListener("mandrama:canvas-updated", refreshCanvas);
    return () => window.removeEventListener("mandrama:canvas-updated", refreshCanvas);
  }, [generic, project.id]);
  useEffect(() => {
    if (!generic) return;
    const adapter = adapterRef.current;
    const graph = adapter.graph;
    const inputSignature = JSON.stringify(graph);
    const changedProject = genericProjectRef.current !== adapter.projectKey;
    if (!changedProject && genericInputRef.current === inputSignature) return;
    genericProjectRef.current = adapter.projectKey;
    genericInputRef.current = inputSignature;
    const currentById = new Map(nodesRef.current.map((node) => [node.id, node]));
    const nextNodes = (graph.nodes || []).map((node) => {
      const current = !changedProject && currentById.get(node.id);
      return current ? { ...node, position: current.position, selected: current.selected } : node;
    });
    const nextViewport = changedProject ? graph.viewport || { x: 0, y: 0, zoom: 1 } : pendingViewportRef.current;
    const nextMinimap = changedProject ? graph.preferences?.showMinimap !== false : showMinimap;
    genericEmittedRef.current = JSON.stringify(genericCanvasSnapshot(nextNodes, graph.edges || [], nextViewport, nextMinimap));
    genericApplyingRef.current = true;
    nodesRef.current = nextNodes;
    edgesRef.current = graph.edges || [];
    setNodes(nextNodes);
    setEdges(graph.edges || []);
    setSyncMode("server");
    if (changedProject) {
      clearCanvasHistory();
      setSelectedNodeId("");
      setContextMenu(null);
      setTraceNode(null);
      setGenerationNode(null);
      setProductionNode(null);
      setEditingNoteNode(null);
      setToolPanel("");
      setQuery("");
      setStageFilter("all");
      setShowMinimap(nextMinimap);
      setDirty(false);
      setViewport(nextViewport);
      pendingViewportRef.current = nextViewport;
      suppressProgrammaticViewport();
      flowRef.current?.setViewport(nextViewport, { duration: 0 });
    }
  }, [canvasAdapter?.graph, canvasAdapter?.projectKey, generic, clearCanvasHistory, setNodes, setEdges, suppressProgrammaticViewport]);
  useEffect(() => {
    if (!generic) return;
    if (genericApplyingRef.current) { genericApplyingRef.current = false; return; }
    const snapshot = genericCanvasSnapshot(nodes, edges, viewport, showMinimap);
    const signature = JSON.stringify(snapshot);
    if (genericEmittedRef.current === signature) return;
    genericEmittedRef.current = signature;
    setDirty(true);
    adapterRef.current.onChange?.(snapshot);
  }, [generic, nodes, edges, viewport, showMinimap]);
  useEffect(() => {
    if (!generic) return;
    adapterRef.current.onSelectionChange?.(nodes.filter((node) => node.selected).map((node) => node.id));
  }, [generic, nodes]);
  useEffect(() => () => window.clearTimeout(viewportDirtyTimerRef.current), []);
  useEffect(() => {
    const closeMenus = (event) => {
      if (!event.target.closest?.(".mw-context-menu,.mw-generation-panel,.mw-trace-dialog,.mw-create-trigger")) {
        setContextMenu(null);
      }
      if (!event.target.closest?.(".mw-floating-tools,.mw-floating-panel,.mw-project-float")) {
        setToolPanel("");
      }
    };
    document.addEventListener("pointerdown", closeMenus);
    return () => document.removeEventListener("pointerdown", closeMenus);
  }, []);
  useEffect(() => {
    const closeTransientUi = (event) => {
      if (event.key !== "Escape") return;
      setContextMenu(null);
      setTraceNode(null);
      setGenerationNode(null);
      setProductionNode(null);
      setEditingNoteNode(null);
      onCloseStage?.();
    };
    document.addEventListener("keydown", closeTransientUi);
    return () => document.removeEventListener("keydown", closeTransientUi);
  }, [onCloseStage]);

  useEffect(() => {
    if (generic) return;
    const previous=businessProjectionRef.current;
    businessProjectionRef.current={projectId:project.id,graph:defaultGraph};
    if(previous.projectId===project.id&&previous.graph!==defaultGraph&&dirtyRef.current){
      const next=mergeLiveCanvasProjection(previous.graph,defaultGraph,nodesRef.current,edgesRef.current);
      nodesRef.current=next.nodes;edgesRef.current=next.edges;setNodes(next.nodes);setEdges(next.edges);
      if(syncModeRef.current==='loading')setSyncMode('conflict');
      setNotice('项目业务引用已更新，已保留未保存的草稿、连线和布局');
      return;
    }
    let cancelled = false;
    const viewportInteractionRevisionAtRequest = viewportInteractionRevisionRef.current;
    const nodesAtRequest = nodesRef.current, edgesAtRequest = edgesRef.current;
    setSyncMode("loading");
    setNotice("正在同步当前账户的画布布局…");
    void apiJson(canvasViewPath(project.id)).then((payload) => {
      if (cancelled) return;
      setCanvasActor(payload.currentActor||'');
      if (dirtyRef.current && (nodesRef.current !== nodesAtRequest || edgesRef.current !== edgesAtRequest)) {
        setSyncMode("conflict");
        setNotice("读取布局期间产生了本机编辑，已保留改动；请核对远端版本后再保存");
        return;
      }
      const canvasView = payload.canvasView || null;
      const localView = readMandramaCanvasLocalView(window.localStorage, project.id);
      const savedView = canvasView?.view || localView;
      restoredViewportRef.current = Boolean(savedView);
      const merged = savedView ? mergeMandramaCanvasView(defaultGraph, savedView) : defaultGraph;
      const nextGraph = prepareInitialWorkbenchViewport(
        (free ? merged : repairWorkbenchNodeOverlaps(appendDraftNodes(merged, readDraftNodes(window.localStorage, project.id)))),
        scopedProject,
        Boolean(savedView)
      );
      const preserveUserViewport = viewportInteractionRevisionRef.current !== viewportInteractionRevisionAtRequest;
      clearCanvasHistory();
      setNodes(nextGraph.nodes);
      setEdges(nextGraph.edges);
      setShowMinimap(free ? savedView?.preferences?.showMinimap !== false : nextGraph.preferences?.showMinimap === true);
      setCanvasViewRevision(Number(canvasView?.revision ?? payload.revision ?? 0));
      if (preserveUserViewport) {
        setDirty(true);
      } else {
        setViewport(nextGraph.viewport);
        setDirty(false);
        pendingViewportRef.current = nextGraph.viewport;
        suppressProgrammaticViewport();
        flowRef.current?.setViewport(nextGraph.viewport, { duration: 0 });
      }
      if (canvasView) {
        setSyncMode("server");
        setNotice(preserveUserViewport ? "布局数据已同步，已保留你刚刚移动的画布位置" : "布局已从当前账户同步，可跨设备恢复");
      } else if (localView) {
        setSyncMode("local");
        setNotice(preserveUserViewport ? "本机布局已读取，已保留你刚刚移动的画布位置" : "已恢复本机布局，保存后可跨设备同步");
      } else {
        setSyncMode("server");
        setNotice(preserveUserViewport ? "默认布局已就绪，已保留你刚刚移动的画布位置" : (free ? "右键或点击添加按钮开始创作，保存后可跨设备同步" : "当前使用01至08统一默认布局，保存后可跨设备同步"));
      }
    }).catch((error) => {
      if (cancelled) return;
      const localView = readMandramaCanvasLocalView(window.localStorage, project.id);
      restoredViewportRef.current = Boolean(localView);
      const merged = localView ? mergeMandramaCanvasView(defaultGraph, localView) : defaultGraph;
      const nextGraph = prepareInitialWorkbenchViewport(
        (free ? merged : repairWorkbenchNodeOverlaps(appendDraftNodes(merged, readDraftNodes(window.localStorage, project.id)))),
        scopedProject,
        Boolean(localView)
      );
      const preserveUserViewport = viewportInteractionRevisionRef.current !== viewportInteractionRevisionAtRequest;
      clearCanvasHistory();
      setNodes(nextGraph.nodes);
      setEdges(nextGraph.edges);
      setShowMinimap(free ? localView?.preferences?.showMinimap !== false : nextGraph.preferences?.showMinimap === true);
      setCanvasViewRevision(0);
      if (preserveUserViewport) {
        setDirty(true);
      } else {
        setViewport(nextGraph.viewport);
        setDirty(false);
        pendingViewportRef.current = nextGraph.viewport;
        suppressProgrammaticViewport();
        flowRef.current?.setViewport(nextGraph.viewport, { duration: 0 });
      }
      setSyncMode("local");
      setNotice(preserveUserViewport
        ? `服务端布局暂不可用，已保留你刚刚移动的画布位置：${error.message}`
        : `服务端布局暂不可用，已使用本机备份：${error.message}`);
    });
    return () => {
      cancelled = true;
    };
  }, [canvasReloadKey, clearCanvasHistory, defaultGraph, free, generic, project.id, scopedProject, setNodes, setEdges, suppressProgrammaticViewport]);

  const loadCanvasVersions = useCallback(async () => {
    if (loadingVersions) return;
    setLoadingVersions(true);
    try {
      const history = await apiJson(`/api/mandrama/projects/${encodeURIComponent(project.id)}/canvas-history?limit=30`);
      if (projectIdRef.current === project.id) setCanvasVersions(history);
    } catch (error) { setNotice(`版本历史读取失败：${error.message}`); }
    finally { setLoadingVersions(false); }
  }, [loadingVersions, project.id]);

  const restoreCanvasVersion = useCallback(async targetRevision => {
    if (dirtyRef.current || savingRef.current || syncMode === "loading") return;
    setSaving(true);
    try {
      await apiJson(`/api/mandrama/projects/${encodeURIComponent(project.id)}/canvas-restore`, { method: "POST",
        body: { expectedRevision: canvasViewRevision, targetRevision, operationId: `restore:${crypto.randomUUID()}` } });
      if (projectIdRef.current !== project.id) return;
      setCanvasVersions(null); setCanvasReloadKey(value => value + 1);
      setNotice(`已恢复画布版本 r${targetRevision}，原有版本保留`);
    } catch (error) {
      if (error.status === 409) setSyncMode("conflict");
      setNotice(`恢复未生效：${error.message}`);
    } finally { if (projectIdRef.current === project.id) setSaving(false); }
  }, [canvasViewRevision, project.id, syncMode]);

  const connectedIds = useMemo(() => {
    if (!selectedNodeId) return new Set();
    const ids = new Set([selectedNodeId]);
    for (const edge of edges) {
      if (edge.source === selectedNodeId) ids.add(edge.target);
      if (edge.target === selectedNodeId) ids.add(edge.source);
    }
    return ids;
  }, [edges, selectedNodeId]);

  const visibleNodes = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
    return nodes.map((node) => {
      const workflow=node.data.workflow?verifiedWorkflowState(node.data.workflow,project):null;
      const output=workflow?.completion?.proof?.assets?.[0],boundAsset=workflow?.role==='output'&&['completed','saved'].includes(workflow.state)&&output?(project.freeAssets||[]).find(a=>a.id===output.assetId&&a.sha256===output.sha256):null;
      const matchesStage = free || stageFilter === "all" || (generic ? node.type === stageFilter : node.data?.stageId === stageFilter);
      const presentation = node.data?.presentation || {};
      const haystack = `${node.data?.label || ""} ${node.data?.entityRef?.entityId || node.id} ${TYPE_LABELS[node.type] || ""} ${presentation.summary || ""}`
        .toLocaleLowerCase("zh-CN");
      const hidden = !matchesStage || Boolean(normalizedQuery && !haystack.includes(normalizedQuery));
      return {
        ...node,
        ...(isCanvasMarkup(node)?{style:{width:node.data.markup.width,height:node.data.markup.height,padding:0,border:0,background:'transparent',textAlign:'left'},connectable:false,zIndex:node.type==='comment'?10:node.type==='group'?-2:-1}:{}),
        hidden,
        data: { ...node.data,...(workflow?{workflow}:{}),...(boundAsset?{presentation:{...node.data.presentation,previewUrl:boundAsset.referenceUrl||boundAsset.previewUrl}}:{}), lineageActive: connectedIds.has(node.id) }
      };
    });
  }, [connectedIds, free, generic, nodes, query, stageFilter,project]);

  const hiddenIds = useMemo(
    () => new Set(visibleNodes.filter((node) => node.hidden).map((node) => node.id)),
    [visibleNodes]
  );
  const currentNodeIds = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes]);
  const visibleEdges = useMemo(() => edges.filter((edge) => (
    currentNodeIds.has(edge.source) && currentNodeIds.has(edge.target)
  )).map((edge) => {
    const active = selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId);
    return {
      ...edge,
      hidden: hiddenIds.has(edge.source) || hiddenIds.has(edge.target),
      type: free ? "default" : "smoothstep",
      ...(free ? { pathOptions: { curvature: 0.35 } } : {}),
      animated: false,
      markerEnd: free ? undefined : { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      className: active ? "is-lineage" : "",
      style: { strokeWidth: free ? (active ? 2.3 : 2) : (active ? 2 : 1.35) }
    };
  }), [currentNodeIds, edges, free, hiddenIds, selectedNodeId]);

  const persistDrafts = useCallback((nextNodes) => {
    if (generic) return;
    writeDraftNodes(window.localStorage, project.id, nextNodes.filter((node) => node.data?.userCreated));
  }, [generic, project.id]);

  const restoreCanvasHistory = useCallback((direction) => {
    if(canvasReadOnly)return;
    const history = canvasHistoryRef.current;
    const source = direction === "redo" ? history.redo : history.undo;
    const target = direction === "redo" ? history.undo : history.redo;
    if (!source.length) return;
    target.push(editableEdges ? { nodes: cloneWorkbenchNodes(nodesRef.current), edges: cloneWorkbenchNodes(edgesRef.current) } : cloneWorkbenchNodes(nodesRef.current));
    if (target.length > MAX_CANVAS_HISTORY) target.shift();
    const entry = source.pop();
    const restored = cloneWorkbenchNodes(editableEdges ? entry.nodes : entry);
    if (editableEdges) {
      edgesRef.current = cloneWorkbenchNodes(entry.edges);
      setEdges(edgesRef.current);
    }
    nodesRef.current = restored;
    setNodes(restored);
    persistDrafts(restored);
    setSelectedNodeId("");
    setContextMenu(null);
    setGenerationNode(null);
    setProductionNode(null);
    setEditingNoteNode(null);
    setMarkupEditor(null);
    setDirty(true);
    setNotice(direction === "redo" ? "已重做上一步画布操作" : "已撤回上一步画布操作");
    syncHistoryAvailability();
  }, [editableEdges, persistDrafts, setNodes, setEdges, syncHistoryAvailability,canvasReadOnly]);

  useEffect(() => {
    const handleHistoryShortcut = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target;
      if (target?.matches?.("input,textarea,select,[contenteditable='true']")) return;
      const key = String(event.key || "").toLocaleLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        restoreCanvasHistory("undo");
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        event.preventDefault();
        restoreCanvasHistory("redo");
      }
    };
    document.addEventListener("keydown", handleHistoryShortcut);
    return () => document.removeEventListener("keydown", handleHistoryShortcut);
  }, [restoreCanvasHistory]);

  const saveLayout = useCallback(async () => {
    if (canvasReadOnly||saving || syncMode === "loading") return;
    const savingNodes = nodesRef.current;
    const savingEdges = edgesRef.current;
    const savingViewport = pendingViewportRef.current;
    const savingMinimap = showMinimapRef.current;
    const changedDuringSave = () => nodesRef.current !== savingNodes
      || edgesRef.current !== savingEdges || pendingViewportRef.current !== savingViewport
      || showMinimapRef.current !== savingMinimap;
    if (generic) {
      setSaving(true);
      try {
        await adapterRef.current.onSave?.(genericCanvasSnapshot(savingNodes, savingEdges, savingViewport, savingMinimap));
        const changed = changedDuringSave();
        setDirty(changed);
        setNotice(changed ? "已保存本次快照；仍有新改动待保存" : "画布内容和布局已保存到当前项目");
      } catch (error) {
        setDirty(true);
        setNotice(`画布尚未保存：${error.message}`);
      } finally { setSaving(false); }
      return;
    }
    const view = {
      projectRevision: project.revision,
      ...(free ? { freeNodes: savingNodes, freeEdges: savingEdges } : {}),
      nodes: savingNodes.map((node) => ({ id: node.id, position: node.position })),
      hiddenNodeIds: defaultGraph.nodes
        .filter((node) => !savingNodes.some((current) => current.id === node.id))
        .map((node) => node.id),
      viewport: removeFloatingConversationViewportOffset(savingViewport),
      preferences: { showMinimap: savingMinimap, groupByStage: true }
    };
    setSaving(true);
    setNotice("正在保存当前账户的画布布局…");
    persistDrafts(nodes);
    try {
      const payload = await apiJson(canvasViewPath(project.id), {
        method: "PUT",
        body: { view, expectedRevision: canvasViewRevision }
      });
      const canvasView = payload.canvasView;
      writeMandramaCanvasLocalView(window.localStorage, project.id, canvasView?.view || view);
      setCanvasViewRevision(Number(canvasView?.revision || canvasViewRevision + 1));
      const changed = changedDuringSave();
      const authors=new Map((canvasView?.view?.freeNodes||[]).filter(n=>n.type==='comment').map(n=>[n.id,n.data.markup]));
      if(authors.size){const next=nodesRef.current.map(n=>authors.has(n.id)?{...n,data:{...n.data,markup:{...n.data.markup,author:authors.get(n.id).author,createdAt:authors.get(n.id).createdAt,updatedAt:authors.get(n.id).updatedAt}}}:n);nodesRef.current=next;setNodes(next);}
      setDirty(changed);
      setSyncMode("server");
      setNotice(changed ? "已保存本次快照；仍有新改动待保存" : free ? "画布节点、连线和布局已同步到当前项目" : "业务节点布局已同步；新建草稿节点保存在本机，不会冒充业务正史");
    } catch (error) {
      if (error.status === 409) {
        setDirty(true);
        setSyncMode("conflict");
        setNotice("布局已在其他设备更新，请刷新后再保存");
      } else {
        writeMandramaCanvasLocalView(window.localStorage, project.id, view);
        setDirty(changedDuringSave());
        setSyncMode("local");
        setNotice(`服务端暂不可用，布局已备份到本机：${error.message}`);
      }
    } finally {
      setSaving(false);
    }
  }, [canvasViewRevision, defaultGraph.nodes, free, generic, nodes, persistDrafts, project.id, project.revision, saving, showMinimap, syncMode, viewport,canvasReadOnly]);

  useEffect(()=>{
    if(!free || !dirty || saving || syncMode!=='server')return;
    const timer=setTimeout(()=>void saveLayout(),650);
    return ()=>clearTimeout(timer);
  },[free,dirty,saving,syncMode,saveLayout]);
  const resetLayout = useCallback(async () => {
    if (saving || syncMode === "loading") return;
    if (free) {
      if (!beforeAutoLayout || beforeAutoLayout.projectId !== project.id) return;
      rememberForUndo();
      const restored = restoreLayoutPositions(nodesRef.current, beforeAutoLayout.nodes);
      nodesRef.current = restored;
      setNodes(restored);
      setBeforeAutoLayout(null);
      setDirty(true);
      setNotice("已还原到上次自动排布前的位置；连接关系和内容保持不变");
      flow?.setViewport(beforeAutoLayout.viewport, {duration:200});
      return;
    }
    if (generic) {
      rememberForUndo();
      setNodes((current) => layoutGenericNodes(current));
      setDirty(true);
      setNotice("已恢复当前节点的默认布局；节点内容保持不变");
      window.requestAnimationFrame(() => flow?.fitView({ padding: 0.18, duration: 260, maxZoom: 1 }));
      return;
    }
    setSaving(true);
    setNotice("正在恢复资产优先的默认布局…");
    const draftNodes = readDraftNodes(window.localStorage, project.id);
    const resetGraph = prepareInitialWorkbenchViewport({
      ...defaultGraph,
      nodes: layoutWorkbenchNodes([...defaultGraph.nodes, ...draftNodes])
    }, scopedProject, false);
    try {
      const resetResult = await apiJson(canvasViewPath(project.id), {
        method: "DELETE",
        body: { expectedRevision: canvasViewRevision }
      });
      clearMandramaCanvasLocalView(window.localStorage, project.id);
      rememberForUndo(nodes);
      setNodes(resetGraph.nodes);
      setViewport(resetGraph.viewport);
      setCanvasViewRevision(Number(resetResult.revision || 0));
      setDirty(false);
      setSyncMode("server");
      setNotice("已恢复01至08从左到右布局；本机草稿节点未被删除");
      pendingViewportRef.current = resetGraph.viewport;
      suppressProgrammaticViewport(260);
      window.requestAnimationFrame(() => flow?.setViewport(resetGraph.viewport, { duration: 260 }));
    } catch (error) {
      setSyncMode(error.status === 409 ? "conflict" : syncMode);
      setNotice(error.status === 409
        ? "布局已在其他设备更新，请刷新后再恢复默认"
        : `恢复默认失败，当前布局未改变：${error.message}`);
    } finally {
      setSaving(false);
    }
  }, [beforeAutoLayout, canvasViewRevision, defaultGraph, flow, free, generic, nodes, project.id, rememberForUndo, saving, scopedProject, setNodes, suppressProgrammaticViewport, syncMode]);

  const autoLayout = useCallback(() => {
    if (free) {
      const current = nodesRef.current;
      const arranged = layoutCanvasGroups(current, edgesRef.current,layoutFreeFlowNodes);
      if (arranged.every((node,index)=>node.position.x===current[index].position.x && node.position.y===current[index].position.y)) { setNotice("当前节点已经按连接顺序排列"); return; }
      setBeforeAutoLayout({projectId:project.id,nodes:cloneWorkbenchNodes(current),viewport:flow?.getViewport() || viewport});
      rememberForUndo();
      nodesRef.current = arranged;
      setNodes(arranged);
      setDirty(true);
      setNotice("已按实际连线从左到右排列；可点还原排布恢复整理前的位置");
      window.requestAnimationFrame(()=>flow?.fitView({padding:.18,duration:200,maxZoom:1}));
      return;
    }
    rememberForUndo();
    setNodes((current) => generic ? layoutGenericNodes(current) : layoutWorkbenchNodes(current));
    setDirty(true);
    setNotice(generic ? "已按节点类型重新排布" : "已按资产→导演与分镜→静态分镜→动态镜头→交付重新排布");
    window.requestAnimationFrame(() => flow?.fitView({ padding: 0.12, duration: 260, maxZoom: 1 }));
  }, [flow, free, generic, project.id, rememberForUndo, setNodes, viewport]);

  const dismissStagePanel = useCallback(() => {
    setStagePanelSuppressed(true);
    onCloseStage?.({ render: false });
  }, [onCloseStage]);

  const openGeneration = useCallback((node) => {
    if (generic) {
      setContextMenu(null);
      setSelectedNodeId(node.id);
      rememberForUndo();
      adapterRef.current.onGenerate?.(node);
      return;
    }
    if (!isAssetNode(node)) return;
    dismissStagePanel();
    setSelectedNodeId(node.id);
    setContextMenu(null);
    setTraceNode(null);
    setProductionNode(null);
    setEditingNoteNode(null);
    setGenerationNode(node);
  }, [dismissStagePanel, generic, rememberForUndo]);

  const createDraftNode = useCallback((type, position) => {
    const descriptor = CREATE_NODE_TYPES.find(([id]) => id === type);
    if (!descriptor) return;
    if (generic) {
      const bounds = surfaceRef.current?.getBoundingClientRect();
      const center = bounds ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      const node = adapterRef.current.onCreate?.(type, position || flow?.screenToFlowPosition(center) || { x: 72, y: 72 });
      if (!node) return;
      rememberForUndo();
      setNodes((current) => [...current.map((item) => ({ ...item, selected: false })), { ...node, selected: true }]);
      setSelectedNodeId(node.id);
      setDirty(true);
      setContextMenu(null);
      setNotice(`${descriptor[2]}节点已创建`);
      return;
    }
    const draftNode = {
      id: `draft:${type}:${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      type,
      position: position || flow?.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) || { x: 72, y: 72 },
      data: {
        label: descriptor[2] === "文本" ? "新建导演便签" : `未命名${descriptor[2]}`,
        stageId: draftStage(type),
        status: "draft",
        userCreated: true,
        draftRevision: 1,
        presentation: {
          assetKind: typeToAssetKind(type),
          summary: descriptor[3],
          prompt: typeToAssetKind(type) ? buildAssetPrompt(typeToAssetKind(type), `未命名${descriptor[2]}`, project) : ""
        }
      }
    };
    rememberForUndo();
    setNodes((current) => {
      const next = [...current, draftNode];
      persistDrafts(next);
      return next;
    });
    setSelectedNodeId(draftNode.id);
    setDirty(true);
    setNotice(`${descriptor[2]}草稿节点已建立；尚未写入业务正史`);
    setContextMenu(null);
    if (["character", "scene", "prop"].includes(type)) {
      openGeneration(draftNode);
    }
  }, [flow, generic, openGeneration, persistDrafts, project, rememberForUndo, setNodes]);

  const saveNoteDraft = useCallback((node, values) => {
    rememberForUndo();
    setNodes((current) => {
      const next = current.map((item) => item.id === node.id ? {
        ...item,
        data: {
          ...item.data,
          label: String(values.label || "导演便签").trim().slice(0, 160) || "导演便签",
          draftRevision: Number(item.data?.draftRevision || 1) + 1,
          presentation: { ...item.data?.presentation, summary: String(values.summary || "").trim().slice(0, 1200) }
        }
      } : item);
      persistDrafts(next);
      return next;
    });
    setEditingNoteNode(null);
    setDirty(true);
    setNotice("导演便签已更新，等待保存到当前项目");
  }, [persistDrafts, rememberForUndo, setNodes]);

  const useDirectAssetSource = useCallback(async (node, source) => {
    const handler = source === "upload" ? onUploadAsset : (onPickAsset || onOpenAssets);
    setSelectedNodeId(node.id);
    setContextMenu(null);
    if (typeof handler !== "function") {
      setNotice(source === "upload" ? "主站上传能力暂不可用" : "主站资产库暂不可用");
      return;
    }
    try {
      const kind = node.data?.presentation?.assetKind || typeToAssetKind(node.type) || "scene";
      const result = await handler({ kind, episodeId: activeEpisodeId, node: publicNodeSnapshot(node), purpose: "master", name: node.data?.label || "" });
      if (Array.isArray(result) && result.length) {
        setNotice(source === "upload" ? "已从电脑选择并建立资产母版" : "已从绘猫猫资产库选择并建立资产母版");
      } else {
        setNotice(source === "upload" ? "已取消电脑文件选择" : "已取消资产库选择");
      }
    } catch (error) {
      setNotice(`${source === "upload" ? "上传" : "资产库选择"}没有完成：${error.message}`);
    }
  }, [activeEpisodeId, onOpenAssets, onPickAsset, onUploadAsset]);

  const duplicateNode = useCallback((node) => {
    if(canvasReadOnly)return;
    if (generic) {
      const copy = adapterRef.current.onDuplicate?.(node, { x: Number(node.position?.x || 0) + 36, y: Number(node.position?.y || 0) + 36 });
      if (!copy) return;
      rememberForUndo();
      setNodes((current) => [...current.map((item) => ({ ...item, selected: false })), { ...copy, selected: true }]);
      setSelectedNodeId(copy.id);
      setDirty(true);
      setContextMenu(null);
      setNotice("已创建节点副本");
      return;
    }
    if(isCanvasMarkup(node)){
      const copied=duplicateCanvasMarkup(nodesRef.current,edgesRef.current,node.id);rememberForUndo();nodesRef.current=copied.nodes;edgesRef.current=copied.edges;setNodes(copied.nodes);setEdges(copied.edges);persistDrafts(copied.nodes);setSelectedNodeId(copied.selectedId);setDirty(true);setContextMenu(null);return;
    }
    const type = isAssetNode(node) ? typeToAssetKind(node.type) || node.data?.presentation?.assetKind || "image" : node.type;
    const draft = {
      ...node,
      id: `draft:${type || "text"}:${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      type: TYPE_LABELS[type] ? type : "text",
      position: { x: Number(node.position?.x || 0) + 36, y: Number(node.position?.y || 0) + 36 },
      selected: false,
      data: {
        ...node.data,
        label: `${node.data?.label || "未命名节点"} · 副本`,
        entityRef: undefined,
        userCreated: true,
        draftRevision: 1,
        copiedFrom: node.data?.entityRef || { draftId: node.id, revision: node.data?.draftRevision || 1 }
      }
    };
    if(node.data.workflow){
      const original=node.data.workflow,content=original.content||nodesRef.current.find(n=>n.data.workflow?.instanceId===original.instanceId&&n.data.workflow.role==='input')?.data.workflow.content||'';
      draft.data.workflow=resetWorkflowResult(original,'workflow-'+crypto.randomUUID(),content);draft.data.status='draft';draft.data.presentation={...draft.data.presentation,summary:content,previewUrl:''};
    }
    rememberForUndo();
    setNodes((current) => {
      const next = [...current, draft];
      persistDrafts(next);
      return next;
    });
    setDirty(true);
    setContextMenu(null);
    setNotice("已创建画布草稿副本，原业务节点未改变");
  }, [generic, persistDrafts, rememberForUndo, setNodes,setEdges,canvasReadOnly]);

  const removeCanvasNode = useCallback((node) => {
    if (!node?.id) return;
    if(canvasReadOnly||node.type==='comment'&&node.data.markup.author&&node.data.markup.author!==canvasActor){setNotice(ui('只能修改或移除本人发布的画布评论'));return;}
    rememberForUndo();
    setNodes((current) => {
      const next = pruneCanvasGroups(current.filter((item) => item.id !== node.id));
      persistDrafts(next);
      return next;
    });
    if (free) setEdges(current => current.filter(edge => edge.source !== node.id && edge.target !== node.id));
    if (selectedNodeId === node.id) setSelectedNodeId("");
    setContextMenu(null);
    setDirty(true);
    setNotice(node.data?.userCreated
      ? "草稿节点已从画布删除；可立即撤回"
      : "节点已从当前画布移除；业务正史未删除，可撤回或恢复默认布局，保存布局后跨设备生效");
  }, [free, persistDrafts, rememberForUndo, selectedNodeId, setNodes, setEdges,canvasActor,canvasReadOnly]);

  function addMarkup(type){
    if(canvasReadOnly)return;
    const current=nodesRef.current,selected=current.filter(n=>n.selected&&!isCanvasMarkup(n)&&n.data?.userCreated),already=new Set(current.filter(n=>n.type==='group').flatMap(n=>n.data.markup.memberIds));
    if(type==='group'&&(selected.length<2||selected.some(n=>already.has(n.id)))){setNotice(ui('请选择至少两个未编组的草稿节点'));return;}
    const center=flow?.screenToFlowPosition({x:innerWidth/2,y:innerHeight/2})||{x:100,y:100},anchor=selectedNode?.position||center;
    let position={x:anchor.x+40,y:anchor.y+30},markup=normalizeCanvasMarkup(type,{});
    if(type!=='group'&&selectedNode)position={x:anchor.x+(selectedNode.data.markup?.width||selectedNode.measured?.width||320)+40,y:anchor.y};
    if(type==='group'){const x=Math.min(...selected.map(n=>n.position.x))-30,y=Math.min(...selected.map(n=>n.position.y))-55;position={x,y};markup=normalizeCanvasMarkup(type,{width:Math.max(...selected.map(n=>n.position.x+(n.measured?.width||320)))-x+30,height:Math.max(...selected.map(n=>n.position.y+(n.measured?.height||210)))-y+30,memberIds:selected.map(n=>n.id)});}
    if(type==='comment')markup.targetNodeId=selectedNodeId;
    const node={id:'draft:'+type+':'+crypto.randomUUID(),type,position,selected:true,data:{userCreated:true,status:'draft',stageId:'unorganized',draftRevision:1,label:ui({group:'新编组',comment:'新评论',overlay:'新覆盖层'}[type]),presentation:{summary:'',prompt:''},markup}};
    if(type!=='group'){setMarkupEditor(node);return;}
    rememberForUndo();const next=[...current.map(n=>({...n,selected:false})),node];nodesRef.current=next;setNodes(next);persistDrafts(next);setSelectedNodeId(node.id);setDirty(true);
  }
  function applyMarkup(values){
    if(canvasReadOnly)return;rememberForUndo();setNodes(current=>{const exists=current.some(n=>n.id===markupEditor.id),input=exists?current:[...current.map(n=>({...n,selected:false})),markupEditor],next=input.map(n=>n.id===markupEditor.id?{...n,data:{...n.data,label:values.label,draftRevision:(n.data.draftRevision||1)+1,presentation:{...n.data.presentation,summary:values.text},markup:{...n.data.markup,width:values.width,height:values.height,color:values.color}}}:n);nodesRef.current=next;persistDrafts(next);return next;});setDirty(true);setMarkupEditor(null);
  }

  const dispatchNodeAction = useCallback((action, node) => {
    setContextMenu(null);
    if (generic) {
      if (action === "添加到项目对话") adapterRef.current.onReference?.(node);
      else adapterRef.current.onEdit?.(node);
      return;
    }
    if (action === "添加到项目对话") {
      const detail = { projectId: project.id, node: publicNodeSnapshot(node) };
      if (typeof onOpenAgent === "function") onOpenAgent(detail);
      else dispatchWorkbenchEvent("mandrama:open-agent", detail);
      setNotice("已在主站绘猫猫 Agent 中打开当前节点上下文");
      return;
    }
    dispatchWorkbenchEvent("mandrama:canvas-node-action", {
      action,
      projectId: project.id,
      node: publicNodeSnapshot(node)
    });
    setNotice(`已把“${action}”交给主站处理；画布未伪造执行结果`);
  }, [generic, onOpenAgent, project.id]);

  const insertWorkflow = useCallback((key, fromEntry = false) => {
    const spec = workflowForIntent(key); if (!spec) return; if(nodesRef.current.length>297){setNotice("当前画布节点已达上限，请整理后再添加工作流");return;}
    rememberForUndo();
    const existing = nodesRef.current;
    const graph = createWorkflowGraph(spec.key, {id: crypto.randomUUID(), position: {x:180,y:existing.length ? Math.max(...existing.map(n=>n.position.y))+280 : 160},content:fromEntry ? project.creationContext?.content || '' : '',generationOptions:project.creationContext?.generationOptions});
    setNodes(current=>[...current,...graph.nodes]); setEdges(current=>[...current,...graph.edges]);
    setDirty(true); setNotice('工作流已加入当前画布，请编辑节点并保存');
    setCenterRequest({ ids: graph.nodes.map(node => node.id), interaction: viewportInteractionRevisionRef.current });
  },[project,rememberForUndo,setNodes,setEdges]);
  useEffect(()=>{
    if (!free || syncMode === 'loading' || entryWorkflowApplied.current) return;
    entryWorkflowApplied.current=true;
    if (!restoredViewportRef.current && !nodesRef.current.length && workflowForIntent(project.entryIntent) && project.entryIntent !== 'assets') insertWorkflow(project.entryIntent,true);
  },[free,syncMode,project.entryIntent,insertWorkflow]);
  useEffect(() => {
    if (!free || !flow || syncMode === 'loading' || entryCenterApplied.current) return;
    entryCenterApplied.current = true;
    if (nodes.length && !restoredViewportRef.current && viewportInteractionRevisionRef.current === 0) {
      setCenterRequest({ ids: null, interaction: 0 });
    }
  }, [free, flow, syncMode, nodes.length]);
  useEffect(() => {
    if (!centerRequest || !flow || syncMode === 'loading') return;
    if (viewportInteractionRevisionRef.current !== centerRequest.interaction) { setCenterRequest(null); return; }
    const targets = nodes.filter(node => !node.hidden && (!centerRequest.ids || centerRequest.ids.includes(node.id)));
    if (!targets.length || targets.some(node => !node.measured?.width || !node.measured?.height)) return;
    let frame = 0;
    const center = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (viewportInteractionRevisionRef.current !== centerRequest.interaction) { setCenterRequest(null); return; }
        const bounds = surfaceRef.current?.getBoundingClientRect();
        const next = bounds && centerCanvasViewport(targets, bounds);
        if (!next) return;
        suppressProgrammaticViewport();
        pendingViewportRef.current = next;
        setViewport(next);
        flow.setViewport(next, { duration: 0 });
        setCenterRequest(null);
      });
    };
    const observer = new ResizeObserver(center);
    if (surfaceRef.current) observer.observe(surfaceRef.current);
    center();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [centerRequest, flow, nodes, syncMode, suppressProgrammaticViewport]);
  const selectedWorkflowNode=nodes.find(n=>n.id===workflowNodeId);
  const workflowNode=selectedWorkflowNode ? {...selectedWorkflowNode,data:{...selectedWorkflowNode.data,workflow:{...selectedWorkflowNode.data.workflow,content:selectedWorkflowNode.data.workflow.content||nodes.find(n=>n.data.workflow?.instanceId===selectedWorkflowNode.data.workflow.instanceId&&n.data.workflow.role==='input')?.data.workflow.content||''}}} : null;
  const previsNode=nodes.find(n=>n.id===previsNodeId);
  const updateWorkflow = (node, values, result = {}) => {
    rememberForUndo();
    const instance=node.data.workflow.instanceId;
    setNodes(current=>current.map(n=>{if(n.data.workflow?.instanceId!==instance)return n;const workflow=normalizeWorkflow({...n.data.workflow,...values,...result,role:n.data.workflow.role});return {...n,data:{...n.data,status:workflow.state,workflow,presentation:{...n.data.presentation,summary:n.data.workflow.role==='output' ? result.result || values.result || n.data.presentation?.summary : values.content || '',prompt:values.content || n.data.presentation?.prompt,...(result.previewUrl&&n.data.workflow.role==='output'?{previewUrl:result.previewUrl}:{})},...(result.scene ? {previsScene:result.scene}: {})}};}));
    setDirty(true);
  };
  const metrics = useMemo(() => projectMetrics(project), [project]);

  return (
    <section className={`mandrama-workbench is-r2${free ? " mw-reference-layout" : ""}${generic ? " mw-generic-workspace" : ""}`} aria-label={generic || free ? "自由画布智能体工作台" : "漫剧自由画布智能体工作台"}>
      <main className="mw-canvas-column">
        <div ref={surfaceRef} className="mw-flow-surface">
          {free && nodes.length === 0 && <div className="mw-workflow-starters"><p>右键新建节点开启创作，或选择一个技能</p><div>{CANVAS_WORKFLOWS.map(spec=><button key={spec.key} onClick={()=>insertWorkflow(spec.key)}>{spec.title}</button>)}</div><small>在当前画布展开工作流</small></div>}
          <ReactFlow
            nodes={visibleNodes}
            edges={visibleEdges}
            connectionLineStyle={free ? { stroke: '#a7abad', strokeWidth: 2 } : undefined}
            nodeTypes={nodeTypes}
            onNodesChange={(changes) => {
              onNodesChange(changes);
              if (!suppressViewportDirtyRef.current && changes.some((change) => change.type === "position")) setDirty(true);
            }}
            onNodeClick={(event, node) => {
              setSelectedNodeId(node.id);
              setContextMenu(null);
              if(!generic&&event.shiftKey)return;
              if(!generic&&isCanvasMarkup(node)){setMarkupEditor(node);return;}
              if (generic) {
                if (!event.target.closest?.("video,audio,button")) { rememberForUndo(); adapterRef.current.onEdit?.(node); }
                return;
              }
              if (free && node.data.workflow) { setWorkflowNodeId(node.id); return; }
              const directAction = event.target.closest?.("[data-asset-action]")?.dataset?.assetAction;
              if (directAction) {
                event.stopPropagation();
                void useDirectAssetSource(node, directAction);
                return;
              }
              if (free && node.type === "text" && node.data?.userCreated) {
                setEditingNoteNode(node);
                return;
              }
              if (!free && ["intake", "series", "episodes"].includes(node.data?.stageId)) {
                setStagePanelSuppressed(false);
                setTraceNode(null);
                setGenerationNode(null);
                setProductionNode(null);
                setEditingNoteNode(null);
                onOpenStage?.(node.data.stageId, { nodeId: node.id });
                return;
              }
              if (isAssetNode(node)) openGeneration(node);
              else if (["shot", "roughcut", "dynamic", "candidate"].includes(node.type)) {
                dismissStagePanel();
                setTraceNode(null);
                setGenerationNode(null);
                setEditingNoteNode(null);
                setProductionNode(node);
              }
            }}
            onNodeContextMenu={(event, node) => {
              event.preventDefault();
              setSelectedNodeId(node.id);
              setContextMenu(clampMenu({ kind: "node", x: event.clientX, y: event.clientY, node }));
            }}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              const position = flow?.screenToFlowPosition({ x: event.clientX, y: event.clientY }) || { x: 72, y: 72 };
              setContextMenu(clampMenu({ kind: "canvas", x: event.clientX, y: event.clientY, position }));
            }}
            onPaneClick={() => {
              if (generic) adapterRef.current.onCloseEditor?.();
              setContextMenu(null);
              setToolPanel("");
              setGenerationNode(null);
              setProductionNode(null);
              onCloseStage?.();
            }}
            onNodeDragStart={() => {
              dragStartSnapshotRef.current = cloneWorkbenchNodes(nodesRef.current);
            }}
            onNodeDrag={(_,node)=>{if(node.type==='group'&&dragStartSnapshotRef.current){const moved=moveCanvasGroup(dragStartSnapshotRef.current,node.id,node.position),ids=new Set([node.id,...node.data.markup.memberIds]),byId=new Map(moved.map(n=>[n.id,n]));setNodes(current=>current.map(n=>ids.has(n.id)?{...n,position:byId.get(n.id).position}:n));}}}
            onNodeDragStop={(_, node) => {
              const dragStartSnapshot = dragStartSnapshotRef.current;
              dragStartSnapshotRef.current = null;
              if (dragStartSnapshot && nodePositionChanged(dragStartSnapshot, node)) rememberForUndo(dragStartSnapshot);
              setDirty(true);
              if (node.data?.userCreated) {
                setNodes((current) => {
                  const next = current.map((item) => item.id === node.id ? { ...item, position: node.position } : item);
                  persistDrafts(next);
                  return next;
                });
              }
            }}
            onSelectionChange={({ nodes: selected }) => setSelectedNodeId(selected.at(-1)?.id || "")}
            onMoveStart={(event) => {
              if (event) viewportInteractionRevisionRef.current += 1;
            }}
            onMoveEnd={(event, nextViewport) => {
              setViewport(nextViewport);
              pendingViewportRef.current = nextViewport;
              if (event || !suppressViewportDirtyRef.current) setDirty(true);
            }}
            onInit={(instance) => {
              flowRef.current = instance;
              setFlow(instance);
              suppressProgrammaticViewport();
              instance.setViewport(pendingViewportRef.current, { duration: 0 });
            }}
            defaultViewport={initialGraph.viewport}
            minZoom={0.2}
            maxZoom={2.25}
            selectionOnDrag={free && pointerMode === "select"}
            panOnDrag={free && pointerMode === "select" ? [1, 2] : [0, 1, 2]}
            multiSelectionKeyCode="Shift"
            nodesDraggable={!canvasReadOnly}
            nodesConnectable={free&&!canvasReadOnly}
            onConnect={(connection) => {
              if (!free || !connection.source || !connection.target || connection.source === connection.target) return;
              if (edgesRef.current.some(edge => edge.source === connection.source && edge.target === connection.target)) return;
              rememberForUndo();
              setEdges(current => [...current, { id: `edge:${Date.now()}:${connection.source}:${connection.target}`, source: connection.source, target: connection.target }]);
              setDirty(true);
            }}
            onEdgeDoubleClick={(event, edge) => {
              if (!free) return;
              event.stopPropagation();
              rememberForUndo();
              setEdges(current => current.filter(item => item.id !== edge.id));
              setDirty(true);
            }}
            edgesFocusable={false}
            deleteKeyCode={null}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1} color="rgba(177, 196, 213, .13)" />
            {!free && <Controls showInteractive={false} position="bottom-right" />}
            {showMinimap && <MiniMap position={free ? "bottom-left" : "bottom-right"} pannable zoomable nodeColor={(node) => node.id === selectedNodeId ? "#58d7c5" : "#455261"} maskColor="rgba(7, 11, 16, .68)" />}
            {stagePanelVisible && activeStageNode && (
              <ViewportPortal>
                <CanvasStagePanelHost
                  element={stagePanelElement}
                  anchor={resolveCanvasEditorAnchor(activeStageNode)}
                />
              </ViewportPortal>
            )}
          </ReactFlow>
            {activeGenerationNode && (
                <AssetGenerationPanel
                  node={activeGenerationNode}
                  anchor={resolveVisibleAssetEditorAnchor(activeGenerationNode, viewport, surfaceRef.current)}
                  project={scopedProject}
                  episodeId={activeEpisodeId}
                  onClose={() => setGenerationNode(null)}
                  onUploadAsset={onUploadAsset}
                  onPickAsset={onPickAsset || onOpenAssets}
                  onPrepareImageGeneration={onPrepareImageGeneration}
                  onLockAsset={onLockAsset}
                  onNotice={setNotice}
                />
            )}
        </div>

        <header className="mw-project-float nodrag nopan" aria-label={generic || free ? "当前创作项目" : "当前漫剧项目"}>
          <button type="button" onClick={onReturnToEntry} aria-label={ui('返回项目入口')}><WorkbenchIcon name="back" /></button>
          <span>
            <strong>{project.title || (generic || free ? "未命名项目" : "未命名漫剧")}</strong>
            <small>{ui('修订 {revision}',{revision:project.revision})}</small>
          </span>
          {project.scriptDocument && <button type="button" title="返回独立编剧工作台；草稿修改不会自动改变已交接画布" aria-label="返回剧本" onClick={() => window.dispatchEvent(new CustomEvent('open-script-workbench', { detail: { projectId: project.id } }))}>剧本</button>}
          {!generic && onProductionAction && <button type="button" aria-label={ui('镜头与成片')} title={ui('生成镜头视频与导出成片')} onClick={() => setVideoPanelOpen(true)}>{ui('成片')}</button>}
          {(project.episodes || []).length > 0 && (
            <select
              value={activeEpisodeId || project.episodes[0]?.id || ""}
              onChange={(event) => { setQuery(""); setStageFilter("all"); onSelectEpisode?.(event.target.value); }}
              aria-label={ui('选择分集')}
            >
              {(project.episodes || []).map((episode) => <option key={episode.id} value={episode.id}>{String(episode.index).padStart(2, "0")} · {episode.title || `第 ${episode.index} 集`}{episode.script?.approvedAt ? ' · '+ui('已审批') : ' · '+ui('待审批')}</option>)}
            </select>
          )}
          <button type="button" aria-label={ui('画布设置')} aria-expanded={toolPanel === "layout"} onClick={() => setToolPanel((value) => value === "layout" ? "" : "layout")}><WorkbenchIcon name="more" /></button>
        </header>

        {free&&!generic&&<nav aria-label={ui('编组与标注工具')} className="nodrag nopan" style={{position:'absolute',right:16,top:74,zIndex:30,display:'flex',gap:6,flexWrap:'wrap',maxWidth:'calc(100% - 90px)',padding:6,borderRadius:8,background:'var(--mw-panel,#222)'}}><button type="button" disabled={canvasReadOnly} onClick={()=>addMarkup('group')}>{ui('编组选中节点')}</button><button type="button" disabled={canvasReadOnly} onClick={()=>addMarkup('comment')}>{ui('添加评论')}</button><button type="button" disabled={canvasReadOnly} onClick={()=>addMarkup('overlay')}>{ui('添加覆盖层')}</button></nav>}
        {free && <nav className="mw-bottom-tools nodrag nopan" aria-label="画布视图工具">
          <button type="button" aria-label="选择工具" title="框选：拖动空白区域选择多个节点" data-tooltip="框选：拖动空白区域选择多个节点" aria-pressed={pointerMode === 'select'} onClick={()=>setPointerMode('select')}>↖</button>
          <button type="button" aria-label="平移工具" title="平移：拖动画布查看其他区域" data-tooltip="平移：拖动画布查看其他区域" aria-pressed={pointerMode === 'pan'} onClick={()=>setPointerMode('pan')}>✋</button>
          <span className="mw-bottom-divider"/>
          <button type="button" aria-label="缩小画布" title="缩小画布" data-tooltip="缩小画布" onClick={()=>flow?.zoomOut({duration:160})}>−</button>
          <button type="button" className="mw-zoom-value" aria-label="重置为100%" title="当前缩放比例，点击恢复100%" data-tooltip="当前缩放比例，点击恢复100%" onClick={()=>flow?.zoomTo(1,{duration:160})}>{Math.round(viewport.zoom*100)}%</button>
          <button type="button" aria-label="放大画布" title="放大画布" data-tooltip="放大画布" onClick={()=>flow?.zoomIn({duration:160})}>＋</button>
          <button type="button" aria-label="适应所有节点" title="居中显示所有节点，不改变节点位置" data-tooltip="居中显示所有节点，不改变节点位置" onClick={()=>flow?.fitView({padding:.18,duration:200})}>⛶</button>
          <button type="button" aria-label="切换小地图" title="显示或隐藏左下角小地图" data-tooltip="显示或隐藏左下角小地图" aria-pressed={showMinimap} onClick={()=>{setShowMinimap(v=>!v);setDirty(true);}}><WorkbenchIcon name="layout"/></button>
          <span className="mw-bottom-divider"/>
          <button type="button" aria-label="撤回上一步" title="撤销上一步操作（Ctrl / ⌘ + Z）" data-tooltip="撤销上一步操作（Ctrl / ⌘ + Z）" disabled={!historyAvailability.canUndo} onClick={()=>restoreCanvasHistory('undo')}><WorkbenchIcon name="undo"/></button>
          <button type="button" aria-label="重做上一步" title="重做上一步操作（Ctrl / ⌘ + Shift + Z）" data-tooltip="重做上一步操作（Ctrl / ⌘ + Shift + Z）" disabled={!historyAvailability.canRedo} onClick={()=>restoreCanvasHistory('redo')}><WorkbenchIcon name="redo"/></button>
        </nav>}
        <nav className="mw-floating-tools nodrag nopan" aria-label="自由画布工具">
          <button
            type="button"
            className="mw-create-trigger is-primary"
            aria-label="创建节点"
            title="创建节点"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setToolPanel("");
              setContextMenu({ kind: "canvas", x: free ? rect.right + 8 : rect.left - 282, y: rect.top, position: null });
            }}
          ><WorkbenchIcon name="plus" /></button>
          <button type="button" aria-label="撤回上一步" title="撤回上一步（Ctrl / ⌘ + Z）" disabled={!historyAvailability.canUndo} onClick={() => restoreCanvasHistory("undo")}><WorkbenchIcon name="undo" /></button>
          <button type="button" aria-label="重做上一步" title="重做上一步（Ctrl / ⌘ + Shift + Z）" disabled={!historyAvailability.canRedo} onClick={() => restoreCanvasHistory("redo")}><WorkbenchIcon name="redo" /></button>
          <span className="mw-floating-tool-divider" aria-hidden="true" />
          <button type="button" className={toolPanel === "search" ? "is-active" : ""} aria-label={ui('搜索节点')} title={ui('搜索节点')} onClick={() => setToolPanel((value) => value === "search" ? "" : "search")}><WorkbenchIcon name="search" /></button>
          {!free && <button type="button" className={toolPanel === "stages" ? "is-active" : ""} aria-label={generic ? "筛选节点类型" : "筛选生产阶段"} title={generic ? "节点类型" : "生产阶段"} onClick={() => setToolPanel((value) => value === "stages" ? "" : "stages")}><WorkbenchIcon name="stages" /></button>}
          <button type="button" className={toolPanel === "layout" ? "is-active" : ""} aria-label="布局和状态" title="布局和状态" onClick={() => setToolPanel((value) => value === "layout" ? "" : "layout")}><WorkbenchIcon name="layout" /></button>
        </nav>

        {toolPanel === "search" && (
          <section className="mw-floating-panel mw-search-panel nodrag nopan" aria-label={ui('搜索节点')}>
            <label className="mw-search">
              <span aria-hidden="true"><WorkbenchIcon name="search" /></span>
              <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索节点、资产或业务 ID" aria-label={ui('搜索节点')} />
              {query && <button type="button" onClick={() => setQuery("")} aria-label="清空搜索">×</button>}
            </label>
          </section>
        )}

        {!free && toolPanel === "stages" && (
          <section className="mw-floating-panel mw-stage-panel nodrag nopan" aria-label={generic ? "节点类型" : "01至08生产阶段"}>
            <button type="button" className={stageFilter === "all" ? "is-active" : ""} onClick={() => { setStageFilter("all"); setToolPanel(""); }}>{generic ? "全部类型" : "全部阶段"}</button>
            {(generic ? CREATE_NODE_TYPES.map(([id, glyph, label]) => [id, glyph, label]) : STAGES.slice(0, 8)).map(([id, number, name]) => (
              <button type="button" key={id} className={stageFilter === id ? "is-active" : ""} onClick={() => { setStageFilter(id); setToolPanel(""); }}>
                <span>{number}</span>{name}
              </button>
            ))}
          </section>
        )}

        {toolPanel === "layout" && (
          <section className="mw-floating-panel mw-layout-panel nodrag nopan" aria-label="布局和任务状态">
            <header>
              <strong>{free ? "画布布局" : "画布与任务"}</strong>
              <span className={`mw-save-state${dirty ? " is-dirty" : ""}`}>
                {generic && canvasAdapter?.saveState ? ({ saved: "画布已保存", saving: "保存中…", pending: "待保存", conflict: "版本冲突", error: "保存失败" })[canvasAdapter.saveState] || "待保存" : dirty ? "有未保存布局" : syncMode === "server" ? "布局已同步" : syncMode === "local" ? "仅本机备份" : syncMode === "conflict" ? "需要刷新" : "正在同步"}
              </span>
            </header>
            <div className="mw-layout-actions">
              <button type="button" title={free ? "按实际连接方向排列节点，可还原到整理前" : "自动排布"} onClick={autoLayout} disabled={saving || syncMode === "loading"}>自动排布</button>
              <button type="button" title={free ? "还原本次打开画布后，上一次自动排布前的位置" : "恢复默认布局"} onClick={resetLayout} disabled={saving || syncMode === "loading" || (free && beforeAutoLayout?.projectId !== project.id)}>{free ? "还原排布" : "恢复默认"}</button>
              <button type="button" onClick={() => setShowMinimap((value) => !value)}>{showMinimap ? "隐藏缩略图" : "显示缩略图"}</button>
              <button type="button" className="is-primary" onClick={saveLayout} disabled={saving || syncMode === "loading"}>{saving ? "处理中…" : "保存布局"}</button>
              {onDeleteProject && <button type="button" title="删除当前项目，已有素材保留" disabled={deletingProject || saving} onClick={async () => {
                if (deletingProject) return;
                setDeletingProject(true);
                try { await onDeleteProject(project); }
                catch (error) { setNotice(error.message || '删除失败，请重试'); }
                finally { setDeletingProject(false); }
              }}>{deletingProject ? '删除中…' : '删除项目'}</button>}
            </div>
            {!generic && !free && <dl className="mw-task-metrics">
              <div><dt>{ui('可进行')}</dt><dd>{metrics.available}</dd></div>
              <div><dt>待审批</dt><dd>{metrics.pendingApprovals}</dd></div>
              <div><dt>失败</dt><dd>{metrics.failures}</dd></div>
              <div><dt>{ui('费用估算')}</dt><dd>{metrics.estimateMoney.totals.map(item=>formatQuotedMoney(item.amount,item.currency,window.HmmI18n?.getLocale()||'zh-CN',ui)).concat(metrics.estimateMoney.unverified?[ui('金额或币种待核实')]:[]).join(' + ')||ui('待估算')}</dd></div>
            </dl>}
            <small className="mw-layout-notice">{notice}</small>
            {free && !generic && <>
              <div className="mw-layout-actions"><button type="button" style={{ gridColumn: "1 / -1" }} onClick={loadCanvasVersions} disabled={loadingVersions}>{loadingVersions ? "读取中…" : "版本历史"}</button></div>
              {canvasVersions?.projectId === project.id && <div className="mw-canvas-versions" aria-label="画布版本历史">
                {(dirty || saving || syncMode === "conflict") && <small>有本机改动或版本冲突时，请先核对内容再恢复。</small>}
                {canvasVersions.records.length === 0 && <small>保存画布后会保留历史版本。</small>}
                {canvasVersions.records.map(version => <div key={version.revision}>
                  <span>r{version.revision} · {({ save: "画布保存", patch: "节点编辑", restore: "版本恢复", reset: "布局重置", legacy: "升级前快照" })[version.operation] || "历史版本"} · {version.nodeCount} 个节点</span>
                  <button type="button" aria-label={`恢复画布版本 r${version.revision}`} disabled={dirty || saving || syncMode === "loading" || syncMode === "conflict" || !version.canRestore || version.revision === canvasViewRevision} onClick={() => restoreCanvasVersion(version.revision)}>恢复</button>
                </div>)}
              </div>}
            </>}
          </section>
        )}

      </main>

      {workflowNode && <WorkflowEditor key={workflowNode.id} node={workflowNode} readOnly={canvasReadOnly} onClose={()=>setWorkflowNodeId('')} onSave={values=>{if(canvasReadOnly)return;const current=workflowNode.data.workflow;updateWorkflow(workflowNode,{...values,state:current.state,completion:current.completion,pendingInput:current.pendingInput,outputAssetIds:current.outputAssetIds,result:current.result});setWorkflowNodeId('');}} onPick={()=>onPickAsset?.({purpose:'reference'}) || []} onAgent={values=>onOpenAgent?.({prompt:values.content,node:publicNodeSnapshot(workflowNode)})} onPrevis={values=>{if(canvasReadOnly)return;updateWorkflow(workflowNode,values);setPrevisNodeId(workflowNode.id);setWorkflowNodeId('');}} onRun={async values=>{
        if(canvasReadOnly)throw Object.assign(Error('只读'),{status:403});
        if (!onRunWorkflow) throw Error('工作流执行能力暂不可用');
        const state=verifiedWorkflowState(workflowNode.data.workflow,project).state,uncertain=state==='running'||state==='uncertain';
        if (uncertain&&values.action!=='check') throw Error('上次执行结果待核对，请先查看任务记录，避免重复生成');
        const groupIds=new Set(nodesRef.current.filter(n=>n.data.workflow?.instanceId===workflowNode.data.workflow.instanceId).map(n=>n.id)); const upstream=edgesRef.current.filter(e=>groupIds.has(e.target)&&!groupIds.has(e.source)).map(e=>nodesRef.current.find(n=>n.id===e.source)).filter(Boolean);
        const inheritedStyle=upstream.filter(n=>n.data.workflow?.key==='style').map(n=>n.data.workflow.style||n.data.workflow.content).join('；');
        const frozen=values.action==='check'?pendingWorkflowInput(workflowNode.data.workflow):null;
        const input={...values,...frozen,style:frozen?frozen.style:values.style||inheritedStyle,projectId:project.id};
        if(values.action!=='check')updateWorkflow(workflowNode,input,{state:'running',completion:null,pendingInput:JSON.stringify(workflowInput(input))});
        try { const result=completeWorkflowResult(input,await onRunWorkflow(input)); updateWorkflow(workflowNode,values.action==='check'?values:input,result);return {...result,style:values.action==='check'?values.style:input.style}; }
        catch(error){updateWorkflow(workflowNode,values,{state:values.action==='check'?'uncertain':error.status>=400&&error.status<500?'failed':'uncertain',pendingInput:JSON.stringify(workflowInput(input)),error:error.message});throw error;}
      }}/>}
      {previsNode && <PrevisEditor key={previsNode.id} value={previsNode.data.previsScene} onClose={()=>setPrevisNodeId('')} onSave={async ({scene,previewUrl})=>{if(canvasReadOnly)throw Error('只读');if(!onSavePrevis)throw Error('预演保存能力不可用');const input={...previsNode.data.workflow,projectId:project.id};const result=completeWorkflowResult(input,await onSavePrevis({scene,previewUrl,projectId:project.id,instanceId:input.instanceId,key:input.key}));updateWorkflow(previsNode,input,{scene,...result});setPrevisNodeId('');}}/>}
      {contextMenu?.kind === "canvas" && <CanvasContextMenu menu={contextMenu} onCreate={createDraftNode} />}
      {contextMenu?.kind === "node" && (
        <NodeContextMenu
          menu={contextMenu}
          generic={generic}
          edges={edges}
          onDuplicate={duplicateNode}
          onDelete={removeCanvasNode}
          onGenerate={openGeneration}
          onEditProduction={(node) => {
            dismissStagePanel();
            setTraceNode(null);
            setGenerationNode(null);
            setEditingNoteNode(null);
            setProductionNode(node);
            setContextMenu(null);
          }}
          onEdit={(node) => {
            if (generic) { rememberForUndo(); setContextMenu(null); adapterRef.current.onEdit?.(node); return; }
            dismissStagePanel();
            setTraceNode(null);
            setGenerationNode(null);
            setProductionNode(null);
            setEditingNoteNode(node);
            setContextMenu(null);
          }}
          onTrace={(node) => {
            dismissStagePanel();
            setGenerationNode(null);
            setProductionNode(null);
            setEditingNoteNode(null);
            setTraceNode(node);
            setContextMenu(null);
          }}
          onAction={dispatchNodeAction}
        />
      )}
      {notice && <div className="mw-action-feedback" role="status">{notice}</div>}
      {traceNode && <TraceDialog node={traceNode} edges={edges} nodes={nodes} onClose={() => setTraceNode(null)} />}
      {markupEditor&&<MarkupEditor key={markupEditor.id} node={nodes.find(n=>n.id===markupEditor.id)||markupEditor} readOnly={canvasReadOnly||markupEditor.type==='comment'&&Boolean(markupEditor.data.markup.author)&&markupEditor.data.markup.author!==canvasActor} onApply={applyMarkup} onRemove={()=>{if(nodesRef.current.some(n=>n.id===markupEditor.id))removeCanvasNode(markupEditor);setMarkupEditor(null);}} onClose={()=>setMarkupEditor(null)}/>}
      {videoPanelOpen && <VideoProductionPanel key={`${project.id}/${activeEpisodeId}`} project={project} episodeId={activeEpisodeId} onAction={onProductionAction} onClose={() => setVideoPanelOpen(false)} />}
      {productionNode && (
        <ProductionPromptDialog
          node={productionNode}
          project={scopedProject}
          episodeId={activeEpisodeId}
          onClose={() => setProductionNode(null)}
          onPrepareImageGeneration={onPrepareImageGeneration}
          onUploadAsset={onUploadAsset}
          onPickAsset={onPickAsset}
          onSaveShot={onSaveShot}
          onLockStaticFrame={onLockStaticFrame}
          onEstimateDynamic={onEstimateDynamic}
          onNotice={setNotice}
        />
      )}
      {editingNoteNode && <NoteEditDialog node={editingNoteNode} onClose={() => setEditingNoteNode(null)} onSave={saveNoteDraft} />}
    </section>
  );
}

function CanvasContextMenu({ menu, onCreate }) {
  return (
    <div className="mw-context-menu mw-create-menu" style={{ left: menu.x, top: menu.y }} role="menu" aria-label="创建节点">
      <small>{menu.position ? "在此处创建节点" : "创建节点"}</small>
      {CREATE_NODE_TYPES.map(([type, glyph, label, description], index) => (
        <React.Fragment key={type}>
          {index === 3 && <hr />}
          <button type="button" role="menuitem" onClick={() => onCreate(type, menu.position)}><i>{glyph}</i><span><strong>{label}</strong><small>{description}</small></span></button>
        </React.Fragment>
      ))}
    </div>
  );
}

function NodeContextMenu({ menu, edges, generic = false, onDuplicate, onDelete, onGenerate, onEdit, onEditProduction, onTrace, onAction }) {
  const node = menu.node;
  const previewUrl = node.data?.presentation?.previewUrl || "";
  const asset = isAssetNode(node);
  const incoming = edges.filter((edge) => edge.target === node.id).length;
  const outgoing = edges.filter((edge) => edge.source === node.id).length;
  return (
    <div className="mw-context-menu mw-node-menu" style={{ left: menu.x, top: menu.y }} role="menu" aria-label={`${node.data?.label || "节点"}操作`}>
      <small>{asset ? `${assetKindLabel(node.data?.presentation?.assetKind || typeToAssetKind(node.type))}节点` : TYPE_LABELS[node.type] || "节点"}</small>
      <button type="button" onClick={() => onDuplicate(node)}><span>复制节点</span><kbd>Ctrl+C</kbd></button>
      {previewUrl && <button type="button" onClick={() => onAction("复制图片", node)}><span>复制图片</span></button>}
      <button type="button" onClick={() => onDuplicate(node)}><span>创建副本</span></button>
      {generic ? <button type="button" onClick={() => onEdit(node)}><span>编辑节点</span></button> : node.type === "text" && node.data?.userCreated && <button type="button" onClick={() => onEdit(node)}><span>编辑导演便签</span></button>}
      {generic && ["image", "video", "character", "scene", "prop"].includes(node.type) && <button type="button" onClick={() => onGenerate(node)}><span>打开生成参数</span><i>›</i></button>}
      {["shot", "roughcut", "dynamic", "candidate"].includes(node.type) && <button type="button" onClick={() => onEditProduction(node)}><span>打开提示词与候选</span><i>›</i></button>}
      <hr />
      <button type="button" onClick={() => onTrace(node)}><span>节点检查与追溯</span><i>›</i></button>
      <button type="button" onClick={() => onTrace(node)}><span>本节点引用了谁</span><b>{incoming}</b><i>›</i></button>
      <button type="button" onClick={() => onTrace(node)}><span>谁引用了本节点</span><b>{outgoing}</b><i>›</i></button>
      {!generic && asset && <hr />}
      {!generic && asset && <button type="button" onClick={() => onGenerate(node)}><span>{previewUrl ? "修改或继续生图" : "建立资产母版"}</span><i>›</i></button>}
      {!generic && asset && previewUrl && <button type="button" onClick={() => onAction("替换为资产主图", node)}><span>替换为资产主图</span><i>›</i></button>}
      {!generic && asset && previewUrl && <button type="button" onClick={() => onAction("添加到资产素材集", node)}><span>添加到资产素材集</span><i>›</i></button>}
      {!generic && asset && previewUrl && <button type="button" onClick={() => onAction("应用到场景", node)}><span>应用到场景</span><i>›</i></button>}
      <hr />
      <button type="button" className="is-danger" onClick={() => onDelete(node)}><span>{generic ? "删除节点" : node.data?.userCreated ? "删除草稿节点" : "从画布移除"}</span><kbd>Delete</kbd></button>
      <button type="button" onClick={() => onAction("添加到项目对话", node)}><span>添加到项目对话</span></button>
    </div>
  );
}

function TraceDialog({ node, nodes, edges, onClose }) {
  const incoming = edges.filter((edge) => edge.target === node.id);
  const outgoing = edges.filter((edge) => edge.source === node.id);
  const nodeById = new Map(nodes.map((item) => [item.id, item]));
  const ref = node.data?.entityRef;
  return (
    <div className="mw-dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="mw-trace-dialog" role="dialog" aria-modal="true" aria-label="节点版本与追溯">
        <header><div><small>版本与追溯</small><strong>{node.data?.label || "未命名节点"}</strong></div><button type="button" onClick={onClose}>×</button></header>
        <dl>
          <div><dt>业务类型</dt><dd>{ref?.entityType || node.type}</dd></div>
          <div><dt>业务 ID</dt><dd>{ref?.entityId || node.id}</dd></div>
          <div><dt>修订</dt><dd>{ref?.revision || node.data?.draftRevision || "—"}</dd></div>
          <div><dt>生产阶段</dt><dd>{stageName(node.data?.stageId)}</dd></div>
        </dl>
        <div className="mw-trace-columns">
          <section><strong>本节点引用了谁</strong>{incoming.length ? incoming.map((edge) => <p key={edge.id}>{nodeById.get(edge.source)?.data?.label || edge.source}<small>{edge.data?.relation || "上游"}</small></p>) : <em>没有可显示的上游引用</em>}</section>
          <section><strong>谁引用了本节点</strong>{outgoing.length ? outgoing.map((edge) => <p key={edge.id}>{nodeById.get(edge.target)?.data?.label || edge.target}<small>{edge.data?.relation || "下游"}</small></p>) : <em>没有可显示的下游引用</em>}</section>
        </div>
        <footer>这里只读取业务引用，不会静默修改正史、版本或连续性账本。</footer>
      </section>
    </div>
  );
}

function ProductionPromptDialog({ node, project, episodeId, onClose, onPrepareImageGeneration, onUploadAsset, onPickAsset, onSaveShot, onLockStaticFrame, onEstimateDynamic, onNotice }) {
  const readOnly = project.workspace?.canWrite === false;
  const episode = (project.episodes || []).find((item) => item.id === episodeId) || project.episodes?.[0] || null;
  const nodeRefId = String(node.data?.entityRef?.entityId || "");
  const selectedDynamicCandidate = node.type === "candidate" ? findCandidate(project, nodeRefId) : null;
  const shotId = String(selectedDynamicCandidate?.shotId || nodeRefId);
  const shot = episode?.shots?.find((item) => String(item.id) === shotId) || null;
  const [identityReviewed, setIdentityReviewed] = useState(false);
  const [reviewLimit, setReviewLimit] = useState(20);
  const identityReviews = (episode?.staticIdentityReviews || []).filter(review => review.shotId === shotId).slice().reverse();
  useEffect(() => setIdentityReviewed(false), [shot?.subjectIdentity?.sha256]);
  const mode = node.type === "shot" ? "director" : (node.type === "roughcut" ? "static" : "dynamic");
  const [purpose, setPurpose] = useState(shot?.purpose || "");
  const [assetIds, setAssetIds] = useState(shot?.assetIds || []);
  const [feedback, setFeedback] = useState("");
  const [imagePrompt, setImagePrompt] = useState(shot?.imagePrompt || shot?.storyboardPrompt || buildShotImagePrompt(shot, episode, project));
  const [motionPrompt, setMotionPrompt] = useState(shot?.motionPrompt || shot?.videoPrompt || buildShotMotionPrompt(shot, episode, project));
  const [model, setModel] = useState("gpt-image-2");
  const [ratio, setRatio] = useState("16:9");
  const [resolution, setResolution] = useState("1K");
  const [count, setCount] = useState(1);
  const [optimizePrompt, setOptimizePrompt] = useState(true);
  const initialStaticCandidates = dedupeReferences([
    ...(shot?.staticCandidates || []),
    ...(shot?.staticFrame ? [{ ...shot.staticFrame, locked: true }] : [])
  ]);
  const [staticCandidates, setStaticCandidates] = useState(initialStaticCandidates);
  const [selectedStaticId, setSelectedStaticId] = useState(shot?.staticFrame?.id || initialStaticCandidates[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const locked = busy || readOnly;
  const selectedStatic = staticCandidates.find((item) => item.id === selectedStaticId) || null;
  const dynamicCandidates = (episode?.dynamic?.candidates || []).filter((candidate) => String(candidate.shotId || "") === shotId);
  const estimate = (episode?.dynamic?.estimates || []).at(-1) || null;
  const estimateItem = estimate?.items?.find((item) => String(item.shotId || "") === shotId) || null;
  const staticReady = Boolean(shot?.staticApprovedAt && shot?.staticFrame && !shot?.invalidatedAt);

  const saveShot = async () => {
    if (!shot || typeof onSaveShot !== "function") return;
    setBusy(true);
    try {
      await onSaveShot({
        episodeId,
        shotId,
        patch: {
          purpose,
          assetIds,
          imagePrompt,
          storyboardPrompt: imagePrompt,
          motionPrompt,
          videoPrompt: motionPrompt
        }
      });
      onNotice?.("镜头目的与静态、动态提示词已保存");
    } catch (error) {
      onNotice?.(`镜头提示词尚未保存：${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const generateStatic = async () => {
    if (!shot || typeof onPrepareImageGeneration !== "function") {
      onNotice?.("主站静态分镜生图能力暂不可用");
      return;
    }
    setBusy(true);
    try {
      const result = await onPrepareImageGeneration({
        episodeId,
        shotId,
        kind: "scene",
        name: `镜头 ${String(shot.number).padStart(3, "0")} 静态分镜`,
        node: publicNodeSnapshot(node),
        prompt: imagePrompt,
        model,
        style: "跟随项目美术DNA",
        ratio,
        resolution,
        count,
        optimizePrompt,
        references: normalizeReferences((episode.assets || []).filter((asset) => (shot.assetIds || []).includes(asset.id)))
      });
      const assets = Array.isArray(result) ? result : result?.assets;
      const generation = Array.isArray(result) ? { model, ratio, resolution, count, optimizePrompt } : result?.generation;
      const next = normalizeReferences(assets).map((asset) => ({ ...asset, generation }));
      if (!next.length) throw new Error("生成结束但没有取得静态候选");
      setStaticCandidates((current) => dedupeReferences([...current, ...next]));
      setSelectedStaticId(next[0].id);
      onNotice?.(`已生成 ${next.length} 张静态候选；人工确认后才会通过静态门`);
    } catch (error) {
      onNotice?.(`静态分镜生成尚未完成：${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const confirmStatic = async () => {
    if (!selectedStatic || typeof onLockStaticFrame !== "function") return;
    setBusy(true);
    try {
      await onLockStaticFrame({
        episodeId,
        shotId,
        prompt: imagePrompt,
        candidate: selectedStatic,
        identityReviewSha256: identityReviewed ? shot?.subjectIdentity?.sha256 : undefined,
        candidates: staticCandidates,
        generation: selectedStatic.generation || { source: "asset-library", assetId: selectedStatic.id }
      });
      onNotice?.("当前图片已人工确认为本镜头静态分镜");
    } catch (error) {
      onNotice?.(`静态分镜尚未确认：${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const pickStatic = async (handler) => {
    if (typeof handler !== "function") return;
    setBusy(true);setFeedback("");
    try {
      const assets = normalizeReferences(await handler({episodeId,kind:"scene",purpose:"static-frame",node:publicNodeSnapshot(node)}));
      if(assets.length){setStaticCandidates(current=>dedupeReferences([...current,...assets]));setSelectedStaticId(assets[0].id);}
    } catch(error) {setFeedback(error.message);} finally {setBusy(false);}
  };

  const estimateDynamic = async () => {
    if (!staticReady) {
      onNotice?.("静态分镜未人工确认，动态费用门保持锁定");
      return;
    }
    if (typeof onEstimateDynamic !== "function") return;
    setBusy(true);
    try {
      await onEstimateDynamic({ episodeId, shotId: shot.id, model: estimate?.model || undefined });
      onNotice?.("动态镜头费用估算已刷新；付费提交仍需单独人工授权");
    } catch (error) {
      onNotice?.(`费用估算尚未完成：${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mw-dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="mw-production-dialog" role="dialog" aria-modal="true" aria-label={`${TYPE_LABELS[node.type] || "镜头"}提示词与候选`}>
        <header><div><small>{mode === "director" ? "05 导演与分镜" : mode === "static" ? "06 静态分镜" : "07 动态镜头"}</small><strong>{node.data?.label || `镜头 ${shot?.number || "—"}`}</strong></div><button type="button" onClick={onClose}>×</button></header>
        {!shot && <div className="mw-production-empty">当前节点没有可编辑的逐镜记录；可查看节点追溯或返回分镜阶段补充镜头。</div>}
        {readOnly && <p className="mw-production-warning" role="status">{ui("只读")}</p>}
        {shot && <>
          <dl className="mw-shot-facts">
            <div><dt>景别</dt><dd>{shot.framing || "待补充"}</dd></div>
            <div><dt>机位 / 运镜</dt><dd>{shot.camera || "待补充"}</dd></div>
            <div><dt>时长</dt><dd>{shot.durationSeconds || 0} 秒</dd></div>
            <div><dt>参考资产</dt><dd>{(shot.assetIds || []).length} 个</dd></div>
          </dl>
          {mode === "director" && <>
            <fieldset className="mw-shot-assets" disabled={locked}><legend>本镜头引用的母版</legend>{(episode.assets || []).map(asset=><label key={asset.id}><input type="checkbox" checked={assetIds.includes(asset.id)} onChange={event=>setAssetIds(current=>event.target.checked?[...current,asset.id]:current.filter(id=>id!==asset.id))}/>{asset.name}</label>)}</fieldset>
            <label className="mw-production-field"><span>镜头目的</span><textarea aria-label="镜头目的" readOnly={locked} value={purpose} onChange={(event) => setPurpose(event.target.value)} /></label>
            <label className="mw-production-field"><span>静态画面提示词</span><textarea aria-label="静态画面提示词" readOnly={locked} value={imagePrompt} onChange={(event) => setImagePrompt(event.target.value)} /></label>
            <label className="mw-production-field"><span>动态镜头提示词</span><textarea aria-label="动态镜头提示词" readOnly={locked} value={motionPrompt} onChange={(event) => setMotionPrompt(event.target.value)} /></label>
          </>}
          {mode === "static" && <>
            <div className="mw-static-sources"><button type="button" disabled={locked} onClick={()=>pickStatic(onUploadAsset)}>上传静态候选</button><button type="button" disabled={locked} onClick={()=>pickStatic(onPickAsset)}>从资产库选择静态候选</button></div>
            {feedback && <p role="alert">{feedback}</p>}
            {shot.invalidatedAt && <div className="mw-production-warning">引用资产版本已经变化，请先回到 05 更新本镜头后再生成。</div>}
            <label className="mw-production-field"><span>静态构图提示词</span><textarea aria-label="静态构图提示词" readOnly={locked} value={imagePrompt} onChange={(event) => setImagePrompt(event.target.value)} /></label>
            <div className="mw-generation-controls mw-production-controls">
              <label><span>模型</span><select aria-label="模型" disabled={locked} value={model} onChange={(event) => setModel(event.target.value)}>{IMAGE_MODELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label><span>比例</span><select aria-label="比例" disabled={locked} value={ratio} onChange={(event) => setRatio(event.target.value)}>{IMAGE_RATIOS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label><span>分辨率</span><select aria-label="分辨率" disabled={locked} value={resolution} onChange={(event) => setResolution(event.target.value)}>{IMAGE_RESOLUTIONS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <label><span>数量</span><select aria-label="数量" disabled={locked} value={count} onChange={(event) => setCount(Number(event.target.value))}>{IMAGE_COUNTS.map((value) => <option key={value} value={value}>{value} 张</option>)}</select></label>
              <label className="mw-optimize-toggle"><input type="checkbox" aria-label="优化提示词" disabled={locked} checked={optimizePrompt} onChange={(event) => setOptimizePrompt(event.target.checked)} /><span>优化提示词</span></label>
            </div>
            {staticCandidates.length > 0 && <div className="mw-candidate-grid" aria-label="静态分镜候选">{staticCandidates.map((candidate) => <button type="button" key={candidate.id} className={candidate.id === selectedStaticId ? "is-selected" : ""} onClick={() => {setSelectedStaticId(candidate.id);setIdentityReviewed(false);}}><img src={candidate.previewUrl || candidate.thumbnailUrl || candidate.referenceUrl} alt={candidate.name || "静态候选"} /><span>{candidate.id === shot.staticFrame?.id ? "当前静态分镜" : "候选关键帧"}</span></button>)}</div>}
            {shot?.subjectIdentity && <fieldset className="mw-shot-assets" disabled={locked}><legend>主体一致性人工核对</legend>{shot.subjectIdentity.subjects.map(subject=><p key={subject.id}>{subject.name}：保留 {subject.constraints.preserve}；允许 {subject.constraints.allow || "镜头要求的动作、视角、光照"}。原版 {subject.sha256.slice(0,12)}。</p>)}<label><input type="checkbox" checked={identityReviewed} onChange={event=>setIdentityReviewed(event.target.checked)}/>我已核对当前候选符合这些母版身份和特征</label></fieldset>}
            {identityReviews.length > 0 && <details className="mw-shot-assets" style={{display:"block",overflowWrap:"anywhere"}}><summary>主体核对记录（{identityReviews.length}）</summary>{identityReviews.slice(0,reviewLimit).map(review=><article key={review.id} style={{padding:"12px 0",borderBottom:"1px solid var(--mw-line)"}}><p>{review.actor} · {new Date(review.reviewedAt).toLocaleString()} · 原图 {review.frameSha256.slice(0,12)}</p>{review.subjectSnapshot.subjects.map(subject=><p key={subject.id}>{subject.name}：保留 {subject.constraints.preserve}；允许 {subject.constraints.allow || "镜头要求的变化"}。</p>)}<a href={`/api/asset-library/media?id=${encodeURIComponent(review.frameAssetId)}&assetVersionId=${encodeURIComponent(review.frameVersionId)}&variant=original`} target="_blank" rel="noopener">查看当时静态原图</a></article>)}{identityReviews.length>reviewLimit&&<button type="button" onClick={()=>setReviewLimit(limit=>limit+20)}>查看更早核对记录</button>}</details>}
          </>}
          {mode === "dynamic" && <>
            {!staticReady && <div className="mw-production-warning">静态分镜未人工确认，动态镜头保持锁定。</div>}
            <label className="mw-production-field"><span>动态提示词（动作、运镜、灯光、声音）</span><textarea aria-label="动态提示词（动作、运镜、灯光、声音）" readOnly={locked} value={motionPrompt} onChange={(event) => setMotionPrompt(event.target.value)} /></label>
            <div className="mw-dynamic-summary">
              <div><span>供应模型</span><strong>{estimate?.model || "待匹配"}</strong></div>
              <div><span>{ui('本镜费用')}</span><strong>{estimateItem ? formatQuotedMoney(estimateItem.estimatedCost,estimateItem.currency||estimate?.currency,window.HmmI18n?.getLocale()||'zh-CN',ui) : ui('待估算')}</strong></div>
              <div><span>候选</span><strong>{dynamicCandidates.length} 个</strong></div>
              <div><span>最终镜头</span><strong>{dynamicCandidates.some((candidate) => candidate.selected) ? "已人工确定" : "待人工确定"}</strong></div>
            </div>
            {dynamicCandidates.length > 0 && <div className="mw-dynamic-candidates">{dynamicCandidates.map((candidate) => <article key={candidate.id}><strong>{candidate.id}</strong><span>{candidate.provider || "待匹配"} · {candidate.status || "pending"}</span><em>{candidate.selected ? "最终镜头" : "候选"}</em></article>)}</div>}
          </>}
        </>}
        <footer>
          <small>{mode === "static" ? "候选图片不会自动通过静态门。" : mode === "dynamic" ? "费用未授权时不会提交付费视频任务。" : "保存只更新当前镜头，不会修改正史。"}</small>
          <div>
            {shot && mode === "director" && <button type="button" disabled={locked} onClick={saveShot}>保存镜头提示词</button>}
            {shot && mode === "static" && <><button type="button" disabled={locked || Boolean(shot.invalidatedAt)} onClick={generateStatic}>{busy ? "处理中…" : "生成静态候选"}</button><button type="button" className="is-secondary" disabled={locked || !selectedStatic || Boolean(shot.invalidatedAt) || Boolean(shot.subjectIdentity && !identityReviewed)} onClick={confirmStatic}>确认为静态分镜</button></>}
            {shot && mode === "dynamic" && <><button type="button" disabled={locked} onClick={saveShot}>保存动态提示词</button><button type="button" className="is-secondary" disabled={locked || !staticReady} onClick={estimateDynamic}>计算费用</button></>}
          </div>
        </footer>
      </section>
    </div>
  );
}

function NoteEditDialog({ node, onClose, onSave }) {
  const [label, setLabel] = useState(node.data?.label || "导演便签");
  const [summary, setSummary] = useState(node.data?.presentation?.summary || "");
  return (
    <div className="mw-dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="mw-note-dialog" role="dialog" aria-modal="true" aria-label="编辑导演便签">
        <header><div><small>画布便签</small><strong>编辑导演便签</strong></div><button type="button" onClick={onClose}>×</button></header>
        <label><span>标题</span><input value={label} onChange={(event) => setLabel(event.target.value)} /></label>
        <label><span>内容</span><textarea value={summary} onChange={(event) => setSummary(event.target.value)} autoFocus /></label>
        <footer><small>便签保存到当前项目，业务正史保持原样。</small><button type="button" onClick={() => onSave(node, { label, summary })}>保存便签</button></footer>
      </section>
    </div>
  );
}

function CanvasStagePanelHost({ element, anchor }) {
  const hostRef = useRef(null);

  useEffect(() => {
    const stageHost = hostRef.current;
    if (!stageHost || !element) return undefined;
    stageHost.replaceChildren(element);
    return () => {
      if (element.parentNode === stageHost) element.remove();
    };
  }, [element]);

  return (
    <div
      ref={hostRef}
      className="mw-stage-editor-host nodrag nopan nowheel"
      style={{ left: anchor.left, top: anchor.top, width: anchor.width }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  );
}

function AssetGenerationPanel({ node, anchor, project, episodeId, onClose, onUploadAsset, onPickAsset, onPrepareImageGeneration, onLockAsset, onNotice }) {
  const kind = node.data?.presentation?.assetKind || typeToAssetKind(node.type) || "character";
  const originals = normalizeReferences(node.data?.presentation?.assetReference).map((item) => ({ ...item, locked: true }));
  const initialCandidates = [...originals,...(project.imageTransforms||[]).filter(record=>record.status==='succeeded'&&originals.some(item=>item.id===record.source?.assetId)).map(record=>({...record.output,id:record.output.assetId,name:(originals[0]?.name||'图片')+' · 编辑',referenceUrl:record.output.url,previewUrl:record.output.url,locked:false}))];
  const [prompt, setPrompt] = useState(node.data?.presentation?.prompt || buildAssetPrompt(kind, node.data?.label, project));
  const [model, setModel] = useState("gpt-image-2");
  const [style, setStyle] = useState("跟随项目美术DNA");
  const [ratio, setRatio] = useState(defaultRatio(kind));
  const [resolution, setResolution] = useState("1K");
  const [count, setCount] = useState(1);
  const [optimizePrompt, setOptimizePrompt] = useState(true);
  const [references, setReferences] = useState([]);
  const [candidates, setCandidates] = useState(initialCandidates);
  const [selectedCandidateId, setSelectedCandidateId] = useState(initialCandidates[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const [locking, setLocking] = useState(false);
  const [transform, setTransform] = useState(null);
  const [maskEditor,setMaskEditor]=useState(false);
  const [upscaleEditor,setUpscaleEditor]=useState(false);
  const [elementViewsEditor,setElementViewsEditor]=useState(false);
  const [extensionNotice,setExtensionNotice]=useState('');
  const transformAttempt = useRef(null);
  const readOnly = project.workspace?.canWrite === false;
  const [preserve, setPreserve] = useState(initialCandidates[0]?.identityLock?.constraints?.preserve || ({character:"面部身份、发型、体型、服装结构与主色",scene:"空间结构、方位、时代与关键陈设",prop:"几何结构、材质、尺寸比例与主色"})[kind] || "主体身份、结构与主色");
  const [allow, setAllow] = useState(initialCandidates[0]?.identityLock?.constraints?.allow || "镜头要求的动作、视角、构图与光照");
  const selectedCandidate = candidates.find((item) => item.id === selectedCandidateId) || null;
  const controlsLocked=readOnly||busy||locking||Boolean(transform?.pending)||maskEditor||upscaleEditor||elementViewsEditor;

  const useReference = useCallback(async (handler, source) => {
    if (typeof handler !== "function") {
      dispatchWorkbenchEvent(source === "upload" ? "mandrama:asset-upload-request" : "mandrama:asset-picker-request", {
        projectId: project.id,
        episodeId,
        kind,
        node: publicNodeSnapshot(node),
        purpose: "reference"
      });
      onNotice?.(`已请求主站打开${source === "upload" ? "电脑文件选择" : "绘猫猫资产库"}`);
      return;
    }
    try {
      const result = await handler({ kind, episodeId, node: publicNodeSnapshot(node), purpose: "reference" });
      const nextReferences = normalizeReferences(result);
      if (nextReferences.length) setReferences((current) => dedupeReferences([...current, ...nextReferences]));
    } catch (error) {
      onNotice?.(`${source === "upload" ? "上传" : "资产库"}没有完成：${error.message}`);
    }
  }, [episodeId, kind, node, onNotice, project.id]);

  const requestSnapshot = useCallback(() => ({
    kind,
    episodeId,
    name: node.data?.label || `未命名${assetKindLabel(kind)}`,
    node: publicNodeSnapshot(node),
    prompt: prompt.trim(),
    model,
    style,
    ratio,
    resolution,
    count,
    optimizePrompt,
    references,
    identityConstraints: { preserve, allow }
  }), [allow, count, episodeId, kind, model, node, optimizePrompt, preserve, prompt, ratio, references, resolution, style]);

  const prepare = useCallback(async () => {
    const request = requestSnapshot();
    if (!request.prompt) {
      onNotice?.("请先补充资产母版描述");
      return;
    }
    if (typeof onPrepareImageGeneration !== "function") {
      dispatchWorkbenchEvent("mandrama:prepare-image-generation", { projectId: project.id, ...request });
      onNotice?.("已把参数交给主站；等待真实生成结果");
      return;
    }
    setBusy(true);
    try {
      const result = await onPrepareImageGeneration(request);
      const resultAssets = Array.isArray(result) ? result : result?.assets;
      const effectiveGeneration = Array.isArray(result) ? request : { ...request, ...(result?.generation || {}) };
      const nextCandidates = normalizeReferences(resultAssets).map((item) => ({
        ...item,
        locked: false,
        generation: effectiveGeneration
      }));
      if (!nextCandidates.length) throw new Error("生成结束但没有取得候选图片");
      setCandidates((current) => dedupeReferences([...current, ...nextCandidates]));
      setSelectedCandidateId(nextCandidates[0].id);
      onNotice?.(`已生成 ${nextCandidates.length} 张候选；请选择后再人工锁定母版`);
    } catch (error) {
      onNotice?.(`生图请求尚未完成：${error.message}`);
    } finally {
      setBusy(false);
    }
  }, [onNotice, onPrepareImageGeneration, project.id, requestSnapshot]);

  const lockCandidate = useCallback(async () => {
    if (!selectedCandidate || readOnly || locking || busy) return;
    if (typeof onLockAsset !== "function") {
      onNotice?.("主站资产锁定能力暂不可用");
      return;
    }
    setLocking(true);
    try {
      await onLockAsset({ ...requestSnapshot(), ...(selectedCandidate.generation || {}), assets: [selectedCandidate], purpose: "master" });
      onNotice?.("主体身份锁已保存，原图版本与约束已固定；受影响镜头需重新人工确认");
      onClose();
    } catch (error) {
      onNotice?.(`资产母版尚未锁定：${error.message}`);
    } finally {
      setLocking(false);
    }
  }, [onClose, onLockAsset, onNotice, requestSnapshot, selectedCandidate]);

  const applyExtension = (action) => {
    if (!selectedCandidate) return;
    if (action === '图层分离') {
      setExtensionNotice('当前项目的图层分离尚未接通，暂时无法执行。');
      return;
    }
    setExtensionNotice('');
    if (action === '超分') {
      setUpscaleEditor(true);
      return;
    }
    if(action==='局部编辑'){if(model!=='gpt-image-2'){onNotice?.('当前所选模型未接通透明PNG遮罩编辑，请自行选择支持的模型。');return;}setMaskEditor(true);return;}
    if (['裁剪','旋转'].includes(action)) { void openImageTransform(action); return; }
    setReferences((current) => dedupeReferences([...current, selectedCandidate]));
    setPrompt(buildAssetExtensionPrompt(kind, node.data?.label, action, project));
    onNotice?.(`已切换“${action}”提示词；确认参数后再生成新候选`);
  };

  function pendingTransformKey(){return 'hmm-image-transform:v1:'+encodeURIComponent(project.id)+':'+encodeURIComponent(selectedCandidate?.id||'');}
  async function openImageTransform(action){
    if(!selectedCandidate||readOnly||busy||locking)return;
    setBusy(true);
    try{
      let pending;
      try{pending=JSON.parse(sessionStorage.getItem(pendingTransformKey())||'null');}catch{}
      if(pending?.operationId){transformAttempt.current=pending;setTransform({pending:true});await readImageTransform();return;}
      const value=await apiJson(`/api/mandrama/projects/${encodeURIComponent(project.id)}/image-transforms/preview`,{method:'POST',body:{assetId:selectedCandidate.id}});
      setTransform({source:value.source,expectedRevision:value.revision,x:0,y:0,width:value.source.width,height:value.source.height,rotation:action==='旋转'?90:0});
    }catch(error){onNotice?.('图片编辑未开始：'+error.message);}finally{setBusy(false);}
  }
  function acceptTransform(value){
    if(value.status==='succeeded'&&value.output){
      const asset={...value.output,id:value.output.assetId,name:(selectedCandidate?.name||'图片')+' · 编辑',referenceUrl:value.output.url,previewUrl:value.output.url,locked:false};
      setCandidates(current=>dedupeReferences([...current,asset]));setSelectedCandidateId(asset.id);
      try{sessionStorage.removeItem(pendingTransformKey());}catch{}
      transformAttempt.current=null;setTransform(null);
      onNotice?.(`图片编辑完成：${value.output.width} × ${value.output.height}，原图保留；可预览并选择新候选`);
    }else{
      setTransform(current=>({...current,pending:true,status:value.status,error:value.status==='failed'?'本次编辑失败，原图保留。可关闭此记录后重新设置；不会重投原操作。':'编辑结果尚未完成，只查询原操作。'}));
    }
  }
  async function readImageTransform(){
    const attempt=transformAttempt.current;if(!attempt)return;
    try{acceptTransform(await apiJson(`/api/mandrama/projects/${encodeURIComponent(project.id)}/image-transforms/status?operationId=${encodeURIComponent(attempt.operationId)}`));}
    catch(error){setTransform(current=>({...current,pending:true,error:'原操作尚未核对：'+error.message+'；不会重新提交。'}));}
  }
  async function applyImageTransform(){
    if(!transform?.source||transform.pending||busy||transformAttempt.current)return;
    const body={operationId:'image-transform-'+crypto.randomUUID(),expectedRevision:transform.expectedRevision,source:{assetId:transform.source.assetId,assetVersionId:transform.source.assetVersionId,sha256:transform.source.sha256},crop:{x:Number(transform.x),y:Number(transform.y),width:Number(transform.width),height:Number(transform.height)},rotation:Number(transform.rotation)};
    const {crop}=body;
    if(!Object.values(crop).every(Number.isSafeInteger)||crop.x<0||crop.y<0||crop.width<1||crop.height<1||crop.x+crop.width>transform.source.width||crop.y+crop.height>transform.source.height||(body.rotation===0&&crop.x===0&&crop.y===0&&crop.width===transform.source.width&&crop.height===transform.source.height)){
      onNotice?.('请设置原图范围内的整数裁剪区域，或选择旋转角度。');return;
    }
    const pending={operationId:body.operationId};
    try{sessionStorage.setItem(pendingTransformKey(),JSON.stringify(pending));}catch{onNotice?.('无法保存本机恢复标记，图片编辑未提交。');return;}
    transformAttempt.current=pending;setBusy(true);setTransform(current=>({...current,pending:true}));
    try{acceptTransform(await apiJson(`/api/mandrama/projects/${encodeURIComponent(project.id)}/image-transforms/apply`,{method:'POST',body}));}
    catch(error){setTransform(current=>({...current,pending:true,error:'结果尚未确认：'+error.message+'；只查询原操作，不会重投。'}));}
    finally{setBusy(false);}
  }

  return (
      <section
        className="mw-generation-panel nodrag nopan"
        role="region"
        aria-label={`${assetKindLabel(kind)}母版画布编辑器`}
        style={{ left: anchor.left, top: anchor.top, width: anchor.width, maxWidth: "calc(100% - 24px)", boxSizing: "border-box", maxHeight: anchor.maxHeight, zIndex: 200 }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <header><div><small>{initialCandidates.length ? `正在修改${assetKindLabel(kind)}母版` : `正在建立${assetKindLabel(kind)}母版`}</small><strong>{node.data?.label || `未命名${assetKindLabel(kind)}`} · 生图面板</strong></div><button type="button" onClick={onClose}>×</button></header>
        {selectedCandidate && <div className="mw-extension-row" aria-label={`${assetKindLabel(kind)}扩展生成功能`}>{ASSET_EXTENSION_ACTIONS[kind].map((action) => <button type="button" disabled={controlsLocked} key={action} onClick={() => applyExtension(action)}>{action}</button>)}</div>}
        {selectedCandidate&&<button type="button" disabled={busy||locking||maskEditor||upscaleEditor||Boolean(transform?.pending)} onClick={()=>setElementViewsEditor(true)}>{ui('查看或绑定实际多视角')}</button>}
        {elementViewsEditor&&selectedCandidate&&<ElementViewsEditor key={project.id+'/'+selectedCandidate.id} projectId={project.id} asset={selectedCandidate} kind={kind} readOnly={readOnly} api={apiJson} pick={onPickAsset?()=>onPickAsset({kind,episodeId,node:publicNodeSnapshot(node),purpose:'reference'}):null} onClose={()=>setElementViewsEditor(false)} onSaved={()=>dispatchWorkbenchEvent('mandrama:project-updated',{projectId:project.id})}/>}
        {extensionNotice&&<p role="status" style={{margin:'0 20px 12px',lineHeight:1.6,overflowWrap:'anywhere'}}>{extensionNotice}</p>}
        {upscaleEditor&&selectedCandidate&&<ProjectUpscaleEditor projectId={project.id} asset={selectedCandidate} api={apiJson} onClose={()=>setUpscaleEditor(false)} onPrepared={value=>{setCandidates(current=>dedupeReferences([...current,value]));setSelectedCandidateId(value.id);onNotice?.('超分成果已作为独立候选保留，原母版未覆盖。');}}/>}
        {maskEditor&&selectedCandidate&&<ProjectMaskEditor projectId={project.id} asset={selectedCandidate} model={model} instruction={prompt} api={apiJson} onClose={()=>setMaskEditor(false)} onNotice={onNotice} onPrepared={async(maskEdit,editPrompt)=>{
          const values=await onPrepareImageGeneration({...requestSnapshot(),model,prompt:editPrompt,count:1,optimizePrompt:false,references:[selectedCandidate],maskEdit});
          const next=normalizeReferences(values).map(value=>({...value,locked:false}));if(!next.length)throw Error('未选择局部编辑成果；已提交操作保留在项目记录中');
          setCandidates(current=>dedupeReferences([...current,...next]));setSelectedCandidateId(next[0].id);onNotice?.('局部编辑成果已作为新候选保留，原母版未覆盖。');
        }}/>}
        {transform && <fieldset aria-label="图片裁剪与旋转" disabled={busy} style={{maxWidth:'100%',boxSizing:'border-box',margin:12,padding:12,border:'1px solid var(--mw-line)',borderRadius:8}}>
          <legend>图片裁剪与旋转</legend>
          {transform.source && <p>原图 {transform.source.width} × {transform.source.height}；编辑后保存为新候选，原图保留。</p>}
          {!transform.pending && <>
            <div style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:8}}>{[['x','裁剪左边距'],['y','裁剪上边距'],['width','裁剪宽度'],['height','裁剪高度']].map(([key,label])=><label key={key}>{label}<input style={{width:'100%',boxSizing:'border-box'}} type="number" min={['x','y'].includes(key)?0:1} max="8192" aria-label={label} value={transform[key]} onChange={event=>setTransform(current=>({...current,[key]:event.target.value}))}/></label>)}</div>
            <label>顺时针旋转<select aria-label="顺时针旋转" value={transform.rotation} onChange={event=>setTransform(current=>({...current,rotation:Number(event.target.value)}))}>{[0,90,180,270].map(n=><option key={n} value={n}>{n}°</option>)}</select></label>
            <button type="button" className="is-primary" style={{padding:'8px 12px',margin:'8px 4px',borderRadius:6}} onClick={()=>void applyImageTransform()}>保存编辑为新候选</button>
          </>}
          {transform.error && <p role="status">{transform.error}</p>}
          {transform.pending && <button type="button" onClick={()=>void readImageTransform()}>查询原编辑结果</button>}
          {(!transform.pending||transform.status==='failed')&&<button type="button" className="is-secondary" style={{padding:'8px 12px',margin:4,borderRadius:6}} onClick={()=>{if(transform.status==='failed'){try{sessionStorage.removeItem(pendingTransformKey());}catch{}transformAttempt.current=null;}setTransform(null);}}>关闭编辑</button>}
        </fieldset>}
        <textarea
          disabled={controlsLocked}
          value={prompt}
          onChange={(event) => {
            setPrompt(event.target.value);
            if (event.nativeEvent?.data === "@") void useReference(onPickAsset, "library");
          }}
          placeholder={`描述${assetKindLabel(kind)}母版，输入 @ 引用素材……`}
          aria-label="资产母版提示词"
        />
        <div className="mw-reference-row">
          <button type="button" disabled={controlsLocked} onClick={() => void useReference(onUploadAsset, "upload")}>＋ 上传参考</button>
          <button type="button" disabled={controlsLocked} onClick={() => void useReference(onPickAsset, "library")}>＠ 绘猫猫资产库</button>
          <span>{references.length ? `已引用 ${references.length} 项素材` : "可输入 @ 或点击按钮引用素材"}</span>
        </div>
        <fieldset className="mw-shot-assets" disabled={controlsLocked}><legend>主体身份锁</legend><label style={{display:"grid",gap:6,flex:"1 1 240px",minWidth:0}}>必须保留的特征<textarea style={{width:"100%",minHeight:70,maxHeight:140,resize:"vertical",boxSizing:"border-box",padding:10,border:"1px solid var(--mw-line)",borderRadius:6,background:"var(--mw-control)",color:"var(--mw-text)",font:"inherit"}} aria-label="必须保留的特征" maxLength={1200} value={preserve} onChange={event=>setPreserve(event.target.value)}/></label><label style={{display:"grid",gap:6,flex:"1 1 240px",minWidth:0}}>允许随镜头变化<textarea style={{width:"100%",minHeight:70,maxHeight:140,resize:"vertical",boxSizing:"border-box",padding:10,border:"1px solid var(--mw-line)",borderRadius:6,background:"var(--mw-control)",color:"var(--mw-text)",font:"inherit"}} aria-label="允许随镜头变化" maxLength={1200} value={allow} onChange={event=>setAllow(event.target.value)}/></label><small>{initialCandidates[0]?.identityLock ? `已锁原版 ${initialCandidates[0].identityLock.assetVersionId} · ${initialCandidates[0].identityLock.actor}` : "保存时核验原图并固定素材版本；跨镜头视觉效果仍需人工核对。"}</small></fieldset>
        <div className="mw-generation-controls">
          <label><span>模型</span><select disabled={controlsLocked} value={model} onChange={(event) => setModel(event.target.value)}>{IMAGE_MODELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label><span>风格</span><select disabled={controlsLocked} value={style} onChange={(event) => setStyle(event.target.value)}>{IMAGE_STYLES.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label><span>比例</span><select disabled={controlsLocked} value={ratio} onChange={(event) => setRatio(event.target.value)}>{IMAGE_RATIOS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label><span>分辨率</span><select disabled={controlsLocked} value={resolution} onChange={(event) => setResolution(event.target.value)}>{IMAGE_RESOLUTIONS.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label><span>数量</span><select disabled={controlsLocked} value={count} onChange={(event) => setCount(Number(event.target.value))}>{IMAGE_COUNTS.map((value) => <option key={value} value={value}>{value} 张</option>)}</select></label>
          <label className="mw-optimize-toggle"><input disabled={controlsLocked} type="checkbox" checked={optimizePrompt} onChange={(event) => setOptimizePrompt(event.target.checked)} /><span>优化提示词</span></label>
        </div>
        {candidates.length > 0 && <div className="mw-candidate-grid" aria-label="资产候选图片">{candidates.map((candidate) => <button type="button" disabled={controlsLocked} key={candidate.id} className={candidate.id === selectedCandidateId ? "is-selected" : ""} onClick={() => setSelectedCandidateId(candidate.id)}><img src={candidate.previewUrl || candidate.thumbnailUrl || candidate.referenceUrl} alt={candidate.name} /><span>{candidate.locked ? "当前母版" : candidate.sourceType==='derived'?'编辑候选':'生成候选'}</span></button>)}</div>}
        <footer>
          <small>预计生成 {count} 张；最终价格由主站在提交前确认。候选不会自动成为母版。</small>
          <div>{selectedCandidate && <button type="button" className="is-secondary" disabled={controlsLocked || !preserve.trim()} onClick={lockCandidate}>{locking ? "核验并锁定中…" : "保存主体身份锁"}</button>}<button type="button" disabled={controlsLocked} onClick={prepare}>{busy ? "生成中…" : `生成${assetKindLabel(kind)}候选`}</button></div>
        </footer>
      </section>
  );
}

function createWorkbenchGraph(project) {
  const free = project.canvasMode === "free";
  const base = createDefaultMandramaCanvas(project);
  const visibleNodes = base.nodes.filter(node => !free || (node.type !== "project" && (node.type !== "series" || Number(project.series?.version || 0) > 0)));
  const visibleIds = new Set(visibleNodes.map((node) => node.id));
  const nodes = visibleNodes.map((node) => ({
    ...node,
    data: { ...node.data, presentation: describeBusinessNode(project, node) }
  }));
  const visibleNodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges = base.edges.filter((edge) => (
    visibleIds.has(edge.source)
    && visibleIds.has(edge.target)
    && !(visibleNodeById.get(edge.source)?.type === "shot" && visibleNodeById.get(edge.target)?.type === "candidate")
  ));
  appendPerShotProductionLayers(project, nodes, edges);
  const existingAssetKinds = new Set(nodes.filter((node) => node.type === "asset").map((node) => node.data?.presentation?.assetKind));
  (free ? [] : ["character", "scene", "prop"]).forEach((kind) => {
    if (!existingAssetKinds.has(kind)) nodes.push(createMotherboardTemplate(project, kind));
  });
  return {
    ...base,
    ...(free ? { canvasMode: "free" } : {}),
    nodes: layoutWorkbenchNodes(nodes),
    edges,
    viewport: { x: 36, y: 44, zoom: 1 }
  };
}

function genericCanvasSnapshot(nodes, edges, viewport, showMinimap) {
  const ids = new Set(nodes.map((node) => node.id));
  return {
    nodes: nodes.map(({ measured, dragging, hidden, ...node }) => node),
    edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
    viewport: { ...viewport },
    preferences: { showMinimap, groupByStage: false }
  };
}

function layoutGenericNodes(nodes) {
  const types = [...new Set(nodes.map((node) => node.type))];
  return types.flatMap((type, columnIndex) => {
    let nextY = 70;
    return nodes.filter((node) => node.type === type).map((node) => {
      const positioned = { ...node, position: { x: 56 + columnIndex * 410, y: nextY } };
      nextY += Math.max(estimateWorkbenchNodeHeight(node), node.data?.presentation?.previewUrl ? 340 : 190) + 32;
      return positioned;
    });
  });
}

function applyFloatingConversationViewport(graph) {
  return {
    ...graph,
    viewport: {
      ...graph.viewport,
      x: Number(graph.viewport?.x || 0) + FLOATING_CONVERSATION_VIEWPORT_OFFSET_X
    }
  };
}

function prepareInitialWorkbenchViewport(graph, project, hasSavedView) {
  const floated = applyFloatingConversationViewport(graph);
  if (hasSavedView) return floated;
  const bounds = document.querySelector?.(".mw-flow-surface")?.getBoundingClientRect?.();
  return {
    ...floated,
    viewport: createMandramaOnboardingViewport(floated, project, {
      width: bounds?.width || window.innerWidth,
      height: bounds?.height || window.innerHeight
    })
  };
}

function removeFloatingConversationViewportOffset(viewport = {}) {
  return {
    ...viewport,
    x: Number(viewport.x || 0) - FLOATING_CONVERSATION_VIEWPORT_OFFSET_X
  };
}

function createMotherboardTemplate(project, kind) {
  const label = `新建${assetKindLabel(kind)}母版`;
  return {
    id: `draft:${kind}:motherboard:${encodeURIComponent(String(project?.id || "project"))}`,
    type: kind,
    position: { x: 0, y: 0 },
    data: {
      label,
      stageId: "assets",
      status: "draft",
      draftRevision: 1,
      template: true,
      presentation: {
        assetKind: kind,
        previewUrl: "",
        prompt: buildAssetPrompt(kind, label, project),
        usageCount: 0,
        summary: "空白母版只准备生成参数，不代表业务资产已经建立。"
      }
    }
  };
}

function appendPerShotProductionLayers(project, nodes, edges) {
  const shotNodes = nodes.filter((node) => node.type === "shot");
  const actualCandidates = (project.episodes || []).flatMap((episode) => episode.dynamic?.candidates || []);
  for (const shotNode of shotNodes) {
    const shot = findShot(project, shotNode.data?.entityRef?.entityId);
    const shotId = String(shot?.id || shotNode.data?.entityRef?.entityId || shotNode.id);
    const revision = Number(shotNode.data?.entityRef?.revision || 1);
    const staticId = `roughcut-shot:${encodeURIComponent(shotId)}`;
    nodes.push({
      id: staticId,
      type: "roughcut",
      position: { x: 0, y: 0 },
      data: {
        label: `${shotNode.data?.label || shotId} · 静态分镜`,
        stageId: "roughcut",
        status: shot?.staticApprovedAt ? "approved" : (shot?.invalidatedAt ? "stale" : (shot?.imagePrompt || shot?.storyboardPrompt ? "ready" : "draft")),
        entityRef: { entityType: "roughcut", entityId: shotId, revision },
        presentation: {
          summary: shot?.imagePrompt || shot?.storyboardPrompt || "根据镜头目的、已锁资产和静态提示词生成候选关键帧。",
          details: [["静态提示词", shortField(shot?.imagePrompt || shot?.storyboardPrompt || shot?.prompt, "等待AI编译")], ["候选", `${shot?.staticCandidates?.length || 0} 张`], ["人工确认", shot?.staticApprovedAt ? "已确认" : "待确认"]]
        }
      }
    });
    edges.push({ id: `edge:${shotNode.id}->${staticId}:static`, source: shotNode.id, target: staticId, type: "lineage", data: { relation: "生成静态分镜" } });
    const shotCandidates = actualCandidates.filter((candidate) => String(candidate.shotId || "") === shotId);
    const dynamicId = `dynamic-shot:${encodeURIComponent(shotId)}`;
    nodes.push({
      id: dynamicId,
      type: "dynamic",
      position: { x: 0, y: 0 },
      data: {
        label: `${shotNode.data?.label || shotId} · 动态镜头`,
        stageId: "dynamic",
        status: !shot?.staticApprovedAt ? "locked" : (shotCandidates.some((candidate) => candidate.selected) ? "selected" : (shot?.motionPrompt || shot?.videoPrompt ? "ready" : "draft")),
        entityRef: { entityType: "dynamic-shot", entityId: shotId, revision },
        presentation: {
          summary: shot?.motionPrompt || shot?.videoPrompt || "根据已确认静态分镜编译动作、运镜、灯光与声音提示词。",
          details: [["动态提示词", shortField(shot?.motionPrompt || shot?.videoPrompt, "等待AI编译")], ["静态门", shot?.staticApprovedAt ? "已通过" : "未通过"], ["候选", `${shotCandidates.length} 个`], ["最终镜头", shotCandidates.some((candidate) => candidate.selected) ? "已确定" : "待人工确定"]]
        }
      }
    });
    edges.push({ id: `edge:${staticId}->${dynamicId}:dynamic`, source: staticId, target: dynamicId, type: "lineage", data: { relation: "生成动态候选" } });
    shotCandidates.forEach((candidate) => {
      const candidateNode = nodes.find((node) => node.type === "candidate" && node.data?.entityRef?.entityId === candidate.id);
      if (candidateNode) edges.push({ id: `edge:${dynamicId}->${candidateNode.id}:candidate`, source: dynamicId, target: candidateNode.id, type: "lineage", data: { relation: "产生候选" } });
    });
  }
}

function layoutWorkbenchNodes(nodes) {
  const columnWidth = 410;
  const rowGap = 28;
  const buckets = new Map(CANVAS_STAGE_ORDER.map((stageId) => [stageId, []]));
  for (const node of nodes) {
    const stageId = buckets.has(node.data?.stageId) ? node.data.stageId : "unorganized";
    buckets.get(stageId).push(node);
  }
  const positioned = [];
  CANVAS_STAGE_ORDER.forEach((stageId, columnIndex) => {
    let nextY = 70;
    buckets.get(stageId).sort(compareWorkbenchNodes).forEach((node) => {
      positioned.push({ ...node, position: { x: 56 + columnIndex * columnWidth, y: nextY } });
      nextY += estimateWorkbenchNodeHeight(node) + rowGap;
    });
  });
  return positioned;
}

function repairWorkbenchNodeOverlaps(graph) {
  const sourceNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const placed = [];
  const repairedPositions = new Map();
  const ordered = [...sourceNodes].sort((a, b) => (
    Number(a.position?.y || 0) - Number(b.position?.y || 0)
    || Number(a.position?.x || 0) - Number(b.position?.x || 0)
    || compareWorkbenchNodes(a, b)
  ));
  for (const node of ordered) {
    const width = estimateWorkbenchNodeWidth(node);
    const height = estimateWorkbenchNodeHeight(node);
    const x = Number(node.position?.x || 0);
    let y = Number(node.position?.y || 0);
    for (const previous of placed) {
      const horizontalOverlap = x < previous.x + previous.width && x + width > previous.x;
      if (!horizontalOverlap) continue;
      const minimumY = previous.y + previous.height + 28;
      if (y < minimumY && y + height > previous.y - 28) y = minimumY;
    }
    placed.push({ x, y, width, height });
    repairedPositions.set(node.id, { x, y });
  }
  return {
    ...graph,
    nodes: sourceNodes.map((node) => ({
      ...node,
      position: repairedPositions.get(node.id) || node.position
    }))
  };
}

function estimateWorkbenchNodeHeight(node) {
  if (isAssetNode(node)) return 468;
  if (node?.type === "text") return 190;
  return 272;
}

function estimateWorkbenchNodeWidth(node) {
  if (isAssetNode(node)) return 354;
  if (node?.type === "text") return 288;
  return 320;
}

function resolveCanvasEditorAnchor(node, width = 860) {
  const gap = 28;
  const x = Number(node?.position?.x || 0);
  const y = Number(node?.position?.y || 0);
  const measuredWidth = Number(node?.measured?.width || node?.width || 0);
  const measuredHeight = Number(node?.measured?.height || node?.height || 0);
  const nodeWidth = measuredWidth > 0 ? measuredWidth : estimateWorkbenchNodeWidth(node);
  const nodeHeight = measuredHeight > 0 ? measuredHeight : estimateWorkbenchNodeHeight(node);
  return {
    left: x + (nodeWidth - width) / 2,
    top: y + nodeHeight + gap,
    width
  };
}

function resolveVisibleAssetEditorAnchor(node, viewport, surface) {
  const bounds = surface?.getBoundingClientRect();
  const width = Math.min(860, Math.max(240, Number(bounds?.width || window.innerWidth) - 24));
  const height = Number(bounds?.height || window.innerHeight), maxHeight = Math.min(720, Math.max(200, height - 96));
  const world = resolveCanvasEditorAnchor(node, width), zoom = Number(viewport?.zoom || 1);
  const centerX = (world.left + width / 2) * zoom + Number(viewport?.x || 0);
  const top = world.top * zoom + Number(viewport?.y || 0);
  return { left: Math.max(12, Math.min(centerX - width / 2, Number(bounds?.width || window.innerWidth) - width - 12)),
    top: Math.max(12, Math.min(top, height - maxHeight - 72)), width, maxHeight };
}

function cloneWorkbenchNodes(nodes) {
  if (typeof globalThis.structuredClone === "function") return globalThis.structuredClone(nodes || []);
  return JSON.parse(JSON.stringify(nodes || []));
}

function nodePositionChanged(snapshot, node) {
  const previous = (snapshot || []).find((item) => item.id === node?.id);
  if (!previous) return false;
  return Math.abs(Number(previous.position?.x || 0) - Number(node.position?.x || 0)) > 0.5
    || Math.abs(Number(previous.position?.y || 0) - Number(node.position?.y || 0)) > 0.5;
}

function compareWorkbenchNodes(a, b) {
  if (a.data?.userCreated !== b.data?.userCreated) return a.data?.userCreated ? 1 : -1;
  const kindOrder = { character: 0, scene: 1, prop: 2, asset: 3 };
  const aKind = a.data?.presentation?.assetKind || typeToAssetKind(a.type) || a.type;
  const bKind = b.data?.presentation?.assetKind || typeToAssetKind(b.type) || b.type;
  if ((kindOrder[aKind] ?? 9) !== (kindOrder[bKind] ?? 9)) return (kindOrder[aKind] ?? 9) - (kindOrder[bKind] ?? 9);
  return a.id.localeCompare(b.id);
}

function describeBusinessNode(project, node) {
  const ref = node.data?.entityRef || {};
  if (node.type === "asset") {
    const asset = findAsset(project, ref.entityId);
    const kind = normalizeAssetKind(asset?.kind, node.data?.label);
    return {
      assetKind: kind,
      previewUrl: assetPreviewUrl(asset),
      prompt: asset?.generation?.prompt || buildAssetPrompt(kind, node.data?.label || asset?.name, project),
      assetReference: asset ? {
        id: String(asset.libraryAssetId || asset.id || ref.entityId || ""),
        name: String(asset.name || node.data?.label || assetKindLabel(kind)),
        kind,
        referenceUrl: safePreviewUrl(asset.referenceUrl || asset.imageUrl || asset.url),
        thumbnailUrl: safePreviewUrl(asset.thumbnailUrl),
        previewUrl: assetPreviewUrl(asset),
        identityLock: asset.identityLock ? structuredClone(asset.identityLock) : undefined,
        sha256: asset.sha256
      } : null,
      usageCount: countAssetUsage(project, ref.entityId),
      summary: asset?.description || `${assetKindLabel(kind)}资产版本 ${ref.revision || "—"}`,
      details: [["业务 ID", ref.entityId || node.id], ["修订", String(ref.revision || "—")], ["范围", asset?.scope || "当前分集"]]
    };
  }
  if (node.type === "shot") {
    const shot = findShot(project, ref.entityId);
    return {
      summary: shot?.purpose || shot?.action || "导演意图、镜头动作和提示词由镜头业务记录提供。",
      details: [["镜头号", shot?.number ? String(shot.number).padStart(3, "0") : "—"], ["时长", shot?.durationSeconds ? `${shot.durationSeconds} 秒` : "待确认"], ["静态提示词", shortField(shot?.imagePrompt || shot?.storyboardPrompt || shot?.prompt, "等待AI编译")], ["动态提示词", shortField(shot?.motionPrompt || shot?.videoPrompt, "等待AI编译")]]
    };
  }
  if (node.type === "roughcut") {
    const record = findEpisodeRecord(project, "roughcut", ref.entityId);
    return { summary: record?.prompt || record?.imagePrompt || "使用静态分镜提示词、字幕与临时声音检查叙事和节奏。", details: [["提示词方案", shortField(record?.prompt || record?.imagePrompt, "按镜头静态提示词汇总")], ["业务 ID", ref.entityId || node.id], ["修订", String(ref.revision || "—")], ["状态", record?.artifactHash ? "已生成预演" : "等待预演"]] };
  }
  if (node.type === "candidate") {
    const candidate = findCandidate(project, ref.entityId);
    return { summary: candidate?.motionPrompt || candidate?.videoPrompt || candidate?.diagnosis || "动态提示词包含动作、运镜、灯光和声音；候选不会自动成为最终镜头。", details: [["动态提示词", shortField(candidate?.motionPrompt || candidate?.videoPrompt || candidate?.prompt, "等待AI编译")], ["镜头", candidate?.shotId || "待关联"], ["供应方", candidate?.provider || candidate?.providerId || "待匹配"], ["时长", candidate?.duration ? `${candidate.duration} 秒` : "待确认"]] };
  }
  if (node.type === "delivery") {
    return { summary: "装配字幕、声音与多画幅成片，并执行单集和全剧验收。", details: [["业务 ID", ref.entityId || node.id], ["修订", String(ref.revision || "—")], ["状态", statusLabel(node.data?.status)]] };
  }
  return { summary: node.type === "approval" ? "人工确认门不会由画布自动越过。" : "读取真实业务引用，不复制业务正文本体。", details: [["业务 ID", ref.entityId || node.id], ["修订", String(ref.revision || "—")]] };
}

function appendDraftNodes(graph, drafts) {
  const existing = new Set(graph.nodes.map((node) => node.id));
  return { ...graph, nodes: [...graph.nodes, ...drafts.filter((node) => !existing.has(node.id))] };
}

function readDraftNodes(storage, projectId) {
  try {
    const raw = storage?.getItem?.(draftStorageKey(projectId));
    const nodes = raw ? JSON.parse(raw) : [];
    return Array.isArray(nodes) ? nodes.map(normalizeDraftNode).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function writeDraftNodes(storage, projectId, nodes) {
  try {
    const safeNodes = nodes.map(normalizeDraftNode).filter(Boolean);
    storage?.setItem?.(draftStorageKey(projectId), JSON.stringify(safeNodes));
  } catch {}
}

function normalizeDraftNode(node) {
  const id = String(node?.id || "");
  const type = String(node?.type || "");
  if (!id.startsWith("draft:") || (!MARKUP_TYPES.includes(type)&&!CREATE_NODE_TYPES.some(([value]) => value === type))) return null;
  return {
    id,
    type,
    position: { x: finiteCoordinate(node?.position?.x), y: finiteCoordinate(node?.position?.y) },
    data: {
      label: String(node?.data?.label || `未命名${TYPE_LABELS[type] || "节点"}`).slice(0, 160),
      ...(MARKUP_TYPES.includes(type)?{markup:normalizeCanvasMarkup(type,node.data.markup)}:{}),
      stageId: draftStage(type),
      status: "draft",
      userCreated: true,
      draftRevision: Math.max(1, Number(node?.data?.draftRevision) || 1),
      copiedFrom: node?.data?.copiedFrom || null,
      presentation: {
        assetKind: typeToAssetKind(type),
        summary: String(node?.data?.presentation?.summary || "等待补充内容").slice(0, 1200),
        prompt: String(node?.data?.presentation?.prompt || "").slice(0, 2000),
        previewUrl: safePreviewUrl(node?.data?.presentation?.previewUrl)
      }
    }
  };
}

function draftStorageKey(projectId) {
  return `hm:mandrama-canvas:r2-drafts:${encodeURIComponent(String(projectId || ""))}`;
}

function isAssetNode(node) {
  return node && ["asset", "character", "scene", "prop"].includes(node.type);
}

function typeToAssetKind(type) {
  return ["character", "scene", "prop"].includes(type) ? type : "";
}

function normalizeAssetKind(kind, label = "") {
  const normalized = String(kind || "").toLowerCase();
  if (["character", "role", "person"].includes(normalized)) return "character";
  if (["scene", "location", "environment"].includes(normalized)) return "scene";
  if (["prop", "item", "costume"].includes(normalized)) return "prop";
  if (/场景|地点|空间|室内|室外/.test(label)) return "scene";
  if (/道具|令牌|武器|服装|物件/.test(label)) return "prop";
  return "character";
}

function assetKindLabel(kind) {
  return ({ character: "角色", scene: "场景", prop: "道具" })[kind] || "资产";
}

function assetKindGlyph(kind) {
  return ({ character: "人", scene: "景", prop: "道" })[kind] || "资";
}

function buildAssetPrompt(kind, title, project = {}) {
  const name = String(title || `未命名${assetKindLabel(kind)}`).trim();
  const context = approvedAssetContext(project);
  const art = shortField(project?.series?.artDna || project?.series?.artDNA || project?.series?.artStyle, "跟随当前项目美术DNA");
  if (kind === "scene") return `场景母版：${name}。${context}。提取空间结构、时代、天气、光线与关键陈设；保持空间、方位和光线连续，不新增未经批准的世界观设定。美术口径：${art}。`;
  if (kind === "prop") return `道具母版：${name}。${context}。提取结构、材质、尺寸、状态变化和使用比例；保持正侧视图、细节与镜头使用版本一致。美术口径：${art}。`;
  return `角色母版：${name}。${context}。提取年龄、面部、发型、体型、服装与身份特征；保持正面、侧面、背面身份和服装结构一致，不新增未经批准的角色设定。美术口径：${art}。`;
}

function buildAssetExtensionPrompt(kind, title, action, project) {
  return `${buildAssetPrompt(kind, title, project)} 基于当前已选母版执行“${action}”；锁定身份、结构、材质和主色，不改写正史，只生成该扩展用途的候选图。`;
}

function buildShotImagePrompt(shot = {}, episode = {}, project = {}) {
  const art = shortField(project?.series?.artDna, "跟随项目美术DNA");
  return [
    `镜头 ${shot.number || "—"} 静态画面。`,
    shot.purpose ? `镜头目的：${shot.purpose}。` : "",
    shot.framing ? `景别：${shot.framing}。` : "",
    shot.camera ? `机位：${shot.camera}。` : "",
    shot.composition ? `构图：${shot.composition}。` : "",
    shot.action ? `动作：${shot.action}。` : "",
    shot.entryState ? `进入状态：${shot.entryState}。` : "",
    shot.exitState ? `结束状态：${shot.exitState}。` : "",
    `美术口径：${art}。保持已锁角色、场景、道具身份和空间连续。`,
    episode.title ? `对应分集：${episode.title}。` : ""
  ].filter(Boolean).join("");
}

function buildShotMotionPrompt(shot = {}, episode = {}, project = {}) {
  const director = shortField(project?.series?.directorDna, "跟随项目导演DNA");
  return [
    `镜头 ${shot.number || "—"} 动态生成。`,
    shot.action ? `人物和物体动作：${shot.action}。` : "",
    shot.camera ? `运镜：${shot.camera}。` : "",
    shot.sound ? `声音：${shot.sound}。` : "",
    shot.dialogue ? `对白：${shot.dialogue}。` : "",
    shot.durationSeconds ? `时长：${shot.durationSeconds}秒。` : "",
    shot.exitState ? `必须停在：${shot.exitState}。` : "",
    `导演口径：${director}。从已人工确认的静态分镜开始，不改变角色身份与空间方向。`,
    episode.title ? `对应分集：${episode.title}。` : ""
  ].filter(Boolean).join("");
}

function approvedAssetContext(project = {}) {
  const series = project.series || {};
  const canon = shortField(series.canon || series.world || series.summary, "当前已批准总设定");
  const scripts = (project.episodes || [])
    .filter((episode) => episode.script?.approvedAt)
    .map((episode) => episode.script?.content || episode.script?.text || episode.script?.summary || episode.title)
    .filter(Boolean)
    .join("；")
    .slice(0, 900);
  return `依据${canon}${scripts ? `及已审批分集剧本：${scripts}` : "及当前分集剧本"}`;
}

function defaultRatio(kind) {
  return kind === "scene" ? "16:9" : kind === "prop" ? "1:1" : "9:16";
}

function assetPreviewUrl(asset) {
  return safePreviewUrl(asset?.previewUrl || asset?.imageUrl || asset?.thumbnailUrl || asset?.url || asset?.src);
}

function safePreviewUrl(value) {
  const url = String(value || "").trim();
  return /^(?:https?:\/\/|\/|data:image\/)/i.test(url) ? url.slice(0, 4096) : "";
}

function findAsset(project, id) {
  return [
    ...(project.libraryAssets || []),
    ...(project.episodes || []).flatMap((episode) => episode.assets || [])
  ].find((asset) => [asset.id, asset.libraryAssetId].filter(Boolean).some(value => String(value) === String(id)));
}

function findShot(project, id) {
  return (project.episodes || []).flatMap((episode) => episode.shots || []).find((shot) => String(shot.id) === String(id));
}

function findCandidate(project, id) {
  return (project.episodes || []).flatMap((episode) => episode.dynamic?.candidates || []).find((candidate) => String(candidate.id) === String(id));
}

function findEpisodeRecord(project, key, id) {
  return (project.episodes || []).map((episode) => episode[key]).find((record) => record && String(record.id || "") === String(id));
}

function countAssetUsage(project, assetId) {
  return (project.episodes || []).flatMap((episode) => episode.shots || []).filter((shot) => (shot.assetIds || []).map(String).includes(String(assetId))).length;
}

function shortField(value, fallback) {
  const text = String(value || "").trim();
  return text ? text.slice(0, 90) : fallback;
}

function normalizeReferences(value) {
  const items = Array.isArray(value) ? value : Array.isArray(value?.assets) ? value.assets : value ? [value] : [];
  return items.map((item) => ({
    id: String(item?.libraryAssetId || item?.id || item?.assetId || ""),
    name: String(item?.name || item?.title || "引用素材"),
    kind: String(item?.kind || ""),
    referenceUrl: safePreviewUrl(item?.referenceUrl || item?.imageUrl || item?.url),
    thumbnailUrl: safePreviewUrl(item?.thumbnailUrl),
    previewUrl: safePreviewUrl(item?.previewUrl || item?.thumbnailUrl || item?.referenceUrl || item?.imageUrl || item?.url),
    sha256: String(item?.sha256 || "") || undefined,
    sourceHistoryId: String(item?.sourceHistoryId || item?.historyId || "") || undefined,
    generation: item?.generation && typeof item.generation === "object" && !Array.isArray(item.generation) ? structuredClone(item.generation) : undefined,
    width: Number(item?.width || 0) || undefined,
    height: Number(item?.height || 0) || undefined,
    locked: Boolean(item?.locked)
    ,identityLock: item?.identityLock ? structuredClone(item.identityLock) : undefined
  })).filter((item) => item.id && (item.referenceUrl || item.thumbnailUrl || item.previewUrl));
}

function dedupeReferences(items) {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function clampMenu(menu) {
  return { ...menu, x: Math.max(8, Math.min(Number(menu.x) || 8, window.innerWidth - 286)), y: Math.max(8, Math.min(Number(menu.y) || 8, window.innerHeight - 570)) };
}

function dispatchWorkbenchEvent(name, detail) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function publicNodeSnapshot(node) {
  if (!node) return null;
  return {
    id: node.id,
    type: node.type,
    label: node.data?.label || "",
    stageId: node.data?.stageId || "",
    status: node.data?.status || "",
    entityRef: node.data?.entityRef || null,
    draftRevision: node.data?.draftRevision || null,
    hasPreview: Boolean(node.data?.presentation?.previewUrl),
    assetReference: node.data?.presentation?.assetReference || null
  };
}

function draftStage(type) {
  if (["character", "scene", "prop", "image"].includes(type)) return "assets";
  if (type === "video" || type === "audio") return "dynamic";
  return "storyboard";
}

function nodeRevisionLabel(data) {
  return data?.entityRef?.revision ? `r${data.entityRef.revision}` : data?.draftRevision ? `草稿 r${data.draftRevision}` : "r—";
}

async function apiJson(pathname, { method = "GET", body } = {}) {
  const response = await fetch(pathname, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || payload.error || "请求失败");
    error.status = response.status;
    throw error;
  }
  return payload;
}

function canvasViewPath(projectId) {
  return `/api/mandrama/projects/${encodeURIComponent(String(projectId || ""))}/canvas-view`;
}

function projectMetrics(project) {
  const stageStates = Object.values(project.stageStates || {});
  const episodes = project.episodes || [];
  const candidates = episodes.flatMap((episode) => episode.dynamic?.candidates || []);
  const estimates = episodes.flatMap((episode) => episode.dynamic?.estimates || []);
  return {
    available: stageStates.filter((state) => state?.status === "available").length,
    pendingApprovals: episodes.filter((episode) => !episode.script?.approvedAt).length,
    failures: candidates.filter((candidate) => ["failed", "error"].includes(candidate.status)).length,
    estimateMoney: estimateCurrencyTotals(estimates)
  };
}

function stageName(stageId) {
  return STAGES.find(([id]) => id === stageId)?.[2] || "待整理";
}

function statusLabel(status) {
  return ({
    idle: "空闲",
    pending: "等待",
    running: "进行中",
    draft: "草稿",
    ready: "就绪",
    active: "进行中",
    available: "可进行",
    completed: "已完成",
    approved: "已审批",
    selected: "已选定",
    locked: "已锁定",
    stale: "已过期",
    generated: "已生成",
    processing: "处理中",
    succeeded: "已成功",
    cancelled: "已取消",
    immutable: "正史",
    mutable: "可编辑",
    linked: "已关联",
    defined: "已定义",
    historical: "历史",
    requires_review: "待整理",
    failed: "失败",
    error: "失败"
  })[status] || "待处理";
}

function finiteCoordinate(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(1_000_000, Math.max(-1_000_000, number)) : 0;
}
