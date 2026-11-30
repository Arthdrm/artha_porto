/**
 * Rehype plugin that converts Notion-exported image + caption pairs:
 *   <p><img alt="Caption" ... /></p>
 *   <p>Caption</p>
 * into semantic <figure><img ... /><figcaption>Caption</figcaption></figure>.
 */

function isWhitespaceText(node) {
  return node?.type === "text" && /^\s*$/.test(node.value);
}

function getTextContent(node) {
  if (!node) return "";
  if (node.type === "text") return node.value || "";
  if (Array.isArray(node.children)) {
    return node.children.map(getTextContent).join("");
  }
  return "";
}

function getSingleImageFromParagraph(node) {
  if (node?.type !== "element" || node.tagName !== "p") return null;
  const meaningfulChildren = (node.children || []).filter(
    (child) => !isWhitespaceText(child)
  );
  if (meaningfulChildren.length !== 1) return null;
  const onlyChild = meaningfulChildren[0];
  if (onlyChild.type === "element" && onlyChild.tagName === "img") {
    return onlyChild;
  }
  return null;
}

function transformChildren(children) {
  if (!Array.isArray(children) || children.length === 0) return;

  const nextChildren = [];
  let i = 0;

  while (i < children.length) {
    const current = children[i];
    const imgNode = getSingleImageFromParagraph(current);

    if (imgNode) {
      const altText =
        typeof imgNode.properties?.alt === "string"
          ? imgNode.properties.alt.trim()
          : "";

      if (altText) {
        let j = i + 1;
        while (j < children.length && isWhitespaceText(children[j])) {
          j++;
        }

        const candidate = children[j];
        if (candidate?.type === "element" && candidate.tagName === "p") {
          const candidateText = getTextContent(candidate).trim();
          if (candidateText === altText) {
            nextChildren.push({
              type: "element",
              tagName: "figure",
              properties: { className: ["notion-figure"] },
              children: [
                imgNode,
                {
                  type: "element",
                  tagName: "figcaption",
                  properties: {},
                  children: candidate.children,
                },
              ],
            });
            i = j + 1;
            continue;
          }
        }
      }
    }

    if (Array.isArray(current.children)) {
      transformChildren(current.children);
    }

    nextChildren.push(current);
    i++;
  }

  children.splice(0, children.length, ...nextChildren);
}

export default function rehypeNotionCaptions() {
  // Returns a callback
  return (tree) => {
    transformChildren(tree.children);
  };
}
