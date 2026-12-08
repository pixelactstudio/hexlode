const TYPE_WRAPPER_NODES = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
]);

function withoutTypeWrappers(node) {
  return TYPE_WRAPPER_NODES.has(node.type) ? withoutTypeWrappers(node.expression) : node;
}

function isImportMeta(node) {
  const expression = withoutTypeWrappers(node);
  return expression.type === "MetaProperty" && expression.meta.name === "import" && expression.property.name === "meta";
}

function isEnvKey(key, isComputed) {
  if (isComputed) return key.type === "Literal" && key.value === "env";
  return key.type === "Identifier" && key.name === "env";
}

function destructuresEnv(pattern) {
  if (pattern.type !== "ObjectPattern") return false;
  return pattern.properties.some(
    (property) => property.type === "Property" && isEnvKey(property.key, property.computed),
  );
}

const noImportMetaEnv = {
  meta: {
    type: "problem",
    messages: {
      restricted: "Import the validated env object of the workspace instead of reading import.meta.env directly.",
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (isImportMeta(node.object) && isEnvKey(node.property, node.computed)) {
          context.report({ node, messageId: "restricted" });
        }
      },
      VariableDeclarator(node) {
        if (node.init && isImportMeta(node.init) && destructuresEnv(node.id)) {
          context.report({ node, messageId: "restricted" });
        }
      },
    };
  },
};

export default {
  meta: { name: "hexlode-env" },
  rules: { "no-import-meta-env": noImportMetaEnv },
};
