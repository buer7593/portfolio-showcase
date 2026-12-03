using System;

namespace TripoSmartMesh.Editor
{
    internal enum TripoApiProvider
    {
        TripoOfficial = 0,
        PoyoAi = 1
    }

    [Serializable]
    internal sealed class TripoUploadResponse
    {
        public int code;
        public TripoUploadData data;
        public string message;
    }

    [Serializable]
    internal sealed class TripoUploadData
    {
        public string file_token;
        public string image_token;
    }

    [Serializable]
    internal sealed class TripoTaskCreateResponse
    {
        public int code;
        public TripoTaskCreateData data;
        public string message;
    }

    [Serializable]
    internal sealed class TripoTaskCreateData
    {
        public string task_id;
    }

    [Serializable]
    internal sealed class PoyoUploadResponse
    {
        public bool success;
        public int code;
        public string msg;
        public PoyoUploadData data;
    }

    [Serializable]
    internal sealed class PoyoUploadData
    {
        public string file_url;
        public string download_url;
        public string file_name;
    }

    [Serializable]
    internal sealed class PoyoTaskResponse
    {
        public int code;
        public PoyoTaskData data;
        public string message;
        public string raw_json;
    }

    [Serializable]
    internal sealed class PoyoTaskData
    {
        public string task_id;
        public string status;
        public int progress;
        public string error_message;
        public PoyoTaskFile[] files;
    }

    [Serializable]
    internal sealed class PoyoTaskFile
    {
        public string label;
        public string file_url;
        public string file_type;
        public string format;
        public string content_type;
        public string file_name;
        public long file_size;
    }

    [Serializable]
    internal sealed class TripoTaskResponse
    {
        public int code;
        public TripoTaskData data;
        public string message;
        public string raw_json;
    }

    [Serializable]
    internal sealed class TripoTaskData
    {
        public string task_id;
        public string type;
        public string status;
        public int progress;
        public int queuing_num;
        public int running_left_time;
        public int consumed_credit;
        public TripoTaskOutput output;
        public TripoTaskResult result;
        public string thumbnail;
    }

    [Serializable]
    internal sealed class TripoTaskOutput
    {
        public string model;
        public string base_model;
        public string rendered_image;
    }

    [Serializable]
    internal sealed class TripoTaskResult
    {
        public TripoResultFile model;
        public TripoResultFile base_model;
        public TripoResultFile rendered_image;
    }

    [Serializable]
    internal sealed class TripoResultFile
    {
        public string type;
        public string url;
    }

    internal sealed class TripoGenerationResult
    {
        public string TaskId;
        public string SourceTaskId;
        public string ModelPath;
        public string PreviewPath;
        public string ModelUrl;
        public TripoApiProvider ApiProvider;
        public string UnityModelAssetPath;
        public string UnityPrefabPath;
        public TripoTaskResponse FinalResponse;
    }
}
