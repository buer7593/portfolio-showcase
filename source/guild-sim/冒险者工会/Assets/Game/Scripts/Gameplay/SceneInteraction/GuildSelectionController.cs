using UnityEngine;

namespace AdventurerGuild.SceneInteraction
{
    public sealed class GuildSelectionController : MonoBehaviour
    {
        private Transform currentSelection;
        private GuildSelectionOutline currentOutline;

        public Transform CurrentSelection => currentSelection;

        public void Select(Transform target)
        {
            if (target == null)
            {
                ClearSelection();
                return;
            }

            Transform selectionRoot = ResolveSelectionRoot(target);
            if (currentSelection == selectionRoot)
            {
                if (currentOutline != null)
                {
                    currentOutline.Show();
                }

                return;
            }

            ClearSelection();
            currentSelection = selectionRoot;
            currentOutline = currentSelection.GetComponent<GuildSelectionOutline>();
            if (currentOutline == null)
            {
                currentOutline = currentSelection.gameObject.AddComponent<GuildSelectionOutline>();
            }

            currentOutline.Show();
        }

        public void ClearSelection()
        {
            if (currentOutline != null)
            {
                currentOutline.Hide();
            }

            currentSelection = null;
            currentOutline = null;
        }

        private Transform ResolveSelectionRoot(Transform target)
        {
            GuildInteractable interactable = target.GetComponentInParent<GuildInteractable>();
            if (interactable != null)
            {
                return interactable.transform;
            }

            Transform characterRoot = ResolveCharacterRoot(target);
            if (characterRoot != null)
            {
                return characterRoot;
            }

            Renderer renderer = target.GetComponentInParent<Renderer>();
            return renderer != null ? renderer.transform : target;
        }

        private Transform ResolveCharacterRoot(Transform target)
        {
            if (target == null)
            {
                return null;
            }

            Transform activeRoot = FindAncestor(target, "ActiveAdventurerRoot");
            if (activeRoot != null && target != activeRoot)
            {
                return GetDirectChildBelow(target, activeRoot);
            }

            Transform spawnRoot = FindAncestor(target, "AdventurerSpawnRoot");
            if (spawnRoot != null && target != spawnRoot)
            {
                return GetDirectChildBelow(target, spawnRoot);
            }

            Transform characterNode = FindAncestor(target, "GuildCharacterNode");
            if (characterNode != null && target != characterNode)
            {
                return GetDirectChildBelow(target, characterNode);
            }

            Animator animator = target.GetComponentInParent<Animator>();
            if (animator != null && !IsSelectionOutlineLike(animator.transform))
            {
                return animator.transform;
            }

            if (target.GetComponentInParent<Renderer>() != null)
            {
                Transform sceneContainer = FindSceneContainer(target);
                if (sceneContainer != null && target != sceneContainer)
                {
                    Transform directChild = GetDirectChildBelow(target, sceneContainer);
                    if (IsSceneCharacterRootCandidate(directChild))
                    {
                        return directChild;
                    }
                }

                return GetTopmostSceneObject(target);
            }

            return null;
        }

        private bool IsSceneCharacterRootCandidate(Transform root)
        {
            if (root == null || IsSelectionOutlineLike(root))
            {
                return false;
            }

            Renderer[] renderers = root.GetComponentsInChildren<Renderer>(true);
            if (renderers.Length == 0)
            {
                return false;
            }

            for (int i = 0; i < renderers.Length; i++)
            {
                Renderer renderer = renderers[i];
                if (renderer != null && !IsSelectionOutlineLike(renderer.transform))
                {
                    return true;
                }
            }

            return false;
        }

        private Transform FindSceneContainer(Transform target)
        {
            for (Transform current = target; current != null; current = current.parent)
            {
                if (current.name == "GuildSceneRoot" || current.name == "Root")
                {
                    return current;
                }
            }

            return null;
        }

        private Transform FindAncestor(Transform target, string ancestorName)
        {
            for (Transform current = target; current != null; current = current.parent)
            {
                if (current.name == ancestorName)
                {
                    return current;
                }
            }

            return null;
        }

        private Transform GetDirectChildBelow(Transform child, Transform ancestor)
        {
            Transform current = child;
            while (current != null && current.parent != ancestor)
            {
                current = current.parent;
            }

            return current;
        }

        private Transform GetTopmostSceneObject(Transform child)
        {
            Transform current = child;
            while (current != null && current.parent != null)
            {
                current = current.parent;
            }

            return current;
        }

        private bool IsSelectionOutlineLike(Transform target)
        {
            for (Transform current = target; current != null; current = current.parent)
            {
                if (current.name.EndsWith("_SelectionOutline", System.StringComparison.Ordinal))
                {
                    return true;
                }
            }

            return false;
        }
    }
}
