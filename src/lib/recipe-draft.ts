/** How a storing stage counts what it stores. */
export type StageUnit = 'batch' | 'count' | 'mass' | 'volume';

/** One recipe stage in the editor. The last stage is Finished and always stores. */
export type StageDraft = {
	/** A saved stage's id, or a new key. */
	key: string;
	name: string;
	stores: boolean;
	kit: boolean;
	unit: StageUnit;
	countLabel: string;
	/** Mass or volume stages: how much one batch makes, in `amountUnit`. */
	amountPerBatch: string;
	amountUnit: string;
	/** '' = the default name: "<Recipe> - <Stage>", or "<Recipe>" when Finished. */
	outputName: string;
};

/** The JSON in the recipe editor's hidden `recipeJson` field. Typed numbers stay as text. */
export type RecipeDraft = {
	name: string;
	yieldCount: string;
	notes: string;
	/** '' = no category. */
	categoryId: string;
	/** '' = not making one; otherwise a category to use or create by name. */
	newCategory: string;
	stages: StageDraft[];
	/** Order gives the number (1-based). */
	containers: { key: string; name: string; stage: string }[];
	lines: RecipeLineDraft[];
	steps: { key: string; stage: string; text: string }[];
};

export type RecipeLineDraft =
	| {
			key: string;
			kind: 'ingredient';
			itemId: string; // '' = none; ignored when newItem is set
			/** buyAs: how the new item is bought; grams: what one recipe unit weighs (optional). */
			newItem?: { name: string; buyAs?: 'count' | 'mass' | 'volume'; grams?: string };
			amount: string;
			unit: string;
			/** A stage key. A line in a container takes the container's stage. */
			stage: string;
			container: string | null; // container key
	  }
	| {
			key: string;
			kind: 'extra';
			description: string;
			cost: string;
			per: 'batch' | 'item';
			stage: string;
	  };

export const FIRST_STAGE_KEY = 'stage-1';

/** A new recipe: one stage, "Make", which is Finished and counts items. */
export function newRecipeDraft(): RecipeDraft {
	return {
		name: '',
		yieldCount: '',
		notes: '',
		categoryId: '',
		newCategory: '',
		stages: [
			{
				key: FIRST_STAGE_KEY,
				name: 'Make',
				stores: true,
				kit: false,
				unit: 'count',
				countLabel: '',
				amountPerBatch: '',
				amountUnit: 'g',
				outputName: ''
			}
		],
		containers: [],
		lines: [],
		steps: []
	};
}
