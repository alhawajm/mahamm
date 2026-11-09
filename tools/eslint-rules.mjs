import { extname } from "node:path";
import { findDesignViolations, findRtlViolations } from "./design-guards.mjs";

const symbols = new Set(["+", "−", "×", "·", "…", "/"]);
const translatedAttributes = new Set([
  "aria-label",
  "aria-description",
  "aria-valuetext",
  "aria-roledescription",
  "alt",
  "title",
  "placeholder",
  "label",
]);

/** @param {import('estree').Node | null | undefined} node @returns {string[]} */
function literalText(node) {
  if (!node) return [];
  if (node.type === "Literal")
    return typeof node.value === "string" ? [node.value] : [];
  if (node.type === "TemplateLiteral")
    return node.quasis.map((part) => part.value.cooked ?? part.value.raw);
  if (node.type === "ConditionalExpression")
    return [...literalText(node.consequent), ...literalText(node.alternate)];
  if (node.type === "LogicalExpression" || node.type === "BinaryExpression")
    return [...literalText(node.left), ...literalText(node.right)];
  if (node.type === "ArrayExpression")
    return node.elements.flatMap((element) =>
      element?.type === "SpreadElement" ? [] : literalText(element),
    );
  return [];
}

/** @type {import('eslint').Rule.RuleModule} */
export const noLiteralUiStrings = {
  meta: {
    type: "problem",
    docs: {
      description: "Require translated user-facing JSX text and labels.",
    },
    schema: [],
    messages: {
      literal:
        "Move user-facing text into messages/en.json and messages/ar.json, then use a translation lookup.",
    },
  },
  create(context) {
    const report = (node, values) => {
      if (values.some((value) => value.trim() && !symbols.has(value.trim())))
        context.report({ node, messageId: "literal" });
    };
    return {
      JSXText(node) {
        report(node, [node.value]);
      },
      JSXExpressionContainer(node) {
        if (
          node.parent.type === "JSXElement" ||
          node.parent.type === "JSXFragment"
        )
          report(node, literalText(node.expression));
      },
      JSXAttribute(node) {
        if (
          node.name.type !== "JSXIdentifier" ||
          !translatedAttributes.has(node.name.name)
        )
          return;
        if (node.value?.type === "Literal")
          report(node, literalText(node.value));
        else if (node.value?.type === "JSXExpressionContainer")
          report(node, literalText(node.value.expression));
      },
    };
  },
};

/** @param {(source: string, extension: string) => import('./design-guards.mjs').GuardViolation[]} inspect @returns {import('eslint').Rule.RuleModule} */
function sourceGuard(inspect) {
  return {
    meta: {
      type: "problem",
      schema: [],
      messages: { violation: "{{message}} ({{value}})" },
    },
    create(context) {
      return {
        Program() {
          for (const violation of inspect(
            context.sourceCode.text,
            extname(context.filename),
          ))
            context.report({
              loc: context.sourceCode.getLocFromIndex(violation.index),
              messageId: "violation",
              data: { message: violation.message, value: violation.value },
            });
        },
      };
    },
  };
}

const plugin = {
  rules: {
    "no-literal-ui-strings": noLiteralUiStrings,
    "semantic-colors": sourceGuard(findDesignViolations),
    "logical-layout": sourceGuard(findRtlViolations),
  },
};

export default plugin;
