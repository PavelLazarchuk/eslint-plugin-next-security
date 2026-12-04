import type { AstNode } from '../types';

const SKIP_KEYS = new Set([
    'parent',
    'loc',
    'range',
    'start',
    'end',
    'tokens',
    'comments',
    'leadingComments',
    'trailingComments',
]);

/** ESLint's published AST types are narrower than the structural nodes this plugin walks. */
export function asNode(value: unknown): AstNode {
    return value as AstNode;
}

export function isNode(value: unknown): value is AstNode {
    return (
        typeof value === 'object' && value !== null && typeof (value as AstNode).type === 'string'
    );
}

export interface TypedNode<K extends string = string> extends AstNode {
    type: K;
}

export function isType<K extends string>(value: unknown, type: K): value is TypedNode<K> {
    return isNode(value) && value.type === type;
}

export function identifierName(value: unknown): string | null {
    return isType(value, 'Identifier') && typeof value.name === 'string' ? value.name : null;
}

const FUNCTION_TYPES = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
]);

export function isFunction(node: unknown): boolean {
    return isNode(node) && FUNCTION_TYPES.has(node.type);
}

export function childNodes(node: AstNode): AstNode[] {
    const children: AstNode[] = [];

    for (const [key, value] of Object.entries(node)) {
        if (SKIP_KEYS.has(key)) continue;

        if (Array.isArray(value)) {
            for (const entry of value) if (isNode(entry)) children.push(entry);
        } else if (isNode(value)) {
            children.push(value);
        }
    }
    return children;
}

export function walk(root: AstNode, visit: (node: AstNode, parent: AstNode | null) => void): void {
    const stack: { node: AstNode; parent: AstNode | null }[] = [{ node: root, parent: null }];

    while (stack.length > 0) {
        const entry = stack.pop() as { node: AstNode; parent: AstNode | null };

        visit(entry.node, entry.parent);
        for (const child of childNodes(entry.node)) stack.push({ node: child, parent: entry.node });
    }
}

const TRANSPARENT_EXPRESSIONS = new Set([
    'ChainExpression',
    'TSAsExpression',
    'TSSatisfiesExpression',
    'TSNonNullExpression',
    'TSTypeAssertion',
    'TSInstantiationExpression',
]);

export function unwrapExpression(node: AstNode | null | undefined): AstNode | null {
    let current: AstNode | null = isNode(node) ? node : null;

    while (current !== null && TRANSPARENT_EXPRESSIONS.has(current.type))
        current = isNode(current.expression) ? current.expression : null;

    return current;
}

export function functionName(node: AstNode, parent: AstNode | null): string | null {
    const own = identifierName(node.id);
    if (own !== null || parent === null) return own;

    if (parent.type === 'VariableDeclarator') return identifierName(parent.id);
    if (parent.type === 'Property') return identifierName(parent.key);
    return null;
}

export function directives(body: unknown): string[] {
    if (!Array.isArray(body)) return [];

    const found: string[] = [];
    for (const statement of body) {
        if (!isType(statement, 'ExpressionStatement')) break;
        if (!isType(statement.expression, 'Literal')) break;

        const { value } = statement.expression;
        if (typeof value !== 'string') break;

        found.push(value);
    }
    return found;
}

/** The dotted path of a callee: `z.string().parse` answers `['z', 'string', 'parse']`. */
export function calleePath(callee: AstNode | null): string[] {
    const current = unwrapExpression(callee);
    if (current === null) return [];

    const own = identifierName(current);
    if (own !== null) return [own];

    if (current.type === 'MemberExpression') {
        const head = calleePath(asNode(current.object));
        if (current.computed === true) return head;

        const name = identifierName(current.property);
        return name === null ? head : [...head, name];
    }
    if (current.type === 'CallExpression') return calleePath(asNode(current.callee));

    return [];
}

/** Every call inside a subtree, in source order. */
export function collectCalls(root: AstNode): AstNode[] {
    const calls: AstNode[] = [];

    walk(root, node => {
        if (node.type === 'CallExpression') calls.push(node);
    });
    return calls.sort((a, b) => startOf(a) - startOf(b));
}

export function startOf(node: AstNode): number {
    return node.range?.[0] ?? 0;
}

export function endOf(node: AstNode): number {
    return node.range?.[1] ?? 0;
}

export function containsNode(outer: AstNode, inner: AstNode): boolean {
    return startOf(inner) >= startOf(outer) && endOf(inner) <= endOf(outer);
}

export interface ReachableCall {
    call: AstNode;
    conditional: boolean;
    chain: readonly AstNode[];
}

const BRANCHES: Record<string, readonly string[]> = {
    IfStatement: ['consequent', 'alternate'],
    ConditionalExpression: ['consequent', 'alternate'],
    LogicalExpression: ['right'],
    SwitchStatement: ['cases'],
    ForStatement: ['body', 'update'],
    ForInStatement: ['body'],
    ForOfStatement: ['body'],
    WhileStatement: ['body'],
};

const DEFERRED_CALLERS = new Set([
    'setTimeout',
    'setInterval',
    'setImmediate',
    'queueMicrotask',
    'requestAnimationFrame',
    'requestIdleCallback',
    'addEventListener',
    'on',
    'once',
    'after',
]);

const SOMETIMES_CALLERS = new Set([
    'catch',
    'forEach',
    'map',
    'filter',
    'some',
    'every',
    'find',
    'findIndex',
    'findLast',
    'findLastIndex',
    'flatMap',
    'reduce',
    'reduceRight',
]);

const REQUEST_ENDERS = new Set([
    'redirect',
    'permanentRedirect',
    'notFound',
    'unauthorized',
    'forbidden',
]);

function endsRequest(statement: AstNode): boolean {
    if (statement.type === 'ThrowStatement' || statement.type === 'ReturnStatement') return true;
    if (statement.type !== 'ExpressionStatement') return false;

    let expression = unwrapExpression(asNode(statement.expression));
    if (expression?.type === 'AwaitExpression')
        expression = unwrapExpression(asNode(expression.argument));

    return (
        expression?.type === 'CallExpression' &&
        REQUEST_ENDERS.has(calleePath(asNode(expression.callee)).at(-1) ?? '')
    );
}

function branchesOf(node: AstNode): readonly string[] {
    if (node.type === 'AssignmentExpression')
        return ['||=', '&&=', '??='].includes(String(node.operator)) ? ['right'] : [];

    if (node.type === 'TryStatement') {
        const handler = isNode(node.handler) ? node.handler : null;
        const body = handler && isNode(handler.body) ? (handler.body.body as AstNode[]) : [];

        return handler === null || body.some(endsRequest) ? ['handler'] : ['handler', 'block'];
    }

    return BRANCHES[node.type] ?? [];
}

function skipsAfterWork(statement: AstNode): boolean {
    if (statement.type !== 'IfStatement') return false;

    return [statement.consequent, statement.alternate].some(branch => {
        if (!isNode(branch)) return false;

        let returns = false;
        let works = false;

        walk(branch, node => {
            if (node.type === 'ReturnStatement') returns = true;
            if (node.type === 'CallExpression') works = true;
        });

        return returns && works;
    });
}

function outerExpression(node: AstNode): { node: AstNode; parent: AstNode | null } {
    let current = node;
    let parent = isNode(current.parent) ? current.parent : null;

    while (parent !== null && TRANSPARENT_EXPRESSIONS.has(parent.type)) {
        current = parent;
        parent = isNode(parent.parent) ? parent.parent : null;
    }

    return { node: current, parent };
}

type Invocation = 'now' | 'sometimes' | 'later' | 'never';

function invocationOf(node: AstNode): { how: Invocation; call: AstNode | null } {
    const { node: outer, parent } = outerExpression(node);

    if (parent === null || (parent.type !== 'CallExpression' && parent.type !== 'NewExpression'))
        return { how: 'never', call: null };

    if (parent.callee === outer) return { how: 'now', call: parent };

    const index = (parent.arguments as AstNode[]).indexOf(outer);
    if (index === -1) return { how: 'never', call: null };

    const caller = calleePath(asNode(parent.callee)).at(-1) ?? '';

    if (DEFERRED_CALLERS.has(caller)) return { how: 'later', call: parent };
    if (SOMETIMES_CALLERS.has(caller) || (caller === 'then' && index > 0))
        return { how: 'sometimes', call: parent };

    return { how: 'now', call: parent };
}

function boundName(fn: AstNode): string | null {
    if (fn.type === 'FunctionDeclaration') return identifierName(fn.id);

    const parent = isNode(fn.parent) ? fn.parent : null;

    return parent?.type === 'VariableDeclarator' && parent.init === fn
        ? identifierName(parent.id)
        : null;
}

interface Region {
    fn: AstNode;
    conditional: boolean;
    chain: readonly AstNode[];
}

/**
 * The calls that actually run when `root` runs, each marked `conditional` when it sits on a path
 * that may be skipped, and with the `chain` of calls through which its function was entered. A
 * nested function only counts once something invokes it: an IIFE, a callback handed to a call, or
 * a local function the body calls or passes by name. A closure that is merely created, or handed
 * to a timer or a listener, is not part of the path; a callback to `.catch`, `.forEach` and the
 * like may not run at all, so it is conditional.
 */
export function reachableCalls(root: AstNode): ReachableCall[] {
    const found = new Map<AstNode, ReachableCall>();
    const entered = new Map<AstNode, boolean>();
    const pending = new Map<string, AstNode[]>();
    const called = new Map<string, Region>();
    const queue: Region[] = [];

    const enter = (region: Region): void => {
        const previous = entered.get(region.fn);
        if (previous === false || previous === region.conditional) return;

        entered.set(region.fn, region.conditional);
        queue.push(region);
    };

    const through = (
        conditional: boolean,
        chain: readonly AstNode[],
        how: Invocation,
        call: AstNode | null
    ): Region | null => {
        if (how === 'never' || how === 'later' || call === null) return null;

        return {
            fn: root,
            conditional: conditional || how === 'sometimes',
            chain: [...chain, call],
        };
    };

    const invokeName = (name: string | null, region: Region | null): void => {
        if (name === null || region === null) return;

        const previous = called.get(name);
        if (previous === undefined || (previous.conditional && !region.conditional))
            called.set(name, region);

        for (const fn of pending.get(name) ?? []) enter({ ...region, fn });
    };

    const visitAll = (nodes: unknown[], conditional: boolean, chain: readonly AstNode[]): void => {
        let skipped = conditional;

        for (const child of nodes) {
            if (!isNode(child)) continue;

            visit(child, skipped, chain);
            if (skipsAfterWork(child)) skipped = true;
        }
    };

    const visit = (node: AstNode, conditional: boolean, chain: readonly AstNode[]): void => {
        if (isFunction(node)) {
            const { how, call } = invocationOf(node);
            const region = through(conditional, chain, how, call);

            if (region !== null) {
                enter({ ...region, fn: node });
                return;
            }
            if (how !== 'never') return;

            const name = boundName(node);
            if (name === null) return;

            pending.set(name, [...(pending.get(name) ?? []), node]);

            const caller = called.get(name);
            if (caller !== undefined) enter({ ...caller, fn: node });
            return;
        }

        if (node.type === 'Identifier' && !isFunction(node.parent)) {
            const { how, call } = invocationOf(node);
            invokeName(node.name as string, through(conditional, chain, how, call));
        }

        if (node.type === 'CallExpression') {
            const previous = found.get(node);
            if (previous === undefined || (previous.conditional && !conditional))
                found.set(node, { call: node, conditional, chain });
        }

        const branches = branchesOf(node);

        for (const [key, value] of Object.entries(node)) {
            if (SKIP_KEYS.has(key)) continue;

            const inner = conditional || branches.includes(key);

            if (Array.isArray(value)) visitAll(value, inner, chain);
            else if (isNode(value)) visit(value, inner, chain);
        }
    };

    enter({ fn: root, conditional: false, chain: [] });

    while (queue.length > 0) {
        const { fn, conditional, chain } = queue.shift() as Region;

        visitAll((fn.params as unknown[]) ?? [], true, chain);
        if (isNode(fn.body)) visit(fn.body, conditional, chain);
    }

    return [...found.values()].sort((a, b) => startOf(a.call) - startOf(b.call));
}
