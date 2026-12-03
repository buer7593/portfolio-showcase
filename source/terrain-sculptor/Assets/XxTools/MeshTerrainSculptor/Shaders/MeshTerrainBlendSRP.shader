Shader "XxTools/MeshTerrainBlendSRP"
{
    Properties { _ControlMap("Control Map",2D)="red"{} _Layer0("Layer 0",2D)="white"{} _Layer1("Layer 1",2D)="white"{} _Layer2("Layer 2",2D)="white"{} _Layer3("Layer 3",2D)="white"{} _UseVertexColor("Use Vertex Color",Float)=0 }
    SubShader { Tags { "RenderType"="Opaque" "RenderPipeline"="UniversalPipeline" }
        Pass { Name "SRPDefaultUnlit" Tags { "LightMode"="SRPDefaultUnlit" }
        HLSLPROGRAM
        #pragma vertex vert
        #pragma fragment frag
        #include "UnityCG.cginc"
        sampler2D _ControlMap,_Layer0,_Layer1,_Layer2,_Layer3; float _UseVertexColor;
        struct a{float4 vertex:POSITION;float2 uv:TEXCOORD0;float4 color:COLOR;}; struct v{float4 pos:SV_POSITION;float2 uv:TEXCOORD0;float4 color:COLOR;};
        v vert(a i){v o;o.pos=UnityObjectToClipPos(i.vertex);o.uv=i.uv;o.color=i.color;return o;}
        float4 frag(v i):SV_Target{float4 w=lerp(tex2D(_ControlMap,i.uv),i.color,saturate(_UseVertexColor));return tex2D(_Layer0,i.uv)*w.r+tex2D(_Layer1,i.uv)*w.g+tex2D(_Layer2,i.uv)*w.b+tex2D(_Layer3,i.uv)*w.a;}
        ENDHLSL }
    }
}
