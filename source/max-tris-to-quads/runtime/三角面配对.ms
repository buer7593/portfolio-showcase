-- Geometry/map export for ILP triangle pairing. All channels, including vertex colors.
global XxOT_ExportTopology
fn XxOT_ExportTopology obj path =
(
    local ss=stringStream ""
    fn writeInts ss values =
    (
        format "[" to:ss
        for i=1 to values.count do (if i>1 do format "," to:ss; format "%" values[i] to:ss)
        format "]" to:ss
    )
    format "{\"vertices\":[" to:ss
    for i=1 to polyop.getNumVerts obj do
    (
        if i>1 do format "," to:ss
        local p=in coordsys local (polyop.getVert obj i)
        format "[%,%,%]" (formattedPrint p.x format:".9g") (formattedPrint p.y format:".9g") (formattedPrint p.z format:".9g") to:ss
    )
    format "],\"faces\":[" to:ss
    for f=1 to polyop.getNumFaces obj do
    (
        if f>1 do format "," to:ss
        format "{\"verts\":" to:ss
        writeInts ss (polyop.getFaceVerts obj f)
        format ",\"material\":%,\"smooth\":%}" (polyop.getFaceMatID obj f) (polyop.getFaceSmoothGroup obj f) to:ss
    )
    format "],\"edges\":[" to:ss
    for e=1 to polyop.getNumEdges obj do
    (
        if e>1 do format "," to:ss
        writeInts ss (polyop.getEdgeVerts obj e)
    )
    format "],\"maps\":{" to:ss
    local first=true
    for channel=-2 to (polyop.getNumMaps obj - 1) do
    (
        if polyop.getMapSupport obj channel do
        (
            if not first do format "," to:ss
            first=false
            format "\"%\":{\"vertices\":[" channel to:ss
            for i=1 to polyop.getNumMapVerts obj channel do
            (
                if i>1 do format "," to:ss
                local p=polyop.getMapVert obj channel i
                format "[%,%,%]" (formattedPrint p.x format:".9g") (formattedPrint p.y format:".9g") (formattedPrint p.z format:".9g") to:ss
            )
            format "],\"faces\":[" to:ss
            for f=1 to polyop.getNumFaces obj do
            (
                if f>1 do format "," to:ss
                writeInts ss (polyop.getMapFace obj channel f)
            )
            format "]}" to:ss
        )
    )
    format "}}" to:ss
    (dotNetClass "System.IO.File").WriteAllText path (ss as string) (dotNetObject "System.Text.UTF8Encoding" false)
    path
)

global XxOT_BuildPairing
global XxOT_RunPairing
global XxOT_RepairTarget
global XxOT_ProjectRoot
global XxOT_LogRoot
global XxOT_Busy=false

fn XxOT_Count obj =
(
    local tris=0
    local quads=0
    for i=1 to polyop.getNumFaces obj do
    (
        local deg=polyop.getFaceDeg obj i
        if deg==3 do tris+=1
        if deg==4 do quads+=1
    )
    #(polyop.getNumFaces obj,polyop.getNumEdges obj,tris,quads)
)

fn XxOT_Python args logPath =
(
    local psi=dotNetObject "System.Diagnostics.ProcessStartInfo"
    psi.FileName="python"
    psi.Arguments=args
    psi.WorkingDirectory=XxOT_ProjectRoot
    psi.UseShellExecute=false
    psi.CreateNoWindow=true
    psi.EnvironmentVariables.set_Item "PYTHONIOENCODING" "utf-8"
    psi.EnvironmentVariables.set_Item "PYTHONDONTWRITEBYTECODE" "1"
    psi.RedirectStandardOutput=true
    psi.RedirectStandardError=true
    local proc=dotNetObject "System.Diagnostics.Process"
    proc.StartInfo=psi
    proc.Start()
    local stdout=proc.StandardOutput.ReadToEndAsync()
    local stderr=proc.StandardError.ReadToEndAsync()
    -- CBC has its own 60-second limit. Leave time for input/output and cleanup.
    if not (proc.WaitForExit 90000) do
    (
        proc.Kill()
        proc.WaitForExit()
        proc.Dispose()
        throw "计算超过 90 秒，原对象未修改。"
    )
    local logText=(stdout.Result as string)+(stderr.Result as string)
    (dotNetClass "System.IO.File").WriteAllText logPath logText (dotNetObject "System.Text.UTF8Encoding" false)
    local code=proc.ExitCode
    proc.Dispose()
    if code!=0 do throw ("配对计算失败，原对象未修改。日志："+logPath)
    logText
)

fn XxOT_BuildPairing source protect:true =
(
    local candidate=undefined
    try
    (
        candidate=copy source
        candidate.name=uniqueName "__XxOT_Pairing_"
        convertToPoly candidate
        local before=XxOT_Count candidate
        local runId=(dotNetClass "System.Guid").NewGuid()
        local folder=XxOT_LogRoot+"\\"+(runId.ToString())
        makeDir folder all:true
        local sourcePath=folder+"\\source.json"
        local outputPath=folder+"\\result.json"
        XxOT_ExportTopology candidate sourcePath
        local args="\""+XxOT_ProjectRoot+"\\python_core\\optimized_tris.py\" \""+sourcePath+"\" \""+outputPath+"\""
        if not protect do args+=" --upstream"
        XxOT_Python args (folder+"\\solve.log")
        local raw=(dotNetClass "System.IO.File").ReadAllText (folder+"\\result.edges")
        local edges=#{}
        for item in filterString raw "," do edges[item as integer]=true
        if edges.numberSet>0 do
        (
            select candidate
            max modify mode
            modPanel.setCurrentObject candidate.baseObject
            subObjectLevel=2
            polyop.setEdgeSelection candidate edges
            candidate.EditablePoly.Remove selLevel:#Edge
            update candidate
            XxOT_RepairTarget=candidate
            fileIn (folder+"\\result.repair.ms") quiet:true
            XxOT_RepairTarget=undefined
        )
        local actualPath=folder+"\\actual.json"
        XxOT_ExportTopology candidate actualPath
        XxOT_Python (args+" --verify \""+actualPath+"\"") (folder+"\\verify.log")
        local after=XxOT_Count candidate
        local info="模式："+(if protect then "保护边界" else "原项目规则")+"\n"
        info+="三角面："+(before[3] as string)+" → "+(after[3] as string)+"\n"
        info+="新增四边面："+((after[4]-before[4]) as string)+"\n"
        info+=(dotNetClass "System.IO.File").ReadAllText (folder+"\\result.diagnostic.txt")
        info+="结果数据校验通过。\n记录："+folder+"\n"
        #(candidate,info,before,after,folder)
    )
    catch
    (
        XxOT_RepairTarget=undefined
        if isValidNode candidate do delete candidate
        throw()
    )
)

fn XxOT_RunPairing preview protect:true =
(
    if XxOT_Busy do return "正在计算，请等待本次完成。"
    local saved=selection as array
    if saved.count==0 do return "请先选择几何体。"
    if subObjectLevel!=0 do return "请退出子对象层级后运行；本工具处理所选整个对象。"
    local mode=getCommandPanelTaskMode()
    local current=modPanel.getCurrentObject()
    local report=""
    local results=#()
    XxOT_Busy=true
    -- Prepare and validate on disposable copies, without polluting the undo stack.
    for obj in saved do
    (
        local candidate=undefined
        try
        (
            if superclassof obj!=GeometryClass do throw "请选择几何体。"
            local built=undefined
            undo off (built=XxOT_BuildPairing obj protect:protect)
            candidate=built[1]
            report+=obj.name+"\n"+built[2]+"\n"
            if preview or built[3][3]==built[4][3] then
            (
                undo off (delete candidate)
                candidate=undefined
                append results obj
            )
            else
            (
                -- Commit a fresh copy in one undo transaction. The solver's
                -- temporary nodes never appear when the user presses Ctrl+Z.
                undo "优化三角面（ILP，保留原件）" on
                (
                    local final=copy candidate
                    final.name=uniqueName (obj.name+"_优化四边面")
                    final.isHidden=false
                    obj.isHidden=true
                    append results final
                )
                undo off (delete candidate)
                candidate=undefined
            )
        )
        catch
        (
            report+="失败："+getCurrentException()+"\n"
            if isValidNode candidate do (undo off (delete candidate))
            append results obj
        )
    )
    if preview then select saved else select results
    try
    (
        setCommandPanelTaskMode mode:mode
        if preview and mode==#modify and current!=undefined do modPanel.setCurrentObject current
        subObjectLevel=0
    )catch()
    XxOT_Busy=false
    report
)

