import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CompiledProgram,
  createDefaultProgramOptions,
  createFreeTimingModel,
  Lexer,
  Loader,
  Machine,
  MPWinError,
  Parser,
  ProgramOptions,
  SimulationCancellation,
  topologyProcessorCount,
} from './index';
import { SAMPLES, STARTER_SOURCE } from '../samples';

function compile(source: string): CompiledProgram {
  const parser = new Parser(source);
  const unit = parser.parseProgram();
  return Loader.load(unit);
}

function makeFreeOptions(overrides: Partial<ProgramOptions> = {}): ProgramOptions {
  return {
    ...createDefaultProgramOptions(),
    timing: createFreeTimingModel(),
    ...overrides,
  };
}

function runProgram(source: string, overrides: Partial<ProgramOptions> = {}): Machine {
  const program = compile(source);
  const machine = new Machine(program, makeFreeOptions(overrides));
  machine.start();
  const outcome = machine.run();
  assert.equal(outcome.tag, 'completed', `Unexpected outcome: ${JSON.stringify(outcome)}`);
  return machine;
}

test('executableLines are derived from compiled source map', () => {
  const program = compile(
    `program BreakpointCheck;
Architecture Shared(2);
var x, y: Integer;
begin
  x := 10;
  y := x + 5;
  x := y * 2;
  writeln('Final x = ', x);
  writeln('Final y = ', y);
end.`
  );

  assert.equal(program.executableLines.has(5), true);
  assert.equal(program.executableLines.has(6), true);
  assert.equal(program.executableLines.has(7), true);
  assert.equal(program.executableLines.has(8), true);
  assert.equal(program.executableLines.has(9), true);
  assert.equal(program.executableLines.has(1), false);
  assert.equal(program.executableLines.has(2), false);
  assert.equal(program.executableLines.has(3), false);
  assert.ok(program.executableLines.size > 0);
});

test('starter program and all built-in samples compile and run cleanly', () => {
  const starterMachine = runProgram(STARTER_SOURCE);
  assert.equal(starterMachine.output, '1 64\n');

  for (const sample of SAMPLES) {
    const sampleInput = sample.id === 'ranksort' ? '5 2 8 1 9 3 7 4\n' : sample.input;
    const opts = createDefaultProgramOptions();
    opts.input = sampleInput;
    const program = compile(sample.source);
    const m = new Machine(program, opts);
    m.start();
    const outcome = m.run();
    assert.equal(outcome.tag, 'completed', `Sample ${sample.name} failed: ${JSON.stringify(outcome)}`);
    assert.ok(m.output.length > 0, `Sample ${sample.name} produced empty output`);
  }
});

test('Pascal const, type, shared, parameterless procedure, and forall synchronization', () => {
  const machine = runProgram(`
program RankSortParallel;

const
  N = 8;

type
  ArrType = array[1..N] of Integer;

shared
  A, Sorted: ArrType;
  rank: array[1..N] of Integer;

procedure RankSortPar;
var
  i, j: Integer;
begin
  forall i := 1 to N do
  begin
    rank[i] := 1;
    forall j := 1 to N do
    begin
      if (A[j] < A[i]) or ((A[j] = A[i]) and (j < i)) then
        rank[i] := rank[i] + 1;
    end;
  end;

  forall i := 1 to N do
    Sorted[rank[i]] := A[i];
end;

var
  i: Integer;
begin
  A[1] := 5; A[2] := 2; A[3] := 8; A[4] := 1;
  A[5] := 9; A[6] := 3; A[7] := 7; A[8] := 4;
  RankSortPar;
  for i := 1 to N do Write(Sorted[i], ' ');
  WriteLn;
end.
`);
  assert.equal(machine.output, '1 2 3 4 5 7 8 9 \n');
});

test('processor activity trace captures instruction and context switch overhead', () => {
  const program = compile(`
program ActivityTrace;
Architecture Shared(2);
var i, value: Integer;
begin
  forall i := 1 to 4 do value := i * 2;
  writeln(value);
end.
`);
  const machine = new Machine(program, createDefaultProgramOptions());
  machine.start();
  const outcome = machine.run();
  assert.equal(outcome.tag, 'completed');
  assert.ok(machine.processorActivity.length > 0);
  assert.ok(machine.processorActivity.some((e) => e.kind === 'instruction' && e.line > 0));
  assert.ok(
    machine.processorActivity.some((e) => e.kind === 'contextSwitch' && e.endTime - e.startTime > 0)
  );
  assert.ok(
    machine.processorActivity.every((e) => e.processor >= 0 && e.processor < machine.availableProcessors)
  );
  for (const ev of machine.processorActivity) {
    assert.ok(ev.endTime <= machine.processorBusyTime[ev.processor]);
  }
  const maxBusy = Math.max(0, ...machine.processorBusyTime);
  assert.equal(machine.metrics.parallelTime, maxBusy);
});

test('syntax diagnostics for missing semicolons, period, and case arm separators', () => {
  assert.throws(
    () =>
      compile(`
program MissingSeparator;
var value: Integer;
begin
  value := 1
  writeln(value);
end.
`),
    (err: unknown) => err instanceof MPWinError && err.message.includes('semicolon')
  );

  assert.throws(
    () =>
      compile(`
program MissingVarSemicolon;
var value: Integer
begin
  value := 1;
end.
`),
    (err: unknown) => err instanceof MPWinError && err.message.includes('semicolon')
  );

  assert.throws(
    () =>
      compile(`
program MissingConstSemicolon;
const VALUE = 7
begin
  writeln(VALUE);
end.
`),
    (err: unknown) => err instanceof MPWinError && err.message.includes('semicolon')
  );

  assert.throws(
    () =>
      compile(`
program MissingPeriod;
begin
  writeln('hello');
end
`),
    (err: unknown) => err instanceof MPWinError && err.message.includes('period')
  );

  assert.throws(
    () =>
      compile(`
program MissingCaseSeparator;
var choice, value: Integer;
begin
  choice := 1;
  case choice of
    1: value := 10
    2: value := 20;
  end;
end.
`),
    (err: unknown) => err instanceof MPWinError && err.message.includes('semicolon')
  );
});

test('basic expressions, loops, ordinal builtins, and 64-bit boundary loops', () => {
  assert.equal(
    runProgram(`
program Test;
var x: Integer;
begin
  x := 2 + 3 * 4;
  writeln(x);
end.
`).output,
    '14\n'
  );

  assert.equal(
    runProgram(`
program Test;
var x, sum: Integer;
begin
  sum := 0;
  for x := 1 to 5 do sum += x;
  writeln(sum);
end.
`).output,
    '15\n'
  );

  assert.equal(
    runProgram(`
program Ordinals;
var ch: Char;
var flag: Boolean;
begin
  ch := 'A';
  writeln(ch, ' ', ord(ch), ' ', ord('A'), ' ', succ(ch), ' ', pred(succ(ch)));
  for ch := 'A' to 'C' do write(ch);
  writeln;
  for flag := false to true do writeln(flag);
end.
`).output,
    'A 65 65 B A\nABC\nFALSE\nTRUE\n'
  );

  assert.equal(
    runProgram(`
program Terminal;
var i: Integer;
begin
  for i := 9223372036854775806 to 9223372036854775807 do write(i, ' ');
  writeln;
end.
`).output,
    '9223372036854775806 9223372036854775807 \n'
  );
});

test('semantic & runtime diagnostics (for var, builtin args, WITH, char underflow, pointer bounds)', () => {
  assert.throws(
    () =>
      compile(`
program MissingLoopVariable;
begin
  for i := 1 to 3 do writeln(i);
end.
`),
    (err: unknown) => err instanceof MPWinError && err.message.includes('Error in Variable Name')
  );

  assert.throws(
    () =>
      compile(`
program RealLoopVariable;
var r: Real;
begin
  for r := 1 to 3 do writeln(r);
end.
`),
    (err: unknown) =>
      err instanceof MPWinError && err.message.includes('FOR loop variable must have an ordinal type')
  );

  assert.throws(
    () =>
      compile(`
program UnsupportedWith;
begin
  with missingRecord do writeln(1);
end.
`),
    (err: unknown) =>
      err instanceof MPWinError && err.message.includes('WITH statements are not supported')
  );

  const invalidBuiltin = new Machine(
    compile(`
program InvalidBuiltin;
var value: Integer;
begin
  value := abs(true);
end.
`),
    makeFreeOptions()
  );
  invalidBuiltin.start();
  const bOut = invalidBuiltin.run();
  assert.equal(bOut.tag, 'runtimeError');
  if (bOut.tag === 'runtimeError') {
    assert.ok(bOut.message.includes('ABS requires an integer or real expression'));
  }

  const charUnderflow = new Machine(
    compile(`
program InvalidOrdinal;
var value: Char;
begin
  value := pred(chr(0));
end.
`),
    makeFreeOptions()
  );
  charUnderflow.start();
  const cOut = charUnderflow.run();
  assert.equal(cOut.tag, 'runtimeError');
  if (cOut.tag === 'runtimeError') {
    assert.ok(cOut.message.includes('Ordinal character is out of range'));
  }

  const ptrBounds = new Machine(
    compile(`
program PointerBounds;
var p: ^Integer;
begin
  new(p);
  p[1000000] := 9;
end.
`),
    makeFreeOptions()
  );
  ptrBounds.start();
  const pOut = ptrBounds.run();
  assert.equal(pOut.tag, 'runtimeError');
  if (pOut.tag === 'runtimeError') {
    assert.ok(pOut.message.includes('Pointer index is outside the supported memory safety limit'));
  }
});

test('parallel constructs: forall, join, fork, channels, self/myid, grouping, processor placement', () => {
  assert.equal(
    runProgram(`
program Test;
var a: array [1..4] of Integer;
var i: Integer;
begin
  forall i := 1 to 4 do a[i] := i * 10;
  join;
  writeln(a[1], ' ', a[4]);
end.
`).output,
    '10 40\n'
  );

  assert.equal(
    runProgram(`
program Test;
var c: Channel of Integer;
var x: Integer;
begin
  fork c := 7;
  x := c;
  writeln(x);
  join;
end.
`).output,
    '7\n'
  );

  assert.equal(
    runProgram(`
program Test;
begin
  writeln(%self, ' ', %myid);
  fork writeln(%self, ' ', %myid);
  join;
end.
`).output,
    '0 0\n1 1\n'
  );

  assert.equal(
    runProgram(`
program Test;
var c: Channel of Integer;
begin
  c := 7;
  if c? then writeln(1) else writeln(0);
end.
`).output,
    '1\n'
  );

  assert.equal(
    runProgram(`
program Test;
begin
  duration(4);
  writeln(clock);
end.
`).output,
    '4\n'
  );

  const grouped = runProgram(`
program Test;
var a: array [1..6] of Integer;
var i: Integer;
begin
  forall i := 1 to 6 grouping 2 do a[i] := i * 10;
  join;
  writeln(a[1], ' ', a[6]);
end.
`);
  assert.equal(grouped.output, '10 60\n');
  const procs = new Set(grouped.status.map((p) => p.processor));
  assert.deepEqual([...procs].sort((a, b) => a - b), [0, 1, 2, 3]);

  const placed = runProgram(`
program Test;
var c: Channel of Integer;
begin
  fork (@3 Port c) c := 9;
  join;
  writeln(c);
end.
`);
  assert.equal(placed.output, '9\n');
  assert.ok(placed.processes.length >= 2);
  assert.equal(placed.processes[1].processor, 3);

  const forallPlaced = runProgram(`
program Test;
Architecture Shared(4);
var a: array [0..3] of Integer;
var i: Integer;
begin
  forall i := 0 to 3 do (@i) a[i] := %self;
  join;
  writeln(a[0], ' ', a[3]);
end.
`);
  assert.equal(forallPlaced.output, '0 3\n');
  assert.deepEqual(
    forallPlaced.processes
      .filter((p) => p.id > 0)
      .map((p) => p.processor)
      .sort((a, b) => a - b),
    [0, 1, 2, 3]
  );
});

test('topologies, breakpoints, step/continue, cancellation, and timeLimit', () => {
  const cases: Array<[string, number]> = [
    ['Shared(4)', 4],
    ['Line(4)', 4],
    ['Ring(4)', 4],
    ['Mesh2(2)', 4],
    ['Torus(2)', 4],
    ['Mesh3(2)', 8],
    ['Hypercube(3)', 8],
    ['Bus(4)', 4],
    ['Star(2)', 4],
    ['Fullconnect(4)', 4],
  ];
  for (const [arch, expected] of cases) {
    const p = compile(`
program Test;
Architecture ${arch};
begin
end.
`);
    assert.equal(topologyProcessorCount(p.architecture.topology, p.architecture.parameter), expected);
  }

  const bpProg = compile(
    `program Test;
var x: Integer;
begin
  x := 1;
  x := 2;
  writeln(x);
end.`
  );
  const bpMachine = new Machine(bpProg, makeFreeOptions());
  bpMachine.breakpoints = new Set([5]);
  bpMachine.start();
  const stop1 = bpMachine.run();
  assert.deepEqual(stop1, { tag: 'breakpoint', line: 5 });
  const stop2 = bpMachine.run();
  assert.equal(stop2.tag, 'completed');
  assert.equal(bpMachine.output, '2\n');

  const spinProg = compile(`
program Test;
function Spin(start: Integer): Integer;
var i: Integer;
begin
  i := start;
  while true do i := i + 1;
  Spin := i;
end;
var x: Integer;
begin
  x := Spin(0);
end.
`);
  const token = new SimulationCancellation();
  const spinMachine = new Machine(spinProg, makeFreeOptions(), token);
  spinMachine.start();
  assert.equal(spinMachine.runSliceChunk(20), null);
  token.cancel();
  assert.equal(spinMachine.run().tag, 'cancelled');

  const timeLimited = new Machine(spinProg, {
    ...createDefaultProgramOptions(),
    timeLimit: 1000,
  });
  timeLimited.start();
  assert.equal(timeLimited.run().tag, 'timeLimitExceeded');
});

test('64-bit integer overflow, real-to-int overflow, and lexer limits', () => {
  const addOverflow = new Machine(
    compile(`
program Overflow;
var x: Integer;
begin
  x := 9223372036854775807 + 1;
  writeln(x);
end.
`),
    makeFreeOptions()
  );
  addOverflow.start();
  const out1 = addOverflow.run();
  assert.equal(out1.tag, 'runtimeError');
  if (out1.tag === 'runtimeError') {
    assert.ok(out1.message.includes('EXPRESSION EVALUATION OVERFLOW'));
  }

  const divOverflow = new Machine(
    compile(`
program DivOverflow;
var x: Integer;
begin
  x := ((-9223372036854775807 - 1) div -1);
  writeln(x);
end.
`),
    makeFreeOptions()
  );
  divOverflow.start();
  const out2 = divOverflow.run();
  assert.equal(out2.tag, 'runtimeError');
  if (out2.tag === 'runtimeError') {
    assert.ok(out2.message.includes('EXPRESSION EVALUATION OVERFLOW'));
  }

  const realOverflow = new Machine(
    compile(`
program RealToIntegerOverflow;
var x: Integer;
begin
  x := 1e308;
  writeln(x);
end.
`),
    makeFreeOptions()
  );
  realOverflow.start();
  const out3 = realOverflow.run();
  assert.equal(out3.tag, 'runtimeError');
  if (out3.tag === 'runtimeError') {
    assert.ok(out3.message.includes('EXPRESSION EVALUATION OVERFLOW'));
  }

  assert.throws(() => Lexer.tokenize("'unterminated"));
  assert.throws(() => Lexer.tokenize('{ unterminated comment'));
  assert.throws(() => Lexer.tokenize('1e999'));
});

test('read/readln/eof, var parameters, pointers, local channels, and blocking retry semantics', () => {
  const eofSrc = `
program Test;
var x, total, count: Integer;
begin
  total := 0;
  count := 0;
  while not eof do
  begin
    readln(x);
    total := total + x;
    count := count + 1;
  end;
  writeln(count, ' ', total);
end.
`;
  assert.equal(runProgram(eofSrc, { input: '5\n7\n' }).output, '2 12\n');
  assert.equal(runProgram(eofSrc, { input: '5\r\n7' }).output, '2 12\n');

  assert.equal(
    runProgram(`
program Test;
procedure Bump(var n: Integer);
var own: Integer;
begin
  own := 99;
  n := n + 1;
end;
procedure Outer;
var k: Integer;
begin
  k := 10;
  Bump(k);
  writeln(k);
end;
begin
  Outer;
end.
`).output,
    '11\n'
  );

  assert.equal(
    runProgram(`
program Test;
type Arr = array [1..3] of Integer;
procedure Fill(var A: Arr);
var i: Integer;
begin
  forall i := 1 to 3 do A[i] := i * 10;
end;
procedure Outer;
var local: Arr;
begin
  Fill(local);
  writeln(local[1], ' ', local[2], ' ', local[3]);
end;
begin
  Outer;
end.
`).output,
    '10 20 30\n'
  );

  assert.equal(
    runProgram(`
program Test;
shared calls: Integer;
var c: Channel of Integer;
function Take(k: Integer): Integer;
begin
  calls := calls + 1;
  Take := c + k;
end;
var x: Integer;
begin
  fork begin duration(50); c := 1; c := 2 end;
  x := Take(10) + Take(20);
  writeln(x, ' ', calls);
end.
`).output,
    '33 2\n'
  );

  assert.equal(
    runProgram(`
program Test;
shared calls: Integer;
var c: Channel of Integer;
function Take(k: Integer): Integer;
begin
  calls := calls + 1;
  Take := c + k;
end;
function Outer(k: Integer): Integer;
begin
  calls := calls + 100;
  Outer := Take(k) * 2;
end;
function Add(a, b: Integer): Integer;
begin
  calls := calls + 1000;
  Add := a + b;
end;
var x, y: Integer;
begin
  fork begin duration(50); c := 1; duration(50); c := 2; duration(50); c := 3 end;
  x := Outer(10);
  y := Add(Take(0), c);
  writeln(x, ' ', y, ' ', calls);
end.
`).output,
    '22 5 1102\n'
  );

  for (const expr of ['Add(c, Take(0))', 'c + Take(0)', 'c + c']) {
    assert.equal(
      runProgram(`
program Test;
var c: Channel of Integer;
function Take(k: Integer): Integer;
begin
  Take := c + k;
end;
function Add(a, b: Integer): Integer;
begin
  Add := a + b;
end;
var y: Integer;
begin
  fork begin duration(50); c := 1; duration(50); c := 2 end;
  y := ${expr};
  writeln(y);
end.
`).output,
      '3\n',
      expr
    );
  }
});
