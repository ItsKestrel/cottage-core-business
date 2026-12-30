// The shape of what a device sends. Whether it can be done is for `perform` to say.
import type { MadeIds } from '../core/action-scope';
import { parseOp } from '../sync-ops';
import {
	MAX_ACTIONS,
	type Basis,
	type DeviceAction,
	type Fields,
	type Held,
	type RecordForm,
	type RecordRef
} from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const list = (v: unknown, max: number, of: (x: unknown) => boolean): v is unknown[] =>
	Array.isArray(v) && v.length <= max && v.every(of);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isId = (v: unknown): v is string => isStr(v) && UUID.test(v);
/** The name of a form's file field: it becomes part of a file name. */
export const isFieldName = (v: unknown): v is string => isStr(v) && /^[A-Za-z][\w-]{0,39}$/.test(v);

const isFields = (v: unknown): v is Fields =>
	list(v, 10_000, (f) => Array.isArray(f) && f.length === 2 && f.every(isStr));
const isUrl = (v: unknown): v is string =>
	isStr(v) && v.length < 4000 && v.startsWith('/') && URL.canParse(v, 'http://localhost');

const isMade = (v: unknown): v is MadeIds =>
	isObj(v) && Object.values(v).every((ids) => list(ids, 10_000, isId));

function isForm(v: unknown): v is RecordForm {
	if (!isObj(v) || !isUrl(v.url) || !isFields(v.fields)) return false;
	const { photo } = v;
	return photo === undefined || (isObj(photo) && isStr(photo.name) && isStr(photo.sha256));
}

function isBasis(v: unknown): v is Basis {
	if (!isObj(v) || !isObj(v.spec) || !isObj(v.rows)) return false;
	const { recipes, products, order, items } = v.spec;
	const ids = (x: unknown) => x === undefined || list(x, 1000, isStr);
	return (
		ids(recipes) &&
		ids(products) &&
		ids(items) &&
		(order === undefined || (isObj(order) && list(order.productIds, 1000, isStr))) &&
		Object.values(v.rows).every((rows) =>
			list(rows, 10_000, (r) => isObj(r) && (isStr(r.id) || r.id === 1))
		)
	);
}

/** An action as sent; null when it's malformed. */
export function parseAction(raw: unknown): DeviceAction | null {
	if (!isObj(raw) || !isId(raw.id) || !Number.isFinite(raw.at) || !Number.isInteger(raw.version))
		return null;
	if (!isMade(raw.made)) return null;
	const { id, made } = raw;
	const common = { id, made, at: raw.at as number, version: raw.version as number };
	switch (raw.kind) {
		case 'form': {
			const { url, fields, files, before, basis } = raw;
			if (!isUrl(url) || !isFields(fields)) return null;
			const isFile = (f: unknown) =>
				isObj(f) && isFieldName(f.field) && isStr(f.name) && isStr(f.type);
			if (!list(files, 10, isFile)) return null;
			if (before !== undefined && before !== null && !isForm(before)) return null;
			if (basis !== undefined && !isBasis(basis)) return null;
			return {
				...common,
				kind: 'form',
				url,
				fields,
				files: files as { field: string; name: string; type: string }[],
				...(before === undefined ? {} : { before }),
				...(basis === undefined ? {} : { basis })
			};
		}
		case 'sell': {
			const op = parseOp(raw.op);
			return op && isId(op.id) ? { ...common, kind: 'sell', op } : null;
		}
		case 'due-supplies':
			return isStr(raw.today) && /^\d{4}-\d{2}-\d{2}$/.test(raw.today)
				? { ...common, kind: 'due-supplies', today: raw.today }
				: null;
		default:
			return null;
	}
}

export type Sending = {
	clock: number;
	held: Held;
	matches: { from: string; to: string }[];
	actions: DeviceAction[];
};

/** A send's own parts; null when any of it is malformed. */
export function parseSending(raw: Obj): Sending | null {
	const { clock, held, matches, actions } = raw;
	if (!Number.isFinite(clock) || !isObj(held)) return null;
	const isRef = (r: unknown) => isObj(r) && isStr(r.kind) && isStr(r.id);
	if (!list(held.ids, 100_000, isStr) || !list(held.records, 10_000, isRef)) return null;
	const isMatch = (m: unknown) => isObj(m) && isId(m.from) && isStr(m.to);
	if (!list(matches, 1000, isMatch) || !Array.isArray(actions) || actions.length > MAX_ACTIONS)
		return null;
	const parsed = actions.map(parseAction);
	if (parsed.some((a) => !a)) return null;
	return {
		clock: clock as number,
		held: { ids: [...held.ids] as string[], records: [...held.records] as RecordRef[] },
		matches: matches as Sending['matches'],
		actions: parsed as DeviceAction[]
	};
}
