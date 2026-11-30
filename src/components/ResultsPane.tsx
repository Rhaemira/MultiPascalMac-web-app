import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Gauge,
  Hammer,
  Info,
  Play,
  Terminal,
  Users,
} from 'lucide-react';
import {
  blockReasonDescription,
  formatMetricsReport,
  Metrics,
  PROCESS_STATE_TEXT,
  ProcessState,
  ProcessStatus,
  ProcessorActivityEvent,
  ProfileSample,
  RunOutcome,
} from '../core';

export type ResultsTab = 'output' | 'processes' | 'metrics' | 'activity' | 'diagnostics';

export const RESULTS_TABS: Array<{
  id: ResultsTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'output', label: 'Output', icon: Terminal },
  { id: 'processes', label: 'Processes', icon: Users },
  { id: 'metrics', label: 'Metrics', icon: Gauge },
  { id: 'activity', label: 'Activity', icon: BarChart3 },
  { id: 'diagnostics', label: 'Diagnostics', icon: AlertTriangle },
];

interface ResultsPaneProps {
  selectedTab: ResultsTab;
  onSelectTab: (tab: ResultsTab) => void;
  output: string;
  diagnostics: string;
  processes: ProcessStatus[];
  metrics: Metrics;
  processorLoad: number[];
  profile: ProfileSample[];
  processorActivity: ProcessorActivityEvent[];
  activityTraceTruncated: boolean;
  lastOutcome: RunOutcome | null;
  usedProcessorCount: number;
  onCompile: () => void;
  onRun: () => void;
  onSaveLog: () => void;
}

export const ResultsPane: React.FC<ResultsPaneProps> = ({
  selectedTab,
  onSelectTab,
  output,
  diagnostics,
  processes,
  metrics,
  processorLoad,
  profile,
  processorActivity,
  activityTraceTruncated,
  lastOutcome,
  usedProcessorCount,
  onCompile,
  onRun,
  onSaveLog,
}) => {
  return (
    <div className="flex flex-col h-full min-h-0 bg-white dark:bg-neutral-950">
      <div
        role="tablist"
        aria-label="Execution results"
        className="flex items-center gap-1.5 px-2.5 py-2 bg-black/[0.035] dark:bg-white/[0.04] border-b border-black/10 dark:border-white/10 shrink-0 overflow-x-auto"
      >
        {RESULTS_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = selectedTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                active
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 shadow-xs border border-black/10 dark:border-white/10'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.id === 'diagnostics' && diagnostics.length > 0 && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#EB3B4D]" />
              )}
            </button>
          );
        })}

        <div className="flex-1 min-w-2" />

        {output.length > 0 && (
          <button
            type="button"
            onClick={onSaveLog}
            className="shrink-0 inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white rounded-md hover:bg-black/5 dark:hover:bg-white/5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save Log</span>
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        {selectedTab === 'output' && (
          <OutputView text={output} onCompile={onCompile} onRun={onRun} />
        )}
        {selectedTab === 'processes' && <ProcessTableView processes={processes} />}
        {selectedTab === 'metrics' && (
          <MetricsView
            metrics={metrics}
            lastOutcome={lastOutcome}
            usedProcessorCount={usedProcessorCount}
          />
        )}
        {selectedTab === 'activity' && (
          <ActivityView
            processorLoad={processorLoad}
            processorActivity={processorActivity}
            profile={profile}
            activityTraceTruncated={activityTraceTruncated}
          />
        )}
        {selectedTab === 'diagnostics' && <DiagnosticsView text={diagnostics} />}
      </div>
    </div>
  );
};

const OutputView: React.FC<{
  text: string;
  onCompile: () => void;
  onRun: () => void;
}> = ({ text, onCompile, onRun }) => {
  if (text.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-6 text-center gap-3">
        <div className="w-[70px] h-[70px] rounded-[20px] bg-[#2E6EFF]/10 flex items-center justify-center text-[#2E6EFF]">
          <Terminal className="w-8 h-8" />
        </div>
        <h3 className="text-base font-semibold">Your program output appears here</h3>
        <p className="text-sm text-neutral-500 dark:text-neutral-400 max-w-lg leading-relaxed">
          Compile to check your source, then run to see WRITE and WRITELN results.
          <br />
          If the program asks for input, Multi-Pascal will open the input panel for you.
        </p>
        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCompile}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#2E6EFF]/30 text-[#2E6EFF] bg-[#2E6EFF]/5 hover:bg-[#2E6EFF]/10"
          >
            <Hammer className="w-3.5 h-3.5" />
            <span>Compile</span>
          </button>
          <button
            type="button"
            onClick={onRun}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#21B894] text-white hover:bg-[#1ca685] shadow-xs"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run program</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <pre className="p-4 m-0 font-mono text-[13px] leading-relaxed whitespace-pre-wrap select-text text-neutral-900 dark:text-neutral-100">
      {text}
    </pre>
  );
};

const DiagnosticsView: React.FC<{ text: string }> = ({ text }) => {
  if (text.length === 0) {
    return (
      <EmptyState
        title="All clear"
        message="Compiler and runtime diagnostics will appear here."
        icon={<CheckCircle2 className="w-8 h-8 text-[#21B894]" />}
      />
    );
  }

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center gap-2 text-[#EB3B4D] font-semibold text-sm">
        <AlertTriangle className="w-4 h-4" />
        <span>Diagnostic</span>
      </div>
      <pre className="p-3.5 rounded-xl bg-[#EB3B4D]/8 border border-[#EB3B4D]/20 font-mono text-[13px] whitespace-pre-wrap select-text text-neutral-900 dark:text-neutral-100">
        {text}
      </pre>
    </div>
  );
};

const STATE_BADGE_CLASSES: Record<ProcessState, string> = {
  [ProcessState.ready]: 'text-[#2E6EFF] bg-[#2E6EFF]/12',
  [ProcessState.running]: 'text-[#21B894] bg-[#21B894]/12',
  [ProcessState.preempted]: 'text-[#F28F29] bg-[#F28F29]/12',
  [ProcessState.blocked]: 'text-[#8C45F2] bg-[#8C45F2]/12',
  [ProcessState.terminated]: 'text-neutral-500 bg-neutral-500/12',
};

const ProcessTableView: React.FC<{ processes: ProcessStatus[] }> = ({ processes }) => {
  if (processes.length === 0) {
    return (
      <EmptyState
        title="No processes"
        message="Run or step a program to inspect the simulated process tree."
        icon={<Users className="w-8 h-8 text-neutral-400" />}
      />
    );
  }

  return (
    <div className="p-2.5 overflow-x-auto">
      <table className="w-full min-w-[520px] text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-black/10 dark:border-white/10 text-[11px] uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
            <th className="py-2 px-2.5 font-semibold w-16">ID</th>
            <th className="py-2 px-2.5 font-semibold">Procedure</th>
            <th className="py-2 px-2.5 font-semibold w-16">Line</th>
            <th className="py-2 px-2.5 font-semibold w-28">State</th>
            <th className="py-2 px-2.5 font-semibold w-24">Processor</th>
            <th className="py-2 px-2.5 font-semibold">Waiting</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-black/5 dark:divide-white/5">
          {processes.map((proc) => (
            <tr key={proc.id} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
              <td className="py-1.5 px-2.5 font-mono">P{proc.id}</td>
              <td className="py-1.5 px-2.5 font-mono">{proc.routineName}</td>
              <td className="py-1.5 px-2.5 font-mono tabular-nums">{proc.lineNumber}</td>
              <td className="py-1.5 px-2.5">
                <span
                  className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    STATE_BADGE_CLASSES[proc.state]
                  }`}
                >
                  {PROCESS_STATE_TEXT[proc.state]}
                </span>
              </td>
              <td className="py-1.5 px-2.5 font-mono tabular-nums">P{proc.processor}</td>
              <td className="py-1.5 px-2.5 text-neutral-500 dark:text-neutral-400 truncate max-w-xs">
                {blockReasonDescription(proc.blockReason)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const MetricsView: React.FC<{
  metrics: Metrics;
  lastOutcome: RunOutcome | null;
  usedProcessorCount: number;
}> = ({ metrics, lastOutcome, usedProcessorCount }) => {
  const speedup =
    metrics.parallelTime > 0 && metrics.sequentialTime > 0
      ? (metrics.sequentialTime / metrics.parallelTime).toFixed(2) + '×'
      : '—';

  const runStateLabel =
    lastOutcome?.tag === 'completed'
      ? 'Completed'
      : lastOutcome === null
        ? 'Not run'
        : 'See diagnostics';

  return (
    <div className="p-4 space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricCard
          title="Speedup"
          value={speedup}
          caption="Sequential ÷ parallel"
          icon={<Gauge className="w-4 h-4" />}
          accent="#2E6EFF"
        />
        <MetricCard
          title="Simulated parallel time"
          value={String(metrics.parallelTime)}
          caption="Busiest virtual processor"
          icon={<Clock className="w-4 h-4" />}
          accent="#21B894"
        />
        <MetricCard
          title="Sequential time"
          value={String(metrics.sequentialTime)}
          caption="Estimated serial work"
          icon={<ArrowLeftRight className="w-4 h-4" />}
          accent="#8C45F2"
        />
        <MetricCard
          title="Processors"
          value={String(usedProcessorCount)}
          caption="Actually used"
          icon={<Cpu className="w-4 h-4" />}
          accent="#F28F29"
        />
      </div>

      <div className="flex flex-col md:flex-row gap-3">
        <div className="flex-1 p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-1.5">
          <div className="text-sm font-semibold">Performance summary</div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            Deterministic simulator · virtual processor timing, not native CPU benchmarking
          </div>
          <pre className="pt-1 m-0 font-mono text-xs whitespace-pre-wrap select-text text-neutral-800 dark:text-neutral-200">
            {formatMetricsReport(metrics, usedProcessorCount)}
          </pre>
        </div>

        <div className="md:w-52 shrink-0 p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-2 text-xs">
          <div className="text-sm font-semibold">Run state</div>
          <div
            className={`flex items-center gap-1.5 font-medium ${
              lastOutcome?.tag === 'completed'
                ? 'text-[#21B894]'
                : 'text-neutral-500 dark:text-neutral-400'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{runStateLabel}</span>
          </div>
          <div>Statements: {metrics.executedStatements}</div>
          <div>Context switches: {metrics.switches}</div>
        </div>
      </div>
    </div>
  );
};

const MetricCard: React.FC<{
  title: string;
  value: string;
  caption: string;
  icon: React.ReactNode;
  accent: string;
}> = ({ title, value, caption, icon, accent }) => (
  <div
    className="p-3.5 rounded-2xl bg-white dark:bg-neutral-900 border space-y-1.5"
    style={{ borderColor: `${accent}33` }}
  >
    <div className="flex items-center justify-between gap-2">
      <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{title}</div>
      <span
        className="w-7 h-7 rounded-full flex items-center justify-center shrink-0"
        style={{ backgroundColor: `${accent}1F`, color: accent }}
      >
        {icon}
      </span>
    </div>
    <div className="text-2xl font-bold tracking-tight tabular-nums">{value}</div>
    <div className="text-[11px] text-neutral-400 dark:text-neutral-500">{caption}</div>
  </div>
);

const ActivityView: React.FC<{
  processorLoad: number[];
  processorActivity: ProcessorActivityEvent[];
  profile: ProfileSample[];
  activityTraceTruncated: boolean;
}> = ({ processorLoad, processorActivity, profile, activityTraceTruncated }) => {
  if (processorLoad.length === 0 && processorActivity.length === 0) {
    return (
      <EmptyState
        title="No activity"
        message="Processor activity appears after a run."
        icon={<BarChart3 className="w-8 h-8 text-neutral-400" />}
      />
    );
  }

  const processorCount = Math.max(processorLoad.length, 1);
  let timelineEnd = 1;
  const activeProcessors = new Set<number>();
  let instructionCount = 0;
  const work = new Array<number>(processorCount).fill(0);

  for (const ev of processorActivity) {
    if (ev.endTime > timelineEnd) timelineEnd = ev.endTime;
    if (ev.kind === 'instruction') {
      activeProcessors.add(ev.processor);
      instructionCount += 1;
    }
    if (ev.processor >= 0 && ev.processor < work.length) {
      if (ev.endTime > work[ev.processor]) work[ev.processor] = ev.endTime;
    }
  }
  const maxWork = Math.max(1, ...work);

  return (
    <div className="p-4 space-y-4">
      <h3 className="text-sm font-semibold">Processor activity</h3>

      <div className="grid grid-cols-3 gap-2.5">
        <ActivityMetric title="Processors active" value={String(activeProcessors.size)} detail={`of ${processorCount}`} />
        <ActivityMetric title="Instruction events" value={String(instructionCount)} detail="recorded" />
        <ActivityMetric title="Local timeline" value={String(timelineEnd)} detail="simulated units" />
      </div>

      <div className="p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-2.5">
        <div>
          <div className="text-sm font-semibold">Relative processor workload</div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">
            Accumulated simulated cost · busiest processor = 100%
          </div>
        </div>
        <div className="space-y-2">
          {processorLoad.map((load, index) => {
            const pct = Math.round((work[index] / maxWork) * 100);
            return (
              <div key={index} className="flex items-center gap-2.5">
                <span className="w-8 font-mono text-xs font-semibold">P{index}</span>
                <div className="flex-1 h-2.5 rounded-full bg-black/5 dark:bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2E6EFF] to-[#8C45F2]"
                    style={{ width: `${(work[index] / maxWork) * 100}%` }}
                  />
                </div>
                <div className="w-16 text-right leading-tight">
                  <div className="font-mono text-xs font-semibold tabular-nums">{pct}%</div>
                  <div className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                    {load} ops
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">Processor timeline</div>
            <div className="text-xs text-neutral-500 dark:text-neutral-400">
              Each lane shows the operations actually scheduled on that processor.
            </div>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#2E6EFF]" />
              Process work (color by ID)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#F28F29]" />
              Switch overhead
            </span>
          </div>
        </div>

        {processorActivity.length === 0 ? (
          <div className="py-4 text-xs text-neutral-500">No trace events were recorded for this run.</div>
        ) : (
          <ProcessorTimelineCanvas
            events={processorActivity}
            processorCount={processorCount}
            maxTime={timelineEnd}
          />
        )}

        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
          The horizontal scale is processor-local simulated cost time. These are not host CPU measurements, and this visual is MPWin-inspired rather than a pixel-for-pixel reproduction of the original Windows graph.
        </p>
      </div>

      {activityTraceTruncated && (
        <div className="flex items-center gap-2 p-2.5 rounded-xl bg-amber-500/10 text-xs text-neutral-600 dark:text-neutral-300">
          <Info className="w-4 h-4 shrink-0" />
          <span>
            The timeline reached its 50,000-event safety cap. The shown trace covers the beginning of execution.
          </span>
        </div>
      )}

      {processorActivity.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-2">
          <div className="text-sm font-semibold">Recent activity events</div>
          <div className="space-y-1.5 max-h-64 overflow-auto">
            {processorActivity
              .slice(-60)
              .reverse()
              .map((event) => (
                <div key={event.id} className="flex items-center gap-2 py-0.5 text-xs">
                  <span
                    className={`w-1 h-7 rounded-sm shrink-0 ${
                      event.kind === 'contextSwitch' ? 'bg-[#F28F29]' : 'bg-[#2E6EFF]'
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-mono font-medium truncate">
                      P{event.processor} · Process {event.processID} · {event.label}
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      {event.line > 0 ? `Source line ${event.line}` : 'Scheduler overhead'}
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0 tabular-nums">
                    {event.startTime} → {event.endTime}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {profile.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-black/[0.035] dark:bg-white/[0.04] space-y-2">
          <div className="text-sm font-semibold">Profile samples</div>
          <div className="space-y-1 max-h-48 overflow-auto font-mono text-xs text-neutral-500 dark:text-neutral-400">
            {profile.slice(-100).map((sample, idx) => (
              <div key={idx} className="flex items-center gap-4">
                <span>t={sample.time}</span>
                <span>process {sample.processID}</span>
                <span>P{sample.processor}</span>
                <span>line {sample.line}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

const ActivityMetric: React.FC<{ title: string; value: string; detail: string }> = ({
  title,
  value,
  detail,
}) => (
  <div className="p-2.5 sm:p-3 rounded-xl bg-black/[0.035] dark:bg-white/[0.04] border border-black/10 dark:border-white/10 space-y-0.5 sm:space-y-1 min-w-0">
    <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400 truncate">
      {title}
    </div>
    <div className="text-lg sm:text-xl font-semibold tabular-nums">{value}</div>
    <div className="text-[10px] sm:text-[11px] text-neutral-500 dark:text-neutral-400 truncate">{detail}</div>
  </div>
);

const TIMELINE_PALETTE = ['#2E6EFF', '#8C45F2', '#21B894', '#D14D8A', '#33A6D1', '#A68C33'];

const ProcessorTimelineCanvas: React.FC<{
  events: ProcessorActivityEvent[];
  processorCount: number;
  maxTime: number;
}> = ({ events, processorCount, maxTime }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(640);
  const height = Math.max(processorCount, 1) * 36 + 42;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth) || 640);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const labelColor = isDark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.55)';
    const gridColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
    const laneBg = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';

    const labelWidth = 42;
    const topPadding = 24;
    const laneHeight = 36;
    const plotWidth = Math.max(1, width - labelWidth - 8);
    const effectiveMax = Math.max(maxTime, 1);
    const scale = plotWidth / effectiveMax;
    const laneBottom = topPadding + Math.max(processorCount, 1) * laneHeight;

    ctx.font = '9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let tick = 0; tick <= 4; tick++) {
      const value = Math.round((maxTime * tick) / 4);
      const x = labelWidth + value * scale;
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, topPadding - 3);
      ctx.lineTo(x, laneBottom);
      ctx.stroke();

      ctx.fillStyle = labelColor;
      ctx.fillText(String(value), x, 10);
    }

    const byProc = new Map<number, ProcessorActivityEvent[]>();
    for (const ev of events) {
      const list = byProc.get(ev.processor) ?? [];
      list.push(ev);
      byProc.set(ev.processor, list);
    }

    for (let p = 0; p < Math.max(processorCount, 1); p++) {
      const laneY = topPadding + p * laneHeight;
      ctx.fillStyle = labelColor;
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`P${p}`, 19, laneY + 14);

      ctx.fillStyle = laneBg;
      ctx.beginPath();
      ctx.roundRect(labelWidth, laneY + 3, plotWidth, 22, 4);
      ctx.fill();

      for (const ev of byProc.get(p) ?? []) {
        const x = labelWidth + Math.max(0, ev.startTime) * scale;
        const duration = Math.max(0, ev.endTime - ev.startTime);
        const evWidth = duration === 0 ? 2 : Math.max(2, duration * scale);
        const avail = Math.max(0, labelWidth + plotWidth - x);
        if (avail <= 0) continue;
        const drawW = Math.min(evWidth, avail);

        const color =
          ev.kind === 'contextSwitch'
            ? '#F28F29'
            : TIMELINE_PALETTE[Math.max(0, ev.processID) % TIMELINE_PALETTE.length];

        ctx.fillStyle = color;
        ctx.globalAlpha = 0.88;
        ctx.beginPath();
        ctx.roundRect(x, laneY + 5, drawW, 18, 3);
        ctx.fill();
        ctx.globalAlpha = 1;

        if (drawW > 52 && ev.kind === 'instruction') {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '500 8px ui-monospace, monospace';
          ctx.textAlign = 'center';
          const text = ev.line > 0 ? `P${ev.processID} L${ev.line} ${ev.label}` : ev.label;
          ctx.fillText(text, x + drawW / 2, laneY + 14, drawW - 6);
        }
      }
    }
  }, [events, processorCount, maxTime, width, height]);

  return (
    <div ref={containerRef} className="w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        data-testid="processor-timeline-canvas"
        aria-label="Processor timeline"
        style={{ width, height }}
        className="block"
      />
    </div>
  );
};

const EmptyState: React.FC<{ title: string; message: string; icon: React.ReactNode }> = ({
  title,
  message,
  icon,
}) => (
  <div className="flex flex-col items-center justify-center h-full p-8 text-center gap-2">
    {icon}
    <div className="text-sm font-semibold">{title}</div>
    <div className="text-xs text-neutral-500 dark:text-neutral-400 max-w-xs">{message}</div>
  </div>
);
