/** AC 29.1: the lint rule that keeps user-visible text in the message catalogue catches literals and allows t(). */
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from '../../../scripts/eslint/no-literal-ui-text.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

new RuleTester({ languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } } }).run('no-literal-ui-text', rule, {
  valid: [
    "const a = <p>{t('hello', 'Hello there')}</p>;",
    "const a = <button aria-label={t('close', 'Close')}>×</button>;",
    'const a = <span>{count} / {total}</span>;',
    "const a = <div className=\"toolbar\" data-x=\"Some words\" />;",
  ],
  invalid: [
    { code: 'const a = <p>Hello there</p>;', errors: [{ messageId: 'text' }] },
    { code: 'const a = <button aria-label="Close dialog" />;', errors: [{ messageId: 'attr' }] },
    { code: "const a = <input placeholder={'Search tabs'} />;", errors: [{ messageId: 'attr' }] },
    { code: 'const a = <img alt="Logo image" />;', errors: [{ messageId: 'attr' }] },
  ],
});
