import {
  Argument,
  Builtin,
  Expression,
  topologyIsSharedMemory,
  topologyProcessorCount,
  WriteItem,
} from './ast';
import { Binding, CompiledProgram, ForallOp, ForkOp, Op, Scope } from './program';
import {
  INT64_MAX,
  INT64_MIN,
  MPWinError,
  UNKNOWN_LOCATION,
  SourceLocation,
} from './syntax';
import {
  createDefaultProgramOptions,
  ProgramOptions,
  sequentialCost,
  TimingModel,
} from './timing';
import {
  CellBox,
  ChannelBuffer,
  defaultValueForType,
  droppingDimensions,
  fieldNamed,
  Format,
  linearOffset,
  localSlotRef,
  MemoryRef,
  memoryRefEquals,
  Operations,
  SHARED_ZERO_REF,
  slicedType,
  TypeInfo,
  typeFootprint,
  Value,
  valueAsInteger,
  valueAsReal,
  valueIsNumeric,
  valueTruthy,
} from './values';

// MARK: - Process model

export enum ProcessState {
  ready = 'ready',
  running = 'running',
  preempted = 'preempted',
  blocked = 'blocked',
  terminated = 'terminated',
}

export const PROCESS_STATE_TEXT: Record<ProcessState, string> = {
  [ProcessState.ready]: 'Ready',
  [ProcessState.running]: 'Running',
  [ProcessState.preempted]: 'Preempted',
  [ProcessState.blocked]: 'Blocked',
  [ProcessState.terminated]: 'Terminated',
};

export type BlockReason =
  | { tag: 'channelRead'; ref: MemoryRef }
  | { tag: 'spinlock'; ref: MemoryRef }
  | { tag: 'duration' }
  | { tag: 'join'; remaining: number }
  | { tag: 'forall'; remaining: number }
  | { tag: 'waitingForChildren'; remaining: number };

export function blockReasonDescription(reason: BlockReason | null): string {
  if (!reason) return '—';
  switch (reason.tag) {
    case 'channelRead':
      return 'Waiting for input on a channel';
    case 'spinlock':
      return 'Waiting for a spinlock';
    case 'duration':
      return 'Suspended by DURATION';
    case 'join':
      return `Waiting for ${reason.remaining} child process(es)`;
    case 'forall':
      return `Waiting for ${reason.remaining} FORALL child process(es)`;
    case 'waitingForChildren':
      return `Waiting for ${reason.remaining} child process(es)`;
  }
}

export interface ProcessStatus {
  id: number;
  routineName: string;
  lineNumber: number;
  state: ProcessState;
  processor: number;
  blockReason: BlockReason | null;
  readyAt: number | null;
}

export class SimulationCancellation {
  private cancelled = false;
  cancel(): void {
    this.cancelled = true;
  }
  get isCancelled(): boolean {
    return this.cancelled;
  }
}

export type RunOutcome =
  | { tag: 'completed' }
  | { tag: 'breakpoint'; line: number }
  | { tag: 'timeLimitExceeded' }
  | { tag: 'deadlock' }
  | { tag: 'stepLimitReached' }
  | { tag: 'cancelled' }
  | { tag: 'runtimeError'; message: string };

export function isFailureOutcome(outcome: RunOutcome | null): boolean {
  if (!outcome) return false;
  return (
    outcome.tag === 'runtimeError' ||
    outcome.tag === 'deadlock' ||
    outcome.tag === 'timeLimitExceeded'
  );
}

export function outcomeStatusText(outcome: RunOutcome): string {
  switch (outcome.tag) {
    case 'completed':
      return 'Completed';
    case 'breakpoint':
      return `Breakpoint · line ${outcome.line}`;
    case 'timeLimitExceeded':
      return 'Stopped · time alarm exceeded';
    case 'deadlock':
      return 'Stopped · deadlock detected';
    case 'stepLimitReached':
      return 'Step complete';
    case 'cancelled':
      return 'Stopped';
    case 'runtimeError':
      return 'Runtime error';
  }
}

export function outcomeDiagnosticText(outcome: RunOutcome): string {
  switch (outcome.tag) {
    case 'runtimeError':
      return outcome.message;
    case 'deadlock':
      return 'All currently live processes are blocked. Open Processes to inspect their wait states.';
    case 'timeLimitExceeded':
      return 'The configured time alarm was reached before the program completed.';
    default:
      return '';
  }
}

class SuspendError extends Error {
  readonly reason: BlockReason;
  readonly readyAt: number | null;
  constructor(reason: BlockReason, readyAt: number | null) {
    super('Suspend');
    this.reason = reason;
    this.readyAt = readyAt;
  }
}

class InterruptError extends Error {
  readonly kind: 'cancelled' | 'timeLimitExceeded';
  constructor(kind: 'cancelled' | 'timeLimitExceeded') {
    super(kind);
    this.kind = kind;
  }
}

class YieldChunkError extends Error {
  constructor() {
    super('YieldChunk');
  }
}

interface ReturnAddress {
  routine: number;
  op: number;
}

interface CallResult {
  value: Value | null;
  next: number;
}

interface Frame {
  routine: number;
  op: number;
  scope: Scope;
  slots: (Value | null)[];
  varParams: MemoryRef[];
  blockMarkers: number[];
  scopeMarkers: Scope[];
  returnAddress: ReturnAddress | null;
  executed: number;
  callResults: CallResult[];
  callCursor: number;
  callResultIndex: number | null;
}

interface ForallContinuation {
  nextIndex: bigint;
  lastIndex: bigint;
  indexSlot: number;
  bodyStart: number;
}

export class SimProcess {
  readonly id: number;
  state: ProcessState = ProcessState.ready;
  processor: number;
  frames: Frame[];
  resumePending = false;
  pendingWakeAt: number | null = null;
  heldLock: MemoryRef | null = null;
  waitingOn: ChannelBuffer | null = null;
  blockReason: BlockReason | null = null;
  readyAt: number | null = null;
  slice: number;
  sequential = false;
  children: number[] = [];
  executedStatements = 0;
  createdAt = 0;
  sequentialTime = 0;
  ports: MemoryRef[] = [];
  forallContinuation: ForallContinuation | null = null;
  waitingForForallChildren: number[] | null = null;
  skipBreakpointOnce = false;

  constructor(id: number, frame: Frame, processor: number, slice: number) {
    this.id = id;
    this.frames = [frame];
    this.processor = processor;
    this.slice = slice;
  }

  get frame(): Frame {
    return this.frames[this.frames.length - 1];
  }

  get terminated(): boolean {
    return this.state === ProcessState.terminated;
  }
}

export interface Metrics {
  time: number;
  executedStatements: number;
  switches: number;
  processCount: number;
  deadlocked: boolean;
  sequentialTime: number;
  parallelTime: number;
}

export function createMetrics(): Metrics {
  return {
    time: 0,
    executedStatements: 0,
    switches: 0,
    processCount: 0,
    deadlocked: false,
    sequentialTime: 0,
    parallelTime: 0,
  };
}

export function formatMetricsReport(metrics: Metrics, processorsUsed: number): string {
  let text = 'Performance Statistics for Program\n';
  text += `  Sequential Execution Time: ${metrics.sequentialTime}\n`;
  text += `  Parallel Execution Time: ${metrics.parallelTime}\n`;
  if (metrics.parallelTime > 0) {
    text += `  Speedup:  ${(metrics.sequentialTime / metrics.parallelTime).toFixed(2)}\n`;
  } else {
    text += '  Speedup:  0.00\n';
  }
  text += `  Number of Processors Used: ${processorsUsed}\n`;
  if (metrics.deadlocked) {
    text += '    DEADLOCK:  All Processes are Blocked\n';
    text += 'For Further Information Type STATUS Command\n';
  }
  return text;
}

export type ProcessorActivityKind = 'instruction' | 'contextSwitch';

export interface ProcessorActivityEvent {
  id: number;
  processor: number;
  processID: number;
  line: number;
  label: string;
  kind: ProcessorActivityKind;
  startTime: number;
  endTime: number;
}

export interface ProfileSample {
  time: number;
  processID: number;
  processor: number;
  line: number;
}

class SplitMix64 {
  private state: bigint;
  constructor(seed: bigint) {
    this.state = BigInt.asUintN(64, seed);
  }
  next(): bigint {
    this.state = BigInt.asUintN(64, this.state + 0x9e3779b97f4a7c15n);
    let z = this.state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return BigInt.asUintN(64, z ^ (z >> 31n));
  }
}

interface StepOutcome {
  executed: number;
  error: string | null;
  stoppedForBreakpoint: boolean;
  cancelled: boolean;
  timeLimitExceeded: boolean;
  yieldedChunk: boolean;
}

export class Machine {
  static readonly maximumProcessCount = 10_000;
  static readonly maximumPointerCells = 1_000_000;
  static readonly maximumActivityEvents = 50_000;
  static readonly maximumProfileSamples = 200_000;

  readonly program: CompiledProgram;
  readonly options: ProgramOptions;
  time = 0;
  processes: SimProcess[] = [];
  output = '';
  metrics: Metrics = createMetrics();
  processorLoad: number[];
  processorActivity: ProcessorActivityEvent[] = [];
  activityTraceTruncated = false;
  private nextActivityEventID = 0;
  processorBusyTime: number[];
  private activeProcessor: number | null = null;
  stoppedAtLine: number | null = null;
  breakpoints = new Set<number>();
  collectProfile = false;
  profileSamples: ProfileSample[] = [];

  sharedMemory: (Value | null)[];
  private runQueue: number[] = [];
  private nextProcessID = 0;
  private random: SplitMix64;
  private inputLines: string[][];
  private inputLine = 0;
  private inputColumn = 0;
  private stepCounter = 0;
  readonly timing: TimingModel;
  private readonly processorCount: number;
  private readonly cancellation: SimulationCancellation | null;
  private runIterations = 0;

  constructor(
    program: CompiledProgram,
    options: ProgramOptions = createDefaultProgramOptions(),
    cancellation: SimulationCancellation | null = null
  ) {
    this.program = program;
    this.options = options;
    this.timing = options.timing;
    this.sharedMemory = new Array<Value | null>(Math.max(1, program.globalFootprint)).fill(null);
    this.processorCount = Math.max(
      1,
      topologyProcessorCount(program.architecture.topology, program.architecture.parameter)
    );
    this.cancellation = cancellation;
    this.processorLoad = new Array<number>(this.processorCount).fill(0);
    this.processorBusyTime = new Array<number>(this.processorCount).fill(0);
    this.random = new SplitMix64(options.seed);
    const lines = (options.input ?? '').split(/\r\n|\n|\r/).map((line) => Array.from(line));
    if (lines.length > 1 && lines[lines.length - 1].length === 0) {
      lines.pop();
    }
    this.inputLines = lines;
  }

  private get isCancelled(): boolean {
    return this.cancellation?.isCancelled === true;
  }

  get availableProcessors(): number {
    return this.processorCount;
  }

  get profile(): ProfileSample[] {
    return this.profileSamples;
  }

  get isComplete(): boolean {
    return this.processes.every((p) => p.terminated);
  }

  get status(): ProcessStatus[] {
    return this.processes.map((process) => {
      const frame = process.frames[process.frames.length - 1];
      if (!frame) {
        return {
          id: process.id,
          routineName: '-',
          lineNumber: 0,
          state: process.state,
          processor: process.processor,
          blockReason: process.blockReason,
          readyAt: process.readyAt,
        };
      }
      const routine = this.program.routines[frame.routine];
      const line = frame.op < routine.lines.length ? routine.lines[frame.op] : 0;
      return {
        id: process.id,
        routineName: routine.name,
        lineNumber: line,
        state: process.state,
        processor: process.processor,
        blockReason: process.blockReason,
        readyAt: process.readyAt,
      };
    });
  }

  // MARK: Lifecycle

  start(): void {
    const main = this.program.routines[this.program.mainRoutine];
    const frame: Frame = {
      routine: this.program.mainRoutine,
      op: 0,
      scope: main.scope,
      slots: new Array<Value | null>(Math.max(1, main.localCount)).fill(null),
      varParams: [],
      blockMarkers: [],
      scopeMarkers: [],
      returnAddress: null,
      executed: 0,
      callResults: [],
      callCursor: 0,
      callResultIndex: null,
    };
    this.initializeFrame(frame, main.scope);
    const proc = new SimProcess(
      this.nextProcessID,
      frame,
      0,
      this.timing.contextSwitchLimit
    );
    this.nextProcessID += 1;
    this.processes.push(proc);
    for (const [, binding] of this.program.globalScope.table.entries()) {
      if (binding.tag === 'global') {
        this.storeGlobal(binding.ref, binding.type, defaultValueForType(binding.type));
      }
    }
    this.runQueue.push(proc.id);
  }

  // MARK: Running

  /** Executes up to `maxIterations` scheduling slices (default unlimited up to safety cap). */
  runSliceChunk(maxIterations = 1_000_000): RunOutcome | null {
    let chunkIterations = 0;
    while (chunkIterations < maxIterations) {
      chunkIterations += 1;
      this.runIterations += 1;
      if (this.runIterations > 1_000_000) {
        return { tag: 'stepLimitReached' };
      }
      if (this.isCancelled) {
        this.metrics.processCount = this.processes.length;
        this.metrics.parallelTime = this.time;
        return { tag: 'cancelled' };
      }
      this.stoppedAtLine = null;
      if (this.options.timeLimit !== null && this.time >= this.options.timeLimit) {
        return { tag: 'timeLimitExceeded' };
      }
      const pid = this.dequeueRunnable();
      if (pid === null) {
        return this.finish();
      }
      const proc = this.processes[pid];
      proc.state = ProcessState.running;
      this.activeProcessor = proc.processor;
      const processor = this.activityProcessorIndex(proc);
      const switchStart = this.processorBusyTime[processor];
      this.charge(this.contextSwitchCost);
      this.recordActivity(
        proc,
        processor,
        0,
        'Context switch',
        'contextSwitch',
        switchStart,
        this.processorBusyTime[processor]
      );
      this.metrics.switches += 1;
      const outcome = this.execute(proc, this.sliceBudget(proc));
      this.activeProcessor = null;
      this.updateParallelTimeMetric();
      if (outcome.error !== null) {
        this.metrics.processCount = this.processes.length;
        this.updateParallelTimeMetric();
        return { tag: 'runtimeError', message: outcome.error };
      }
      if (outcome.stoppedForBreakpoint) {
        return { tag: 'breakpoint', line: this.stoppedAtLine ?? 0 };
      }
      if (outcome.timeLimitExceeded) {
        return { tag: 'timeLimitExceeded' };
      }
      if (outcome.cancelled) {
        this.metrics.processCount = this.processes.length;
        this.updateParallelTimeMetric();
        return { tag: 'cancelled' };
      }
      if (outcome.yieldedChunk) {
        chunkIterations += 250;
      }
    }
    return null;
  }

  run(): RunOutcome {
    while (true) {
      const result = this.runSliceChunk(1_000_000);
      if (result !== null) return result;
    }
  }

  step(maxSteps = 1): RunOutcome {
    let executed = 0;
    while (executed < maxSteps) {
      if (this.isCancelled) {
        this.metrics.processCount = this.processes.length;
        this.metrics.parallelTime = this.time;
        return { tag: 'cancelled' };
      }
      this.stoppedAtLine = null;
      const pid = this.dequeueRunnable();
      if (pid === null) {
        return this.finish();
      }
      const proc = this.processes[pid];
      proc.state = ProcessState.running;
      this.activeProcessor = proc.processor;
      const processor = this.activityProcessorIndex(proc);
      const switchStart = this.processorBusyTime[processor];
      this.charge(this.contextSwitchCost);
      this.recordActivity(
        proc,
        processor,
        0,
        'Context switch',
        'contextSwitch',
        switchStart,
        this.processorBusyTime[processor]
      );
      this.metrics.switches += 1;
      const remaining = maxSteps - executed;
      const outcome = this.execute(proc, Math.min(this.sliceBudget(proc), remaining));
      this.activeProcessor = null;
      executed += outcome.executed;
      this.updateParallelTimeMetric();
      if (outcome.error !== null) {
        this.metrics.processCount = this.processes.length;
        this.updateParallelTimeMetric();
        return { tag: 'runtimeError', message: outcome.error };
      }
      if (outcome.stoppedForBreakpoint) {
        return { tag: 'breakpoint', line: this.stoppedAtLine ?? 0 };
      }
      if (outcome.timeLimitExceeded) {
        return { tag: 'timeLimitExceeded' };
      }
      if (outcome.cancelled) {
        this.metrics.processCount = this.processes.length;
        this.updateParallelTimeMetric();
        return { tag: 'cancelled' };
      }
    }
    return { tag: 'stepLimitReached' };
  }

  private get contextSwitchCost(): number {
    return this.metrics.switches === 0 ? 0 : this.timing.contextSwitch;
  }

  private sliceBudget(process: SimProcess): number {
    if (process.sequential) return Number.MAX_SAFE_INTEGER;
    return Math.min(process.slice, this.timing.contextSwitchLimit);
  }

  private dequeueRunnable(): number | null {
    this.advanceTimeToNextWakeup();
    if (this.runQueue.length === 0) return null;
    if (this.options.policy === 'random' && this.runQueue.length > 1) {
      const idx = Number(this.random.next() % BigInt(this.runQueue.length));
      return this.runQueue.splice(idx, 1)[0];
    }
    return this.runQueue.shift()!;
  }

  private advanceTimeToNextWakeup(): void {
    if (this.runQueue.length > 0) return;
    let earliest: number | null = null;
    for (const proc of this.processes) {
      if (proc.terminated || proc.readyAt === null || proc.readyAt <= this.time) continue;
      if (earliest === null || proc.readyAt < earliest) earliest = proc.readyAt;
    }
    if (earliest === null) return;
    this.time = earliest;
    for (const proc of this.processes) {
      if (!proc.terminated && proc.readyAt === earliest) {
        this.makeRunnable(proc);
      }
    }
  }

  private finish(): RunOutcome {
    this.metrics.processCount = this.processes.length;
    this.updateParallelTimeMetric();
    const live = this.processes.filter((p) => !p.terminated);
    if (live.length === 0) return { tag: 'completed' };
    if (live.every((p) => p.state === ProcessState.blocked)) {
      this.metrics.deadlocked = true;
      return { tag: 'deadlock' };
    }
    return { tag: 'completed' };
  }

  // MARK: Scheduling

  makeRunnable(process: SimProcess): void {
    process.state = ProcessState.ready;
    process.readyAt = null;
    process.blockReason = null;
    process.waitingOn = null;
    process.resumePending = false;
    process.slice = this.timing.contextSwitchLimit;
    this.runQueue.push(process.id);
  }

  private block(process: SimProcess, reason: BlockReason, readyAt: number | null): void {
    process.state = ProcessState.blocked;
    process.blockReason = reason;
    process.readyAt = readyAt;
  }

  charge(amount: number): void {
    const delta = Math.max(0, amount);
    this.time += delta;
    this.metrics.time = this.time;
    if (
      this.activeProcessor !== null &&
      this.activeProcessor >= 0 &&
      this.activeProcessor < this.processorBusyTime.length
    ) {
      this.processorBusyTime[this.activeProcessor] += delta;
    }
    this.updateParallelTimeMetric();
  }

  private updateParallelTimeMetric(): void {
    let maxBusy = 0;
    for (const t of this.processorBusyTime) {
      if (t > maxBusy) maxBusy = t;
    }
    this.metrics.parallelTime = maxBusy;
  }

  // MARK: Interpreter

  private execute(process: SimProcess, budget: number): StepOutcome {
    const outcome: StepOutcome = {
      executed: 0,
      error: null,
      stoppedForBreakpoint: false,
      cancelled: false,
      timeLimitExceeded: false,
      yieldedChunk: false,
    };
    let steps = 0;
    while (steps < budget) {
      if (this.isCancelled) {
        outcome.cancelled = true;
        return outcome;
      }
      const frame = process.frames[process.frames.length - 1];
      if (!frame) {
        this.terminate(process);
        return outcome;
      }
      const routine = this.program.routines[frame.routine];
      if (frame.op >= routine.code.length) {
        try {
          this.leaveRoutine(process);
        } catch (err) {
          if (err instanceof SuspendError) {
            process.resumePending = true;
            this.block(process, err.reason, err.readyAt);
            return outcome;
          }
          if (err instanceof MPWinError) {
            outcome.error = err.description;
            return outcome;
          }
          outcome.error = String(err);
          return outcome;
        }
        if (process.terminated) return outcome;
        continue;
      }

      if (process.resumePending) {
        process.resumePending = false;
      } else {
        const op = routine.code[frame.op];
        const line = frame.op < routine.lines.length ? routine.lines[frame.op] : 0;
        if (process.skipBreakpointOnce) {
          process.skipBreakpointOnce = false;
        } else if (line > 0 && this.breakpoints.has(line)) {
          this.stoppedAtLine = line;
          process.skipBreakpointOnce = true;
          outcome.stoppedForBreakpoint = true;
          this.makeRunnable(process);
          return outcome;
        }

        const activityProcessor = this.activityProcessorIndex(process);
        const activityStart = this.processorBusyTime[activityProcessor];
        try {
          const frameIndex = this.beginStatement(process);
          this.stepOp(process, op);
          this.endStatement(process, frameIndex);
          this.recordActivity(
            process,
            activityProcessor,
            line,
            this.activityLabel(op),
            'instruction',
            activityStart,
            this.processorBusyTime[activityProcessor]
          );
        } catch (err) {
          if (err instanceof SuspendError) {
            this.recordActivity(
              process,
              activityProcessor,
              line,
              this.activityLabel(op),
              'instruction',
              activityStart,
              this.processorBusyTime[activityProcessor]
            );
            process.resumePending = true;
            this.block(process, err.reason, err.readyAt);
            return outcome;
          }
          if (err instanceof YieldChunkError) {
            this.recordActivity(
              process,
              activityProcessor,
              line,
              this.activityLabel(op),
              'instruction',
              activityStart,
              this.processorBusyTime[activityProcessor]
            );
            process.resumePending = false;
            this.makeRunnable(process);
            outcome.yieldedChunk = true;
            return outcome;
          }
          if (err instanceof InterruptError) {
            if (err.kind === 'cancelled') outcome.cancelled = true;
            else outcome.timeLimitExceeded = true;
            return outcome;
          }
          if (err instanceof MPWinError) {
            outcome.error = err.description;
            return outcome;
          }
          outcome.error = String(err);
          return outcome;
        }

        steps += 1;
        outcome.executed = steps;
        this.metrics.executedStatements += 1;
        if (!process.sequential) {
          const seqCost = sequentialCost(this.timing, op);
          this.metrics.sequentialTime += seqCost;
          process.sequentialTime += seqCost;
        }
        process.executedStatements += 1;
        this.processorLoad[Math.min(process.processor, this.processorCount - 1)] += 1;
        this.stepCounter += 1;
        if (this.collectProfile) {
          this.sample(process, line);
        }
        if (process.terminated) return outcome;
      }
    }

    if (!process.sequential) {
      process.slice = Math.max(0, process.slice - steps);
      this.makeRunnable(process);
    }
    return outcome;
  }

  private activityProcessorIndex(process: SimProcess): number {
    return Math.min(Math.max(process.processor, 0), Math.max(this.processorCount - 1, 0));
  }

  private recordActivity(
    process: SimProcess,
    processor: number,
    line: number,
    label: string,
    kind: ProcessorActivityKind,
    startTime: number,
    endTime: number
  ): void {
    if (endTime < startTime) return;
    if (this.processorActivity.length >= Machine.maximumActivityEvents) {
      this.activityTraceTruncated = true;
      return;
    }
    this.processorActivity.push({
      id: this.nextActivityEventID++,
      processor,
      processID: process.id,
      line,
      label,
      kind,
      startTime,
      endTime,
    });
  }

  private activityLabel(op: Op): string {
    switch (op.tag) {
      case 'noop': return 'No-op';
      case 'declareBlock': return 'Declare block';
      case 'enterScope': return 'Enter scope';
      case 'leaveScope': return 'Leave scope';
      case 'leaveBlock': return 'Leave block';
      case 'assign': return 'Assignment';
      case 'call': return `Call ${op.name}`;
      case 'jump': return 'Jump';
      case 'jumpIfFalse': return 'Branch';
      case 'forall': return 'FORALL';
      case 'fork': return 'FORK';
      case 'spawnEnd': return 'Process end';
      case 'join': return 'JOIN';
      case 'duration': return 'DURATION';
      case 'lock': return 'LOCK';
      case 'unlock': return 'UNLOCK';
      case 'seqoff': return 'SEQOFF';
      case 'seqon': return 'SEQON';
      case 'read': return 'READ';
      case 'write': return 'WRITE';
      case 'newPointer': return 'NEW';
      case 'dispose': return 'DISPOSE';
    }
  }

  private sample(process: SimProcess, line: number): void {
    const step = Math.max(1, this.timing.activitySampleStep);
    if (
      this.stepCounter % step !== 0 ||
      this.profileSamples.length >= Machine.maximumProfileSamples
    ) {
      return;
    }
    this.profileSamples.push({
      time: this.time,
      processID: process.id,
      processor: process.processor,
      line,
    });
  }

  // MARK: Step dispatch

  private stepOp(process: SimProcess, op: Op): void {
    switch (op.tag) {
      case 'noop':
        this.charge(this.timing.statement);
        this.advance(process);
        break;
      case 'declareBlock':
        process.frame.blockMarkers.push(process.frame.slots.length);
        process.frame.scopeMarkers.push(process.frame.scope);
        process.frame.scope = op.scope;
        for (const slotDecl of op.slots) {
          process.frame.slots.push(...this.defaultWords(slotDecl.type));
        }
        this.advance(process);
        break;
      case 'enterScope':
        process.frame.scopeMarkers.push(process.frame.scope);
        process.frame.scope = op.scope;
        this.advance(process);
        break;
      case 'leaveScope': {
        const prev = process.frame.scopeMarkers.pop();
        if (prev) process.frame.scope = prev;
        this.advance(process);
        break;
      }
      case 'leaveBlock': {
        const marker = process.frame.blockMarkers.pop();
        if (marker !== undefined && marker <= process.frame.slots.length) {
          process.frame.slots.splice(marker);
        }
        const prev = process.frame.scopeMarkers.pop();
        if (prev) process.frame.scope = prev;
        this.advance(process);
        break;
      }
      case 'jump':
        process.frame.op = op.target;
        break;
      case 'jumpIfFalse':
        this.charge(this.timing.conditional);
        if (valueTruthy(this.evaluate(op.condition, process))) {
          this.advance(process);
        } else {
          process.frame.op = op.target;
        }
        break;
      case 'assign': {
        const result = this.evaluate(op.value, process);
        this.store(op.target, result, process);
        this.charge(this.timing.statement + this.timing.copy);
        this.advance(process);
        break;
      }
      case 'call':
        this.performCall(process, op.index, op.args);
        this.charge(this.timing.call);
        break;
      case 'read':
        this.performRead(process, op.targets, op.newline);
        this.charge(this.timing.readStatement);
        this.advance(process);
        break;
      case 'write':
        this.performWrite(process, op.items, op.newline);
        this.charge(this.timing.writeStatement);
        this.advance(process);
        break;
      case 'duration':
        this.performDuration(process, op.value);
        this.charge(this.timing.durationStatement);
        break;
      case 'lock':
        this.performLock(process, op.target);
        this.charge(this.timing.lockAcquire);
        this.advance(process);
        break;
      case 'unlock': {
        const ref = this.address(op.target, process);
        this.storeLocal(process, ref, { kind: 'boolean', value: false });
        process.heldLock = null;
        this.wakeWaitersOn(ref);
        this.charge(this.timing.spinlockOperation);
        this.advance(process);
        break;
      }
      case 'join':
        this.performJoin(process);
        this.charge(this.timing.synchronization);
        this.advance(process);
        break;
      case 'seqoff':
        process.sequential = true;
        this.charge(this.timing.synchronization);
        this.advance(process);
        break;
      case 'seqon':
        process.sequential = false;
        process.slice = this.timing.contextSwitchLimit;
        this.charge(this.timing.synchronization);
        this.advance(process);
        break;
      case 'forall':
        this.performForall(process, op.op);
        this.charge(this.timing.processCreation);
        break;
      case 'fork':
        this.performFork(process, op.op);
        this.charge(this.timing.processCreation);
        this.advance(process);
        break;
      case 'spawnEnd':
        this.performBodyEnd(process);
        break;
      case 'newPointer':
        this.performNew(process, op.target);
        this.charge(this.timing.newStatement);
        this.advance(process);
        break;
      case 'dispose': {
        const ref = this.address(op.target, process);
        this.storeLocal(process, ref, { kind: 'pointer', value: null });
        this.charge(this.timing.disposeStatement);
        this.advance(process);
        break;
      }
    }
  }

  private advance(process: SimProcess): void {
    process.frame.op += 1;
  }

  private beginStatement(process: SimProcess): number {
    const idx = process.frames.length - 1;
    process.frames[idx].callCursor = 0;
    return idx;
  }

  private endStatement(process: SimProcess, index: number): void {
    if (index < process.frames.length) {
      process.frames[index].callResults = [];
      process.frames[index].callCursor = 0;
    }
  }

  private performDuration(process: SimProcess, value: Expression): void {
    if (process.pendingWakeAt !== null) {
      if (this.time < process.pendingWakeAt) {
        throw new SuspendError({ tag: 'duration' }, process.pendingWakeAt);
      }
      process.pendingWakeAt = null;
      this.advance(process);
      return;
    }
    const unitsBig = valueAsInteger(this.evaluate(value, process)) ?? 0n;
    if (unitsBig <= 0n) {
      this.advance(process);
      return;
    }
    const sum = BigInt(this.time) + unitsBig;
    if (sum > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw MPWinError.runtime('Simulated time overflowed the supported integer range.', UNKNOWN_LOCATION);
    }
    const wakeAt = Number(sum);
    process.pendingWakeAt = wakeAt;
    throw new SuspendError({ tag: 'duration' }, wakeAt);
  }

  // MARK: Calls and returns

  private performCall(
    process: SimProcess,
    index: number,
    args: Argument[],
    returnOffset = 1,
    callResultIndex: number | null = null
  ): void {
    const callee = this.program.routines[index];
    const returnAddress: ReturnAddress = {
      routine: process.frame.routine,
      op: process.frame.op + returnOffset,
    };
    const slots = new Array<Value | null>(Math.max(1, callee.localCount)).fill(null);
    const varParams: MemoryRef[] = [];
    const frame: Frame = {
      routine: index,
      op: 0,
      scope: callee.scope,
      slots,
      varParams,
      blockMarkers: [],
      scopeMarkers: [],
      returnAddress,
      executed: 0,
      callResults: [],
      callCursor: 0,
      callResultIndex,
    };

    callee.parameters.forEach((parameter, position) => {
      const argument = position < args.length ? args[position] : undefined;
      if (!argument) return;
      if (parameter.binding.tag === 'localSlot') {
        const value = this.argumentValue(argument, parameter.binding.type, process);
        this.storeValueInSlots(value, parameter.binding.type, slots, parameter.binding.slot);
        this.charge(this.timing.parameter);
      } else if (parameter.binding.tag === 'varParam') {
        const ref = this.address(argument.value, process);
        while (varParams.length <= parameter.binding.index) {
          varParams.push(SHARED_ZERO_REF);
        }
        varParams[parameter.binding.index] = ref;
        this.charge(this.timing.parameter);
      }
    });

    this.initializeFrame(frame, callee.scope);
    process.frames.push(frame);
  }

  private storeValueInSlots(
    value: Value,
    type: TypeInfo,
    slots: (Value | null)[],
    base: number
  ): void {
    if (base >= slots.length) return;
    switch (type.tag) {
      case 'array': {
        if (value.kind !== 'array') {
          slots[base] = value;
          return;
        }
        let count = 1;
        for (let i = 0; i < type.lower.length; i++) {
          count *= Math.max(0, type.upper[i] - type.lower[i] + 1);
        }
        const stride = Math.max(1, typeFootprint(type.element));
        for (let i = 0; i < Math.min(count, value.value.length); i++) {
          this.storeValueInSlots(value.value[i], type.element, slots, base + i * stride);
        }
        break;
      }
      case 'record': {
        if (value.kind !== 'record') {
          slots[base] = value;
          return;
        }
        let offset = 0;
        for (let i = 0; i < type.fields.length; i++) {
          if (i >= value.value.length) break;
          this.storeValueInSlots(value.value[i], type.fields[i].type, slots, base + offset);
          offset += Math.max(1, typeFootprint(type.fields[i].type));
        }
        break;
      }
      default:
        slots[base] = value;
    }
  }

  private argumentValue(argument: Argument, type: TypeInfo, process: SimProcess): Value {
    if (argument.isVar) {
      const ref = this.address(argument.value, process);
      return this.load(ref, type, process);
    }
    return this.evaluate(argument.value, process);
  }

  private leaveRoutine(process: SimProcess): void {
    const frame = process.frames[process.frames.length - 1];
    if (frame && frame.returnAddress) {
      const back = frame.returnAddress;
      process.frames.pop();
      const caller = process.frames[process.frames.length - 1];
      caller.op = back.op;
      if (frame.callResultIndex !== null && frame.callResultIndex < caller.callResults.length) {
        const resultSlot = this.program.routines[frame.routine].resultSlot;
        const val =
          resultSlot !== null && resultSlot < frame.slots.length
            ? frame.slots[resultSlot]
            : null;
        caller.callResults[frame.callResultIndex] = {
          value: val ?? { kind: 'void' },
          next: caller.callCursor,
        };
      }
      return;
    }
    this.performBodyEnd(process);
  }

  // MARK: Process spawning

  private performForall(process: SimProcess, op: ForallOp): void {
    if (process.waitingForForallChildren !== null) {
      let alive = 0;
      for (const id of process.waitingForForallChildren) {
        if (id < this.processes.length && !this.processes[id].terminated) alive += 1;
      }
      if (alive > 0) {
        throw new SuspendError({ tag: 'forall', remaining: alive }, null);
      }
      process.waitingForForallChildren = null;
      this.advance(process);
      return;
    }

    const first = valueAsInteger(this.evaluate(op.initial, process)) ?? 0n;
    const last = valueAsInteger(this.evaluate(op.final, process)) ?? 0n;
    if (first > last) {
      this.advance(process);
      return;
    }

    const grouping = op.grouping
      ? (valueAsInteger(this.evaluate(op.grouping, process)) ?? 0n)
      : null;
    if (grouping !== null && grouping <= 1n) {
      throw MPWinError.semantic('The value of GROUPING must be greater than 1.', UNKNOWN_LOCATION);
    }

    const distance = last - first;
    if (distance < 0n || distance >= INT64_MAX) {
      throw MPWinError.runtime('FORALL range is too large to represent safely.', UNKNOWN_LOCATION);
    }
    const iterationCount = distance + 1n;
    const groupSize = grouping ?? 1n;
    if (grouping !== null && grouping > iterationCount) {
      throw MPWinError.semantic(
        'GROUPING cannot exceed the number of FORALL iterations.',
        UNKNOWN_LOCATION
      );
    }

    const quotient = iterationCount / groupSize;
    const remainder = iterationCount % groupSize;
    const childCountBig = quotient + (remainder === 0n ? 0n : 1n);
    const remainingBudget = BigInt(Machine.maximumProcessCount - this.processes.length);
    if (childCountBig > remainingBudget) {
      throw MPWinError.runtime(
        `Program exceeded the safety limit of ${Machine.maximumProcessCount} simulated processes.`,
        UNKNOWN_LOCATION
      );
    }

    const childIDs: number[] = [];
    let groupFirst = first;
    while (true) {
      const remaining = last - groupFirst;
      const span = groupSize - 1n < remaining ? groupSize - 1n : remaining;
      const groupLast = groupFirst + span;
      const child = this.spawnChild(
        process,
        op.bodyScope,
        process.frame.routine,
        op.bodyStart,
        null,
        []
      );
      this.setSlot(child, op.indexSlot, { kind: 'integer', value: groupFirst });
      if (op.processor !== null) {
        const reqBig = valueAsInteger(this.evaluate(op.processor, child));
        const requested =
          reqBig !== null ? Number(reqBig) : child.processor;
        child.processor = this.validatedProcessor(requested);
      }
      child.ports = this.resolvePorts(op.ports, child);
      this.endStatement(child, 0);
      if (groupFirst < groupLast) {
        child.forallContinuation = {
          nextIndex: groupFirst + 1n,
          lastIndex: groupLast,
          indexSlot: op.indexSlot,
          bodyStart: op.bodyStart,
        };
      }
      childIDs.push(child.id);
      process.children.push(child.id);
      if (groupLast === last) break;
      groupFirst = groupLast + 1n;
    }

    process.waitingForForallChildren = childIDs;
    throw new SuspendError({ tag: 'forall', remaining: childIDs.length }, null);
  }

  private performFork(process: SimProcess, op: ForkOp): void {
    if (this.processes.length >= Machine.maximumProcessCount) {
      throw MPWinError.runtime(
        `Program exceeded the safety limit of ${Machine.maximumProcessCount} simulated processes.`,
        UNKNOWN_LOCATION
      );
    }
    let requested: number | null = null;
    if (op.processor !== null) {
      const reqBig = valueAsInteger(this.evaluate(op.processor, process));
      requested = this.validatedProcessor(reqBig !== null ? Number(reqBig) : process.processor);
    }
    const child = this.spawnChild(
      process,
      op.bodyScope,
      process.frame.routine,
      op.bodyStart,
      requested,
      []
    );
    child.ports = this.resolvePorts(op.ports, child);
    this.endStatement(child, 0);
    process.children.push(child.id);
  }

  private resolvePorts(ports: Expression[], process: SimProcess): MemoryRef[] {
    const refs: MemoryRef[] = [];
    for (const port of ports) {
      const ref = this.address(port, process);
      const raw = this.rawLoad(ref, process);
      if (raw.kind !== 'channel') continue;
      raw.value.receiverProcess = process.id;
      raw.value.receiverPortIndex = refs.length;
      refs.push(ref);
    }
    if (refs.length > 0) this.charge(this.timing.portSetup);
    return refs;
  }

  private spawnChild(
    parent: SimProcess,
    scope: Scope,
    routine: number,
    op: number,
    homeProcessor: number | null,
    ports: MemoryRef[]
  ): SimProcess {
    const parentFrame = parent.frames.length - 1;
    const varParams = parent.frame.varParams.map((ref): MemoryRef => {
      if (ref.segment.tag !== 'local') return ref;
      const segment =
        ref.segment.frame === parentFrame
          ? ({ tag: 'local', frame: 0 } as const)
          : ({ tag: 'processLocal', process: parent.id, frame: ref.segment.frame } as const);
      return { segment, address: ref.address };
    });
    const frame: Frame = {
      routine,
      op,
      scope,
      slots: [...parent.frame.slots],
      varParams,
      blockMarkers: [...parent.frame.blockMarkers],
      scopeMarkers: [...parent.frame.scopeMarkers],
      returnAddress: null,
      executed: 0,
      callResults: [],
      callCursor: 0,
      callResultIndex: null,
    };
    const id = this.nextProcessID;
    this.nextProcessID += 1;
    const processor =
      homeProcessor !== null
        ? Math.min(Math.max(0, homeProcessor), this.processorCount - 1)
        : this.chooseProcessor();
    const child = new SimProcess(id, frame, processor, this.timing.contextSwitchLimit);
    child.createdAt = this.time;
    child.ports = ports;
    this.processes.push(child);
    this.runQueue.push(child.id);
    return child;
  }

  private setSlot(process: SimProcess, slot: number, value: Value): void {
    if (slot < process.frame.slots.length) {
      process.frame.slots[slot] = value;
    }
  }

  private validatedProcessor(processor: number): number {
    if (processor < 0 || processor >= this.processorCount) {
      throw MPWinError.runtime('INVALID PROCESSOR NUMBER', UNKNOWN_LOCATION);
    }
    return processor;
  }

  private chooseProcessor(): number {
    if (this.processorCount <= 1) return 0;
    const occupied = new Set<number>();
    for (const proc of this.processes) {
      if (!proc.terminated) occupied.add(proc.processor);
    }
    for (let p = 1; p < this.processorCount; p++) {
      if (!occupied.has(p)) return p;
    }
    let best = 1;
    for (let p = 2; p < this.processorCount; p++) {
      if (this.processorBusyTime[p] < this.processorBusyTime[best]) {
        best = p;
      }
    }
    return best;
  }

  private performJoin(process: SimProcess): void {
    const alive = this.liveChildren(process);
    if (alive > 0) {
      throw new SuspendError({ tag: 'join', remaining: alive }, null);
    }
  }

  private liveChildren(process: SimProcess): number {
    let count = 0;
    for (const id of process.children) {
      if (!this.processes[id].terminated) count += 1;
    }
    return count;
  }

  private performBodyEnd(process: SimProcess): void {
    if (process.forallContinuation !== null) {
      const cont = process.forallContinuation;
      this.setSlot(process, cont.indexSlot, { kind: 'integer', value: cont.nextIndex });
      if (cont.nextIndex < cont.lastIndex) {
        process.forallContinuation = {
          ...cont,
          nextIndex: cont.nextIndex + 1n,
        };
      } else {
        process.forallContinuation = null;
      }
      process.frame.op = cont.bodyStart;
      return;
    }
    const alive = this.liveChildren(process);
    if (alive <= 0) {
      this.terminate(process);
      return;
    }
    throw new SuspendError({ tag: 'waitingForChildren', remaining: alive }, null);
  }

  private terminate(process: SimProcess): void {
    if (process.heldLock !== null) {
      const held = process.heldLock;
      this.storeLocal(process, held, { kind: 'boolean', value: false });
      process.heldLock = null;
      this.wakeWaitersOn(held);
    }
    process.state = ProcessState.terminated;
    process.blockReason = null;
    process.waitingOn = null;
    process.frames = [];
    for (const other of this.processes) {
      if (other.terminated || other.state !== ProcessState.blocked || !other.blockReason) continue;
      switch (other.blockReason.tag) {
        case 'join':
        case 'forall':
        case 'waitingForChildren':
          this.makeRunnable(other);
          break;
        case 'channelRead':
          if (other.waitingOn && other.waitingOn.queue.length > 0) {
            this.makeRunnable(other);
          }
          break;
        default:
          break;
      }
    }
  }

  // MARK: Spinlocks

  private performLock(process: SimProcess, target: Expression): void {
    const ref = this.address(target, process);
    if (valueTruthy(this.load(ref, { tag: 'spinlock' }, process))) {
      this.charge(this.timing.spinlockPoll);
      throw new SuspendError({ tag: 'spinlock', ref }, null);
    }
    this.storeLocal(process, ref, { kind: 'boolean', value: true });
    process.heldLock = ref;
  }

  private wakeWaitersOn(ref: MemoryRef): void {
    for (const other of this.processes) {
      if (
        other.state === ProcessState.blocked &&
        other.blockReason?.tag === 'spinlock' &&
        memoryRefEquals(other.blockReason.ref, ref)
      ) {
        this.makeRunnable(other);
      }
    }
  }

  // MARK: Input / output

  private performWrite(process: SimProcess, items: WriteItem[], newline: boolean): void {
    let text = '';
    for (const item of items) {
      const value = this.evaluate(item.value, process);
      const width = item.width
        ? Number(valueAsInteger(this.evaluate(item.width, process)) ?? 0n)
        : null;
      const decimals = item.decimals
        ? Number(valueAsInteger(this.evaluate(item.decimals, process)) ?? 0n)
        : null;
      text += Format.write(value, width, decimals);
    }
    if (newline) text += '\n';
    this.output += text;
  }

  private performRead(process: SimProcess, targets: Expression[], newline: boolean): void {
    for (const target of targets) {
      const type = this.staticType(target, process);
      if (type.tag === 'integer' || type.tag === 'real') {
        this.skipInputWhitespace(true);
        let token = '';
        const first = this.peekInput();
        if (first === '-' || first === '+') {
          token += this.consumeInput();
        }
        while (true) {
          const ch = this.peekInput();
          if (ch !== null && ((ch >= '0' && ch <= '9') || ch === '.')) {
            token += this.consumeInput();
          } else {
            break;
          }
        }
        if (token.length === 0) {
          throw MPWinError.runtime('Input expected for numeric value.', target.location);
        }
        if (type.tag === 'real') {
          const val = Number(token);
          if (!Number.isFinite(val) || token === '+' || token === '-' || token === '.') {
            throw MPWinError.runtime(`Invalid real input: ${token}`, target.location);
          }
          this.store(target, { kind: 'real', value: val }, process);
        } else {
          if (!/^[+-]?\d+$/.test(token)) {
            throw MPWinError.runtime(`Invalid integer input: ${token}`, target.location);
          }
          const val = BigInt(token);
          if (val < INT64_MIN || val > INT64_MAX) {
            throw MPWinError.runtime(`Invalid integer input: ${token}`, target.location);
          }
          this.store(target, { kind: 'integer', value: val }, process);
        }
      } else {
        this.store(target, { kind: 'character', value: this.consumeInput() }, process);
      }
    }
    if (newline) this.skipInputLine();
  }

  get atEndOfInput(): boolean {
    return (
      this.inputLine >= this.inputLines.length ||
      (this.inputLine === this.inputLines.length - 1 &&
        this.inputColumn >= this.inputLines[this.inputLine].length)
    );
  }

  get atEndOfLine(): boolean {
    return this.peekInput() === null;
  }

  private peekInput(): string | null {
    if (this.inputLine >= this.inputLines.length) return null;
    const line = this.inputLines[this.inputLine];
    if (this.inputColumn >= line.length) return null;
    return line[this.inputColumn];
  }

  private skipInputWhitespace(acrossLines: boolean): void {
    while (this.inputLine < this.inputLines.length) {
      const ch = this.peekInput();
      if (ch !== null) {
        if (ch !== ' ' && ch !== '\t') return;
        this.inputColumn += 1;
      } else if (acrossLines) {
        this.skipInputLine();
      } else {
        return;
      }
    }
  }

  private consumeInput(): string {
    const ch = this.peekInput();
    if (ch === null) {
      this.skipInputLine();
      return ' ';
    }
    this.inputColumn += 1;
    return ch;
  }

  private skipInputLine(): void {
    this.inputColumn = 0;
    if (this.inputLine < this.inputLines.length) this.inputLine += 1;
  }

  // MARK: Pointers

  private performNew(process: SimProcess, target: Expression): void {
    const ref = this.address(target, process);
    this.storeLocal(process, ref, {
      kind: 'pointer',
      value: new CellBox({ kind: 'integer', value: 0n }),
    });
  }

  // MARK: Frame initialization

  private defaultWords(type: TypeInfo): (Value | null)[] {
    switch (type.tag) {
      case 'array': {
        let count = 1;
        for (let i = 0; i < type.lower.length; i++) {
          count *= Math.max(0, type.upper[i] - type.lower[i] + 1);
        }
        const elemWords = this.defaultWords(type.element);
        const result: (Value | null)[] = [];
        for (let i = 0; i < count; i++) {
          result.push(...elemWords);
        }
        return result;
      }
      case 'record': {
        const result: (Value | null)[] = [];
        for (const f of type.fields) {
          result.push(...this.defaultWords(f.type));
        }
        return result;
      }
      default:
        return [defaultValueForType(type)];
    }
  }

  private initializeFrame(frame: Frame, scope: Scope): void {
    for (const binding of scope.table.values()) {
      if (
        binding.tag === 'localSlot' ||
        binding.tag === 'functionResult' ||
        binding.tag === 'loopIndex'
      ) {
        const words = this.defaultWords(binding.type);
        for (let offset = 0; offset < words.length; offset++) {
          const idx = binding.slot + offset;
          if (idx < frame.slots.length && frame.slots[idx] === null) {
            frame.slots[idx] = words[offset];
          }
        }
      }
    }
  }

  // MARK: Evaluator (Static types, Addresses, Loads/Stores, Expressions, Channels)

  private staticType(expression: Expression, process: SimProcess): TypeInfo {
    switch (expression.tag) {
      case 'integerLiteral': return { tag: 'integer' };
      case 'realLiteral': return { tag: 'real' };
      case 'booleanLiteral': return { tag: 'boolean' };
      case 'stringLiteral': return { tag: 'character' };
      case 'nilLiteral': return { tag: 'pointer', target: { tag: 'integer' } };
      case 'identifier': {
        const binding = process.frame.scope.lookup(expression.name);
        if (!binding) {
          const idx = this.program.routine(expression.name)[0];
          if (idx === undefined) return { tag: 'integer' };
          return this.program.routines[idx].resultType;
        }
        return this.typeOfBinding(binding);
      }
      case 'index':
        return droppingDimensions(
          this.staticType(expression.base, process),
          expression.indices.length
        );
      case 'fieldAccess':
        return (
          fieldNamed(this.staticType(expression.base, process), expression.field)?.type ?? {
            tag: 'integer',
          }
        );
      case 'dereference': {
        const t = this.staticType(expression.inner, process);
        return t.tag === 'pointer' ? t.target : { tag: 'integer' };
      }
      case 'unary':
        if (expression.op === 'chan?') return { tag: 'boolean' };
        return this.staticType(expression.inner, process);
      case 'binary': {
        const op = expression.op;
        if (op === '=' || op === '<>' || op === '<' || op === '<=' || op === '>' || op === '>=') {
          return { tag: 'boolean' };
        }
        if (op === 'and' || op === 'or' || op === 'xor') {
          const l = this.staticType(expression.lhs, process);
          const r = this.staticType(expression.rhs, process);
          return l.tag === 'boolean' && r.tag === 'boolean'
            ? { tag: 'boolean' }
            : { tag: 'integer' };
        }
        const l = this.staticType(expression.lhs, process);
        const r = this.staticType(expression.rhs, process);
        return l.tag === 'real' || r.tag === 'real' ? { tag: 'real' } : { tag: 'integer' };
      }
      case 'builtinCall': {
        switch (expression.builtin) {
          case 'abs':
          case 'sqr':
            return expression.args[0]
              ? this.staticType(expression.args[0], process)
              : { tag: 'integer' };
          case 'odd':
          case 'eof':
          case 'eoln':
            return { tag: 'boolean' };
          case 'ord':
          case 'round':
          case 'trunc':
          case 'selfProcess':
          case 'myid':
          case 'seqtime':
            return { tag: 'integer' };
          case 'succ':
          case 'pred': {
            if (!expression.args[0]) return { tag: 'integer' };
            const t = this.staticType(expression.args[0], process);
            return t.tag === 'character' || t.tag === 'boolean' ? t : { tag: 'integer' };
          }
          case 'chr':
            return { tag: 'character' };
          case 'sin':
          case 'cos':
          case 'exp':
          case 'ln':
          case 'sqrt':
          case 'arctan':
          case 'clock':
            return { tag: 'real' };
        }
      }
      case 'call': {
        const idx = this.program.routine(expression.name)[0];
        if (idx === undefined) return { tag: 'integer' };
        return this.program.routines[idx].resultType;
      }
    }
  }

  private typeOfBinding(binding: Binding): TypeInfo {
    return binding.tag === 'typeAlias' ? { tag: 'integer' } : binding.type;
  }

  private address(expression: Expression, process: SimProcess): MemoryRef {
    switch (expression.tag) {
      case 'identifier': {
        const binding = process.frame.scope.lookup(expression.name);
        if (!binding) {
          throw MPWinError.semantic('Error in Variable Name', expression.location);
        }
        switch (binding.tag) {
          case 'global':
            return binding.ref;
          case 'localSlot':
          case 'functionResult':
          case 'loopIndex':
            return localSlotRef(binding.slot, process.frames.length - 1);
          case 'varParam':
            if (binding.index >= process.frame.varParams.length) {
              throw MPWinError.semantic('Error in the indicated expression.', expression.location);
            }
            return process.frame.varParams[binding.index];
          case 'constant':
          case 'typeAlias':
            throw MPWinError.semantic('Error in Variable Name', expression.location);
        }
      }
      case 'index': {
        const baseRef = this.address(expression.base, process);
        const baseType = this.staticType(expression.base, process);
        if (baseType.tag !== 'array') {
          if (baseType.tag === 'pointer') {
            const first = expression.indices[0];
            if (!first) {
              throw MPWinError.semantic(
                'An index expression requires at least one subscript.',
                expression.location
              );
            }
            const idxBig = valueAsInteger(this.evaluate(first, process)) ?? 0n;
            if (idxBig < 0n || idxBig >= BigInt(Machine.maximumPointerCells)) {
              throw MPWinError.runtime(
                'Pointer index is outside the supported memory safety limit.',
                expression.location
              );
            }
            const idx = Number(idxBig);
            const displacement = idx * typeFootprint(baseType);
            const derefRef = this.address(
              { tag: 'dereference', inner: expression.base, location: expression.location },
              process
            );
            return this.offsetRef(derefRef, displacement);
          }
          throw MPWinError.semantic('Error in the indicated expression.', expression.location);
        }

        const zeroBased: number[] = [];
        let type: TypeInfo = baseType;
        for (let dim = 0; dim < expression.indices.length; dim++) {
          if (type.tag !== 'array') break;
          const rawBig = valueAsInteger(this.evaluate(expression.indices[dim], process)) ?? 0n;
          const low = type.lower[0];
          const high = type.upper[0];
          if (rawBig < BigInt(low) || rawBig > BigInt(high)) {
            throw MPWinError.runtime(
              `Subscript ${rawBig.toString()} is out of range; expected ${low}..${high} on dimension ${dim + 1}`,
              expression.location
            );
          }
          zeroBased.push(Number(rawBig) - low);
          type = slicedType(type);
        }
        const offset = linearOffset(baseType, zeroBased);
        if (offset === null) {
          throw MPWinError.runtime('Subscript is out of range', expression.location);
        }
        return this.offsetRef(baseRef, offset);
      }
      case 'fieldAccess': {
        const baseRef = this.address(expression.base, process);
        const field = fieldNamed(this.staticType(expression.base, process), expression.field);
        if (!field) {
          throw MPWinError.semantic('Error in the indicated expression.', expression.location);
        }
        return this.offsetRef(baseRef, field.offset);
      }
      case 'dereference': {
        const pointer = this.evaluate(expression.inner, process);
        if (pointer.kind === 'pointer') {
          if (pointer.value === null) {
            throw MPWinError.runtime('Attempt to dereference a nil pointer', expression.location);
          }
          return { segment: { tag: 'cell', box: pointer.value }, address: 0 };
        }
        throw MPWinError.semantic('Error in the indicated expression.', expression.location);
      }
      default:
        throw MPWinError.semantic('Error in Variable Name', expression.location);
    }
  }

  private offsetRef(ref: MemoryRef, amount: number): MemoryRef {
    const addr = ref.address + amount;
    if (!Number.isSafeInteger(addr)) {
      throw MPWinError.runtime('Memory address arithmetic overflowed.', UNKNOWN_LOCATION);
    }
    return { segment: ref.segment, address: addr };
  }

  private load(ref: MemoryRef, type: TypeInfo, process: SimProcess): Value {
    if (type.tag === 'channelOf') {
      const raw = this.rawLoad(ref, process);
      if (raw.kind !== 'channel') {
        throw MPWinError.runtime(
          'Attempt to read a channel that is not initialised',
          UNKNOWN_LOCATION
        );
      }
      return this.readChannel(raw.value, ref, process);
    }
    return this.aggregate(ref, type, process);
  }

  private aggregate(ref: MemoryRef, type: TypeInfo, process: SimProcess): Value {
    if (type.tag === 'array') {
      const values: Value[] = [];
      let count = 1;
      for (let i = 0; i < type.lower.length; i++) {
        count *= Math.max(0, type.upper[i] - type.lower[i] + 1);
      }
      const stride = Math.max(1, typeFootprint(type.element));
      for (let i = 0; i < count; i++) {
        const elRef: MemoryRef = { segment: ref.segment, address: ref.address + i * stride };
        values.push(this.aggregate(elRef, type.element, process));
      }
      return { kind: 'array', value: values };
    }
    if (type.tag === 'record') {
      const values: Value[] = [];
      for (const field of type.fields) {
        const fRef: MemoryRef = { segment: ref.segment, address: ref.address + field.offset };
        values.push(this.aggregate(fRef, field.type, process));
      }
      return { kind: 'record', value: values };
    }
    return this.rawLoad(ref, process);
  }

  private frameIndex(ref: MemoryRef, process: SimProcess): number | null {
    if (ref.segment.tag !== 'local') return null;
    const f = ref.segment.frame;
    return f >= 0 && f < process.frames.length ? f : null;
  }

  private rawLoad(ref: MemoryRef, process: SimProcess): Value {
    switch (ref.segment.tag) {
      case 'shared':
        if (ref.address >= 0 && ref.address < this.sharedMemory.length) {
          return this.sharedMemory[ref.address] ?? { kind: 'void' };
        }
        return { kind: 'void' };
      case 'local': {
        const f = this.frameIndex(ref, process);
        if (f === null) return { kind: 'void' };
        return this.slotValue(process.frames[f], ref.address);
      }
      case 'processLocal': {
        const { process: owner, frame } = ref.segment;
        if (
          owner >= 0 &&
          owner < this.processes.length &&
          frame >= 0 &&
          frame < this.processes[owner].frames.length
        ) {
          return this.slotValue(this.processes[owner].frames[frame], ref.address);
        }
        return { kind: 'void' };
      }
      case 'cell':
        return ref.segment.box.get(ref.address) ?? { kind: 'void' };
    }
  }

  private slotValue(frame: Frame, addr: number): Value {
    if (addr >= 0 && addr < frame.slots.length) {
      return frame.slots[addr] ?? { kind: 'void' };
    }
    return { kind: 'void' };
  }

  private rawStore(ref: MemoryRef, value: Value): void {
    switch (ref.segment.tag) {
      case 'shared':
        if (ref.address >= 0 && ref.address < this.sharedMemory.length) {
          this.sharedMemory[ref.address] = value;
        }
        break;
      case 'cell':
        ref.segment.box.set(ref.address, value);
        break;
      case 'processLocal': {
        const { process: owner, frame } = ref.segment;
        if (
          owner >= 0 &&
          owner < this.processes.length &&
          frame >= 0 &&
          frame < this.processes[owner].frames.length &&
          ref.address >= 0 &&
          ref.address < this.processes[owner].frames[frame].slots.length
        ) {
          this.processes[owner].frames[frame].slots[ref.address] = value;
        }
        break;
      }
      case 'local':
        break;
    }
  }

  private storeLocal(process: SimProcess, ref: MemoryRef, value: Value): void {
    if (ref.segment.tag !== 'local') {
      this.rawStore(ref, value);
      return;
    }
    const f = this.frameIndex(ref, process);
    if (f === null || ref.address < 0 || ref.address >= Machine.maximumPointerCells) return;
    while (process.frames[f].slots.length <= ref.address) {
      process.frames[f].slots.push(null);
    }
    process.frames[f].slots[ref.address] = value;
  }

  private storeGlobal(ref: MemoryRef, type: TypeInfo, value: Value): void {
    if (type.tag === 'channelOf') {
      if (value.kind === 'channel') {
        this.rawStore(ref, value);
      } else {
        this.rawStore(ref, defaultValueForType(type));
      }
      return;
    }
    if (type.tag === 'array') {
      let count = 1;
      for (let i = 0; i < type.lower.length; i++) {
        count *= Math.max(0, type.upper[i] - type.lower[i] + 1);
      }
      const stride = Math.max(1, typeFootprint(type.element));
      const values = value.kind === 'array' ? value.value : [];
      for (let i = 0; i < count; i++) {
        const elVal = i < values.length ? values[i] : defaultValueForType(type.element);
        this.storeGlobal(
          { segment: { tag: 'shared' }, address: ref.address + i * stride },
          type.element,
          elVal
        );
      }
      return;
    }
    if (type.tag === 'record') {
      const values = value.kind === 'record' ? value.value : [];
      for (let i = 0; i < type.fields.length; i++) {
        const field = type.fields[i];
        const fVal = i < values.length ? values[i] : defaultValueForType(field.type);
        this.storeGlobal(
          { segment: { tag: 'shared' }, address: ref.address + field.offset },
          field.type,
          fVal
        );
      }
      return;
    }
    this.rawStore(ref, value);
  }

  private store(target: Expression, value: Value, process: SimProcess): void {
    const ref = this.address(target, process);
    const type = this.staticType(target, process);
    this.storeAtRef(ref, type, value, target, process);
  }

  private storeAtRef(
    ref: MemoryRef,
    type: TypeInfo,
    value: Value,
    target: Expression,
    process: SimProcess
  ): void {
    if (type.tag === 'channelOf') {
      const raw = this.rawLoad(ref, process);
      if (raw.kind !== 'channel') {
        throw MPWinError.runtime(
          'Attempt to write to a channel that is not initialised',
          target.location
        );
      }
      this.sendChannel(raw.value, value);
      return;
    }
    const coerced = this.coerce(value, type, target.location);
    if (type.tag === 'array' && coerced.kind === 'array') {
      let count = 1;
      for (let i = 0; i < type.lower.length; i++) {
        count *= Math.max(0, type.upper[i] - type.lower[i] + 1);
      }
      const stride = Math.max(1, typeFootprint(type.element));
      for (let i = 0; i < Math.min(count, coerced.value.length); i++) {
        const elRef: MemoryRef = { segment: ref.segment, address: ref.address + i * stride };
        this.storeAtRef(elRef, type.element, coerced.value[i], target, process);
      }
      return;
    }
    if (type.tag === 'record' && coerced.kind === 'record') {
      for (let i = 0; i < type.fields.length && i < coerced.value.length; i++) {
        const field = type.fields[i];
        const fRef: MemoryRef = { segment: ref.segment, address: ref.address + field.offset };
        this.storeAtRef(fRef, field.type, coerced.value[i], target, process);
      }
      return;
    }
    if (type.tag === 'spinlock') {
      this.storeLocal(process, ref, { kind: 'boolean', value: valueTruthy(value) });
      return;
    }
    this.storeLocal(process, ref, coerced);
  }

  private coerce(value: Value, type: TypeInfo, location: SourceLocation): Value {
    switch (type.tag) {
      case 'real':
        if (valueIsNumeric(value)) return { kind: 'real', value: valueAsReal(value) };
        throw MPWinError.semantic('Error in the indicated expression.', location);
      case 'integer':
        if (value.kind === 'character') {
          return { kind: 'integer', value: BigInt(value.value.codePointAt(0) ?? 0) };
        }
        if (value.kind === 'boolean') {
          return { kind: 'integer', value: value.value ? 1n : 0n };
        }
        if (valueIsNumeric(value)) {
          const num = valueAsInteger(value);
          if (num === null) {
            throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
          }
          return { kind: 'integer', value: num };
        }
        throw MPWinError.semantic('Error in the indicated expression.', location);
      case 'boolean':
        if (value.kind === 'boolean') return value;
        if (value.kind === 'integer' || value.kind === 'real') {
          return { kind: 'boolean', value: valueTruthy(value) };
        }
        throw MPWinError.semantic('Error in the indicated expression.', location);
      case 'spinlock':
        if (value.kind === 'boolean' || value.kind === 'integer') {
          return { kind: 'boolean', value: valueTruthy(value) };
        }
        throw MPWinError.semantic('Error in the indicated expression.', location);
      case 'character':
        if (value.kind === 'character') return value;
        if (value.kind === 'string' && value.value.length === 1) {
          return { kind: 'character', value: value.value };
        }
        throw MPWinError.semantic('Error in the indicated expression.', location);
      default:
        return value;
    }
  }

  // MARK: Channels

  private readChannel(buffer: ChannelBuffer, ref: MemoryRef, process: SimProcess): Value {
    const frameIdx = process.frames.length - 1;
    const frame = process.frames[frameIdx];
    const cursor = frame.callCursor;
    if (cursor < frame.callResults.length && frame.callResults[cursor].value !== null) {
      const val = frame.callResults[cursor].value!;
      frame.callCursor = frame.callResults[cursor].next;
      return val;
    }
    if (buffer.queue.length === 0) {
      process.waitingOn = buffer;
      throw new SuspendError({ tag: 'channelRead', ref }, null);
    }
    const val = buffer.queue.shift()!;
    this.chargeChannelOperation();
    const recorded: CallResult = { value: val, next: cursor + 1 };
    if (cursor < frame.callResults.length) {
      frame.callResults[cursor] = recorded;
    } else {
      frame.callResults.push(recorded);
    }
    frame.callCursor = cursor + 1;
    return val;
  }

  private sendChannel(buffer: ChannelBuffer, value: Value): void {
    buffer.queue.push(value);
    this.chargeChannelOperation();
    this.wakeReaders(buffer);
  }

  private wakeReaders(buffer: ChannelBuffer): void {
    for (const other of this.processes) {
      if (
        other.state === ProcessState.blocked &&
        !other.terminated &&
        other.blockReason?.tag === 'channelRead' &&
        other.waitingOn === buffer
      ) {
        this.makeRunnable(other);
      }
    }
  }

  private chargeChannelOperation(): void {
    this.charge(this.timing.channelOperation);
    if (!topologyIsSharedMemory(this.program.architecture.topology)) {
      this.charge(this.timing.linkDelay);
    }
  }

  // MARK: Expression evaluation

  private evaluate(expression: Expression, process: SimProcess): Value {
    switch (expression.tag) {
      case 'identifier': {
        const binding = process.frame.scope.lookup(expression.name);
        if (binding?.tag === 'constant') return binding.value;
        if (!binding) {
          const idx = this.program.routine(expression.name)[0];
          if (idx !== undefined && this.program.routines[idx].isFunction) {
            return this.evaluateCall(expression.name, [], expression.location, process);
          }
        }
        const ref = this.address(expression, process);
        const type = this.staticType(expression, process);
        if (type.tag === 'channelOf') {
          const raw = this.rawLoad(ref, process);
          if (raw.kind !== 'channel') {
            throw MPWinError.runtime(
              'Attempt to read a channel that is not initialised',
              expression.location
            );
          }
          return this.readChannel(raw.value, ref, process);
        }
        return this.load(ref, type, process);
      }
      case 'index':
      case 'fieldAccess':
      case 'dereference': {
        const ref = this.address(expression, process);
        const type = this.staticType(expression, process);
        if (type.tag === 'channelOf') {
          const raw = this.rawLoad(ref, process);
          if (raw.kind !== 'channel') {
            throw MPWinError.runtime(
              'Attempt to read a channel that is not initialised',
              expression.location
            );
          }
          return this.readChannel(raw.value, ref, process);
        }
        return this.load(ref, type, process);
      }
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
        return { kind: 'pointer', value: null };
      case 'unary':
        return this.evaluateUnary(expression.op, expression.inner, expression.location, process);
      case 'binary':
        return Operations.binary(
          expression.op,
          this.evaluate(expression.lhs, process),
          this.evaluate(expression.rhs, process),
          expression.location
        );
      case 'builtinCall':
        return this.evaluateBuiltin(
          expression.builtin,
          expression.args,
          expression.location,
          process
        );
      case 'call':
        return this.evaluateCall(expression.name, expression.args, expression.location, process);
    }
  }

  private evaluateUnary(
    op: string,
    inner: Expression,
    location: SourceLocation,
    process: SimProcess
  ): Value {
    if (op === 'chan?') {
      const type = this.staticType(inner, process);
      if (type.tag !== 'channelOf') {
        throw MPWinError.semantic('Error in the indicated expression.', location);
      }
      const ref = this.address(inner, process);
      const raw = this.rawLoad(ref, process);
      if (raw.kind !== 'channel') {
        throw MPWinError.runtime('Attempt to test a channel that is not initialised', location);
      }
      return { kind: 'boolean', value: raw.value.queue.length > 0 };
    }
    const val = this.evaluate(inner, process);
    if (op === '-') {
      if (val.kind === 'integer') {
        if (val.value === INT64_MIN) {
          throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
        }
        return { kind: 'integer', value: -val.value };
      }
      if (val.kind === 'real') return { kind: 'real', value: -val.value };
      throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    if (op === 'not') {
      if (val.kind === 'boolean') return { kind: 'boolean', value: !val.value };
      if (val.kind === 'integer') return { kind: 'integer', value: ~val.value };
      throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    throw MPWinError.semantic('Error in the indicated expression.', location);
  }

  private evaluateCall(
    name: string,
    args: Argument[],
    location: SourceLocation,
    process: SimProcess
  ): Value {
    const index = this.program.routine(name)[0];
    if (index === undefined) {
      throw MPWinError.semantic('Error in Variable Name', location);
    }
    const callerIdx = process.frames.length - 1;
    const callerFrame = process.frames[callerIdx];
    const cursor = callerFrame.callCursor;
    let slot: number;
    if (cursor < callerFrame.callResults.length) {
      const recorded = callerFrame.callResults[cursor];
      if (recorded.value !== null) {
        callerFrame.callCursor = recorded.next;
        return recorded.value;
      }
      slot = cursor;
    } else {
      slot = callerFrame.callResults.length;
      callerFrame.callResults.push({ value: null, next: 0 });
    }
    callerFrame.callCursor = slot + 1;
    this.performCall(process, index, args, 0, slot);
    this.runInline(process, callerIdx + 1);
    const recorded = callerFrame.callResults[slot];
    callerFrame.callCursor = recorded.next;
    return recorded.value ?? { kind: 'void' };
  }

  private runInline(process: SimProcess, depth: number): void {
    let inlineSteps = 0;
    while (process.frames.length > depth) {
      if (this.isCancelled) throw new InterruptError('cancelled');
      if (this.options.timeLimit !== null && this.time >= this.options.timeLimit) {
        throw new InterruptError('timeLimitExceeded');
      }
      if (inlineSteps >= 2000) {
        throw new YieldChunkError();
      }
      inlineSteps += 1;
      const frame = process.frames[process.frames.length - 1];
      const routine = this.program.routines[frame.routine];
      if (frame.op >= routine.code.length) {
        this.leaveRoutine(process);
        continue;
      }
      const op = routine.code[frame.op];
      try {
        const frameIdx = this.beginStatement(process);
        this.stepOp(process, op);
        this.endStatement(process, frameIdx);
      } catch (err) {
        if (err instanceof SuspendError || err instanceof YieldChunkError) {
          process.resumePending = false;
          throw err;
        }
        throw err;
      }
    }
  }

  private evaluateBuiltin(
    builtin: Builtin,
    args: Expression[],
    location: SourceLocation,
    process: SimProcess
  ): Value {
    const arg = (index: number): Value => {
      if (index >= args.length) {
        throw MPWinError.semantic('Error in the indicated expression.', location);
      }
      return this.evaluate(args[index], process);
    };
    const checkedInteger = (num: number): bigint => {
      if (!Number.isFinite(num) || num < Number(INT64_MIN) || num >= Number(INT64_MAX)) {
        throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
      }
      return BigInt(Math.trunc(num));
    };
    const checkedReal = (num: number): number => {
      if (!Number.isFinite(num)) {
        throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
      }
      return num;
    };

    switch (builtin) {
      case 'selfProcess':
        return { kind: 'integer', value: BigInt(process.processor) };
      case 'myid':
        return { kind: 'integer', value: BigInt(process.id) };
      case 'clock':
        return { kind: 'real', value: this.time };
      case 'seqtime':
        return { kind: 'integer', value: BigInt(process.sequentialTime) };
      case 'abs': {
        const v = arg(0);
        if (v.kind === 'integer') {
          if (v.value === INT64_MIN) {
            throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
          }
          return { kind: 'integer', value: v.value < 0n ? -v.value : v.value };
        }
        if (v.kind === 'real') return { kind: 'real', value: Math.abs(v.value) };
        throw MPWinError.semantic('ABS requires an integer or real expression.', location);
      }
      case 'sqr': {
        const v = arg(0);
        if (v.kind === 'integer') {
          const res = v.value * v.value;
          if (res < INT64_MIN || res > INT64_MAX) {
            throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
          }
          return { kind: 'integer', value: res };
        }
        if (v.kind === 'real') return { kind: 'real', value: checkedReal(v.value * v.value) };
        throw MPWinError.semantic('SQR requires an integer or real expression.', location);
      }
      case 'odd': {
        const v = arg(0);
        if (v.kind !== 'integer') {
          throw MPWinError.semantic('ODD requires an integer expression.', location);
        }
        return { kind: 'boolean', value: v.value % 2n !== 0n };
      }
      case 'chr': {
        const v = arg(0);
        if (v.kind !== 'integer' || v.value < 0n || v.value > 0x10ffffn) {
          throw MPWinError.semantic('CHR requires a valid ordinal integer.', location);
        }
        const code = Number(v.value);
        if (code >= 0xd800 && code <= 0xdfff) {
          throw MPWinError.semantic('CHR requires a valid ordinal integer.', location);
        }
        return { kind: 'character', value: String.fromCodePoint(code) };
      }
      case 'ord': {
        const v = arg(0);
        if (v.kind === 'integer') return v;
        if (v.kind === 'boolean') return { kind: 'integer', value: v.value ? 1n : 0n };
        if (v.kind === 'character') {
          return { kind: 'integer', value: BigInt(v.value.codePointAt(0) ?? 32) };
        }
        if (v.kind === 'string' && v.value.length === 1) {
          return { kind: 'integer', value: BigInt(v.value.codePointAt(0) ?? 32) };
        }
        throw MPWinError.semantic('ORD requires an ordinal expression.', location);
      }
      case 'succ':
      case 'pred': {
        const v = arg(0);
        const isSucc = builtin === 'succ';
        if (v.kind === 'integer') {
          const res = isSucc ? v.value + 1n : v.value - 1n;
          if (res < INT64_MIN || res > INT64_MAX) {
            throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
          }
          return { kind: 'integer', value: res };
        }
        if (v.kind === 'character') {
          const code = v.value.codePointAt(0);
          if (code === undefined) {
            throw MPWinError.runtime('Ordinal character is out of range.', location);
          }
          let next: number;
          if (isSucc) {
            if (code >= 0x10ffff) {
              throw MPWinError.runtime('Ordinal character is out of range.', location);
            }
            next = code + 1;
          } else {
            if (code <= 0) {
              throw MPWinError.runtime('Ordinal character is out of range.', location);
            }
            next = code - 1;
          }
          if (next >= 0xd800 && next <= 0xdfff) {
            throw MPWinError.runtime('Ordinal character is out of range.', location);
          }
          return { kind: 'character', value: String.fromCodePoint(next) };
        }
        if (v.kind === 'boolean') {
          if (isSucc && !v.value) return { kind: 'boolean', value: true };
          if (!isSucc && v.value) return { kind: 'boolean', value: false };
          throw MPWinError.runtime('Boolean ordinal value is out of range.', location);
        }
        throw MPWinError.semantic('Error in the indicated expression.', location);
      }
      case 'round':
        return { kind: 'integer', value: checkedInteger(Math.round(valueAsReal(arg(0)))) };
      case 'trunc':
        return { kind: 'integer', value: checkedInteger(Math.trunc(valueAsReal(arg(0)))) };
      case 'sin':
        return { kind: 'real', value: checkedReal(Math.sin(valueAsReal(arg(0)))) };
      case 'cos':
        return { kind: 'real', value: checkedReal(Math.cos(valueAsReal(arg(0)))) };
      case 'exp':
        return { kind: 'real', value: checkedReal(Math.exp(valueAsReal(arg(0)))) };
      case 'ln': {
        const val = valueAsReal(arg(0));
        if (val <= 0) throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
        return { kind: 'real', value: checkedReal(Math.log(val)) };
      }
      case 'sqrt': {
        const val = valueAsReal(arg(0));
        if (val < 0) throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
        return { kind: 'real', value: checkedReal(Math.sqrt(val)) };
      }
      case 'arctan':
        return { kind: 'real', value: checkedReal(Math.atan(valueAsReal(arg(0)))) };
      case 'eof':
        return { kind: 'boolean', value: this.atEndOfInput };
      case 'eoln':
        return { kind: 'boolean', value: this.atEndOfLine };
    }
  }
}

export function formatDiagnosticWithSource(error: unknown, source: string): string {
  if (!(error instanceof MPWinError)) {
    return error instanceof Error ? error.message : String(error);
  }
  let text = error.description;
  const lineNumber = error.location.line;
  const column = error.location.column;
  const lines = source.split(/\r\n|\n|\r/);
  if (lineNumber <= 0 || lineNumber > lines.length) return text;
  const sourceLine = lines[lineNumber - 1];
  const safeColumn = Math.max(1, Math.min(column === 0 ? 1 : column, sourceLine.length + 1));
  const spaces = ' '.repeat(safeColumn - 1);
  text += `\n\n${lineNumber} │ ${sourceLine}\n    │ ${spaces}^`;
  return text;
}
