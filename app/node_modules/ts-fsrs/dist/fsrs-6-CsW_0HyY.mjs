import { FSRSValidationError } from "./error.mjs";
import { i as roundTo, r as clamp, t as isNumberArray } from "./schema-utils-D3LyFZWY.mjs";
import { t as FSRSMemoryStateSchema } from "./schema-BcQtDzN0.mjs";
import { n as FSRS5_DECAY } from "./constants-BFd8TK4z.mjs";
import { Rating, defineModel, defineSchema, isObject } from "@open-spaced-repetition/srs-kit";

// src/models/fsrs-6/constants.ts
const FSRS6_DECAY = .1542;
const FSRS6_W17_W18_CEILING = 2;
const INIT_S_MAX = 100;
const FSRS6_MODEL_BOUNDS = Object.freeze({
	sMin: .001,
	sMax: 36500,
	dMin: 1,
	dMax: 10
});
const FSRS6_DEFAULT_WEIGHTS = Object.freeze([
	.212,
	1.2931,
	2.3065,
	8.2956,
	6.4133,
	.8334,
	3.0194,
	.001,
	1.8722,
	.1666,
	.796,
	1.4835,
	.0614,
	.2629,
	1.6483,
	.6014,
	1.8729,
	.5425,
	.0912,
	.0658,
	FSRS6_DECAY
]);
const FSRS6ParameterBounds = (w17W18Ceiling, enableShortTerm = true) => [
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.sMin, 100],
	[FSRS6_MODEL_BOUNDS.dMin, FSRS6_MODEL_BOUNDS.dMax],
	[.001, 4],
	[.001, 4],
	[.001, .75],
	[0, 4.5],
	[0, .8],
	[.001, 3.5],
	[.001, 5],
	[.001, .25],
	[.001, .9],
	[0, 4],
	[0, 1],
	[1, 6],
	[0, w17W18Ceiling],
	[0, w17W18Ceiling],
	[enableShortTerm ? .01 : 0, .8],
	[.1, .8]
];

// src/models/fsrs-6/parameters.ts
const decaySchema = defineSchema((value) => typeof value === "number" && value >= .1 && value <= .8 ? { value } : { issues: [{ message: "Expected decay between 0.1 and 0.8" }] });
const clipFSRS6Parameters = (parameters, numRelearningSteps = 0, enableShortTerm = true) => {
	const clip = FSRS6ParameterBounds(2, enableShortTerm).slice(0, parameters.length);
	if (Math.max(0, numRelearningSteps) > 1 && parameters.length >= 19) {
		const w11 = clamp(parameters[11] || 0, clip[11][0], clip[11][1]);
		const w13 = clamp(parameters[13] || 0, clip[13][0], clip[13][1]);
		const w14 = clamp(parameters[14] || 0, clip[14][0], clip[14][1]);
		const value = -(Math.log(w11) + Math.log(Math.pow(2, w13) - 1) + w14 * .3) / numRelearningSteps;
		const w17W18Ceiling = clamp(roundTo(Math.sqrt(Math.max(value, 0)), 8), .01, 2);
		clip[17] = [clip[17][0], w17W18Ceiling];
		clip[18] = [clip[18][0], w17W18Ceiling];
	}
	return clip.map(([min, max], index) => clamp(parameters[index] || 0, min, max));
};
const checkFSRS6Parameters = (parameters, numRelearningSteps = 0, enableShortTerm = true) => {
	const clipped = clipFSRS6Parameters(Array.from(parameters), numRelearningSteps, enableShortTerm);
	if (!(parameters.length === FSRS6_DEFAULT_WEIGHTS.length && clipped.every((value, index) => value === parameters[index]))) throw new FSRSValidationError("Expected FSRS6 weights within model bounds.");
	return parameters;
};
const migrateFSRS6Parameters = (parameters) => {
	if (!Array.isArray(parameters) || parameters.length === 0) return [...FSRS6_DEFAULT_WEIGHTS];
	switch (parameters.length) {
		case 21: return Array.from(parameters);
		case 19: return Array.from(parameters).concat([0, FSRS5_DECAY]);
		case 17: {
			const weights = Array.from(parameters);
			weights[4] = +(weights[5] * 2 + weights[4]).toFixed(8);
			weights[5] = +(Math.log(weights[5] * 3 + 1) / 3).toFixed(8);
			weights[6] = +(weights[6] + .5).toFixed(8);
			return weights.concat([
				0,
				0,
				0,
				FSRS5_DECAY
			]);
		}
		default: throw new FSRSValidationError(`Invalid parameters length "${parameters.length}", expected 17, 19 or 21.`);
	}
};
const fsrs6ConfigSchema = defineSchema((value) => {
	if (isObject(value) && isNumberArray(value.weights) && typeof value.enableShortTerm === "boolean" && typeof value.numRelearningSteps === "number" && Number.isSafeInteger(value.numRelearningSteps) && value.numRelearningSteps >= 0) return { value: {
		weights: value.weights,
		enableShortTerm: value.enableShortTerm,
		numRelearningSteps: value.numRelearningSteps
	} };
	return { issues: [{ message: "Expected FSRS6 config" }] };
});

// src/models/fsrs-6/algorithm.ts
const computeDecayFactor = (decayOrParams) => {
	const decay = typeof decayOrParams === "number" ? -decayOrParams : -decayOrParams[20];
	const factor = Math.exp(Math.pow(decay, -1) * Math.log(.9)) - 1;
	return {
		decay,
		factor: roundTo(factor, 8)
	};
};
function forgetting_curve(decayOrParams, elapsed_days, stability) {
	const { decay, factor } = computeDecayFactor(decayOrParams);
	return roundTo(Math.pow(1 + factor * elapsed_days / stability, decay), 8);
}
/**
* @see https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm#fsrs-6
*/
var FSRS6Algorithm = class {
	weights;
	enableShortTerm;
	bounds;
	decayWeight = NaN;
	decay = 0;
	factor = 0;
	forgetting_curve;
	constructor(weights, enableShortTerm, bounds) {
		this.weights = weights;
		this.enableShortTerm = enableShortTerm;
		this.bounds = bounds;
		if (!Array.isArray(weights) || weights.length !== 21) throw new FSRSValidationError(`FSRS6Algorithm requires exactly 21 weights, but received ${weights?.length}`);
		this.forgetting_curve = (elapsed_days, stability) => {
			const { decay, factor } = this.getDecayFactor();
			return roundTo(Math.pow(1 + factor * elapsed_days / stability, decay), 8);
		};
	}
	getDecayFactor() {
		const decayWeight = this.weights[20];
		if (decayWeight !== this.decayWeight) {
			const { decay, factor } = computeDecayFactor(decayWeight);
			this.decayWeight = decayWeight;
			this.decay = decay;
			this.factor = factor;
		}
		return {
			decay: this.decay,
			factor: this.factor
		};
	}
	init_stability(g) {
		return clamp(this.weights[g - 1], this.bounds.sMin, this.bounds.sMax);
	}
	init_difficulty(g) {
		const w = this.weights;
		const d = w[4] - Math.exp((g - 1) * w[5]) + 1;
		return roundTo(d, 8);
	}
	next_interval(s, desired_retention) {
		if (!Number.isFinite(desired_retention) || desired_retention <= 0 || desired_retention > 1) throw new FSRSValidationError("Desired retention rate should be in the range (0,1]");
		const { decay, factor } = this.getDecayFactor();
		return Math.max(Math.round(s / factor * (Math.pow(desired_retention, 1 / decay) - 1)), 1);
	}
	/**
	* @see https://github.com/open-spaced-repetition/fsrs4anki/issues/697
	*/
	linear_damping(delta_d, old_d) {
		return roundTo(delta_d * (10 - old_d) / 9, 8);
	}
	next_difficulty(d, g) {
		const delta_d = -this.weights[6] * (g - 3);
		const next_d = d + this.linear_damping(delta_d, d);
		return clamp(this.mean_reversion(this.init_difficulty(Rating.Easy), next_d), 1, 10);
	}
	mean_reversion(init, current) {
		const w = this.weights;
		return roundTo(w[7] * init + (1 - w[7]) * current, 8);
	}
	next_recall_stability(d, s, r, g) {
		const w = this.weights;
		const hard_penalty = Rating.Hard === g ? w[15] : 1;
		const easy_bound = Rating.Easy === g ? w[16] : 1;
		return roundTo(clamp(s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hard_penalty * easy_bound), this.bounds.sMin, this.bounds.sMax), 8);
	}
	next_forget_stability(d, s, r) {
		const w = this.weights;
		return roundTo(clamp(w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]), this.bounds.sMin, this.bounds.sMax), 8);
	}
	next_short_term_stability(s, g) {
		const w = this.weights;
		const sinc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
		const maskedSinc = g >= Rating.Hard ? Math.max(sinc, 1) : sinc;
		return roundTo(clamp(s * maskedSinc, this.bounds.sMin, this.bounds.sMax), 8);
	}
	next_state(memory_state, t, g, r) {
		const { difficulty: d, stability: s } = memory_state ?? {
			difficulty: 0,
			stability: 0
		};
		if (t < 0) throw new FSRSValidationError(`Invalid delta_t "${t}"`);
		if (g < 0 || g > 4) throw new FSRSValidationError(`Invalid grade "${g}"`);
		if (g === Rating.Manual) return {
			difficulty: d,
			stability: s
		};
		const grade = g;
		if (d === 0 && s === 0) return {
			difficulty: clamp(this.init_difficulty(grade), 1, 10),
			stability: this.init_stability(grade)
		};
		if (d < 1 || s < this.bounds.sMin) throw new FSRSValidationError(`Invalid memory state { difficulty: ${d}, stability: ${s} }`);
		const w = this.weights;
		r = typeof r === "number" ? r : this.forgetting_curve(t, s);
		let new_s;
		if (t === 0 && this.enableShortTerm) new_s = this.next_short_term_stability(s, grade);
		else if (g === 1) {
			const s_after_fail = this.next_forget_stability(d, s, r);
			let [w_17, w_18] = [0, 0];
			if (this.enableShortTerm) {
				w_17 = w[17];
				w_18 = w[18];
			}
			const next_s_min = s / Math.exp(w_17 * w_18);
			new_s = clamp(roundTo(next_s_min, 8), this.bounds.sMin, s_after_fail);
		} else new_s = this.next_recall_stability(d, s, r, grade);
		return {
			difficulty: this.next_difficulty(d, grade),
			stability: new_s
		};
	}
};

// src/models/fsrs-6/model.ts
const createFSRS6Model = (config) => {
	const bounds = FSRS6_MODEL_BOUNDS;
	const algo = new FSRS6Algorithm(config.weights, config.enableShortTerm, FSRS6_MODEL_BOUNDS);
	const step = ({ memoryState, rating, elapsedDays, retrievability }) => {
		return algo.next_state(memoryState, elapsedDays, rating, retrievability);
	};
	const nextInterval = (memoryState, desiredRetention) => {
		return algo.next_interval(memoryState.stability, desiredRetention);
	};
	const forgettingCurve = (memoryState, elapsedDays) => {
		return algo.forgetting_curve(elapsedDays, memoryState.stability);
	};
	const forward = ({ history, initialState }) => {
		const states = [];
		let memoryState = initialState || null;
		for (const review of history) {
			memoryState = step({
				memoryState,
				rating: review.rating,
				elapsedDays: review.deltaT
			});
			states.push(memoryState);
		}
		return states;
	};
	return {
		config,
		bounds,
		algorithm: algo,
		step,
		nextInterval,
		forgettingCurve,
		forward
	};
};
const FSRS6Model = defineModel({
	name: "fsrs-6",
	schema: {
		config: fsrs6ConfigSchema,
		memoryState: FSRSMemoryStateSchema
	},
	defaultValue: { memoryState() {
		return {
			stability: 0,
			difficulty: 0
		};
	} },
	create({ config, migrate = true, clip = true, check = true, bypass = false }) {
		if (bypass) return createFSRS6Model(config);
		let weights = migrate ? migrateFSRS6Parameters(config.weights) : config.weights;
		if (clip && Array.isArray(weights)) weights = clipFSRS6Parameters(weights, config.numRelearningSteps, config.enableShortTerm);
		if (check) checkFSRS6Parameters(weights, config.numRelearningSteps, config.enableShortTerm);
		const $config = fsrs6ConfigSchema.parse({
			weights,
			enableShortTerm: config.enableShortTerm,
			numRelearningSteps: config.numRelearningSteps
		});
		return createFSRS6Model(Object.freeze($config));
	}
});

export { checkFSRS6Parameters as a, fsrs6ConfigSchema as c, FSRS6_DECAY as d, FSRS6_DEFAULT_WEIGHTS as f, forgetting_curve as i, migrateFSRS6Parameters as l, FSRS6_W17_W18_CEILING as m, FSRS6Algorithm as n, clipFSRS6Parameters as o, FSRS6_MODEL_BOUNDS as p, computeDecayFactor as r, decaySchema as s, FSRS6Model as t, FSRS6ParameterBounds as u };