/* Max adapter for Optimized Tris to Quads Converter. Version 3.0.2. */
global XxOT_ShowDialog
global XxOT_RunQuick
global XxOT_Rollout
global XxOT_Version="3.0.2"
global XxOT_ProjectRoot
global XxOT_LogRoot
global XxOT_SourceFile=getSourceFileName()
global XxOT_SilentInstall
global XxOT_TestLoad
if XxOT_SilentInstall==undefined do XxOT_SilentInstall=false
if XxOT_TestLoad==undefined do XxOT_TestLoad=false
XxOT_ProjectRoot=getFilenamePath XxOT_SourceFile
(
    local config=XxOT_ProjectRoot+"project-root.txt"
    local originalRoot=XxOT_ProjectRoot
    if doesFileExist config do originalRoot=(dotNetClass "System.IO.File").ReadAllText config
    XxOT_LogRoot=originalRoot+"\\runtime\\runs"
    fileIn (XxOT_ProjectRoot+"runtime\\三角面配对.ms") quiet:true
)

fn XxOT_ShowDialog =
(
    try(destroyDialog XxOT_Rollout)catch()
    rollout XxOT_Rollout "优化三角面 3.0.2" width:440 height:410
    (
        label engineLabel "Optimized Tris to Quads · 全局三角面配对" align:#left
        radioButtons modeRadio "配对规则" labels:#("保护边界（推荐）","原项目规则") default:1 columns:2
        label modeLabel "保护 UV 接缝、材质和光滑组；限制凹面和大折角。" align:#left
        label warningLabel "原项目规则合并更多，但可能跨接缝、硬边并改变表面。" align:#left
        label scopeLabel "处理所选整个对象；生成新对象，原对象隐藏保留。" align:#left
        button previewButton "预览统计（不改变原模型）" width:410 height:28
        button runButton "优化选中对象" width:410 height:34
        editText statsText "" width:410 height:160 readOnly:true
        label undoLabel "Ctrl+Z 撤销；已有四边面保留。需要 Python 3.10+。" align:#left
        fn runPairing preview =
        (
            previewButton.enabled=false
            runButton.enabled=false
            statsText.text="正在计算，每个对象的求解上限为 60 秒……"
            windows.processPostedMessages()
            try(statsText.text=XxOT_RunPairing preview protect:(modeRadio.state==1))
            catch(statsText.text="失败："+getCurrentException())
            previewButton.enabled=true
            runButton.enabled=true
        )
        on previewButton pressed do runPairing true
        on runButton pressed do runPairing false
        on XxOT_Rollout open do statsText.text="已替换为 Optimized Tris to Quads 配对算法。\n先预览，再检查合并后的形状和贴图。\n顶点位置不移动；非共面区域及贴图内部插值仍可能变化。"
    )
    createDialog XxOT_Rollout
)
fn XxOT_RunQuick = XxOT_ShowDialog()

macroScript XxOptimizeTriangles
category:"XxTools"
toolTip:"优化三角面"
buttonText:"优化三角面"
Icon:#("XxToolsToolbar",6)
(
    on execute do
    (
        global XxOT_SilentInstall=true
        global XxOT_TestLoad=false
        fileIn ((getDir #userScripts)+"\\XxOptimizeTriangles\\OptimizeTrianglesRuntime.ms") quiet:true
        if ::XxOT_ShowDialog == undefined do throw "优化三角面运行脚本未完成初始化。"
        ::XxOT_ShowDialog()
    )
)
macroScript XxOptimizeTrianglesQuick
category:"XxTools"
toolTip:"优化三角面"
buttonText:"优化三角面"
(
    on execute do macros.run "XxTools" "XxOptimizeTriangles"
)

fn XxOT_Install =
(
    local runtimeDir=(getDir #userScripts)+"\\XxOptimizeTriangles\\"
    local runtime=runtimeDir+"OptimizeTrianglesRuntime.ms"
    if toLower XxOT_SourceFile==toLower runtime do return runtime
    local io=dotNetClass "System.IO.File"
    local directory=dotNetClass "System.IO.Directory"
    local utf8=dotNetObject "System.Text.UTF8Encoding" true
    local runId=(dotNetClass "System.Guid").NewGuid()
    local backup=XxOT_ProjectRoot+"audit\\installed_before_3.0_"+(runId.ToString())+"\\"
    makeDir backup all:true
    fn deployFile source target backupPath =
    (
        local io=dotNetClass "System.IO.File"
        makeDir (getFilenamePath target) all:true
        if doesFileExist target do
        (
            makeDir (getFilenamePath backupPath) all:true
            io.Copy target backupPath true
        )
        io.Copy source target true
    )
    deployFile XxOT_SourceFile runtime (backup+"OptimizeTrianglesRuntime.ms")
    for relative in #("runtime\\三角面配对.ms","python_core\\optimized_tris.py","python_core\\requirements.txt") do
        deployFile (XxOT_ProjectRoot+relative) (runtimeDir+relative) (backup+relative)
    for sub in #("python_core\\vendor","third_party") do
    (
        local sourceDir=XxOT_ProjectRoot+sub
        local paths=directory.GetFiles sourceDir "*" (dotNetClass "System.IO.SearchOption").AllDirectories
        for path in paths do
        (
            local full=path as string
            if not matchPattern full pattern:"*__pycache__*" do
            (
                local relative=sub+substring full (sourceDir.count+1) -1
                deployFile full (runtimeDir+relative) (backup+relative)
            )
        )
    )
    for obsolete in #("runtime\\增强四边化.ms","python_core\\native_refine.py") do
    (
        local oldPath=runtimeDir+obsolete
        if doesFileExist oldPath do
        (
            makeDir (getFilenamePath (backup+obsolete)) all:true
            io.Copy oldPath (backup+obsolete) true
            io.Delete oldPath
        )
    )
    if doesFileExist (runtimeDir+"project-root.txt") do io.Copy (runtimeDir+"project-root.txt") (backup+"project-root.txt") true
    io.WriteAllText (runtimeDir+"project-root.txt") XxOT_ProjectRoot utf8
    local startup=(getDir #userStartupScripts)+"\\OptimizeTrianglesStartup.ms"
    if doesFileExist startup do io.Copy startup (backup+"OptimizeTrianglesStartup.ms") true
    local content="try(fileIn @\""+runtime+"\" quiet:true)catch(format \"XxOT startup failed: %\\n\" (getCurrentException()))\n"
    makeDir (getFilenamePath startup) all:true
    io.WriteAllText startup content utf8
    if not XxOT_SilentInstall do XxOT_ShowDialog()
    runtime
)
if not XxOT_TestLoad and not (matchPattern XxOT_SourceFile pattern:"*OptimizeTrianglesRuntime.ms") do XxOT_Install()
