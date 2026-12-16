import { n as isObject$1 } from "./schema-utils-D3LyFZWY.mjs";
import { defineSchema, isFiniteNumber } from "@open-spaced-repetition/srs-kit";

// src/kit/schema.ts
const FSRSMemoryStateSchema = defineSchema((value) => {
	if (isObject$1(value) && isFiniteNumber(value.stability) && isFiniteNumber(value.difficulty)) return { value: {
		stability: value.stability,
		difficulty: value.difficulty
	} };
	return { issues: [{ message: "Expected FSRS memory state" }] };
});

export { FSRSMemoryStateSchema as t };