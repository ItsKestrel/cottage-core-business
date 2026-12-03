<script lang="ts">
	let {
		name,
		options,
		value = $bindable(),
		label
	}: {
		/** The radio inputs' name, so the choice posts with the form (no JavaScript needed). */
		name: string;
		options: readonly { value: string; label: string }[];
		value?: string;
		/** Makes this the radiogroup, named by it; leave out when a parent element is the group. */
		label?: string;
	} = $props();
</script>

<div class="seg" role={label ? 'radiogroup' : undefined} aria-label={label}>
	{#each options as o (o.value)}
		<label>
			<input type="radio" {name} value={o.value} bind:group={value} />
			<span>{o.label}</span>
		</label>
	{/each}
</div>

<style>
	.seg {
		display: flex;
		gap: 0.25rem;
		margin: 0.25rem 0;
	}
	.seg label {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 44px;
		margin: 0;
		background: var(--surface-alt);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 6px;
		font-weight: 600;
	}
	.seg label input {
		position: absolute;
		opacity: 0;
		inset: 0;
		width: 100%;
		min-height: 0;
		margin: 0;
	}
	.seg label span {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0 0.25rem;
		text-align: center;
		border-radius: 5px;
	}
	.seg label:has(input:checked) {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
	}
	.seg label:has(input:focus-visible) {
		outline: 2px solid var(--accent-2);
		outline-offset: 2px;
	}
</style>
