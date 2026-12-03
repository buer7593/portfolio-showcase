using System;
using AdventurerGuild.Gameplay.Tasks;
using UnityEngine;

namespace AdventurerGuild.Data.Configs
{
    public static class GuildTaskCatalogLoader
    {
        public static GuildTaskDefinition LoadFirst(TextAsset catalogAsset)
        {
            if (catalogAsset == null)
            {
                throw new ArgumentNullException(nameof(catalogAsset));
            }

            return LoadFirst(catalogAsset.text);
        }

        public static GuildTaskDefinition LoadFirst(string json)
        {
            if (string.IsNullOrWhiteSpace(json))
            {
                throw new ArgumentException("Task catalog json is required.", nameof(json));
            }

            GuildTaskCatalogDto catalog = JsonUtility.FromJson<GuildTaskCatalogDto>(json);
            if (catalog == null || catalog.tasks == null || catalog.tasks.Length == 0)
            {
                throw new InvalidOperationException("Task catalog must contain at least one task.");
            }

            GuildTaskDefinitionDto firstTask = catalog.tasks[0];
            return new GuildTaskDefinition(
                firstTask.id,
                firstTask.displayName,
                firstTask.description,
                firstTask.durationSeconds,
                firstTask.goldReward,
                firstTask.successRate);
        }

        [Serializable]
        private sealed class GuildTaskCatalogDto
        {
            public GuildTaskDefinitionDto[] tasks;
        }

        [Serializable]
        private sealed class GuildTaskDefinitionDto
        {
            public string id;
            public string displayName;
            public string description;
            public float durationSeconds;
            public int goldReward;
            public float successRate;
        }
    }
}
