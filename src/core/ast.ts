import { INT64_MAX, SourceLocation } from './syntax';

// MARK: - Types

export type TypeNode =
  | { tag: 'named'; name: string; location: SourceLocation }
  | { tag: 'integer'; location: SourceLocation }
  | { tag: 'real'; location: SourceLocation }
  | { tag: 'boolean'; location: SourceLocation }
  | { tag: 'char'; location: SourceLocation }
  | { tag: 'channelOf'; element: TypeNode; location: SourceLocation }
  | { tag: 'spinlock'; location: SourceLocation }
  | {
      tag: 'array';
      lower: (Expression | null)[];
      upper: Expression[];
      element: TypeNode;
      location: SourceLocation;
    }
  | { tag: 'record'; fields: FieldDecl[]; location: SourceLocation }
  | { tag: 'pointer'; target: TypeNode; location: SourceLocation };

export interface FieldDecl {
  names: string[];
  type: TypeNode;
}

export interface ConstDecl {
  name: string;
  type: TypeNode | null;
  value: Expression;
}

export interface ParamDecl {
  name: string;
  type: TypeNode;
  isVar: boolean;
  isChannel: boolean;
}

export function containsChannel(type: TypeNode): boolean {
  switch (type.tag) {
    case 'channelOf':
      return true;
    case 'array':
      return containsChannel(type.element);
    case 'pointer':
      return containsChannel(type.target);
    case 'record':
      return type.fields.some((f) => containsChannel(f.type));
    default:
      return false;
  }
}

export interface RoutineDecl {
  name: string;
  isFunction: boolean;
  params: ParamDecl[];
  locals: VarDecl[];
  body: Statement[] | null;
  resultType: TypeNode | null;
  location: SourceLocation;
  isNested: boolean;
}

export interface VarDecl {
  names: string[];
  type: TypeNode;
}

export interface TypeDecl {
  name: string;
  type: TypeNode;
}

// MARK: - Expressions

export type Builtin =
  | 'abs'
  | 'sqr'
  | 'odd'
  | 'chr'
  | 'ord'
  | 'succ'
  | 'pred'
  | 'round'
  | 'trunc'
  | 'sin'
  | 'cos'
  | 'exp'
  | 'ln'
  | 'sqrt'
  | 'arctan'
  | 'eof'
  | 'eoln'
  | 'selfProcess'
  | 'myid'
  | 'clock'
  | 'seqtime';

export interface Argument {
  isVar: boolean;
  value: Expression;
}

export type Expression =
  | { tag: 'integerLiteral'; value: bigint; location: SourceLocation }
  | { tag: 'realLiteral'; value: number; location: SourceLocation }
  | { tag: 'stringLiteral'; value: string; location: SourceLocation }
  | { tag: 'booleanLiteral'; value: boolean; location: SourceLocation }
  | { tag: 'nilLiteral'; location: SourceLocation }
  | { tag: 'identifier'; name: string; location: SourceLocation }
  | { tag: 'unary'; op: string; inner: Expression; location: SourceLocation }
  | { tag: 'binary'; op: string; lhs: Expression; rhs: Expression; location: SourceLocation }
  | { tag: 'fieldAccess'; base: Expression; field: string; location: SourceLocation }
  | { tag: 'index'; base: Expression; indices: Expression[]; location: SourceLocation }
  | { tag: 'dereference'; inner: Expression; location: SourceLocation }
  | { tag: 'builtinCall'; builtin: Builtin; args: Expression[]; location: SourceLocation }
  | { tag: 'call'; name: string; args: Argument[]; location: SourceLocation };

// MARK: - Statements

export interface WriteItem {
  value: Expression;
  width: Expression | null;
  decimals: Expression | null;
}

export interface ForallHeader {
  indexVariable: string;
  initial: Expression;
  final: Expression;
  grouping: Expression | null;
}

export interface ProcessSpawn {
  processor: Expression | null;
  ports: Expression[];
  body: Statement;
}

export type Statement =
  | { tag: 'empty'; location: SourceLocation }
  | { tag: 'compound'; statements: Statement[]; location: SourceLocation }
  | { tag: 'declarationBlock'; decls: VarDecl[]; location: SourceLocation }
  | { tag: 'assignment'; target: Expression; value: Expression; location: SourceLocation }
  | { tag: 'procedureCall'; callee: Expression; location: SourceLocation }
  | {
      tag: 'if';
      condition: Expression;
      thenBranch: Statement;
      elseBranch: Statement | null;
      location: SourceLocation;
    }
  | { tag: 'while'; condition: Expression; body: Statement; location: SourceLocation }
  | { tag: 'repeat'; body: Statement[]; condition: Expression; location: SourceLocation }
  | {
      tag: 'for';
      variable: string;
      initial: Expression;
      final: Expression;
      ascending: boolean;
      body: Statement;
      location: SourceLocation;
    }
  | {
      tag: 'case';
      subject: Expression;
      branches: Array<{ label: Expression | null; statements: Statement[] }>;
      location: SourceLocation;
    }
  | { tag: 'with'; target: Expression; body: Statement; location: SourceLocation }
  | { tag: 'forall'; header: ForallHeader; body: Statement; location: SourceLocation }
  | { tag: 'fork'; spawn: ProcessSpawn; location: SourceLocation }
  | { tag: 'join'; location: SourceLocation }
  | { tag: 'port'; ports: Expression[]; body: Statement; location: SourceLocation }
  | { tag: 'allocate'; processor: Expression; spawn: ProcessSpawn; location: SourceLocation }
  | { tag: 'duration'; value: Expression; location: SourceLocation }
  | { tag: 'lock'; target: Expression; location: SourceLocation }
  | { tag: 'unlock'; target: Expression; location: SourceLocation }
  | { tag: 'seqoff'; location: SourceLocation }
  | { tag: 'seqon'; location: SourceLocation }
  | { tag: 'read'; targets: Expression[]; newline: boolean; location: SourceLocation }
  | { tag: 'write'; items: WriteItem[]; newline: boolean; location: SourceLocation }
  | { tag: 'pointerNew'; target: Expression; location: SourceLocation }
  | { tag: 'pointerDispose'; target: Expression; location: SourceLocation }
  | { tag: 'halt'; location: SourceLocation };

// MARK: - Program

export enum Topology {
  shared = 'Shared',
  line = 'Line',
  ring = 'Ring',
  mesh2 = 'Mesh2',
  torus = 'Torus',
  mesh3 = 'Mesh3',
  hypercube = 'Hypercube',
  bus = 'Bus',
  star = 'Star',
  fullconnect = 'Fullconnect',
}

export const ALL_TOPOLOGIES: Topology[] = Object.values(Topology);

export function topologyIsSharedMemory(topology: Topology): boolean {
  return topology === Topology.shared;
}

export function topologyProcessorCount(topology: Topology, n: number): number {
  if (n <= 0) return 0;
  const maxSafe = Number(INT64_MAX);
  const checkedProduct = (a: number, b: number): number => {
    const p = BigInt(a) * BigInt(b);
    return p > INT64_MAX ? maxSafe : Number(p);
  };
  switch (topology) {
    case Topology.shared:
    case Topology.line:
    case Topology.ring:
    case Topology.bus:
    case Topology.fullconnect:
      return n;
    case Topology.mesh2:
    case Topology.torus:
    case Topology.star:
      return checkedProduct(n, n);
    case Topology.mesh3:
      return checkedProduct(checkedProduct(n, n), n);
    case Topology.hypercube:
      if (n >= 62) return maxSafe;
      return 1 << n;
  }
}

export interface ArchitectureSpec {
  topology: Topology;
  parameter: number;
  location: SourceLocation;
}

export interface CompiledUnit {
  programName: string;
  architecture: ArchitectureSpec | null;
  constants: ConstDecl[];
  types: TypeDecl[];
  globals: VarDecl[];
  routines: RoutineDecl[];
  body: Statement[];
  mainRoutineIndex: number | null;
  sourceLines: number;
}
