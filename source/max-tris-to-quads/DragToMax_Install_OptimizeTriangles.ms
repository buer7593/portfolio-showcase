/*
Optimize Triangles - 3ds Max standalone tool.

Usage:
1. In 3ds Max: Scripting > Run Script... > choose this file.
2. Or drag this file into 3ds Max.
3. Add toolbar button from category: XxTools, command: 优化三角面.

This tool only processes the current selection. It does not export FBX,
does not run Unity bridge import, and does not perform full retopology.
*/

global XxOT_ShowDialog
global XxOT_RuntimePath
global XxOT_Version
global XxOT_RunQuick
global XxOT_ProjectDir
global XxOT_SilentInstall

XxOT_Version = "1.0.0"
XxOT_ProjectDir = getEnvVariable "XX_OT_PROJECT_DIR"
if XxOT_ProjectDir == undefined or XxOT_ProjectDir == "" do XxOT_ProjectDir = getFilenamePath (getSourceFileName())
if XxOT_SilentInstall == undefined do XxOT_SilentInstall = false

fn XxOT_Log msg =
(
    format "[优化三角面] %\n" msg
)

fn XxOT_InstallDir =
(
    getDir #userScripts + "\\XxOptimizeTriangles"
)

fn XxOT_StartupDir =
(
    local dir = undefined
    try(dir = getDir #userStartupScripts)catch()
    if dir == undefined do
    (
        try(dir = getDir #startupScripts)catch()
    )
    if dir == undefined do dir = getDir #userScripts + "\\startup"
    dir
)

fn XxOT_EnsureDir dir =
(
    if not (doesFileExist dir) do makeDir dir all:true
)

fn XxOT_ReadText filePath =
(
    local stream = openFile filePath mode:"rt"
    if stream == undefined do return undefined
    local content = ""
    while not eof stream do
    (
        content += readLine stream + "\n"
    )
    close stream
    content
)

fn XxOT_WriteText filePath content =
(
    local stream = createFile filePath
    if stream == undefined do return false
    format "%" content to:stream
    close stream
    true
)

fn XxOT_EscapeJson value =
(
    local text = value as string
    text = substituteString text "\\" "\\\\"
    text = substituteString text "\"" "\\\""
    text = substituteString text "\n" "\\n"
    text = substituteString text "\r" "\\r"
    text
)

fn XxOT_BitArrayToJsonArray bits =
(
    local text = "["
    local first = true
    for item in bits do
    (
        if not first do text += ","
        text += item as string
        first = false
    )
    text += "]"
    text
)

fn XxOT_ArrayToJsonArray values =
(
    local text = "["
    for i = 1 to values.count do
    (
        if i > 1 do text += ","
        text += values[i] as string
    )
    text += "]"
    text
)

fn XxOT_PointToJson pointValue =
(
    "[" + (pointValue.x as string) + "," + (pointValue.y as string) + "," + (pointValue.z as string) + "]"
)

fn XxOT_IsGeometryNode obj =
(
    obj != undefined and isValidNode obj and superclassof obj == GeometryClass
)

fn XxOT_GetFaceCount obj =
(
    local count = 0
    try
    (
        if classof obj == Editable_Poly then
        (
            count = polyop.getNumFaces obj
        )
        else
        (
            local meshValue = snapshotAsMesh obj
            count = meshValue.numfaces
            try(free meshValue)catch()
        )
    )
    catch(count = 0)
    count
)

fn XxOT_GetEdgeCount obj =
(
    local count = 0
    try
    (
        if classof obj != Editable_Poly do convertToPoly obj
        count = polyop.getNumEdges obj
    )
    catch
    (
        count = 0
    )
    count
)

fn XxOT_GetTriangleCount obj =
(
    local count = 0
    try
    (
        if classof obj != Editable_Poly do convertToPoly obj
        local faceCount = polyop.getNumFaces obj
        for i = 1 to faceCount do
        (
            local degree = 0
            try(degree = polyop.getFaceDeg obj i)catch(degree = 0)
            if degree == 3 do count += 1
        )
    )
    catch(count = 0)
    count
)

fn XxOT_CopyBackup obj =
(
    local backup = copy obj
    backup.name = uniqueName (obj.name + "_triBackup")
    backup.isHidden = true
    backup
)

fn XxOT_SetIfProperty target propName value =
(
    try
    (
        if isProperty target propName do setProperty target propName value
    )
    catch()
)

fn XxOT_CountBits bits =
(
    local count = 0
    try
    (
        for item in bits do count += 1
    )
    catch(count = 0)
    count
)

fn XxOT_CollectFaceVerts obj faceIndex =
(
    local verts = #{}
    try
    (
        local faceVerts = polyop.getFaceVerts obj faceIndex
        for vertIndex in faceVerts do verts[vertIndex] = true
    )
    catch(verts = #{})
    verts
)

fn XxOT_AddUniquePoint points pointValue tolerance =
(
    local found = false
    for p in points where (distance p pointValue) <= tolerance do found = true
    if not found do append points pointValue
    points
)

fn XxOT_GetFaceNormalSafe obj faceIndex =
(
    local normalValue = [0,0,1]
    try(normalValue = normalize (polyop.getFaceNormal obj faceIndex))catch(normalValue = [0,0,1])
    normalValue
)

fn XxOT_IsSamePlane obj faceA faceB maxNormalAngle =
(
    local angleLimit = amax 0 (amin 180 maxNormalAngle)
    local normalA = XxOT_GetFaceNormalSafe obj faceA
    local normalB = XxOT_GetFaceNormalSafe obj faceB
    local dotValue = dot normalA normalB
    if dotValue > 1 do dotValue = 1
    if dotValue < -1 do dotValue = -1
    (acos dotValue) <= angleLimit
)

fn XxOT_BuildFaceIslands obj keepMaterial keepHardEdges maxNormalAngle =
(
    local faceCount = polyop.getNumFaces obj
    local faceIsland = for i = 1 to faceCount collect 0
    local islands = #()
    local islandId = 0

    for startFace = 1 to faceCount do
    (
        if faceIsland[startFace] == 0 do
        (
            islandId += 1
            local faces = #{}
            local queue = #(startFace)
            faceIsland[startFace] = islandId
            faces[startFace] = true

            while queue.count > 0 do
            (
                local faceIndex = queue[queue.count]
                deleteItem queue queue.count
                local faceEdges = #()
                try(faceEdges = polyop.getFaceEdges obj faceIndex)catch(faceEdges = #())

                for edgeIndex in faceEdges do
                (
                    local edgeFaces = #()
                    try(edgeFaces = polyop.getEdgeFaces obj edgeIndex)catch(edgeFaces = #())
                    if edgeFaces.count == 2 do
                    (
                        local otherFace = if edgeFaces[1] == faceIndex then edgeFaces[2] else edgeFaces[1]
                        if faceIsland[otherFace] == 0 do
                        (
                            local canJoin = XxOT_IsSamePlane obj faceIndex otherFace maxNormalAngle
                            if canJoin and keepMaterial do
                            (
                                local matA = 0
                                local matB = 0
                                try(matA = polyop.getFaceMatID obj faceIndex)catch(matA = 0)
                                try(matB = polyop.getFaceMatID obj otherFace)catch(matB = 0)
                                if matA != matB do canJoin = false
                            )
                            if canJoin and keepHardEdges do
                            (
                                local smoothA = 0
                                local smoothB = 0
                                try(smoothA = polyop.getFaceSmoothGroup obj faceIndex)catch(smoothA = 0)
                                try(smoothB = polyop.getFaceSmoothGroup obj otherFace)catch(smoothB = 0)
                                if (bit.and smoothA smoothB) == 0 do canJoin = false
                            )

                            if canJoin do
                            (
                                faceIsland[otherFace] = islandId
                                faces[otherFace] = true
                                append queue otherFace
                            )
                        )
                    )
                )
            )

            append islands faces
        )
    )

    #(faceIsland, islands)
)

fn XxOT_IsParallelVector vecA vecB threshold =
(
    local lenA = length vecA
    local lenB = length vecB
    if lenA < 0.0001 or lenB < 0.0001 then
    (
        false
    )
    else
    (
        local dotValue = abs (dot (normalize vecA) (normalize vecB))
        dotValue >= threshold
    )
)

fn XxOT_GetEdgeVector obj edgeIndex =
(
    local verts = #()
    try(verts = polyop.getEdgeVerts obj edgeIndex)catch(verts = #())
    if verts.count == 2 then
    (
        local p1 = polyop.getVert obj verts[1]
        local p2 = polyop.getVert obj verts[2]
        p2 - p1
    )
    else
    (
        [0,0,0]
    )
)

fn XxOT_IsStructureDirection edgeVector structureDirs threshold =
(
    local keep = false
    for dirValue in structureDirs where XxOT_IsParallelVector edgeVector dirValue threshold do keep = true
    keep
)

fn XxOT_GetIslandStructureDirs obj islandFaces faceIsland islandIndex =
(
    local dirs = #()
    local points = #()
    local tolerance = 0.001

    for faceIndex in islandFaces do
    (
        local faceEdges = #()
        try(faceEdges = polyop.getFaceEdges obj faceIndex)catch(faceEdges = #())
        for edgeIndex in faceEdges do
        (
            local edgeFaces = #()
            try(edgeFaces = polyop.getEdgeFaces obj edgeIndex)catch(edgeFaces = #())
            local isBoundary = edgeFaces.count != 2
            if edgeFaces.count == 2 do
            (
                local otherFace = if edgeFaces[1] == faceIndex then edgeFaces[2] else edgeFaces[1]
                if faceIsland[otherFace] != islandIndex do isBoundary = true
            )

            if isBoundary do
            (
                local edgeVector = XxOT_GetEdgeVector obj edgeIndex
                if (length edgeVector) > 0.0001 do
                (
                    local alreadyAdded = false
                    for dirValue in dirs where XxOT_IsParallelVector edgeVector dirValue 0.985 do alreadyAdded = true
                    if not alreadyAdded do append dirs edgeVector
                )

                local verts = #()
                try(verts = polyop.getEdgeVerts obj edgeIndex)catch(verts = #())
                for vertIndex in verts do points = XxOT_AddUniquePoint points (polyop.getVert obj vertIndex) tolerance
            )
        )
    )

    if dirs.count < 2 and points.count >= 2 do
    (
        local maxDist = 0.0
        local mainDir = [0,0,0]
        for i = 1 to points.count do
        (
            local startJ = i + 1
            for j = startJ to points.count do
            (
                local dirValue = points[j] - points[i]
                local distValue = length dirValue
                if distValue > maxDist do
                (
                    maxDist = distValue
                    mainDir = dirValue
                )
            )
        )
        if maxDist > 0.0001 do append dirs mainDir
    )

    dirs
)

fn XxOT_FindIslandDiagonalEdges obj keepMaterial keepHardEdges maxNormalAngle =
(
    local diagonalEdges = #{}
    local scannedEdges = 0
    local protectedEdges = 0
    local islandCount = 0
    try
    (
        if classof obj != Editable_Poly do convertToPoly obj
        local islandData = XxOT_BuildFaceIslands obj keepMaterial keepHardEdges maxNormalAngle
        local faceIsland = islandData[1]
        local islands = islandData[2]
        islandCount = islands.count
        local edgeCount = polyop.getNumEdges obj
        scannedEdges = edgeCount

        for islandIndex = 1 to islands.count do
        (
            local structureDirs = XxOT_GetIslandStructureDirs obj islands[islandIndex] faceIsland islandIndex
            for faceIndex in islands[islandIndex] do
            (
                local faceEdges = #()
                try(faceEdges = polyop.getFaceEdges obj faceIndex)catch(faceEdges = #())
                for edgeIndex in faceEdges do
                (
                    if not diagonalEdges[edgeIndex] do
                    (
                        local edgeFaces = #()
                        try(edgeFaces = polyop.getEdgeFaces obj edgeIndex)catch(edgeFaces = #())
                        if edgeFaces.count == 2 and faceIsland[edgeFaces[1]] == islandIndex and faceIsland[edgeFaces[2]] == islandIndex then
                        (
                            local edgeVector = XxOT_GetEdgeVector obj edgeIndex
                            if XxOT_IsStructureDirection edgeVector structureDirs 0.965 then
                            (
                                protectedEdges += 1
                            )
                            else
                            (
                                diagonalEdges[edgeIndex] = true
                            )
                        )
                        else
                        (
                            protectedEdges += 1
                        )
                    )
                )
            )
        )
    )
    catch
    (
        diagonalEdges = #{}
        scannedEdges = 0
        protectedEdges = 0
        islandCount = 0
    )
    #(diagonalEdges, scannedEdges, protectedEdges, islandCount)
)

fn XxOT_BoolToJson value =
(
    if value then "true" else "false"
)

fn XxOT_ExportTopologyJson obj filePath keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly =
(
    local text = "{\n"
    local vertCount = polyop.getNumVerts obj
    local edgeCount = polyop.getNumEdges obj
    local faceCount = polyop.getNumFaces obj

    text += "\"vertices\":[\n"
    for i = 1 to vertCount do
    (
        local p = polyop.getVert obj i
        text += "{\"id\":" + (i as string) + ",\"x\":" + (p.x as string) + ",\"y\":" + (p.y as string) + ",\"z\":" + (p.z as string) + "}"
        if i < vertCount do text += ","
        text += "\n"
    )
    text += "],\n"

    text += "\"edges\":[\n"
    for i = 1 to edgeCount do
    (
        local edgeVerts = #()
        local edgeFaces = #()
        try(edgeVerts = polyop.getEdgeVerts obj i)catch(edgeVerts = #())
        try(edgeFaces = polyop.getEdgeFaces obj i)catch(edgeFaces = #())
        local edgeVisible = true
        try(edgeVisible = polyop.getEdgeVis obj i)catch(edgeVisible = true)
        local isBoundary = edgeFaces.count != 2
        local materialIds = #()
        local smoothGroups = #()
        for faceIndex in edgeFaces do
        (
            local edgeMatId = 0
            local edgeSmoothGroup = 0
            try(edgeMatId = polyop.getFaceMatID obj faceIndex)catch(edgeMatId = 0)
            try(edgeSmoothGroup = polyop.getFaceSmoothGroup obj faceIndex)catch(edgeSmoothGroup = 0)
            append materialIds edgeMatId
            append smoothGroups edgeSmoothGroup
        )
        local v1 = if edgeVerts.count >= 1 then edgeVerts[1] else 0
        local v2 = if edgeVerts.count >= 2 then edgeVerts[2] else 0
        text += "{\"id\":" + (i as string) + ",\"v1\":" + (v1 as string) + ",\"v2\":" + (v2 as string) + ",\"faces\":" + XxOT_ArrayToJsonArray edgeFaces + ",\"visible\":" + XxOT_BoolToJson edgeVisible + ",\"boundary\":" + XxOT_BoolToJson isBoundary + ",\"material_ids\":" + XxOT_ArrayToJsonArray materialIds + ",\"smooth_groups\":" + XxOT_ArrayToJsonArray smoothGroups + ",\"uv_boundary\":false}"
        if i < edgeCount do text += ","
        text += "\n"
    )
    text += "],\n"

    text += "\"faces\":[\n"
    for i = 1 to faceCount do
    (
        local faceVerts = #()
        local faceEdges = #()
        local normalValue = [0,0,1]
        local materialId = 0
        local smoothGroup = 0
        try(faceVerts = polyop.getFaceVerts obj i)catch(faceVerts = #())
        try(faceEdges = polyop.getFaceEdges obj i)catch(faceEdges = #())
        try(normalValue = normalize (polyop.getFaceNormal obj i))catch(normalValue = [0,0,1])
        try(materialId = polyop.getFaceMatID obj i)catch(materialId = 0)
        try(smoothGroup = polyop.getFaceSmoothGroup obj i)catch(smoothGroup = 0)
        text += "{\"id\":" + (i as string)
        text += ",\"verts\":" + XxOT_ArrayToJsonArray faceVerts
        text += ",\"edges\":" + XxOT_ArrayToJsonArray faceEdges
        text += ",\"normal\":" + XxOT_PointToJson normalValue
        text += ",\"material_id\":" + (materialId as string)
        text += ",\"smooth_group\":" + (smoothGroup as string)
        text += "}"
        if i < faceCount do text += ","
        text += "\n"
    )
    text += "],\n"

    text += "\"options\":{"
    text += "\"mode\":\"" + XxOT_EscapeJson modeName + "\""
    text += ",\"angle_limit\":" + (maxNormalAngle as string)
    text += ",\"protect_material\":" + XxOT_BoolToJson keepMaterial
    text += ",\"protect_hard_edges\":" + XxOT_BoolToJson keepHardEdges
    text += ",\"debug_select_only\":" + XxOT_BoolToJson debugSelectOnly
    text += "}\n"
    text += "}\n"

    XxOT_WriteText filePath text
)

fn XxOT_ParseDeleteEdges jsonText =
(
    local edges = #{}
    local marker = "\"delete_edges\""
    local startIndex = findString jsonText marker
    if startIndex != undefined do
    (
        local openIndex = findString (substring jsonText startIndex -1) "["
        if openIndex != undefined do
        (
            local absoluteOpen = startIndex + openIndex - 1
            local closeIndex = findString (substring jsonText absoluteOpen -1) "]"
            if closeIndex != undefined do
            (
                local body = substring jsonText (absoluteOpen + 1) (closeIndex - 2)
                local parts = filterString body ", \n\r\t"
                for part in parts do
                (
                    local edgeId = part as integer
                    if edgeId > 0 do edges[edgeId] = true
                )
            )
        )
    )
    edges
)

fn XxOT_ParseJsonNumber jsonText keyName =
(
    local marker = "\"" + keyName + "\""
    local startIndex = findString jsonText marker
    local value = 0
    if startIndex != undefined do
    (
        local tail = substring jsonText startIndex -1
        local colonIndex = findString tail ":"
        if colonIndex != undefined do
        (
            local numberText = ""
            local scanIndex = startIndex + colonIndex
            local done = false
            while scanIndex <= jsonText.count and not done and numberText.count < 32 do
            (
                local ch = substring jsonText scanIndex 1
                if (findString "0123456789" ch) != undefined then
                (
                    numberText += ch
                )
                else
                (
                    if numberText.count > 0 do done = true
                )
                scanIndex += 1
            )
            if numberText.count > 0 do value = numberText as integer
        )
    )
    value
)

fn XxOT_RunPythonCore obj keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly =
(
    local resultEdges = #{}
    local summary = "Python核心未执行"
    try
    (
        if classof obj != Editable_Poly do convertToPoly obj
        local debugDir = XxOT_ProjectDir + "\\runtime\\debug"
        XxOT_EnsureDir debugDir
        local stamp = timeStamp() as string
        local inputPath = debugDir + "\\XxOptimizeTriangles_" + stamp + "_in.json"
        local outputPath = debugDir + "\\XxOptimizeTriangles_" + stamp + "_out.json"
        local logPath = debugDir + "\\XxOptimizeTriangles_" + stamp + "_python.log"
        local runnerPath = XxOT_ProjectDir + "\\runtime\\run_optimize_edges.bat"

        if not (doesFileExist runnerPath) then
        (
            summary = "Python未运行: 找不到运行脚本\nBAT: " + runnerPath
        )
        else
        (
            local wrote = XxOT_ExportTopologyJson obj inputPath keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly
            if wrote then
            (
                local commandLine = "\"" + runnerPath + "\" \"" + inputPath + "\" \"" + outputPath + "\" > \"" + logPath + "\" 2>&1"
                hiddenDOSCommand commandLine
                if doesFileExist outputPath then
                (
                    local outputText = XxOT_ReadText outputPath
                    if outputText != undefined and outputText.count > 0 then
                    (
                        resultEdges = XxOT_ParseDeleteEdges outputText
                        local patches = XxOT_ParseJsonNumber outputText "patches"
                        local candidates = XxOT_ParseJsonNumber outputText "candidates"
                        local deleteCount = XxOT_CountBits resultEdges
                        local protectedCount = XxOT_ParseJsonNumber outputText "protected_edges"
                        summary = "Python已运行\n平面区域: " + (patches as string) + "\n候选边: " + (candidates as string) + "\n返回删除边: " + (deleteCount as string) + "\n保护边: " + (protectedCount as string) + "\n输出: " + outputPath + "\n输入: " + inputPath + "\n日志: " + logPath
                        if deleteCount == 0 do summary = summary + "\n提示: Python返回空候选，请用输出JSON继续调算法。"
                    )
                    else
                    (
                        local logText = ""
                        try(logText = XxOT_ReadText logPath)catch(logText = "")
                        summary = "Python已运行但输出为空\n命令: " + commandLine + "\n输出: " + outputPath + "\n输入: " + inputPath + "\n日志: " + logPath + "\n错误: " + logText
                    )
                )
                else
                (
                    local logText = ""
                    try(logText = XxOT_ReadText logPath)catch(logText = "")
                    summary = "Python未生成结果文件\n命令: " + commandLine + "\n输出: " + outputPath + "\n输入: " + inputPath + "\n日志: " + logPath + "\n错误: " + logText
                )
            )
            else
            (
                summary = "导出拓扑JSON失败\n输入: " + inputPath
            )
        )
    )
    catch
    (
        resultEdges = #{}
        summary = "Python核心执行异常"
    )
    #(resultEdges, summary)
)

fn XxOT_RemoveDiagonalEdges obj keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly =
(
    local coreResult = XxOT_RunPythonCore obj keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly
    local diagonalEdges = coreResult[1]
    local coreSummary = coreResult[2]
    local removedCount = XxOT_CountBits diagonalEdges
    local selectedCount = 0
    local ok = false

    try
    (
        select obj
        max modify mode
        subObjectLevel = 2
        polyop.setEdgeSelection obj diagonalEdges
        try(obj.EditablePoly.SetSelection #Edge diagonalEdges)catch()
        if removedCount > 0 do
        (
            try(selectedCount = XxOT_CountBits (polyop.getEdgeSelection obj))catch(selectedCount = 0)
            if not debugSelectOnly do obj.EditablePoly.Remove selLevel:#Edge
            try(update obj)catch()
        )
        if removedCount == 0 do try(selectedCount = XxOT_CountBits (polyop.getEdgeSelection obj))catch(selectedCount = 0)
        if not debugSelectOnly do subObjectLevel = 0
        ok = true
    )
    catch
    (
        ok = false
        try(subObjectLevel = 0)catch()
    )

    if ok then
    (
        local actionText = "实际删除数:"
        if debugSelectOnly do actionText = "已选择候选边:"
        #(true, (coreSummary + "\nPython返回边: " + (removedCount as string) + "\nMax实际选中边: " + (selectedCount as string) + "\n" + actionText + (removedCount as string) + "; "))
    )
    else
    (
        #(false, "删除对角线失败; ")
    )
)

fn XxOT_OptimizeObject obj keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly backupFirst =
(
    local result = #("skipped", obj.name, 0, 0, 0, 0, "未处理", 0, 0)
    if not (XxOT_IsGeometryNode obj) do
    (
        result[7] = "不是几何体"
        return result
    )

    local target = obj
    if backupFirst do XxOT_CopyBackup obj

    local beforeFaces = XxOT_GetFaceCount target
    local beforeEdges = XxOT_GetEdgeCount target
    local beforeTriangles = XxOT_GetTriangleCount target
    local ok = false
    local note = ""

    try
    (
        if classof target != Editable_Poly do convertToPoly target
        local removeResult = XxOT_RemoveDiagonalEdges target keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly
        ok = removeResult[1]
        note += removeResult[2]

        if classof target != Editable_Poly do convertToPoly target
        local afterFaces = XxOT_GetFaceCount target
        local afterEdges = XxOT_GetEdgeCount target
        local afterTriangles = XxOT_GetTriangleCount target
        result = #(if ok then "ok" else "skipped", target.name, beforeFaces, afterFaces, beforeTriangles, afterTriangles, note, beforeEdges, afterEdges)
    )
    catch
    (
        result = #("error", target.name, beforeFaces, beforeFaces, beforeTriangles, beforeTriangles, "处理异常", beforeEdges, beforeEdges)
    )

    result
)

fn XxOT_FormatResult results =
(
    local objectCount = results.count
    local beforeFaces = 0
    local afterFaces = 0
    local beforeEdges = 0
    local afterEdges = 0
    local beforeTriangles = 0
    local afterTriangles = 0
    local skipped = 0
    local errors = 0
    local detailText = ""

    for item in results do
    (
        beforeFaces += item[3]
        afterFaces += item[4]
        beforeTriangles += item[5]
        afterTriangles += item[6]
        if item.count >= 9 do
        (
            beforeEdges += item[8]
            afterEdges += item[9]
        )
        if item[1] == "skipped" do skipped += 1
        if item[1] == "error" do errors += 1
        if item.count >= 7 do detailText += "\n[" + item[2] + "]\n" + item[7] + "\n"
    )

    local reducedTriangles = beforeTriangles - afterTriangles
    local reducedEdges = beforeEdges - afterEdges
    local text = ""
    text += "处理对象数: " + (objectCount as string) + "\n"
    text += "优化前面数: " + (beforeFaces as string) + "\n"
    text += "优化后面数: " + (afterFaces as string) + "\n"
    text += "优化前边数: " + (beforeEdges as string) + "\n"
    text += "优化后边数: " + (afterEdges as string) + "\n"
    text += "边数减少: " + (reducedEdges as string) + "\n"
    text += "优化前三角面: " + (beforeTriangles as string) + "\n"
    text += "优化后三角面: " + (afterTriangles as string) + "\n"
    text += "三角面减少: " + (reducedTriangles as string) + "\n"
    text += "跳过对象数: " + (skipped as string) + "\n"
    text += "异常对象数: " + (errors as string) + "\n"
    text += detailText
    text
)

fn XxOT_RunSelection keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly backupFirst =
(
    local nodes = for obj in selection where XxOT_IsGeometryNode obj collect obj
    if nodes.count == 0 do
    (
        messageBox "请先选择一个或多个几何体对象。" title:"优化三角面"
        return "未选择可处理对象。"
    )

    local results = #()
    undo "优化三角面" on
    (
        for obj in nodes do
        (
            append results (XxOT_OptimizeObject obj keepMaterial keepHardEdges maxNormalAngle modeName debugSelectOnly backupFirst)
        )
    )

    local summary = XxOT_FormatResult results
    XxOT_Log summary
    summary
)

fn XxOT_ShowDialog =
(
    try(destroyDialog XxOT_Rollout)catch()

    rollout XxOT_Rollout "优化三角面" width:400 height:430
    (
        checkbox keepMaterialCheck "保持材质边界" checked:false align:#left
        checkbox keepHardEdgesCheck "保持硬边" checked:false align:#left
        spinner normalAngleSpin "最大法线夹角" range:[0,180,30] type:#float fieldwidth:70 align:#left
        dropdownlist modeList "模式" items:#("保守", "标准", "激进") selection:2 align:#left
        checkbox beautifyCheck "只选择候选边不删除" checked:false align:#left
        checkbox backupCheck "处理前复制备份" checked:false align:#left
        button runButton "优化选中对象" width:360 height:34 align:#center
        editText statsText "" width:360 height:245 readOnly:true align:#center

        on XxOT_Rollout open do
        (
            statsText.text = "选择 Max 中的几何体对象后点击优化。\n外部 Python 拓扑核心会计算安全候选边，并保护外轮廓、边框、折角和平行结构线。"
        )

        on runButton pressed do
        (
            local modeName = case modeList.selection of
            (
                1: "conservative"
                2: "standard"
                3: "aggressive"
                default: "standard"
            )
            local summary = XxOT_RunSelection keepMaterialCheck.checked keepHardEdgesCheck.checked normalAngleSpin.value modeName beautifyCheck.checked backupCheck.checked
            statsText.text = summary
        )
    )

    createDialog XxOT_Rollout
)

fn XxOT_RunQuick =
(
    local summary = XxOT_RunSelection false false 30 "standard" false false
    messageBox summary title:"优化三角面"
    summary
)

macroScript XxOptimizeTriangles
category:"XxTools"
toolTip:"优化三角面"
buttonText:"优化三角面"
(
    on execute do XxOT_ShowDialog()
)

macroScript XxOptimizeTrianglesQuick
category:"XxTools"
toolTip:"优化三角面"
buttonText:"优化三角面"
(
    on execute do XxOT_RunQuick()
)

fn XxOT_MenuHasTitle menuObj titleText =
(
    local itemCount = 0
    try(itemCount = menuObj.numItems())catch(itemCount = 0)
    for i = 1 to itemCount do
    (
        local item = undefined
        local itemTitle = ""
        try(item = menuObj.getItem i)catch(item = undefined)
        if item != undefined do
        (
            try(itemTitle = item.getTitle())catch(itemTitle = "")
            if itemTitle == titleText do return true
        )
    )
    false
)

fn XxOT_RemoveMenuTitle menuObj titleText =
(
    local removed = false
    local itemCount = 0
    try(itemCount = menuObj.numItems())catch(itemCount = 0)
    for i = itemCount to 1 by -1 do
    (
        local item = undefined
        local itemTitle = ""
        try(item = menuObj.getItem i)catch(item = undefined)
        if item != undefined do
        (
            try(itemTitle = item.getTitle())catch(itemTitle = "")
            if itemTitle == titleText do
            (
                try(menuObj.removeItemByPosition i)catch()
                removed = true
            )
        )
    )
    removed
)

fn XxOT_InstallQuadMenu =
(
    local installed = false
    try
    (
        local quadMenu = menuMan.getViewportRightClickMenu #nonePressed
        for quadIndex = 1 to 4 do
        (
            local cleanupMenu = undefined
            try(cleanupMenu = quadMenu.getMenu quadIndex)catch(cleanupMenu = undefined)
            if cleanupMenu != undefined do XxOT_RemoveMenuTitle cleanupMenu "优化三角面"
        )

        local targetMenu = quadMenu.getMenu 2
        if targetMenu != undefined and not (XxOT_MenuHasTitle targetMenu "优化三角面") do
        (
            local actionItem = menuMan.createActionItem "XxOptimizeTrianglesQuick" "XxTools"
            try(actionItem.setUseCustomTitle true)catch()
            try(actionItem.setTitle "优化三角面")catch()
            targetMenu.addItem actionItem 1
            menuMan.updateMenuBar()
            installed = true
        )
    )
    catch
    (
        installed = false
    )
    installed
)

fn XxOT_Install =
(
    local sourcePath = getSourceFileName()
    local installDir = XxOT_InstallDir()
    local startupDir = XxOT_StartupDir()
    XxOT_EnsureDir installDir
    XxOT_EnsureDir startupDir

    local runtimePath = installDir + "\\OptimizeTrianglesRuntime.ms"
    local startupPath = startupDir + "\\OptimizeTrianglesStartup.ms"

    local sourceText = XxOT_ReadText sourcePath
    if sourceText != undefined do XxOT_WriteText runtimePath sourceText

    local startup = ""
    startup += "-- Auto-generated by Optimize Triangles.\n"
    startup += "try(fileIn @\"" + runtimePath + "\")catch(format \"[优化三角面] startup failed\\n\")\n"
    XxOT_WriteText startupPath startup

    XxOT_RuntimePath = runtimePath
    local quadInstalled = XxOT_InstallQuadMenu()
    local message = "优化三角面已安装。\n"
    if quadInstalled then
    (
        message += "右键菜单已添加：优化三角面。\n"
    )
    else
    (
        message += "右键菜单已尝试添加；如果未显示，请重启 Max 后再检查。\n"
    )
    message += "顶部工具栏按钮：在工具栏自定义里选择分类 XxTools，命令：优化三角面。"
    if XxOT_SilentInstall then
    (
        XxOT_Log message
    )
    else
    (
        messageBox message title:"优化三角面"
    )
)

currentSource = ""
try(currentSource = getSourceFileName())catch()

if not XxOT_SilentInstall and not (matchPattern currentSource pattern:"*OptimizeTrianglesRuntime.ms") then
(
    XxOT_Install()
)
