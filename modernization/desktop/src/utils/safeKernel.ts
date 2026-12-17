// Safe, CSP-compliant pure-TypeScript expression compiler for Creative FX custom pixel kernels.
// Supports `const`/`let` bindings, `return [r, g, b, a]`, arithmetic, ternary, comparisons,
// and standard Math.* functions without using `eval` or `new Function` (zero `unsafe-eval`).

export interface KernelVars {
  r: number;
  g: number;
  b: number;
  a: number;
  u: number;
  v: number;
  p: number;
  params?: Record<string, number>;
}

type TokenKind =
  | "num"
  | "id"
  | "op"
  | "punct"
  | "eof";

interface Token {
  kind: TokenKind;
  value: string;
}

type Expr =
  | { type: "num"; value: number }
  | { type: "var"; name: string }
  | { type: "param"; name: string }
  | { type: "unary"; op: string; arg: Expr }
  | { type: "binary"; op: string; left: Expr; right: Expr }
  | { type: "ternary"; cond: Expr; whenTrue: Expr; whenFalse: Expr }
  | { type: "call"; fn: string; args: Expr[] }
  | { type: "array"; items: Expr[] };

interface Statement {
  kind: "assign" | "return";
  name?: string;
  expr: Expr;
}

export interface CompiledPixelKernel {
  evalPixel: (vars: KernelVars) => [number, number, number, number];
}

const MATH_FNS: Record<string, (...args: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sqrt: Math.sqrt,
  pow: Math.pow,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  log: Math.log,
  exp: Math.exp,
  sign: Math.sign,
  trunc: Math.trunc,
  hypot: Math.hypot,
  clamp: (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x)),
  clamp01: (x: number) => Math.max(0, Math.min(1, x)),
  mix: (a: number, b: number, t: number) => a + (b - a) * t,
  lerp: (a: number, b: number, t: number) => a + (b - a) * t,
  smoothstep: (e0: number, e1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0 || 1)));
    return t * t * (3 - 2 * t);
  },
};

const FORBIDDEN_PARAM_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
]);

const MATH_CONSTS: Record<string, number> = {
  PI: Math.PI,
  E: Math.E,
  SQRT2: Math.SQRT2,
  LN2: Math.LN2,
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < n && input[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i + 1 < n && !(input[i] === "*" && input[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(input[i + 1] ?? ""))) {
      let start = i;
      while (i < n && /[0-9.]/.test(input[i])) i++;
      if (i < n && (input[i] === "e" || input[i] === "E")) {
        i++;
        if (i < n && (input[i] === "+" || input[i] === "-")) i++;
        while (i < n && /[0-9]/.test(input[i])) i++;
      }
      tokens.push({ kind: "num", value: input.slice(start, i) });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(input[i])) i++;
      tokens.push({ kind: "id", value: input.slice(start, i) });
      continue;
    }
    const three = input.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ kind: "op", value: three });
      i += 3;
      continue;
    }
    const two = input.slice(i, i + 2);
    if (["<=", ">=", "==", "!=", "&&", "||", "**"].includes(two)) {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>!=?:".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    if ("()[],;.".includes(ch)) {
      tokens.push({ kind: "punct", value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported token '${ch}' in pixel kernel`);
  }
  tokens.push({ kind: "eof", value: "" });
  return tokens;
}

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] ?? { kind: "eof", value: "" };
  }

  private next(): Token {
    const t = this.peek();
    this.pos++;
    return t;
  }

  private expect(kind: TokenKind, value?: string): Token {
    const t = this.next();
    if (t.kind !== kind || (value !== undefined && t.value !== value)) {
      throw new Error(`Expected ${value ?? kind}, got '${t.value || t.kind}'`);
    }
    return t;
  }

  parseProgram(): Statement[] {
    const stmts: Statement[] = [];
    while (this.peek().kind !== "eof") {
      if (this.peek().kind === "punct" && this.peek().value === ";") {
        this.next();
        continue;
      }
      if (this.peek().kind === "id" && (this.peek().value === "const" || this.peek().value === "let" || this.peek().value === "var")) {
        this.next();
        const id = this.expect("id").value;
        if (FORBIDDEN_PARAM_KEYS.has(id)) {
          throw new Error(`Disallowed variable name '${id}'`);
        }
        this.expect("op", "=");
        const expr = this.parseTernary();
        if (this.peek().kind === "punct" && this.peek().value === ";") this.next();
        stmts.push({ kind: "assign", name: id, expr });
        continue;
      }
      if (this.peek().kind === "id" && this.peek().value === "return") {
        this.next();
        const expr = this.parseTernary();
        if (this.peek().kind === "punct" && this.peek().value === ";") this.next();
        stmts.push({ kind: "return", expr });
        continue;
      }
      if (this.peek().kind === "id" && this.peek(1).kind === "op" && this.peek(1).value === "=") {
        const id = this.next().value;
        if (FORBIDDEN_PARAM_KEYS.has(id)) {
          throw new Error(`Disallowed variable name '${id}'`);
        }
        this.next();
        const expr = this.parseTernary();
        if (this.peek().kind === "punct" && this.peek().value === ";") this.next();
        stmts.push({ kind: "assign", name: id, expr });
        continue;
      }
      const expr = this.parseTernary();
      if (this.peek().kind === "punct" && this.peek().value === ";") this.next();
      stmts.push({ kind: "return", expr });
    }
    if (!stmts.some((s) => s.kind === "return")) {
      throw new Error("Kernel must return [r, g, b, a]");
    }
    return stmts;
  }

  private parseTernary(): Expr {
    const cond = this.parseOr();
    if (this.peek().kind === "op" && this.peek().value === "?") {
      this.next();
      const whenTrue = this.parseTernary();
      this.expect("op", ":");
      const whenFalse = this.parseTernary();
      return { type: "ternary", cond, whenTrue, whenFalse };
    }
    return cond;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.peek().kind === "op" && this.peek().value === "||") {
      const op = this.next().value;
      left = { type: "binary", op, left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEquality();
    while (this.peek().kind === "op" && this.peek().value === "&&") {
      const op = this.next().value;
      left = { type: "binary", op, left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseCompare();
    while (this.peek().kind === "op" && ["==", "===", "!=", "!=="].includes(this.peek().value)) {
      const op = this.next().value;
      left = { type: "binary", op, left, right: this.parseCompare() };
    }
    return left;
  }

  private parseCompare(): Expr {
    let left = this.parseAdd();
    while (this.peek().kind === "op" && ["<", "<=", ">", ">="].includes(this.peek().value)) {
      const op = this.next().value;
      left = { type: "binary", op, left, right: this.parseAdd() };
    }
    return left;
  }

  private parseAdd(): Expr {
    let left = this.parseMul();
    while (this.peek().kind === "op" && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.next().value;
      left = { type: "binary", op, left, right: this.parseMul() };
    }
    return left;
  }

  private parseMul(): Expr {
    let left = this.parsePow();
    while (this.peek().kind === "op" && ["*", "/", "%"].includes(this.peek().value)) {
      const op = this.next().value;
      left = { type: "binary", op, left, right: this.parsePow() };
    }
    return left;
  }

  private parsePow(): Expr {
    const left = this.parseUnary();
    if (this.peek().kind === "op" && this.peek().value === "**") {
      this.next();
      return { type: "binary", op: "**", left, right: this.parsePow() };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.peek().kind === "op" && ["-", "+", "!"].includes(this.peek().value)) {
      const op = this.next().value;
      return { type: "unary", op, arg: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): Expr {
    const t = this.peek();
    if (t.kind === "num") {
      this.next();
      const value = Number(t.value);
      if (!Number.isFinite(value)) throw new Error(`Invalid number '${t.value}'`);
      return { type: "num", value };
    }
    if (t.kind === "punct" && t.value === "(") {
      this.next();
      const expr = this.parseTernary();
      this.expect("punct", ")");
      return expr;
    }
    if (t.kind === "punct" && t.value === "[") {
      this.next();
      const items: Expr[] = [];
      if (!(this.peek().kind === "punct" && this.peek().value === "]")) {
        items.push(this.parseTernary());
        while (this.peek().kind === "punct" && this.peek().value === ",") {
          this.next();
          if (this.peek().kind === "punct" && this.peek().value === "]") break;
          items.push(this.parseTernary());
        }
      }
      this.expect("punct", "]");
      return { type: "array", items };
    }
    if (t.kind === "id") {
      this.next();
      if (t.value === "params" && this.peek().kind === "punct" && this.peek().value === ".") {
        this.next();
        const prop = this.expect("id").value;
        if (FORBIDDEN_PARAM_KEYS.has(prop)) {
          throw new Error(`Disallowed parameter identifier '${prop}'`);
        }
        return { type: "param", name: prop };
      }
      if (t.value === "Math" && this.peek().kind === "punct" && this.peek().value === ".") {
        this.next();
        const prop = this.expect("id").value;
        if (this.peek().kind === "punct" && this.peek().value === "(") {
          if (!MATH_FNS[prop]) throw new Error(`Unsupported Math.${prop}()`);
          return { type: "call", fn: prop, args: this.parseArgs() };
        }
        if (prop in MATH_CONSTS) {
          return { type: "num", value: MATH_CONSTS[prop] };
        }
        throw new Error(`Unsupported Math.${prop}`);
      }
      if (this.peek().kind === "punct" && this.peek().value === "(") {
        if (!MATH_FNS[t.value]) {
          throw new Error(`Unsupported function '${t.value}()' — only safe Math helpers are permitted`);
        }
        return { type: "call", fn: t.value, args: this.parseArgs() };
      }
      if (t.value === "true") return { type: "num", value: 1 };
      if (t.value === "false") return { type: "num", value: 0 };
      return { type: "var", name: t.value };
    }
    throw new Error(`Unexpected token '${t.value || t.kind}'`);
  }

  private parseArgs(): Expr[] {
    this.expect("punct", "(");
    const args: Expr[] = [];
    if (!(this.peek().kind === "punct" && this.peek().value === ")")) {
      args.push(this.parseTernary());
      while (this.peek().kind === "punct" && this.peek().value === ",") {
        this.next();
        args.push(this.parseTernary());
      }
    }
    this.expect("punct", ")");
    return args;
  }
}

function evalExpr(
  expr: Expr,
  env: Record<string, number>,
  params: Record<string, number>
): number | number[] {
  switch (expr.type) {
    case "num":
      return expr.value;
    case "var": {
      if (!Object.prototype.hasOwnProperty.call(env, expr.name)) {
        throw new Error(`Unknown variable '${expr.name}'`);
      }
      return env[expr.name];
    }
    case "param": {
      if (FORBIDDEN_PARAM_KEYS.has(expr.name)) {
        throw new Error(`Disallowed parameter identifier '${expr.name}'`);
      }
      if (!Object.prototype.hasOwnProperty.call(params, expr.name)) {
        return 0;
      }
      const v = Number(params[expr.name]);
      return Number.isFinite(v) ? v : 0;
    }
    case "unary": {
      const v = Number(evalExpr(expr.arg, env, params));
      if (expr.op === "-") return -v;
      if (expr.op === "+") return +v;
      return v ? 0 : 1;
    }
    case "binary": {
      if (expr.op === "&&") {
        const l = Number(evalExpr(expr.left, env, params));
        return l ? Number(evalExpr(expr.right, env, params)) : 0;
      }
      if (expr.op === "||") {
        const l = Number(evalExpr(expr.left, env, params));
        return l ? l : Number(evalExpr(expr.right, env, params));
      }
      const l = Number(evalExpr(expr.left, env, params));
      const r = Number(evalExpr(expr.right, env, params));
      switch (expr.op) {
        case "+": return l + r;
        case "-": return l - r;
        case "*": return l * r;
        case "/": return r === 0 ? 0 : l / r;
        case "%": return r === 0 ? 0 : l % r;
        case "**": return Math.pow(l, r);
        case "<": return l < r ? 1 : 0;
        case "<=": return l <= r ? 1 : 0;
        case ">": return l > r ? 1 : 0;
        case ">=": return l >= r ? 1 : 0;
        case "==":
        case "===": return l === r ? 1 : 0;
        case "!=":
        case "!==": return l !== r ? 1 : 0;
        default: return 0;
      }
    }
    case "ternary": {
      const c = Number(evalExpr(expr.cond, env, params));
      return c ? evalExpr(expr.whenTrue, env, params) : evalExpr(expr.whenFalse, env, params);
    }
    case "call": {
      const fn = MATH_FNS[expr.fn];
      const args = expr.args.map((a) => Number(evalExpr(a, env, params)));
      return fn(...args);
    }
    case "array":
      return expr.items.map((item) => Number(evalExpr(item, env, params)));
  }
}

export function compilePixelKernel(source: string): CompiledPixelKernel {
  const tokens = tokenize(source);
  const stmts = new Parser(tokens).parseProgram();
  return {
    evalPixel(vars: KernelVars): [number, number, number, number] {
      const env: Record<string, number> = {
        r: vars.r,
        g: vars.g,
        b: vars.b,
        a: vars.a,
        u: vars.u,
        v: vars.v,
        p: vars.p,
      };
      const params = vars.params ?? {};
      for (const stmt of stmts) {
        if (stmt.kind === "assign" && stmt.name) {
          if (FORBIDDEN_PARAM_KEYS.has(stmt.name)) {
            throw new Error(`Disallowed variable name '${stmt.name}'`);
          }
          const val = evalExpr(stmt.expr, env, params);
          env[stmt.name] = Array.isArray(val) ? (val[0] ?? 0) : val;
        } else if (stmt.kind === "return") {
          const out = evalExpr(stmt.expr, env, params);
          if (!Array.isArray(out) || out.length < 3) {
            throw new Error("Kernel must return an array [r, g, b, a]");
          }
          return [
            Number.isFinite(out[0]) ? out[0] : vars.r,
            Number.isFinite(out[1]) ? out[1] : vars.g,
            Number.isFinite(out[2]) ? out[2] : vars.b,
            Number.isFinite(out[3]) ? out[3] : vars.a,
          ];
        }
      }
      return [vars.r, vars.g, vars.b, vars.a];
    },
  };
}
