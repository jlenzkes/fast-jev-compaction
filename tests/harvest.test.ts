// The 1 Dec 2026 fork harvest: surrogate-safe cuts, dense-run token estimate,
// pinned tools, /compact instructions in the goal, and the waited retry.
import { describe, expect, it } from 'vitest';
import {
  applyDecisions,
  buildJevRequest,
  collectToolCalls,
  compact,
  estimateTokens,
  fitState,
  type JevAsker,
  type JevQuestions,
  type Message,
} from '../src/index.js';
import { truncate } from '../src/state.js';
import { headOf, tailOf, wellFormed } from '../src/text.js';
import { RETRY_DELAY_MS } from '../src/compact.js';

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const FIRE = '\u{1F525}';

function message(role: Message['role'], text: string, extra: Partial<Message> = {}): Message {
  return { role, text, toolUses: [], ...extra };
}

function call(id: string, tool: string, input: Record<string, unknown>, text: string): Message {
  return message('assistant', '', { toolUses: [{ tool_use_id: id, tool, input, text }] });
}

function result(id: string, text: string): Message {
  return message('user', '', { toolResults: [{ tool_use_id: id, text, isError: false }] });
}

function fakeJev(answer: (name: string) => number, asked: string[][] = []): JevAsker {
  return {
    async ask(_state, questions: JevQuestions) {
      asked.push(Object.keys(questions));
      return {
        answers: Object.fromEntries(Object.keys(questions).map((key) => [key, { type: 'noul' as const, noul: answer(key) }])),
      };
    },
  };
}

describe('surrogate-safe cuts', () => {
  it('never splits a pair at either end, and cuts exactly elsewhere', () => {
    const text = `ab${FIRE}${FIRE}cd`;
    for (let n = 0; n <= text.length; n++) {
      expect(LONE.test(headOf(text, n))).toBe(false);
      expect(LONE.test(tailOf(text, n))).toBe(false);
      expect(headOf(text, n).length).toBeGreaterThanOrEqual(n - 1);
      expect(tailOf(text, n).length).toBeGreaterThanOrEqual(n - 1);
    }
    expect(headOf('abcdef', 3)).toBe('abc');
    expect(tailOf('abcdef', 3)).toBe('def');
    expect(headOf(text, 3)).toBe('ab');
    expect(tailOf(text, 3)).toBe('cd');
  });

  it('truncate and the abridged state leave no half emoji', () => {
    expect(LONE.test(truncate(`ab${FIRE.repeat(4)}`, 4))).toBe(false);
    const long = `${FIRE.repeat(300)}`;
    const messages = [message('user', 'go'), message('assistant', long), message('user', 'next')];
    const state = fitState(messages, [], { maxStateTokens: 300, preserveRecentMessages: 1, goal: 'g' });
    expect(LONE.test(JSON.stringify(state.state))).toBe(false);
    expect(JSON.stringify(state.state)).not.toMatch(/\\ud[89a-f]/i);
  });

  it('cut tool results and inputs in the history keep every pair whole', () => {
    const output = `${'x'.repeat(299)}${FIRE.repeat(300)}`;
    const input = { command: `${'y'.repeat(299)}${FIRE.repeat(300)}` };
    const messages = [message('user', 'go'), call('u1', 'Bash', input, output), result('u1', output), message('user', 'next')];
    const calls = collectToolCalls(messages, 0);
    for (const action of ['drop_result', 'stub_call'] as const) {
      const out = applyDecisions(messages, [{ id: calls[0]!.id, tool: 'Bash', action, reason: 'result_dropped', keepCall: 0, keepResult: 0 }], calls, 300);
      expect(LONE.test(JSON.stringify(out))).toBe(false);
      expect(JSON.stringify(out)).not.toMatch(/\\ud[89a-f]/i);
      const text = out[2]!.toolResults![0]!.text;
      expect(text).toContain(`truncated ${output.length - 299} chars of this tool result`);
    }
  });

  it('the request body replaces a lone surrogate that came in with the conversation', () => {
    const request = buildJevRequest({ apiKey: 'k' }, { history: [{ text: `half \uD83D here` }] }, {});
    expect(request.body).not.toMatch(/\\ud83d/i);
    expect(JSON.parse(request.body).state.history[0].text).toBe('half � here');
    expect(wellFormed(`ok ${FIRE}`)).toBe(`ok ${FIRE}`);
  });
});

describe('dense-run token estimate', () => {
  /** The estimator before this change, so the new one can be shown never to estimate below it. */
  function previousEstimate(text: string): number {
    let tokens = 0;
    for (const [piece] of text.matchAll(/[A-Za-z]+|\d+|[^\sA-Za-z\d]/g)) {
      const first = piece.charCodeAt(0);
      if (first >= 48 && first <= 57) tokens += piece.length / 2;
      else if ((first >= 65 && first <= 90) || (first >= 97 && first <= 122)) tokens += 1 + Math.floor((piece.length - 1) / 6);
      else tokens += 0.9;
    }
    return Math.ceil(tokens);
  }

  it('charges digests and base64 at least three characters per token', () => {
    const digest = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const blob = 'c3RhcnQgdGhlIGNvbXBhY3Rpb24gZnJvbSB0aGUgaG9vayBhbmQga2VlcCBpdCBydW5uaW5n';
    const starved = 'bcdfghjklmnpqrstvwxyzbcdfghjk';
    for (const text of [digest, blob, starved]) {
      expect(estimateTokens(text)).toBeGreaterThanOrEqual(Math.ceil(text.length / 3));
    }
    // The hex digest's digit runs were already charged above the floor; base64
    // and consonant runs were not.
    expect(estimateTokens(blob)).toBeGreaterThan(previousEstimate(blob));
    expect(estimateTokens(starved)).toBeGreaterThan(previousEstimate(starved));
  });

  it('keeps prose, filler and non-ASCII text exactly where they were', () => {
    const samples = [
      'The quick brown fox jumps over the lazy dog and reads the transcript again. '.repeat(3),
      'x'.repeat(200),
      'estimateTokens',
      'utf8 base64',
      `naïve café ${FIRE} 漢字`,
      '',
    ];
    for (const text of samples) expect(estimateTokens(text)).toBe(previousEstimate(text));
  });

  it('never estimates below the estimator it replaces', () => {
    const mixed = [
      'Fix the failing test in src/a.ts, then re-run the suite.',
      JSON.stringify({ tool_use_id: 'toolu_01A9c8f2e3d4', file_path: '/Users/x/src/module-0.ts', n: 42 }),
      'sha256=d41d8cd98f00b204e9800998ecf8427e 3f2504e0-4f89-41d3-9a0c-0305e82c3301',
      'line 1: ok\nline 2: ok\n'.repeat(10),
    ].join('\n');
    expect(estimateTokens(mixed)).toBeGreaterThanOrEqual(previousEstimate(mixed));
  });
});

describe('pinned tools', () => {
  const history = (): Message[] => [
    message('user', 'start'),
    call('ask-1', 'AskUserQuestion', { questions: [] }, ''),
    result('ask-1', 'User answered: keep the old API'),
    call('agent-1', 'Agent', { prompt: 'look' }, ''),
    result('agent-1', 'report: found it. agentId: a1'),
    call('read-1', 'Read', { file_path: 'src/a.ts' }, 'x'.repeat(2_000)),
    result('read-1', 'x'.repeat(2_000)),
    message('user', 'next'),
  ];

  it('never asks about a pinned tool and keeps it whole, wherever it sits', async () => {
    const asked: string[][] = [];
    const out = await compact(history(), fakeJev(() => 0, asked), { preserveRecentMessages: 1, dropCalls: false });
    expect(asked.flat().every((name) => name.endsWith('t3'))).toBe(true);
    expect(out.decisions.map((d) => [d.tool, d.reason])).toEqual([
      ['AskUserQuestion', 'pinned'],
      ['Agent', 'pinned'],
      ['Read', 'call_stubbed'],
    ]);
    expect(out.messages[2]!.toolResults![0]!.text).toBe('User answered: keep the old API');
    expect(out.stats.pinned).toBe(2);
  });

  it('pins only the listed tools, and none for an empty list', async () => {
    const asked: string[][] = [];
    await compact(history(), fakeJev(() => 1, asked), { preserveRecentMessages: 1, pinnedTools: ['Agent'] });
    expect(asked.flat().sort()).toEqual(['call_t1', 'call_t3', 'result_t1', 'result_t3']);
    asked.length = 0;
    await compact(history(), fakeJev(() => 1, asked), { preserveRecentMessages: 1, pinnedTools: [] });
    expect(asked.flat()).toHaveLength(6);
  });
});

describe("/compact's instructions", () => {
  it('are appended to the goal, cut to 500 characters', () => {
    const messages = [message('user', 'fix the bug'), message('assistant', 'ok')];
    const fit = { maxStateTokens: 25_000, preserveRecentMessages: 0, goal: '' };
    expect((fitState(messages, [], { ...fit, instructions: '  keep the auth work ' }).state as { goal: string }).goal).toBe(
      'fix the bug\n\nThe user asked this compaction: keep the auth work',
    );
    expect((fitState(messages, [], fit).state as { goal: string }).goal).toBe('fix the bug');
    const long = (fitState(messages, [], { ...fit, goal: 'g', instructions: 'z'.repeat(2_000) }).state as { goal: string }).goal;
    expect(long.length).toBe('g\n\nThe user asked this compaction: '.length + 500);
  });
});

describe('the retry after a 429 or 5xx', () => {
  const messages = (): Message[] => [
    message('user', 'start'),
    call('read-1', 'Read', { file_path: 'a' }, 'x'.repeat(2_000)),
    result('read-1', 'x'.repeat(2_000)),
    message('user', 'next'),
  ];
  function flaky(status: number): JevAsker & { calls: number } {
    const asker = {
      calls: 0,
      async ask(state: unknown, questions: JevQuestions) {
        asker.calls += 1;
        if (asker.calls === 1) throw new Error(`Jev request failed (${status}): busy`);
        return fakeJev(() => 1).ask(state as never, questions);
      },
    };
    return asker;
  }

  it('waits RETRY_DELAY_MS through the given sleep, then asks again', async () => {
    const waits: number[] = [];
    const asker = flaky(429);
    const out = await compact(messages(), asker, { preserveRecentMessages: 1, sleep: async (ms) => void waits.push(ms) });
    expect(waits).toEqual([RETRY_DELAY_MS]);
    expect(asker.calls).toBe(2);
    expect(out.decisions[0]!.reason).toBe('kept');
  });

  it('retries at once with no sleep, and does not retry a 400', async () => {
    const asker = flaky(503);
    await compact(messages(), asker, { preserveRecentMessages: 1 });
    expect(asker.calls).toBe(2);
    const waits: number[] = [];
    await expect(compact(messages(), flaky(400), { preserveRecentMessages: 1, sleep: async (ms) => void waits.push(ms) })).rejects.toThrow(/400/);
    expect(waits).toEqual([]);
  });
});
