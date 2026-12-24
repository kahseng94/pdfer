"""Arithmetic and scientific calculations on local input."""

import ast
import math
import re
from decimal import Decimal as D
from fractions import Fraction

from pdfer.developer.model import Tool, area, choice, field_spec as f, table

from ._common import dec, display, number, numbers


def percent(v):
    a, b = dec(v, "a"), dec(v, "b")
    op = v.text("operation")
    if op == "A percent of B":
        return display(a * b / 100)
    if op == "A as a percent of B":
        if not b:
            raise ValueError("The reference value B must be nonzero.")
        return display(100 * a / b) + "%"
    if op == "Change from A to B":
        if not a:
            raise ValueError("A percentage change requires a nonzero starting value.")
        return display(100 * (b - a) / abs(a)) + "%"
    average = (abs(a) + abs(b)) / 2
    return display(100 * abs(a - b) / average if average else D(0)) + "%"


def change(v):
    start, end = dec(v, "start"), dec(v, "end")
    if not start:
        raise ValueError("A percentage change requires a nonzero starting value.")
    return table(
        ["Measure", "Value"],
        [
            ("Absolute change", display(end - start)),
            ("Percentage change", display((end - start) / abs(start) * 100) + "%"),
            ("Direction", "Increase" if end > start else "Decrease" if end < start else "Unchanged"),
        ],
    )


def frac(text):
    if len(text) > 120:
        raise ValueError("Use a fraction of at most 120 characters.")
    try:
        return Fraction(text.strip())
    except (ValueError, ZeroDivisionError):
        raise ValueError("Enter a decimal or a fraction such as 3/4, with a nonzero denominator.") from None


def ratio_pair(a, b):
    if not a and not b:
        raise ValueError("A ratio of two zeros is undefined.")
    common = math.lcm(a.denominator, b.denominator)
    left, right = int(a * common), int(b * common)
    divisor = math.gcd(left, right) * (-1 if right < 0 else 1)
    return f"{left // divisor}:{right // divisor}"


def ratio(v):
    a, b = frac(v.text("a")), frac(v.text("b"))
    rows = [("Simplified ratio", ratio_pair(a, b))]
    if v.text("c").strip():
        c = frac(v.text("c"))
        if not a:
            raise ValueError("A must be nonzero to solve for the fourth term.")
        rows.append(("D in A:B = C:D", str(b * c / a)))
    return table(["Measure", "Value"], rows)


def proportion(v):
    vals = {k: frac(v.text(k)) for k in "abcd" if v.text(k).strip()}
    if len(vals) != 3:
        raise ValueError("Leave exactly one of A, B, C and D empty.")
    key = next(k for k in "abcd" if k not in vals)
    num1, num2, div = {"a": "bcd", "b": "adc", "c": "adb", "d": "bca"}[key]
    if not vals[div]:
        raise ValueError("The missing term is undefined or not unique because its divisor is zero.")
    vals[key] = vals[num1] * vals[num2] / vals[div]
    if not vals["b"] or not vals["d"]:
        raise ValueError("Both ratio denominators must be nonzero.")
    return table(
        ["Measure", "Value"],
        [(key.upper(), str(vals[key])), ("Simplified ratio", ratio_pair(vals["a"], vals["b"]))],
    )


def mean(v, weighted=False):
    vals = numbers(v.text())
    total = sum(vals, D(0))
    if weighted:
        weights = numbers(v.text("weights"))
        if len(weights) != len(vals) or any(w < 0 for w in weights) or not sum(weights):
            raise ValueError("Supply one nonnegative weight per value and a positive total weight.")
        return table(
            ["Measure", "Value"],
            [
                ("Weighted average", display(sum(a * b for a, b in zip(vals, weights)) / sum(weights))),
                ("Total weight", display(sum(weights))),
                ("Values", len(vals)),
            ],
        )
    return table(
        ["Measure", "Value"],
        [("Mean", display(total / len(vals))), ("Sum", display(total)), ("Count", len(vals))],
    )


def factorize(n):
    factors = []
    for divisor in (2, 3):
        while n > 1 and n % divisor == 0:
            factors.append(divisor)
            n //= divisor
    candidate, step = 5, 2
    while candidate * candidate <= n:
        while n % candidate == 0:
            factors.append(candidate)
            n //= candidate
        candidate += step
        step = 6 - step
    if n > 1:
        factors.append(n)
    return factors


def prime(v):
    n = v.number("n", -(10**12), 10**12, integer=True)
    factors = factorize(abs(n))
    candidate = max(2, n + 1)
    if candidate > 2 and candidate % 2 == 0:
        candidate += 1
    while len(factorize(candidate)) != 1:
        candidate += 1 if candidate == 2 else 2
    factor_text = " × ".join(map(str, ([-1] if n < 0 else []) + factors)) or (
        "1" if n == 1 else "Undefined for zero"
    )
    return table(
        ["Property", "Value"],
        [
            ("Prime", "Yes" if n > 1 and factors == [n] else "No"),
            ("Prime factors", factor_text),
            ("Next prime", str(candidate)),
        ],
    )


def integer_list(raw):
    tokens = raw.replace(",", " ").split()
    if not tokens or len(tokens) > 2000 or any(not re.fullmatch(r"[+-]?\d{1,100}", x) for x in tokens):
        raise ValueError("Enter integers of up to 100 digits, separated by commas or spaces.")
    return [int(t) for t in tokens]


def gcd_lcm(v):
    vals = integer_list(v.text())
    lcm = 1
    for n in vals:
        lcm = math.lcm(lcm, n)
        if lcm.bit_length() > 66000:
            raise ValueError("The common multiple exceeds 20,000 digits.")
    return table(
        ["Property", "Value"],
        [("Greatest common divisor", str(math.gcd(*vals))), ("Least common multiple", format(D(lcm), "f"))],
    )


def factorial(v):
    n = v.number("n", 0, 5000, integer=True)
    return format(D(math.factorial(n)), "f")


def exponent(v):
    a = dec(v, "base")
    b = dec(v, "exponent")
    if v.text("mode") == "Nth root":
        if b == 0 or b != int(b):
            raise ValueError("Use a nonzero integer root degree.")
        if a < 0 and int(b) % 2 == 0:
            raise ValueError("An even root of a negative number has no real value.")
        if a == 0 and b < 0:
            raise ValueError("Zero cannot have a negative root degree.")
        return display((-1 if a < 0 else 1) * float(abs(a)) ** (1 / float(b)))
    if not a and b <= 0:
        raise ValueError("Zero requires a positive exponent.")
    if a < 0 and b != int(b):
        raise ValueError("Use an integer exponent for a negative base.")
    if (
        b == int(b)
        and a == int(a)
        and 0 <= b <= 10000
        and (abs(a) <= 1 or float(b) * math.log10(float(abs(a))) < 20000)
    ):
        return format(D(int(a) ** int(b)), "f")
    output = math.pow(float(a), float(b))
    if not math.isfinite(output):
        raise ValueError("Result exceeds the numeric range.")
    return display(output)


def logarithm(v):
    x = v.number("value", 1e-300)
    base = v.number("base", 1e-300)
    if base == 1:
        raise ValueError("The logarithm base must differ from 1.")
    return table(
        ["Function", "Value"],
        [
            (f"log base {base:g}", display(math.log(x, base))),
            ("Natural log", display(math.log(x))),
            ("Binary log", display(math.log2(x))),
        ],
    )


def modulo(v):
    a, b = [integer_list(v.text(k)) for k in ("a", "b")]
    if len(a) != 1 or len(b) != 1 or not b[0]:
        raise ValueError("Enter two integers; the divisor must be nonzero.")
    a, b = a[0], b[0]
    mod = a % abs(b)
    quotient = (abs(a) // abs(b)) * (-1 if (a < 0) != (b < 0) else 1)
    return table(
        ["Convention", "Value"],
        [
            ("Nonnegative modulo", str(mod)),
            ("Euclidean quotient", str((a - mod) // b)),
            ("Truncated quotient", str(quotient)),
            ("Remainder after truncation", str(a - b * quotient)),
        ],
    )


def quadratic(v):
    a, b, c = (v.number(k, -1e100, 1e100) for k in "abc")
    if a == 0:
        if b == 0:
            return "Every value is a solution." if c == 0 else "No solution."
        return "Linear solution x = " + display(-c / b)
    discriminant = b * b - 4 * a * c
    if discriminant == 0:
        roots = [display(-b / (2 * a))]
    elif discriminant > 0:
        q = -0.5 * (b + math.copysign(math.sqrt(discriminant), b))
        roots = [display(x) for x in sorted((q / a, c / q))]
    else:
        real = (-b / (2 * a)) or 0.0
        imag = math.sqrt(-discriminant) / (2 * abs(a))
        roots = [f"{real:.10g} + {imag:.10g}i", f"{real:.10g} − {imag:.10g}i"]
    return table(
        ["Property", "Value"],
        [("Discriminant", display(discriminant)), *[(f"Root {i}", r) for i, r in enumerate(roots, 1)]],
    )


def fraction(v):
    a, b = frac(v.text("a")), frac(v.text("b"))
    op = v.text("operation")
    if op == "Divide" and not b:
        raise ValueError("Cannot divide by a zero fraction.")
    if op == "Add":
        out = a + b
    elif op == "Subtract":
        out = a - b
    elif op == "Multiply":
        out = a * b
    else:
        out = a / b
    return table(
        ["Representation", "Value"],
        [("Simplest form", str(out)), ("Decimal", display(D(out.numerator) / D(out.denominator)))],
    )


def calculate(expression, mode, previous=0.0):
    if len(expression) > 1024:
        raise ValueError("Use an expression of at most 1,024 characters.")
    source = expression.strip().replace("^", "**").replace("×", "*").replace("÷", "/").replace("π", "pi")
    source = re.sub(r"\b(\d+)!", r"factorial(\1)", source)
    try:
        tree = ast.parse(source, mode="eval")
    except (SyntaxError, ValueError):
        raise ValueError("Enter a valid mathematical expression.") from None
    if sum(1 for _ in ast.walk(tree)) > 160:
        raise ValueError("Use a shorter expression.")
    forward = math.radians if mode == "Degrees" else lambda n: n
    reverse = math.degrees if mode == "Degrees" else lambda n: n

    def fact(n):
        if n != int(n) or not 0 <= n <= 170:
            raise ValueError("Use a whole factorial argument from 0 to 170, or open Factorial Calculator.")
        return math.factorial(int(n))

    functions = {
        "sin": lambda n: math.sin(forward(n)),
        "cos": lambda n: math.cos(forward(n)),
        "tan": lambda n: math.tan(forward(n)),
        "asin": lambda n: reverse(math.asin(n)),
        "acos": lambda n: reverse(math.acos(n)),
        "atan": lambda n: reverse(math.atan(n)),
        "sqrt": math.sqrt,
        "abs": abs,
        "ln": math.log,
        "log": math.log10,
        "log10": math.log10,
        "log2": math.log2,
        "exp": math.exp,
        "pow": math.pow,
        "factorial": fact,
        "ceil": math.ceil,
        "floor": math.floor,
    }

    def visit(node):
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            value = float(node.value)
        elif isinstance(node, ast.Name) and node.id in ("pi", "e", "tau", "ans"):
            value = {"pi": math.pi, "e": math.e, "tau": math.tau, "ans": previous}[node.id]
        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            value = visit(node.operand) * (-1 if isinstance(node.op, ast.USub) else 1)
        elif isinstance(node, ast.BinOp):
            a, b = visit(node.left), visit(node.right)
            if isinstance(node.op, ast.Add):
                value = a + b
            elif isinstance(node.op, ast.Sub):
                value = a - b
            elif isinstance(node.op, ast.Mult):
                value = a * b
            elif isinstance(node.op, ast.Div):
                value = a / b
            elif isinstance(node.op, ast.Mod):
                value = a % b
            elif isinstance(node.op, ast.Pow):
                value = math.pow(a, b)
            else:
                raise ValueError("Unsupported arithmetic operator.")
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in functions
            and not node.keywords
        ):
            value = functions[node.func.id](*[visit(arg) for arg in node.args])
        else:
            raise ValueError("Use numbers, arithmetic operators and the listed mathematical functions.")
        if not math.isfinite(value):
            raise ValueError("The result must be finite.")
        return value

    try:
        return visit(tree.body)
    except (ArithmeticError, TypeError) as exc:
        raise ValueError("Undefined operation, unsupported function arguments or numeric overflow.") from exc


TOOLS = [
    Tool(
        "percentage-calculator",
        "Percentage Calculator",
        percent,
        [
            number("a", "A", 20),
            number("b", "B", 80),
            choice(
                "operation",
                "Operation",
                ["A percent of B", "A as a percent of B", "Change from A to B", "Percentage difference"],
            ),
        ],
        "Calculate",
    ),
    Tool(
        "percentage-change",
        "Percentage Change",
        change,
        [number("start", "Starting value", 80), number("end", "Ending value", 100)],
        "Calculate",
        "Percent change uses the absolute starting value as the denominator.",
    ),
    Tool(
        "ratio-calculator",
        "Ratio Calculator",
        ratio,
        [f("a", "A", default="12"), f("b", "B", default="8"), f("c", "C to solve for D (optional)")],
        "Simplify ratio",
    ),
    Tool(
        "proportion-calculator",
        "Proportion Calculator",
        proportion,
        [f("a", "A", default="3"), f("b", "B", default="4"), f("c", "C", default="9"), f("d", "D")],
        "Solve",
        "Enter three values in A:B = C:D and leave the unknown blank.",
    ),
    Tool("average-calculator", "Average Calculator", mean, [area("Numbers", "8, 12, 16")], "Calculate mean"),
    Tool(
        "weighted-average",
        "Weighted Average",
        lambda v: mean(v, True),
        [area("Values", "80, 90"), area("Corresponding weights", "2, 3", "weights")],
        "Calculate weighted mean",
    ),
    Tool(
        "prime-checker",
        "Prime Number Checker",
        prime,
        [number("n", "Integer", 97)],
        "Check prime and factors",
    ),
    Tool("gcd-lcm", "GCD & LCM Calculator", gcd_lcm, [area("Integers", "12, 18, 24")], "Calculate"),
    Tool(
        "factorial-calculator",
        "Factorial Calculator",
        factorial,
        [number("n", "Nonnegative integer", 10)],
        "Calculate factorial",
    ),
    Tool(
        "exponent-calculator",
        "Exponent & Root Calculator",
        exponent,
        [
            number("base", "Base or radicand", 2),
            number("exponent", "Exponent or root degree", 10),
            choice("mode", "Operation", ["Power", "Nth root"]),
        ],
        "Calculate",
    ),
    Tool(
        "logarithm-calculator",
        "Logarithm Calculator",
        logarithm,
        [number("value", "Positive value", 100), number("base", "Base", 10)],
        "Calculate logs",
    ),
    Tool(
        "modulo-calculator",
        "Modulo Calculator",
        modulo,
        [f("a", "Dividend", default="-17"), f("b", "Divisor", default="5")],
        "Calculate",
    ),
    Tool(
        "quadratic-solver",
        "Quadratic Equation Solver",
        quadratic,
        [number("a", "A", 1), number("b", "B", -3), number("c", "C", 2)],
        "Solve",
        "Equation A x² + B x + C = 0.",
    ),
    Tool(
        "fraction-calculator",
        "Fraction Calculator",
        fraction,
        [
            f("a", "First fraction", default="1/2"),
            choice("operation", "Operation", ["Add", "Subtract", "Multiply", "Divide"]),
            f("b", "Second fraction", default="1/3"),
        ],
        "Calculate",
    ),
    Tool(
        "scientific-calculator",
        "Scientific Calculator",
        lambda v: display(calculate(v.text(), v.text("angle"), v.number("ans")), 15),
        [
            f("input", "Expression", default="sqrt(81) + sin(30)"),
            choice("angle", "Angle unit", ["Degrees", "Radians"]),
            number("ans", "Previous answer", 0),
        ],
        "Evaluate",
    ),
]
