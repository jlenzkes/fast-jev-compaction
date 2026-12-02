import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PINNED_TOOLS } from '../src/compact.js';
import {
  compactSession,
  decisionLog,
  decisionLogLines,
  PUT_BACK_DEFAULTS,
  register,
  resolveHookConfig,
  summarize,
  toSessionMessages,
} from '../hooks/fast-jev.ts';
import { applyDecisions, collectToolCalls, decideCall, type Message } from '../src/index.js';

type SessionMessage = Message & { handle?: string };

function message(role: Message['role'], text: string, extra: Partial<SessionMessage> = {}): SessionMessage {
  return { role, text, toolUses: [], ...extra };
}

function call(id: string, tool: string, input: Record<string, unknown>, text: string): SessionMessage {
  return message('assistant', '', {
    toolUses: [{ tool_use_id: id, tool, input, text }],
    handle: `h-${id}`,
  });
}

function result(id: string, text: string, isError = false): SessionMessage {
  return message('user', '', { toolResults: [{ tool_use_id: id, text, isError }], handle: `r-${id}` });
}

const fileA = 'export const a = 1;\n'.repeat(50);

function transcript(): SessionMessage[] {
  return [
    message('user', 'Fix the failing test.', { handle: 'h-0' }),
    call('tool-1', 'Read', { file_path: 'src/a.ts' }, fileA),
    result('tool-1', fileA),
    call('tool-2', 'Bash', { command: 'npm test' }, 'FAIL'),
    result('tool-2', 'FAIL b.test.ts: expected 2 to be 3', true),
    message('assistant', 'Fixing now.', { handle: 'h-5' }),
    message('user', 'go ahead', { handle: 'h-6' }),
  ];
}

function jevFetch(answer: (name: string) => number, bodies: string[] = []) {
  return async (_url: string, init?: { body?: string }) => {
    bodies.push(init?.body ?? '');
    const { questions } = JSON.parse(init?.body ?? '{}') as { questions: Record<string, unknown> };
    const answers = Object.fromEntries(
      Object.keys(questions).map((key) => [key, { type: 'noul', noul: answer(key) }]),
    );
    return { status: 200, ok: true, text: JSON.stringify({ answers }) };
  };
}

describe('hook config', () => {
  it('reads userConfig values and falls back to defaults', () => {
    expect(resolveHookConfig({})).toEqual({
      compactAtPercent: 60,
      minReductionRatio: 0.25,
      model: 'jev-latest',
      dropCalls: false,
      note: true,
      logDecisions: false,
      ignoredOptions: [],
      ...PUT_BACK_DEFAULTS,
    });
    expect(resolveHookConfig({ dropCalls: true }).dropCalls).toBe(true);
    expect(resolveHookConfig({ note: false }).note).toBe(false);
    expect(resolveHookConfig({ putBackBudget: 5, reportHeadChars: 6, taskHeadChars: 7, hostLineChars: 8 })).toMatchObject({
      putBackBudget: 5,
      reportHeadChars: 6,
      taskHeadChars: 7,
      hostLineChars: 8,
    });
    expect(
      resolveHookConfig({ apiKey: 'k', keepThreshold: 0.3, maxStateTokens: 1000, model: 'jev-x', goal: 'g', compactAtPercent: 'no' }),
    ).toEqual({
      apiKey: 'k',
      keepThreshold: 0.3,
      maxStateTokens: 1000,
      model: 'jev-x',
      goal: 'g',
      compactAtPercent: 60,
      minReductionRatio: 0.25,
      dropCalls: false,
      note: true,
      logDecisions: false,
      ignoredOptions: [],
      ...PUT_BACK_DEFAULTS,
    });
  });
});

describe('session message mapping', () => {
  it('keeps the engine object only for a plain user message; every other message is a handle-less copy', () => {
    const messages = transcript();
    const calls = collectToolCalls(messages, 0);
    const decisions = [
      decideCall(calls[0]!, { keepCall: 0.9, keepResult: 0.1 }, { keepThreshold: 0.5 }),
      decideCall(calls[1]!, { keepCall: 0.9, keepResult: 0.9 }, { keepThreshold: 0.5 }),
    ];
    messages[1]!.toolUses[0]!.text = 'x'.repeat(2000);
    messages[2]!.toolResults![0]!.text = 'x'.repeat(2000);
    const out = toSessionMessages(messages, applyDecisions(messages, decisions, calls, 300));
    expect(out).toHaveLength(messages.length);
    expect(out[0]).toBe(messages[0]);
    expect(out[1]?.handle).toBeUndefined();
    expect(out[1]?.toolUses[0]?.text).toMatch(
      new RegExp(`^${'x'.repeat(300)}\\n\\[fast-jev-compaction truncated 1700 chars`),
    );
    expect(out[2]?.handle).toBeUndefined();
    expect(out[2]?.toolResults?.[0]?.text).toMatch(
      new RegExp(`^${'x'.repeat(300)}\\n\\[fast-jev-compaction truncated 1700 chars`),
    );
    expect(out[2]?.toolResults?.[0]).toMatchObject({ tool_use_id: 'tool-1', isError: false });
    // Untouched, but not a plain user message: same content, no handle, so a
    // reopen cannot follow the handle back to the uncompacted transcript.
    expect(out[3]?.handle).toBeUndefined();
    expect(out[3]?.toolUses[0]).toBe(messages[3]!.toolUses[0]);
    expect(out[4]?.handle).toBeUndefined();
    expect(out[4]?.toolResults?.[0]).toBe(messages[4]!.toolResults![0]);
  });

  it('keeps short dropped-result content unchanged, without its handle', () => {
    const messages = transcript();
    messages[1]!.toolUses[0]!.text = 'y'.repeat(100);
    messages[2]!.toolResults![0]!.text = 'y'.repeat(100);
    const calls = collectToolCalls(messages, 0);
    const decisions = [
      decideCall(calls[0]!, { keepCall: 0.9, keepResult: 0.1 }, { keepThreshold: 0.5 }),
      decideCall(calls[1]!, { keepCall: 0.9, keepResult: 0.9 }, { keepThreshold: 0.5 }),
    ];
    const out = toSessionMessages(messages, applyDecisions(messages, decisions, calls, 300));
    expect(out[1]?.toolUses[0]).toBe(messages[1]!.toolUses[0]);
    expect(out[1]?.handle).toBeUndefined();
    expect(out[2]?.toolResults?.[0]).toBe(messages[2]!.toolResults![0]);
    expect(out[2]?.handle).toBeUndefined();
  });
});

describe('compactSession', () => {
  it('runs the library over the engine fetch and reports the outcome', async () => {
    const bodies: string[] = [];
    const config = { ...resolveHookConfig({ preserveRecentMessages: 1 }), apiKey: 'k', model: 'jev-x' };
    const { result: output, messages } = await compactSession(
      transcript(),
      config,
      jevFetch((name) => (name === 'call_t2' || name === 'result_t2' ? 0.9 : 0.1), bodies),
    );
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0]!).model).toBe('jev-x');
    expect(output.decisions.map((d) => d.action)).toEqual(['stub_call', 'keep']);
    // Only plain user messages keep their handle.
    expect(messages.map((m) => m.handle)).toEqual(['h-0', undefined, undefined, undefined, undefined, undefined, 'h-6']);
    expect(summarize(output)).toMatch(/^\d+% reduction; 1 kept, 1 call_stubbed; state ~\d+ tokens \(full\) in 1 request\(s\)$/);
    expect(decisionLog(output)).toBe('t1:Read:stub_call/call=0.10/result=0.10 t2:Bash:keep/call=0.90/result=0.90');
    expect(decisionLogLines(output)).toEqual([`decisions: ${decisionLog(output)}`]);
  });

  it('splits a long decision log into ui.log lines under the host limit', async () => {
    const config = { ...resolveHookConfig({ preserveRecentMessages: 1 }), apiKey: 'k' };
    const { result: output } = await compactSession(transcript(), config, jevFetch(() => 0.1));
    const lines = decisionLogLines(output, 60);
    expect(lines).toEqual([
      'decisions (1/2): t1:Read:stub_call/call=0.10/result=0.10',
      'decisions (2/2): t2:Bash:stub_call/call=0.10/result=0.10',
    ]);
    expect(lines.every((line) => line.length <= 60)).toBe(true);
    expect(decisionLogLines({ ...output, decisions: [] })).toEqual(['decisions: (none)']);
  });

  it('throws on a missing key and on failed requests so the hook falls back', async () => {
    const config = resolveHookConfig({ preserveRecentMessages: 1 });
    await expect(compactSession(transcript(), config, jevFetch(() => 0))).rejects.toThrow(/TYPESAFE_API_KEY/);
    await expect(
      compactSession(transcript(), { ...config, apiKey: 'k' }, async () => ({ status: 500, ok: false, text: 'x' })),
    ).rejects.toThrow(/500/);
  });
});

describe('auto-compact on turn.complete', () => {
  type Handler = (...args: any[]) => Promise<unknown>;
  const HEADLESS = '$.session.compact: not available in a headless (-p / SDK) session yet';

  function setup(compact: () => Promise<void>, options: Record<string, unknown> = {}) {
    const handlers: Record<string, Handler> = {};
    const logs: string[] = [];
    const toasts: string[] = [];
    const bodies: string[] = [];
    const sleeps: number[] = [];
    let busy = 0;
    let percent = 0;
    let compactCalls = 0;
    let usageCalls = 0;
    let key: string | undefined = 'k';
    let usageGate: Promise<void> = Promise.resolve();
    const $ = {
      session: {
        usage: async () => {
          usageCalls += 1;
          await usageGate;
          return { context: { percent } };
        },
        compact: () => {
          compactCalls += 1;
          return compact();
        },
        id: async () => 'session',
        cwd: async () => 'c:/nowhere',
      },
      env: { get: async (name: string) => (name === 'TYPESAFE_API_KEY' ? key : undefined) },
      settings: { read: async () => ({}) },
      fs: { exists: async () => false },
      clock: { sleep: async (ms: number) => void sleeps.push(ms) },
      ui: { log: (text: string) => logs.push(text), toast: (text: string) => toasts.push(text) },
      http: {
        fetch: async (url: string, init?: { body?: string }) => {
          if (busy > 0) {
            busy -= 1;
            return { status: 429, ok: false, text: 'slow down' };
          }
          return jevFetch(() => 0.1, bodies)(url, init);
        },
      },
    };
    (register as any)((name: string, handler: Handler) => (handlers[name] = handler), options);
    const next = async (event: unknown) => event;
    return {
      logs,
      toasts,
      bodies,
      sleeps,
      busyFor: (n: number) => {
        busy = n;
      },
      compactCalls: () => compactCalls,
      usageCalls: () => usageCalls,
      setKey: (value: string | undefined) => {
        key = value;
      },
      holdUsage: () => {
        let release = () => {};
        usageGate = new Promise<void>((resolve) => {
          release = resolve;
        });
        return () => release();
      },
      compactWith: (event: Record<string, unknown>) => handlers['session.compact']!($, event, next),
      turn: (at: number, extra: Record<string, unknown> = {}) => {
        percent = at;
        return handlers['turn.complete']!($, { reason: 'answer', ...extra }, next);
      },
      compactEvent: () => handlers['session.compact']!($, { messages: [] }, next),
    };
  }

  const headless = () => Promise.reject(new Error(HEADLESS));

  it('nudges once when a headless host refuses, and stops asking it to compact', async () => {
    const t = setup(headless);
    await t.turn(61);
    await t.turn(62);
    await t.turn(65);
    expect(t.toasts).toEqual([
      'context at 61%: type /compact at a natural stopping point (auto-compact cannot run in this host)',
    ]);
    expect(t.logs.some((line) => line.includes('auto-compact skipped'))).toBe(false);
    expect(t.compactCalls()).toBe(1);
  });

  it('nudges again after context grows another step', async () => {
    const t = setup(headless);
    await t.turn(61);
    await t.turn(70);
    await t.turn(71);
    await t.turn(82);
    expect(t.toasts.map((text) => text.slice(0, 14))).toEqual([
      'context at 61%',
      'context at 71%',
      'context at 82%',
    ]);
  });

  it('nudges afresh after a compaction or a drop below the threshold', async () => {
    const t = setup(headless);
    await t.turn(61);
    await t.compactEvent();
    await t.turn(62);
    await t.turn(40);
    await t.turn(63);
    // The compaction itself toasts its own outcome; only the nudges matter here.
    const nudges = t.toasts.filter((text) => text.startsWith('context at'));
    expect(nudges.map((text) => text.slice(0, 14))).toEqual([
      'context at 61%',
      'context at 62%',
      'context at 63%',
    ]);
  });

  it('stays quiet below the threshold', async () => {
    const t = setup(headless);
    await t.turn(59);
    expect(t.toasts).toEqual([]);
    expect(t.compactCalls()).toBe(0);
  });

  it('compacts without a nudge where the host allows it', async () => {
    const t = setup(async () => undefined);
    await t.turn(61);
    await t.turn(62);
    expect(t.compactCalls()).toBe(2);
    expect(t.toasts).toEqual([]);
  });

  it('logs any other refusal as before', async () => {
    const t = setup(() => Promise.reject(new Error('boom')));
    await t.turn(61);
    expect(t.logs).toEqual(['auto-compact skipped (boom)']);
    expect(t.toasts).toEqual([]);
  });

  it("ignores a subagent's turn and a turn that did not end with an answer", async () => {
    const t = setup(async () => undefined);
    await t.turn(90, { agentId: 'helper-1' });
    for (const reason of ['aborted', 'refusal', 'error']) await t.turn(90, { reason });
    expect(t.usageCalls()).toBe(0);
    expect(t.compactCalls()).toBe(0);
    await t.turn(90);
    expect(t.compactCalls()).toBe(1);
  });

  it('claims the guard before reading usage, so overlapping turns compact once', async () => {
    const t = setup(async () => undefined);
    const release = t.holdUsage();
    const first = t.turn(90);
    const second = t.turn(90);
    release();
    await Promise.all([first, second]);
    expect(t.usageCalls()).toBe(1);
    expect(t.compactCalls()).toBe(1);
    await t.turn(90);
    expect(t.compactCalls()).toBe(2);
  });

  it('pauses early compaction and the nudge while Jev fails, until a compaction succeeds', async () => {
    const t = setup(async () => undefined, { preserveRecentMessages: 1 });
    t.setKey(undefined);
    await t.compactWith({ trigger: 'auto', messages: [] });
    expect(t.toasts.at(-1)).toMatch(/TYPESAFE_API_KEY.*auto-compact at 60% and its nudge are paused until a compaction succeeds/);
    await t.compactWith({ trigger: 'auto', messages: [] });
    expect(t.toasts.at(-1)).not.toMatch(/paused/);
    await t.turn(90);
    expect(t.compactCalls()).toBe(0);
    t.setKey('k');
    // Jev answers (the result is then below the minimum: a fallback, but not Jev failing).
    await t.compactWith({ trigger: 'manual', messages: transcript() });
    expect(t.bodies.length).toBeGreaterThan(0);
    await t.turn(90);
    expect(t.compactCalls()).toBe(1);
  });

  it('pauses the headless nudge too while Jev fails', async () => {
    const t = setup(headless);
    t.setKey(undefined);
    await t.compactWith({ trigger: 'auto', messages: [] });
    const before = t.toasts.length;
    await t.turn(61);
    await t.turn(75);
    expect(t.toasts.length).toBe(before);
  });

  it('skips a precompute without asking Jev or showing anything', async () => {
    const t = setup(async () => undefined);
    const out = (await t.compactWith({ trigger: 'precompute', messages: transcript() })) as { skip?: string };
    expect(out.skip).toMatch(/not ahead of it/);
    expect(t.bodies).toEqual([]);
    expect(t.toasts).toEqual([]);
    expect(t.logs).toEqual([]);
  });

  it("carries /compact's instructions into Jev's goal", async () => {
    const t = setup(async () => undefined, { preserveRecentMessages: 1 });
    await t.compactWith({ trigger: 'manual', messages: transcript(), instructions: 'keep the test output' });
    expect(t.bodies.length).toBeGreaterThan(0);
    for (const body of t.bodies) {
      expect(JSON.parse(body).state.goal).toMatch(/The user asked this compaction: keep the test output$/);
    }
  });

  it("waits through the host's clock before retrying a 429", async () => {
    const t = setup(async () => undefined, { preserveRecentMessages: 1 });
    t.busyFor(1);
    await t.compactWith({ trigger: 'manual', messages: transcript() });
    expect(t.sleeps).toEqual([1_000]);
    expect(t.bodies.length).toBeGreaterThan(0);
    expect(t.toasts.at(-1)).not.toMatch(/429/);
  });

  it('logs per-call decisions only when logDecisions is set', async () => {
    const quiet = setup(async () => undefined, { preserveRecentMessages: 1 });
    await quiet.compactWith({ trigger: 'manual', messages: transcript() });
    expect(quiet.logs.some((line) => line.startsWith('decisions'))).toBe(false);
    expect(quiet.logs.length).toBeGreaterThan(0);
    const verbose = setup(async () => undefined, { preserveRecentMessages: 1, logDecisions: true });
    await verbose.compactWith({ trigger: 'manual', messages: transcript() });
    expect(verbose.logs.some((line) => line.startsWith('decisions'))).toBe(true);
  });
});

describe('pinned tools in the hook', () => {
  it('reads a comma-separated list, an empty one, and keeps the default otherwise', () => {
    expect(resolveHookConfig({ pinnedTools: ' Agent , Skill,,' }).pinnedTools).toEqual(['Agent', 'Skill']);
    expect(resolveHookConfig({ pinnedTools: '' }).pinnedTools).toEqual([]);
    expect(resolveHookConfig({}).pinnedTools).toBeUndefined();
    const odd = resolveHookConfig({ pinnedTools: 3 });
    expect(odd.pinnedTools).toBeUndefined();
    expect(odd.ignoredOptions).toEqual(['pinnedTools is not a comma-separated list of tool names; the default list kept']);
  });

  it("declares the library's default list as the manifest default", () => {
    const manifest = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8'));
    expect(manifest.userConfig.pinnedTools.default.split(',')).toEqual([...DEFAULT_PINNED_TOOLS]);
    expect(manifest.userConfig.maxRequestTokens.default).toBe(60_000);
    expect(manifest.userConfig.logDecisions.default).toBe(false);
  });
});
