// Does again, on the server, what was done on a connected device: once, as the person it belongs
// to, with the ids and at the time it had there.
import { isActionFailure, isHttpError, isRedirect } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { resolveAction } from '../backend/dispatch';
import type { BackendEvent } from '../backend/types';
import { newScope, runInScope, type ActionScope } from '../core/action-scope';
import {
	expenseCategories,
	items,
	itemVariants,
	products,
	recipeCategories,
	recipes,
	syncIdMatches,
	syncReceipts
} from '../core/db/schema';
import { withTransaction } from '../core/db/transaction';
import type { CoreDb } from '../core/db/types';
import { ValidationError } from '../core/errors';
import { takeDueSupplies } from '../core/events/supplies';
import { assertFileName, type FileArea, type Files } from '../core/files';
import { applyOp } from '../core/selling/sync';
import { getSettings } from '../core/settings';
import type { User } from '../core/users';
import { todayYmd } from '../dates';
import { nameKey } from '../name-key';
import type { SyncOp } from '../sync-ops';
import { withBasis } from './basis';
import { lastEdit, wholeOf, withHistory } from './history';
import { saveMatches } from './matches';
import { recordForm, sameForm } from './records';
import { RULES, ruleKey, type ActionRule, type FormInfo } from './rules';
import type {
	Answer,
	DeviceAction,
	Edited,
	Held,
	NamedTable,
	RecordForm,
	RecordKind,
	RecordRef
} from './types';

export type PerformContext = {
	db: CoreDb;
	files: Files;
	deviceId: string;
	/** Who connected the device. */
	user: User;
	now: number;
	/** What to add to the device's clock to get the server's. */
	clockOffset: number;
	/** Added to as actions are turned down, for the ones after them. */
	held: Held;
	/** A file sent with an action; null when it hasn't arrived. */
	upload: (actionId: string, field: string) => Promise<Uint8Array | null>;
};

/** A file of the action hasn't arrived yet: nothing was done, and it can be sent again. */
export class UploadMissing extends Error {}

type Told = Answer extends infer A ? (A extends unknown ? Omit<A, 'id'> : never) : never;
/** Ends the action with an answer, undoing what it did so far. */
class Ended extends Error {
	constructor(readonly told: Told) {
		super(told.outcome);
	}
}
const refused = (messages: string[]): Ended =>
	new Ended({ outcome: 'turned-down', reason: 'refused', messages });

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** New parts of an edited record, which nothing done later depends on: a session has its copy. */
const PARTS = /^(recipe-(line|stage|step|container)|product-line|order-line|line-key)(:|$)/;

/** The database couldn't be used just now. The action isn't at fault, so it's tried again later. */
function isPassing(e: unknown): boolean {
	const code = (x: unknown) => (x && typeof x === 'object' ? (x as { code?: unknown }).code : '');
	const cause = e instanceof Error ? e.cause : undefined;
	return [code(e), code(cause)].some(
		(c) =>
			typeof c === 'string' &&
			/^(SQLITE_(BUSY|LOCKED|FULL|IOERR|READONLY|CANTOPEN)|ENOSPC|EMFILE|EIO|EROFS)/.test(c)
	);
}

/** Files as the action will leave them, written only when it has worked. */
function heldBack(files: Files) {
	const changed = new Map<string, { area: FileArea; name: string; bytes: Uint8Array | null }>();
	const key = (area: FileArea, name: string) => `${area}/${name}`;
	const view: Files = {
		async read(area, name) {
			const c = changed.get(key(area, name));
			return c ? c.bytes : await files.read(area, name);
		},
		async write(area, name, bytes) {
			assertFileName(name);
			changed.set(key(area, name), { area, name, bytes });
		},
		async remove(area, name) {
			assertFileName(name);
			changed.set(key(area, name), { area, name, bytes: null });
		},
		async list(area) {
			const names = new Set(await files.list(area));
			for (const c of changed.values())
				if (c.area === area) {
					if (c.bytes) names.add(c.name);
					else names.delete(c.name);
				}
			return [...names];
		}
	};
	const put = async (area: FileArea, name: string, bytes: Uint8Array | null) =>
		bytes ? await files.write(area, name, bytes) : await files.remove(area, name);
	const old: { area: FileArea; name: string; bytes: Uint8Array | null }[] = [];
	return {
		view,
		async write() {
			for (const c of changed.values()) {
				old.push({ ...c, bytes: await files.read(c.area, c.name) });
				await put(c.area, c.name, c.bytes);
			}
		},
		async undo() {
			for (const o of old.splice(0).reverse()) await put(o.area, o.name, o.bytes);
		}
	};
}

/** The action, with the server's id in place of each of the device's that stands for the same. */
async function withMatches(ctx: PerformContext, action: DeviceAction): Promise<DeviceAction> {
	const matches = await ctx.db
		.select()
		.from(syncIdMatches)
		.where(eq(syncIdMatches.deviceId, ctx.deviceId))
		.all();
	if (!matches.length) return action;
	const to = new Map(matches.map((m) => [m.fromId, m.toId]));
	const { id, made, ...rest } = action;
	const text = JSON.stringify(rest).replace(UUID, (x) => to.get(x) ?? x);
	return { ...JSON.parse(text), id, made } as DeviceAction;
}

/** What the action does to the records. */
function plan(action: DeviceAction) {
	if (action.kind !== 'form') return null;
	const url = new URL(action.url, 'http://localhost');
	const target = url.origin === 'http://localhost' ? resolveAction(url) : null;
	const rule = target && RULES[ruleKey(target.routeId, target.name)];
	if (!target || !rule || rule.class === 'local') return null;
	const info: FormInfo = { params: target.params, fields: action.fields };
	return { url, target, rule: rule as Exclude<ActionRule, { class: 'local' }>, info };
}
type Plan = NonNullable<ReturnType<typeof plan>>;

const sameRef = (a: RecordRef, b: RecordRef) => a.kind === b.kind && a.id === b.id;

function isHeld(held: Held, action: DeviceAction, p: Plan | null): boolean {
	if (p?.rule.class === 'edits') {
		const ref = wholeOf(p.rule.record(p.info));
		if (held.records.some((r) => sameRef(wholeOf(r), ref))) return true;
	}
	if (!held.ids.length) return false;
	const { id: _id, made: _made, ...rest } = action;
	const ids = new Set(held.ids);
	return (JSON.stringify(rest).match(UUID) ?? []).some((x) => ids.has(x));
}

/** The actions after this one that need what it made, or edit the same record, wait with it. */
function holdBack(held: Held, action: DeviceAction, p: Plan | null, told: Told): void {
	const lost = told.outcome === 'newer-edit';
	const made = Object.entries(action.made).filter(([slot]) => !lost || !PARTS.test(slot));
	held.ids.push(...made.flatMap(([, ids]) => ids));
	if (action.kind === 'sell') held.ids.push(action.op.id);
	if (p?.rule.class === 'edits') held.records.push(p.rule.record(p.info));
}

/** Where a kind of record is archived, for who did it and when. */
const ARCHIVED_IN: Partial<Record<RecordKind, string>> = {
	recipe: 'recipes',
	'recipe-photo': 'recipes',
	product: 'products',
	'product-sale': 'products',
	item: 'items',
	'item-variant': 'item_variants',
	event: 'events',
	'expense-category': 'expense_categories',
	'recipe-category': 'recipe_categories',
	'payment-type': 'payment_types',
	discount: 'saved_discounts'
};

async function theirsOf(
	db: CoreDb,
	files: Files,
	ref: RecordRef,
	form: RecordForm | null
): Promise<Edited> {
	const whole = wholeOf(ref);
	const table = form?.archived ? ARCHIVED_IN[ref.kind] : undefined;
	const edits = [
		await lastEdit(db, whole),
		table ? await lastEdit(db, { kind: 'archived', id: `${table}:${ref.id}` }) : null
	]
		.filter((e) => e !== null)
		.sort((a, b) => b.at - a.at);
	return {
		form: whole.kind === ref.kind ? form : await recordForm(db, files, whole),
		at: edits[0]?.at ?? null,
		byName: edits[0]?.byName ?? null
	};
}

const NAMED: Record<NamedTable, SQLiteTable & { id: SQLiteColumn; name: SQLiteColumn }> = {
	items,
	item_variants: itemVariants,
	products,
	recipes,
	recipe_categories: recipeCategories,
	expense_categories: expenseCategories
};

/** The record that already has the name an action wanted. */
async function nameHolder(db: CoreDb, p: Plan) {
	const wanted = p.rule.class === 'adds' ? p.rule.named?.(p.info) : undefined;
	if (!wanted?.name) return null;
	const { table, name } = wanted;
	const t = NAMED[table] as typeof items;
	const key = nameKey(name);
	const rows = await db
		.select({ id: t.id, name: t.name })
		.from(t)
		.where(
			table === 'item_variants'
				? eq((t as unknown as typeof itemVariants).itemId, p.info.params.id)
				: undefined
		)
		.all();
	const found = rows.find((r) => nameKey(r.name) === key);
	return found ? { table, ...found } : null;
}

/** A refused form's messages, wherever its page puts them. */
function messagesOf(data: unknown): string[] {
	const out: string[] = [];
	const all = (v: unknown): void => {
		if (typeof v === 'string') out.push(v);
		else if (v && typeof v === 'object') Object.values(v).forEach(all);
	};
	if (data && typeof data === 'object')
		for (const [k, v] of Object.entries(data)) if (/^(fields|message)$|Error$/.test(k)) all(v);
	return out.length ? [...new Set(out)] : ["This couldn't be saved"];
}

async function formDataOf(
	ctx: PerformContext,
	action: DeviceAction & { kind: 'form' }
): Promise<FormData> {
	const data = new FormData();
	for (const [name, value] of action.fields) data.append(name, value);
	for (const f of action.files) {
		const bytes = await ctx.upload(action.id, f.field);
		if (!bytes) throw new UploadMissing(f.field);
		data.append(f.field, new File([bytes as BlobPart], f.name, { type: f.type }));
	}
	return data;
}

/** The page's own action, run as a post from the device's person. Throws `Ended` when refused. */
async function runForm(
	ctx: PerformContext,
	files: Files,
	action: DeviceAction & { kind: 'form' },
	p: Plan,
	formData: FormData
): Promise<void> {
	const { db, user } = ctx;
	const e: BackendEvent & { formData: FormData } = {
		db,
		files,
		url: p.url,
		params: p.target.params,
		routeId: p.target.routeId,
		user,
		isDataRequest: false,
		flash: { set() {}, take: () => undefined },
		host: {
			backupWarnings: () => [],
			backupStatus: () => null,
			singleUser: false,
			signedInDevices: () => 0,
			devicePref: () => undefined,
			checkPin: () => Promise.resolve('wrong'),
			pinTriesLeft: () => 0
		},
		selling: { active: false, async enter() {} },
		formData
	};
	const run = async () => {
		try {
			const result = await p.target.action(e);
			if (isActionFailure(result)) throw refused(messagesOf(result.data));
		} catch (err) {
			if (isRedirect(err)) return;
			if (isHttpError(err) && err.status === 404)
				throw new Ended({ outcome: 'turned-down', reason: 'gone', messages: [err.body.message] });
			if (isHttpError(err)) throw refused([err.body.message]);
			throw err;
		}
	};
	await (action.basis ? withBasis(db, action.basis, run) : run());
}

/** The form just replaced, with its photo where that is kept now that another has its place. */
async function withKeptPhoto(db: CoreDb, ref: RecordRef, form: Edited['form']) {
	const kept = (await lastEdit(db, ref))?.before.photo;
	return form?.photo && kept?.area === 'replaced' && kept.sha256 === form.photo.sha256
		? { ...form, photo: kept }
		: form;
}

/** An edit, unless a newer one stands. Answers with the older one it replaced, if any. */
async function runEdit(
	ctx: PerformContext,
	files: Files,
	action: DeviceAction & { kind: 'form' },
	ref: RecordRef,
	time: number,
	run: () => Promise<void>
): Promise<Edited | undefined> {
	const { db, user } = ctx;
	const edit = () => withHistory({ db, files, ref, userId: user.id }, run);
	const current = await recordForm(db, files, ref);
	if (sameForm(current, action.before ?? null)) {
		await edit();
		return undefined;
	}
	const theirs = await theirsOf(db, files, ref, current);
	if (!current)
		throw new Ended({
			outcome: 'turned-down',
			reason: 'gone',
			messages: ["This isn't there any more"],
			theirs
		});
	const archivedSince = current.archived && !action.before?.archived;
	if (!archivedSince && theirs.at !== null && theirs.at < time) {
		await edit();
		return { ...theirs, form: await withKeptPhoto(db, ref, theirs.form) };
	}
	// Theirs stands, unless both ask for the same thing.
	const lost = new Ended({ outcome: 'newer-edit', theirs });
	try {
		await run();
	} catch (e) {
		throw e instanceof Ended ? lost : e;
	}
	if (!sameForm(await recordForm(db, files, ref), current)) throw lost;
	return undefined;
}

async function runAdd(
	ctx: PerformContext,
	files: Files,
	action: DeviceAction & { kind: 'form' },
	p: Plan,
	run: () => Promise<void>
): Promise<void> {
	const { db } = ctx;
	const expects = p.rule.class === 'adds' ? p.rule.expects?.(p.info) : undefined;
	if (expects) {
		const current = await recordForm(db, files, expects);
		if (current && !sameForm(current, action.before ?? null))
			throw new Ended({
				outcome: 'turned-down',
				reason: 'record-changed',
				messages: ['This was changed in the meantime'],
				theirs: await theirsOf(db, files, expects, current)
			});
	}
	await run();
}

/** The op with its times moved to the server's clock. */
function onServerClock(op: SyncOp, time: (at: number) => number): SyncOp {
	const out = { ...op } as Record<string, unknown>;
	for (const k of ['occurredAt', 'createdAt', 'at'])
		if (typeof out[k] === 'number') out[k] = time(out[k]);
	return out as SyncOp;
}

const receiptOf = async (db: CoreDb, id: string): Promise<Answer | null> => {
	const r = await db.select().from(syncReceipts).where(eq(syncReceipts.actionId, id)).get();
	return r ? (JSON.parse(r.answer) as Answer) : null;
};

/**
 * Performs an action, or says why not. Sent again, it gets the same answer and does nothing. Throws
 * only when it's worth trying again later. The caller holds runExclusive.
 */
export async function perform(ctx: PerformContext, sent: DeviceAction): Promise<Answer> {
	const { db, user, held } = ctx;
	const { id } = sent;
	const known = await receiptOf(db, id);
	if (known) {
		if (known.outcome === 'turned-down' || known.outcome === 'newer-edit')
			holdBack(held, sent, plan(sent), known);
		return known;
	}
	const action = await withMatches(ctx, sent);
	const p = plan(action);
	if (isHeld(held, action, p)) {
		holdBack(held, action, p, { outcome: 'held' });
		return { id, outcome: 'held' };
	}
	const time = (at: number) => Math.min(at + ctx.clockOffset, ctx.now);
	const at = time(action.at);
	const scope: ActionScope = newScope({ now: at, replay: true, given: action.made });
	const files = heldBack(ctx.files);
	const formData = action.kind === 'form' ? await formDataOf(ctx, action) : null;
	const saveReceipt = async (t: CoreDb, answer: Answer) =>
		void (await t
			.insert(syncReceipts)
			.values({
				actionId: id,
				deviceId: ctx.deviceId,
				answer: JSON.stringify(answer),
				at: ctx.now
			})
			.run());

	const work = async (t: CoreDb, today: string): Promise<Edited | undefined> => {
		if (action.kind === 'sell') {
			await applyOp(t, onServerClock(action.op, time), { userId: user.id, now: at });
			return undefined;
		}
		if (action.kind === 'due-supplies') {
			await takeDueSupplies(t, action.today < today ? action.today : today, at);
			return undefined;
		}
		if (!p) throw refused(["This can't be done from another device"]);
		const run = () => runForm(ctx, files.view, action, p, formData!);
		if (p.rule.class === 'edits') {
			const ref = p.rule.record(p.info);
			const removes = p.target.name === 'removeSupply';
			if (removes && !(await recordForm(t, files.view, ref))) return undefined;
			return await runEdit(ctx, files.view, action, ref, at, run);
		}
		await runAdd(ctx, files.view, action, p, run);
		return undefined;
	};

	try {
		return await withTransaction(db, async (t) => {
			const today = todayYmd((await getSettings(t))?.timezone ?? 'UTC', new Date(at));
			// In a scope of its own: the action's ids are for its own records.
			if (p?.rule.dueFirst)
				await runInScope(newScope({ now: at, replay: true }), () => takeDueSupplies(t, today, at));
			const replaced = await runInScope(scope, () => work(t, today));
			await saveMatches(t, ctx.deviceId, scope.reused);
			const answer: Answer = {
				id,
				outcome: 'applied',
				notices: scope.short.map(({ name, byText }) => ({ kind: 'short', name, byText })),
				...(replaced ? { replaced } : {})
			};
			await saveReceipt(t, answer);
			await files.write();
			return answer;
		});
	} catch (e) {
		await files.undo();
		if (isPassing(e)) throw e;
		let told: Told;
		if (e instanceof Ended) told = e.told;
		else if (e instanceof ValidationError) told = refused(messagesOf({ fields: e.fields })).told;
		else {
			console.error('An action sent by a device failed', id, e);
			told = {
				outcome: 'turned-down',
				reason: 'unexpected',
				messages: ['Something went wrong on the server']
			};
		}
		const holder = told.outcome === 'turned-down' && p ? await nameHolder(db, p) : null;
		if (holder && told.outcome === 'turned-down' && told.reason === 'refused')
			told = { ...told, reason: 'name-taken', match: holder };
		const answer = { id, ...told } as Answer;
		await saveReceipt(db, answer);
		holdBack(held, action, p, told);
		return answer;
	}
}
