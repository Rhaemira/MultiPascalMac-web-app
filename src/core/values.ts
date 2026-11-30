import { INT64_MAX, INT64_MIN, MPWinError, SourceLocation } from './syntax';

export interface RecordField {
  name: string;
  offset: number;
  type: TypeInfo;
}

export type TypeInfo =
  | { tag: 'integer' }
  | { tag: 'real' }
  | { tag: 'boolean' }
  | { tag: 'character' }
  | { tag: 'spinlock' }
  | { tag: 'channelOf'; element: TypeInfo }
  | { tag: 'pointer'; target: TypeInfo }
  | { tag: 'array'; element: TypeInfo; lower: number[]; upper: number[] }
  | { tag: 'record'; fields: RecordField[] };

export function typeIsChannel(type: TypeInfo): boolean {
  return type.tag === 'channelOf';
}

export function typeIsNumeric(type: TypeInfo): boolean {
  return type.tag === 'integer' || type.tag === 'real';
}

export function typeIsReal(type: TypeInfo): boolean {
  return type.tag === 'real';
}

export function typeEquals(a: TypeInfo, b: TypeInfo): boolean {
  if (a.tag !== b.tag) return false;
  switch (a.tag) {
    case 'integer':
    case 'real':
    case 'boolean':
    case 'character':
    case 'spinlock':
      return true;
    case 'channelOf':
      return b.tag === 'channelOf' && typeEquals(a.element, b.element);
    case 'pointer':
      return b.tag === 'pointer' && typeEquals(a.target, b.target);
    case 'array':
      return (
        b.tag === 'array' &&
        typeEquals(a.element, b.element) &&
        a.lower.length === b.lower.length &&
        a.lower.every((v, i) => v === b.lower[i]) &&
        a.upper.every((v, i) => v === b.upper[i])
      );
    case 'record':
      return (
        b.tag === 'record' &&
        a.fields.length === b.fields.length &&
        a.fields.every(
          (f, i) =>
            f.name === b.fields[i].name &&
            f.offset === b.fields[i].offset &&
            typeEquals(f.type, b.fields[i].type)
        )
      );
  }
}

export function droppingDimensions(type: TypeInfo, count: number): TypeInfo {
  if (count <= 0 || type.tag !== 'array') return type;
  if (type.lower.length > count) {
    return {
      tag: 'array',
      element: type.element,
      lower: type.lower.slice(count),
      upper: type.upper.slice(count),
    };
  }
  return type.element;
}

export function slicedType(type: TypeInfo): TypeInfo {
  if (type.tag !== 'array') return { tag: 'integer' };
  if (type.lower.length > 1) {
    return {
      tag: 'array',
      element: type.element,
      lower: type.lower.slice(1),
      upper: type.upper.slice(1),
    };
  }
  return type.element;
}

export function typeFootprint(type: TypeInfo): number {
  switch (type.tag) {
    case 'integer':
    case 'real':
    case 'boolean':
    case 'character':
    case 'spinlock':
    case 'channelOf':
    case 'pointer':
      return 1;
    case 'array': {
      let count = 1n;
      for (let i = 0; i < type.lower.length; i++) {
        const extent = BigInt(Math.max(0, type.upper[i] - type.lower[i] + 1));
        count *= extent;
        if (count > BigInt(Number.MAX_SAFE_INTEGER)) return Number.MAX_SAFE_INTEGER;
      }
      const total = count * BigInt(typeFootprint(type.element));
      return total > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(total);
    }
    case 'record': {
      let total = 0n;
      for (const field of type.fields) {
        total += BigInt(typeFootprint(field.type));
        if (total > BigInt(Number.MAX_SAFE_INTEGER)) return Number.MAX_SAFE_INTEGER;
      }
      return Number(total);
    }
  }
}

export function linearOffset(type: TypeInfo, subscripts: number[]): number | null {
  if (type.tag !== 'array' || subscripts.length !== type.lower.length) return null;
  let offset = 0;
  for (let i = 0; i < subscripts.length; i++) {
    const val = subscripts[i];
    const extent = type.upper[i] - type.lower[i] + 1;
    if (extent <= 0 || val < 0 || val >= extent) return null;
    offset = offset * extent + val;
  }
  return offset * typeFootprint(type.element);
}

export function fieldNamed(type: TypeInfo, name: string): RecordField | undefined {
  if (type.tag !== 'record') return undefined;
  const target = name.toLowerCase();
  return type.fields.find((f) => f.name.toLowerCase() === target);
}

export function defaultValueForType(type: TypeInfo): Value {
  switch (type.tag) {
    case 'integer':
      return { kind: 'integer', value: 0n };
    case 'real':
      return { kind: 'real', value: 0 };
    case 'boolean':
      return { kind: 'boolean', value: false };
    case 'character':
      return { kind: 'character', value: ' ' };
    case 'spinlock':
      return { kind: 'boolean', value: false };
    case 'channelOf':
      return { kind: 'channel', value: new ChannelBuffer() };
    case 'pointer':
      return { kind: 'pointer', value: null };
    case 'array':
    case 'record':
      return { kind: 'void' };
  }
}

// MARK: - Runtime values

export class ChannelBuffer {
  queue: Value[] = [];
  receiverProcess: number | null = null;
  receiverPortIndex: number | null = null;
  capacity = 1;
}

export class CellBox {
  static readonly maximumSimulatedCells = 1_000_000;
  value: Value;
  extra: (Value | null)[] = [];

  constructor(value: Value) {
    this.value = value;
  }

  get(index: number): Value | null {
    if (index < 0 || index >= CellBox.maximumSimulatedCells) return null;
    if (index === 0) return this.value;
    return index < this.extra.length ? this.extra[index] : null;
  }

  set(index: number, newValue: Value | null): void {
    if (index < 0 || index >= CellBox.maximumSimulatedCells) return;
    if (index === 0) {
      this.value = newValue ?? { kind: 'void' };
    } else {
      while (this.extra.length <= index) this.extra.push(null);
      this.extra[index] = newValue;
    }
  }
}

export type Value =
  | { kind: 'integer'; value: bigint }
  | { kind: 'real'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'character'; value: string }
  | { kind: 'string'; value: string }
  | { kind: 'array'; value: Value[] }
  | { kind: 'record'; value: Value[] }
  | { kind: 'pointer'; value: CellBox | null }
  | { kind: 'channel'; value: ChannelBuffer }
  | { kind: 'void' };

export function valueTruthy(v: Value): boolean {
  switch (v.kind) {
    case 'boolean':
      return v.value;
    case 'integer':
      return v.value !== 0n;
    case 'real':
      return v.value !== 0;
    case 'character':
      return v.value !== '\0';
    case 'string':
      return v.value.length > 0;
    default:
      return true;
  }
}

export function valueIsNumeric(v: Value): boolean {
  return v.kind === 'integer' || v.kind === 'real';
}

export function valueAsInteger(v: Value): bigint | null {
  switch (v.kind) {
    case 'integer':
      return v.value;
    case 'character':
      return BigInt(v.value.codePointAt(0) ?? 0);
    case 'string':
      return v.value.length === 1 ? BigInt(v.value.codePointAt(0) ?? 0) : null;
    case 'boolean':
      return v.value ? 1n : 0n;
    case 'real': {
      if (!Number.isFinite(v.value) || v.value < Number(INT64_MIN) || v.value >= Number(INT64_MAX)) {
        return null;
      }
      return BigInt(Math.trunc(v.value));
    }
    default:
      return null;
  }
}

export function valueAsReal(v: Value): number {
  if (v.kind === 'real') return v.value;
  if (v.kind === 'integer') return Number(v.value);
  return 0;
}

// MARK: - Memory

export type Segment =
  | { tag: 'shared' }
  | { tag: 'local'; frame: number }
  | { tag: 'processLocal'; process: number; frame: number }
  | { tag: 'cell'; box: CellBox };

export interface MemoryRef {
  segment: Segment;
  address: number;
}

export const SHARED_ZERO_REF: MemoryRef = { segment: { tag: 'shared' }, address: 0 };

export function localSlotRef(slot: number, frame: number): MemoryRef {
  return { segment: { tag: 'local', frame }, address: slot };
}

export function memoryRefEquals(a: MemoryRef, b: MemoryRef): boolean {
  if (a.address !== b.address || a.segment.tag !== b.segment.tag) return false;
  switch (a.segment.tag) {
    case 'shared':
      return true;
    case 'local':
      return b.segment.tag === 'local' && a.segment.frame === b.segment.frame;
    case 'processLocal':
      return (
        b.segment.tag === 'processLocal' &&
        a.segment.process === b.segment.process &&
        a.segment.frame === b.segment.frame
      );
    case 'cell':
      return b.segment.tag === 'cell' && a.segment.box === b.segment.box;
  }
}

// MARK: - Output formatting

export const Format = {
  write(value: Value, width: number | null, decimals: number | null): string {
    switch (value.kind) {
      case 'real': {
        const num = value.value;
        if (width !== null && decimals !== null) {
          const s = num.toFixed(Math.max(0, decimals));
          return Format.pad(s, width);
        }
        if (width !== null) {
          const prec = Math.max(1, width - 6);
          const s = formatGeneral(num, prec);
          return Format.pad(s, width);
        }
        return Format.plain(num);
      }
      case 'integer': {
        const num = value.value;
        if (width !== null && decimals !== null) {
          const s = Number(num).toFixed(0);
          return Format.pad(s, width);
        }
        if (width !== null) {
          return Format.pad(num.toString(), width);
        }
        return num.toString();
      }
      case 'boolean':
        return Format.pad(value.value ? 'TRUE' : 'FALSE', width);
      case 'character':
        return Format.pad(value.value, width);
      case 'string':
        return Format.pad(value.value, width);
      case 'void':
        return '';
      case 'channel':
        return 'CHANNEL';
      case 'pointer': {
        if (!value.value) return 'NIL POINTER';
        if (value.value.value.kind === 'integer') {
          return `  TO^  ${value.value.value.value.toString()}`;
        }
        return '  TO^  ';
      }
      case 'array':
        return value.value.map((el) => Format.write(el, null, null)).join(' ');
      case 'record':
        return value.value.map((el) => Format.write(el, null, null)).join(' ');
    }
  },

  plain(num: number): string {
    if (Object.is(num, -0)) num = 0;
    if (num === Math.round(num) && Math.abs(num) < 1e15) {
      return Math.trunc(num).toString();
    }
    let text = formatGeneral(num, 11);
    if (text.endsWith('.0')) text = text.slice(0, -2);
    return text;
  },

  pad(text: string, width: number | null): string {
    if (width === null || text.length >= width) return text;
    return ' '.repeat(width - text.length) + text;
  },
};

function formatGeneral(num: number, sigDigits: number): string {
  if (!Number.isFinite(num)) return String(num);
  if (num === 0) return '0';
  const s = num.toPrecision(sigDigits);
  if (s.includes('e') || s.includes('E')) {
    return s.replace(/(\.\d*?[1-9])0+(e)/i, '$1$2').replace(/\.0+(e)/i, '$1');
  }
  if (s.includes('.')) {
    return s.replace(/\.?0+$/, '');
  }
  return s;
}

// MARK: - Arithmetic

export const Operations = {
  binary(op: string, lhs: Value, rhs: Value, location: SourceLocation): Value {
    switch (op) {
      case '+':
      case '-':
      case '*':
      case '/':
        return Operations.arithmetic(op, lhs, rhs, location);
      case 'div':
      case 'mod':
      case 'shl':
      case 'shr':
      case 'and':
      case 'or':
      case 'xor':
        return Operations.integer(op, lhs, rhs, location);
      case '=':
      case '<>':
      case '<':
      case '<=':
      case '>':
      case '>=':
        return Operations.compare(op, lhs, rhs, location);
      default:
        throw MPWinError.semantic('Error in the indicated expression.', location);
    }
  },

  arithmetic(op: string, lhs: Value, rhs: Value, location: SourceLocation): Value {
    if (!valueIsNumeric(lhs) || !valueIsNumeric(rhs)) {
      throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    if (op === '/' || lhs.kind === 'real' || rhs.kind === 'real') {
      const a = valueAsReal(lhs);
      const b = valueAsReal(rhs);
      if (op === '/' && b === 0) {
        throw MPWinError.runtime('Real division by zero.', location);
      }
      let result: number;
      switch (op) {
        case '+': result = a + b; break;
        case '-': result = a - b; break;
        case '*': result = a * b; break;
        case '/': result = a / b; break;
        default: throw MPWinError.semantic('Error in the indicated expression.', location);
      }
      if (!Number.isFinite(result)) {
        throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
      }
      return { kind: 'real', value: result };
    }

    if (lhs.kind !== 'integer' || rhs.kind !== 'integer') {
      throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    const a = lhs.value;
    const b = rhs.value;
    let res: bigint;
    switch (op) {
      case '+': res = a + b; break;
      case '-': res = a - b; break;
      case '*': res = a * b; break;
      default: throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    if (res < INT64_MIN || res > INT64_MAX) {
      throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
    }
    return { kind: 'integer', value: res };
  },

  integer(op: string, lhs: Value, rhs: Value, location: SourceLocation): Value {
    if (lhs.kind === 'boolean' && rhs.kind === 'boolean') {
      switch (op) {
        case 'and': return { kind: 'boolean', value: lhs.value && rhs.value };
        case 'or': return { kind: 'boolean', value: lhs.value || rhs.value };
        case 'xor': return { kind: 'boolean', value: lhs.value !== rhs.value };
      }
    }
    if (lhs.kind !== 'integer' || rhs.kind !== 'integer') {
      throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    const a = lhs.value;
    const b = rhs.value;
    switch (op) {
      case 'div':
        if (b === 0n) throw MPWinError.runtime('Integer division by zero.', location);
        if (a === INT64_MIN && b === -1n) throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
        return { kind: 'integer', value: a / b };
      case 'mod':
        if (b === 0n) throw MPWinError.runtime('Integer division by zero.', location);
        if (a === INT64_MIN && b === -1n) throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
        return { kind: 'integer', value: a % b };
      case 'shl':
      case 'shr': {
        if (b < 0n || b >= 64n) throw MPWinError.runtime('EXPRESSION EVALUATION OVERFLOW', location);
        const shifted = op === 'shl' ? BigInt.asIntN(64, a << b) : BigInt.asIntN(64, a >> b);
        return { kind: 'integer', value: shifted };
      }
      case 'and':
        return { kind: 'integer', value: a & b };
      case 'or':
        return { kind: 'integer', value: a | b };
      case 'xor':
        return { kind: 'integer', value: a ^ b };
      default:
        throw MPWinError.semantic('Error in the indicated expression.', location);
    }
  },

  compare(op: string, lhs: Value, rhs: Value, location: SourceLocation): Value {
    let order: number;
    if (valueIsNumeric(lhs) && valueIsNumeric(rhs)) {
      if (lhs.kind === 'real' || rhs.kind === 'real') {
        const a = valueAsReal(lhs);
        const b = valueAsReal(rhs);
        order = a === b ? 0 : a < b ? -1 : 1;
      } else {
        const a = (lhs as { kind: 'integer'; value: bigint }).value;
        const b = (rhs as { kind: 'integer'; value: bigint }).value;
        order = a === b ? 0 : a < b ? -1 : 1;
      }
    } else if (lhs.kind === 'character' && rhs.kind === 'character') {
      order = lhs.value === rhs.value ? 0 : lhs.value < rhs.value ? -1 : 1;
    } else if (lhs.kind === 'boolean' && rhs.kind === 'boolean') {
      order = lhs.value === rhs.value ? 0 : lhs.value ? 1 : -1;
    } else {
      throw MPWinError.semantic('Error in the indicated expression.', location);
    }
    switch (op) {
      case '=': return { kind: 'boolean', value: order === 0 };
      case '<>': return { kind: 'boolean', value: order !== 0 };
      case '<': return { kind: 'boolean', value: order < 0 };
      case '<=': return { kind: 'boolean', value: order <= 0 };
      case '>': return { kind: 'boolean', value: order > 0 };
      case '>=': return { kind: 'boolean', value: order >= 0 };
      default: throw MPWinError.semantic('Error in the indicated expression.', location);
    }
  },
};
