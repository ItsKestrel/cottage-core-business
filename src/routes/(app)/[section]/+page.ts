import { error } from '@sveltejs/kit';
import { sections } from '../../../lib/sections';
import type { PageLoad } from './$types';

export const load: PageLoad = ({ params }) => {
	if (!Object.hasOwn(sections, params.section)) error(404, 'Not found');
	return { title: sections[params.section] };
};
