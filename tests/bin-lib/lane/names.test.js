'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { scratchDir } = require('../../helpers/tmp-dir');
const { gitRepo } = require('../../helpers/git-fixtures');
const N = require('../../../plugin/bin/lib/lane/names');
const P = require('../../../plugin/bin/lib/lane/paths');

const ROOT = path.resolve('/wt'); // not on disk: names.js keeps it as given, and every test passes exists
const has = (...rel) => { const s = new Set(rel.map((r) => path.resolve(ROOT, r))); return (p) => s.has(p); };
const names = (call, exists = has()) => N.commandsOf(call, { cwd: ROOT, worktreeRoot: ROOT, exists }).map((c) => c.name);

test('AC1.1: one command named ". · pnpm --filter web exec tsc --noEmit", the separator space U+00B7 space', () => {
  const out = N.commandsOf('pnpm --filter web exec tsc --noEmit', { cwd: ROOT, worktreeRoot: ROOT, exists: has() });
  assert.deepEqual(out, [{ name: '. \u00b7 pnpm --filter web exec tsc --noEmit', folder: '.', words: ['pnpm', '--filter', 'web', 'exec', 'tsc', '--noEmit'] }]);
  assert.equal(N.displayName('apps/web', ['pnpm', 'test']), 'apps/web \u00b7 pnpm test');
});

test('AC2.1: a leading cd is no command, the folder follows it, and 2>&1 is not in the name', () => {
  assert.deepEqual(names('cd apps/web && pnpm vitest run 2>&1 | tail -3'), ['apps/web · pnpm vitest run', 'apps/web · tail -<n>']);
});

test('AC3.1: the leading assignment is dropped and two neighbouring existing paths become one <files>', () => {
  const call = 'NODE_OPTIONS=--max-old-space-size=4096 pnpm vitest run src/board/board.test.ts src/board/cell.test.ts';
  assert.deepEqual(names(call, has('src/board/board.test.ts', 'src/board/cell.test.ts')), ['. · pnpm vitest run <files>']);
});
test('AC3.2: a path that does not exist keeps its word, digits replaced by <n>', () => {
  const call = 'NODE_OPTIONS=--max-old-space-size=4096 pnpm vitest run src/board/board.test.ts src/board/cell2.test.ts';
  assert.deepEqual(names(call, has('src/board/board.test.ts')), ['. · pnpm vitest run <files> src/board/cell<n>.test.ts']);
});

test('AC4.1: digits become <n>', () => assert.deepEqual(names('gh pr checks 6801 --watch'), ['. · gh pr checks <n> --watch']));
test('AC4.2: a lone & splits two commands', () => assert.deepEqual(names('npm run build & npm test'), ['. · npm run build', '. · npm test']));
test('AC4.3: bash -c "…" is one command whose third word is the inner text with numbers and paths replaced', () => {
  assert.deepEqual(names('bash -c "npm run build && npm test"'), ['. · bash -c npm run build && npm test']);
  assert.deepEqual(names('bash -c "vitest run src/a.test.ts --shard 2"', has('src/a.test.ts')), ['. · bash -c vitest run <files> --shard <n>']);
});

test('AC5.1: a command run from a folder outside the worktree is <outside>, and repositoryOf answers for the session cwd', () => {
  const repo = fs.realpathSync(gitRepo());
  const where = P.repositoryOf(repo);
  const out = N.commandsOf('cd /tmp/copy-812 && pnpm vitest run', { cwd: repo, worktreeRoot: where.worktreeRoot, exists: () => false });
  assert.deepEqual(out.map((c) => c.name), ['<outside> · pnpm vitest run']);
  assert.deepEqual(where, { key: path.join(repo, '.git'), repository: path.basename(repo), worktree: path.basename(repo), worktreeRoot: repo });
});

test('AC18.1: an unquoted $( or backtick substitution makes the call one command named from its whole text', () => {
  assert.deepEqual(names('echo $(npm test | tail -1) done'), ['. · echo $(npm test | tail -<n>) done']);
  assert.deepEqual(names('echo `npm test; ls` x'), ['. · echo `npm test; ls` x']);
});
test('AC18.2: a substitution inside double quotes stays one word of its command', () => {
  assert.deepEqual(names('git commit -m "$(cat msg.txt)" && npm test'), ['. · git commit -m $(cat msg.txt)', '. · npm test']);
});
test('AC18.3: $((1+2)) is arithmetic and splits nothing', () => {
  assert.deepEqual(names('echo $((1+2)) && ls'), ['. · echo $((<n>+<n>))', '. · ls']);
});

test('AC19.1: a folder the walker cannot place (cd -, cd to an unset variable) is <outside>', () => {
  assert.deepEqual(names('cd - && npm test'), ['<outside> · npm test']);
  assert.deepEqual(names('cd $DIR && npm test'), ['<outside> · npm test']);
});
test('a leading NAME+=value is dropped like NAME=value', () => assert.deepEqual(names('PATH+=:/opt/x npm test'), ['. · npm test']));
test('AC19.2: FOO=1 cd apps/web is still a cd', () => assert.deepEqual(names('FOO=1 cd apps/web && pnpm vitest run'), ['apps/web · pnpm vitest run']));
test('AC19.3: cd x || y leaves y in the first folder', () => assert.deepEqual(names('cd apps/web || pnpm vitest run'), ['. · pnpm vitest run']));

test('AC20.1: with folders build and test present, npm run build and npm run test keep two names', () => {
  assert.deepEqual(names('npm run build && npm run test', has('build', 'test')), ['. · npm run build', '. · npm run test']);
});
test('AC20.1: each path-word condition decides on its own (exists true for everything)', () => {
  const all = () => true;
  assert.deepEqual(names('./run.sh go', all), ['. · ./run.sh go']); // the first word
  assert.deepEqual(names('tsc --outDir=dist/x', all), ['. · tsc --outDir=dist/x']); // starts with -
  assert.deepEqual(names('npm run build', all), ['. · npm run build']); // holds neither / nor .
  assert.deepEqual(names('vitest run src/missing.ts'), ['. · vitest run src/missing.ts']); // does not exist
  assert.deepEqual(names('vitest run a/x b/y --bail c/z', all), ['. · vitest run <files> --bail <files>']);
});
test('AC20.2: pnpm eslint . is <files>', () => assert.deepEqual(names('pnpm eslint .', has('.')), ['. · pnpm eslint <files>']));
test('AC20.3: one existing path alone is one <files>', () => assert.deepEqual(names('pnpm vitest run src/a.test.ts', has('src/a.test.ts')), ['. · pnpm vitest run <files>']));
test('AC20.4: bash -c text is normalised piece by piece, split on blanks and joined with one space', () => {
  assert.deepEqual(names('bash -c "vitest   run src/a.test.ts  src/b.test.ts"', has('src/a.test.ts', 'src/b.test.ts')), ['. · bash -c vitest run <files>']);
});

test('a segment handed again under another cwd is named once (its first visit)', () => {
  assert.deepEqual(names('{ cd apps/web; pnpm test; } ; ls'), ['apps/web · pnpm test', '. · ls']);
});
test('no command for an empty, blank or comment-only call', () => {
  for (const call of ['', '   ', '# just a comment']) assert.deepEqual(names(call), [], JSON.stringify(call));
});
test('the folder is in / form under path.win32', () => {
  const out = N.commandsOf('cd apps/web && pnpm test', { cwd: 'C:\\wt', worktreeRoot: 'C:\\wt', exists: () => false, pathImpl: path.win32 });
  assert.deepEqual(out.map((c) => c.name), ['apps/web · pnpm test']);
});

// Review Focus 1
test('a cwd reached through a symlink names commands relative to the worktree, not <outside>', { skip: process.platform === 'win32' && 'symlinks need privileges on Windows' }, () => {
  const base = scratchDir('ct-lane-names-', { realpath: true });
  const wt = path.join(base, 'wt');
  fs.mkdirSync(path.join(wt, 'apps', 'web'), { recursive: true });
  fs.symlinkSync(wt, path.join(base, 'link'));
  const out = N.commandsOf('pnpm test && cd apps/web && pnpm test', { cwd: path.join(base, 'link'), worktreeRoot: wt, exists: () => false });
  assert.deepEqual(out.map((c) => c.name), ['. · pnpm test', 'apps/web · pnpm test']);
});
// Review Focus 2
test('a quoted word holding blanks is always split: an existing path with a space is judged piece by piece', () => {
  assert.deepEqual(names('pnpm vitest run "src/my file.test.ts"', has('src/my file.test.ts')), ['. · pnpm vitest run src/my file.test.ts']);
  assert.deepEqual(names('pnpm vitest run "src/a.ts src/b.ts"', has('src/a.ts', 'src/b.ts')), ['. · pnpm vitest run <files>']);
});

test('compound keywords: a loop header and its closer are no command, do runs its body', () => {
  assert.deepEqual(names('for f in a b; do npm test; done'), ['. · npm test']);
  assert.deepEqual(names('while pnpm build; do sleep 1; done'), ['. · pnpm build', '. · sleep <n>']);
});
// An arithmetic for header (`for((` or `for ((`, unquoted) makes the call one command named from its
// whole text, as a bare substitution does: the walker's cut of such a header is no ground for names.
const wholeName = (call) => '. · ' + call.split(/\s+/).filter(Boolean).map((w) => w.replace(/\d+/g, '<n>')).join(' ');
test('compound keywords: an arithmetic for loop names the call whole, in both spellings', () => {
  for (const call of ['for((i=0;i<3;i++)); do npm test; done', 'for ((i=0; i<3; i++)); do npm test; done']) assert.deepEqual(names(call), [wholeName(call)], call);
  assert.deepEqual(names('for((i=0;i<3;i++)); do npm test; done'), ['. · for((i=<n>;i<<n>;i++)); do npm test; done']);
});
test('compound keywords: a brace-bodied arithmetic loop, and what follows it, are one whole-call command', () => {
  assert.deepEqual(names('for((i=0;i<3;i++)) { npm test; }; ls'), ['. · for((i=<n>;i<<n>;i++)) { npm test; }; ls']);
  assert.deepEqual(names('for((i=0;i<3;i++));\n{ npm test; }'), ['. · for((i=<n>;i<<n>;i++)); { npm test; }']);
});
test('compound keywords: an arithmetic header with an empty piece, or split at && || | or holding |=, is named whole', () => {
  for (const call of ['for((;;)); do npm test; done', 'for((i=0;i<3&&j<2;i++)); do npm test; done', 'for((i=0;i<3||j<2;i++)); do npm test; done',
    'for((i=0;i<(3|1);i++)); do npm test; done', 'for((i=0;i<3;i|=1)); do npm test; done']) assert.deepEqual(names(call), [wholeName(call)], call);
});
test('compound keywords: an arithmetic header nested in another compound, or with g++ and ! in its body, is named whole', () => {
  for (const call of ['while x; do for((i=0;i<3;i++)); do b; done; done', 'for((;;)); { g++ main.c; ! false; }']) assert.deepEqual(names(call), [wholeName(call)], call);
});
test('compound keywords: a quoted for(( or one in a heredoc body is no arithmetic header', () => {
  assert.deepEqual(names('echo "for((x" && ls'), ['. · echo for((x', '. · ls']);
  assert.deepEqual(names("echo 'for ((x' && ls"), ['. · echo for ((x', '. · ls']);
  assert.deepEqual(names('tool <<EOF\nfor((;;)); do x; done\nEOF'), ['. · tool']);
});
test('compound keywords: an arithmetic command, alone or after an opener, is no command', () => {
  assert.deepEqual(names('(( x++ )) && ls'), ['. · ls']);
  assert.deepEqual(names('while ((i<3)); do ls; done'), ['. · ls']);
  assert.deepEqual(names('if ((x>1)); then ls; fi'), ['. · ls']);
  assert.deepEqual(names('! ((x)) || ls'), ['. · ls']);
});
test('a heredoc body is never a command: only the command that owns it is named', () => {
  assert.deepEqual(names('{ cat <<EOF\nnpm test\nEOF\n}'), ['. · cat']);
  assert.deepEqual(names('for f in a b; do cat <<EOF\nnpm test\nEOF\ndone'), ['. · cat']);
  assert.deepEqual(names('tool <<EOF\na b\nEOF'), ['. · tool']);
});
test('a heredoc body holding an unquoted substitution names the whole call, as the shell expands it', () => {
  assert.deepEqual(names('cat <<EOF\n$(npm test)\nEOF'), ['. · cat <<EOF $(npm test) EOF']);
});
test('compound keywords: if and then are dropped, fi is no command', () => {
  assert.deepEqual(names('if true; then npm test; fi'), ['. · true', '. · npm test']);
});
test('compound keywords: a quoted do is a word, not a keyword', () => {
  assert.deepEqual(names('echo "do" x'), ['. · echo do x']);
  assert.deepEqual(names('"do" x'), ['. · do x']);
});
test('a call of one empty quoted word is no command', () => assert.deepEqual(names('""'), []));
test('a quoted first word holding blanks keeps its pieces as words', () => {
  assert.deepEqual(names('"./my script" arg'), ['. · ./my script arg']);
});
test('an all-path quoted word merges with a neighbouring plain path word into one <files>', () => {
  assert.deepEqual(names('vitest run src/a.ts "src/b.ts src/c.ts"', has('src/a.ts', 'src/b.ts', 'src/c.ts')), ['. · vitest run <files>']);
});

test('names.js loads no plugin/bin module but the walker', () => {
  const NAMES_JS = path.resolve(__dirname, '../../../plugin/bin/lib/lane/names.js');
  const r = spawnSync(process.execPath, ['-e',
    'require(process.argv[1]);process.stdout.write(JSON.stringify(Object.keys(require.cache)))', NAMES_JS], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const bin = path.resolve(__dirname, '../../../plugin/bin') + path.sep;
  const loaded = JSON.parse(r.stdout).filter((p) => p.startsWith(bin)).map((p) => path.relative(bin, p).split(path.sep).join('/')).sort();
  assert.deepEqual(loaded, ['lib/hooks/git-command.js', 'lib/lane/names.js']);
});
