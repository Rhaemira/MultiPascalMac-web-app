export interface SourceLocation {
  line: number;
  column: number;
}

export const UNKNOWN_LOCATION: SourceLocation = { line: 0, column: 0 };

export const INT64_MIN = -9223372036854775808n;
export const INT64_MAX = 9223372036854775807n;

export class Diagnostic {
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly location: SourceLocation;

  constructor(
    severity: 'error' | 'warning',
    message: string,
    location: SourceLocation = UNKNOWN_LOCATION
  ) {
    this.severity = severity;
    this.message = message;
    this.location = location;
  }

  get description(): string {
    if (this.location.line <= 0) return this.message;
    return `${this.location.line}:${this.location.column}: ${this.message}`;
  }
}

export type MPWinErrorKind = 'syntax' | 'semantic' | 'runtime';

export class MPWinError extends Error {
  readonly kind: MPWinErrorKind;
  readonly diagnostic: Diagnostic;

  constructor(kind: MPWinErrorKind, diagnostic: Diagnostic) {
    const prefix =
      kind === 'syntax'
        ? 'Syntax error'
        : kind === 'semantic'
          ? 'Semantic error'
          : 'Runtime error';
    super(`${prefix}: ${diagnostic.description}`);
    this.name = 'MPWinError';
    this.kind = kind;
    this.diagnostic = diagnostic;
  }

  static syntax(message: string, location: SourceLocation = UNKNOWN_LOCATION): MPWinError {
    return new MPWinError('syntax', new Diagnostic('error', message, location));
  }

  static semantic(message: string, location: SourceLocation = UNKNOWN_LOCATION): MPWinError {
    return new MPWinError('semantic', new Diagnostic('error', message, location));
  }

  static runtime(message: string, location: SourceLocation = UNKNOWN_LOCATION): MPWinError {
    return new MPWinError('runtime', new Diagnostic('error', message, location));
  }

  get location(): SourceLocation {
    return this.diagnostic.location;
  }

  get description(): string {
    return this.message;
  }
}

export enum Keyword {
  AND = 'AND',
  ARRAY = 'ARRAY',
  BEGIN = 'BEGIN',
  CASE = 'CASE',
  CHANNEL = 'CHANNEL',
  CONST = 'CONST',
  DIV = 'DIV',
  DO = 'DO',
  DOWNTO = 'DOWNTO',
  ELSE = 'ELSE',
  END = 'END',
  FOR = 'FOR',
  FORALL = 'FORALL',
  FORK = 'FORK',
  FUNCTION = 'FUNCTION',
  GROUPING = 'GROUPING',
  IF = 'IF',
  JOIN = 'JOIN',
  MOD = 'MOD',
  NOT = 'NOT',
  OF = 'OF',
  OR = 'OR',
  PORT = 'PORT',
  PROCEDURE = 'PROCEDURE',
  PROGRAM = 'PROGRAM',
  RECORD = 'RECORD',
  REPEAT = 'REPEAT',
  SHL = 'SHL',
  SHR = 'SHR',
  THEN = 'THEN',
  TO = 'TO',
  TYPE = 'TYPE',
  UNTIL = 'UNTIL',
  VAR = 'VAR',
  WHILE = 'WHILE',
  WITH = 'WITH',
  XOR = 'XOR',

  FALSE = 'FALSE',
  TRUE = 'TRUE',
  NIL = 'NIL',
  CHAR = 'CHAR',
  BOOLEAN = 'BOOLEAN',
  INTEGER = 'INTEGER',
  REAL = 'REAL',
  SPINLOCK = 'SPINLOCK',

  ABS = 'ABS',
  SQR = 'SQR',
  ODD = 'ODD',
  CHR = 'CHR',
  ORD = 'ORD',
  SUCC = 'SUCC',
  PRED = 'PRED',
  ROUND = 'ROUND',
  TRUNC = 'TRUNC',
  SIN = 'SIN',
  COS = 'COS',
  EXP = 'EXP',
  LN = 'LN',
  SQRT = 'SQRT',
  ARCTAN = 'ARCTAN',
  EOF = 'EOF',
  EOLN = 'EOLN',

  SELF_FN = '%SELF',
  CLOCK = 'CLOCK',
  SEQTIME = 'SEQTIME',
  MYID = '%MYID',
  READ = 'READ',
  READLN = 'READLN',
  WRITE = 'WRITE',
  WRITELN = 'WRITELN',
  NEW = 'NEW',
  DISPOSE = 'DISPOSE',
  LOCK = 'LOCK',
  UNLOCK = 'UNLOCK',
  DURATION = 'DURATION',
  SEQOFF = '%SEQOFF',
  SEQON = '%SEQON',
}

const KEYWORD_LOOKUP = new Map<string, Keyword>(
  Object.values(Keyword).map((k) => [k.toLowerCase(), k])
);

export function keywordNamed(text: string): Keyword | undefined {
  return KEYWORD_LOOKUP.get(text.toLowerCase());
}

export enum SymbolToken {
  PLUS = '+',
  MINUS = '-',
  STAR = '*',
  SLASH = '/',
  EQUAL = '=',
  LESS = '<',
  GREATER = '>',
  LESS_EQUAL = '<=',
  GREATER_EQUAL = '>=',
  NOT_EQUAL = '<>',
  ASSIGN = ':=',
  PLUS_ASSIGN = '+=',
  MINUS_ASSIGN = '-=',
  STAR_ASSIGN = '*=',
  SLASH_ASSIGN = '/=',
  LPAREN = '(',
  RPAREN = ')',
  LBRACKET = '[',
  RBRACKET = ']',
  COMMA = ',',
  SEMICOLON = ';',
  COLON = ':',
  DOT = '.',
  RANGE = '..',
  CARET = '^',
  AT = '@',
  QUESTION = '?',
  DCOLON = '::',
}

const SINGLE_CHAR_SYMBOLS = new Set<string>(
  Object.values(SymbolToken).filter((s) => s.length === 1)
);

export type TokenKind =
  | { tag: 'identifier'; value: string }
  | { tag: 'keyword'; value: Keyword }
  | { tag: 'integerLiteral'; value: bigint }
  | { tag: 'realLiteral'; value: number }
  | { tag: 'stringLiteral'; value: string }
  | { tag: 'symbol'; value: SymbolToken }
  | { tag: 'endOfFile' };

export class Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly location: SourceLocation;

  constructor(kind: TokenKind, text: string, location: SourceLocation) {
    this.kind = kind;
    this.text = text;
    this.location = location;
  }

  get isEOF(): boolean {
    return this.kind.tag === 'endOfFile';
  }

  isIdentifier(name: string): boolean {
    return this.kind.tag === 'identifier' && this.kind.value.toLowerCase() === name.toLowerCase();
  }

  isSymbol(symbol: SymbolToken): boolean {
    return this.kind.tag === 'symbol' && this.kind.value === symbol;
  }

  isKeyword(keyword: Keyword): boolean {
    return this.kind.tag === 'keyword' && this.kind.value === keyword;
  }
}

export class Lexer {
  private readonly source: Uint8Array;
  private index = 0;
  private line = 1;
  private column = 1;

  constructor(source: string) {
    this.source = new TextEncoder().encode(source);
  }

  static tokenize(source: string): Token[] {
    const lexer = new Lexer(source);
    const tokens: Token[] = [];
    while (true) {
      const token = lexer.next();
      tokens.push(token);
      if (token.isEOF) break;
    }
    return tokens;
  }

  private get current(): number | undefined {
    return this.index < this.source.length ? this.source[this.index] : undefined;
  }

  private peek(offset: number): number | undefined {
    const pos = this.index + offset;
    return pos < this.source.length ? this.source[pos] : undefined;
  }

  private advance(): number {
    const byte = this.source[this.index];
    this.index += 1;
    if (byte === 0x0a) {
      this.line += 1;
      this.column = 1;
    } else {
      this.column += 1;
    }
    return byte;
  }

  private get location(): SourceLocation {
    return { line: this.line, column: this.column };
  }

  private static isLetter(byte: number): boolean {
    return (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a) || byte === 0x5f;
  }

  private static isDigit(byte: number): boolean {
    return byte >= 0x30 && byte <= 0x39;
  }

  private static isLetterOrDigit(byte: number): boolean {
    return Lexer.isLetter(byte) || Lexer.isDigit(byte);
  }

  private skipTrivia(): void {
    while (true) {
      const byte = this.current;
      if (byte === undefined) return;
      if (byte === 0x20 || byte === 0x09 || byte === 0x0d || byte === 0x0a) {
        this.advance();
        continue;
      }
      // { ... } nested comment
      if (byte === 0x7b) {
        const start = this.location;
        this.advance();
        let depth = 1;
        while (this.current !== undefined && depth > 0) {
          const inner = this.current;
          if (inner === 0x7b) {
            depth += 1;
            this.advance();
          } else if (inner === 0x7d) {
            depth -= 1;
            this.advance();
          } else {
            this.advance();
          }
        }
        if (depth !== 0) {
          throw MPWinError.syntax('Unterminated comment.', start);
        }
        continue;
      }
      // (* ... *) comment
      if (byte === 0x28 && this.peek(1) === 0x2a) {
        const start = this.location;
        this.advance();
        this.advance();
        while (true) {
          const inner = this.current;
          if (inner === undefined) {
            throw MPWinError.syntax('Unterminated comment.', start);
          }
          if (inner === 0x2a && this.peek(1) === 0x29) {
            this.advance();
            this.advance();
            break;
          }
          this.advance();
        }
        continue;
      }
      // // comment
      if (byte === 0x2f && this.peek(1) === 0x2f) {
        while (this.current !== undefined && this.current !== 0x0a && this.current !== 0x0d) {
          this.advance();
        }
        continue;
      }
      return;
    }
  }

  next(): Token {
    this.skipTrivia();
    const start = this.location;
    const byte = this.current;
    if (byte === undefined) {
      return new Token({ tag: 'endOfFile' }, '', start);
    }

    if (Lexer.isLetter(byte)) {
      let text = '';
      while (this.current !== undefined && Lexer.isLetterOrDigit(this.current)) {
        text += String.fromCharCode(this.advance());
      }
      const kw = keywordNamed(text);
      if (kw !== undefined) {
        return new Token({ tag: 'keyword', value: kw }, text, start);
      }
      return new Token({ tag: 'identifier', value: text }, text, start);
    }

    if (byte === 0x25) {
      let text = '%';
      this.advance();
      while (this.current !== undefined && Lexer.isLetterOrDigit(this.current)) {
        text += String.fromCharCode(this.advance());
      }
      const kw = keywordNamed(text);
      if (kw !== undefined) {
        return new Token({ tag: 'keyword', value: kw }, text, start);
      }
      throw MPWinError.syntax(`Unknown directive "${text}".`, start);
    }

    if (Lexer.isDigit(byte) || (byte === 0x2e && Lexer.isDigit(this.peek(1) ?? 0))) {
      return this.scanNumber(start);
    }

    if (byte === 0x27) {
      this.advance();
      const bytes: number[] = [];
      while (true) {
        const b = this.current;
        if (b === undefined) {
          throw MPWinError.syntax('Unterminated string literal.', start);
        }
        if (b === 0x27) {
          this.advance();
          if (this.current === 0x27) {
            bytes.push(0x27);
            this.advance();
            continue;
          }
          break;
        }
        if (b === 0x0a || b === 0x0d) {
          throw MPWinError.syntax('Unterminated string literal.', start);
        }
        bytes.push(this.advance());
      }
      const text = new TextDecoder('utf-8').decode(new Uint8Array(bytes));
      return new Token({ tag: 'stringLiteral', value: text }, text, start);
    }

    const sym = this.scanSymbol();
    if (sym !== undefined) {
      return new Token({ tag: 'symbol', value: sym }, sym, start);
    }

    const bad = String.fromCharCode(byte);
    this.advance();
    throw MPWinError.syntax(`Invalid character "${bad}".`, start);
  }

  private scanNumber(start: SourceLocation): Token {
    let text = '';
    let isReal = false;
    while (this.current !== undefined && Lexer.isDigit(this.current)) {
      text += String.fromCharCode(this.advance());
    }
    if (this.current === 0x2e && this.peek(1) !== undefined && Lexer.isDigit(this.peek(1)!)) {
      isReal = true;
      text += String.fromCharCode(this.advance());
      while (this.current !== undefined && Lexer.isDigit(this.current)) {
        text += String.fromCharCode(this.advance());
      }
    }
    if (this.current === 0x65 || this.current === 0x45) {
      const saveIdx = this.index;
      const saveLine = this.line;
      const saveCol = this.column;
      let exponent = String.fromCharCode(this.advance());
      const signChar = this.peek(0);
      if (signChar === 0x2b || signChar === 0x2d) {
        exponent += String.fromCharCode(this.advance());
      }
      const expDigit = this.peek(0);
      if (expDigit !== undefined && Lexer.isDigit(expDigit)) {
        while (true) {
          const d = this.peek(0);
          if (d === undefined || !Lexer.isDigit(d)) break;
          exponent += String.fromCharCode(this.advance());
        }
        text += exponent;
        isReal = true;
      } else {
        this.index = saveIdx;
        this.line = saveLine;
        this.column = saveCol;
      }
    }
    if (isReal) {
      const value = Number(text);
      if (!Number.isFinite(value)) {
        throw MPWinError.syntax('Real literal is outside the finite numeric range.', start);
      }
      return new Token({ tag: 'realLiteral', value }, text, start);
    }
    try {
      const value = BigInt(text);
      if (value < INT64_MIN || value > INT64_MAX) {
        throw MPWinError.syntax('Error in Number', start);
      }
      return new Token({ tag: 'integerLiteral', value }, text, start);
    } catch (err) {
      if (err instanceof MPWinError) throw err;
      throw MPWinError.syntax('Error in Number', start);
    }
  }

  private scanSymbol(): SymbolToken | undefined {
    const take = (count: number) => {
      for (let i = 0; i < count; i++) this.advance();
    };
    const first = this.current;
    const second = this.peek(1);
    if (first === 0x3a && second === 0x3a) { take(2); return SymbolToken.DCOLON; }
    if (first === 0x3a && second === 0x3d) { take(2); return SymbolToken.ASSIGN; }
    if (first === 0x2b && second === 0x3d) { take(2); return SymbolToken.PLUS_ASSIGN; }
    if (first === 0x2d && second === 0x3d) { take(2); return SymbolToken.MINUS_ASSIGN; }
    if (first === 0x2a && second === 0x3d) { take(2); return SymbolToken.STAR_ASSIGN; }
    if (first === 0x2f && second === 0x3d) { take(2); return SymbolToken.SLASH_ASSIGN; }
    if (first === 0x3c && second === 0x3d) { take(2); return SymbolToken.LESS_EQUAL; }
    if (first === 0x3e && second === 0x3d) { take(2); return SymbolToken.GREATER_EQUAL; }
    if (first === 0x3c && second === 0x3e) { take(2); return SymbolToken.NOT_EQUAL; }
    if (first === 0x2e && second === 0x2e) { take(2); return SymbolToken.RANGE; }

    if (first === undefined) return undefined;
    const ch = String.fromCharCode(first);
    if (!SINGLE_CHAR_SYMBOLS.has(ch)) return undefined;
    take(1);
    return ch as SymbolToken;
  }
}
