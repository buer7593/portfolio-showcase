using UnityEngine;

namespace AdventurerGuild.Core.Bootstrap
{
    public sealed class BootScenePlaceholder : MonoBehaviour
    {
        private void Start()
        {
            Debug.Log("Boot scene placeholder. 后续这里会初始化 GameBootstrap、配置和存档。");
        }
    }
}
