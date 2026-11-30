# Multi-Pascal Web Workbench

An interactive browser-based workbench for the **Multi-Pascal (MPWin)** parallel-programming teaching dialect, ported from `Rhaemira/MultiPascalMac` to React, TypeScript, and Vite.

## Features

- **In-Browser MPWin Compiler & Virtual Machine (`src/core/`)**: Lexer, parser, loader, and deterministic virtual-processor simulator supporting `Architecture` topologies (`Shared`, `Line`, `Ring`, `Mesh2`, `Torus`, `Mesh3`, `Hypercube`, `Bus`, `Star`, `Fullconnect`), `FORALL` / `GROUPING`, `FORK` / `JOIN`, `PORT`, `Channel` communication, spinlocks, `DURATION`, `%SELF` / `%MYID`, 64-bit integer arithmetic (`bigint`), pointers, records, multidimensional arrays, and console `READ` / `READLN` / `WRITE` / `WRITELN`.
- **Pascal Code Editor (`src/components/PascalCodeEditor.tsx`)**: Syntax highlighting for MPWin keywords, directives, comments, numbers, and strings, plus synchronized line numbers and clickable breakpoint markers.
- **Execution & Visualization (`src/components/ResultsPane.tsx`)**:
  - **Output** console with automatic input prompting when a program reads stdin
  - **Processes** live status table (process ID, routine, line, state, assigned processor, wait reason)
  - **Metrics** summary cards (Speedup, Simulated parallel time, Sequential time, Used processors, Context switches)
  - **Activity** processor workload breakdown and `<canvas>` processor timeline Gantt chart
  - **Diagnostics** source-caret compiler and runtime error reporting
- **Built-in Samples & File I/O**: Includes Hello Parallel, Parallel Matrix Multiplication, RankSort (with Input), Processor Placement, and Channel Communication, plus `.mpf` source open/save and `.in` input file loading.

## Running Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Build & Tests

```bash
npm run lint
npm run build
tsx --test src/core/mpwin.test.ts
```

## Notes on Port from macOS App

- Replaced macOS AppKit/SwiftUI packaging (`BuildMacApp.command`, `PackageDMG.command`, `Package.swift`, `Sources/`, `Tests/`) with a pure client-side React + Vite + TypeScript web application.
- Native `.app`/`.dmg` distribution and AppKit file dialogs are replaced by standard browser file pickers and downloads.
- All simulation timing is deterministic virtual-processor cost modeling rather than host CPU hardware benchmarking.
