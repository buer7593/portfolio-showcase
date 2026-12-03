using System;
using System.Collections.Generic;
using AdventurerGuild.Gameplay.Resources;
using AdventurerGuild.SceneInteraction;
using AdventurerGuild.UI.Buildings;
using UnityEngine;
using UnityEngine.EventSystems;

namespace AdventurerGuild.Gameplay.Settlement
{
    public sealed class GuildSettlementRuntimeController : MonoBehaviour
    {
        [Header("Scene References")]
        [SerializeField] private Camera worldCamera;
        [SerializeField] private Transform annaSceneRoot;
        [SerializeField] private Transform productionRoot;
        [SerializeField] private Transform buildingRoot;
        [SerializeField] private GuildSettlementHud settlementHud;

        [Header("Opening Economy")]
        [SerializeField] private int startingGold;
        [SerializeField] private int guildHallGoldCost = 100;
        [SerializeField] private float buildGridSize = 4f;
        [SerializeField] private Vector2 buildAreaSize = new Vector2(64f, 52f);

        private readonly Dictionary<string, GuildWorkSiteDefinition> sites =
            new Dictionary<string, GuildWorkSiteDefinition>();
        private readonly Dictionary<string, Transform> siteTransforms =
            new Dictionary<string, Transform>();
        private readonly List<Material> runtimeMaterials = new List<Material>();

        private GuildResourceWallet wallet;
        private GuildSettlementService service;
        private GuildWorkSiteDefinition selectedSite;
        private Vector3 annaHomePosition;
        private Quaternion annaHomeRotation;
        private GameObject placementPreview;
        private Material placementValidMaterial;
        private Material placementInvalidMaterial;
        private bool isPlacementValid;
        private bool isInitialized;
        private bool showingGuildHall;
        private string feedback = "先让 Anna 生产草药或铁矿。";

        public bool IsInitialized => isInitialized;

        public bool IsWorking => service != null && service.IsWorking;

        public bool IsGuildHallBuilt => service != null && service.IsGuildHallBuilt;

        public bool IsPlacementMode => placementPreview != null;

        public int Gold => wallet != null ? wallet.Gold : 0;

        public int Herb => wallet != null ? wallet.Get(GuildResourceType.Herb) : 0;

        public int Iron => wallet != null ? wallet.Get(GuildResourceType.Iron) : 0;

        public string ActiveSiteId => service != null && service.ActiveSite != null
            ? service.ActiveSite.Id
            : string.Empty;

        public float RemainingSeconds => service != null ? service.RemainingSeconds : 0f;

        public string LastFeedback => feedback;

        public void Configure(
            Camera cameraReference,
            Transform annaReference,
            Transform productionReference,
            Transform buildingReference,
            GuildSettlementHud hudReference)
        {
            worldCamera = cameraReference;
            annaSceneRoot = annaReference;
            productionRoot = productionReference;
            buildingRoot = buildingReference;
            settlementHud = hudReference;
        }

        private void Start()
        {
            Initialize();
        }

        private void Update()
        {
            if (!isInitialized)
            {
                return;
            }

            if (service.IsWorking)
            {
                service.Tick(Time.deltaTime);
                RefreshHud();
            }

            if (placementPreview != null)
            {
                UpdatePlacement();
            }
        }

        private void OnDestroy()
        {
            if (service != null)
            {
                service.WorkCompleted -= HandleWorkCompleted;
            }

            if (wallet != null)
            {
                wallet.Changed -= HandleWalletChanged;
            }

            for (int i = 0; i < runtimeMaterials.Count; i++)
            {
                if (runtimeMaterials[i] != null)
                {
                    Destroy(runtimeMaterials[i]);
                }
            }
        }

        public bool OpenWorkSite(string siteId)
        {
            if (!isInitialized || !sites.TryGetValue(siteId, out selectedSite))
            {
                return false;
            }

            showingGuildHall = false;
            RefreshSelectedSitePanel();
            return true;
        }

        public bool OpenGuildHall()
        {
            if (!isInitialized || !service.IsGuildHallBuilt)
            {
                return false;
            }

            selectedSite = null;
            showingGuildHall = true;
            settlementHud.ShowWorkPanel(
                "冒险者工会",
                "一级总部已建成。\n据点现在拥有正式的经营核心。\n\n" + feedback,
                "已建成",
                false,
                1f);
            return true;
        }

        private void Initialize()
        {
            if (isInitialized)
            {
                return;
            }

            ResolveSceneReferences();
            if (worldCamera == null || settlementHud == null || productionRoot == null || buildingRoot == null)
            {
                Debug.LogError("Guild settlement runtime is missing scene references.", this);
                enabled = false;
                return;
            }

            wallet = new GuildResourceWallet(startingGold);
            service = new GuildSettlementService(wallet, guildHallGoldCost);
            service.WorkCompleted += HandleWorkCompleted;
            wallet.Changed += HandleWalletChanged;

            sites.Add(
                "starter_farm",
                new GuildWorkSiteDefinition(
                    "starter_farm",
                    "临时农田",
                    GuildResourceType.Herb,
                    2,
                    5f,
                    15));
            sites.Add(
                "surface_mine",
                new GuildWorkSiteDefinition(
                    "surface_mine",
                    "露天矿点",
                    GuildResourceType.Iron,
                    1,
                    6f,
                    40));

            CreateRuntimeMaterials();
            CreateOpeningWorkSites();

            if (annaSceneRoot != null)
            {
                annaHomePosition = annaSceneRoot.position;
                annaHomeRotation = annaSceneRoot.rotation;
            }

            settlementHud.Initialize(HandleWorkAction, HandleBuildAction);
            isInitialized = true;
            RefreshHud();
        }

        private void ResolveSceneReferences()
        {
            if (worldCamera == null)
            {
                worldCamera = Camera.main;
            }

            if (annaSceneRoot == null)
            {
                GameObject anna = GameObject.Find("H_Anna");
                annaSceneRoot = anna != null ? anna.transform : null;
            }

            if (settlementHud == null)
            {
                GuildSettlementHud[] allHuds = UnityEngine.Resources.FindObjectsOfTypeAll<GuildSettlementHud>();
                for (int i = 0; i < allHuds.Length; i++)
                {
                    if (allHuds[i].gameObject.scene.IsValid())
                    {
                        settlementHud = allHuds[i];
                        break;
                    }
                }
            }

            Transform baseNode = FindSceneTransform("GuildBaseNode");
            if (productionRoot == null)
            {
                productionRoot = FindOrCreateChild(baseNode, "ProductionRoot");
            }

            if (buildingRoot == null)
            {
                buildingRoot = FindOrCreateChild(baseNode, "BuildingRoot");
            }
        }

        private void HandleWorkAction()
        {
            if (selectedSite == null)
            {
                return;
            }

            int inventory = wallet.Get(selectedSite.OutputResource);
            if (inventory > 0)
            {
                int goldValue = inventory * selectedSite.SaleGoldPerUnit;
                if (service.TrySellAll(selectedSite.OutputResource, selectedSite.SaleGoldPerUnit))
                {
                    feedback = $"出售 {inventory} 份{GetResourceName(selectedSite.OutputResource)}，金币 +{goldValue}。";
                }

                RefreshHud();
                return;
            }

            if (!service.TryStartWork(selectedSite))
            {
                feedback = $"Anna 正在 {service.ActiveSite.DisplayName} 工作。";
                RefreshHud();
                return;
            }

            MoveAnnaToSite(selectedSite.Id);
            feedback = $"Anna 已开始在{selectedSite.DisplayName}工作。";
            RefreshHud();
        }

        private void HandleBuildAction()
        {
            if (placementPreview != null)
            {
                CancelPlacement();
                return;
            }

            if (service.IsGuildHallBuilt)
            {
                OpenGuildHall();
                return;
            }

            if (wallet.Gold < service.GuildHallGoldCost)
            {
                feedback = $"还需要 {service.GuildHallGoldCost - wallet.Gold} 金币。";
                RefreshHud();
                return;
            }

            selectedSite = null;
            showingGuildHall = false;
            settlementHud.HideWorkPanel();
            placementPreview = CreatePlacementPreview();
            feedback = "正在选择工会总部位置。";
            RefreshHud();
        }

        private void UpdatePlacement()
        {
            if (Input.GetKeyDown(KeyCode.Escape) || Input.GetMouseButtonDown(1))
            {
                CancelPlacement();
                return;
            }

            if (!TryResolveGroundPoint(out Vector3 groundPoint))
            {
                placementPreview.SetActive(false);
                isPlacementValid = false;
                return;
            }

            placementPreview.SetActive(true);
            Vector3 snappedPosition = GuildBuildGrid.Snap(groundPoint, buildGridSize);
            snappedPosition.y = 0.1f;
            placementPreview.transform.position = snappedPosition;
            isPlacementValid = CanPlaceGuildHall(snappedPosition);
            SetPreviewMaterial(isPlacementValid ? placementValidMaterial : placementInvalidMaterial);

            bool pointerOverUi = EventSystem.current != null && EventSystem.current.IsPointerOverGameObject();
            if (!pointerOverUi && Input.GetMouseButtonDown(0) && isPlacementValid)
            {
                CompleteGuildHallPlacement(snappedPosition);
            }
        }

        private void CompleteGuildHallPlacement(Vector3 position)
        {
            if (!service.TryBuildGuildHall())
            {
                feedback = "工会总部建造条件不足。";
                CancelPlacement();
                return;
            }

            Destroy(placementPreview);
            placementPreview = null;
            CreateGuildHall(position);
            feedback = "工会总部建成，据点经营正式开始。";
            RefreshHud();
            OpenGuildHall();
        }

        private void CancelPlacement()
        {
            if (placementPreview != null)
            {
                Destroy(placementPreview);
                placementPreview = null;
            }

            feedback = "已取消总部选址。";
            RefreshHud();
        }

        private bool TryResolveGroundPoint(out Vector3 point)
        {
            point = default;
            Ray ray = worldCamera.ScreenPointToRay(Input.mousePosition);
            RaycastHit[] hits = Physics.RaycastAll(ray, 500f, ~0, QueryTriggerInteraction.Ignore);
            Array.Sort(hits, (left, right) => left.distance.CompareTo(right.distance));

            for (int i = 0; i < hits.Length; i++)
            {
                if (IsGroundLike(hits[i].collider.transform))
                {
                    point = hits[i].point;
                    return true;
                }
            }

            return false;
        }

        private bool CanPlaceGuildHall(Vector3 position)
        {
            const float footprintHalfSize = 8f;
            if (Mathf.Abs(position.x) > buildAreaSize.x * 0.5f - footprintHalfSize
                || Mathf.Abs(position.z) > buildAreaSize.y * 0.5f - footprintHalfSize)
            {
                return false;
            }

            foreach (Transform siteTransform in siteTransforms.Values)
            {
                if (HorizontalDistance(position, siteTransform.position) < 13f)
                {
                    return false;
                }
            }

            return annaSceneRoot == null || HorizontalDistance(position, annaHomePosition) >= 7f;
        }

        private void HandleWorkCompleted(GuildWorkSiteDefinition completedSite)
        {
            ReturnAnnaHome();
            selectedSite = completedSite;
            feedback =
                $"{completedSite.DisplayName}完成，{GetResourceName(completedSite.OutputResource)} +{completedSite.OutputAmount}。";
            RefreshHud();
        }

        private void HandleWalletChanged(GuildResourceType resourceType, int amount)
        {
            RefreshHud();
        }

        private void RefreshHud()
        {
            if (!isInitialized)
            {
                return;
            }

            settlementHud.SetResourceSummary(Gold, Herb, Iron);
            settlementHud.SetObjective(CreateObjectiveText());

            if (service.IsGuildHallBuilt)
            {
                settlementHud.SetBuildButton("工会总部已建成", false, false);
            }
            else if (placementPreview != null)
            {
                settlementHud.SetBuildButton("取消总部选址", true, true);
            }
            else
            {
                settlementHud.SetBuildButton(
                    $"建造工会总部  {service.GuildHallGoldCost} 金币",
                    wallet.Gold >= service.GuildHallGoldCost,
                    false);
            }

            if (selectedSite != null && settlementHud.IsWorkPanelVisible)
            {
                RefreshSelectedSitePanel();
            }
            else if (showingGuildHall && settlementHud.IsWorkPanelVisible)
            {
                OpenGuildHall();
            }
        }

        private void RefreshSelectedSitePanel()
        {
            int inventory = wallet.Get(selectedSite.OutputResource);
            string body;
            string actionLabel;
            bool actionEnabled;
            float progress;

            if (inventory > 0)
            {
                body =
                    $"库存：{GetResourceName(selectedSite.OutputResource)} {inventory}\n" +
                    $"出售价值：{inventory * selectedSite.SaleGoldPerUnit} 金币\n\n{feedback}";
                actionLabel = $"出售全部  +{inventory * selectedSite.SaleGoldPerUnit} 金币";
                actionEnabled = true;
                progress = 1f;
            }
            else if (service.ActiveSite == selectedSite)
            {
                body =
                    $"Anna 工作中\n剩余 {Mathf.CeilToInt(service.RemainingSeconds)} 秒\n" +
                    $"产出：{GetResourceName(selectedSite.OutputResource)} {selectedSite.OutputAmount}\n\n{feedback}";
                actionLabel = "生产中";
                actionEnabled = false;
                progress = service.Progress01;
            }
            else if (service.IsWorking)
            {
                body =
                    $"Anna 正在 {service.ActiveSite.DisplayName} 工作\n\n" +
                    $"每轮产出：{GetResourceName(selectedSite.OutputResource)} {selectedSite.OutputAmount}\n\n{feedback}";
                actionLabel = "Anna 正忙";
                actionEnabled = false;
                progress = 0f;
            }
            else
            {
                body =
                    $"每轮 {Mathf.CeilToInt(selectedSite.CycleSeconds)} 秒\n" +
                    $"产出：{GetResourceName(selectedSite.OutputResource)} {selectedSite.OutputAmount}\n" +
                    $"单价：{selectedSite.SaleGoldPerUnit} 金币\n\n{feedback}";
                actionLabel = "安排 Anna";
                actionEnabled = true;
                progress = 0f;
            }

            settlementHud.ShowWorkPanel(
                selectedSite.DisplayName,
                body,
                actionLabel,
                actionEnabled,
                progress);
        }

        private string CreateObjectiveText()
        {
            if (service.IsGuildHallBuilt)
            {
                return "据点进度\n\n工会总部已建成\n生产与交易已运行\n\n下一阶段：招募与任务解锁";
            }

            string annaStatus = service.IsWorking
                ? $"Anna：{service.ActiveSite.DisplayName} · {Mathf.CeilToInt(service.RemainingSeconds)} 秒"
                : "Anna：待命";
            return
                "创业目标\n\n生产草药或铁矿\n出售库存赚取金币\n建造工会总部\n\n" +
                annaStatus;
        }

        private void CreateRuntimeMaterials()
        {
            runtimeMaterials.Add(CreateMaterial("FarmSoil", new Color(0.28f, 0.15f, 0.07f, 1f)));
            runtimeMaterials.Add(CreateMaterial("FarmCrop", new Color(0.25f, 0.62f, 0.18f, 1f)));
            runtimeMaterials.Add(CreateMaterial("MineRock", new Color(0.34f, 0.38f, 0.43f, 1f)));
            runtimeMaterials.Add(CreateMaterial("MineOre", new Color(0.34f, 0.67f, 0.82f, 1f)));
            runtimeMaterials.Add(CreateMaterial("GuildWall", new Color(0.76f, 0.67f, 0.49f, 1f)));
            runtimeMaterials.Add(CreateMaterial("GuildRoof", new Color(0.47f, 0.12f, 0.09f, 1f)));
            runtimeMaterials.Add(CreateMaterial("GuildWood", new Color(0.24f, 0.12f, 0.055f, 1f)));
            placementValidMaterial = CreateMaterial("PlacementValid", new Color(0.18f, 0.78f, 0.32f, 0.8f));
            placementInvalidMaterial = CreateMaterial("PlacementInvalid", new Color(0.88f, 0.16f, 0.12f, 0.8f));
            runtimeMaterials.Add(placementValidMaterial);
            runtimeMaterials.Add(placementInvalidMaterial);
        }

        private void CreateOpeningWorkSites()
        {
            CreateFarm(new Vector3(-12f, 0f, 8f));
            CreateMine(new Vector3(12f, 0f, 8f));
        }

        private void CreateFarm(Vector3 position)
        {
            GuildWorkSiteDefinition definition = sites["starter_farm"];
            GameObject root = new GameObject("StarterFarm");
            root.transform.SetParent(productionRoot, false);
            root.transform.position = position;

            CreatePrimitive(
                PrimitiveType.Cube,
                "Soil",
                root.transform,
                new Vector3(0f, 0.15f, 0f),
                new Vector3(8f, 0.3f, 8f),
                runtimeMaterials[0]);

            for (int row = -2; row <= 2; row++)
            {
                for (int column = -2; column <= 2; column++)
                {
                    CreatePrimitive(
                        PrimitiveType.Cube,
                        $"Crop_{row}_{column}",
                        root.transform,
                        new Vector3(row * 1.25f, 0.55f, column * 1.25f),
                        new Vector3(0.34f, 0.8f, 0.34f),
                        runtimeMaterials[1]);
                }
            }

            AddWorkSiteInteraction(
                root,
                definition,
                "种植草药并出售，为第一座工会建筑积累金币。",
                new Color(0.48f, 0.9f, 0.3f, 1f));
        }

        private void CreateMine(Vector3 position)
        {
            GuildWorkSiteDefinition definition = sites["surface_mine"];
            GameObject root = new GameObject("SurfaceMine");
            root.transform.SetParent(productionRoot, false);
            root.transform.position = position;

            CreatePrimitive(
                PrimitiveType.Cube,
                "RockBed",
                root.transform,
                new Vector3(0f, 0.15f, 0f),
                new Vector3(8f, 0.3f, 8f),
                runtimeMaterials[2]);

            Vector3[] rockPositions =
            {
                new Vector3(-2.2f, 1.0f, -1.4f),
                new Vector3(0f, 1.4f, 0.5f),
                new Vector3(2.1f, 0.8f, -1.1f),
                new Vector3(-1.1f, 0.7f, 2f),
                new Vector3(2.3f, 0.65f, 2f)
            };
            for (int i = 0; i < rockPositions.Length; i++)
            {
                CreatePrimitive(
                    PrimitiveType.Sphere,
                    $"OreRock_{i}",
                    root.transform,
                    rockPositions[i],
                    new Vector3(1.8f, 1.5f, 1.6f),
                    i == 1 ? runtimeMaterials[3] : runtimeMaterials[2]);
            }

            AddWorkSiteInteraction(
                root,
                definition,
                "开采铁矿并出售，为工会总部筹集建设资金。",
                new Color(0.35f, 0.78f, 1f, 1f));
        }

        private void AddWorkSiteInteraction(
            GameObject root,
            GuildWorkSiteDefinition definition,
            string description,
            Color highlightColor)
        {
            BoxCollider collider = root.AddComponent<BoxCollider>();
            collider.center = new Vector3(0f, 1f, 0f);
            collider.size = new Vector3(8f, 2.5f, 8f);
            GuildInteractable interactable = root.AddComponent<GuildInteractable>();
            interactable.Configure(definition.Id, definition.DisplayName, description, highlightColor);
            GuildWorkSite workSite = root.AddComponent<GuildWorkSite>();
            workSite.Configure(this, definition.Id);
            siteTransforms.Add(definition.Id, root.transform);
        }

        private GameObject CreatePlacementPreview()
        {
            GameObject root = new GameObject("GuildHallPlacementPreview");
            root.transform.SetParent(buildingRoot, false);
            CreatePrimitive(
                PrimitiveType.Cube,
                "Footprint",
                root.transform,
                new Vector3(0f, 0.12f, 0f),
                new Vector3(16f, 0.24f, 16f),
                placementValidMaterial);
            CreatePrimitive(
                PrimitiveType.Cube,
                "Volume",
                root.transform,
                new Vector3(0f, 2f, 0f),
                new Vector3(10f, 4f, 8f),
                placementValidMaterial);
            return root;
        }

        private void CreateGuildHall(Vector3 position)
        {
            GameObject root = new GameObject("GuildHall_Level1");
            root.transform.SetParent(buildingRoot, false);
            root.transform.position = position;

            CreatePrimitive(
                PrimitiveType.Cube,
                "Foundation",
                root.transform,
                new Vector3(0f, 0.25f, 0f),
                new Vector3(16f, 0.5f, 16f),
                runtimeMaterials[2]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "MainBody",
                root.transform,
                new Vector3(-1.5f, 2.25f, 0f),
                new Vector3(11f, 4f, 9f),
                runtimeMaterials[4]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "SideWing",
                root.transform,
                new Vector3(6f, 1.75f, 0.5f),
                new Vector3(4f, 3f, 7f),
                runtimeMaterials[4]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "MainRoof",
                root.transform,
                new Vector3(-1.5f, 4.75f, 0f),
                new Vector3(12.5f, 1.2f, 10.5f),
                runtimeMaterials[5]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "WingRoof",
                root.transform,
                new Vector3(6f, 3.75f, 0.5f),
                new Vector3(5f, 1f, 8f),
                runtimeMaterials[5]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "Door",
                root.transform,
                new Vector3(-1.5f, 1.55f, -4.7f),
                new Vector3(2.1f, 3f, 0.4f),
                runtimeMaterials[6]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "FrontStep",
                root.transform,
                new Vector3(-1.5f, 0.5f, -5.7f),
                new Vector3(4f, 0.5f, 2f),
                runtimeMaterials[6]);
            CreatePrimitive(
                PrimitiveType.Cylinder,
                "FlagPole",
                root.transform,
                new Vector3(3.5f, 6.2f, 0f),
                new Vector3(0.14f, 2.4f, 0.14f),
                runtimeMaterials[6]);
            CreatePrimitive(
                PrimitiveType.Cube,
                "GuildBanner",
                root.transform,
                new Vector3(4.2f, 7.3f, 0f),
                new Vector3(1.4f, 1.7f, 0.18f),
                runtimeMaterials[5]);

            BoxCollider collider = root.AddComponent<BoxCollider>();
            collider.center = new Vector3(0f, 2.5f, 0f);
            collider.size = new Vector3(16f, 6f, 16f);
            GuildInteractable interactable = root.AddComponent<GuildInteractable>();
            interactable.Configure(
                "guild_hall_level_1",
                "冒险者工会",
                "据点的第一座正式核心建筑。",
                new Color(1f, 0.74f, 0.22f, 1f));
            GuildHallEntrance entrance = root.AddComponent<GuildHallEntrance>();
            entrance.Configure(this);
        }

        private GameObject CreatePrimitive(
            PrimitiveType primitiveType,
            string objectName,
            Transform parent,
            Vector3 localPosition,
            Vector3 localScale,
            Material material)
        {
            GameObject result = GameObject.CreatePrimitive(primitiveType);
            result.name = objectName;
            result.transform.SetParent(parent, false);
            result.transform.localPosition = localPosition;
            result.transform.localScale = localScale;
            Renderer renderer = result.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            Collider collider = result.GetComponent<Collider>();
            if (collider != null)
            {
                collider.enabled = false;
            }

            return result;
        }

        private Material CreateMaterial(string materialName, Color color)
        {
            Shader shader = Shader.Find("Universal Render Pipeline/Lit");
            if (shader == null)
            {
                shader = Shader.Find("Standard");
            }

            Material material = new Material(shader)
            {
                name = materialName,
                hideFlags = HideFlags.DontSave
            };
            SetMaterialColor(material, color);
            return material;
        }

        private void SetPreviewMaterial(Material material)
        {
            Renderer[] renderers = placementPreview.GetComponentsInChildren<Renderer>();
            for (int i = 0; i < renderers.Length; i++)
            {
                renderers[i].sharedMaterial = material;
            }
        }

        private static void SetMaterialColor(Material material, Color color)
        {
            if (material.HasProperty("_BaseColor"))
            {
                material.SetColor("_BaseColor", color);
            }

            if (material.HasProperty("_Color"))
            {
                material.SetColor("_Color", color);
            }
        }

        private void MoveAnnaToSite(string siteId)
        {
            if (annaSceneRoot == null || !siteTransforms.TryGetValue(siteId, out Transform siteTransform))
            {
                return;
            }

            Vector3 workPosition = siteTransform.position + new Vector3(0f, 0f, -4.8f);
            workPosition.y = annaHomePosition.y;
            annaSceneRoot.position = workPosition;
            annaSceneRoot.LookAt(new Vector3(siteTransform.position.x, workPosition.y, siteTransform.position.z));
        }

        private void ReturnAnnaHome()
        {
            if (annaSceneRoot == null)
            {
                return;
            }

            annaSceneRoot.position = annaHomePosition;
            annaSceneRoot.rotation = annaHomeRotation;
        }

        private static string GetResourceName(GuildResourceType resourceType)
        {
            switch (resourceType)
            {
                case GuildResourceType.Herb:
                    return "草药";
                case GuildResourceType.Iron:
                    return "铁矿";
                case GuildResourceType.Wood:
                    return "木材";
                case GuildResourceType.Stone:
                    return "石料";
                default:
                    return "金币";
            }
        }

        private static float HorizontalDistance(Vector3 left, Vector3 right)
        {
            float x = left.x - right.x;
            float z = left.z - right.z;
            return Mathf.Sqrt(x * x + z * z);
        }

        private static bool IsGroundLike(Transform target)
        {
            for (Transform current = target; current != null; current = current.parent)
            {
                if (current.name == "dixing"
                    || current.name == "Ground"
                    || current.name == "LandRoot"
                    || current.name.StartsWith("MVP_Ground", StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }

        private static Transform FindSceneTransform(string objectName)
        {
            GameObject result = GameObject.Find(objectName);
            return result != null ? result.transform : null;
        }

        private static Transform FindOrCreateChild(Transform parent, string childName)
        {
            if (parent == null)
            {
                return null;
            }

            Transform child = parent.Find(childName);
            if (child != null)
            {
                return child;
            }

            GameObject childObject = new GameObject(childName);
            childObject.transform.SetParent(parent, false);
            return childObject.transform;
        }
    }
}
