import type { Op } from './program';

export interface TimingModel {
  processCreation: number;
  contextSwitchLimit: number;
  contextSwitch: number;
  channelOperation: number;
  linkDelay: number;
  spinlockOperation: number;
  spinlockPoll: number;
  lockAcquire: number;
  synchronization: number;
  portSetup: number;
  conditional: number;
  statement: number;
  call: number;
  parameter: number;
  copy: number;
  readStatement: number;
  writeStatement: number;
  durationStatement: number;
  newStatement: number;
  disposeStatement: number;
  profileSampleStep: number;
  activitySampleStep: number;
}

export function createDefaultTimingModel(): TimingModel {
  return {
    processCreation: 5,
    contextSwitchLimit: 50,
    contextSwitch: 5,
    channelOperation: 3,
    linkDelay: 10,
    spinlockOperation: 3,
    spinlockPoll: 1,
    lockAcquire: 1,
    synchronization: 1,
    portSetup: 2,
    conditional: 1,
    statement: 1,
    call: 2,
    parameter: 1,
    copy: 1,
    readStatement: 5,
    writeStatement: 5,
    durationStatement: 0,
    newStatement: 5,
    disposeStatement: 2,
    profileSampleStep: 20,
    activitySampleStep: 10,
  };
}

export function createFreeTimingModel(): TimingModel {
  return {
    processCreation: 0,
    contextSwitchLimit: 10_000_000,
    contextSwitch: 0,
    channelOperation: 0,
    linkDelay: 0,
    spinlockOperation: 0,
    spinlockPoll: 0,
    lockAcquire: 0,
    synchronization: 0,
    portSetup: 0,
    conditional: 0,
    statement: 0,
    call: 0,
    parameter: 0,
    copy: 0,
    readStatement: 0,
    writeStatement: 0,
    durationStatement: 0,
    newStatement: 0,
    disposeStatement: 0,
    profileSampleStep: Number.MAX_SAFE_INTEGER,
    activitySampleStep: Number.MAX_SAFE_INTEGER,
  };
}

export function sequentialCost(timing: TimingModel, op: Op): number {
  switch (op.tag) {
    case 'assign':
      return timing.statement + timing.copy;
    case 'call':
      return timing.call;
    case 'jump':
      return 0;
    case 'jumpIfFalse':
      return timing.conditional;
    case 'read':
      return timing.readStatement;
    case 'write':
      return timing.writeStatement;
    case 'duration':
      return timing.durationStatement;
    case 'newPointer':
      return timing.newStatement;
    case 'dispose':
      return timing.disposeStatement;
    case 'lock':
      return timing.lockAcquire;
    case 'unlock':
      return timing.spinlockOperation;
    case 'join':
    case 'seqoff':
    case 'seqon':
      return timing.synchronization;
    case 'forall':
    case 'fork':
    case 'spawnEnd':
      return timing.processCreation;
    case 'declareBlock':
    case 'enterScope':
    case 'leaveScope':
    case 'leaveBlock':
    case 'noop':
      return 0;
  }
}

export enum SchedulingPolicy {
  roundRobin = 'roundRobin',
  random = 'random',
  shortestJobFirst = 'shortestJobFirst',
}

export const SCHEDULING_POLICY_LABELS: Record<SchedulingPolicy, string> = {
  [SchedulingPolicy.roundRobin]: 'Round-Robin',
  [SchedulingPolicy.random]: 'Random',
  [SchedulingPolicy.shortestJobFirst]: 'Shortest-Job-First',
};

export interface ProgramOptions {
  timing: TimingModel;
  policy: SchedulingPolicy;
  timeLimit: number | null;
  input: string | null;
  seed: bigint;
}

export function createDefaultProgramOptions(): ProgramOptions {
  return {
    timing: createDefaultTimingModel(),
    policy: SchedulingPolicy.roundRobin,
    timeLimit: null,
    input: null,
    seed: 0x5eed1234n,
  };
}
