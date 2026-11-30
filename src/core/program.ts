import { ArchitectureSpec, Argument, Expression, WriteItem } from './ast';
import { SourceLocation } from './syntax';
import { MemoryRef, Segment, TypeInfo, Value } from './values';

export type Binding =
  | { tag: 'global'; ref: MemoryRef; type: TypeInfo }
  | { tag: 'constant'; value: Value; type: TypeInfo }
  | { tag: 'localSlot'; slot: number; type: TypeInfo }
  | { tag: 'varParam'; index: number; type: TypeInfo }
  | { tag: 'typeAlias'; type: TypeInfo }
  | { tag: 'functionResult'; slot: number; type: TypeInfo }
  | { tag: 'loopIndex'; slot: number; type: TypeInfo };

export class Scope {
  readonly table: Map<string, Binding>;
  readonly parent: Scope | null;

  constructor(table: Map<string, Binding>, parent: Scope | null) {
    this.table = table;
    this.parent = parent;
  }

  lookup(name: string): Binding | undefined {
    const key = name.toLowerCase();
    let scope: Scope | null = this;
    while (scope !== null) {
      const binding = scope.table.get(key);
      if (binding !== undefined) return binding;
      scope = scope.parent;
    }
    return undefined;
  }
}

export interface ForallOp {
  indexVariable: string;
  initial: Expression;
  final: Expression;
  grouping: Expression | null;
  processor: Expression | null;
  ports: Expression[];
  bodyScope: Scope;
  indexSlot: number;
  bodyStart: number;
  bodyEnd: number;
}

export interface ForkOp {
  processor: Expression | null;
  ports: Expression[];
  bodyScope: Scope;
  bodyStart: number;
  bodyEnd: number;
}

export type Op =
  | { tag: 'noop' }
  | { tag: 'declareBlock'; scope: Scope; slots: Array<{ name: string; type: TypeInfo }> }
  | { tag: 'enterScope'; scope: Scope }
  | { tag: 'leaveScope' }
  | { tag: 'leaveBlock' }
  | { tag: 'assign'; target: Expression; value: Expression }
  | { tag: 'call'; index: number; args: Argument[]; name: string }
  | { tag: 'jump'; target: number }
  | { tag: 'jumpIfFalse'; condition: Expression; target: number }
  | { tag: 'forall'; op: ForallOp }
  | { tag: 'fork'; op: ForkOp }
  | { tag: 'spawnEnd' }
  | { tag: 'join' }
  | { tag: 'duration'; value: Expression }
  | { tag: 'lock'; target: Expression }
  | { tag: 'unlock'; target: Expression }
  | { tag: 'seqoff' }
  | { tag: 'seqon' }
  | { tag: 'read'; targets: Expression[]; newline: boolean }
  | { tag: 'write'; items: WriteItem[]; newline: boolean }
  | { tag: 'newPointer'; target: Expression }
  | { tag: 'dispose'; target: Expression };

export interface RoutineParameter {
  name: string;
  binding: Binding;
}

export interface CompiledRoutine {
  name: string;
  isFunction: boolean;
  resultType: TypeInfo;
  code: Op[];
  lines: number[];
  scope: Scope;
  localCount: number;
  paramCount: number;
  parameters: RoutineParameter[];
  resultSlot: number | null;
  location: SourceLocation;
}

export class CompiledProgram {
  readonly name: string;
  readonly architecture: ArchitectureSpec;
  readonly routines: CompiledRoutine[];
  readonly mainRoutine: number;
  readonly globalScope: Scope;
  readonly globalFootprint: number;
  readonly globalSegment: Segment[];
  readonly sourceLines: number;
  readonly executableLines: Set<number>;

  constructor(params: {
    name: string;
    architecture: ArchitectureSpec;
    routines: CompiledRoutine[];
    mainRoutine: number;
    globalScope: Scope;
    globalFootprint: number;
    globalSegment: Segment[];
    sourceLines: number;
    executableLines: Set<number>;
  }) {
    this.name = params.name;
    this.architecture = params.architecture;
    this.routines = params.routines;
    this.mainRoutine = params.mainRoutine;
    this.globalScope = params.globalScope;
    this.globalFootprint = params.globalFootprint;
    this.globalSegment = params.globalSegment;
    this.sourceLines = params.sourceLines;
    this.executableLines = params.executableLines;
  }

  get requiresInput(): boolean {
    return this.routines.some((r) => r.code.some((op) => op.tag === 'read'));
  }

  routine(named: string): number[] {
    const target = named.toLowerCase();
    const indices: number[] = [];
    for (let i = 0; i < this.routines.length; i++) {
      if (this.routines[i].name.toLowerCase() === target) {
        indices.push(i);
      }
    }
    return indices;
  }
}
