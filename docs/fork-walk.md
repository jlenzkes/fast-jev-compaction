# Fork walks

Upstream ([tamaratran/fast-jev-compaction](https://github.com/tamaratran/fast-jev-compaction)) has not moved since this fork's base (`e3f262a7`, 18 Sep 2026), but its forks and its open issues and pull requests keep fixing the code we share. A *walk* reads all of them and harvests what this fork should have. This file is the record of each walk: what was read, what was taken, what was not and why, and what is left for next time, so that a later walk reads only what changed.

The first walk, around 9-11 Nov 2026, left no record of its coverage; what it took is FORK.md changes 1, 2 and 6, and what it refused is FORK.md's "Deliberately not taken". The walk of 1 Dec 2026 is the first recorded one.

## How to walk again

1. Run the walk script against the last recorded heads (needs the GitHub CLI, logged in; about 500 API calls of the 5,000 an hour allows):

   ```sh
   python tools/walk-forks.py <out-dir> --previous docs/fork-walk/heads-2026-12-01.tsv
   ```

   It compares every tip with `UPSTREAM_BASE`, the upstream sha this fork is based on: if this fork has merged upstream since, set it to the new merge base (`git merge-base HEAD upstream/main`) first, or upstream's own commits come back as fork ideas. Its last lines give the counts (597 forks, 326 branch tips and 1,690 commits on 1 Dec 2026). **A run that ends `INCOMPLETE` (exit code 2) lost a listing call - a rate limit, the network - so forks or branches are missing from every file: it is not a walk; run it again.** A tip more than 250 commits ahead prints `N ahead, only M listed` on stderr: read its missing commits from the fork directly (none on 1 Dec 2026; the most was 149). A failed comparison does not stop the run: it leaves a `compare failed` row in `heads.tsv` with GitHub's error, and on 1 Dec 2026 the only one was `Uhbif2/fast-jev-compaction` `master`, unrelated history; any other is a reason to run again.

   It writes `forks.tsv`, `heads.tsv`, `commits.tsv`, `upstream.tsv` and `new.tsv`. **`new.tsv` lists the branch tips that are new or moved since the last walk: that is the whole of the forks to read.** Its commits are the rows of the new `commits.tsv` whose sha is not in `docs/fork-walk/commits-2026-12-01.tsv`.
2. Read `upstream.tsv` rows numbered above 168, and any older one whose `updated` date is on or after the last walk's day: upstream issues carry measured bug reports, and the forks re-implement its open PRs.
3. Judge each idea against FORK.md (what the fork already has) and against this file's lists below (what was already decided), and check every claimed defect against our code before calling it one. Use the verdict words defined at the top of `docs/fork-walk/verdicts-2026-12-01.md`; a verdict there is one reader's judgment, not a settled decision, except where this file's "Decided against" says so.
4. Record the walk: a new section here, the new `heads`, `commits`, `forks` and `upstream` TSVs and a verdicts file under `docs/fork-walk/` dated the day of the walk, and FORK.md changes for whatever is built.

Done looks like: a run that did not end `INCOMPLETE`, every tip in `new.tsv` and every new upstream issue with a verdict, and the TSVs recorded for the next walk.

What the script does not see: forks of forks (it lists upstream's direct forks only; a fork of a fork that matters usually shows up as a PR or a fork's merged branch), and a fork pushed to in the same minute it was created (taken as never pushed).

## Walk of 1 Dec 2026

### Coverage (measured with `tools/walk-forks.py`; a second run reproduced every count)

- 597 forks of upstream; 179 had been pushed to after they were created; 326 fork branches not on upstream, 306 distinct tips (an upstream branch or PR head is not counted; a tip two forks share is read once, under the first); 1,690 non-merge commits on those tips that upstream main lacks, 1,647 of them in 141 forks other than this one. One tip, `Uhbif2/fast-jev-compaction` `master`, could not be compared (unrelated history); its other branch, `local`, was (15 commits).
- All 165 upstream issues and pull requests, by title; about 15 of them in full (#81, #107, #128, #129, #143, #148, #154, #164, #165, #167 among them).
- Every commit was given a verdict by one of four reader sessions, a shard each, told what this fork already has and what the harvest had already decided (`docs/fork-walk/verdicts-2026-12-01.md`, a section per fork, 140 sections). Each reader checked its file by script: every commit sha in its shard appears under its fork, except naytewilson's, judged by the files its branches touch (165 of its 198 shas are not named). The readers report 237 diffs read in full or in part (91, 91, 34 and 21); the rest were judged from the commit message and file list, mostly ports to other runtimes, renames and chores. naytewilson's 198 commits (a research lab under `src/lab`) were judged by the files they touch. The readers' accuracy over a whole shard was not measured; a CANDIDATE was checked against our code by its reader, not yet by a second one.

### Taken

FORK.md changes 10 to 16: surrogate-safe cuts (upstream #128); precompute skipped, subagent and non-answer turns ignored, guard claimed before the first await (#107); `pinnedTools` (mardawi `f8cec3b7`, #164); `/compact` instructions in the goal (kevinb6e `17f95a66`); the decision log opt-in (#146, #148, #158, #167, shkao); dense runs charged more (kevinb6e `333db43a`, #81); `maxRequestTokens` 60k, the waited retry and the pause while Jev fails (brain-lab-research `d5444c20`).

### Decided against

- **Deferring the compaction past `turn.complete`** (king-kloy `1a0f7089`, FlintWave): Claude Code 2.1.329 releases the turn before it runs `turn.complete` (read in the binary), so `$.session.compact()` from the hook is not refused for the turn that just ended.
- **A cap of 64 or 128 questions per request** (pranjalmaurya01 `f54bbe4d`, kevinb6e `49bb8abf`, PR #143): kevinb6e quoted a real `400 "Each request needs between 1 and 128 questions"` on 11 Oct 2026, but the current API spec has no maximum, the models page says there is no limit on the number of questions, and this fork's own compactions sent more than 200 questions a request (FORK.md change 4: 411 calls in four requests).
- **keepThreshold 0.6 and minReductionRatio 0.45 defaults** (kevinb6e `e3fd0b0c`): tuned on four OpenCode sessions; upstream #154 measured that Jev's scores shift as a whole with the shape of the state, so a threshold tuned elsewhere does not carry over.
- **Ports to other runtimes or decision models** (OpenCode, Codex, Hermes, pi, Antigravity, Ollama, Laya, Clef, OpenRouter, the Vercel gateway, local models): this fork is Claude Code and Jev only (README, "why Claude Code only").
- **Saving dropped results to files** (NourEldinShobier `8a63c317`, deadczarvc PR #120): FORK.md change 7 keeps nothing on disk; the transcript already holds every dropped result.
- **sinsforeal's handoff, standing and reply-gate system; CodeJuggernaut's relay handling; adapt-to-it's context-fold**: different products built on the plugin.
- **Not taken for now, may revisit**: redacting secrets from the Jev request (LonosCurse's narrow, linear version `75795ee6` is the best seen; the state never carries tool results, only inputs and texts); skipping Jev when `minReductionRatio` is out of reach (LonosCurse `b6d64651`, upstream PR #155).

### Candidates for the next harvest

Consolidated from the four shards; each was checked against our code by the reader that found it, and the shard verdicts carry its commits, evidence and citations. "Measured" means the fork reports a real observation. Sizes are the readers'.

**When the compaction frees too little, or fails**
- Skip (answer `{ skip }`) instead of falling back to the built-in summary when the engine did not ask for the compaction (a plugin, precompute or repeated `/compact`), and wait for regrowth before asking again. Measured: proboscis on billing (22 plugin compactions, 116 built-in summaries: below 40% reduction the cache rewrite took 24-1,214 responses to pay back); Lexus2016 live; avawd replay (fallbacks 22 to 16). Forks: avawd, TaylorWatson, G-S-Rodrigues, kjmagnan1s, proboscis, Lexus2016, QuanticPotatoes, luizgasparetto, artyomx33, Uhbif2, orangewk (a verdict-based variant). S. Needs the regrowth wait, or the skip repeats every turn.
- Before falling back, re-apply the same answers with the stubs deleted (Lexus2016 `7ec154be`, measured: stubbing freed 9-16% and skipped, the deletion pass 64%). S.
- A typed `/compact` applied whenever Jev frees anything (ferrisworks `bd4a01d9`). XS; a product choice.
- Install our own compaction when the built-in summary it fell back to fails or is aborted (deadczarvc-labs `a45402e9`, measured). S.
- Judge the fallback by real context size, not visible characters (8823-scholar, measured an estimated 120k against an actual 538k). S; log `$.session.usage()` after one of our compactions first.

**Jev requests**
- A deadline per request or per round (artyomx33 `d22c3bda`, measured hangs of 18-30 s; k-metehan, measured 122-183 s). The host charges `$.clock.sleep` against the hook's budget (deadczarvc `5bee206c`: an 8 s Retry-After overran it, and two overruns unload the plugin); the runtime lacks `AbortSignal.timeout` (3D-Stories `bb4c6963`). S.
- Keep the answers that came back when one request fails, and start no new request after a fatal error (k-metehan, aradox, lkntfnd, deadczarvc, Lexus2016; 8823-scholar measured that at a 6% failure rate only about 40% of 14-16-request compactions fully succeed). S.
- Single flight for `session.compact`: a second dispatch while one runs returns `{ skip }` (avawd `7d5ed313`, measured seven dispatches on a resumed 965k session). S.
- Retry a compaction refused because a queued turn is running, on a `$.clock.after` timer (avawd `c599765f`, measured). S.
- An empty transcript answers `{ skip }` instead of `next()` with no messages (avawd `c1bb056d`, measured a hook failure). XS.
- A call interrupted before its result sinks the whole hand-back through `unpairedTools`; exempt ids that were already unpaired in the input (orangewk `e1a77b50`, measured 13 of 80,847 calls). S.
- Recover from Jev's `max_tokens_exceeded` by halving the budgets (reliable-era `097fb15b`); retry a Cloudflare 403 once and report an HTML error by its title (sinsforeal). S, XS.

**What Jev is asked, and what it sees**
- True/false criteria on the two questions, and wording without "re-running the tool would do" (TaylorWatson, faheem91, tggo, hyofeng, LonosCurse, rallat; measured gains, but on few calls, and tggo's AUROC gain did not hold on a smaller cut). S, plus our own replay. `STATE_CONTEXT` still tells Jev "the assistant can always re-run a tool".
- A third question for calls that changed something (adapt-to-it, measured 0.84-0.96 for needed edits against 0.23-0.55); or a writing call never loses its record (brain-lab-research, measured 604 of 605 calls dropped). M.
- Ask in windows before the lossy fitting stages (8823-scholar `7fcfaa6f`, measured 442 of 443 dropped on a collapsed state). M; reverses change 6's "a history that fitted before is asked exactly as before".
- Keep host-written text (command echoes) out of the default goal (TaylorWatson, orangewk, kargnas; measured on two sessions). XS; check what our host lists first.
- Count `preserveRecentMessages` in API messages, not listed entries: the host lists one entry per content block (k-metehan `11bd2bef`). XS.

**What a stub keeps**
- A tail as well as the head, or head, fact lines and tail (avawd, faheem91, considerITman, deadczarvc-labs measured 211 of 211 facts kept). S for head and tail; `isCutResult` must learn the shape or change 4 breaks.
- Mark the narration whose stub change 4 deleted (orangewk, considerITman, sinsforeal). S; the failure change 3 was written against comes back after the second compaction.

**What the host does around a compaction (verify on our host first)**
- Images in tool results, and tools loaded by ToolSearch, may not survive a compaction, since every tool-result message goes back without its handle (k-metehan). M, S.
- Old attachments (skill listings, CLAUDE.md instructions) ride a user prompt's handle through every compaction: about 53k tokens measured in one Uhbif2 session. M.
- Subagent compactions: the built-in summary, or a higher minimum (upstream #107: subagents compacted three or more times repeated 452 of 7,967 calls; socialadsmentor, adapt-to-it). S; the plugin is 0.3-1.9 s against 102-166 s for the summary.

**Options, logs and docs**
- `baseUrl` from an option or the environment in the hook (seven forks; deadczarvc's https and loopback check). XS.
- The key from a command (`TYPESAFE_API_KEY_COMMAND`, NourEldinShobier `00eb1974`; faheem91 measured every compaction falling back without it). S.
- Toast only on a fallback (deadczarvc, socialadsmentor, NourEldinShobier: a toast on every success "read as an alarm"). XS.
- Keep `$.ui.log` lines under about 1,800 characters: the host stores longer ones cut (3D-Stories `b9dcd61c`, measured). XS; the decision log still splits at 4,096.
- Fallback reasons in the opt-in debug log; a version-agreement test for the manifests and `package.json` (still 0.2.0); a load receipt. XS each.
- Docs: on organisation-managed Claude Code a user-installed plugin's `session.compact` can be skipped (3D-Stories measured 0 of 107 compactions on 2.1.299-2.1.301; install through managed settings); pair `compactAtPercent` with `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` in SDK hosts. XS.
- `npm audit` reports 7 vulnerabilities in the dev dependencies (vitest). XS.

**Large, needs a design decision first**
- Jev scoring injected text and long assistant replies (upstream PR #141, kevinb6e `908c1148`, measured 1.3% to 95.4% on one text-heavy session): it breaks the rule that user and assistant text stays verbatim.
- Compact when the prompt cache is cold anyway (proboscis, measured from billing). M; only where `$.session.compact` is allowed.

**Found by this harvest's review**
- The waited retry fires every waiting request together after exactly 1 s, with no jitter, and each pool round of 8 adds a second on the failure path. XS.
