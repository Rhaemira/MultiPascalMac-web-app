import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  FilePlus2,
  FileText,
  FolderOpen,
  Hammer,
  Info,
  Keyboard,
  Play,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Square,
  StepForward,
  X,
  ArrowUpDown,
  ArrowLeftRight,
  LayoutGrid,
  CircleDot,
  CheckCircle2,
  CircleDashed,
  FastForward,
} from 'lucide-react';
import {
  CompiledProgram,
  createDefaultProgramOptions,
  createMetrics,
  formatDiagnosticWithSource,
  formatMetricsReport,
  isFailureOutcome,
  Loader,
  Machine,
  Metrics,
  outcomeDiagnosticText,
  outcomeStatusText,
  Parser,
  ProcessStatus,
  ProcessorActivityEvent,
  ProfileSample,
  ProgramOptions,
  RunOutcome,
  SchedulingPolicy,
  SimulationCancellation,
  TimingModel,
  topologyProcessorCount,
} from './core';
import { SAMPLES, SampleProgram, STARTER_SOURCE } from './samples';
import { PascalCodeEditor } from './components/PascalCodeEditor';
import { ResultsPane, ResultsTab } from './components/ResultsPane';
import { AboutModal, InputModal, ParametersModal } from './components/Modals';

function sampleIcon(icon: SampleProgram['icon']) {
  switch (icon) {
    case 'sparkles':
      return <Sparkles className="w-3.5 h-3.5 text-[#2E6EFF]" />;
    case 'grid':
      return <LayoutGrid className="w-3.5 h-3.5 text-[#8C45F2]" />;
    case 'sort':
      return <ArrowUpDown className="w-3.5 h-3.5 text-[#21B894]" />;
    case 'cpu':
      return <Cpu className="w-3.5 h-3.5 text-[#F28F29]" />;
    case 'channels':
      return <ArrowLeftRight className="w-3.5 h-3.5 text-[#2E6EFF]" />;
    case 'keyboard':
      return <Keyboard className="w-3.5 h-3.5 text-[#8C45F2]" />;
  }
}

export function App() {
  const [source, setSource] = useState<string>(STARTER_SOURCE);
  const [isDirty, setIsDirty] = useState<boolean>(false);
  const [documentName, setDocumentName] = useState<string>('Untitled');
  const [compiledProgram, setCompiledProgram] = useState<CompiledProgram | null>(null);

  const machineRef = useRef<Machine | null>(null);
  const cancellationRef = useRef<SimulationCancellation | null>(null);
  const operationIdRef = useRef<number>(0);

  const [hasMachine, setHasMachine] = useState<boolean>(false);
  const [output, setOutput] = useState<string>('');
  const [diagnostics, setDiagnostics] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('Ready');
  const [metrics, setMetrics] = useState<Metrics>(createMetrics);
  const [processes, setProcesses] = useState<ProcessStatus[]>([]);
  const [processorLoad, setProcessorLoad] = useState<number[]>([]);
  const [profile, setProfile] = useState<ProfileSample[]>([]);
  const [processorActivity, setProcessorActivity] = useState<ProcessorActivityEvent[]>([]);
  const [activityTraceTruncated, setActivityTraceTruncated] = useState<boolean>(false);
  const [lastOutcome, setLastOutcome] = useState<RunOutcome | null>(null);
  const [stoppedAtLine, setStoppedAtLine] = useState<number | null>(null);
  const [isRunning, setIsRunning] = useState<boolean>(false);

  const [selectedTab, setSelectedTab] = useState<ResultsTab>('output');
  const [breakpointText, setBreakpointText] = useState<string>('');
  const [breakpoints, setBreakpoints] = useState<Set<number>>(new Set());

  const [showingParameters, setShowingParameters] = useState<boolean>(false);
  const [showingAbout, setShowingAbout] = useState<boolean>(false);
  const [showingInput, setShowingInput] = useState<boolean>(false);
  const [inputText, setInputText] = useState<string>('');
  const [inputSourceName, setInputSourceName] = useState<string | null>(null);
  const [options, setOptions] = useState<ProgramOptions>(createDefaultProgramOptions);

  const [openMenu, setOpenMenu] = useState<'file' | 'samples' | null>(null);
  const [menuAlignRight, setMenuAlignRight] = useState<boolean>(true);
  const [mobileSection, setMobileSection] = useState<'source' | 'results' | 'inspector'>('source');
  const [topHeightRatio, setTopHeightRatio] = useState<number>(0.62);
  const [inspectorWidth, setInspectorWidth] = useState<number>(328);

  const sourceFileInputRef = useRef<HTMLInputElement | null>(null);
  const inputFileInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const sourceLineCount = useMemo(
    () => Math.max(1, source.split('\n').length),
    [source]
  );

  const executableLineCount = compiledProgram?.executableLines.size ?? 0;

  const architectureText = useMemo(() => {
    if (!compiledProgram) return 'No architecture';
    const count = topologyProcessorCount(
      compiledProgram.architecture.topology,
      compiledProgram.architecture.parameter
    );
    return `${compiledProgram.architecture.topology}(${compiledProgram.architecture.parameter}) · ${count} processors`;
  }, [compiledProgram]);

  const usedProcessorCount = useMemo(() => {
    if (processes.length === 0) return 0;
    return new Set(processes.map((p) => p.processor)).size;
  }, [processes]);

  const shouldShowQuickStart =
    lastOutcome === null && output.length === 0 && diagnostics.length === 0;

  const applyMachineSnapshot = useCallback((m: Machine, outcome: RunOutcome) => {
    machineRef.current = m;
    setHasMachine(true);
    setOutput(m.output);
    setMetrics({ ...m.metrics });
    setProcesses([...m.status]);
    setProcessorLoad([...m.processorLoad]);
    setProfile([...m.profile]);
    setProcessorActivity([...m.processorActivity]);
    setActivityTraceTruncated(m.activityTraceTruncated);
    setLastOutcome(outcome);
    setStoppedAtLine(outcome.tag === 'breakpoint' ? outcome.line : m.stoppedAtLine);
    setDiagnostics(outcomeDiagnosticText(outcome));
  }, []);

  const invalidateExecution = useCallback((clearMachine: boolean) => {
    operationIdRef.current += 1;
    cancellationRef.current?.cancel();
    cancellationRef.current = null;
    setIsRunning(false);
    setOutput('');
    setDiagnostics('');
    setMetrics(createMetrics());
    setProcesses([]);
    setProcessorLoad([]);
    setProfile([]);
    setProcessorActivity([]);
    setActivityTraceTruncated(false);
    setLastOutcome(null);
    setStoppedAtLine(null);
    if (clearMachine) {
      machineRef.current = null;
      setHasMachine(false);
    }
  }, []);

  const handleSourceChange = (next: string) => {
    setSource(next);
    setIsDirty(true);
  };

  const compile = useCallback((): CompiledProgram | null => {
    invalidateExecution(true);
    try {
      const parser = new Parser(source);
      const unit = parser.parseProgram();
      const program = Loader.load(unit);
      setCompiledProgram(program);
      setBreakpoints((prev) => {
        const filtered = new Set<number>();
        for (const line of prev) {
          if (program.executableLines.has(line)) filtered.add(line);
        }
        return filtered;
      });
      setDiagnostics('');
      setStatusMessage(`Compiled · ${program.executableLines.size} executable lines`);
      setIsDirty(false);
      setSelectedTab('output');
      return program;
    } catch (err) {
      setCompiledProgram(null);
      setDiagnostics(formatDiagnosticWithSource(err, source));
      setStatusMessage('Compilation failed');
      setSelectedTab('diagnostics');
      setMobileSection('results');
      return null;
    }
  }, [invalidateExecution, source]);

  const startRun = useCallback(
    (
      program: CompiledProgram,
      existingMachine: Machine | null,
      action: 'run' | 'step',
      overrideOptions?: ProgramOptions
    ) => {
      const opId = ++operationIdRef.current;
      setIsRunning(true);
      if (action === 'run') {
        setStatusMessage(existingMachine === null ? 'Running…' : 'Continuing…');
        setSelectedTab('output');
        setDiagnostics('');
      } else {
        setStatusMessage('Stepping…');
      }

      const activeOptions = overrideOptions ?? options;
      const token =
        existingMachine === null ? new SimulationCancellation() : cancellationRef.current;
      if (existingMachine === null) {
        cancellationRef.current = token;
      }

      const current = existingMachine ?? new Machine(program, activeOptions, token);
      current.breakpoints = new Set(breakpoints);
      if (action === 'run') current.collectProfile = true;
      if (existingMachine === null) current.start();
      machineRef.current = current;
      setHasMachine(true);

      const finishRun = (outcome: RunOutcome) => {
        if (operationIdRef.current !== opId) return;
        applyMachineSnapshot(current, outcome);
        setIsRunning(false);
        setStatusMessage(outcomeStatusText(outcome));
        if (action === 'run') {
          if (outcome.tag === 'deadlock') setSelectedTab('processes');
          else if (outcome.tag === 'runtimeError' || outcome.tag === 'timeLimitExceeded') {
            setSelectedTab('diagnostics');
          }
          setMobileSection('results');
        }
      };

      if (action === 'step') {
        setTimeout(() => {
          if (operationIdRef.current !== opId) return;
          const outcome = current.step(1);
          finishRun(outcome);
        }, 0);
        return;
      }

      // Run in responsive chunks so Stop/Esc remains interactive for infinite loops.
      const pump = () => {
        if (operationIdRef.current !== opId) return;
        const outcome = current.runSliceChunk(1500);
        if (outcome !== null) {
          finishRun(outcome);
        } else {
          setOutput(current.output);
          setMetrics({ ...current.metrics });
          setTimeout(pump, 0);
        }
      };
      setTimeout(pump, 0);
    },
    [applyMachineSnapshot, breakpoints, options]
  );

  const run = useCallback(() => {
    if (isRunning) return;
    let prog = compiledProgram;
    if (!prog || isDirty) {
      prog = compile();
      if (!prog) return;
    }
    if (prog.requiresInput && options.input === null) {
      setInputText('');
      setInputSourceName(null);
      setShowingInput(true);
      setStatusMessage('Waiting for input');
      setSelectedTab('output');
      return;
    }
    startRun(prog, null, 'run');
  }, [compile, compiledProgram, isDirty, isRunning, options.input, startRun]);

  const runWithInput = useCallback(() => {
    if (isRunning || !compiledProgram) return;
    const nextOptions: ProgramOptions = { ...options, input: inputText };
    setOptions(nextOptions);
    setInputSourceName('Console input');
    setShowingInput(false);
    startRun(compiledProgram, null, 'run', nextOptions);
  }, [compiledProgram, inputText, isRunning, options, startRun]);

  const continueRun = useCallback(() => {
    if (isRunning) return;
    if (lastOutcome?.tag === 'cancelled') {
      run();
      return;
    }
    const m = machineRef.current;
    if (m) {
      startRun(m.program, m, 'run');
    } else {
      run();
    }
  }, [isRunning, lastOutcome, run, startRun]);

  const step = useCallback(() => {
    if (isRunning) return;
    let prog = compiledProgram;
    if (!prog || isDirty) {
      prog = compile();
      if (!prog) return;
    }
    let m = machineRef.current;
    if (lastOutcome?.tag === 'cancelled') m = null;
    if (!m) {
      const token = new SimulationCancellation();
      cancellationRef.current = token;
      m = new Machine(prog, options, token);
      m.start();
      machineRef.current = m;
      setHasMachine(true);
    }
    startRun(prog, m, 'step');
  }, [compile, compiledProgram, isDirty, isRunning, lastOutcome, options, startRun]);

  const stop = useCallback(() => {
    if (!isRunning) return;
    cancellationRef.current?.cancel();
    setStatusMessage('Stopping…');
  }, [isRunning]);

  const reset = useCallback(() => {
    invalidateExecution(true);
    setStatusMessage(compiledProgram === null ? 'Ready' : 'Program reset');
    setSelectedTab('output');
  }, [compiledProgram, invalidateExecution]);

  const addBreakpoint = useCallback(() => {
    const line = Number.parseInt(breakpointText.trim(), 10);
    if (!Number.isFinite(line) || line <= 0) return;
    if (!compiledProgram?.executableLines.has(line)) {
      setDiagnostics(`Line ${line} is not an executable line in the current program.`);
      setSelectedTab('diagnostics');
      return;
    }
    setBreakpoints((prev) => {
      const next = new Set(prev);
      next.add(line);
      if (machineRef.current && !isRunning) {
        machineRef.current.breakpoints = next;
      }
      return next;
    });
    setBreakpointText('');
    setStatusMessage(`Breakpoint added · line ${line}`);
  }, [breakpointText, compiledProgram, isRunning]);

  const toggleBreakpointOnLine = useCallback(
    (line: number) => {
      if (isRunning) return;
      if (breakpoints.has(line)) {
        setBreakpoints((prev) => {
          const next = new Set(prev);
          next.delete(line);
          if (machineRef.current) machineRef.current.breakpoints = next;
          return next;
        });
        return;
      }
      if (compiledProgram && !compiledProgram.executableLines.has(line)) {
        setDiagnostics(`Line ${line} is not an executable line in the current program.`);
        setSelectedTab('diagnostics');
        return;
      }
      setBreakpoints((prev) => {
        const next = new Set(prev);
        next.add(line);
        if (machineRef.current) machineRef.current.breakpoints = next;
        return next;
      });
      setStatusMessage(`Breakpoint added · line ${line}`);
    },
    [breakpoints, compiledProgram, isRunning]
  );

  const removeBreakpoint = (line: number) => {
    setBreakpoints((prev) => {
      const next = new Set(prev);
      next.delete(line);
      if (machineRef.current && !isRunning) {
        machineRef.current.breakpoints = next;
      }
      return next;
    });
  };

  const clearBreakpoints = () => {
    const next = new Set<number>();
    setBreakpoints(next);
    if (machineRef.current && !isRunning) {
      machineRef.current.breakpoints = next;
    }
    setStatusMessage('Breakpoints cleared');
  };

  const newFile = () => {
    setSource(STARTER_SOURCE);
    setIsDirty(false);
    setDocumentName('Untitled');
    setInputText('');
    setInputSourceName(null);
    setOptions((prev) => ({ ...prev, input: null }));
    setCompiledProgram(null);
    invalidateExecution(true);
    setStatusMessage('New document');
    setSelectedTab('output');
    setMobileSection('source');
    setOpenMenu(null);
  };

  const openSample = (sample: SampleProgram) => {
    setSource(sample.source);
    setIsDirty(false);
    setDocumentName(sample.name);
    setCompiledProgram(null);
    setInputSourceName(null);
    setInputText(sample.input ?? '');
    setOptions((prev) => ({ ...prev, input: sample.input }));
    invalidateExecution(true);
    setStatusMessage(`Loaded sample · ${sample.name}`);
    setSelectedTab('output');
    setMobileSection('source');
    setOpenMenu(null);
  };

  const handleLoadSourceFile = async (file: File) => {
    try {
      const text = await file.text();
      setSource(text);
      setIsDirty(false);
      setDocumentName(file.name);
      setCompiledProgram(null);
      invalidateExecution(true);
      setStatusMessage(`Opened · ${file.name}`);
    } catch (err) {
      setDiagnostics(err instanceof Error ? err.message : String(err));
      setSelectedTab('diagnostics');
      setStatusMessage('Could not open file');
    }
  };

  const downloadTextFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const saveSource = () => {
    const base =
      documentName === 'Untitled'
        ? 'Untitled'
        : documentName.replace(/\.[^/.]+$/, '');
    const filename = `${base}.mpf`;
    downloadTextFile(filename, source);
    setDocumentName(filename);
    setIsDirty(false);
    setStatusMessage(`Saved · ${filename}`);
    setOpenMenu(null);
  };

  const handleLoadInputFile = async (file: File) => {
    try {
      const text = await file.text();
      setInputText(text);
      setOptions((prev) => ({ ...prev, input: text }));
      setInputSourceName(file.name);
      setStatusMessage(`Input loaded · ${file.name}`);
    } catch (err) {
      setDiagnostics(err instanceof Error ? err.message : String(err));
      setSelectedTab('diagnostics');
    }
  };

  const clearInput = () => {
    setInputText('');
    setOptions((prev) => ({ ...prev, input: null }));
    setInputSourceName(null);
    setStatusMessage('Input source cleared');
  };

  const applySimulationSettings = (
    timeLimitText: string,
    policy: SchedulingPolicy,
    seedText: string,
    timing: TimingModel
  ) => {
    if (isRunning) return;
    const trimmed = timeLimitText.trim();
    const parsedLimit = Number.parseInt(trimmed, 10);
    const timeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null;
    let nextSeed = options.seed;
    try {
      const trimmedSeed = seedText.trim();
      if (trimmedSeed.length > 0) {
        const parsedSeed = BigInt(trimmedSeed);
        if (parsedSeed >= 0n) nextSeed = parsedSeed;
      }
    } catch {
      // ignore malformed seed
    }
    cancellationRef.current?.cancel();
    cancellationRef.current = null;
    machineRef.current = null;
    setHasMachine(false);
    setOptions((prev) => ({
      ...prev,
      timeLimit,
      policy,
      seed: nextSeed,
      timing,
    }));
    setStatusMessage('Parameters applied');
    setShowingParameters(false);
  };

  const saveLogFile = () => {
    const text = output + '\n\n' + formatMetricsReport(metrics, usedProcessorCount);
    downloadTextFile('MultiPascal-Log.txt', text);
    setStatusMessage('Log saved');
  };

  // Global keyboard shortcuts matching macOS app (Cmd/Ctrl+F9 Compile, F9 Run, F7 Step, Esc Stop)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F9' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (!isRunning) compile();
      } else if (e.key === 'F9' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        run();
      } else if (e.key === 'F7' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        step();
      } else if (e.key === 'Escape' && isRunning) {
        e.preventDefault();
        stop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compile, isRunning, run, step, stop]);

  // Close open dropdown menus on outside click
  useEffect(() => {
    if (!openMenu) return;
    const onClick = () => setOpenMenu(null);
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, [openMenu]);

  // Drag handlers for split panes
  const startVerticalDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = workspaceRef.current;
    if (!container) return;
    const onMove = (ev: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const ratio = (ev.clientY - rect.top) / Math.max(1, rect.height);
      setTopHeightRatio(Math.min(0.8, Math.max(0.25, ratio)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startHorizontalDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = inspectorWidth;
    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX;
      setInspectorWidth(Math.min(420, Math.max(250, startW + delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const isErrorState =
    isFailureOutcome(lastOutcome) ||
    (diagnostics.length > 0 && lastOutcome === null && statusMessage === 'Compilation failed');

  const statusColor = isRunning
    ? '#F28F29'
    : isErrorState
      ? '#EB3B4D'
      : '#21B894';

  return (
    <div className="flex flex-col h-dvh w-full overflow-hidden bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 select-none">
      {/* Hidden file inputs */}
      <input
        ref={sourceFileInputRef}
        type="file"
        accept=".mpf,.pas,.pascal,.txt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLoadSourceFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={inputFileInputRef}
        type="file"
        accept=".in,.dat,.txt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLoadInputFile(f);
          e.target.value = '';
        }}
      />

      {/* App Header */}
      <header className="relative z-30 shrink-0 bg-white/85 dark:bg-neutral-900/85 backdrop-blur-md border-b border-black/10 dark:border-white/10">
        <div className="flex items-center justify-between gap-2 sm:gap-3 px-3 pt-2.5 pb-2 sm:px-4 sm:pt-3 sm:pb-2.5">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-[10px] sm:rounded-[11px] bg-gradient-to-br from-[#2E6EFF] to-[#8C45F2] flex items-center justify-center text-white shadow-xs shrink-0">
              <Cpu className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-tight">Multi-Pascal</div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                {documentName || 'Untitled'}
                {isDirty ? ' · Unsaved' : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium text-neutral-600 dark:text-neutral-300 bg-black/[0.04] dark:bg-white/[0.06] border border-black/10 dark:border-white/10">
              <Cpu className="w-3.5 h-3.5" />
              <span>{architectureText}</span>
            </div>

            <div
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-medium"
              style={{ backgroundColor: `${statusColor}1F` }}
            >
              <span
                className="w-[7px] h-[7px] rounded-full shrink-0"
                style={{ backgroundColor: statusColor }}
              />
              <span className="truncate max-w-[130px] sm:max-w-[220px]">{statusMessage}</span>
            </div>
          </div>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 px-3 pb-2 sm:px-4 sm:pb-2.5">
          <button
            type="button"
            disabled={isRunning}
            onClick={compile}
            title="Check the source and build the simulator's executable representation (⌘F9 / Ctrl+F9)."
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#2E6EFF] text-white hover:bg-[#1f5ef0] disabled:opacity-45 shadow-xs"
          >
            <Hammer className="w-3.5 h-3.5" />
            <span>Compile</span>
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={run}
            title="Run the program from the beginning (F9)."
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#21B894] text-white hover:bg-[#1ca685] disabled:opacity-45 shadow-xs"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run</span>
          </button>

          <button
            type="button"
            disabled={!isRunning}
            onClick={stop}
            title="Request that the current simulation stop (Esc)."
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#EB3B4D]/35 text-[#EB3B4D] bg-[#EB3B4D]/8 hover:bg-[#EB3B4D]/15 disabled:opacity-40"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop</span>
          </button>

          <button
            type="button"
            disabled={isRunning || !hasMachine}
            onClick={continueRun}
            title="Continue the paused simulation, or restart after cancellation."
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#8C45F2]/35 text-[#8C45F2] bg-[#8C45F2]/8 hover:bg-[#8C45F2]/15 disabled:opacity-40"
          >
            <FastForward className="w-3.5 h-3.5" />
            <span>Continue</span>
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={step}
            title="Execute one simulation step (F7)."
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#F28F29]/35 text-[#F28F29] bg-[#F28F29]/8 hover:bg-[#F28F29]/15 disabled:opacity-40"
          >
            <StepForward className="w-3.5 h-3.5" />
            <span>Step</span>
          </button>

          <button
            type="button"
            disabled={isRunning}
            onClick={reset}
            title="Clear execution state and return to the Output view."
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-black/15 dark:border-white/15 text-neutral-700 dark:text-neutral-200 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <div className="flex-1 min-w-2" />

          {/* File menu */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setMenuAlignRight(rect.left + rect.width / 2 > window.innerWidth / 2);
                setOpenMenu((m) => (m === 'file' ? null : 'file'));
              }}
              aria-expanded={openMenu === 'file'}
              aria-haspopup="menu"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>File</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'file' && (
              <div
                className={`absolute ${menuAlignRight ? 'right-0' : 'left-0'} mt-1.5 w-44 rounded-xl bg-white dark:bg-neutral-900 border border-black/15 dark:border-white/15 shadow-xl py-1 z-40 text-xs`}
              >
                <button
                  type="button"
                  onClick={newFile}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>New Document</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    sourceFileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Open…</span>
                </button>
                <div className="my-1 border-t border-black/10 dark:border-white/10" />
                <button
                  type="button"
                  onClick={saveSource}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save (.mpf)</span>
                </button>
              </div>
            )}
          </div>

          {/* Samples menu */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setMenuAlignRight(rect.left + rect.width / 2 > window.innerWidth / 2);
                setOpenMenu((m) => (m === 'samples' ? null : 'samples'));
              }}
              aria-expanded={openMenu === 'samples'}
              aria-haspopup="menu"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-black/5 dark:hover:bg-white/5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#2E6EFF]" />
              <span>Samples</span>
              <ChevronDown className="w-3 h-3 opacity-60" />
            </button>
            {openMenu === 'samples' && (
              <div
                className={`absolute ${menuAlignRight ? 'right-0' : 'left-0'} mt-1.5 w-64 rounded-xl bg-white dark:bg-neutral-900 border border-black/15 dark:border-white/15 shadow-xl py-1 z-40 text-xs`}
              >
                {SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => openSample(sample)}
                    className="w-full flex items-start gap-2.5 px-3 py-2 text-left hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    <span className="mt-0.5 shrink-0">{sampleIcon(sample.icon)}</span>
                    <div className="min-w-0">
                      <div className="font-medium truncate">{sample.name}</div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {sample.subtitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (inputText.length === 0 && options.input !== null) {
                setInputText(options.input);
              }
              setShowingInput(true);
            }}
            title={inputSourceName === null ? 'Enter or load program input' : 'Edit current input'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-[#8C45F2]/30 text-[#8C45F2] bg-[#8C45F2]/8 hover:bg-[#8C45F2]/15"
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>Input</span>
          </button>

          <button
            type="button"
            onClick={() => setShowingParameters(true)}
            title="Simulation parameters"
            aria-label="Simulation parameters"
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-black/5 dark:hover:bg-white/5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setShowingAbout(true)}
            title="About Multi-Pascal"
            aria-label="About Multi-Pascal"
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Quick Start Banner */}
      {shouldShowQuickStart && (
        <div className="shrink-0 flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 sm:px-4 sm:py-2 bg-[#2E6EFF]/[0.055] border-b border-black/10 dark:border-white/10 text-[11px] sm:text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#2E6EFF]">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Quick start</span>
          </span>
          <span className="w-px h-3.5 bg-black/10 dark:bg-white/10" />
          <QuickStep number="1" title="Edit" />
          <ChevronRight className="w-3 h-3 text-neutral-400" />
          <QuickStep number="2" title="Compile" />
          <ChevronRight className="w-3 h-3 text-neutral-400" />
          <QuickStep number="3" title="Run" />
          <span className="hidden sm:inline text-neutral-500 dark:text-neutral-400">
            · Explore Output, Processes and Activity below
          </span>
        </div>
      )}

      {/* Mobile Workspace Section Switcher (< md) */}
      <div
        role="tablist"
        aria-label="Workspace view"
        className="md:hidden shrink-0 grid grid-cols-3 gap-1 px-3 py-1.5 bg-black/[0.03] dark:bg-white/[0.03] border-b border-black/10 dark:border-white/10"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileSection === 'source'}
          onClick={() => setMobileSection('source')}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            mobileSection === 'source'
              ? 'bg-white dark:bg-neutral-800 text-[#2E6EFF] shadow-xs border border-black/10 dark:border-white/10'
              : 'text-neutral-600 dark:text-neutral-400'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Source</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileSection === 'results'}
          onClick={() => setMobileSection('results')}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            mobileSection === 'results'
              ? 'bg-white dark:bg-neutral-800 text-[#21B894] shadow-xs border border-black/10 dark:border-white/10'
              : 'text-neutral-600 dark:text-neutral-400'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Results</span>
          {diagnostics.length > 0 ? (
            <span className="w-1.5 h-1.5 rounded-full bg-[#EB3B4D]" />
          ) : output.length > 0 ? (
            <span className="w-1.5 h-1.5 rounded-full bg-[#21B894]" />
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileSection === 'inspector'}
          onClick={() => setMobileSection('inspector')}
          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            mobileSection === 'inspector'
              ? 'bg-white dark:bg-neutral-800 text-[#8C45F2] shadow-xs border border-black/10 dark:border-white/10'
              : 'text-neutral-600 dark:text-neutral-400'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Inspector</span>
        </button>
      </div>

      {/* Main Split Workspace (Desktop split / Mobile tabbed) */}
      <div ref={workspaceRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Top half: Source + Inspector */}
        <div
          style={
            {
              '--top-ratio': `${topHeightRatio * 100}%`,
              '--insp-w': `${inspectorWidth}px`,
            } as React.CSSProperties
          }
          className={`${
            mobileSection === 'results' ? 'hidden md:flex' : 'flex flex-1 md:flex-none'
          } min-h-0 overflow-hidden md:h-[var(--top-ratio)]`}
        >
          {/* Source Pane */}
          <div
            className={`${
              mobileSection === 'source' ? 'flex' : 'hidden md:flex'
            } flex-1 min-w-0 flex-col bg-white dark:bg-neutral-950`}
          >
            <div className="flex items-center justify-between px-3.5 py-2 bg-black/[0.035] dark:bg-white/[0.04] border-b border-black/10 dark:border-white/10 shrink-0">
              <div className="flex items-center gap-1.5">
                <Code2 className="w-4 h-4 text-[#2E6EFF]" />
                <span className="text-xs font-semibold">Source</span>
              </div>
              <div className="flex items-center gap-3 text-xs text-neutral-500 dark:text-neutral-400">
                <span className="font-mono tabular-nums">{sourceLineCount} lines</span>
                <span className="font-medium">MPWin · Pascal</span>
              </div>
            </div>

            <PascalCodeEditor
              value={source}
              onChange={handleSourceChange}
              breakpoints={breakpoints}
              stoppedAtLine={stoppedAtLine}
              onToggleBreakpoint={toggleBreakpointOnLine}
            />
          </div>

          {/* Horizontal splitter */}
          <div
            onMouseDown={startHorizontalDrag}
            className="hidden md:block w-1 shrink-0 cursor-col-resize bg-black/10 dark:bg-white/10 hover:bg-[#2E6EFF]/50 transition-colors"
            role="separator"
            aria-orientation="vertical"
          />

          {/* Inspector Pane */}
          <aside
            className={`${
              mobileSection === 'inspector' ? 'block w-full' : 'hidden md:block'
            } md:w-[var(--insp-w)] shrink-0 overflow-y-auto bg-black/[0.035] dark:bg-white/[0.04] p-3 space-y-2.5`}
          >
            <InspectorCard title="Program" icon={<FileText className="w-4 h-4 text-[#2E6EFF]" />}>
              <InspectorRow title="Document" value={documentName || 'Untitled'} />
              <InspectorRow title="Status" value={statusMessage} />
              <InspectorRow title="Architecture" value={architectureText} />
              <InspectorRow title="Executable lines" value={String(executableLineCount)} />
            </InspectorCard>

            <InspectorCard title="Input" icon={<Keyboard className="w-4 h-4 text-[#8C45F2]" />}>
              <div className="flex items-center gap-2.5">
                {inputSourceName === null ? (
                  <CircleDashed className="w-4 h-4 text-neutral-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#21B894] shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium truncate">
                    {inputSourceName ?? 'No input loaded'}
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    {compiledProgram?.requiresInput
                      ? 'This program reads input.'
                      : 'Input is optional for the current program.'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (inputText.length === 0 && options.input !== null) {
                      setInputText(options.input);
                    }
                    setShowingInput(true);
                  }}
                  className="px-2.5 py-1 rounded-md text-xs font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-black/5 dark:hover:bg-white/5"
                >
                  Enter / Edit
                </button>
                <button
                  type="button"
                  onClick={() => inputFileInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-md text-xs font-medium border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 hover:bg-black/5 dark:hover:bg-white/5"
                >
                  Load File…
                </button>
              </div>
            </InspectorCard>

            <InspectorCard title="Breakpoints" icon={<CircleDot className="w-4 h-4 text-[#F28F29]" />}>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  placeholder="Line"
                  aria-label="Breakpoint line number"
                  value={breakpointText}
                  onChange={(e) => setBreakpointText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addBreakpoint();
                  }}
                  className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-neutral-800 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={addBreakpoint}
                  aria-label="Add breakpoint"
                  className="p-1.5 rounded-lg bg-[#F28F29] text-white hover:bg-[#dc7f1f]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              {breakpoints.size === 0 ? (
                <div className="text-xs text-neutral-500 dark:text-neutral-400">No breakpoints</div>
              ) : (
                <div className="space-y-1.5">
                  {Array.from(breakpoints)
                    .sort((a, b) => a - b)
                    .map((line) => (
                      <div key={line} className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-[#F28F29]" />
                          <span className="font-mono">Line {line}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeBreakpoint(line)}
                          aria-label={`Remove breakpoint line ${line}`}
                          className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  <button
                    type="button"
                    onClick={clearBreakpoints}
                    className="text-xs font-medium text-[#2E6EFF] hover:underline pt-0.5"
                  >
                    Clear all
                  </button>
                </div>
              )}
            </InspectorCard>

            <InspectorCard title="Live state" icon={<Activity className="w-4 h-4 text-[#21B894]" />}>
              <InspectorRow title="Simulated time" value={String(metrics.time)} />
              <InspectorRow title="Processes" value={String(metrics.processCount)} />
              <InspectorRow title="Used processors" value={String(usedProcessorCount)} />
            </InspectorCard>
          </aside>
        </div>

        {/* Vertical splitter */}
        <div
          onMouseDown={startVerticalDrag}
          className="hidden md:block h-1 shrink-0 cursor-row-resize bg-black/10 dark:bg-white/10 hover:bg-[#2E6EFF]/50 transition-colors"
          role="separator"
          aria-orientation="horizontal"
        />

        {/* Bottom half: Results Pane */}
        <div
          className={`${
            mobileSection === 'results' ? 'flex-1' : 'hidden md:block md:flex-1'
          } min-h-0 overflow-hidden`}
        >
          <ResultsPane
            selectedTab={selectedTab}
            onSelectTab={setSelectedTab}
            output={output}
            diagnostics={diagnostics}
            processes={processes}
            metrics={metrics}
            processorLoad={processorLoad}
            profile={profile}
            processorActivity={processorActivity}
            activityTraceTruncated={activityTraceTruncated}
            lastOutcome={lastOutcome}
            usedProcessorCount={usedProcessorCount}
            onCompile={compile}
            onRun={run}
            onSaveLog={saveLogFile}
          />
        </div>
      </div>

      {/* Status Bar */}
      <footer className="shrink-0 flex items-center justify-between gap-3 px-3.5 py-1.5 border-t border-black/10 dark:border-white/10 bg-white dark:bg-neutral-900 text-xs">
        <div className="flex items-center gap-2 font-medium min-w-0">
          <span
            className="w-[7px] h-[7px] rounded-full shrink-0"
            style={{ backgroundColor: statusColor }}
          />
          <span className="truncate">{statusMessage}</span>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400 shrink-0">
          {inputSourceName && (
            <span className="inline-flex items-center gap-1">
              <Keyboard className="w-3 h-3" />
              <span>{inputSourceName}</span>
            </span>
          )}
          <span className="hidden sm:inline">
            MPWin dialect · virtual processor timing · F7 Step · Esc Stop
          </span>
        </div>
      </footer>

      {/* Modals */}
      {showingParameters && (
        <ParametersModal
          options={options}
          onApply={applySimulationSettings}
          onClose={() => setShowingParameters(false)}
        />
      )}

      {showingInput && (
        <InputModal
          inputText={inputText}
          inputSourceName={inputSourceName}
          onChangeText={setInputText}
          onLoadFile={(file) => void handleLoadInputFile(file)}
          onClear={clearInput}
          onUseInput={runWithInput}
          onClose={() => setShowingInput(false)}
        />
      )}

      {showingAbout && <AboutModal onClose={() => setShowingAbout(false)} />}
    </div>
  );
}

const QuickStep: React.FC<{ number: string; title: string }> = ({ number, title }) => (
  <span className="inline-flex items-center gap-1.5">
    <span className="w-[17px] h-[17px] rounded-full bg-[#2E6EFF]/15 text-[#2E6EFF] text-[10px] font-bold flex items-center justify-center">
      {number}
    </span>
    <span className="font-medium">{title}</span>
  </span>
);

const InspectorCard: React.FC<{
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, icon, children }) => (
  <div className="p-2.5 rounded-2xl bg-white/80 dark:bg-neutral-900/80 border border-black/10 dark:border-white/10 space-y-1.5">
    <div className="flex items-center gap-2">
      {icon}
      <span className="text-xs font-semibold">{title}</span>
    </div>
    <div className="space-y-1.5">{children}</div>
  </div>
);

const InspectorRow: React.FC<{ title: string; value: string }> = ({ title, value }) => (
  <div className="flex items-baseline justify-between gap-2">
    <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 shrink-0">
      {title}
    </div>
    <div className="font-mono text-xs truncate text-right">{value}</div>
  </div>
);

export default App;
