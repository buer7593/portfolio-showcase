using System;
using UnityEditor;
using UnityEngine;
using CoplayUnityMcpBridge = UnityMcpBridge.Editor.UnityMcpBridge;
using CoplayPortManager = UnityMcpBridge.Editor.Helpers.PortManager;

[InitializeOnLoad]
internal static class UnityMcpSessionAutoRestarter
{
    private const double InitialCheckDelaySeconds = 2.0;
    private const double CheckIntervalSeconds = 10.0;

    private static double _nextCheckTime;

    static UnityMcpSessionAutoRestarter()
    {
        if (AssetDatabase.IsAssetImportWorkerProcess())
        {
            StopBridgeInsideAssetImportWorker();
            return;
        }

        _nextCheckTime = EditorApplication.timeSinceStartup + InitialCheckDelaySeconds;
        EditorApplication.update += Tick;
    }

    private static void StopBridgeInsideAssetImportWorker()
    {
        try
        {
            if (!CoplayUnityMcpBridge.IsRunning)
            {
                return;
            }

            CoplayUnityMcpBridge.Stop();
            Debug.Log("Codex local monitor stopped Unity MCP inside an AssetImportWorker.");
        }
        catch (Exception ex)
        {
            Debug.LogWarning($"Unity MCP AssetImportWorker cleanup failed: {ex.Message}");
        }
    }

    private static void Tick()
    {
        if (EditorApplication.isCompiling || EditorApplication.isUpdating)
        {
            return;
        }

        if (EditorApplication.timeSinceStartup < _nextCheckTime)
        {
            return;
        }

        _nextCheckTime = EditorApplication.timeSinceStartup + CheckIntervalSeconds;

        bool isRunning = CoplayUnityMcpBridge.IsRunning;
        int currentPort = CoplayUnityMcpBridge.GetCurrentPort();
        CoplayPortManager.PortConfig storedConfig = CoplayPortManager.GetStoredPortConfig();
        bool registryMatchesMainBridge =
            storedConfig != null && storedConfig.unity_port == currentPort;

        if (isRunning && registryMatchesMainBridge)
        {
            return;
        }

        try
        {
            string reason = isRunning
                ? $"the registry points to {storedConfig?.unity_port.ToString() ?? "no port"} while the main bridge uses {currentPort}"
                : "the main bridge is stopped";
            Debug.Log($"Codex local monitor detected that {reason}. Republishing the main Unity MCP bridge.");
            CoplayUnityMcpBridge.StartAutoConnect();

            CoplayPortManager.PortConfig repairedConfig = CoplayPortManager.GetStoredPortConfig();
            if (
                !CoplayUnityMcpBridge.IsRunning
                || repairedConfig == null
                || repairedConfig.unity_port != CoplayUnityMcpBridge.GetCurrentPort()
            )
            {
                Debug.LogWarning("Codex local monitor could not publish a healthy main Unity MCP bridge.");
            }
        }
        catch (Exception ex)
        {
            Debug.LogWarning($"Unity MCP local bridge auto-restarter failed: {ex.Message}");
        }
    }
}
