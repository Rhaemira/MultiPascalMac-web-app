import {
  ALL_TOPOLOGIES,
  ArchitectureSpec,
  Argument,
  Builtin,
  CompiledUnit,
  ConstDecl,
  containsChannel,
  Expression,
  FieldDecl,
  ForallHeader,
  ParamDecl,
  ProcessSpawn,
  RoutineDecl,
  Statement,
  topologyProcessorCount,
  TypeDecl,
  TypeNode,
  VarDecl,
  WriteItem,
} from './ast';
import { Keyword, Lexer, MPWinError, SourceLocation, SymbolToken, Token } from './syntax';

interface BinaryOperator {
  text: string;
  keyword?: Keyword;
  symbol?: SymbolToken;
}

function kwOp(text: string): BinaryOperator {
  const k = Keyword[text.toUpperCase() as keyof typeof Keyword];
  return { text, keyword: k ?? Keyword.OR };
}

function symOp(text: string, symbol: SymbolToken): BinaryOperator {
  return { text, symbol };
}

const PRECEDENCE_TABLE: BinaryOperator[][] = [
  [kwOp('or'), kwOp('xor')],
  [kwOp('and')],
  [
    symOp('=', SymbolToken.EQUAL),
    symOp('<>', SymbolToken.NOT_EQUAL),
    symOp('<', SymbolToken.LESS),
    symOp('<=', SymbolToken.LESS_EQUAL),
    symOp('>', SymbolToken.GREATER),
    symOp('>=', SymbolToken.GREATER_EQUAL),
  ],
  [symOp('+', SymbolToken.PLUS), symOp('-', SymbolToken.MINUS)],
  [
    symOp('*', SymbolToken.STAR),
    symOp('/', SymbolToken.SLASH),
    kwOp('div'),
    kwOp('mod'),
    kwOp('shl'),
    kwOp('shr'),
  ],
];

function matchesBinaryOp(token: Token, op: BinaryOperator): boolean {
  if (op.keyword !== undefined) return token.isKeyword(op.keyword);
  if (op.symbol !== undefined) return token.isSymbol(op.symbol);
  return false;
}

export class Parser {
  private readonly tokens: Token[];
  private position: number;
  private readonly lineCount: number;

  constructor(source: string) {
    this.tokens = Lexer.tokenize(source);
    this.position = 0;
    this.lineCount = this.tokens.length > 0 ? this.tokens[this.tokens.length - 1].location.line : 0;
  }

  private static fromTokens(tokens: Token[], start: number): Parser {
    const p = Object.create(Parser.prototype) as Parser;
    (p as unknown as { tokens: Token[]; position: number; lineCount: number }).tokens = tokens;
    (p as unknown as { position: number }).position = start;
    (p as unknown as { lineCount: number }).lineCount =
      tokens.length > 0 ? tokens[tokens.length - 1].location.line : 0;
    return p;
  }

  private get current(): Token {
    return this.tokens[Math.min(this.position, this.tokens.length - 1)];
  }

  private peek(offset: number): Token {
    return this.tokens[Math.min(this.position + offset, this.tokens.length - 1)];
  }

  private advance(): Token {
    const token = this.current;
    if (this.position < this.tokens.length - 1) this.position += 1;
    return token;
  }

  private checkSymbol(symbol: SymbolToken): boolean {
    return this.current.isSymbol(symbol);
  }

  private checkKeyword(keyword: Keyword): boolean {
    return this.current.isKeyword(keyword);
  }

  private matchSymbol(symbol: SymbolToken): boolean {
    if (!this.checkSymbol(symbol)) return false;
    this.advance();
    return true;
  }

  private matchKeyword(keyword: Keyword): boolean {
    if (!this.checkKeyword(keyword)) return false;
    this.advance();
    return true;
  }

  private expectSymbol(symbol: SymbolToken): void {
    if (this.checkSymbol(symbol)) {
      this.advance();
      return;
    }
    let expected: string;
    switch (symbol) {
      case SymbolToken.SEMICOLON:
        expected = 'A semicolon ";"';
        break;
      case SymbolToken.EQUAL:
        expected = 'An equals sign "="';
        break;
      case SymbolToken.ASSIGN:
        expected = 'an assignment operator ":="';
        break;
      case SymbolToken.DOT:
        expected = 'the final program period .';
        break;
      default:
        expected = `the symbol "${symbol}"`;
        break;
    }
    throw MPWinError.syntax(`${expected} was expected but not found.`, this.current.location);
  }

  private expectKeyword(keyword: Keyword): void {
    if (this.checkKeyword(keyword)) {
      this.advance();
      return;
    }
    throw MPWinError.syntax(
      `The keyword "${keyword}" was expected but not found.`,
      this.current.location
    );
  }

  private expectIdentifier(): string {
    if (this.current.kind.tag !== 'identifier') {
      throw MPWinError.syntax('IDENTIFIER was expected but not found.', this.current.location);
    }
    const name = this.current.kind.value;
    this.advance();
    return name;
  }

  private atArchitectureIdentifier(): boolean {
    return (
      this.current.kind.tag === 'identifier' &&
      this.current.kind.value.toLowerCase() === 'architecture'
    );
  }

  private checkSharedMarker(): boolean {
    return (
      this.current.kind.tag === 'identifier' &&
      this.current.kind.value.toLowerCase() === 'shared'
    );
  }

  parseProgram(): CompiledUnit {
    this.expectKeyword(Keyword.PROGRAM);
    const programName = this.expectIdentifier();
    this.expectSymbol(SymbolToken.SEMICOLON);

    let architecture: ArchitectureSpec | null = null;
    if (this.atArchitectureIdentifier()) {
      const location = this.current.location;
      this.advance();
      const topoTok = this.current;
      if (topoTok.kind.tag !== 'identifier') {
        throw MPWinError.syntax(
          'A built-in multicomputer topology was expected but not found',
          topoTok.location
        );
      }
      const topologyName = topoTok.kind.value;
      this.advance();
      const topology = ALL_TOPOLOGIES.find(
        (t) => t.toLowerCase() === topologyName.toLowerCase()
      );
      if (!topology) {
        throw MPWinError.syntax(
          'A built-in multicomputer topology was expected but not found',
          this.current.location
        );
      }
      this.expectSymbol(SymbolToken.LPAREN);
      const paramTok = this.current;
      if (paramTok.kind.tag !== 'integerLiteral') {
        throw MPWinError.syntax(
          'Multicomputer architecture parameters must be positive integer values',
          paramTok.location
        );
      }
      const bigValue = paramTok.kind.value;
      this.advance();
      this.expectSymbol(SymbolToken.RPAREN);
      this.expectSymbol(SymbolToken.SEMICOLON);
      if (bigValue <= 0n) {
        throw MPWinError.syntax(
          'Multicomputer architecture parameters must be positive integer values',
          location
        );
      }
      const value = bigValue > 1000000n ? 1000000 : Number(bigValue);
      const total = topologyProcessorCount(topology, value);
      if (total > 512) {
        throw MPWinError.semantic(
          'Multicomputer architecture parameters must be positive integer values',
          location
        );
      }
      architecture = { topology, parameter: value, location };
    }

    const constants: ConstDecl[] = [];
    const types: TypeDecl[] = [];
    const globals: VarDecl[] = [];
    const routines: RoutineDecl[] = [];

    declarationLoop: while (true) {
      const k = this.current.kind;
      if (k.tag === 'keyword') {
        switch (k.value) {
          case Keyword.CONST:
            this.advance();
            constants.push(...this.parseConstantGroup());
            continue declarationLoop;
          case Keyword.TYPE:
            this.advance();
            types.push(...this.parseTypeGroup());
            continue declarationLoop;
          case Keyword.VAR:
            this.advance();
            globals.push(...this.parseVarGroup());
            continue declarationLoop;
          case Keyword.PROCEDURE:
          case Keyword.FUNCTION:
            routines.push(this.parseRoutine());
            continue declarationLoop;
          case Keyword.BEGIN:
            break declarationLoop;
          default:
            break;
        }
      } else if (k.tag === 'identifier' && k.value.toLowerCase() === 'shared') {
        this.advance();
        if (
          !this.checkKeyword(Keyword.PROCEDURE) &&
          !this.checkKeyword(Keyword.FUNCTION) &&
          !this.checkKeyword(Keyword.BEGIN) &&
          !this.current.isEOF
        ) {
          globals.push(...this.parseVarGroup());
        }
        continue declarationLoop;
      }
      throw MPWinError.syntax('PROGRAM INCOMPLETE', this.current.location);
    }

    this.expectKeyword(Keyword.BEGIN);
    const body = this.parseStatementList([Keyword.END]);
    this.expectKeyword(Keyword.END);
    this.expectSymbol(SymbolToken.DOT);
    if (!this.current.isEOF) {
      throw MPWinError.syntax('PROGRAM INCOMPLETE', this.current.location);
    }

    return {
      programName,
      architecture,
      constants,
      types,
      globals,
      routines,
      body,
      mainRoutineIndex: null,
      sourceLines: Math.max(this.lineCount, 1),
    };
  }

  private get isDeclarationSectionBoundary(): boolean {
    return (
      this.checkKeyword(Keyword.CONST) ||
      this.checkKeyword(Keyword.TYPE) ||
      this.checkKeyword(Keyword.VAR) ||
      this.checkKeyword(Keyword.BEGIN) ||
      this.checkKeyword(Keyword.PROCEDURE) ||
      this.checkKeyword(Keyword.FUNCTION) ||
      this.checkSharedMarker() ||
      this.current.isEOF
    );
  }

  private parseIdentifierList(): string[] {
    const names: string[] = [];
    do {
      names.push(this.expectIdentifier());
    } while (this.matchSymbol(SymbolToken.COMMA));
    return names;
  }

  private parseConstantGroup(): ConstDecl[] {
    const result: ConstDecl[] = [];
    while (true) {
      const names = this.parseIdentifierList();
      let declared: TypeNode | null = null;
      if (this.matchSymbol(SymbolToken.COLON)) {
        declared = this.parseType();
      }
      this.expectSymbol(SymbolToken.EQUAL);
      const value = this.parseExpression();
      for (const name of names) {
        result.push({ name, type: declared, value });
      }
      this.expectSymbol(SymbolToken.SEMICOLON);
      if (this.isDeclarationSectionBoundary) break;
    }
    return result;
  }

  private parseTypeGroup(): TypeDecl[] {
    const result: TypeDecl[] = [];
    while (true) {
      const names = this.parseIdentifierList();
      this.expectSymbol(SymbolToken.EQUAL);
      const type = this.parseType();
      for (const name of names) {
        result.push({ name, type });
      }
      this.expectSymbol(SymbolToken.SEMICOLON);
      if (this.isDeclarationSectionBoundary) break;
    }
    return result;
  }

  private parseVarGroup(): VarDecl[] {
    const result: VarDecl[] = [];
    while (true) {
      const names = this.parseIdentifierList();
      this.expectSymbol(SymbolToken.COLON);
      const type = this.parseType();
      for (const name of names) {
        result.push({ names: [name], type });
      }
      this.expectSymbol(SymbolToken.SEMICOLON);
      if (this.isDeclarationSectionBoundary) break;
    }
    return result;
  }

  private parseRoutine(): RoutineDecl {
    let isFunction = false;
    if (this.matchKeyword(Keyword.PROCEDURE)) {
      isFunction = false;
    } else {
      this.expectKeyword(Keyword.FUNCTION);
      isFunction = true;
    }
    const location = this.current.location;
    const name = this.expectIdentifier();
    const params: ParamDecl[] = [];
    if (this.matchSymbol(SymbolToken.LPAREN)) {
      if (!this.checkSymbol(SymbolToken.RPAREN)) {
        do {
          let isVar = false;
          if (this.matchKeyword(Keyword.VAR)) {
            isVar = true;
          } else {
            this.matchKeyword(Keyword.CONST);
          }
          const paramNames = this.parseIdentifierList();
          this.expectSymbol(SymbolToken.COLON);
          const type = this.parseType();
          for (const param of paramNames) {
            params.push({
              name: param,
              type,
              isVar,
              isChannel: containsChannel(type),
            });
          }
        } while (this.matchSymbol(SymbolToken.SEMICOLON));
      }
      this.expectSymbol(SymbolToken.RPAREN);
    }

    let resultType: TypeNode | null = null;
    if (isFunction) {
      this.expectSymbol(SymbolToken.COLON);
      resultType = this.parseType();
    } else if (this.checkSymbol(SymbolToken.COLON)) {
      this.advance();
      resultType = this.parseType();
    }
    this.expectSymbol(SymbolToken.SEMICOLON);

    const locals: VarDecl[] = [];
    while (true) {
      if (this.matchKeyword(Keyword.VAR)) {
        while (
          !this.checkKeyword(Keyword.BEGIN) &&
          !this.checkKeyword(Keyword.CONST) &&
          !this.checkKeyword(Keyword.TYPE) &&
          !this.checkKeyword(Keyword.PROCEDURE) &&
          !this.checkKeyword(Keyword.FUNCTION) &&
          !this.current.isEOF
        ) {
          locals.push(...this.parseVarGroup());
        }
      } else if (this.checkKeyword(Keyword.CONST) || this.checkKeyword(Keyword.TYPE)) {
        throw MPWinError.syntax(
          'Routine-local CONST/TYPE sections are not supported by this MPWin parser.',
          this.current.location
        );
      } else {
        break;
      }
    }

    this.expectKeyword(Keyword.BEGIN);
    const body = this.parseStatementList([Keyword.END]);
    this.expectKeyword(Keyword.END);
    this.expectSymbol(SymbolToken.SEMICOLON);

    return {
      name,
      isFunction,
      params,
      locals,
      body,
      resultType,
      location,
      isNested: false,
    };
  }

  private parseType(): TypeNode {
    const location = this.current.location;
    const k = this.current.kind;
    if (k.tag === 'keyword') {
      switch (k.value) {
        case Keyword.INTEGER:
          this.advance();
          return { tag: 'integer', location };
        case Keyword.REAL:
          this.advance();
          return { tag: 'real', location };
        case Keyword.BOOLEAN:
          this.advance();
          return { tag: 'boolean', location };
        case Keyword.CHAR:
          this.advance();
          return { tag: 'char', location };
        case Keyword.SPINLOCK:
          this.advance();
          return { tag: 'spinlock', location };
        case Keyword.CHANNEL:
          this.advance();
          this.expectKeyword(Keyword.OF);
          return { tag: 'channelOf', element: this.parseType(), location };
        case Keyword.ARRAY: {
          this.advance();
          this.expectSymbol(SymbolToken.LBRACKET);
          const lower: (Expression | null)[] = [];
          const upper: Expression[] = [];
          do {
            if (this.checkSymbol(SymbolToken.DOT) && this.peek(1).isSymbol(SymbolToken.DOT)) {
              this.advance();
              this.advance();
              lower.push(null);
            } else {
              lower.push(this.parseExpression());
              this.expectSymbol(SymbolToken.RANGE);
            }
            upper.push(this.parseExpression());
          } while (this.matchSymbol(SymbolToken.COMMA));
          this.expectSymbol(SymbolToken.RBRACKET);
          this.expectKeyword(Keyword.OF);
          return { tag: 'array', lower, upper, element: this.parseType(), location };
        }
        case Keyword.RECORD: {
          this.advance();
          const fields: FieldDecl[] = [];
          while (!this.checkKeyword(Keyword.END) && !this.current.isEOF) {
            const names = this.parseIdentifierList();
            this.expectSymbol(SymbolToken.COLON);
            const type = this.parseType();
            fields.push({ names, type });
            this.expectSymbol(SymbolToken.SEMICOLON);
          }
          this.expectKeyword(Keyword.END);
          return { tag: 'record', fields, location };
        }
        default:
          break;
      }
    } else if (k.tag === 'symbol' && k.value === SymbolToken.CARET) {
      this.advance();
      return { tag: 'pointer', target: this.parseType(), location };
    } else if (k.tag === 'identifier') {
      const name = k.value;
      this.advance();
      return { tag: 'named', name, location };
    }

    throw MPWinError.syntax(
      'The first word in each type definition must be an identifier or one of the following: ARRAY, RECORD, ^, CHANNEL.',
      this.current.location
    );
  }

  private parseStatementList(terminators: Keyword[], stopAtCaseLabel = false): Statement[] {
    const statements: Statement[] = [];
    while (!this.current.isEOF) {
      if (terminators.some((t) => this.checkKeyword(t))) break;
      if (stopAtCaseLabel && (this.checkKeyword(Keyword.ELSE) || this.isCaseLabelBoundary)) break;
      if (this.matchSymbol(SymbolToken.SEMICOLON)) continue;

      statements.push(this.parseStatement());
      if (this.current.isEOF || terminators.some((t) => this.checkKeyword(t))) break;
      this.expectSymbol(SymbolToken.SEMICOLON);
    }
    return statements;
  }

  private get isCaseLabelBoundary(): boolean {
    return (
      (this.isCaseLabelStart() || this.checkSymbol(SymbolToken.MINUS)) &&
      this.peek(1).isSymbol(SymbolToken.COLON)
    );
  }

  private parseStatement(): Statement {
    const location = this.current.location;
    if (this.checkSymbol(SymbolToken.SEMICOLON)) {
      return { tag: 'empty', location };
    }

    const k = this.current.kind;
    if (k.tag === 'keyword') {
      switch (k.value) {
        case Keyword.BEGIN: {
          this.advance();
          const statements = this.parseStatementList([Keyword.END]);
          this.expectKeyword(Keyword.END);
          return { tag: 'compound', statements, location };
        }
        case Keyword.VAR: {
          this.advance();
          const locals: VarDecl[] = [];
          while (!this.checkKeyword(Keyword.BEGIN) && !this.current.isEOF) {
            locals.push(...this.parseVarGroup());
          }
          this.expectKeyword(Keyword.BEGIN);
          const statements = this.parseStatementList([Keyword.END]);
          this.expectKeyword(Keyword.END);
          return {
            tag: 'compound',
            statements: [{ tag: 'declarationBlock', decls: locals, location }, ...statements],
            location,
          };
        }
        case Keyword.IF: {
          this.advance();
          const condition = this.parseExpression();
          this.expectKeyword(Keyword.THEN);
          const thenBranch = this.parseStatement();
          const elseBranch = this.matchKeyword(Keyword.ELSE) ? this.parseStatement() : null;
          return { tag: 'if', condition, thenBranch, elseBranch, location };
        }
        case Keyword.WHILE: {
          this.advance();
          const condition = this.parseExpression();
          this.expectKeyword(Keyword.DO);
          return { tag: 'while', condition, body: this.parseStatement(), location };
        }
        case Keyword.REPEAT: {
          this.advance();
          const body = this.parseStatementList([Keyword.UNTIL]);
          this.expectKeyword(Keyword.UNTIL);
          const condition = this.parseExpression();
          return { tag: 'repeat', body, condition, location };
        }
        case Keyword.FOR:
          return this.parseFor(location);
        case Keyword.FORALL:
          return this.parseForall(location);
        case Keyword.CASE:
          return this.parseCase(location);
        case Keyword.WITH: {
          this.advance();
          const target = this.parseExpression();
          this.expectKeyword(Keyword.DO);
          return { tag: 'with', target, body: this.parseStatement(), location };
        }
        case Keyword.FORK: {
          this.advance();
          return { tag: 'fork', spawn: this.parseSpawn(), location };
        }
        case Keyword.JOIN:
          this.advance();
          return { tag: 'join', location };
        case Keyword.PORT: {
          this.advance();
          const ports = this.parsePortList();
          return { tag: 'port', ports, body: this.parseStatement(), location };
        }
        case Keyword.DURATION: {
          this.advance();
          this.expectSymbol(SymbolToken.LPAREN);
          const value = this.parseExpression();
          this.expectSymbol(SymbolToken.RPAREN);
          return { tag: 'duration', value, location };
        }
        case Keyword.LOCK: {
          this.advance();
          this.expectSymbol(SymbolToken.LPAREN);
          const target = this.parseExpression();
          this.expectSymbol(SymbolToken.RPAREN);
          return { tag: 'lock', target, location };
        }
        case Keyword.UNLOCK: {
          this.advance();
          this.expectSymbol(SymbolToken.LPAREN);
          const target = this.parseExpression();
          this.expectSymbol(SymbolToken.RPAREN);
          return { tag: 'unlock', target, location };
        }
        case Keyword.SEQOFF:
          this.advance();
          return { tag: 'seqoff', location };
        case Keyword.SEQON:
          this.advance();
          return { tag: 'seqon', location };
        case Keyword.READ:
        case Keyword.READLN: {
          const newline = this.current.isKeyword(Keyword.READLN);
          this.advance();
          const targets = this.parseReadList();
          return { tag: 'read', targets, newline, location };
        }
        case Keyword.WRITE:
        case Keyword.WRITELN: {
          const newline = this.current.isKeyword(Keyword.WRITELN);
          this.advance();
          const items = this.checkSymbol(SymbolToken.LPAREN) ? this.parseWriteReadList() : [];
          return { tag: 'write', items, newline, location };
        }
        case Keyword.NEW: {
          this.advance();
          this.expectSymbol(SymbolToken.LPAREN);
          const target = this.parseExpression();
          this.expectSymbol(SymbolToken.RPAREN);
          return { tag: 'pointerNew', target, location };
        }
        case Keyword.DISPOSE: {
          this.advance();
          this.expectSymbol(SymbolToken.LPAREN);
          const target = this.parseExpression();
          this.expectSymbol(SymbolToken.RPAREN);
          return { tag: 'pointerDispose', target, location };
        }
        case Keyword.END:
          return { tag: 'empty', location };
        default:
          break;
      }
    } else if (k.tag === 'symbol' && k.value === SymbolToken.AT) {
      this.advance();
      const processor = this.parseExpression();
      const spawn = this.parseSpawn();
      return { tag: 'allocate', processor, spawn, location };
    }

    const expression = this.parseExpression();
    const compoundOp = Parser.compoundAssignment(this.current);
    if (compoundOp !== null) {
      this.advance();
      const value = this.parseExpression();
      return {
        tag: 'assignment',
        target: expression,
        value: { tag: 'binary', op: compoundOp, lhs: expression, rhs: value, location },
        location,
      };
    }
    if (this.checkSymbol(SymbolToken.ASSIGN)) {
      this.advance();
      const value = this.parseExpression();
      return { tag: 'assignment', target: expression, value, location };
    }
    if (expression.tag === 'identifier') {
      return {
        tag: 'procedureCall',
        callee: { tag: 'call', name: expression.name, args: [], location: expression.location },
        location,
      };
    }
    return { tag: 'procedureCall', callee: expression, location };
  }

  private static compoundAssignment(token: Token): string | null {
    if (token.kind.tag !== 'symbol') return null;
    switch (token.kind.value) {
      case SymbolToken.PLUS_ASSIGN:
        return '+';
      case SymbolToken.MINUS_ASSIGN:
        return '-';
      case SymbolToken.STAR_ASSIGN:
        return '*';
      case SymbolToken.SLASH_ASSIGN:
        return '/';
      default:
        return null;
    }
  }

  private parseReadList(): Expression[] {
    this.expectSymbol(SymbolToken.LPAREN);
    const targets: Expression[] = [];
    if (!this.checkSymbol(SymbolToken.RPAREN)) {
      do {
        const expr = this.parseExpression();
        if (this.matchSymbol(SymbolToken.COLON)) {
          this.parseExpression();
        }
        targets.push(expr);
      } while (this.matchSymbol(SymbolToken.COMMA));
    }
    this.expectSymbol(SymbolToken.RPAREN);
    return targets;
  }

  private parseSpawn(): ProcessSpawn {
    let processor: Expression | null = null;
    let ports: Expression[] = [];
    let parenthesized = false;

    if (this.checkSymbol(SymbolToken.LPAREN)) {
      const next = this.peek(1);
      if (next.isSymbol(SymbolToken.AT) || next.isKeyword(Keyword.PORT)) {
        this.advance();
        parenthesized = true;
      }
    }

    if (this.checkSymbol(SymbolToken.AT)) {
      this.advance();
      if (this.checkSymbol(SymbolToken.LPAREN)) {
        this.advance();
        processor = this.parseExpression();
        this.expectSymbol(SymbolToken.RPAREN);
      } else {
        processor = this.parseExpression();
      }
    }

    if (this.checkKeyword(Keyword.PORT)) {
      this.advance();
      ports = this.parsePortList();
    }

    if (parenthesized) {
      this.expectSymbol(SymbolToken.RPAREN);
    }

    return { processor, ports, body: this.parseStatement() };
  }

  private parsePortList(): Expression[] {
    const ports: Expression[] = [];
    do {
      ports.push(this.parseExpression());
    } while (this.matchSymbol(SymbolToken.SEMICOLON));
    return ports;
  }

  private parseFor(location: SourceLocation): Statement {
    this.expectKeyword(Keyword.FOR);
    const variable = this.expectIdentifier();
    this.expectSymbol(SymbolToken.ASSIGN);
    const initial = this.parseExpression();
    let ascending = true;
    if (this.matchKeyword(Keyword.DOWNTO)) {
      ascending = false;
    } else {
      this.expectKeyword(Keyword.TO);
    }
    const finalExpr = this.parseExpression();
    this.expectKeyword(Keyword.DO);
    const body = this.parseStatement();
    return { tag: 'for', variable, initial, final: finalExpr, ascending, body, location };
  }

  private parseForall(location: SourceLocation): Statement {
    this.expectKeyword(Keyword.FORALL);
    const variable = this.expectIdentifier();
    this.expectSymbol(SymbolToken.ASSIGN);
    const initial = this.parseExpression();
    this.expectKeyword(Keyword.TO);
    const finalExpr = this.parseExpression();
    let grouping: Expression | null = null;
    if (this.matchKeyword(Keyword.GROUPING)) {
      grouping = this.parseExpression();
    }
    this.expectKeyword(Keyword.DO);
    const spawn = this.parseSpawn();
    let forallBody = spawn.body;
    if (spawn.ports.length > 0) {
      forallBody = { tag: 'port', ports: spawn.ports, body: forallBody, location };
    }
    if (spawn.processor !== null) {
      forallBody = {
        tag: 'allocate',
        processor: spawn.processor,
        spawn: { processor: null, ports: [], body: forallBody },
        location,
      };
    }
    const header: ForallHeader = {
      indexVariable: variable,
      initial,
      final: finalExpr,
      grouping,
    };
    return { tag: 'forall', header, body: forallBody, location };
  }

  private parseCase(location: SourceLocation): Statement {
    this.expectKeyword(Keyword.CASE);
    const subject = this.parseExpression();
    this.expectKeyword(Keyword.OF);
    const branches: Array<{ label: Expression | null; statements: Statement[] }> = [];

    while (this.isCaseLabelStart() || this.checkSymbol(SymbolToken.MINUS)) {
      const labels: Expression[] = [];
      do {
        if (this.current.isSymbol(SymbolToken.MINUS)) {
          const negLoc = this.current.location;
          this.advance();
          if (this.current.kind.tag !== 'integerLiteral') {
            throw MPWinError.syntax('UNDEFINED CASE', negLoc);
          }
          const magnitude = this.current.kind.value;
          this.advance();
          labels.push({ tag: 'integerLiteral', value: -magnitude, location: negLoc });
        } else {
          labels.push(this.parseExpression());
        }
      } while (this.matchSymbol(SymbolToken.COMMA));
      this.expectSymbol(SymbolToken.COLON);

      const stmts = this.parseStatementList([Keyword.END], true);
      for (const label of labels) {
        branches.push({ label, statements: stmts });
      }
    }

    let elseStatements: Statement[] | null = null;
    if (this.matchKeyword(Keyword.ELSE)) {
      elseStatements = this.parseStatementList([Keyword.END]);
    }
    this.expectKeyword(Keyword.END);
    if (elseStatements !== null) {
      branches.push({ label: null, statements: elseStatements });
    }
    return { tag: 'case', subject, branches, location };
  }

  private isCaseLabelStart(): boolean {
    const k = this.current.kind;
    return (
      k.tag === 'integerLiteral' ||
      k.tag === 'stringLiteral' ||
      k.tag === 'identifier' ||
      (k.tag === 'keyword' && k.value === Keyword.NIL)
    );
  }

  private parseWriteReadList(): WriteItem[] {
    this.expectSymbol(SymbolToken.LPAREN);
    const items: WriteItem[] = [];
    if (!this.checkSymbol(SymbolToken.RPAREN)) {
      do {
        const value = this.parseExpression();
        let width: Expression | null = null;
        let decimals: Expression | null = null;
        if (this.checkSymbol(SymbolToken.COLON)) {
          this.advance();
          width = this.parseExpression();
          if (this.checkSymbol(SymbolToken.COLON)) {
            this.advance();
            decimals = this.parseExpression();
          }
        }
        items.push({ value, width, decimals });
      } while (this.matchSymbol(SymbolToken.COMMA));
    }
    this.expectSymbol(SymbolToken.RPAREN);
    return items;
  }

  parseExpression(): Expression {
    return this.parseLevel(0);
  }

  private parseLevel(level: number): Expression {
    if (level >= PRECEDENCE_TABLE.length) return this.parseUnary();
    let left = this.parseLevel(level + 1);
    let didMatchRelational = false;
    while (true) {
      const op = PRECEDENCE_TABLE[level].find((candidate) =>
        matchesBinaryOp(this.current, candidate)
      );
      if (!op) break;
      if (level === 2 && didMatchRelational) {
        throw MPWinError.syntax(
          'Relational operators cannot be chained without parentheses.',
          this.current.location
        );
      }
      const location = this.current.location;
      this.advance();
      const right = this.parseLevel(level + 1);
      left = { tag: 'binary', op: op.text, lhs: left, rhs: right, location };
      if (level === 2) didMatchRelational = true;
    }
    return left;
  }

  private parseUnary(): Expression {
    const location = this.current.location;
    const k = this.current.kind;
    if (k.tag === 'symbol') {
      if (k.value === SymbolToken.PLUS) {
        this.advance();
        return this.parseUnary();
      }
      if (k.value === SymbolToken.MINUS) {
        this.advance();
        return { tag: 'unary', op: '-', inner: this.parseUnary(), location };
      }
      if (k.value === SymbolToken.CARET) {
        this.advance();
        return this.parsePostfix({
          tag: 'dereference',
          inner: this.parseUnary(),
          location,
        });
      }
      if (k.value === SymbolToken.AT) {
        this.advance();
        return { tag: 'identifier', name: '@', location };
      }
    } else if (k.tag === 'keyword' && k.value === Keyword.NOT) {
      this.advance();
      return { tag: 'unary', op: 'not', inner: this.parseUnary(), location };
    }
    return this.parsePrimary();
  }

  private parsePostfix(expression: Expression): Expression {
    const state = { pos: this.position };
    const result = Parser.applyPostfix(expression, this.tokens, state);
    this.position = state.pos;
    return result;
  }

  private parsePrimary(): Expression {
    const location = this.current.location;
    const k = this.current.kind;
    if (k.tag === 'integerLiteral') {
      this.advance();
      return { tag: 'integerLiteral', value: k.value, location };
    }
    if (k.tag === 'realLiteral') {
      this.advance();
      return { tag: 'realLiteral', value: k.value, location };
    }
    if (k.tag === 'stringLiteral') {
      this.advance();
      return { tag: 'stringLiteral', value: k.value, location };
    }
    if (k.tag === 'keyword') {
      switch (k.value) {
        case Keyword.TRUE:
          this.advance();
          return { tag: 'booleanLiteral', value: true, location };
        case Keyword.FALSE:
          this.advance();
          return { tag: 'booleanLiteral', value: false, location };
        case Keyword.NIL:
          this.advance();
          return { tag: 'nilLiteral', location };
        case Keyword.SELF_FN:
          this.advance();
          return { tag: 'builtinCall', builtin: 'selfProcess', args: [], location };
        case Keyword.MYID:
          this.advance();
          return { tag: 'builtinCall', builtin: 'myid', args: [], location };
        case Keyword.CLOCK:
          this.advance();
          return { tag: 'builtinCall', builtin: 'clock', args: [], location };
        case Keyword.SEQTIME:
          this.advance();
          return { tag: 'builtinCall', builtin: 'seqtime', args: [], location };
        case Keyword.ABS:
        case Keyword.SQR:
        case Keyword.ODD:
        case Keyword.CHR:
        case Keyword.ORD:
        case Keyword.SUCC:
        case Keyword.PRED:
        case Keyword.ROUND:
        case Keyword.TRUNC:
        case Keyword.SIN:
        case Keyword.COS:
        case Keyword.EXP:
        case Keyword.LN:
        case Keyword.SQRT:
        case Keyword.ARCTAN:
        case Keyword.EOF:
        case Keyword.EOLN: {
          const builtin = this.parseBuiltin();
          const args: Expression[] = [];
          if (this.matchSymbol(SymbolToken.LPAREN)) {
            if (!this.checkSymbol(SymbolToken.RPAREN)) {
              do {
                args.push(this.parseExpression());
              } while (this.matchSymbol(SymbolToken.COMMA));
            }
            this.expectSymbol(SymbolToken.RPAREN);
          } else if (builtin !== 'eof' && builtin !== 'eoln') {
            throw MPWinError.syntax(
              'A built-in function argument in parentheses was expected.',
              location
            );
          }
          return { tag: 'builtinCall', builtin, args, location };
        }
        default:
          break;
      }
    }
    if (k.tag === 'symbol' && k.value === SymbolToken.LPAREN) {
      this.advance();
      const inner = this.parseExpression();
      this.expectSymbol(SymbolToken.RPAREN);
      return this.parsePostfix(inner);
    }
    if (k.tag === 'identifier') {
      const name = k.value;
      this.advance();
      if (this.checkSymbol(SymbolToken.LPAREN)) {
        this.advance();
        const args: Argument[] = [];
        if (!this.checkSymbol(SymbolToken.RPAREN)) {
          do {
            let isVar = false;
            if (this.matchKeyword(Keyword.VAR)) {
              isVar = true;
            } else {
              this.matchKeyword(Keyword.CONST);
            }
            const value = this.parseExpression();
            args.push({ isVar, value });
          } while (
            this.matchSymbol(SymbolToken.COMMA) ||
            this.matchSymbol(SymbolToken.SEMICOLON)
          );
        }
        this.expectSymbol(SymbolToken.RPAREN);
        return { tag: 'call', name, args, location };
      }
      return this.parsePostfix({ tag: 'identifier', name, location });
    }

    throw MPWinError.syntax('Error in the indicated expression.', location);
  }

  private parseBuiltin(): Builtin {
    if (this.current.kind.tag !== 'keyword') {
      throw MPWinError.syntax('Error in the indicated expression.', this.current.location);
    }
    const kw = this.current.kind.value;
    this.advance();
    switch (kw) {
      case Keyword.ABS: return 'abs';
      case Keyword.SQR: return 'sqr';
      case Keyword.ODD: return 'odd';
      case Keyword.CHR: return 'chr';
      case Keyword.ORD: return 'ord';
      case Keyword.SUCC: return 'succ';
      case Keyword.PRED: return 'pred';
      case Keyword.ROUND: return 'round';
      case Keyword.TRUNC: return 'trunc';
      case Keyword.SIN: return 'sin';
      case Keyword.COS: return 'cos';
      case Keyword.EXP: return 'exp';
      case Keyword.LN: return 'ln';
      case Keyword.SQRT: return 'sqrt';
      case Keyword.ARCTAN: return 'arctan';
      case Keyword.EOF: return 'eof';
      case Keyword.EOLN: return 'eoln';
      default:
        throw MPWinError.syntax('Error in the indicated expression.', this.current.location);
    }
  }

  static applyPostfix(
    expression: Expression,
    tokens: Token[],
    state: { pos: number }
  ): Expression {
    let result = expression;
    while (true) {
      const tok = state.pos < tokens.length ? tokens[state.pos] : undefined;
      if (tok && tok.isSymbol(SymbolToken.DOT)) {
        const next = state.pos + 1 < tokens.length ? tokens[state.pos + 1] : undefined;
        if (next && next.kind.tag === 'identifier') {
          state.pos += 2;
          result = {
            tag: 'fieldAccess',
            base: result,
            field: next.kind.value,
            location: next.location,
          };
          continue;
        }
        return result;
      }
      if (tok && tok.isSymbol(SymbolToken.LBRACKET)) {
        const location = tok.location;
        const inner = Parser.fromTokens(tokens, state.pos + 1);
        const indices = inner.parseIndexList();
        if (!inner.current.isSymbol(SymbolToken.RBRACKET)) {
          throw MPWinError.syntax('A semicolon ";" was expected but not found.', location);
        }
        state.pos = inner.position + 1;
        result = { tag: 'index', base: result, indices, location };
        continue;
      }
      if (tok && tok.isSymbol(SymbolToken.CARET)) {
        const location = tok.location;
        state.pos += 1;
        result = { tag: 'dereference', inner: result, location };
        continue;
      }
      if (tok && tok.isSymbol(SymbolToken.QUESTION)) {
        const location = tok.location;
        state.pos += 1;
        result = { tag: 'unary', op: 'chan?', inner: result, location };
        continue;
      }
      return result;
    }
  }

  private parseIndexList(): Expression[] {
    const indices: Expression[] = [];
    do {
      indices.push(this.parseExpression());
    } while (this.matchSymbol(SymbolToken.COMMA));
    return indices;
  }
}
