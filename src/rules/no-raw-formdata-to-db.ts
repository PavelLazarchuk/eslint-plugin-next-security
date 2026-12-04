import type { AstNode } from '../types';
import { calleePath, isType } from '../utils/ast';
import { createRule } from '../utils/createRule';
import { collectImports, isModuleCallee } from '../utils/names';
import { collectServerActions, parameterNames } from '../utils/server-actions';
import { stringArray } from '../utils/settings';
import { asVariables, traceTaint, type Scope, type Variable } from '../utils/taint';

interface TypeServices {
    program?: { getTypeChecker(): { typeToString(type: unknown): string } };
    getTypeAtLocation?(node: unknown): unknown;
}

const FORM_DATA_WORD = /(?:^|\.)form\.?data/;
const FORM_DATA_METHODS = new Set(['get', 'getAll', 'has', 'entries', 'keys', 'values', 'forEach']);

const DEFAULT_TRANSFORMS = [
    'Object.fromEntries',
    'Object.entries',
    'Object.values',
    'Array.from',
    'structuredClone',
    'String',
    'Number',
    'Boolean',
    'JSON.parse',
    'decodeURIComponent',
    'decodeURI',
];

function looksLikeFormData(value: string): boolean {
    const words = value.split(/[^A-Za-z0-9]+|(?<=[a-z0-9])(?=[A-Z])/);
    return FORM_DATA_WORD.test(words.join('.').toLowerCase());
}

function typeName(services: TypeServices | undefined, node: AstNode): string | null {
    if (!services?.program || typeof services.getTypeAtLocation !== 'function') return null;

    try {
        return services.program.getTypeChecker().typeToString(services.getTypeAtLocation(node));
    } catch {
        return null;
    }
}

function usesFormDataApi(variable: Variable): boolean {
    return variable.references.some(reference => {
        const parent = reference.identifier.parent;
        if (!isType(parent, 'MemberExpression') || parent.object !== reference.identifier)
            return false;

        const property = parent.property as AstNode;
        return isType(property, 'Identifier') && FORM_DATA_METHODS.has(property.name as string);
    });
}

export default createRule({
    name: 'no-raw-formdata-to-db',
    description: 'Disallow passing raw FormData values into data layer calls',
    settings: ['dataLayer'],
    schemaProperties: { typed: { type: 'boolean' }, transforms: stringArray },
    defaultOptions: { typed: false, transforms: DEFAULT_TRANSFORMS },
    messages: {
        rawFormData:
            'Raw request input "{{source}}" reaches {{sink}} unvalidated — parse it into a typed object before it touches the database.',
    },
    create(context, config) {
        const dataLayer = config.dataLayer as string[];
        if (dataLayer.length === 0) return {};

        const typed = config.typed === true;
        const transforms = new Set(config.transforms as string[]);
        const { sourceCode } = context;
        const services = sourceCode.parserServices as TypeServices | undefined;

        const isFormData = (variable: Variable): boolean => {
            const identifier = variable.defs?.[0]?.name;

            if (typed && identifier) {
                const name = typeName(services, identifier);
                if (name !== null) return looksLikeFormData(name);
            }
            return looksLikeFormData(variable.name) || usesFormDataApi(variable);
        };

        return {
            'Program:exit'(program: unknown) {
                const imports = collectImports(program as AstNode);

                for (const action of collectServerActions(sourceCode)) {
                    const parameters = parameterNames(action.node);
                    const roots = asVariables(
                        sourceCode.getDeclaredVariables(action.node as never)
                    ).filter(variable => parameters.has(variable.name) && isFormData(variable));

                    if (roots.length === 0) continue;

                    const flows = traceTaint({
                        roots,
                        within: action.node,
                        isSink: call => isModuleCallee(call.callee as AstNode, imports, dataLayer),
                        isTransparentCall: call =>
                            transforms.has(calleePath(call.callee as AstNode).join('.')),
                        declaredVariables: node =>
                            asVariables(sourceCode.getDeclaredVariables(node as never)),
                        getScope: node => sourceCode.getScope(node as never) as unknown as Scope,
                    });

                    for (const flow of flows)
                        context.report({
                            node: flow.argument as never,
                            messageId: 'rawFormData',
                            data: {
                                source: flow.source,
                                sink: `${calleePath(flow.sink.callee as AstNode).join('.')}()`,
                            },
                        });
                }
            },
        };
    },
});
