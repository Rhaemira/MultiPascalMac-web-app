export interface SampleProgram {
  id: string;
  name: string;
  subtitle: string;
  source: string;
  input: string | null;
  icon: 'sparkles' | 'grid' | 'sort' | 'cpu' | 'channels' | 'keyboard';
}

export const STARTER_SOURCE = `program ParallelExample;
Architecture Shared(4);
var a: array[1..8] of Integer;
var i: Integer;
begin
  forall i := 1 to 8 do
    a[i] := i * i;
  writeln(a[1], ' ', a[8]);
end.`;

export const SAMPLES: SampleProgram[] = [
  {
    id: 'hello',
    name: 'Hello Parallel',
    subtitle: 'Independent FORALL iterations',
    source: STARTER_SOURCE,
    input: null,
    icon: 'sparkles',
  },
  {
    id: 'matrix',
    name: 'Parallel Matrix Multiplication',
    subtitle: 'Good first parallel algorithm',
    source: `program ParallelMatrixMultiplication;
Architecture Shared(4);

const
  N = 8;

type
  Matrix = array[1..N, 1..N] of Integer;

var
  A, B, C: Matrix;
  i, j, k: Integer;
  CheckSum: Integer;

begin
  for i := 1 to N do
    for j := 1 to N do
      A[i, j] := i + j;

  for i := 1 to N do
    for j := 1 to N do
      B[i, j] := i - j;

  forall i := 1 to N do
  begin
    for j := 1 to N do
    begin
      C[i, j] := 0;
      for k := 1 to N do
        C[i, j] := C[i, j] + A[i, k] * B[k, j];
    end;
  end;

  CheckSum := 0;
  for i := 1 to N do
    for j := 1 to N do
      CheckSum := CheckSum + C[i, j];

  writeln('C[1,1]   = ', C[1,1]);
  writeln('C[8,8]   = ', C[8,8]);
  writeln('Checksum = ', CheckSum);
end.`,
    input: null,
    icon: 'grid',
  },
  {
    id: 'ranksort',
    name: 'RankSort · Input',
    subtitle: 'Parallel rank calculation with user input',
    source: `program RankSortInput;
Architecture Shared(4);

const
  N = 8;

type
  ArrType = array[1..N] of Integer;

var
  A, Sorted: ArrType;
  Rank: array[1..N] of Integer;
  i, j: Integer;

begin
  writeln('Enter ', N, ' integers:');
  for i := 1 to N do
    read(A[i]);

  forall i := 1 to N do
  begin
    Rank[i] := 1;
    for j := 1 to N do
      if (A[j] < A[i]) or
         ((A[j] = A[i]) and (j < i)) then
        Rank[i] := Rank[i] + 1;
  end;

  forall i := 1 to N do
    Sorted[Rank[i]] := A[i];

  writeln('Sorted:');
  for i := 1 to N do
    Write(Sorted[i], ' ');
  WriteLn;
end.`,
    input: null,
    icon: 'sort',
  },
  {
    id: 'processors',
    name: 'Processor Placement',
    subtitle: 'Map each FORALL iteration to a processor',
    source: `program ProcessorPlacement;
Architecture Shared(4);
var
  A: array[0..3] of Integer;
  i: Integer;
begin
  forall i := 0 to 3 do (@i)
    A[i] := %SELF;
  writeln(A[0], ' ', A[1], ' ', A[2], ' ', A[3]);
end.`,
    input: null,
    icon: 'cpu',
  },
  {
    id: 'channels',
    name: 'Channel Communication',
    subtitle: 'FORK + channel + JOIN',
    source: `program Channels;
Architecture Shared(2);
var
  C: Channel of Integer;
  X: Integer;
begin
  fork C := 42;
  X := C;
  writeln('Received: ', X);
  join;
end.`,
    input: null,
    icon: 'channels',
  },
];
