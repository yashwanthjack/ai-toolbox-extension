import test from 'node:test';
import assert from 'node:assert/strict';

import { ALL_PLATFORMS, PLATFORM_META } from '../src/core/types.ts';
import { parsePromptVariables, interpolatePrompt } from '../src/prompts/variables.ts';
import { estimateTokens, getHandoffTargetUrl, packConversationContext } from '../src/handoff/packer.ts';
import { createZipBytes } from '../src/export/zip.ts';
import {
  buildZipEntries,
  extractCodeAndArtifacts,
  formatChatAsJson,
  formatChatAsMarkdown,
  formatChatAsPlainText,
  sanitizeFilename,
} from '../src/export/exporter.ts';

test('platform metadata covers all 4 supported AI platforms', () => {
  assert.deepEqual([...ALL_PLATFORMS], ['chatgpt', 'claude', 'gemini', 'grok']);
  for (const id of ALL_PLATFORMS) {
    assert.ok(PLATFORM_META[id].displayName.length > 0);
    assert.ok(PLATFORM_META[id].origin.startsWith('https://'));
  }
});

test('parsePromptVariables deduplicates and captures defaults', () => {
  const vars = parsePromptVariables(
    'Write a {{tone=concise}} guide on {{topic}} for {{ topic }} using {{lang=TypeScript}}.'
  );
  assert.deepEqual(vars, [
    { name: 'tone', defaultValue: 'concise' },
    { name: 'topic', defaultValue: '' },
    { name: 'lang', defaultValue: 'TypeScript' },
  ]);
});

test('interpolatePrompt substitutes provided values and falls back to defaults', () => {
  const template = 'Explain {{topic}} in a {{tone=concise}} way for {{topic}}.';
  assert.equal(
    interpolatePrompt(template, { topic: 'IndexedDB' }),
    'Explain IndexedDB in a concise way for IndexedDB.'
  );
  assert.equal(
    interpolatePrompt(template, { topic: 'IndexedDB', tone: 'deep' }),
    'Explain IndexedDB in a deep way for IndexedDB.'
  );
});

test('packConversationContext keeps newest turns inside token budget', () => {
  const messages = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `Message ${i + 1}: ` + 'x'.repeat(300),
  }));

  const packed = packConversationContext(
    { title: 'Payment Setup', platform: 'chatgpt', url: 'https://chatgpt.com/c/abc', messages },
    { maxTurns: 6, maxTokens: 450, targetPlatform: 'claude' }
  );

  assert.equal(packed.totalTurns, 10);
  assert.equal(packed.truncated, true);
  assert.ok(packed.includedTurns >= 1 && packed.includedTurns < 10);
  assert.ok(packed.text.includes('Message 10:'));
  assert.ok(packed.text.includes('Claude'));
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(getHandoffTargetUrl('gemini'), 'https://gemini.google.com');
});

test('createZipBytes outputs valid PKZIP local header and EOCD signatures', () => {
  const zip = createZipBytes([
    { filename: 'chatgpt/a.md', content: '# Chat A' },
    { filename: 'claude/b.json', content: '{"ok":true}' },
  ]);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50); // Local header signature
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50); // EOCD signature
  assert.equal(view.getUint16(zip.length - 12, true), 2); // Total entries
});

test('exporter sanitizes filenames, extracts code/artifacts, and formats MD/JSON/TXT/ZIP', () => {
  assert.equal(sanitizeFilename('Build: A/B*Test? <v1>'), 'Build_ABTest_v1');

  const chat = {
    id: 'chatgpt_1',
    platform: 'chatgpt',
    title: 'Code Review',
    url: 'https://chatgpt.com/c/1',
    tags: ['ts'],
    messages: [
      { role: 'user', content: 'Review this snippet' },
      {
        role: 'assistant',
        content: 'Here it is:\n```ts\nconst x = 42;\n```\n<antArtifact title="Helper">export const y = 1;</antArtifact>',
      },
    ],
    exportedAt: new Date('2026-12-19T00:00:00Z'),
  };

  const blocks = extractCodeAndArtifacts(chat.messages);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].kind, 'code');
  assert.equal(blocks[0].language, 'ts');
  assert.equal(blocks[1].kind, 'artifact');

  const md = formatChatAsMarkdown(chat);
  assert.ok(md.includes('# Code Review'));
  assert.ok(md.includes('#ts'));

  const codeMd = formatChatAsMarkdown(chat, { codeOnly: true });
  assert.ok(codeMd.includes('const x = 42;'));
  assert.ok(codeMd.includes('Artifact: Helper'));

  const json = JSON.parse(formatChatAsJson(chat, { codeOnly: true }));
  assert.equal(json.blocks.length, 2);

  const txt = formatChatAsPlainText(chat);
  assert.ok(txt.includes('Code Review'));

  const entries = buildZipEntries([chat, { ...chat, id: 'chatgpt_2' }], { innerFormat: 'md' });
  assert.equal(entries.length, 3); // 2 chats + manifest.json
  assert.equal(entries[2].filename, 'manifest.json');
  assert.notEqual(entries[0].filename, entries[1].filename);
});
