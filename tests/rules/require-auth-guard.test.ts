import rule from '../../src/rules/require-auth-guard';
import { ruleTester } from '../ruleTester';

const expected = 'requireUser, @/lib/auth#verifySession, withAuth';

const settings = {
    'next-security': {
        guards: ['requireUser', '@/lib/auth#verifySession'],
        wrappers: ['withAuth'],
    },
};

ruleTester.run('require-auth-guard', rule, {
    valid: [
        // A guard inside an IIFE, a callback or a local helper the action calls still runs.
        {
            code: `'use server';
                export async function a() {
                    await (async () => { await requireUser(); })();
                }
                export async function b() {
                    await db.transaction(async () => { await requireUser(); });
                }
                export async function c() {
                    const check = () => requireUser();
                    await check();
                }
                export async function d() {
                    await check();
                    function check() { return requireUser(); }
                }`,
            settings,
        },
        // A guard reached by name, through `new`, or through a cast still runs.
        {
            code: `'use server';
                export async function e() {
                    const check = async () => requireUser();
                    await db.transaction(check);
                }
                export async function f() {
                    await new Promise(resolve => { requireUser(); resolve(1); });
                }
                export async function g() {
                    await ((async () => { await requireUser(); }) as any)();
                }`,
            settings,
        },
        // A try whose catch ends the request still guards what follows.
        {
            code: `'use server';
                export async function a() {
                    try { await requireUser(); } catch (error) { redirect('/login'); }
                    await db.del();
                }
                export async function b() {
                    try { await requireUser(); } catch (error) { throw error; }
                    await db.del();
                }
                export async function c() {
                    try { await requireUser(); } finally { log(); }
                    await db.del();
                }`,
            settings,
        },
        // An early return that does no work does not skip anything that matters.
        {
            code: `'use server';
                export async function a(formData: FormData) {
                    if (!formData.get('id')) return { error: 'missing id' };
                    await requireUser();
                    await db.del();
                }`,
            settings,
        },
        // requireGuardFirst follows the guard into a callback or a hoisted helper.
        {
            code: `'use server';
                export async function a() {
                    await db.transaction(async () => { await requireUser(); await db.del(); });
                }
                export async function b() {
                    await check();
                    await db.del();
                    function check() { return requireUser(); }
                }`,
            settings,
            options: [{ requireGuardFirst: true }],
        },
        // Aliased export of a guarded handler.
        {
            code: `'use server';
                const handler = async () => { await requireUser(); };
                export const deleteUser = handler;`,
            settings,
        },
        // Aliased export of a wrapped handler.
        {
            code: `'use server';
                const handler = withAuth(async () => {});
                export const deleteUser = handler;`,
            settings,
        },
        // Guard called inside a file-level action.
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    await requireUser();
                    await db.delete(formData.get('id'));
                }`,
            settings,
        },
        // The guard lives in the wrapper.
        {
            code: `'use server';
                export const deleteUser = withAuth(async (formData: FormData) => {
                    await db.delete(formData.get('id'));
                });`,
            settings,
        },
        // Nested wrappers still count.
        {
            code: `'use server';
                export const deleteUser = withLogging(withAuth(async () => {}));`,
            settings,
        },
        // A guard pinned to its module.
        {
            code: `'use server';
                import { verifySession } from '@/lib/auth';
                export async function deleteUser() {
                    await verifySession();
                }`,
            settings,
        },
        // A namespace import of the same module.
        {
            code: `'use server';
                import * as auth from '@/lib/auth';
                export async function deleteUser() {
                    await auth.verifySession();
                }`,
            settings,
        },
        // Inline action with a guard.
        {
            code: `export default function Page() {
                    async function remove() {
                        'use server';
                        await requireUser();
                    }
                    return <form action={remove} />;
                }`,
            settings,
        },
        // No directive: an ordinary module export is not an endpoint.
        {
            code: `export async function deleteUser() { await db.delete(1); }`,
            settings,
        },
        // Re-exports belong to the module they came from.
        {
            code: `'use server';
                export { deleteUser } from './actions';`,
            settings,
        },
        // Explicitly excused.
        {
            code: `'use server';
                export async function healthcheck() { return 'ok'; }`,
            settings,
            options: [{ ignoreNames: ['healthcheck'] }],
        },
        // The guard runs first, so the ordering check is satisfied too.
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    await requireUser();
                    const id = formData.get('id');
                    await db.delete(id);
                }`,
            settings,
            options: [{ requireGuardFirst: true }],
        },
        // Reading the action's own arguments is not "work" for the ordering check.
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    const id = formData.get('id');
                    console.log(id);
                    await requireUser();
                }`,
            settings,
            options: [{ requireGuardFirst: true }],
        },
    ],
    invalid: [
        // An action exported through an alias is still an endpoint.
        {
            code: `'use server';
                const handler = async (fd: FormData) => { await db.user.delete(fd.get('id')); };
                export const deleteUser = handler;`,
            settings,
            errors: [{ messageId: 'missingGuard', data: { name: '"deleteUser"', expected } }],
        },
        // A guard in a closure nobody calls guards nothing.
        {
            code: `'use server';
                export async function deleteUser() {
                    const later = () => requireUser();
                    await db.user.deleteMany();
                }`,
            settings,
            errors: [{ messageId: 'missingGuard', data: { name: '"deleteUser"', expected } }],
        },
        // A guard returned to the caller does not run here either.
        {
            code: `'use server';
                export async function deleteUser() {
                    await db.user.deleteMany();
                    return { retry: () => requireUser() };
                }`,
            settings,
            errors: [{ messageId: 'missingGuard', data: { name: '"deleteUser"', expected } }],
        },
        // A catch that swallows the failure lets the request through anyway.
        {
            code: `'use server';
                export async function deleteUser() {
                    try { await requireUser(); } catch {}
                    await db.user.deleteMany();
                }`,
            settings,
            errors: [{ messageId: 'conditionalGuard', data: { name: '"deleteUser"' } }],
        },
        // Work behind an early return runs before the guard is reached.
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    if (formData.get('x')) return db.user.deleteMany();
                    await requireUser();
                }`,
            settings,
            errors: [{ messageId: 'conditionalGuard', data: { name: '"deleteUser"' } }],
        },
        // Callbacks that may not run, or run later.
        {
            code: `'use server';
                export async function a(ids: string[]) {
                    await db.x().catch(() => requireUser());
                }
                export async function b(ids: string[]) {
                    ids.forEach(() => requireUser());
                    await db.del();
                }
                export async function c() {
                    setTimeout(() => requireUser(), 0);
                    await db.del();
                }
                export async function d({ user = requireUser() } = {}) {
                    await db.del();
                }`,
            settings,
            errors: [
                { messageId: 'conditionalGuard', data: { name: '"a"' } },
                { messageId: 'conditionalGuard', data: { name: '"b"' } },
                { messageId: 'missingGuard', data: { name: '"c"', expected } },
                { messageId: 'conditionalGuard', data: { name: '"d"' } },
            ],
        },
        // A guard behind a condition only protects some requests.
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    if (formData.get('admin')) await requireUser();
                    await db.user.deleteMany();
                }`,
            settings,
            errors: [{ messageId: 'conditionalGuard', data: { name: '"deleteUser"' } }],
        },
        {
            code: `'use server';
                export async function deleteUser(flag: boolean) {
                    flag && (await requireUser());
                    for (const x of []) await requireUser();
                    await db.user.deleteMany();
                }`,
            settings,
            errors: [{ messageId: 'conditionalGuard', data: { name: '"deleteUser"' } }],
        },
        {
            code: `'use server';
                async function deleteUser(formData: FormData) {
                    await db.delete(formData.get('id'));
                }
                export default deleteUser;`,
            settings,
            errors: [{ messageId: 'missingGuard', data: { name: '"default"', expected } }],
        },
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    await db.delete(formData.get('id'));
                }`,
            settings,
            errors: [
                {
                    messageId: 'missingGuard',
                    data: { name: '"deleteUser"', expected },
                    line: 2,
                },
            ],
        },
        // An inline action handed to the client is just as public.
        {
            code: `export default function Page() {
                    const remove = async () => {
                        'use server';
                        await db.delete(1);
                    };
                    return <form action={remove} />;
                }`,
            settings,
            errors: [{ messageId: 'missingGuard', data: { name: '"remove"', expected } }],
        },
        // An anonymous inline action.
        {
            code: `export default function Page() {
                    return <form action={async () => { 'use server'; await db.delete(1); }} />;
                }`,
            settings,
            errors: [{ messageId: 'missingGuard', data: { name: '(inline)', expected } }],
        },
        // A wrapper nobody configured is not a guard.
        {
            code: `'use server';
                export const deleteUser = withLogging(async () => { await db.delete(1); });`,
            settings,
            errors: [{ messageId: 'missingGuard' }],
        },
        // export { … } of a local function.
        {
            code: `'use server';
                async function deleteUser() { await db.delete(1); }
                export { deleteUser };`,
            settings,
            errors: [{ messageId: 'missingGuard', line: 2 }],
        },
        {
            code: `'use server';
                export default async function deleteUser() { await db.delete(1); }`,
            settings,
            errors: [{ messageId: 'missingGuard' }],
        },
        // Without configured guards the rule cannot know what a guard is.
        {
            code: `'use server';
                export async function deleteUser() {}`,
            errors: [{ messageId: 'guardsNotConfigured', line: 1, column: 1 }],
        },
        // Guard present, but after the write it is supposed to protect.
        {
            code: `'use server';
                export async function deleteUser(formData: FormData) {
                    await db.delete(formData.get('id'));
                    await requireUser();
                }`,
            settings,
            options: [{ requireGuardFirst: true }],
            errors: [{ messageId: 'lateGuard', data: { name: '"deleteUser"' }, line: 4 }],
        },
    ],
});
