using System;

namespace ImageObjectSizeEstimator
{
    [Serializable]
    public sealed class EstimateResponse
    {
        public string objectName { get; set; }
        public string summary { get; set; }
        public string estimateMethod { get; set; }
        public DimensionEstimate dimensionsCm { get; set; }
        public int confidence { get; set; }
        public string confidenceReason { get; set; }
        public string[] assumptions { get; set; }
        public string[] warnings { get; set; }
    }

    [Serializable]
    public sealed class DimensionEstimate
    {
        public DimensionRange width { get; set; }
        public DimensionRange height { get; set; }
        public DimensionRange depth { get; set; }
    }

    [Serializable]
    public sealed class DimensionRange
    {
        public double best { get; set; }
        public double min { get; set; }
        public double max { get; set; }
    }

    [Serializable]
    public sealed class ChatCompletionResponse
    {
        public ChatChoice[] choices { get; set; }
    }

    [Serializable]
    public sealed class ChatChoice
    {
        public ChatMessage message { get; set; }
    }

    [Serializable]
    public sealed class ChatMessage
    {
        public string content { get; set; }
    }

    [Serializable]
    public sealed class AppSettings
    {
        public string endpoint { get; set; }
        public string model { get; set; }
        public string encryptedApiKey { get; set; }
    }
}
