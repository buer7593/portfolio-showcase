using System;
using UnityEngine;

namespace XxTools.GlobalColorGradingTool.Editor
{
    [Serializable]
    public struct GlobalColorGradingSettings
    {
        private const float DefaultEpsilon = 0.0001f;

        [Range(-0.5f, 0.5f)] public float Brightness;
        [Range(-1f, 1f)] public float Contrast;
        [Range(-1f, 1f)] public float Saturation;
        [Range(-180f, 180f)] public float Hue;
        [Range(-1f, 1f)] public float Temperature;
        [Range(-1f, 1f)] public float Tint;
        [Range(-0.75f, 0.75f)] public float Gamma;
        [Range(-0.5f, 0.5f)] public float Shadows;
        [Range(-0.5f, 0.5f)] public float Midtones;
        [Range(-0.5f, 0.5f)] public float Highlights;

        public static GlobalColorGradingSettings Default
        {
            get
            {
                return new GlobalColorGradingSettings
                {
                    Brightness = 0f,
                    Contrast = 0f,
                    Saturation = 0f,
                    Hue = 0f,
                    Temperature = 0f,
                    Tint = 0f,
                    Gamma = 0f,
                    Shadows = 0f,
                    Midtones = 0f,
                    Highlights = 0f
                };
            }
        }

        public bool IsDefault
        {
            get { return !HasAdjustments; }
        }

        public bool HasAdjustments
        {
            get
            {
                return Mathf.Abs(Brightness) > DefaultEpsilon
                    || Mathf.Abs(Contrast) > DefaultEpsilon
                    || Mathf.Abs(Saturation) > DefaultEpsilon
                    || Mathf.Abs(Hue) > DefaultEpsilon
                    || Mathf.Abs(Temperature) > DefaultEpsilon
                    || Mathf.Abs(Tint) > DefaultEpsilon
                    || Mathf.Abs(Gamma) > DefaultEpsilon
                    || Mathf.Abs(Shadows) > DefaultEpsilon
                    || Mathf.Abs(Midtones) > DefaultEpsilon
                    || Mathf.Abs(Highlights) > DefaultEpsilon;
            }
        }
    }

    public sealed class GlobalColorAdjustmentState : ScriptableObject
    {
        [SerializeField] private GlobalColorGradingSettings settings = GlobalColorGradingSettings.Default;

        public GlobalColorGradingSettings Settings
        {
            get { return settings; }
            set { settings = value; }
        }

        public void ResetDefaults()
        {
            settings = GlobalColorGradingSettings.Default;
        }
    }
}
