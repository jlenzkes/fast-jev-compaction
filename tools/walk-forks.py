"""Walk the forks of tamaratran/fast-jev-compaction and list what they hold that upstream does not.

Writes, into OUT_DIR:
  forks.tsv    every fork: full_name, created_at, pushed_at
  heads.tsv    every branch tip of a fork pushed after it was created, that is not an upstream
               branch or PR head: fork, branch, sha, ahead_by, behind_by, last commit date
  commits.tsv  every non-merge commit those tips hold that upstream main lacks, once per sha:
               date, sha8, forks carrying it, title
  new.tsv      with --previous: the heads.tsv rows whose sha is not in the previous walk's heads.tsv,
               which is the whole of what a repeat walk has to read
  upstream.tsv upstream issues and PRs: number, kind, state, created, updated, author, title

Usage (needs the GitHub CLI, logged in; about one API call per fork plus one per branch tip):
  python tools/walk-forks.py OUT_DIR [--previous docs/fork-walk/heads-2026-12-01.tsv]

Compares against UPSTREAM_BASE, the upstream main sha this fork is based on. GitHub lists at most 250
commits per comparison, so a tip further ahead than that is listed short (none was on 1 Dec 2026).
"""

import argparse
import json
import pathlib
import subprocess
import sys

UPSTREAM = 'tamaratran/fast-jev-compaction'
UPSTREAM_BASE = 'e3f262a7f4d42bd8dd32ced30d26176f7cb545b0'


# Listing calls that failed: a fork, a branch list or upstream's issues went
# unread, so the walk is incomplete and the script exits non-zero.
LOST: list[str] = []
# The last error text of a call that failed, for the row it leaves in heads.tsv.
LAST_ERROR = ['']


def gh(path: str, paginate: bool = False, listing: bool = True):
    cmd = ['gh', 'api', path] + (['--paginate', '--slurp'] if paginate else [])
    out = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8')
    if out.returncode != 0:
        LAST_ERROR[0] = ' '.join((out.stderr or out.stdout or '').split())[:120]
        if listing:
            LOST.append(f'{path} ({LAST_ERROR[0]})')
        return None
    data = json.loads(out.stdout)
    if paginate:
        return [item for page in data for item in page]
    return data


def tsv(path: pathlib.Path, rows) -> None:
    with path.open('w', encoding='utf-8', newline='\n') as f:
        for row in rows:
            f.write('\t'.join(str(x).replace('\t', ' ').replace('\n', ' ') for x in row) + '\n')


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('out_dir')
    ap.add_argument('--previous', help="a previous walk's heads.tsv")
    args = ap.parse_args()
    out = pathlib.Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)

    forks = gh(f'repos/{UPSTREAM}/forks?per_page=100&sort=newest', paginate=True) or []
    tsv(out / 'forks.tsv', ([f['full_name'], f['created_at'], f['pushed_at']] for f in forks))
    # A fork never pushed to has pushed_at equal to created_at (to the minute).
    pushed = [f['full_name'] for f in forks if f['pushed_at'][:16] > f['created_at'][:16]]
    print(f'{len(forks)} forks, {len(pushed)} pushed after creation', file=sys.stderr)

    upstream_shas = {b['commit']['sha'] for b in gh(f'repos/{UPSTREAM}/branches?per_page=100', paginate=True) or []}
    issues = gh(f'repos/{UPSTREAM}/issues?state=all&per_page=100', paginate=True) or []
    upstream_shas |= {p['head']['sha'] for p in gh(f'repos/{UPSTREAM}/pulls?state=all&per_page=100', paginate=True) or []}
    tsv(
        out / 'upstream.tsv',
        (
            [i['number'], 'PR' if 'pull_request' in i else 'IS', i['state'], i['created_at'][:10], i['updated_at'][:10], i['user']['login'], i['title']]
            for i in sorted(issues, key=lambda i: -i['number'])
        ),
    )

    heads, commits = [], {}
    seen_tips = set()
    for fork in pushed:
        for branch in gh(f'repos/{fork}/branches?per_page=100', paginate=True) or []:
            sha = branch['commit']['sha']
            if sha in upstream_shas:
                continue
            if sha in seen_tips:
                heads.append([fork, branch['name'], sha, '', '', 'same tip as another fork'])
                continue
            seen_tips.add(sha)
            cmp = gh(f'repos/{fork}/compare/{UPSTREAM_BASE}...{sha}', listing=False)
            if not cmp:
                # Unrelated history fails this way every time; anything else
                # (a rate limit, the network) means: run the walk again.
                heads.append([fork, branch['name'], sha, '', '', f'compare failed: {LAST_ERROR[0]}'])
                print(f'{fork} {branch["name"]}: compare failed: {LAST_ERROR[0]}', file=sys.stderr)
                continue
            listed = cmp.get('commits', [])
            if (cmp.get('ahead_by') or 0) > len(listed):
                print(f'{fork} {branch["name"]}: {cmp.get("ahead_by")} ahead, only {len(listed)} listed', file=sys.stderr)
            last = listed[-1]['commit']['committer']['date'] if listed else ''
            heads.append([fork, branch['name'], sha, cmp.get('ahead_by'), cmp.get('behind_by'), last])
            for c in listed:
                if len(c.get('parents', [])) > 1:
                    continue
                entry = commits.setdefault(c['sha'], [c['commit']['committer']['date'][:10], c['sha'][:8], set(), c['commit']['message'].splitlines()[0]])
                entry[2].add(fork)
    tsv(out / 'heads.tsv', heads)
    tsv(out / 'commits.tsv', ([d, s, ','.join(sorted(f)), t] for d, s, f, t in sorted(commits.values())))
    print(f'{len(heads)} branch tips, {len(commits)} commits not on upstream main', file=sys.stderr)

    if args.previous:
        before = {line.split('\t')[2] for line in pathlib.Path(args.previous).read_text(encoding='utf-8').splitlines() if line}
        tsv(out / 'new.tsv', (h for h in heads if h[2] not in before))
        print(f"{sum(1 for h in heads if h[2] not in before)} tips changed since {args.previous}", file=sys.stderr)
    if LOST:
        print(f'INCOMPLETE: {len(LOST)} listing call(s) failed, so the files lack what those calls would have listed; this is not a walk, run it again:', file=sys.stderr)
        for line in LOST:
            print(f'  {line}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
