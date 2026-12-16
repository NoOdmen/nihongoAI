import { n as defineChronoTimeNormalizer, t as defineChrono } from "../../define-chrono-C3QDeBIF.js";
import { c as numberSchema } from "../../schema-DqIdTp8W.js";

// src/chrono/presets/numeric/schema.ts
const numericTimeNormalizer = defineChronoTimeNormalizer((value) => {
	const time = numberSchema["~standard"].validate(value.time);
	if (time.issues) return time;
	return { value: {
		previous: 0,
		current: time.value
	} };
});

// src/chrono/presets/numeric/chrono.ts
const numericChrono = defineChrono({
	schema: { time: numberSchema },
	normalize: numericTimeNormalizer,
	create() {
		return {
			now,
			difference,
			add
		};
	}
});
const now = () => 0;
const difference = (from, to) => to - from;
const add = (from, days) => from + days;

export { numericChrono, numericTimeNormalizer };
//# sourceMappingURL=index.js.map