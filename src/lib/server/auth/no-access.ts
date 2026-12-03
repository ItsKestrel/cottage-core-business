import { AREA_LABELS, areaOfPath, landingPath, pageName, type Area } from '../../areas';

/** The error shown when a signed-in user opens a page outside their areas. */
export type NoAccess = { message: string; detail?: string; back: NonNullable<App.Error['back']> };

export function noAccessError(path: string, areas: readonly Area[]): NoAccess {
	const area = areaOfPath(path);
	const landing = landingPath(areas);
	return {
		message: "You don't have access to this",
		...(area && {
			detail: `${pageName(path)} is part of ${AREA_LABELS[area]}. An Admin can give you access in Settings › Users.`
		}),
		back: { href: landing, label: landing === '/' ? 'Home' : 'Selling' }
	};
}
