import type { AstNode, ServerAction } from '../types';
import {
    calleePath,
    containsNode,
    reachableCalls,
    startOf,
    type ReachableCall,
} from '../utils/ast';
import { createRule, docsUrl, pointAt } from '../utils/createRule';
import { collectImports, matchesCallee, parseNames, type ImportBinding } from '../utils/names';
import { collectServerActions, parameterNames } from '../utils/server-actions';
import { stringArray } from '../utils/settings';

const IGNORED_ROOTS = new Set(['console']);

function isSignificant(action: ServerAction, call: AstNode): boolean {
    const root = calleePath(call.callee as AstNode)[0];

    return (
        root === undefined || !(parameterNames(action.node).has(root) || IGNORED_ROOTS.has(root))
    );
}

function runsBefore(left: ReachableCall, right: ReachableCall): boolean {
    const leftAnchor = startOf(left.chain[0] ?? left.call);
    const rightAnchor = startOf(right.chain[0] ?? right.call);

    return leftAnchor !== rightAnchor
        ? leftAnchor < rightAnchor
        : startOf(left.call) < startOf(right.call);
}

function workBeforeGuard(
    action: ServerAction,
    reachable: readonly ReachableCall[],
    guard: ReachableCall,
    isGuard: (call: AstNode) => boolean
): boolean {
    return reachable.some(
        entry =>
            entry !== guard &&
            !isGuard(entry.call) &&
            !guard.chain.includes(entry.call) &&
            !containsNode(entry.call, guard.call) &&
            isSignificant(action, entry.call) &&
            runsBefore(entry, guard)
    );
}

export default createRule({
    name: 'require-auth-guard',
    description: 'Require an authorization guard in every Server Action',
    settings: ['guards', 'wrappers'],
    schemaProperties: { requireGuardFirst: { type: 'boolean' }, ignoreNames: stringArray },
    defaultOptions: { requireGuardFirst: false, ignoreNames: [] },
    messages: {
        missingGuard:
            'Server Action {{name}} is a public HTTP endpoint with no authorization guard — call {{expected}} inside it, or wrap it in a configured wrapper.',
        conditionalGuard:
            'The authorization guard in Server Action {{name}} only runs on some paths — call it unconditionally, before anything else can happen.',
        lateGuard:
            'The authorization guard in Server Action {{name}} runs after other work — move it above the first call.',
        guardsNotConfigured: `next-security/require-auth-guard is inactive: this file declares Server Actions but no guards are configured. Set settings['next-security'].guards to the functions that authorize a request — ${docsUrl(
            'require-auth-guard'
        )}`,
    },
    create(context, config) {
        const guards = parseNames(config.guards as string[]);
        const wrappers = parseNames(config.wrappers as string[]);
        const ignoreNames = new Set(config.ignoreNames as string[]);
        const requireGuardFirst = config.requireGuardFirst === true;
        const expected = [...(config.guards as string[]), ...(config.wrappers as string[])].join(
            ', '
        );

        const displayName = (action: ServerAction): string =>
            action.name === null ? `(${action.kind})` : `"${action.name}"`;

        const isWrapped = (action: ServerAction, imports: Map<string, ImportBinding>): boolean =>
            action.wrapperCalls.some(call =>
                matchesCallee(call.callee as AstNode, imports, wrappers)
            );

        return {
            'Program:exit'(program: unknown) {
                const ast = program as AstNode;
                const actions = collectServerActions(context.sourceCode);
                if (actions.length === 0) return;

                if (guards.length === 0 && wrappers.length === 0) {
                    context.report({ loc: pointAt(ast), messageId: 'guardsNotConfigured' });
                    return;
                }
                const imports = collectImports(ast);
                const isGuard = (call: AstNode): boolean =>
                    matchesCallee(call.callee as AstNode, imports, guards);

                for (const action of actions) {
                    if (isWrapped(action, imports)) continue;
                    if (action.name !== null && ignoreNames.has(action.name)) continue;

                    const reachable = reachableCalls(action.node);
                    const guarded = reachable.filter(entry => isGuard(entry.call));
                    const guard = guarded.find(entry => !entry.conditional) ?? null;

                    if (guard === null) {
                        context.report({
                            loc: pointAt(guarded[0]?.call ?? action.node),
                            messageId: guarded.length > 0 ? 'conditionalGuard' : 'missingGuard',
                            data: { name: displayName(action), expected },
                        });
                        continue;
                    }
                    if (!requireGuardFirst) continue;

                    if (workBeforeGuard(action, reachable, guard, isGuard))
                        context.report({
                            loc: pointAt(guard.call),
                            messageId: 'lateGuard',
                            data: { name: displayName(action) },
                        });
                }
            },
        };
    },
});
