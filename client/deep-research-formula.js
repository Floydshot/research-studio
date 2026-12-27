(function (root) {
  'use strict';

  const maxLength = 240;
  const maxTokens = 100;
  const maxDepth = 24;
  const maxPeriods = 120;
  const precedence = new Map([['+', 1], ['-', 1], ['*', 2], ['/', 2], ['^', 3]]);
  const rolling = {
    sum: values => values.reduce((total, value) => total + value, 0),
    avg: values => rolling.sum(values) / values.length,
    median: values => {
      const ordered = values.slice().sort((a, b) => a - b);
      const middle = Math.floor(ordered.length / 2);
      return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
    },
    min: values => Math.min(...values),
    max: values => Math.max(...values)
  };
  const percentage = new Set(['growth', 'cagr', 'pct']);
  const finite = value => typeof value === 'number' && Number.isFinite(value);

  function tokenize(text) {
    if (text.length > maxLength) throw new Error('Gib eine Formel mit höchstens ' + maxLength + ' Zeichen ein.');
    const source = text.trim().replaceAll('−', '-').replaceAll('×', '*').replaceAll('÷', '/');
    if (!source) throw new Error('Gib eine Formel ein.');
    const pattern = /\s+|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?|[A-Za-z_][A-Za-z0-9_]*(?::[0-9]+)?|[+*/^(),\[\]-]/iy;
    const tokens = [];
    let cursor = 0;
    while (cursor < source.length) {
      pattern.lastIndex = cursor;
      const match = pattern.exec(source);
      if (!match) throw new Error('Unbekanntes Zeichen: ' + source[cursor]);
      cursor = pattern.lastIndex;
      if (!match[0].trim()) continue;
      tokens.push(match[0]);
      if (tokens.length > maxTokens) throw new Error('Die Formel ist zu komplex.');
    }
    return tokens;
  }

  function parse(text, knownKeys) {
    if (typeof text !== 'string') throw new Error('Gib eine Formel ein.');
    const tokens = tokenize(text);
    const allowed = new Set(knownKeys);
    const keys = new Set();
    let cursor = 0;
    const peek = () => tokens[cursor] ?? '';
    const read = () => tokens[cursor++] ?? '';
    const accept = token => {
      if (peek() !== token) return false;
      read();
      return true;
    };
    const requireToken = token => {
      if (!accept(token)) throw new Error('Erwartet: ' + token);
    };
    const periods = minimum => {
      const value = Number(/^\d+$/.test(peek()) ? read() : NaN);
      if (!Number.isInteger(value) || value < minimum || value > maxPeriods) {
        throw new Error('Gib eine ganze Periodenzahl von ' + minimum + ' bis ' + maxPeriods + ' ein.');
      }
      return value;
    };

    function call(name, depth) {
      const operator = name.toLowerCase();
      if (!Object.hasOwn(rolling, operator) && !percentage.has(operator) && operator !== 'ttm') {
        throw new Error('Unbekannte Funktion: ' + name);
      }
      const input = expression(1, depth + 1);
      const node = { kind:'call', operator, input };
      if (operator !== 'ttm') {
        requireToken(',');
        if (operator === 'pct') node.denominator = expression(1, depth + 1);
        else node.periods = periods(1);
      }
      requireToken(')');
      return node;
    }

    function term(depth) {
      const token = read();
      if (!token) throw new Error('Die Formel ist unvollständig.');
      if (token === '+' || token === '-') return { kind:'unary', operator:token, input:expression(3, depth + 1) };
      let node;
      if (token === '(') {
        node = expression(1, depth + 1);
        requireToken(')');
      } else if (/^[0-9.]/.test(token)) {
        const value = Number(token);
        if (!finite(value)) throw new Error('Die Zahl ist zu groß.');
        node = { kind:'literal', value };
      } else if (/^[A-Za-z_]/.test(token)) {
        if (accept('(')) node = call(token, depth);
        else {
          if (!allowed.has(token)) throw new Error('Unbekannte Kennzahl: ' + token);
          keys.add(token);
          node = { kind:'metric', key:token };
        }
      } else throw new Error('Unerwartetes Zeichen: ' + token);
      while (accept('[')) {
        node = { kind:'lag', input:node, periods:periods(0) };
        requireToken(']');
      }
      return node;
    }

    function expression(minimum, depth) {
      if (depth > maxDepth) throw new Error('Die Formel ist zu tief verschachtelt.');
      let node = term(depth);
      while (precedence.has(peek()) && precedence.get(peek()) >= minimum) {
        const operator = read();
        const level = precedence.get(operator);
        node = { kind:'binary', operator, left:node, right:expression(operator === '^' ? level : level + 1, depth + 1) };
      }
      return node;
    }

    const ast = expression(1, 0);
    if (peek()) throw new Error('Unerwartetes Zeichen: ' + peek());
    let top = ast;
    while (top.kind === 'lag' || top.kind === 'unary') top = top.input;
    const unit = top.kind === 'call' && percentage.has(top.operator) ? 'percent' : null;
    return { ast, keys:[...keys], unit };
  }

  function evaluate(parsed, rows, valueForRow, interval = 'annual') {
    const quarter = interval === 'quarter' || interval === 'quarterly';
    const periodsPerYear = quarter || interval === 'ttm' ? 4 : 1;
    const days = 86400000;
    const [minPeriodDays, maxPeriodDays] = periodsPerYear === 4 ? [70, 110] : [355, 375];
    let lastDate = NaN;
    let consecutive = 0;
    const coverage = rows.map(row => {
      const date = Date.parse(row?.date ?? row?.periodEnd);
      const distance = (date - lastDate) / days;
      consecutive = Number.isFinite(distance) && (distance < minPeriodDays || distance > maxPeriodDays) ? 1 : consecutive + 1;
      lastDate = date;
      return consecutive;
    });
    const covers = (start, end) => start >= 0 && coverage[end] > end - start;
    const memo = new WeakMap();

    function callAt(node, index) {
      const { operator, input, periods } = node;
      const current = at(input, index);
      if (operator === 'pct') {
        const denominator = at(node.denominator, index);
        return current !== null && denominator !== null && denominator !== 0 ? 100 * current / denominator : null;
      }
      if (operator === 'growth' || operator === 'cagr') {
        if (!covers(index - periods, index)) return null;
        const earlier = at(input, index - periods);
        if (current === null || earlier === null || earlier <= 0) return null;
        return operator === 'growth' ? 100 * (current / earlier - 1)
          : current >= 0 ? 100 * ((current / earlier) ** (periodsPerYear / periods) - 1) : null;
      }
      if (operator === 'ttm' && !quarter) return current;
      const windowSize = operator === 'ttm' ? 4 : periods;
      const first = index - windowSize + 1;
      if (!covers(first, index)) return null;
      const window = Array.from({length:windowSize}, (_, offset) => at(input, first + offset));
      return window.includes(null) ? null : rolling[operator === 'ttm' ? 'sum' : operator](window);
    }

    function valueAt(node, index) {
      switch (node.kind) {
        case 'literal': return node.value;
        case 'metric': return valueForRow(rows[index], node.key);
        case 'lag': return covers(index - node.periods, index) ? at(node.input, index - node.periods) : null;
        case 'unary': {
          const value = at(node.input, index);
          return value === null || node.operator === '+' ? value : -value;
        }
        case 'binary': {
          const left = at(node.left, index), right = at(node.right, index);
          if (left === null || right === null) return null;
          switch (node.operator) {
            case '+': return left + right;
            case '-': return left - right;
            case '*': return left * right;
            case '/': return right === 0 ? null : left / right;
            case '^': return left ** right;
            default: return null;
          }
        }
        case 'call': return callAt(node, index);
        default: return null;
      }
    }

    function at(node, index) {
      if (index < 0 || index >= rows.length) return null;
      let values = memo.get(node);
      if (!values) memo.set(node, values = []);
      if (values[index] === undefined) {
        const computed = valueAt(node, index);
        values[index] = finite(computed) ? computed : null;
      }
      return values[index];
    }
    return rows.map((_, index) => at(parsed.ast, index));
  }

  const formula = Object.freeze({ parse, evaluate });
  if (typeof module !== 'undefined' && module.exports) module.exports = formula;
  else root.TreehouseResearchFormula = formula;
})(globalThis);
