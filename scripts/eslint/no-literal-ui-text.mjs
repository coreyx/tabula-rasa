/**
 * ESLint rule for REQ-29 (AC 29.1): user-visible text in JSX must come from the message catalogue through t() or
 * plural(), so translations can be added without code changes. Flags JSX text containing letters and string-literal
 * values of attributes people read or hear (aria-label, title, placeholder, alt and similar). Symbols, numbers and
 * punctuation on their own are allowed, since they don't need translating.
 */
const READ_ATTRS = new Set(['aria-label', 'aria-description', 'aria-roledescription', 'aria-placeholder', 'aria-valuetext', 'title', 'placeholder', 'alt', 'label']);
const hasWords = (s) => /\p{L}{2,}/u.test(s);

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow hard-coded user-visible text in JSX; use t() from the message catalogue.' },
    messages: {
      text: 'Hard-coded UI text "{{text}}": use t(key, english) so it lands in the message catalogue.',
      attr: 'Hard-coded {{name}} "{{text}}": use t(key, english) so it lands in the message catalogue.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXText(node) {
        const text = node.value.trim();
        if (text && hasWords(text)) context.report({ node, messageId: 'text', data: { text: text.slice(0, 40) } });
      },
      JSXAttribute(node) {
        const name = typeof node.name.name === 'string' ? node.name.name : '';
        if (!READ_ATTRS.has(name) || !node.value) return;
        const v = node.value.type === 'Literal' ? node.value.value : node.value.type === 'JSXExpressionContainer' && node.value.expression.type === 'Literal' ? node.value.expression.value : null;
        if (typeof v === 'string' && hasWords(v)) context.report({ node, messageId: 'attr', data: { name, text: v.slice(0, 40) } });
      },
    };
  },
};
