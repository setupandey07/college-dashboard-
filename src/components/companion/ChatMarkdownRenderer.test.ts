import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseChatMarkdown,
  parseInlineMarkdownTokens
} from './ChatMarkdownRenderer';

test('parseChatMarkdown parses headings, lists, and fenced code blocks without HTML injection', () => {
  const sample = `### Exam Plan
1. Review **PID** control
2. Check \`KVL\` equations

- Bullet A
- Bullet B

\`\`\`python
print("ok")
\`\`\`

<script>alert("xss")</script>`;

  const blocks = parseChatMarkdown(sample);
  assert.equal(blocks[0].type, 'h3');
  assert.equal(blocks[0].text, 'Exam Plan');
  assert.equal(blocks[1].type, 'ol');
  assert.equal(blocks[1].items.length, 2);
  assert.equal(blocks[2].type, 'ul');
  assert.deepEqual(blocks[2].items, ['Bullet A', 'Bullet B']);
  assert.equal(blocks[3].type, 'code');
  assert.equal(blocks[3].lang, 'python');
  assert.equal(blocks[3].text, 'print("ok")');
  assert.equal(blocks[4].type, 'p');
  assert.equal(blocks[4].text, '<script>alert("xss")</script>');
});

test('parseInlineMarkdownTokens isolates bold, inline code, math, and plain text safely', () => {
  const tokens = parseInlineMarkdownTokens('Use **bold**, `x = 1`, and $E = mc^2$.');
  assert.deepEqual(tokens, [
    { type: 'text', value: 'Use ' },
    { type: 'bold', value: 'bold' },
    { type: 'text', value: ', ' },
    { type: 'code', value: 'x = 1' },
    { type: 'text', value: ', and ' },
    { type: 'math', value: 'E = mc^2' },
    { type: 'text', value: '.' }
  ]);
});
