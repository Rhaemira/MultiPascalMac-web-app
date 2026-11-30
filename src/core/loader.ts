import {
  CompiledUnit,
  Expression,
  ForallHeader,
  ProcessSpawn,
  RoutineDecl,
  Statement,
  Topology,
  topologyProcessorCount,
  TypeNode,
} from './ast';
import {
  Binding,
  CompiledProgram,
  CompiledRoutine,
  Op,
  RoutineParameter,
  Scope,
} from './program';
import { INT64_MIN, MPWinError, SourceLocation, UNKNOWN_LOCATION } from './syntax';
import {
  Operations,
  RecordField,
  Segment,
  TypeInfo,
  typeFootprint,
  Value,
} from './values';

const MAXIMUM_MEMORY_WORDS = 1_000_000;

export class Loader {
  private readonly unit: CompiledUnit;
  private readonly typeAliases = new Map<string, TypeInfo>();
  private readonly constants = new Map<string, Binding>();
  private nextAddress = 0;
  private readonly globalSegment: Segment[] = [];
  private readonly executableLines = new Set<number>();
  private readonly routineIndexByName = new Map<string, number[]>();

  constructor(unit: CompiledUnit) {
    this.unit = unit;
  }

  static load(unit: CompiledUnit): CompiledProgram {
    return new Loader(unit).build();
  }

  private build(): CompiledProgram {
    for (const decl of this.unit.constants) {
      const value = this.constantValue(decl.value);
      this.constants.set(decl.name.toLowerCase(), {
        tag: 'constant',
        value,
        type: this.typeOfLiteral(value),
      });
    }

    for (const decl of this.unit.types) {
      this.typeAliases.set(decl.name.toLowerCase(), this.resolve(decl.type));
    }

    for (const decl of this.unit.constants) {
      const binding = this.constants.get(decl.name.toLowerCase());
      if (!binding || binding.tag !== 'constant') continue;
      const type = decl.type ? this.resolve(decl.type) : this.typeOfLiteral(binding.value);
      this.constants.set(decl.name.toLowerCase(), {
        tag: 'constant',
        value: binding.value,
        type,
      });
    }

    const globalTable = new Map<string, Binding>(this.constants);
    for (const decl of this.unit.globals) {
      const type = this.resolve(decl.type);
      const footprint = Math.max(1, typeFootprint(type));
      for (const name of decl.names) {
        if (footprint > MAXIMUM_MEMORY_WORDS - this.nextAddress) {
          throw MPWinError.semantic(
            'Storage overflow: program memory exceeds the supported limit of 1,000,000 words.',
            UNKNOWN_LOCATION
          );
        }
        const ref = { segment: { tag: 'shared' as const }, address: this.nextAddress };
        globalTable.set(name.toLowerCase(), { tag: 'global', ref, type });
        for (let i = 0; i < footprint; i++) {
          this.globalSegment.push({ tag: 'shared' });
          this.nextAddress += 1;
        }
      }
    }
    const globalScope = new Scope(globalTable, null);

    this.unit.routines.forEach((routine, offset) => {
      const key = routine.name.toLowerCase();
      const arr = this.routineIndexByName.get(key) ?? [];
      arr.push(offset + 1);
      this.routineIndexByName.set(key, arr);
    });

    const compiled: CompiledRoutine[] = [];
    for (const routine of this.unit.routines) {
      compiled.push(this.compileRoutine(routine, globalScope));
    }
    const mainRoutine = this.compileMain(globalScope);

    const allRoutines = [mainRoutine, ...compiled];
    for (const r of allRoutines) {
      for (const line of r.lines) {
        if (line > 0) this.executableLines.add(line);
      }
    }

    const architecture = this.unit.architecture
      ? (() => {
          const spec = this.unit.architecture!;
          const total = topologyProcessorCount(spec.topology, spec.parameter);
          if (spec.parameter <= 0 || total > 512) {
            throw MPWinError.semantic(
              'Multicomputer architecture parameters must be positive integer values',
              spec.location
            );
          }
          return spec;
        })()
      : { topology: Topology.shared, parameter: 512, location: UNKNOWN_LOCATION };

    return new CompiledProgram({
      name: this.unit.programName,
      architecture,
      routines: allRoutines,
      mainRoutine: 0,
      globalScope,
      globalFootprint: this.nextAddress,
      globalSegment: this.globalSegment,
      sourceLines: this.unit.sourceLines,
      executableLines: this.executableLines,
    });
  }

  resolve(node: TypeNode): TypeInfo {
    switch (node.tag) {
      case 'integer': return { tag: 'integer' };
      case 'real': return { tag: 'real' };
      case 'boolean': return { tag: 'boolean' };
      case 'char': return { tag: 'character' };
      case 'spinlock': return { tag: 'spinlock' };
      case 'channelOf':
        return { tag: 'channelOf', element: this.resolve(node.element) };
      case 'pointer':
        return { tag: 'pointer', target: this.resolve(node.target) };
      case 'named': {
        const alias = this.typeAliases.get(node.name.toLowerCase());
        if (alias) return alias;
        throw MPWinError.semantic('The identifier must be a "Type Identifier".', node.location);
      }
      case 'array': {
        const element = this.resolve(node.element);
        if (node.lower.length !== node.upper.length || node.lower.length === 0) {
          throw MPWinError.semantic(
            'The bounds of the index in the array definition exhibits one of the following errors: lower exveeds upper bound, types of bounds do not much, type is real, index range exceedsthe limit 32767.',
            node.location
          );
        }
        const lowerBounds: number[] = [];
        const upperBounds: number[] = [];
        for (let i = 0; i < node.lower.length; i++) {
          const upperValue = this.constantInteger(node.upper[i], node.location);
          const lowerExpr = node.lower[i];
          const lowerValue =
            lowerExpr !== null ? this.constantInteger(lowerExpr, node.location) : -32768;
          if (
            upperValue < lowerValue ||
            upperValue < -32767 ||
            upperValue > 32767 ||
            lowerValue < -32767 ||
            lowerValue > 32767
          ) {
            throw MPWinError.semantic(
              'The bounds of the index in the array definition exhibits one of the following errors: lower exveeds upper bound, types of bounds do not much, type is real, index range exceedsthe limit 32767.',
              node.location
            );
          }
          lowerBounds.push(lowerValue);
          upperBounds.push(upperValue);
        }
        let footprint = BigInt(Math.max(1, typeFootprint(element)));
        for (let i = 0; i < lowerBounds.length; i++) {
          const extent = BigInt(upperBounds[i] - lowerBounds[i] + 1);
          footprint *= extent;
          if (footprint > BigInt(MAXIMUM_MEMORY_WORDS)) {
            throw MPWinError.semantic(
              'Storage overflow: array type exceeds the supported limit of 1,000,000 words.',
              node.location
            );
          }
        }
        return { tag: 'array', element, lower: lowerBounds, upper: upperBounds };
      }
      case 'record': {
        const resolved: RecordField[] = [];
        let offset = 0;
        for (const field of node.fields) {
          const type = this.resolve(field.type);
          for (const name of field.names) {
            const footprint = Math.max(1, typeFootprint(type));
            if (footprint > MAXIMUM_MEMORY_WORDS - offset) {
              throw MPWinError.semantic(
                'Storage overflow: record type exceeds the supported limit of 1,000,000 words.',
                node.location
              );
            }
            resolved.push({ name, offset, type });
            offset += footprint;
          }
        }
        if (resolved.length === 0) {
          throw MPWinError.semantic('Record Has Too Many Components', node.location);
        }
        return { tag: 'record', fields: resolved };
      }
    }
  }

  private constantInteger(expression: Expression, location: SourceLocation): number {
    const value = this.constantValue(expression);
    if (value.kind === 'integer') {
      if (value.value < -2147483648n || value.value > 2147483647n) {
        throw MPWinError.semantic(
          'The bounds of the index in the array definition exhibits one of the following errors: lower exveeds upper bound, types of bounds do not much, type is real, index range exceedsthe limit 32767.',
          location
        );
      }
      return Number(value.value);
    }
    if (value.kind === 'boolean') return value.value ? 1 : 0;
    throw MPWinError.semantic(
      'The bounds of the index in the array definition exhibits one of the following errors: lower exveeds upper bound, types of bounds do not much, type is real, index range exceedsthe limit 32767.',
      location
    );
  }

  private constantValue(expression: Expression): Value {
    switch (expression.tag) {
      case 'integerLiteral':
        return { kind: 'integer', value: expression.value };
      case 'realLiteral':
        return { kind: 'real', value: expression.value };
      case 'stringLiteral':
        if (expression.value.length === 1) {
          return { kind: 'character', value: expression.value };
        }
        return { kind: 'string', value: expression.value };
      case 'booleanLiteral':
        return { kind: 'boolean', value: expression.value };
      case 'nilLiteral':
        return { kind: 'void' };
      case 'identifier': {
        const b = this.constants.get(expression.name.toLowerCase());
        if (b && b.tag === 'constant') return b.value;
        throw MPWinError.semantic(
          'Constants must be defined by a literal or a previously defined constant identifier.',
          expression.location
        );
      }
      case 'unary': {
        if (expression.op === '-') {
          const inner = this.constantValue(expression.inner);
          if (inner.kind === 'integer') return { kind: 'integer', value: -inner.value };
          if (inner.kind === 'real') return { kind: 'real', value: -inner.value };
          throw MPWinError.semantic('Error in the indicated expression.', expression.location);
        }
        if (expression.op === '+') {
          return this.constantValue(expression.inner);
        }
        if (expression.op === 'not') {
          const inner = this.constantValue(expression.inner);
          if (inner.kind === 'boolean') return { kind: 'boolean', value: !inner.value };
          if (inner.kind === 'integer') return { kind: 'integer', value: ~inner.value };
          throw MPWinError.semantic('Error in the indicated expression.', expression.location);
        }
        throw MPWinError.semantic(
          'Constants must be defined by a literal or a previously defined constant identifier.',
          expression.location
        );
      }
      case 'binary': {
        const left = this.constantValue(expression.lhs);
        const right = this.constantValue(expression.rhs);
        return Operations.binary(expression.op, left, right, expression.location);
      }
      case 'builtinCall': {
        if (expression.builtin === 'abs') {
          if (expression.args.length !== 1) {
            throw MPWinError.semantic('Error in the indicated expression.', expression.location);
          }
          const inner = this.constantValue(expression.args[0]);
          if (inner.kind !== 'integer') {
            throw MPWinError.semantic('Error in the indicated expression.', expression.location);
          }
          if (inner.value === INT64_MIN) {
            throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', expression.location);
          }
          return { kind: 'integer', value: inner.value < 0n ? -inner.value : inner.value };
        }
        throw MPWinError.semantic(
          'Constants must be defined by a literal or a previously defined constant identifier.',
          expression.location
        );
      }
      default:
        throw MPWinError.semantic(
          'Constants must be defined by a literal or a previously defined constant identifier.',
          expression.location
        );
    }
  }

  private typeOfLiteral(value: Value): TypeInfo {
    switch (value.kind) {
      case 'integer': return { tag: 'integer' };
      case 'real': return { tag: 'real' };
      case 'boolean': return { tag: 'boolean' };
      case 'character': return { tag: 'character' };
      default: return { tag: 'integer' };
    }
  }

  private compileRoutine(routine: RoutineDecl, parent: Scope): CompiledRoutine {
    const table = new Map<string, Binding>();
    let slot = 0;
    let valueParams = 0;
    let varParams = 0;
    let resultSlot: number | null = null;
    let resultType: TypeInfo = { tag: 'integer' };
    const parameters: RoutineParameter[] = [];

    for (const param of routine.params) {
      const type = this.resolve(param.type);
      let binding: Binding;
      if (param.isVar) {
        binding = { tag: 'varParam', index: varParams, type };
        varParams += 1;
      } else {
        binding = { tag: 'localSlot', slot, type };
        slot += Math.max(1, typeFootprint(type));
        valueParams += 1;
      }
      table.set(param.name.toLowerCase(), binding);
      parameters.push({ name: param.name, binding });
    }

    for (const local of routine.locals) {
      const type = this.resolve(local.type);
      for (const name of local.names) {
        table.set(name.toLowerCase(), { tag: 'localSlot', slot, type });
        slot += Math.max(1, typeFootprint(type));
      }
    }

    if (routine.isFunction) {
      resultType = routine.resultType ? this.resolve(routine.resultType) : { tag: 'integer' };
      resultSlot = slot;
      table.set(routine.name.toLowerCase(), { tag: 'functionResult', slot, type: resultType });
      slot += Math.max(1, typeFootprint(resultType));
    }

    if (slot < 0 || slot > MAXIMUM_MEMORY_WORDS) {
      throw MPWinError.semantic(
        'Storage overflow: routine frame exceeds the supported limit of 1,000,000 words.',
        routine.location
      );
    }

    const scope = new Scope(table, parent);
    const compiler = new StatementCompiler(this, scope, slot, resultType);
    compiler.compile(routine.body ?? []);

    return {
      name: routine.name,
      isFunction: routine.isFunction,
      resultType,
      code: compiler.code,
      lines: compiler.lines,
      scope,
      localCount: compiler.slotCount,
      paramCount: valueParams,
      parameters,
      resultSlot,
      location: routine.location,
    };
  }

  private compileMain(globalScope: Scope): CompiledRoutine {
    const compiler = new StatementCompiler(this, globalScope, 0, { tag: 'integer' });
    compiler.compile(this.unit.body);
    return {
      name: this.unit.programName,
      isFunction: false,
      resultType: { tag: 'integer' },
      code: compiler.code,
      lines: compiler.lines,
      scope: globalScope,
      localCount: compiler.slotCount,
      paramCount: 0,
      parameters: [],
      resultSlot: null,
      location: UNKNOWN_LOCATION,
    };
  }

  routineIndex(named: string): number | undefined {
    return this.routineIndexByName.get(named.toLowerCase())?.[0];
  }

  noteExecutableLine(line: number): void {
    if (line > 0) this.executableLines.add(line);
  }
}

class StatementCompiler {
  private readonly loader: Loader;
  readonly scope: Scope;
  slotCount: number;
  readonly functionResultType: TypeInfo;
  private parallelDepth = 0;
  readonly code: Op[] = [];
  readonly lines: number[] = [];

  constructor(
    loader: Loader,
    scope: Scope,
    slotCount: number,
    functionResultType: TypeInfo
  ) {
    this.loader = loader;
    this.scope = scope;
    this.slotCount = slotCount;
    this.functionResultType = functionResultType;
  }

  private emit(op: Op, lineOrLocation: number | SourceLocation): number {
    const line = typeof lineOrLocation === 'number' ? lineOrLocation : lineOrLocation.line;
    this.code.push(op);
    this.lines.push(line);
    return this.code.length - 1;
  }

  private reserve(location: SourceLocation): number {
    return this.emit({ tag: 'noop' }, location);
  }

  private patchJump(index: number, target: number): void {
    if (this.code[index]?.tag === 'jump') {
      this.code[index] = { tag: 'jump', target };
    }
  }

  private patchJumpIfFalse(index: number, target: number): void {
    const cur = this.code[index];
    if (cur?.tag === 'jumpIfFalse') {
      this.code[index] = { tag: 'jumpIfFalse', condition: cur.condition, target };
    }
  }

  compile(statements: Statement[]): void {
    this.compileBlock(statements, this.scope);
  }

  private compileBlock(statements: Statement[], blockScope: Scope): void {
    if (statements.length > 0 && statements[0].tag === 'declarationBlock') {
      const decls = statements[0].decls;
      const table = new Map<string, Binding>();
      const slots: Array<{ name: string; type: TypeInfo }> = [];
      for (const decl of decls) {
        const type = this.loader.resolve(decl.type);
        for (const name of decl.names) {
          table.set(name.toLowerCase(), { tag: 'localSlot', slot: this.slotCount, type });
          slots.push({ name, type });
          this.slotCount += 1;
        }
      }
      const inner = new Scope(table, blockScope);
      this.emit({ tag: 'declareBlock', scope: inner, slots }, 0);
      this.compileBlock(statements.slice(1), inner);
      this.emit({ tag: 'leaveBlock' }, 0);
      return;
    }
    for (const stmt of statements) {
      this.compileStatement(stmt, blockScope);
    }
  }

  private compileStatement(statement: Statement, blockScope: Scope): void {
    switch (statement.tag) {
      case 'empty':
        break;
      case 'declarationBlock':
        throw MPWinError.semantic('Error in Variable Name', statement.location);
      case 'compound':
        this.compileBlock(statement.statements, blockScope);
        break;
      case 'assignment':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'assign', target: statement.target, value: statement.value }, statement.location);
        break;
      case 'procedureCall':
        this.compileCall(statement.callee, statement.location);
        break;
      case 'if': {
        this.loader.noteExecutableLine(statement.location.line);
        const skipElse = this.emit(
          { tag: 'jumpIfFalse', condition: statement.condition, target: 0 },
          statement.location
        );
        this.compileStatement(statement.thenBranch, blockScope);
        if (statement.elseBranch) {
          const skipEnd = this.emit({ tag: 'jump', target: 0 }, statement.location);
          this.patchJumpIfFalse(skipElse, this.code.length);
          this.compileStatement(statement.elseBranch, blockScope);
          this.patchJump(skipEnd, this.code.length);
        } else {
          this.patchJumpIfFalse(skipElse, this.code.length);
        }
        break;
      }
      case 'while': {
        this.loader.noteExecutableLine(statement.location.line);
        const top = this.code.length;
        const exitJump = this.emit(
          { tag: 'jumpIfFalse', condition: statement.condition, target: 0 },
          statement.location
        );
        this.compileStatement(statement.body, blockScope);
        this.emit({ tag: 'jump', target: top }, statement.location);
        this.patchJumpIfFalse(exitJump, this.code.length);
        break;
      }
      case 'repeat': {
        this.loader.noteExecutableLine(statement.location.line);
        const top = this.code.length;
        this.compileBlock(statement.body, blockScope);
        this.emit(
          { tag: 'jumpIfFalse', condition: statement.condition, target: top },
          statement.location
        );
        break;
      }
      case 'for':
        this.compileFor(
          statement.variable,
          statement.initial,
          statement.final,
          statement.ascending,
          statement.body,
          statement.location,
          blockScope
        );
        break;
      case 'case': {
        this.loader.noteExecutableLine(statement.location.line);
        const exits: number[] = [];
        for (const branch of statement.branches) {
          let skip: number | null = null;
          if (branch.label !== null) {
            skip = this.emit(
              {
                tag: 'jumpIfFalse',
                condition: {
                  tag: 'binary',
                  op: '=',
                  lhs: statement.subject,
                  rhs: branch.label,
                  location: statement.location,
                },
                target: 0,
              },
              statement.location
            );
          }
          this.compileBlock(branch.statements, blockScope);
          exits.push(this.emit({ tag: 'jump', target: 0 }, statement.location));
          if (skip !== null) this.patchJumpIfFalse(skip, this.code.length);
        }
        for (const exit of exits) this.patchJump(exit, this.code.length);
        break;
      }
      case 'with':
        throw MPWinError.semantic(
          'WITH statements are not supported: record-field namespace resolution is not implemented.',
          statement.location
        );
      case 'forall':
        this.loader.noteExecutableLine(statement.location.line);
        this.compileSpawn(statement.header, statement.body, statement.location, blockScope);
        break;
      case 'fork':
        this.loader.noteExecutableLine(statement.location.line);
        this.compileFork(statement.spawn, statement.spawn.processor, statement.location, blockScope);
        break;
      case 'allocate':
        this.loader.noteExecutableLine(statement.location.line);
        this.compileFork(statement.spawn, statement.processor, statement.location, blockScope);
        break;
      case 'port':
        this.loader.noteExecutableLine(statement.location.line);
        this.compileFork(
          { processor: null, ports: statement.ports, body: statement.body },
          null,
          statement.location,
          blockScope
        );
        break;
      case 'join':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'join' }, statement.location);
        break;
      case 'duration':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'duration', value: statement.value }, statement.location);
        break;
      case 'lock':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'lock', target: statement.target }, statement.location);
        break;
      case 'unlock':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'unlock', target: statement.target }, statement.location);
        break;
      case 'seqoff':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'seqoff' }, statement.location);
        break;
      case 'seqon':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'seqon' }, statement.location);
        break;
      case 'read':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'read', targets: statement.targets, newline: statement.newline }, statement.location);
        break;
      case 'write':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'write', items: statement.items, newline: statement.newline }, statement.location);
        break;
      case 'pointerNew':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'newPointer', target: statement.target }, statement.location);
        break;
      case 'pointerDispose':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'dispose', target: statement.target }, statement.location);
        break;
      case 'halt':
        this.loader.noteExecutableLine(statement.location.line);
        this.emit({ tag: 'noop' }, statement.location);
        break;
    }
  }

  private bindingType(binding: Binding): TypeInfo {
    return binding.type;
  }

  private compileFor(
    variable: string,
    initial: Expression,
    finalExpr: Expression,
    ascending: boolean,
    body: Statement,
    location: SourceLocation,
    blockScope: Scope
  ): void {
    this.loader.noteExecutableLine(location.line);
    const table = new Map<string, Binding>();
    const privateLoop = this.parallelDepth > 0;
    const existing = blockScope.lookup(variable);
    if (!existing) {
      throw MPWinError.semantic('Error in Variable Name', location);
    }
    const loopType = this.bindingType(existing);
    if (
      loopType.tag !== 'integer' &&
      loopType.tag !== 'character' &&
      loopType.tag !== 'boolean'
    ) {
      throw MPWinError.semantic(
        'A FOR loop variable must have an ordinal type (INTEGER, CHAR, or BOOLEAN).',
        location
      );
    }
    if (existing.tag === 'constant' || existing.tag === 'typeAlias') {
      throw MPWinError.semantic('Error in Variable Name', location);
    }
    if (!privateLoop) {
      table.set(variable.toLowerCase(), existing);
    } else {
      table.set(variable.toLowerCase(), {
        tag: 'loopIndex',
        slot: this.slotCount,
        type: loopType,
      });
      this.slotCount += 1;
    }
    const limitSlot = this.slotCount;
    this.slotCount += 1;
    table.set('__mp_limit', { tag: 'localSlot', slot: limitSlot, type: loopType });
    const loopScope = new Scope(table, blockScope);

    this.emit({ tag: 'enterScope', scope: loopScope }, location);
    this.emit(
      { tag: 'assign', target: { tag: 'identifier', name: variable, location }, value: initial },
      location
    );
    this.emit(
      { tag: 'assign', target: { tag: 'identifier', name: '__mp_limit', location }, value: finalExpr },
      location
    );

    const top = this.code.length;
    const reference: Expression = { tag: 'identifier', name: variable, location };
    const limit: Expression = { tag: 'identifier', name: '__mp_limit', location };
    const continueWhile: Expression = {
      tag: 'binary',
      op: ascending ? '<=' : '>=',
      lhs: reference,
      rhs: limit,
      location,
    };
    const exitJump = this.emit(
      { tag: 'jumpIfFalse', condition: continueWhile, target: 0 },
      location
    );
    this.compileStatement(body, loopScope);

    const hasNext: Expression = {
      tag: 'binary',
      op: ascending ? '<' : '>',
      lhs: reference,
      rhs: limit,
      location,
    };
    const finishJump = this.emit(
      { tag: 'jumpIfFalse', condition: hasNext, target: 0 },
      location
    );
    const stepExpr: Expression = {
      tag: 'builtinCall',
      builtin: ascending ? 'succ' : 'pred',
      args: [reference],
      location,
    };
    this.emit({ tag: 'assign', target: reference, value: stepExpr }, location);
    this.emit({ tag: 'jump', target: top }, location);
    const finish = this.code.length;
    this.patchJumpIfFalse(exitJump, finish);
    this.patchJumpIfFalse(finishJump, finish);
    this.emit({ tag: 'leaveScope' }, location);
  }

  private compileCall(callee: Expression, location: SourceLocation): void {
    if (callee.tag !== 'call') {
      throw MPWinError.semantic(
        'Only a procedure call may appear as a standalone statement.',
        location
      );
    }
    const index = this.loader.routineIndex(callee.name);
    if (index === undefined) {
      throw MPWinError.semantic('Error in Variable Name', location);
    }
    this.loader.noteExecutableLine(location.line);
    this.emit({ tag: 'call', index, args: callee.args, name: callee.name }, location.line);
  }

  private compileSpawn(
    header: ForallHeader,
    body: Statement,
    location: SourceLocation,
    blockScope: Scope
  ): void {
    let processor: Expression | null = null;
    const ports: Expression[] = [];
    let effectiveBody = body;

    while (true) {
      if (effectiveBody.tag === 'allocate') {
        processor = effectiveBody.processor;
        ports.push(...effectiveBody.spawn.ports);
        effectiveBody = effectiveBody.spawn.body;
        continue;
      }
      if (effectiveBody.tag === 'port') {
        ports.push(...effectiveBody.ports);
        effectiveBody = effectiveBody.body;
        continue;
      }
      break;
    }

    const indexSlot = this.slotCount;
    this.slotCount += 1;
    const table = new Map<string, Binding>();
    table.set(header.indexVariable.toLowerCase(), {
      tag: 'loopIndex',
      slot: indexSlot,
      type: { tag: 'integer' },
    });
    const bodyScope = new Scope(table, blockScope);

    const spawnIndex = this.reserve(location);
    const skipBody = this.emit({ tag: 'jump', target: 0 }, location);
    const bodyStart = this.code.length;
    this.parallelDepth += 1;
    try {
      this.compileStatement(effectiveBody, bodyScope);
    } finally {
      this.parallelDepth -= 1;
    }
    const bodyEnd = this.code.length;
    this.emit({ tag: 'spawnEnd' }, location);
    this.patchJump(skipBody, this.code.length);

    this.code[spawnIndex] = {
      tag: 'forall',
      op: {
        indexVariable: header.indexVariable,
        initial: header.initial,
        final: header.final,
        grouping: header.grouping,
        processor,
        ports,
        bodyScope,
        indexSlot,
        bodyStart,
        bodyEnd,
      },
    };
  }

  private compileFork(
    spawn: ProcessSpawn,
    processor: Expression | null,
    location: SourceLocation,
    blockScope: Scope
  ): void {
    const spawnIndex = this.reserve(location);
    const skipBody = this.emit({ tag: 'jump', target: 0 }, location);
    const bodyStart = this.code.length;
    this.compileStatement(spawn.body, blockScope);
    this.emit({ tag: 'spawnEnd' }, location);
    this.patchJump(skipBody, this.code.length);
    this.code[spawnIndex] = {
      tag: 'fork',
      op: {
        processor,
        ports: spawn.ports,
        bodyScope: blockScope,
        bodyStart,
        bodyEnd: this.code.length - 1,
      },
    };
  }
}
