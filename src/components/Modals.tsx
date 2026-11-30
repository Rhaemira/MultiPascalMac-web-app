import React, { useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Cpu,
  FileText,
  FolderOpen,
  Hammer,
  Play,
  RefreshCw,
  StepForward,
  UserCheck,
  BarChart3,
  Activity,
  FunctionSquare,
} from 'lucide-react';
import {
  createDefaultProgramOptions,
  createDefaultTimingModel,
  ProgramOptions,
  SCHEDULING_POLICY_LABELS,
  SchedulingPolicy,
  TimingModel,
} from '../core';

interface ParametersModalProps {
  options: ProgramOptions;
  onApply: (timeLimitText: string, policy: SchedulingPolicy, seedText: string, timing: TimingModel) => void;
  onClose: () => void;
}

export const ParametersModal: React.FC<ParametersModalProps> = ({
  options,
  onApply,
  onClose,
}) => {
  const [timing, setTiming] = useState<TimingModel>({ ...options.timing });
  const [timeLimit, setTimeLimit] = useState<string>(
    options.timeLimit !== null ? String(options.timeLimit) : ''
  );
  const [policy, setPolicy] = useState<SchedulingPolicy>(options.policy);
  const [seed, setSeed] = useState<string>(options.seed.toString());

  const resetDefaults = () => {
    const def = createDefaultProgramOptions();
    setTiming(createDefaultTimingModel());
    setTimeLimit('');
    setPolicy(SchedulingPolicy.roundRobin);
    setSeed(def.seed.toString());
  };

  const updateTiming = (key: keyof TimingModel, raw: number, min: number, max: number) => {
    const clamped = Math.max(min, Math.min(max, Number.isFinite(raw) ? Math.trunc(raw) : min));
    setTiming((prev) => ({ ...prev, [key]: clamped }));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Simulation Parameters"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-[620px] max-h-[88dvh] flex flex-col rounded-2xl bg-white dark:bg-neutral-900 border border-black/15 dark:border-white/15 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 sm:px-5 sm:py-4 border-b border-black/10 dark:border-white/10">
          <div>
            <h2 className="text-base sm:text-lg font-bold">Simulation Parameters</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Tune scheduling and simulated operation costs.
            </p>
          </div>
          <button
            type="button"
            onClick={resetDefaults}
            className="shrink-0 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
          >
            Reset Defaults
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3.5 text-sm">
          <ParamSection title="Scheduler" icon={<RefreshCw className="w-4 h-4 text-[#2E6EFF]" />}>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="mp-policy-select">Policy</label>
              <select
                id="mp-policy-select"
                value={policy}
                onChange={(e) => setPolicy(e.target.value as SchedulingPolicy)}
                className="w-36 sm:w-48 px-2.5 py-1.5 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 text-xs"
              >
                {Object.values(SchedulingPolicy).map((p) => (
                  <option key={p} value={p}>
                    {SCHEDULING_POLICY_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="mp-time-alarm">Time alarm</label>
              <input
                id="mp-time-alarm"
                type="text"
                placeholder="Optional"
                value={timeLimit}
                onChange={(e) => setTimeLimit(e.target.value)}
                className="w-36 sm:w-48 px-2.5 py-1.5 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 text-xs font-mono"
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="mp-random-seed">Random seed</label>
              <input
                id="mp-random-seed"
                type="text"
                placeholder="Unsigned integer"
                value={seed}
                onChange={(e) => setSeed(e.target.value)}
                className="w-36 sm:w-48 px-2.5 py-1.5 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 text-xs font-mono"
              />
            </div>
          </ParamSection>

          <ParamSection title="Process" icon={<UserCheck className="w-4 h-4 text-[#8C45F2]" />}>
            <ParamNumberRow
              title="Creation time"
              value={timing.processCreation}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('processCreation', v, 0, 1000)}
            />
            <ParamNumberRow
              title="Context-switch limit"
              value={timing.contextSwitchLimit}
              min={1}
              max={1_000_000}
              onChange={(v) => updateTiming('contextSwitchLimit', v, 1, 1_000_000)}
            />
            <ParamNumberRow
              title="Context-switch time"
              value={timing.contextSwitch}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('contextSwitch', v, 0, 1000)}
            />
          </ParamSection>

          <ParamSection title="Communication" icon={<ArrowLeftRight className="w-4 h-4 text-[#21B894]" />}>
            <ParamNumberRow
              title="Channel operation"
              value={timing.channelOperation}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('channelOperation', v, 0, 1000)}
            />
            <ParamNumberRow
              title="Link delay"
              value={timing.linkDelay}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('linkDelay', v, 0, 1000)}
            />
            <ParamNumberRow
              title="Port setup"
              value={timing.portSetup}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('portSetup', v, 0, 1000)}
            />
          </ParamSection>

          <ParamSection title="Statement costs" icon={<FunctionSquare className="w-4 h-4 text-[#F28F29]" />}>
            <ParamNumberRow
              title="Statement"
              value={timing.statement}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('statement', v, 0, 1000)}
            />
            <ParamNumberRow
              title="Conditional"
              value={timing.conditional}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('conditional', v, 0, 1000)}
            />
            <ParamNumberRow
              title="Write"
              value={timing.writeStatement}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('writeStatement', v, 0, 1000)}
            />
            <ParamNumberRow
              title="Read"
              value={timing.readStatement}
              min={0}
              max={1000}
              onChange={(v) => updateTiming('readStatement', v, 0, 1000)}
            />
          </ParamSection>

          <ParamSection title="Profiling" icon={<Activity className="w-4 h-4 text-[#EB3B4D]" />}>
            <ParamNumberRow
              title="Profile sample step"
              value={timing.profileSampleStep}
              min={1}
              max={10_000}
              onChange={(v) => updateTiming('profileSampleStep', v, 1, 10_000)}
            />
            <ParamNumberRow
              title="Activity sample step"
              value={timing.activitySampleStep}
              min={1}
              max={10_000}
              onChange={(v) => updateTiming('activitySampleStep', v, 1, 10_000)}
            />
          </ParamSection>
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-t border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(timeLimit, policy, seed, timing)}
            className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#2E6EFF] text-white hover:bg-[#1f5ef0]"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
};

const ParamSection: React.FC<{
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, icon, children }) => (
  <div className="p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-2.5">
    <div className="flex items-center gap-2 font-semibold text-xs">
      {icon}
      <span>{title}</span>
    </div>
    <div className="space-y-2 text-xs">{children}</div>
  </div>
);

const ParamNumberRow: React.FC<{
  title: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}> = ({ title, value, min, max, onChange }) => (
  <div className="flex items-center justify-between gap-4">
    <span>{title}</span>
    <input
      type="number"
      aria-label={title}
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-24 px-2 py-1 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 text-right font-mono text-xs"
    />
  </div>
);

interface InputModalProps {
  inputText: string;
  inputSourceName: string | null;
  onChangeText: (text: string) => void;
  onLoadFile: (file: File) => void;
  onClear: () => void;
  onUseInput: () => void;
  onClose: () => void;
}

export const InputModal: React.FC<InputModalProps> = ({
  inputText,
  inputSourceName,
  onChangeText,
  onLoadFile,
  onClear,
  onUseInput,
  onClose,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Program Input"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-[650px] h-[min(520px,85dvh)] flex flex-col rounded-2xl bg-white dark:bg-neutral-900 border border-black/15 dark:border-white/15 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3.5 sm:px-5 sm:py-4 border-b border-black/10 dark:border-white/10">
          <div>
            <h2 className="text-base sm:text-lg font-bold">Program Input</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Enter values separated by spaces or new lines, or load an input file.
            </p>
          </div>
          {inputSourceName && (
            <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 shrink-0">
              <FileText className="w-3.5 h-3.5" />
              <span>{inputSourceName}</span>
            </span>
          )}
        </div>

        <div className="flex-1 p-3 min-h-0">
          <textarea
            value={inputText}
            onChange={(e) => onChangeText(e.target.value)}
            placeholder="e.g. 5 2 8 1 9 3 7 4"
            aria-label="Program input text"
            className="w-full h-full resize-none rounded-xl p-3 font-mono text-[13px] bg-black/[0.035] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-[#8C45F2]/40 select-text"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5 sm:py-3.5 border-t border-black/10 dark:border-white/10">
          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".in,.dat,.txt"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onLoadFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Load File…</span>
            </button>
            <button
              type="button"
              onClick={onClear}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
            >
              Clear
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={inputText.trim().length === 0}
              onClick={onUseInput}
              className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#8C45F2] text-white hover:bg-[#7733db] disabled:opacity-45"
            >
              Use Input
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AboutModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="About Multi-Pascal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-[430px] max-h-[88dvh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-black/15 dark:border-white/15 shadow-2xl p-5 sm:p-7 flex flex-col items-center text-center gap-3.5">
        <div className="w-[88px] h-[88px] rounded-[20px] overflow-hidden shadow-md">
          {!imgFailed ? (
            <img
              src="/app-icon.png"
              alt="Multi-Pascal"
              className="w-full h-full object-cover"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-[#2E6EFF] to-[#8C45F2] flex items-center justify-center text-white">
              <Cpu className="w-9 h-9" />
            </div>
          )}
        </div>
        <h2 className="text-2xl font-bold">Multi-Pascal</h2>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          An interactive implementation of the Multi-Pascal teaching simulator.
        </p>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Compile Pascal, run FORALL/FORK programs, inspect simulated processors and processes, experiment with timing, and explore processor activity.
        </p>
        <div className="w-full p-3 rounded-xl bg-black/[0.035] dark:bg-white/[0.04] text-left space-y-1.5 text-xs">
          <div className="flex items-center gap-2">
            <Hammer className="w-3.5 h-3.5 text-[#2E6EFF]" />
            <span>⌘F9 / Ctrl+F9  Compile source</span>
          </div>
          <div className="flex items-center gap-2">
            <Play className="w-3.5 h-3.5 text-[#21B894]" />
            <span>F9  Run from the start</span>
          </div>
          <div className="flex items-center gap-2">
            <StepForward className="w-3.5 h-3.5 text-[#F28F29]" />
            <span>F7  Execute one step</span>
          </div>
          <div className="flex items-center gap-2">
            <BarChart3 className="w-3.5 h-3.5 text-[#8C45F2]" />
            <span>Activity  Inspect simulated processor work</span>
          </div>
        </div>
        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 space-y-0.5">
          <div>Created by Amirali Yazdani · Version 1.1</div>
          <div>Timing is simulated and is not a native CPU benchmark.</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-1.5 rounded-lg text-xs font-semibold bg-[#2E6EFF] text-white hover:bg-[#1f5ef0]"
        >
          Done
        </button>
      </div>
    </div>
  );
};
