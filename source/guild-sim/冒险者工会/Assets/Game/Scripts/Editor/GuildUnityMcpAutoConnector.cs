using System;
using System.Net.Sockets;
using System.Threading.Tasks;
using MCPForUnity.Editor.Services;
using UnityEditor;
using UnityEngine;

/// <summary>
/// Keeps the Unity-side MCP websocket session connected when the local HTTP bridge is already online.
/// </summary>
[InitializeOnLoad]
public static class GuildUnityMcpAutoConnector
{
    private const string UseHttpTransportKey = "MCPForUnity.UseHttpTransport";
    private const string HttpTransportScopeKey = "MCPForUnity.HttpTransportScope";
    private const string HttpBaseUrlKey = "MCPForUnity.HttpUrl";
    private const string LocalBridgeUrl = "http://127.0.0.1:8080";
    private const string LocalBridgeHost = "127.0.0.1";
    private const int LocalBridgePort = 8080;
    private const double InitialDelaySeconds = 3.0;
    private const double RetryDelaySeconds = 5.0;

    private static bool isStarting;
    private static double nextAttemptTime;

    static GuildUnityMcpAutoConnector()
    {
        EditorApplication.delayCall += ScheduleInitialConnect;
    }

    private static void ScheduleInitialConnect()
    {
        ScheduleNextAttempt(InitialDelaySeconds);
    }

    private static void ScheduleNextAttempt(double delaySeconds)
    {
        nextAttemptTime = EditorApplication.timeSinceStartup + delaySeconds;
        EditorApplication.update -= Tick;
        EditorApplication.update += Tick;
    }

    private static void Tick()
    {
        if (isStarting || EditorApplication.isCompiling || EditorApplication.isUpdating)
        {
            return;
        }

        if (EditorApplication.timeSinceStartup < nextAttemptTime)
        {
            return;
        }

        EditorApplication.update -= Tick;
        _ = TryConnectAsync();
    }

    private static async Task TryConnectAsync()
    {
        if (isStarting)
        {
            return;
        }

        isStarting = true;

        try
        {
            EditorPrefs.SetBool(UseHttpTransportKey, true);
            EditorPrefs.SetString(HttpTransportScopeKey, "local");
            EditorPrefs.SetString(HttpBaseUrlKey, LocalBridgeUrl);

            if (!CanConnectToLocalBridge())
            {
                Debug.Log("[GuildUnityMcpAutoConnector] Unity MCP HTTP bridge is not listening on 127.0.0.1:8080 yet; retrying.");
                ScheduleNextAttempt(RetryDelaySeconds);
                return;
            }

            if (MCPServiceLocator.Bridge.IsRunning)
            {
                Debug.Log("[GuildUnityMcpAutoConnector] Unity MCP websocket session is already running.");
                return;
            }

            bool started = await MCPServiceLocator.Bridge.StartAsync();
            if (started)
            {
                Debug.Log("[GuildUnityMcpAutoConnector] Unity MCP websocket session connected.");
            }
            else
            {
                Debug.LogWarning("[GuildUnityMcpAutoConnector] Failed to connect Unity MCP websocket session.");
                ScheduleNextAttempt(RetryDelaySeconds);
            }
        }
        catch (Exception ex)
        {
            Debug.LogWarning($"[GuildUnityMcpAutoConnector] Auto-connect failed: {ex.Message}");
            ScheduleNextAttempt(RetryDelaySeconds);
        }
        finally
        {
            isStarting = false;
        }
    }

    private static bool CanConnectToLocalBridge()
    {
        try
        {
            using var client = new TcpClient();
            IAsyncResult result = client.BeginConnect(LocalBridgeHost, LocalBridgePort, null, null);
            bool connected = result.AsyncWaitHandle.WaitOne(TimeSpan.FromMilliseconds(250));
            if (!connected)
            {
                return false;
            }

            client.EndConnect(result);
            return client.Connected;
        }
        catch
        {
            return false;
        }
    }
}
