/** The JSON in the recipe editor's hidden `recipeJson` field. Typed numbers stay as text. */
export type RecipeDraft = {
	name: string;
	yieldCount: string;
	productId: string; // '' = none, or an id
	newProduct?: { name: string; price: string };
	method: string;
	notes: string;
	containers: { key: string; name: string }[]; // order gives the number (1-based)
	lines: RecipeLineDraft[];
};

export type RecipeLineDraft =
	| {
			key: string;
			kind: 'ingredient';
			itemId: string; // '' = none; ignored when newItem is set
			newItem?: { name: string };
			amount: string;
			unit: string;
			container: string | null; // container key, null = during baking
	  }
	| {
			key: string;
			kind: 'packaging';
			itemId: string;
			newItem?: { name: string };
			amount: string;
			unit: string;
			per: 'batch' | 'item';
	  }
	| { key: string; kind: 'extra'; description: string; cost: string; per: 'batch' | 'item' };
