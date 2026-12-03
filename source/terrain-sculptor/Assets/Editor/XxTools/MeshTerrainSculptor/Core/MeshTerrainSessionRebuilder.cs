using System;

namespace XxTools.MeshTerrainSculptor
{
    public static class MeshTerrainSessionRebuilder
    {
        public static bool TryRebuild(MeshTerrainSculptSession session, out float[] heights, out string error)
        {
            heights = null;
            error = Validate(session);
            if (error != null)
                return false;

            float[] current = (float[])session.BaseHeights.Clone();
            foreach (MeshTerrainStroke stroke in session.Strokes)
            {
                if (stroke == null)
                {
                    error = "Session contains a null stroke.";
                    return false;
                }
                if (!stroke.Enabled)
                    continue;

                var next = new float[current.Length];
                if (!MeshTerrainBrushEvaluator.TryApply(session.Canvas, stroke, current, next, out error))
                    return false;
                current = next;
            }

            heights = current;
            error = string.Empty;
            return true;
        }

        private static string Validate(MeshTerrainSculptSession session)
        {
            if (session == null) return "Session is required.";
            if (session.Canvas == null) return "Session canvas is required.";
            if (!(session.Canvas.Width > 0f) || !(session.Canvas.Length > 0f) || !MeshTerrainGridBuilder.IsValidResolution(session.Canvas.Resolution)) return "Session canvas settings are invalid.";
            int expected = session.Canvas.Resolution * session.Canvas.Resolution;
            if (session.BaseHeights == null || session.BaseHeights.Length != expected) return "Base heights do not match the session canvas.";
            if (session.Strokes == null) return "Session stroke collection is required.";
            return null;
        }
    }
}
