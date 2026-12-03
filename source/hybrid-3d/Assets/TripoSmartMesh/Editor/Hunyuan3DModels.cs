using System;

namespace TripoSmartMesh.Editor
{
    [Serializable]
    internal sealed class HunyuanSubmitResponse
    {
        public string JobId;
        public string job_id;
        public string RequestId;
        public HunyuanSubmitResponseData Response;
    }

    [Serializable]
    internal sealed class HunyuanSubmitResponseData
    {
        public string JobId;
        public string job_id;
        public string RequestId;
        public string ErrorCode;
        public string ErrorMessage;
        public HunyuanError Error;
    }

    [Serializable]
    internal sealed class HunyuanQueryResponse
    {
        public string JobId;
        public string job_id;
        public string Status;
        public string ErrorCode;
        public string ErrorMessage;
        public string RequestId;
        public HunyuanFile3D[] ResultFile3Ds;
        public string[] ResultImage3Ds;
        public HunyuanQueryResponseData Response;
        public string raw_json;
    }

    [Serializable]
    internal sealed class HunyuanQueryResponseData
    {
        public string JobId;
        public string job_id;
        public string Status;
        public string ErrorCode;
        public string ErrorMessage;
        public string RequestId;
        public HunyuanFile3D[] ResultFile3Ds;
        public string[] ResultImage3Ds;
        public HunyuanError Error;
    }

    [Serializable]
    internal sealed class HunyuanFile3D
    {
        public string Type;
        public string FileType;
        public string FileUrl;
        public string Url;
        public string PreviewImageUrl;
        public string FileName;
    }

    [Serializable]
    internal sealed class HunyuanError
    {
        public string Code;
        public string Message;
    }

    internal sealed class HunyuanGenerationResult
    {
        public string JobId;
        public string ModelPath;
        public string PreviewPath;
        public string ModelUrl;
        public string UnityModelAssetPath;
        public string UnityPrefabPath;
        public string SubmitPayload;
        public HunyuanQueryResponse FinalResponse;
    }

    internal sealed class HunyuanGenerationOptions
    {
        public string Model = "3.1";
        public string Prompt;
        public string ImageBase64;
        public string ImageUrl;
        public HunyuanViewImageInput[] MultiViewImages = Array.Empty<HunyuanViewImageInput>();
        public bool EnablePbr;
        public bool UseFaceCount;
        public int FaceCount = 500000;
        public string GenerateType = "Normal";
        public string PolygonType = "triangle";
        public bool UsePreferredFormat;
        public string PreferredFormat = "GLB";
        public bool TexturePaint;
        public bool LowPolyTopology;
        public bool UvUnwrap;
        public string ReduceFaceLevel = "medium";
    }

    internal sealed class HunyuanViewImageInput
    {
        public string ViewType;
        public string ViewImageBase64;
        public string ViewImageUrl;
    }
}
