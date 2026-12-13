/** Reads a small formula such as "a*sin(b*x) + c". It only does sums: nothing in it is ever run as code. */

type Values = Record<string, number>;
type Node = (values: Values) => number;

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10,
  min: Math.min, max: Math.max, round: Math.round, floor: Math.floor, ceil: Math.ceil,
};
const CONSTANTS: Values = { pi: Math.PI, e: Math.E };
const own = (object: object, name: string) => Object.prototype.hasOwnProperty.call(object, name);

/** Throws when the formula cannot be read or uses a name that is not in `names`. */
export function formula(text: string, names: string[]): Node {
  if (text.length > 300) throw new Error("too long");
  const tokens = text.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[A-Za-z_]\w*|\*\*|\S/g) ?? [];
  let at = 0;
  let depth = 0;
  const take = (token: string) => tokens[at] === token && Boolean(++at);
  const need = (token: string) => {
    if (!take(token)) throw new Error(`expected ${token}`);
  };

  function sum(): Node {
    if (++depth > 40) throw new Error("too deep");
    let left = product();
    for (;;) {
      const a = left;
      if (take("+")) {
        const b = product();
        left = (v) => a(v) + b(v);
      } else if (take("-")) {
        const b = product();
        left = (v) => a(v) - b(v);
      } else {
        depth--;
        return left;
      }
    }
  }
  function product(): Node {
    let left = signed();
    for (;;) {
      const a = left;
      if (take("*")) {
        const b = signed();
        left = (v) => a(v) * b(v);
      } else if (take("/")) {
        const b = signed();
        left = (v) => a(v) / b(v);
      } else return left;
    }
  }
  function signed(): Node {
    if (take("-")) {
      const a = signed();
      return (v) => -a(v);
    }
    take("+");
    return power();
  }
  function power(): Node {
    const base = value();
    if (!take("^") && !take("**")) return base;
    const raised = signed();
    return (v) => base(v) ** raised(v);
  }
  function value(): Node {
    const token = tokens[at++];
    if (token === undefined) throw new Error("ends too soon");
    if (token === "(") {
      const inside = sum();
      need(")");
      return inside;
    }
    if (/^[\d.]/.test(token)) {
      const number = Number(token);
      if (!Number.isFinite(number)) throw new Error("bad number");
      // 2x and 2(x+1) mean times.
      if (tokens[at] === "(" || /^[A-Za-z_]/.test(tokens[at] ?? "")) {
        const next = power();
        return (v) => number * next(v);
      }
      return () => number;
    }
    if (names.includes(token)) return (v) => v[token];
    if (own(FUNCTIONS, token)) {
      need("(");
      const args = [sum()];
      while (take(",")) args.push(sum());
      need(")");
      return (v) => FUNCTIONS[token](...args.map((arg) => arg(v)));
    }
    if (own(CONSTANTS, token)) return () => CONSTANTS[token];
    throw new Error(`unknown name ${token}`);
  }

  const whole = sum();
  if (at < tokens.length) throw new Error(`cannot read ${tokens[at]}`);
  return whole;
}

export function readable(text: string, names: string[]): boolean {
  try {
    formula(text, names);
    return true;
  } catch {
    return false;
  }
}
